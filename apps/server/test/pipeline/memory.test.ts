import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useLandingWordsFixture } from '../helpers/landing-words-fixture';

// CI hermetic：契约六源词表在 runner 不存在→回落 0 词默认模板→ContractSourceError（helper 注释详）
const wordsFixture = useLandingWordsFixture();
afterAll(() => {
  wordsFixture.restore();
});
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { appendChapterVersion, setCurrentVersion } from '../../src/db/repositories/chapters';
import { listVersions } from '../../src/db/repositories/chapters';
import { createMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import { pseudoDraft } from '../quality/fixtures';
import type { RunEvent } from '@inkforge/shared';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

function capturing(inner: LlmProvider): { calls: Array<{ step: string; system: string; user: string }>; provider: LlmProvider } {
  const calls: Array<{ step: string; system: string; user: string }> = [];
  return {
    calls,
    provider: {
      complete: async (req: CompletionRequest) => {
        calls.push({ step: String((req.meta as { step?: string } | undefined)?.step ?? ''), system: req.system ?? '', user: req.user ?? '' });
        return inner.complete(req);
      },
    },
  };
}

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

let db: Database;
let dir: string;
let bookId: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-mem-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '作者记忆测试书', description: '这是一个修真世界的测试设定。' }).id;
  for (let i = 1; i <= 4; i++) {
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `mem${i}`,
      bookId,
      i,
      `第${i}章`,
      JSON.stringify({ goal: `推进到第${i}章`, beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }
  for (let i = 1; i <= 3; i++) {
    const v = appendChapterVersion(db, { chapterId: `mem${i}`, kind: 'draft', content: `【章${i}】第${i}章正文内容。`.repeat(20) });
    setCurrentVersion(db, `mem${i}`, v.id);
  }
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

function freshRun(chapterNo: number, maxRounds = 2): string {
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, ?, ?)").run(
    `run-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: chapterNo, to: chapterNo }),
    maxRounds,
    new Date().toISOString(),
  );
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
}

// targeted 场景：首轮 qc major（非 blocker → targeted），次轮 good 收敛
const MAJOR_QC = `OVERALL: 7
---
SEVERITY: major
DIMENSION: 节奏
QUOTE: 【章4
COMMENT: 节奏锚定测试块（major）`;
const GOOD_QC = `OVERALL: 9`;

// full 场景：首轮 qc blocker → chooseRewriteMode=full
const BLOCKER_QC = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章4
COMMENT: 引文锚定测试块（blocker）`;

function memProvider(): ReturnType<typeof capturing> {
  return capturing(
    createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'memx') },
      qc: { sequence: [{ text: MAJOR_QC }, { repeat: { text: GOOD_QC } }] },
      rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'memr') },
      summarize: { text: 'SUMMARY: 第4章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    }),
  );
}

async function runOnce(runId: string, cfg: ReturnType<typeof loadConfig>, provider: LlmProvider, chapterNo = 4, resumeFrom?: 'qc'): Promise<RunEvent[]> {
  const events: RunEvent[] = [];
  await runChapterPipeline({ db, provider, config: cfg, emit: (e) => events.push(e) }, { runId, bookId, chapterNo, ...(resumeFrom ? { resumeFrom } : {}) });
  return events;
}

function stepOutputJson(runId: string, step: string): Record<string, unknown> {
  const row = db
    .prepare('SELECT output_json FROM run_steps WHERE run_id = ? AND step = ? ORDER BY attempt DESC LIMIT 1')
    .get(runId, step) as { output_json: string | null };
  return row.output_json ? (JSON.parse(row.output_json) as Record<string, unknown>) : {};
}

function rewriteCalls(calls: Array<{ step: string; user: string }>): Array<{ step: string; user: string }> {
  return calls.filter((c) => c.step === 'rewrite');
}

describe('④层作者记忆管线接线（L4-B Task-B5）', () => {
  it('flag on+第 2 轮 rewrite（targeted）：rewrite 步 user 含【作者记忆】+【首轮草稿结尾】片段+【累计问题】行', async () => {
    const runId = freshRun(4);
    const cap = memProvider();
    await runOnce(runId, loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM: 'on' }), cap.provider);
    const rw = rewriteCalls(cap.calls)[0];
    expect(rw).toBeDefined();
    expect(rw.user).toContain('【作者记忆】');
    expect(rw.user).toContain('【首轮任务】');
    // 【首轮草稿结尾】=draft 版正文尾 400 原文片段
    const draftV = listVersions(db, (db.prepare('SELECT id FROM chapters WHERE book_id = ? AND chapter_no = 4').get(bookId) as { id: string }).id).find((v) => v.kind === 'draft')!;
    const draftContent = (db.prepare('SELECT content FROM chapter_versions WHERE id = ?').get(draftV.id) as { content: string }).content;
    expect(rw.user).toContain(draftContent.slice(-400));
    expect(rw.user).toContain('【累计问题】');
    expect(rw.user).toContain('- [major]（节奏）【章4');
    // 槽序：original 之后 findings 之前
    const iMem = rw.user.indexOf('【作者记忆】');
    const iFind = rw.user.indexOf('1. [major]');
    expect(iMem).toBeGreaterThan(0);
    expect(iFind).toBeGreaterThan(iMem);
  }, 60000);

  it('flag off：rewrite user 无【作者记忆】且 draft outputJson 无 draftTaskText（零变更逐字节）', async () => {
    const offA = memProvider();
    const runA = freshRun(4);
    await runOnce(runA, loadConfig(LEGAL_ENV), offA.provider);
    const offB = memProvider();
    const runB = freshRun(4);
    await runOnce(runB, loadConfig(LEGAL_ENV), offB.provider);
    const rwA = rewriteCalls(offA.calls)[0];
    const rwB = rewriteCalls(offB.calls)[0];
    expect(rwA.user).not.toContain('【作者记忆】');
    expect(rwA.user).toBe(rwB.user); // off 路径 rewrite user 逐字节稳定
    expect(stepOutputJson(runA, 'draft').draftTaskText).toBeUndefined();
    expect(stepOutputJson(runA, 'rewrite').memShadow).toBeUndefined();
  }, 60000);

  it('shadow 单开：rewrite user 无【作者记忆】（不注入）；rewrite outputJson.memShadow 在场；draft outputJson.draftTaskText 在场', async () => {
    const runId = freshRun(4);
    const cap = memProvider();
    await runOnce(runId, loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM_SHADOW: 'on' }), cap.provider);
    const rw = rewriteCalls(cap.calls)[0];
    expect(rw.user).not.toContain('【作者记忆】');
    const memShadow = stepOutputJson(runId, 'rewrite').memShadow as { totalChars: number; sections: { task: boolean; draft: boolean; findings: number } } | undefined;
    expect(memShadow).toBeDefined();
    expect(memShadow!.totalChars).toBeGreaterThan(0);
    expect(memShadow!.sections.task).toBe(true);
    expect(memShadow!.sections.findings).toBe(1);
    expect(stepOutputJson(runId, 'draft').draftTaskText).toBeDefined();
  }, 60000);

  it('resume（resumeFrom="qc"）：draftTaskText 从 priorSteps outputJson 回读构建成功', async () => {
    const runId = freshRun(4);
    const cap1 = memProvider();
    await runOnce(runId, loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM: 'on' }), cap1.provider);
    const cap2 = capturing(
      createMockProvider({
        qc: { sequence: [{ text: MAJOR_QC }, { repeat: { text: GOOD_QC } }] },
        rewrite: { textFn: (m) => `【章${m.chapterNo}修2】重写后开头。` + pseudoDraft(480, 'memr2') },
        summarize: { text: 'SUMMARY: 第4章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
      }),
    );
    await runOnce(runId, loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM: 'on' }), cap2.provider, 4, 'qc');
    const rw = rewriteCalls(cap2.calls)[0];
    expect(rw).toBeDefined();
    expect(rw.user).toContain('【作者记忆】');
    expect(rw.user).toContain('【首轮任务】'); // priorSteps draft 步 outputJson.draftTaskText 回读
  }, 60000);

  it('full 式不注入：blocker → full 模式场景 flag on，rewrite user 无【作者记忆】', async () => {
    const runId = freshRun(4);
    const cap = capturing(
      createMockProvider({
        draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'memf') },
        qc: { sequence: [{ text: BLOCKER_QC }, { repeat: { text: GOOD_QC } }] },
        rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'memfr') },
        summarize: { text: 'SUMMARY: 第4章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
      }),
    );
    await runOnce(runId, loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM: 'on' }), cap.provider);
    const rw = rewriteCalls(cap.calls)[0];
    expect(rw).toBeDefined();
    expect(rw.user).not.toContain('【作者记忆】'); // full 式经 draftSlots 复用无 memory 槽
  }, 60000);

  it('8k 档读数（critic OPEN-3 条件）：pickBudgetProfile=8k 场景 flag on → 注入照常，rewrite outputJson 记 memShadow.originalShrink 读数（观测留痕，不断言具体值）', async () => {
    const runId = freshRun(4);
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_MEM: 'on', INKFORGE_REFACTOR_L4_MEM_SHADOW: 'on' });
    // S1-B 对齐（主审核准）：窄对象覆写 providers.local → profile.overrides（resolveRole 现读 config.llm）
    cfg.llm.profiles[0].overrides = { ...(cfg.llm.profiles[0].overrides ?? {}), contextWindow: 8192, maxOutput: 2000 }; // 8k 档（pickBudgetProfile='draft8k'）；maxOutput=2000 保 totalBudget=5692 为正
    const cap = memProvider();
    await runOnce(runId, cfg, cap.provider);
    const rw = rewriteCalls(cap.calls)[0];
    expect(rw.user).toContain('【作者记忆】'); // 8k 档注入照常
    const memShadow = stepOutputJson(runId, 'rewrite').memShadow as { totalChars: number; originalShrink?: number } | undefined;
    expect(memShadow).toBeDefined();
    // 观测留痕：originalShrink=memory 注入前后 original 槽 usedChars 降幅（仅记录，不断言具体值）
    console.log('[it-5b 观测留痕] memShadow =', JSON.stringify(memShadow));
    expect(typeof memShadow!.originalShrink).toBe('number');
  }, 60000);
});
