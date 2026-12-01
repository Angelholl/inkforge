import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { importOriginalChapters, upsertBlueprint } from '../../src/db/repositories/chapters';
import { getContinuitySnapshot } from '../../src/db/repositories/continuity';
import { createMockProvider } from '../../src/llm/mock';
import type { LlmProvider } from '../../src/llm/types';
import { runBackfillSummaries } from '../../src/pipeline/backfill-summaries';
import { pseudoDraft } from '../quality/fixtures';

const config = loadConfig({ STRATA_BASE_URL: 'http://x', STRATA_API_KEY: 'k', STRATA_MODEL: 'm' });

/** mock summarize 文样（照 summarize.test.ts 既有协议样张）。 */
const SUMMARY_TEXT = `SUMMARY: 主角夜探书房，发现密信，决意提前南下。
BEATS:
- 夜探书房
- 获得密信
THREADS:
- [planted] 南下路线的伏笔
STATE:
张三={"位置":"庭院","持有":["密信"]}`;

let db: Database;
let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bf-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

/** 带调用计数的 provider wrapper（计数 summarize 步调用次数）。 */
function countingProvider(): { provider: LlmProvider; count: () => number } {
  let calls = 0;
  const inner = createMockProvider({ summarize: { text: SUMMARY_TEXT } });
  const provider: LlmProvider = {
    complete: async (req) => {
      if (req.meta.step === 'summarize') calls++;
      return inner.complete(req);
    },
  };
  return { provider, count: () => calls };
}

function mkOriginalBook(title: string, n: number): string {
  const bookId = createBook(db, { title, characters: [{ name: '张三', baseSetting: '{"位置":"书房"}' }] }).id;
  const chapters = Array.from({ length: n }, (_, i) => ({ title: `章${i + 1}`, content: `【章${i + 1}】` + pseudoDraft(500, `bf${i + 1}`) }));
  importOriginalChapters(db, { bookId, chapters });
  // 导入存量章 blueprint_json=NULL（CLI 契约：缺 blueprint → skip），夹具逐章补 blueprint
  for (let i = 1; i <= n; i++) {
    upsertBlueprint(db, { bookId, chapterNo: i, title: `章${i}`, blueprint: { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] } });
  }
  return bookId;
}

describe('runBackfillSummaries', () => {
  it('① 三章书回填 1..3：摘要 3 行、character_states 有产、ch2 快照含 ch1 状态（链式合并）', async () => {
    const bookId = mkOriginalBook('回填三章书', 3);
    const { provider } = countingProvider();
    const lines: string[] = [];
    const res = await runBackfillSummaries({ db, provider, config, log: (s) => lines.push(s) }, { bookId, from: 1, to: 3, force: false });
    expect(res.exitCode).toBe(0);
    expect(lines.filter((l) => l.startsWith('ch1: ok(')).length).toBe(1);
    expect(lines.filter((l) => l.startsWith('ch3: ok(')).length).toBe(1);
    // 仅计数输出（敏感纪律：不含摘要正文）
    const okLine = lines.find((l) => l.startsWith('ch1: ok('))!;
    expect(okLine).toMatch(/^ch1: ok\(summary=\d+chars, beats=\d+, threads=\d+, states=\d+\)$/);
    expect(okLine).not.toContain('夜探书房');
    // 摘要 3 行
    const n = (db.prepare('SELECT COUNT(*) AS n FROM chapter_summaries WHERE book_id=?').get(bookId) as { n: number }).n;
    expect(n).toBe(3);
    // character_states 有产出
    const sn = (db.prepare('SELECT COUNT(*) AS n FROM character_states cs JOIN characters c ON c.id=cs.character_id WHERE c.book_id=?').get(bookId) as { n: number }).n;
    expect(sn).toBeGreaterThan(0);
    // 链式合并：ch2 起草时的快照（beforeChapterNo=2）含 ch1 写入的 STATE
    const snap = getContinuitySnapshot(db, bookId, 2);
    expect(snap.characters).toEqual([{ name: '张三', state: { 位置: '庭院', 持有: ['密信'] } }]);
    // 收尾摘要清单行
    expect(lines.some((l) => l.includes('ch2=') && l.includes('chars'))).toBe(true);
  });

  it('② 幂等：同命令重跑 → provider 调用 0 次、全部 skip(has-summary)', async () => {
    const bookId = mkOriginalBook('回填幂等书', 2);
    const first = countingProvider();
    await runBackfillSummaries({ db, provider: first.provider, config, log: () => {} }, { bookId, from: 1, to: 2, force: false });
    expect(first.count()).toBe(2);
    const second = countingProvider();
    const lines: string[] = [];
    const res = await runBackfillSummaries({ db, provider: second.provider, config, log: (s) => lines.push(s) }, { bookId, from: 1, to: 2, force: false });
    expect(res.exitCode).toBe(0);
    expect(second.count()).toBe(0);
    expect(lines.filter((l) => l === 'ch1: skip(has-summary)').length).toBe(1);
    expect(lines.filter((l) => l === 'ch2: skip(has-summary)').length).toBe(1);
  });

  it('③ 缺 currentVersionId 的章 skip(no-version) 不炸、其余章照常', async () => {
    const bookId = mkOriginalBook('回填缺版书', 1);
    // 章二仅有 blueprint、无任何版本
    upsertBlueprint(db, { bookId, chapterNo: 2, title: '章二', blueprint: { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] } });
    const { provider, count } = countingProvider();
    const lines: string[] = [];
    const res = await runBackfillSummaries({ db, provider, config, log: (s) => lines.push(s) }, { bookId, from: 1, to: 2, force: false });
    expect(res.exitCode).toBe(0);
    expect(count()).toBe(1);
    expect(lines).toContain('ch2: skip(no-version)');
    expect(lines.some((l) => l.startsWith('ch1: ok('))).toBe(true);
  });

  it('④ 已有摘要 + --force → 覆盖重写（provider 调用 1 次）', async () => {
    const bookId = mkOriginalBook('回填强制书', 1);
    const first = countingProvider();
    await runBackfillSummaries({ db, provider: first.provider, config, log: () => {} }, { bookId, from: 1, to: 1, force: false });
    expect(first.count()).toBe(1);
    const second = countingProvider();
    const lines: string[] = [];
    const res = await runBackfillSummaries({ db, provider: second.provider, config, log: (s) => lines.push(s) }, { bookId, from: 1, to: 1, force: true });
    expect(res.exitCode).toBe(0);
    expect(second.count()).toBe(1);
    expect(lines.some((l) => l.startsWith('ch1: ok('))).toBe(true);
    const n = (db.prepare('SELECT COUNT(*) AS n FROM chapter_summaries WHERE book_id=?').get(bookId) as { n: number }).n;
    expect(n).toBe(1);
  });
});
