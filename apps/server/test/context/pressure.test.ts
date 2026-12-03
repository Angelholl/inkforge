import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook, createCharacter } from '../../src/db/repositories/books';
import { upsertBlueprint, importOriginalChapters } from '../../src/db/repositories/chapters';
import { upsertChapterSummary } from '../../src/db/repositories/continuity';
import { saveWorldviewDigestProfile } from '../../src/db/repositories/worldview';
import { loadConfig } from '../../src/config';
import { assembleContext, draftSlots } from '../../src/context/assembler';
import { compactSupplySlots, compactTotalBudget } from '../../src/context/compact';
import {
  escalate,
  queryBlueprint,
  queryCharacters,
  queryContinuity,
  queryPrevTails,
  queryWorldview,
  queryWorldviewDigest,
  SupplyQueryGuard,
  type SupplyAnchor,
} from '../../src/context/service';
import type { ChapterBlueprint } from '@inkforge/shared';

// Card-L3-C：G1 前压测三项 harness（查询并发/上下文长度/工具失败率）+ 降级链验证。
// 读数产出本身=G1 门动作非本批；本卡只落 harness+脚本工具面（docs/plans/2026-12-03-l3-supply-l4-loop.md Card-L3-C）。

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-pressure-'));
const db: Database = openDb(path.join(DIR, 't.db'));
migrate(db);

afterAll(() => {
  db.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});

const config = loadConfig({
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
});

const BP: ChapterBlueprint = {
  goal: '主角进入书房并发现信件',
  beats: ['进门', '发现信件'],
  mustHaveBeats: [{ text: '发现信件', keywords: ['信'] }],
  bannedTopics: ['穿越'],
};

// p50/p95（最近邻秩取值，确定性）
function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

describe('查询并发压测（Task-C1）', () => {
  it('查询并发压测：5 书×20 章 fixture 上 200 路混合查询（queryPrevTails/queryCharacters/queryContinuity/queryBlueprint 轮转）Promise.all 全成功且零 throw', async () => {
    // fixture：5 书 × 20 章（蓝图+摘要+原文版本齐备），每书 1 人物
    const books: string[] = [];
    for (let b = 0; b < 5; b++) {
      const book = createBook(db, { title: `压测书${b}`, description: `世界${b}：灵气复苏。` });
      createCharacter(db, book.id, { name: `林晚${b}`, baseSetting: '{"身份":"佣兵"}' });
      const chapters = Array.from({ length: 20 }, (_, i) => ({
        title: `第${i + 1}章`,
        content: `第${i + 1}章正文：${'北境风雪'.repeat(30)}`, // ~120 字/章
      }));
      importOriginalChapters(db, { bookId: book.id, chapters });
      for (let c = 1; c <= 20; c++) {
        upsertBlueprint(db, { bookId: book.id, chapterNo: c, title: `第${c}章`, blueprint: BP });
        upsertChapterSummary(db, { bookId: book.id, chapterNo: c, summary: `第${c}章摘要：主角抵达北境。`, beats: [], openThreads: [] });
      }
      books.push(book.id);
    }

    // 200 路混合查询轮转：i%4 → prevTails/characters/continuity/blueprint
    const N = 200;
    const latencies: number[] = [];
    let fail = 0;
    const tasks = Array.from({ length: N }, async (_, i) => {
      const bookId = books[i % 5]!;
      const chapterNo = (i % 20) + 1;
      const t0 = performance.now();
      try {
        switch (i % 4) {
          case 0: {
            const r = queryPrevTails(db, bookId, chapterNo);
            expect(r.tail === undefined || typeof r.tail!.text === 'string').toBe(true);
            break;
          }
          case 1: {
            const r = queryCharacters(db, bookId, chapterNo);
            expect(r.text).toContain(`林晚${i % 5}`);
            break;
          }
          case 2: {
            const r = queryContinuity(db, bookId, chapterNo);
            expect(typeof r.text).toBe('string');
            break;
          }
          default: {
            const r = queryBlueprint(db, bookId, chapterNo);
            expect(r.text).toBe(JSON.stringify(BP));
            break;
          }
        }
      } catch {
        fail++;
      }
      latencies.push(performance.now() - t0);
    });
    await Promise.all(tasks);
    expect(fail).toBe(0);
    expect(latencies.length).toBe(N);

    const sorted = [...latencies].sort((a, b) => a - b);
    const p50 = percentile(sorted, 0.5);
    const p95 = percentile(sorted, 0.95);
    // 读数行格式钉值（计划 Task-C1）：[ctxq-pressure] n=200 p50=Xms p95=Yms fail=0
    console.info(`[ctxq-pressure] n=${N} p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms fail=${fail}`);
    expect(p50).toBeGreaterThanOrEqual(0);
    expect(p95).toBeGreaterThanOrEqual(p50);
  });
});

describe('上下文长度压测（Task-C2）', () => {
  it('上下文长度：worldview 20000 满载+15000 字 draft 章现行装配，system+user 总长 ≤ totalBudget（524288-8192-500）；超收仅最大 volatile 槽迭代 10%（确定性：两次装配结果逐字节一致）', () => {
    const draftBudgets = config.budgets.draft;
    const totalBudget = 524288 - 8192 - 500; // 515596（D 钉值算术锚）
    const worldview = '世'.repeat(20000); // 满载 worldview
    const draftContent = '章'.repeat(15000); // 15000 字 draft 章 → prevTail 槽（预算 4000 截尾）
    const input = {
      hardRules: '硬规则全文',
      worldview,
      characters: '【人物卡】林晚：佣兵',
      blueprint: JSON.stringify(BP),
      continuity: '[第1章摘要] 主角抵达北境。',
      prevTail: draftContent,
      task: '撰写下一章正文。',
    };
    const slots = draftSlots(input, draftBudgets);
    const assembled = assembleContext(slots, totalBudget);
    expect(assembled.system.length + assembled.user.length).toBeLessThanOrEqual(totalBudget);
    // 确定性：两次装配逐字节一致（超收仅最大 volatile 槽迭代 10%，无随机源）
    const assembled2 = assembleContext(draftSlots(input, draftBudgets), totalBudget);
    expect(assembled2.system).toBe(assembled.system);
    expect(assembled2.user).toBe(assembled.user);
    // 满载确实触发迭代收缩（prevTail 15000 > 4000 → truncated）
    const prevTailRow = assembled.slotReport.find((r) => r.name === 'prevTail')!;
    expect(prevTailRow.truncated).toBe(true);
    expect(prevTailRow.usedChars).toBeLessThanOrEqual(draftBudgets.prevTail);
  });

  it('compact 档长文本：contractPrefix 满载 3200+前章 tail 4000 装配，槽合计 ≤ compactTotalBudget(9800) 零溢出断言', () => {
    const compactBudgets = config.budgets.draftCompact;
    const total = compactTotalBudget(compactBudgets);
    expect(total).toBe(9800);
    const assembled = assembleContext(
      compactSupplySlots(
        {
          hardRules: '硬'.repeat(compactBudgets.hardRules), // 满载 500
          contractPrefix: '契'.repeat(3200), // 满载 3200
          task: '任'.repeat(compactBudgets.task), // 满载 1200
          prevTail: '文'.repeat(4000), // 满载 tail 4000
          prev2Tail: '次'.repeat(compactBudgets.prev2Tail ?? 500), // 满载 500
          operator: '算'.repeat(compactBudgets.operator ?? 400), // 满载 400
        },
        compactBudgets,
      ),
      total,
    );
    const sumUsed = assembled.slotReport.reduce((acc, r) => acc + r.usedChars, 0);
    expect(sumUsed).toBeLessThanOrEqual(total); // 零溢出
    for (const row of assembled.slotReport) {
      expect(row.truncated).toBe(false); // 各槽恰满载未超 → 零截断
    }
  });
});

describe('工具失败率压测 + 降级链（Task-C3）', () => {
  it('工具失败率触发：mock 工具循环 20 调用注入 6 失败（rate 0.30）→ guard.toolOverThreshold()=true 且 escalate 至 digest→manual', () => {
    const guard = new SupplyQueryGuard();
    for (let i = 0; i < 20; i++) {
      guard.record(true); // 分母=record 总数 20
    }
    for (let i = 0; i < 6; i++) {
      guard.noteToolFailure(); // 注入 6 失败
    }
    expect(guard.toolFailCount()).toBe(6);
    expect(guard.toolFailRate()).toBeCloseTo(0.3, 10);
    expect(guard.toolOverThreshold()).toBe(true);
    // escalate 链 none→cache→digest→manual 推进至 manual 且终态钉死
    let level = escalate(guard.level());
    expect(guard.level()).toBe('none'); // 查询记账全成功 → none（降级由 escalate 链推进）
    expect(level).toBe('cache');
    level = escalate(level);
    expect(level).toBe('digest');
    level = escalate(level);
    expect(level).toBe('manual');
    expect(escalate(level)).toBe('manual');
  });

  it('降级链禁跳锚：manual 级查询返回 needsHuman 语义（SupplyQueryGuard.level 链穷尽后调用方义务断言——harness 模拟 ⑤ 调用方：cache 级回 lastGood、digest 级取 queryWorldviewDigest、manual 级发 notice 记账不注入）', () => {
    // fixture：书 A（原文+digest 绑定）、书 B（仅原文，digest 未绑定）；主查询失败由 harness primaryOk 标记模拟
    const bookA = createBook(db, { title: '降级书A', description: '降级链世界观原文。' });
    importOriginalChapters(db, { bookId: bookA.id, chapters: [{ title: '第1章', content: '第一章正文内容。' }] });
    const prof = saveWorldviewDigestProfile(db, { name: '降级摘要', sourceHash: 'h1', digest: '蒸馏后的世界观摘要（降级链）' });
    db.prepare('UPDATE books SET worldview_digest_id = ? WHERE id = ?').run(prof.id, bookA.id);
    const bookB = createBook(db, { title: '降级书B', description: '无摘要绑定原文。' });

    // ⑤ 调用方 harness（义务链模拟）：主查询→守卫记账→按级降级
    // cache 级：回 lastGood（禁跳锚硬写）；digest 级：取 queryWorldviewDigest（唯一显式转述标注件）；
    // manual 级（链穷尽）：needsHuman 语义=发 notice 记账不注入。
    const guard = new SupplyQueryGuard();
    const notices: Array<{ code: string; message: string }> = [];
    let injected: SupplyAnchor | undefined; // 本轮实际注入锚（lastGood）
    let lastGoodFresh = false; // cache 级 lastGood 仅回一轮（用后失效）
    let needsHuman = false;

    const supplyCall = (bookId: string, primaryOk: boolean): void => {
      let fresh: SupplyAnchor | undefined;
      if (primaryOk) {
        try {
          fresh = queryWorldview(db, bookId);
        } catch {
          fresh = undefined;
        }
      }
      guard.record(fresh !== undefined);
      if (fresh !== undefined) {
        injected = fresh;
        lastGoodFresh = true;
        return;
      }
      let level = guard.level(); // 滚动窗口失败率 ≥0.10 → 'cache'
      if (level === 'cache' && lastGoodFresh) {
        lastGoodFresh = false;
        return; // cache 级：回 lastGood（禁跳锚硬写，用既有原文锚）
      }
      level = escalate(level); // cache→digest
      if (level === 'digest') {
        let digest: SupplyAnchor | undefined;
        try {
          digest = queryWorldviewDigest(db, bookId);
        } catch {
          digest = undefined;
        }
        if (digest !== undefined) {
          injected = digest;
          return;
        }
      }
      level = escalate(level); // digest→manual
      if (level === 'manual') {
        notices.push({ code: 'supply_manual', message: '供给降级至 manual：需人工补料，本轮不注入锚。' });
        injected = undefined; // 禁跳锚硬写：不注入
        needsHuman = true;
      }
    };

    // 场景一：成功 → lastGood 在手（原文锚）
    supplyCall(bookA.id, true);
    expect(injected?.kind).toBe('worldview');
    // 场景二：失败 + lastGood 新鲜 → cache 级回 lastGood（原锚不换）
    supplyCall(bookB.id, false);
    expect(guard.level()).toBe('cache');
    expect(injected?.kind).toBe('worldview');
    // 场景三：失败 + lastGood 已用 → digest 级取 queryWorldviewDigest（bookA 绑定在场）
    supplyCall(bookA.id, false);
    expect(injected?.kind).toBe('worldviewDigest');
    // 场景四：失败 + bookB digest 未绑定 → 链穷尽 manual：needsHuman，notice 记账不注入
    supplyCall(bookB.id, false);
    expect(needsHuman).toBe(true);
    expect(injected).toBeUndefined();
    expect(notices).toHaveLength(1);
    expect(notices[0]!.code).toBe('supply_manual');
    expect(escalate('manual')).toBe('manual'); // 终态钉死：manual 后恒 manual
  });
});
