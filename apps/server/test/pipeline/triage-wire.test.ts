import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { appendChapterVersion, setCurrentVersion } from '../../src/db/repositories/chapters';
import { listSteps } from '../../src/db/repositories/runs';
import { createMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import { pseudoDraft } from '../quality/fixtures';
import type { RunEvent } from '@inkforge/shared';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// 夹具=chapter.test.ts harness 同款（tmpdir+openDb+migrate+capturing()+第 4 章种入）。
// R6 修正②（DEC-2026-1203-09）：显式钉 INKFORGE_REFACTOR_L4_MEM=off（LEGAL_ENV 缺省即满足，写明防 sequence 次序耦合）。
// 隔离说明：off/on 逐字节对照使用独立 DB（同种子各一份），保证两 run 起点状态逐字节同源（qcreal.test 先例）。
const BASE_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
  INKFORGE_REFACTOR_L4_MEM: 'off',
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
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `inkforge-triage-wire-${tag}-`));
  dirs.push(dir);
  const db = openDb(path.join(dir, 't.db'));
  migrate(db);
  const bookId = createBook(db, { title: '分诊接线测试书', description: '这是一个修真世界的测试设定。' }).id;
  for (let i = 1; i <= 4; i++) {
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `twh${i}`,
      bookId,
      i,
      `第${i}章`,
      JSON.stringify({ goal: `推进到第${i}章`, beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }
  for (let i = 1; i <= 3; i++) {
    const v = appendChapterVersion(db, { chapterId: `twh${i}`, kind: 'draft', content: `【章${i}】第${i}章正文内容。`.repeat(20) });
    setCurrentVersion(db, `twh${i}`, v.id);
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
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, 2, ?)").run(
    `run-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: chapterNo, to: chapterNo }),
    new Date().toISOString(),
  );
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
}

// 分诊 mock 文本钉值（卡面 Task-C3）
const structureText = `VERDICT: structure\nCONFIDENCE: 0.9\nNOTE: 三处事件链断裂需整章重排`;
const falsePositiveText = `VERDICT: false_positive\nCONFIDENCE: 0.85\nNOTE: 情节推进与结尾钩子判定与前文事实不符，属误报`;
const lowConfText = `VERDICT: structure\nCONFIDENCE: 0.4\nNOTE: 存疑`;
const badParseText = `这不是分诊输出：OVERALL: 6`;

// qc 序（sequence 次序钉死）：第 1 次=L1（majorQc 判 rewrite/规则门 targeted），第 2 次=分诊（flag on 时），其后 repeat goodQc。
const majorQc = `OVERALL: 6
---
SEVERITY: major
DIMENSION: 节奏
QUOTE: 【章
COMMENT: 节奏拖沓，需压缩。`;

function scenarioProvider(triageText: string | undefined): LlmProvider {
  return createMockProvider({
    draft: { textFn: (m) => `【章${m.chapterNo}修】独有开头。` + pseudoDraft(480, 'xian') },
    qc: triageText === undefined
      ? { sequence: [{ text: majorQc }, { repeat: { text: 'OVERALL: 9' } }] }
      : { sequence: [{ text: majorQc }, { text: triageText }, { repeat: { text: 'OVERALL: 9' } }] },
    rewrite: { textFn: (m) => `【章${m.chapterNo}改】重写开头。` + pseudoDraft(480, 'gai') },
    summarize: { text: 'SUMMARY: 第4章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
  });
}

async function runOnce(
  db: Database,
  bookId: string,
  cfg: ReturnType<typeof loadConfig>,
  triageText: string | undefined,
): Promise<{ events: RunEvent[]; calls: Array<{ step: string; system: string; user: string }>; runId: string }> {
  const runId = freshRun(db, bookId, 4);
  const events: RunEvent[] = [];
  const cap = capturing(scenarioProvider(triageText));
  await runChapterPipeline({ db, provider: cap.provider, config: cfg, emit: (e) => events.push(e) }, { runId, bookId, chapterNo: 4 });
  return { events, calls: cap.calls, runId };
}

function rewriteCalls(calls: Array<{ step: string; user: string }>): Array<{ step: string; user: string }> {
  return calls.filter((c) => c.step === 'rewrite');
}

function rewriteStepJson(db: Database, runId: string): Record<string, unknown> | undefined {
  const row = db
    .prepare("SELECT output_json FROM run_steps WHERE run_id = ? AND step = 'rewrite' ORDER BY attempt DESC LIMIT 1")
    .get(runId) as { output_json: string | null } | undefined;
  if (!row?.output_json) return undefined;
  return JSON.parse(row.output_json) as Record<string, unknown>;
}

function notices(events: RunEvent[]): Array<{ code: string; message: string }> {
  return events.filter((e): e is Extract<RunEvent, { type: 'run.notice' }> => e.type === 'run.notice').map((e) => ({ code: e.code, message: e.message }));
}

function stripTs(events: RunEvent[]): unknown[] {
  return events.map((e) => ({ ...e, ts: '', runId: '' })); // ts/runId=每 run 固有随机，剥离后比对载荷逐字节
}

function versionParams(db: Database, versionId: string): Record<string, unknown> {
  const row = db.prepare('SELECT params_json FROM chapter_versions WHERE id = ?').get(versionId) as { params_json: string | null } | undefined;
  return row?.params_json ? (JSON.parse(row.params_json) as Record<string, unknown>) : {};
}

function currentVersionId(db: Database, bookId: string, chapterNo: number): string {
  const chId = (db.prepare('SELECT id FROM chapters WHERE book_id = ? AND chapter_no = ?').get(bookId, chapterNo) as { id: string }).id;
  return (db.prepare('SELECT current_version_id FROM chapters WHERE id = ?').get(chId) as { current_version_id: string }).current_version_id;
}

describe('⑤层分诊管线接线（L5-C Task-C3）', () => {
  it('flag on+structure（0.9）：rewrite 步 outputJson.triage.verdict.kind=structure 且 mode=full（rewrite user 含整章重写指令文案「按硬规则与蓝图整章重写」）', async () => {
    const on = seedDb('structure');
    const onEnv = loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'on' });
    const res = await runOnce(on.db, on.bookId, onEnv, structureText);
    const rw = rewriteCalls(res.calls);
    expect(rw.length).toBe(1);
    expect(rw[0]!.user).toContain('按硬规则与蓝图整章重写'); // 规则门对 majorQc 判 targeted → 结构分诊补判 full（覆盖生效锚）
    const json = rewriteStepJson(on.db, res.runId);
    expect(json).toBeDefined();
    const triage = json!.triage as { kind: string; verdict: { kind: string; confidence: number; note: string } } | undefined;
    expect(triage?.kind).toBe('parsed');
    expect(triage?.verdict.kind).toBe('structure');
    expect(triage?.verdict.confidence).toBe(0.9);
  }, 60000);

  it('flag on+false_positive（0.85）：无 rewrite 步行；notice(triage_false_positive) 在场；currentVersion（受检版）params.triageOverride 在场', async () => {
    // R6 修正①（DEC-2026-1203-09）：断言对象=currentVersion（受检版）——skip 即 break 时 currentVersion 即 best 候选，
    // 但 needs_human/shrinkGuard 介入可分叉，故禁断言 best 版、只钉受检版 params。
    const on = seedDb('fp');
    const onEnv = loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'on' });
    const res = await runOnce(on.db, on.bookId, onEnv, falsePositiveText);
    expect(rewriteCalls(res.calls)).toHaveLength(0); // run/step 不动=无 rewrite 步
    expect(listSteps(on.db, res.runId).some((s) => s.step === 'rewrite')).toBe(false);
    const ns = notices(res.events);
    expect(ns.some((n) => n.code === 'triage_false_positive' && n.message.includes('情节推进与结尾钩子判定与前文事实不符'))).toBe(true);
    const params = versionParams(on.db, currentVersionId(on.db, on.bookId, 4));
    const override = params.triageOverride as { verdict: { kind: string; confidence: number }; ts: string } | undefined;
    expect(override?.verdict.kind).toBe('false_positive');
    expect(override?.verdict.confidence).toBe(0.85);
    expect(typeof override?.ts).toBe('string');
  }, 60000);

  it('flag on+低置信（0.4）：notice(triage_skipped) message 含 low_confidence；mode=规则门结果（与 off 场景同 fixture 对照逐字节）', async () => {
    const off = seedDb('low-off');
    const offRes = await runOnce(off.db, off.bookId, loadConfig(BASE_ENV), undefined);
    const on = seedDb('low-on');
    const onRes = await runOnce(on.db, on.bookId, loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'on' }), lowConfText);
    const ns = notices(onRes.events);
    expect(ns.some((n) => n.code === 'triage_skipped' && n.message.includes('low_confidence'))).toBe(true);
    expect(rewriteCalls(onRes.calls)[0]!.user).toBe(rewriteCalls(offRes.calls)[0]!.user); // 回退恒走 chooseRewriteMode 现行判定（止损线锚）
  }, 60000);

  it('flag on+解析失败（mock 返回坏文）：notice(triage_skipped) 含 parse_failed；行为与 off 一致', async () => {
    const off = seedDb('parse-off');
    const offRes = await runOnce(off.db, off.bookId, loadConfig(BASE_ENV), undefined);
    const on = seedDb('parse-on');
    const onRes = await runOnce(on.db, on.bookId, loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'on' }), badParseText);
    const ns = notices(onRes.events);
    expect(ns.some((n) => n.code === 'triage_skipped' && n.message.includes('parse_failed'))).toBe(true);
    expect(rewriteCalls(onRes.calls)[0]!.user).toBe(rewriteCalls(offRes.calls)[0]!.user);
    // 回退路径事件与 off 一致，唯一定差异面=声明的 triage_skipped notice（计划钉定），对照剔除 run.notice/step.delta（流式时序固有抖动）
    const strip = (events: RunEvent[]) => stripTs(events).filter((e) => !['run.notice', 'step.delta'].includes((e as { type: string }).type));
    expect(strip(onRes.events)).toEqual(strip(offRes.events));
  }, 60000);

  it('shadow 单开：mode=规则门结果；rewrite outputJson.triageShadow 在场且无 triage 键；user 与 off 逐字节一致', async () => {
    const off = seedDb('shadow-off');
    const offRes = await runOnce(off.db, off.bookId, loadConfig(BASE_ENV), undefined);
    const shadow = seedDb('shadow-on');
    const shadowRes = await runOnce(shadow.db, shadow.bookId, loadConfig({ ...BASE_ENV, INKFORGE_REFACTOR_L5_TRIAGE_SHADOW: 'on' }), structureText);
    expect(rewriteCalls(shadowRes.calls)[0]!.user).toBe(rewriteCalls(offRes.calls)[0]!.user); // 影子开≠切流
    const json = rewriteStepJson(shadow.db, shadowRes.runId)!;
    const triageShadow = json.triageShadow as { kind: string; verdict: { kind: string } } | undefined;
    expect(triageShadow?.kind).toBe('parsed');
    expect(triageShadow?.verdict.kind).toBe('structure');
    expect(json.triage).toBeUndefined(); // 影不消费
    expect(notices(shadowRes.events).some((n) => n.code === 'triage_shadow')).toBe(true);
  }, 60000);

  it('flag off：事件/步表/rewrite user 与合入前逐字节一致（零变更锚）；分诊调用零发生（capturing 记录 qc 步调用次数=轮数，无额外调用）', async () => {
    const a = seedDb('off-a');
    const resA = await runOnce(a.db, a.bookId, loadConfig(BASE_ENV), undefined);
    const b = seedDb('off-b');
    const resB = await runOnce(b.db, b.bookId, loadConfig(BASE_ENV), undefined);
    expect(stripTs(resA.events)).toEqual(stripTs(resB.events));
    expect(listSteps(a.db, resA.runId).map((s) => `${s.step}:${s.status}`)).toEqual(listSteps(b.db, resB.runId).map((s) => `${s.step}:${s.status}`));
    expect(rewriteCalls(resA.calls)[0]!.user).toBe(rewriteCalls(resB.calls)[0]!.user);
    // 分诊调用零发生：qc 步调用次数=L1 轮数（round1+round2=2），无第 3 次额外调用
    expect(resA.calls.filter((c) => c.step === 'qc')).toHaveLength(2);
    expect(notices(resA.events)).toEqual([]); // off 零 notice
  }, 60000);
});
