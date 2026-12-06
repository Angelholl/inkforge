import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import * as contractsRepo from '../../src/db/repositories/contracts';
import { ensureOperatorSeeds } from '../../src/guidance/library';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import type { RunEvent } from '@inkforge/shared';
import type { ContractBody } from '../../src/contract/types';

let db: Database;
let dir: string;
let bookId: string;

const LEGAL_ENV = {
  INKFORGE_REFACTOR_L1_CONTRACT: 'on',
  INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on', // prompt_snapshots 写入面（影子开关=快照写点，chapter.ts:155）
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

function contractBodyJson(axes: Record<string, number>): string {
  const body: ContractBody = {
    schemaVersion: 1,
    sources: { bookId: 'b1', compileChapterNo: 4, descriptionSha256: 'd', style: { primaryProfileId: 'p', auxProfileIds: [], dimsSource: {}, sampleIds: [], metricsSha256: 'm' }, landingWordsSha256: 'l' },
    styleProfile: { rulesText: '', dims: { '语言与描写': '', '特色词汇': '', '结构与节奏': '', '情感基调': '', '尺度': '', '叙述方式': '' }, axes, terms: [], freqTerms: [] },
    voice: { medianSentenceLen: 20, p90SentenceLen: 34, dialogueRatio: 0.3, uniqueCharRatio: 0.6 },
    fewshot: { enabled: false },
    landingWords: { h: [], l: [] },
    gateParams: { styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20, budgetProfile: 'draft' },
    priority: { derived: [], independent: [] },
    operatorInput: {},
  };
  return JSON.stringify(body);
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-op-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '算子接线测试书', description: '这是一个修真世界的测试设定。' }).id;
  db.prepare(
    "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
  ).run('ch4', bookId, 4, '第4章', JSON.stringify({ goal: '推进到第4章', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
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

function freshRun(chapterNo: number, contractHash?: string): string {
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, contract_hash, created_at) VALUES(?,?, 'generate', ?, 1, ?, ?)").run(
    `run-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: chapterNo, to: chapterNo }),
    contractHash ?? null,
    new Date().toISOString(),
  );
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
}

async function runOnce(runId: string, cfg: ReturnType<typeof loadConfig>): Promise<{ events: RunEvent[]; draftUser: string; draftSystem: string; qcUser: string }> {
  const events: RunEvent[] = [];
  const calls: Array<{ step: string; system: string; user: string }> = [];
  const provider = {
    complete: async (req: import('../../src/llm/types').CompletionRequest) => {
      calls.push({ step: String((req.meta as { step?: string } | undefined)?.step ?? ''), system: req.system ?? '', user: req.user ?? '' });
      return createDefaultMockProvider().complete(req);
    },
  };
  await runChapterPipeline({ db, provider, config: cfg, emit: (e) => events.push(e) }, { runId, bookId, chapterNo: 4 });
  const snapDraft = db.prepare('SELECT user_text FROM prompt_snapshots WHERE run_id = ? AND step = ? ORDER BY created_at DESC LIMIT 1').get(runId, 'draft') as { user_text: string } | undefined;
  return { events, draftUser: snapDraft?.user_text ?? '', draftSystem: calls.filter((c) => c.step === 'draft').map((c) => c.system).join('\n'), qcUser: calls.filter((c) => c.step === 'qc').map((c) => c.user).join('\n') };
}

describe('②层算子管线接线（L2-C Task-C5）', () => {
  it('flag on + 命中档（axes=节奏 80，第 4 章）：draft user 含【写法要点·本章】与三条实例化短句；METHOD_SLOT_TEXT 不出现（收编生效）', async () => {
    ensureOperatorSeeds(db);
    contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-hit', bodyJson: contractBodyJson({ 节奏: 80 }) });
    const runId = freshRun(4, 'h-hit');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const { events, draftUser } = await runOnce(runId, cfg);
    expect(draftUser).toContain('【写法要点·本章】');
    expect(draftUser).toContain('本章完成一次「目标→行动→收获」闭环');
    expect(draftUser).toContain('章尾留改变下一章前提的钩子');
    expect(draftUser).toContain('压抑不过量');
    expect(draftUser).not.toContain('【本章写法要点】'); // METHOD_SLOT_TEXT 收编（render.ts 常量头）
    expect(events.some((e) => e.type === 'run.notice' && e.code === 'guidance_minimal_safe')).toBe(false);
  });

  it('flag off + 同 fixture：draft user 含 METHOD_SLOT_TEXT、不含【写法要点·本章】（零变更）', async () => {
    const runId = freshRun(4, 'h-hit');
    const cfg = loadConfig(LEGAL_ENV);
    const { events, draftUser, draftSystem } = await runOnce(runId, cfg);
    expect(draftSystem).toContain('【本章写法要点】');
    expect(draftUser).not.toContain('【写法要点·本章】');
    expect(events.some((e) => e.type === 'run.notice')).toBe(false);
  });

  it('flag on + 稀疏档（axes={}）：fallback 算子注入 + run.notice(guidance_minimal_safe) 在场', async () => {
    contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-sparse', bodyJson: contractBodyJson({}) });
    const runId = freshRun(4, 'h-sparse');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const { events, draftUser } = await runOnce(runId, cfg);
    expect(draftUser).toContain('本章保持「目标→行动→收获」推进');
    expect(draftUser).toContain('章尾留改变下一章前提的钩子，禁空悬。');
    expect(events.some((e) => e.type === 'run.notice' && e.code === 'guidance_minimal_safe')).toBe(true);
  });

  it('flag on + 无 contract_hash：无 operator 块、METHOD_SLOT_TEXT 照旧、notice(guidance_skipped) 含 no_contract_hash', async () => {
    const runId = freshRun(4);
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const { events, draftUser, draftSystem } = await runOnce(runId, cfg);
    expect(draftUser).not.toContain('【写法要点·本章】');
    expect(draftSystem).toContain('【本章写法要点】');
    const notice = events.find((e) => e.type === 'run.notice' && e.code === 'guidance_skipped');
    expect(notice && 'message' in notice ? notice.message : '').toContain('no_contract_hash');
  });

  it('flag on + hash 指向不存在行 / bodyJson 坏形：skip + notice，METHOD_SLOT_TEXT 照旧', async () => {
    const runIdA = freshRun(4, 'h-no-such');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const rA = await runOnce(runIdA, cfg);
    expect(rA.draftSystem).toContain('【本章写法要点】');
    const nA = rA.events.find((e) => e.type === 'run.notice' && e.code === 'guidance_skipped');
    expect(nA && 'message' in nA ? nA.message : '').toContain('contract_row_missing');
    db.prepare("INSERT INTO contract_versions(id, book_id, hash, body_json, created_at) VALUES(?,?,?,?,?)").run('cv-bad', bookId, 'h-bad', '{not-json', new Date().toISOString());
    const runIdB = freshRun(4, 'h-bad');
    const rB = await runOnce(runIdB, cfg);
    expect(rB.draftSystem).toContain('【本章写法要点】');
    const nB = rB.events.find((e) => e.type === 'run.notice' && e.code === 'guidance_skipped');
    expect(nB && 'message' in nB ? nB.message : '').toContain('contract_body_corrupt');
  });

  it('shadow 单开（主 off）：notice(guidance_shadow) 含正选三条；user 无 operator 块且 METHOD_SLOT_TEXT 照旧', async () => {
    const runId = freshRun(4, 'h-hit');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR_SHADOW: 'on' });
    const { events, draftUser, draftSystem } = await runOnce(runId, cfg);
    const n = events.find((e) => e.type === 'run.notice' && e.code === 'guidance_shadow');
    expect(n && 'message' in n ? n.message : '').toContain('[op-beat-loop,op-hook-rotation,op-payoff-ratio]');
    expect(draftUser).not.toContain('【写法要点·本章】');
    expect(draftSystem).toContain('【本章写法要点】');
  });

  it('flag on + 命中档：qc 步 user 含 - op_beat_loop： 行与静态四判据共存（QC 正向项同步生成）', async () => {
    contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-hit2', bodyJson: contractBodyJson({ 节奏: 80 }) });
    const runId = freshRun(4, 'h-hit2');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const { qcUser } = await runOnce(runId, cfg);
    expect(qcUser).toContain('- op_beat_loop：');
    expect(qcUser).toContain('- openingHook：');
  });

  it('flag on + 8k 机（profile.overrides.contextWindow=8192）：user 无 operator 块、METHOD_SLOT_TEXT 照旧、qc user 无 - op_ 行', async () => {
    const runId = freshRun(4, 'h-hit');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    // S1-B 对齐（主审核准）：窄对象覆写 providers.local → profile.overrides（resolveRole 现读 config.llm）
    cfg.llm.profiles[0].overrides = { ...(cfg.llm.profiles[0].overrides ?? {}), contextWindow: 8192 };
    const { draftUser, draftSystem, qcUser } = await runOnce(runId, cfg);
    expect(draftUser).not.toContain('【写法要点·本章】');
    expect(draftSystem).toContain('【本章写法要点】');
    expect(qcUser).not.toContain('- op_');
  });
});
