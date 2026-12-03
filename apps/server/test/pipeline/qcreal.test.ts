import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { appendChapterVersion, setCurrentVersion } from '../../src/db/repositories/chapters';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import type { RunEvent } from '@inkforge/shared';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// 夹具=chapter.test.ts harness 同款（tmpdir+openDb+migrate+capturing()+第 4 章种入）。
// 隔离说明：summarize 步会向 foreshadowings 表写行（summarize.ts:145-150）——on 路径实时查询在 qc 时点取数，
// 共享 DB 下前一 run 的 summarize 写入会被后一 run 感知（off 路径管线头预载值不感知），污染 D-1 逐字节对照。
// 故每断言对使用独立 DB（同种子各一份），保证 off/on 两 run 起点状态逐字节同源。
const BASE_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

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

const dirs: string[] = [];

function seedDb(tag: string): { db: Database; bookId: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `inkforge-qcreal-${tag}-`));
  dirs.push(dir);
  const db = openDb(path.join(dir, 't.db'));
  migrate(db);
  const bookId = createBook(db, { title: '审校实时查询测试书', description: '这是一个修真世界的测试设定。' }).id;
  for (let i = 1; i <= 4; i++) {
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `qch${i}`,
      bookId,
      i,
      `第${i}章`,
      JSON.stringify({ goal: `推进到第${i}章`, beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }
  // 第 1-3 章种入版本 → 第 4 章 prevTexts/continuity 两锚非空（正常库 fixture 零降级）
  for (let i = 1; i <= 3; i++) {
    const v = appendChapterVersion(db, { chapterId: `qch${i}`, kind: 'draft', content: `【章${i}】第${i}章正文内容。`.repeat(20) });
    setCurrentVersion(db, `qch${i}`, v.id);
  }
  return { db, bookId };
}

afterAll(() => {
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
});

function freshRun(db: Database, bookId: string, chapterNo: number): string {
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, 1, ?)").run(
    `run-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: chapterNo, to: chapterNo }),
    new Date().toISOString(),
  );
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
}

async function runOnce(db: Database, bookId: string, runId: string, cfg: ReturnType<typeof loadConfig>): Promise<{ events: RunEvent[]; calls: Array<{ step: string; system: string; user: string }> }> {
  const events: RunEvent[] = [];
  const cap = capturing(createDefaultMockProvider());
  await runChapterPipeline({ db, provider: cap.provider, config: cfg, emit: (e) => events.push(e) }, { runId, bookId, chapterNo: 4 });
  return { events, calls: cap.calls };
}

function qcUser(calls: Array<{ step: string; user: string }>): string {
  const c = calls.find((x) => x.step === 'qc');
  expect(c).toBeDefined();
  return c!.user;
}

function qcOutputJson(db: Database, runId: string): Record<string, unknown> {
  const row = db
    .prepare("SELECT output_json FROM run_steps WHERE run_id = ? AND step = 'qc' ORDER BY attempt DESC LIMIT 1")
    .get(runId) as { output_json: string | null };
  return row.output_json ? (JSON.parse(row.output_json) as Record<string, unknown>) : {};
}

function notices(events: RunEvent[]): Array<{ code: string; message: string }> {
  return events.filter((e): e is Extract<RunEvent, { type: 'run.notice' }> => e.type === 'run.notice').map((e) => ({ code: e.code, message: e.message }));
}

describe('⑤层审校实时查询管线接线（L5-A Task-A5）', () => {
  it('flag on 零降级：qc 步 user 与 off 逐字节一致（同源取数 D-1 锚）', async () => {
    const off = seedDb('off');
    const offRes = await runOnce(off.db, off.bookId, freshRun(off.db, off.bookId, 4), loadConfig(BASE_ENV));
    const on = seedDb('on');
    const onRes = await runOnce(on.db, on.bookId, freshRun(on.db, on.bookId, 4), loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_QCREAL: 'on' }));
    expect(qcUser(onRes.calls)).toBe(qcUser(offRes.calls)); // 红即停：设计前提破线（D-1 同源承诺），非执行者 bug
  }, 60000);

  it('flag off：qc 步 user/快照/事件与合入前逐字节一致（零变更锚）；outputJson 无 qcSupplyShadow 键', async () => {
    const a = seedDb('a');
    const runA = freshRun(a.db, a.bookId, 4);
    const resA = await runOnce(a.db, a.bookId, runA, loadConfig(BASE_ENV));
    const b = seedDb('b');
    const runB = freshRun(b.db, b.bookId, 4);
    const resB = await runOnce(b.db, b.bookId, runB, loadConfig(BASE_ENV));
    const stripTs = (events: RunEvent[]) => events.map((e) => ({ ...e, ts: '', runId: '' })); // ts/runId=每 run 固有随机，剥离后比对载荷逐字节
    expect(stripTs(resA.events)).toEqual(stripTs(resB.events));
    expect(qcUser(resA.calls)).toBe(qcUser(resB.calls));
    expect(qcOutputJson(a.db, runA).qcSupplyShadow).toBeUndefined(); // off 零键
    expect(notices(resA.events)).toEqual([]); // off 零 notice
  }, 60000);

  it('shadow 单开：qc user 与 off 逐字节一致（影不改输入源）；outputJson.qcSupplyShadow.queries 长度 2 且含 origin', async () => {
    const off = seedDb('off2');
    const offRunId = freshRun(off.db, off.bookId, 4);
    const offRes = await runOnce(off.db, off.bookId, offRunId, loadConfig(BASE_ENV));
    const shadow = seedDb('shadow');
    const shadowRunId = freshRun(shadow.db, shadow.bookId, 4);
    await runOnce(shadow.db, shadow.bookId, shadowRunId, loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_QCREAL_SHADOW: 'on' }));
    const shadowJson = qcOutputJson(shadow.db, shadowRunId).qcSupplyShadow as { queries: Array<{ kind: string; origin: string; truncated: boolean; lastGoodUsed: boolean; level: string }>; level: string; failureRate: number; toolOverThreshold: boolean } | undefined;
    expect(shadowJson).toBeDefined();
    const off3 = seedDb('off3');
    const off3Res = await runOnce(off3.db, off3.bookId, freshRun(off3.db, off3.bookId, 4), loadConfig(BASE_ENV));
    expect(qcUser(off3Res.calls)).toBe(qcUser(offRes.calls)); // 影子 run 库独立对照（影不改输入源）
    expect(shadowJson!.queries).toHaveLength(2);
    expect(shadowJson!.queries.every((q) => q.origin.length > 0)).toBe(true);
    expect(shadowJson!.queries.map((q) => q.kind)).toEqual(['blueprint', 'continuity']);
    expect(shadowJson!.failureRate).toBe(0);
    expect(qcOutputJson(off.db, offRunId).qcSupplyShadow).toBeUndefined();
  }, 60000);

  it('flag on：run.notice 监听零 supply_manual（正常库 fixture 零降级——manual 场景由 qcsupply.test 单元面覆盖）', async () => {
    const on = seedDb('on2');
    const { events } = await runOnce(on.db, on.bookId, freshRun(on.db, on.bookId, 4), loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_QCREAL: 'on' }));
    expect(notices(events).some((n) => n.code === 'supply_manual')).toBe(false);
  }, 60000);
});
