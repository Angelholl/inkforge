import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { RunDto, RunEvent } from '@inkforge/shared';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { upsertBlueprint, getChapter } from '../../src/db/repositories/chapters';
import { createRun, getRun, updateRunStatus, listSteps } from '../../src/db/repositories/runs';
import { runQueueLoop } from '../../src/worker/queue';
import { createDefaultMockProvider, createMockProvider, makeMockDraft } from '../../src/llm/mock';
import type { ChapterBlueprint } from '@inkforge/shared';

const BP: ChapterBlueprint = { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] };
let db: Database;
let dir: string;
const configWithDir = (extra?: Record<string, string>) =>
  loadConfig({ STRATA_BASE_URL: 'http://x', STRATA_API_KEY: 'k', STRATA_MODEL: 'm', INKFORGE_DATA_DIR: dir, ...extra });

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-queue-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

/** 每场景独立建书（避免跨场景章节状态污染） */
function makeBook(): string {
  const id = createBook(db, { title: `队列书-${Math.random().toString(36).slice(2, 8)}` }).id;
  for (let no = 1; no <= 3; no++) {
    upsertBlueprint(db, { bookId: id, chapterNo: no, title: `第${no}章`, blueprint: BP, targetChars: 500 });
  }
  return id;
}

const signals: AbortController[] = [];
function startLoop(provider: unknown): void {
  const ac = new AbortController();
  signals.push(ac);
  void runQueueLoop({ db, provider: provider as never, config: configWithDir(), emit: () => {} }, ac.signal);
}

/** S4-E1：事件捕获版 loop 启动（沿 startLoop 手法，emit 注入捕获数组） */
function startLoopCapture(provider: unknown, extraEnv?: Record<string, string>): RunEvent[] {
  const events: RunEvent[] = [];
  const ac = new AbortController();
  signals.push(ac);
  void runQueueLoop(
    {
      db,
      provider: provider as never,
      config: configWithDir(extraEnv),
      emit: (e) => {
        events.push(e);
      },
    },
    ac.signal,
  );
  return events;
}

afterEach(async () => {
  for (const ac of signals) ac.abort(); // 每场景独占队列，防前场景循环抢跑
  signals.length = 0;
  await new Promise((r) => setTimeout(r, 700));
});

afterAll(async () => {
  for (const ac of signals) ac.abort();
  await new Promise((r) => setTimeout(r, 600)); // 让循环退出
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

function pollRun(runId: string, want: string[], timeoutMs: number): Promise<RunDto> {
  return (async () => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const run = getRun(db, runId)!;
      if (want.includes(run.status)) return run;
      if (Date.now() > deadline) return run;
      await new Promise((r) => setTimeout(r, 100));
    }
  })();
}

describe('runQueueLoop', () => {
  it('场景一：3 章 mock 全过 → run done、章序执行正确', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    startLoop(createDefaultMockProvider());
    const done = await pollRun(run.id, ['done'], 20000);
    expect(done.status).toBe('done');
    const chapters = [1, 2, 3].map((no) => getChapter(db, bookId, no)!);
    for (const ch of chapters) expect(ch.status).toBe('done');
    const steps = listSteps(db, run.id).filter((s) => s.step === 'draft');
    const started = steps.map((s) => new Date(s.startedAt!).getTime());
    expect(started).toEqual([...started].sort((a, b) => a - b)); // 章序递增
    const backups = fs.readdirSync(path.join(dir, 'backups', bookId));
    expect(backups.length).toBeGreaterThanOrEqual(1);
  }, 30000);

  it('场景二：ch2 draft 注入 http_500 → skip_failures=1 → run failed、ch2 needs_human、ch3 无 step 行（E 防护：堵死一律停，owner 2026-12-01 拍板语义变化）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    // 自定义 provider：ch2 的 draft 抛 ProviderError，其余走默认 mock
    const mod = await import('../../src/llm/mock');
    const fallback = mod.createDefaultMockProvider();
    const custom = {
      async complete(req: { meta: { chapterNo?: number; step: string } }) {
        if (req.meta.step === 'draft' && req.meta.chapterNo === 2) {
          const e = new Error('mock injected error: http_500');
          e.name = 'ProviderError';
          throw e;
        }
        return fallback.complete(req as never);
      },
    } as never;
    startLoop(custom);
    const done = await pollRun(run.id, ['done', 'failed'], 20000);
    expect(done.status).toBe('failed'); // E 止损语义迁移：堵死不续跑后续章（skipFailures 不再消费）
    expect(done.error).toContain('堵死');
    expect(getChapter(db, bookId, 2)!.status).toBe('needs_human');
    const ch3Steps = listSteps(db, run.id).filter((s) => s.chapterId === getChapter(db, bookId, 3)!.id);
    expect(ch3Steps.length).toBe(0); // ch3 无 step 行
  }, 30000);

  it('场景二①：qc 恒 blocker 降档入库 → ch2 done + params.degraded 非空、ch3 照常 done（降档不堵后续章，E 止损语义迁移）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    const blockerQc = `OVERALL: 5
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 恒定 blocker`;
    const mod = await import('../../src/llm/mock');
    const fallback = mod.createDefaultMockProvider();
    const custom = {
      async complete(req: { meta: { step?: string } }) {
        if (req.meta.step === 'qc') return { text: blockerQc, usage: { promptTokens: 1, completionTokens: 1 } } as never;
        return fallback.complete(req as never);
      },
    } as never;
    startLoop(custom);
    const done = await pollRun(run.id, ['done', 'failed'], 30000);
    expect(done.status).toBe('done'); // 降档入库不堵后续章
    expect(getChapter(db, bookId, 2)!.status).toBe('done');
    const ch2DraftStep = listSteps(db, run.id).find((s) => s.step === 'draft' && s.chapterId === getChapter(db, bookId, 2)!.id)!;
    const v = db.prepare('SELECT params_json FROM chapter_versions WHERE id = ?').get(ch2DraftStep.outputVersionId!) as { params_json: string };
    // best 版（恒 blocker 时取当前轮版本）params.degraded 非空：查该章全部版本的并集
    const degradedRows = db
      .prepare("SELECT params_json FROM chapter_versions WHERE chapter_id = ? AND params_json LIKE '%degraded%'")
      .all(getChapter(db, bookId, 2)!.id) as Array<{ params_json: string }>;
    expect(degradedRows.length).toBeGreaterThan(0);
    const degraded = JSON.parse(degradedRows[0].params_json) as { degraded: { reason: string; reasons: string[] } };
    expect(degraded.degraded.reason).toBe('gate_needs_human');
    expect(Array.isArray(degraded.degraded.reasons)).toBe(true);
    expect(degraded.degraded.reasons.length).toBeGreaterThan(0);
    expect(getChapter(db, bookId, 3)!.status).toBe('done'); // ch3 照常 done
    void v;
  }, 40000);

  it('场景二②：ch2 draft 异常 + skipFailures=0 → run failed、ch3 无 step（堵死停跑回归钉，与旧行为一致）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 }, skipFailures: false });
    const mod = await import('../../src/llm/mock');
    const fallback = mod.createDefaultMockProvider();
    const custom = {
      async complete(req: { meta: { chapterNo?: number; step: string } }) {
        if (req.meta.step === 'draft' && req.meta.chapterNo === 2) {
          const e = new Error('mock injected error: http_500');
          e.name = 'ProviderError';
          throw e;
        }
        return fallback.complete(req as never);
      },
    } as never;
    startLoop(custom);
    const done = await pollRun(run.id, ['done', 'failed'], 20000);
    expect(done.status).toBe('failed');
    expect(getChapter(db, bookId, 2)!.status).toBe('needs_human');
    const ch3Steps = listSteps(db, run.id).filter((s) => s.chapterId === getChapter(db, bookId, 3)!.id);
    expect(ch3Steps.length).toBe(0);
  }, 30000);

  it('场景三：ch2 进行中 cancel → run cancelled、ch3 无 step 行、被中止 step failed', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    const slow = createMockProvider({
      draft: { textFn: (m) => makeMockDraft(m.chapterNo ?? 1), chunks: 40, chunkDelayMs: 150 },
      qc: { text: 'OVERALL: 9' },
      rewrite: { text: 'OVERALL: 9' },
      summarize: { text: 'SUMMARY: x' },
    });
    startLoop(slow);
    // 等 ch2 draft inflight
    const deadline = Date.now() + 15000;
    let ch2StepId: string | null = null;
    while (Date.now() < deadline) {
      const steps = listSteps(db, run.id);
      const ch2 = steps.find((s) => s.step === 'draft' && s.chapterId === getChapter(db, bookId, 2)!.id);
      if (ch2 && ch2.status === 'inflight') {
        ch2StepId = ch2.id;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(ch2StepId).not.toBeNull();
    updateRunStatus(db, run.id, 'cancelled'); // 服务侧 cancel 语义
    // 等 ch2 draft step 落 failed（abort 传播 ≤400ms 轮询 + chunk 粒度）
    const failDeadline = Date.now() + 8000;
    let failed = false;
    while (Date.now() < failDeadline) {
      const st = listSteps(db, run.id).find((x) => x.id === ch2StepId)!;
      if (st.status === 'failed') {
        failed = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(failed).toBe(true);
    const fin = getRun(db, run.id)!;
    expect(fin.status).toBe('cancelled');
    const steps = listSteps(db, run.id);
    const ch3Steps = steps.filter((s) => s.chapterId === getChapter(db, bookId, 3)!.id);
    expect(ch3Steps.length).toBe(0);
  }, 30000);

  it('场景四：pause 于 ch1 进行中 → ch1 完成后 paused、ch2 未启动；resume 后继续', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    const slow = createMockProvider({
      draft: { textFn: (m) => makeMockDraft(m.chapterNo ?? 1), chunks: 30, chunkDelayMs: 120 },
      qc: { text: 'OVERALL: 9' },
      rewrite: { text: 'OVERALL: 9' },
      summarize: { text: 'SUMMARY: x' },
    });
    startLoop(slow);
    // ch1 draft inflight 时 pause（不 abort 当前章）
    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      const steps = listSteps(db, run.id);
      const ch1 = steps.find((s) => s.step === 'draft' && s.chapterId === getChapter(db, bookId, 1)!.id);
      if (ch1 && ch1.status === 'inflight') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    updateRunStatus(db, run.id, 'paused');
    await pollRun(run.id, ['paused'], 15000);
    const ch2Steps = listSteps(db, run.id).filter((s) => s.chapterId === getChapter(db, bookId, 2)!.id);
    expect(ch2Steps.length).toBe(0); // ch2 未启动
    // resume
    updateRunStatus(db, run.id, 'queued');
    await pollRun(run.id, ['done'], 30000);
    expect(getChapter(db, bookId, 3)!.status).toBe('done');
  }, 60000);

  it('场景五（G1 对账卡接线钉）：loop tick 驱动 daily 对账落行=恰一行 + 合成 run 尾钩子落行', async () => {
    // 授权条款 8「隔离库合成 run 验证定时器与读数形态」的套件内实证：
    // 前序场景的 loop tick 已触发 maybeRunDailyReconcile（day UNIQUE→恰一行）；
    // 场景一全 mock run done→run_tail 钩子落行。本用例只读断言，不新起写入。
    await new Promise((r) => setTimeout(r, 900)); // 保证至少一个完整 loop 迭代（含 sleep(500)）已收尾
    const daily = db.prepare("SELECT day, drift_count AS driftCount FROM reconcile_log WHERE type='daily' ORDER BY day DESC").all() as Array<{ day: string; driftCount: number }>;
    expect(daily).toHaveLength(1); // 日锚+节流：多 tick 只落一行（空库读数 drift=0）
    const todayUtc = new Date().toISOString().slice(0, 10);
    expect(daily[0]!.day).toBe(todayUtc);
    expect(daily[0]!.driftCount).toBe(0);
    const tail = (db.prepare("SELECT COUNT(*) AS n FROM reconcile_log WHERE type='run_tail'").get() as { n: number }).n;
    expect(tail).toBeGreaterThanOrEqual(1); // 合成 run 走完管线，尾钩子读数行在场
  });

  // S4-E1：config_hot_reload_invalid 事件接线（DEC-2026-1206-04 / S3-A R2 挂账接档）。
  // 测试 env 下 INKFORGE_PROVIDERS_FILE 指向不可读路径（setup.env.ts）→ 每章边界热载 invalid 恒触发，
  // 为捕获断言提供确定性触发源；mock provider 走默认全过。
  it('S4-E1 场景一：热载 invalid → emit {run.notice, config_hot_reload_invalid}（runId 匹配、message 非空）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    const events = startLoopCapture(createDefaultMockProvider());
    await pollRun(run.id, ['done'], 20000);
    const notices = events.filter((e): e is Extract<RunEvent, { type: 'run.notice' }> & { code: 'config_hot_reload_invalid' } => e.type === 'run.notice' && e.code === 'config_hot_reload_invalid');
    expect(notices.length).toBeGreaterThanOrEqual(1); // 章边界热载 invalid 至少触发一次
    const n = notices[0]!;
    expect(n.type).toBe('run.notice');
    expect(n.runId).toBe(run.id);
    expect(n.message.length).toBeGreaterThan(0);
  }, 30000);

  it('S4-E1 场景二：invalid 不中断 run → 三章按旧配置继续完成（run done）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    startLoopCapture(createDefaultMockProvider());
    const done = await pollRun(run.id, ['done'], 20000);
    expect(done.status).toBe('done'); // 保留旧份语义：事件接线不破坏续跑
    for (const no of [1, 2, 3]) expect(getChapter(db, bookId, no)!.status).toBe('done');
  }, 30000);

  it('S4-E1 场景三：mock=true 不热载不发射（捕获数组无 run.notice；D-S3-2 语义钉死）', async () => {
    const bookId = makeBook();
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 3 } });
    const events = startLoopCapture(createDefaultMockProvider(), { INKFORGE_MOCK: '1' });
    await pollRun(run.id, ['done'], 20000);
    expect(getRun(db, run.id)!.status).toBe('done');
    expect(events.filter((e) => e.type === 'run.notice' && e.code === 'config_hot_reload_invalid')).toHaveLength(0);
  }, 30000);
});
