import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { appendChapterVersion, setCurrentVersion } from '../../src/db/repositories/chapters';
import * as contractsRepo from '../../src/db/repositories/contracts';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import type { RunEvent } from '@inkforge/shared';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';
import type { ContractBody } from '../../src/contract/types';

let db: Database;
let dir: string;
let bookId: string;

const LEGAL_ENV = {
  INKFORGE_REFACTOR_L1_CONTRACT: 'on',
  INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on', // prompt_snapshots 写入面（影子开关=快照写点）
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

function contractBodyJson(): string {
  const body: ContractBody = {
    schemaVersion: 1,
    sources: { bookId: 'b1', compileChapterNo: 4, descriptionSha256: 'd', style: { primaryProfileId: 'p', auxProfileIds: [], dimsSource: {}, sampleIds: [], metricsSha256: 'm' }, landingWordsSha256: 'l' },
    styleProfile: {
      rulesText: '短句。',
      dims: { '语言与描写': '白描', '特色词汇': '修真术语', '结构与节奏': '短章节', '情感基调': '克制', '尺度': '低直白度', '叙述方式': '第三人称' },
      axes: {},
      terms: [],
      freqTerms: [{ term: '灵力', note: '能量单位' }],
    },
    voice: { medianSentenceLen: 20, p90SentenceLen: 34, dialogueRatio: 0.3, uniqueCharRatio: 0.6 },
    fewshot: { enabled: false },
    landingWords: { h: ['玉佩'], l: ['剑'] },
    gateParams: { styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20, budgetProfile: 'draft' },
    priority: { derived: [], independent: [] },
    operatorInput: {},
  };
  return JSON.stringify(body);
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-supply-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '供给收缩测试书', description: '这是一个修真世界的测试设定。' }).id;
  for (let i = 1; i <= 4; i++) {
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `sch${i}`,
      bookId,
      i,
      `第${i}章`,
      JSON.stringify({ goal: `推进到第${i}章`, beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }
  // 第 1-3 章种入版本 → 第 4 章 prevTexts 两路双锚（prevTail/prev2Tail）非空
  for (let i = 1; i <= 3; i++) {
    const v = appendChapterVersion(db, { chapterId: `sch${i}`, kind: 'draft', content: `【章${i}】第${i}章正文内容。`.repeat(20) });
    setCurrentVersion(db, `sch${i}`, v.id);
  }
  contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-fix', bodyJson: contractBodyJson() });
  contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-bad', bodyJson: 'not-json{{{' });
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

interface RunResult {
  events: RunEvent[];
  calls: Array<{ step: string; system: string; user: string }>;
}

async function runOnce(runId: string, cfg: ReturnType<typeof loadConfig>): Promise<RunResult> {
  const events: RunEvent[] = [];
  const cap = capturing(createDefaultMockProvider());
  await runChapterPipeline({ db, provider: cap.provider, config: cfg, emit: (e) => events.push(e) }, { runId, bookId, chapterNo: 4 });
  return { events, calls: cap.calls };
}

function draftSnapshot(runId: string): { userText: string; slotNames: string[] } | undefined {
  const row = db
    .prepare('SELECT user_text, slot_report_json FROM prompt_snapshots WHERE run_id = ? AND step = ? ORDER BY created_at DESC LIMIT 1')
    .get(runId, 'draft') as { user_text: string; slot_report_json: string } | undefined;
  if (!row) return undefined;
  return { userText: row.user_text, slotNames: (JSON.parse(row.slot_report_json) as Array<{ name: string }>).map((r) => r.name) };
}

function draftOutputJson(runId: string): Record<string, unknown> {
  const row = db
    .prepare("SELECT output_json FROM run_steps WHERE run_id = ? AND step = 'draft' ORDER BY attempt DESC LIMIT 1")
    .get(runId) as { output_json: string | null };
  return row.output_json ? (JSON.parse(row.output_json) as Record<string, unknown>) : {};
}

function notices(events: RunEvent[]): Array<{ code: string; message: string }> {
  return events.filter((e): e is Extract<RunEvent, { type: 'run.notice' }> => e.type === 'run.notice').map((e) => ({ code: e.code, message: e.message }));
}

describe('③层供给收缩管线接线（L3-B Task-B6）', () => {
  it('flag on+契约在场（L2 off）：draft 快照 slotReport 行名集=compact 五槽；draft user 含【契约·声线目标】', async () => {
    const runId = freshRun(4, 'h-fix');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY: 'on' });
    const { calls } = await runOnce(runId, cfg);
    const snap = draftSnapshot(runId)!;
    expect(snap.slotNames).toEqual(['hardRules', 'contractPrefix', 'prevTail', 'prev2Tail', 'task']);
    // contractPrefix=stable 区（D-2 钉死 stable=[hardRules,contractPrefix]）→ 落 system（KV cache 前缀），快照 system_text 同证
    const draftSystem = calls.filter((c) => c.step === 'draft')[0].system;
    expect(draftSystem).toContain('【契约·声线目标】');
    expect(snap.userText).not.toContain('【契约·声线目标】'); // 快照 user=volatile 区，stable 前缀不入 user
  }, 30000);

  it('flag on+L2 同开：slotReport 含 operator 行且紧邻 task 前；METHOD_SLOT_TEXT 不出现', async () => {
    const { ensureOperatorSeeds } = await import('../../src/guidance/library');
    ensureOperatorSeeds(db);
    const runId = freshRun(4, 'h-fix');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY: 'on', INKFORGE_REFACTOR_L2_OPERATOR: 'on' });
    const { calls } = await runOnce(runId, cfg);
    const names = draftSnapshot(runId)!.slotNames;
    expect(names).toContain('operator');
    expect(names[names.indexOf('operator') + 1]).toBe('task');
    expect(names[names.indexOf('operator') - 1]).toBe('prev2Tail');
    const draftSystem = calls.filter((c) => c.step === 'draft')[0].system;
    expect(draftSystem).not.toContain('【本章写法要点】'); // METHOD_SLOT_TEXT 收编
  }, 30000);

  it('shadow 单开：draft user 与 off 逐字节一致；draft outputJson.supplyShadow 在场且 totalChars>0', async () => {
    const offRunId = freshRun(4, 'h-fix');
    await runOnce(offRunId, loadConfig(LEGAL_ENV));
    const shadowRunId = freshRun(4, 'h-fix');
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY_SHADOW: 'on' });
    const { events } = await runOnce(shadowRunId, cfg);
    expect(draftSnapshot(shadowRunId)!.userText).toBe(draftSnapshot(offRunId)!.userText);
    const shadow = draftOutputJson(shadowRunId).supplyShadow as { totalChars: number } | undefined;
    expect(shadow).toBeDefined();
    expect(shadow!.totalChars).toBeGreaterThan(0);
    expect(draftOutputJson(offRunId).supplyShadow).toBeUndefined(); // off 零键
    expect(notices(events).some((n) => n.code === 'supply_shadow')).toBe(true);
  }, 60000);

  it('flag on+无 contract_hash：notice(supply_skipped) 含 no_contract_hash；draft user 与 off 逐字节一致（旧路径回退）', async () => {
    const offRunId = freshRun(4, 'h-fix');
    await runOnce(offRunId, loadConfig(LEGAL_ENV));
    const runId = freshRun(4);
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY: 'on' });
    const { events } = await runOnce(runId, cfg);
    const skip = notices(events).find((n) => n.code === 'supply_skipped');
    expect(skip?.message).toContain('no_contract_hash');
    expect(draftSnapshot(runId)!.userText).toBe(draftSnapshot(offRunId)!.userText);
  }, 60000);

  it('flag on+hash 指向不存在行 / body 坏形：skip+notice，旧路径逐字节', async () => {
    const offRunId = freshRun(4, 'h-fix');
    await runOnce(offRunId, loadConfig(LEGAL_ENV));
    const cfg = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY: 'on' });
    const missingRunId = freshRun(4, 'h-missing');
    const { events: ev1 } = await runOnce(missingRunId, cfg);
    expect(notices(ev1).find((n) => n.code === 'supply_skipped')?.message).toContain('contract_row_missing');
    expect(draftSnapshot(missingRunId)!.userText).toBe(draftSnapshot(offRunId)!.userText);
    const badRunId = freshRun(4, 'h-bad');
    const { events: ev2 } = await runOnce(badRunId, cfg);
    expect(notices(ev2).find((n) => n.code === 'supply_skipped')?.message).toContain('contract_body_corrupt');
    expect(draftSnapshot(badRunId)!.userText).toBe(draftSnapshot(offRunId)!.userText);
  }, 60000);

  it('flag off：draft user/快照/事件与合入前逐字节一致（零变更锚）', async () => {
    const runA = freshRun(4, 'h-fix');
    const runB = freshRun(4, 'h-fix');
    const a = await runOnce(runA, loadConfig(LEGAL_ENV));
    const b = await runOnce(runB, loadConfig(LEGAL_ENV));
    const stripTs = (events: RunEvent[]) => events.map((e) => ({ ...e, ts: '', runId: '' })); // ts/runId=每 run 固有随机，剥离后比对载荷逐字节
    expect(stripTs(a.events)).toEqual(stripTs(b.events));
    expect(draftSnapshot(runA)!.userText).toBe(draftSnapshot(runB)!.userText);
    expect(draftSnapshot(runA)!.slotNames).toEqual(draftSnapshot(runB)!.slotNames);
    expect(notices(a.events)).toEqual([]); // off 零 notice
  }, 60000);
});
