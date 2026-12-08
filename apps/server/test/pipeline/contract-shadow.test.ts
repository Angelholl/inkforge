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
import { openDb, type Database } from '../../src/db/open';
import { migrate } from '../../src/db/migrate';
import { createBook, setBookStyleProfile } from '../../src/db/repositories/books';
import * as runsRepo from '../../src/db/repositories/runs';
import * as contractsRepo from '../../src/db/repositories/contracts';
import { collectContractSources } from '../../src/contract/collect';
import { compileContract } from '../../src/contract/compile';
import { createDefaultMockProvider, createMockProvider } from '../../src/llm/mock';
import { pseudoDraft } from '../quality/fixtures';
import { STYLE_DIMENSIONS } from '@inkforge/shared';
import { runChapterPipeline } from '../../src/pipeline/chapter';

// harness 沿 test/pipeline/chapter.test.ts 既有 mock provider 夹具；六源夹具沿 test/contract/collect.test.ts
const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};
const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

function insertProfileRow(db: Database, id: string): { rulesJson: string; samplesJson: string } {
  // compileContract 钉死七维 dims 全键非空 → 夹具按 STYLE_DIMENSIONS 全量生成
  const dims = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, '从容']));
  const axes = { 叙述温度: 50, 语言密度: 50, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
  const rulesJson = JSON.stringify({ rulesText: '短句为主。', dims, axes });
  const samplesJson = JSON.stringify([{ id: 's1', text: '样本一。' }, { id: 's2', text: '样本二。' }]);
  db.prepare(
    'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, '档案', 'src/x.txt', 'hash', 1, rulesJson, samplesJson, JSON.stringify(VOICE), new Date().toISOString());
  return { rulesJson, samplesJson };
}

/** 绑定带快照：boundAt 已退出契约面（主审直修，回归见 collect.test.ts live 回落用例），带不带快照 hash 均稳定。 */
function bindProfile(id: string): void {
  const { rulesJson, samplesJson } = insertProfileRow(db, id);
  setBookStyleProfile(db, bookId, id, { profileId: id, version: 1, rulesJson, samplesJson });
}

const blockerQc = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 引文锚定测试块（blocker）`;

/** qc 首调 blocker、之后恒 good（计数闭包，防 sequence 耗尽）；draft/rewrite 文样沿 chapter.test.ts 场景二。 */
function rewriteRoundProvider() {
  let qcCalls = 0;
  return createMockProvider({
    draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'xian') },
    qc: { textFn: () => (qcCalls++ === 0 ? blockerQc : 'OVERALL: 9') },
    rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'gai') },
    summarize: { text: 'SUMMARY: 推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
  });
}

let db: Database;
let dir: string;
let bookId: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-contract-shadow-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBookWithSixSources();
  insertChapter(1);
});

function createBookWithSixSources(): string {
  return createBook(db, { title: '影子测书', description: '一段非空描述。', outline: '大纲：示例卷一。' }).id;
}

function insertChapter(no: number): string {
  const cid = `ch-shadow-${no}`;
  db.prepare(
    'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(cid, bookId, no, `第${no}章`, JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
  return cid;
}

function freshRun(contractHash?: string, maxRounds = 1): string {
  const id = runsRepo.createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 1 }, contractHash }).id;
  db.prepare('UPDATE runs SET max_rounds = ? WHERE id = ?').run(maxRounds, id);
  return id;
}

/** 六源齐备前提：契约编译产 64hex（供 CONTRACT 开的用例取 contractHash 钉 run）。 */
function pinHash(): string {
  const config = loadConfig(LEGAL_ENV);
  const { hash } = compileContract(collectContractSources(db, bookId, config, 1));
  return hash;
}

function versionRows(runId: string): Array<{ id: string; kind: string }> {
  return db.prepare('SELECT id, kind FROM chapter_versions WHERE run_id = ? ORDER BY rowid').all(runId) as Array<{ id: string; kind: string }>;
}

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

describe('影子快照旁路（flag INKFORGE_REFACTOR_L1_CONTRACT_SHADOW）', () => {
  it('双 flag 开：影子行数==版本行数（对账等式）+ 形状钉', async () => {
    bindProfile('p-both');
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT: 'on', INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' });
    const runId = freshRun(pinHash(), 2);
    const outcome = await runChapterPipeline({ db, provider: rewriteRoundProvider(), config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    expect(['done', 'degraded']).toContain(outcome.status);
    const versions = versionRows(runId);
    const snaps = contractsRepo.listPromptSnapshotsByRun(db, runId);
    expect(snaps.length).toBe(versions.length);
    expect(versions[0]!.kind).toBe('draft');
    const versionIds = versions.map((v) => v.id);
    for (const s of snaps) {
      expect(['draft', 'rewrite']).toContain(s.step);
      expect(versionIds).toContain(s.versionId!);
      expect(s.slotReport).toBeTruthy();
      expect(s.slotReport!.length).toBeGreaterThan(0);
      expect(s.slotReport![0]).toEqual({ name: expect.any(String), requestedChars: expect.any(Number), usedChars: expect.any(Number), truncated: expect.any(Boolean) });
    }
    // systemText/userText 非空串经仓储断言（listPromptSnapshotsByRun 不带文本列，直查表）
    const rows = db.prepare('SELECT system_text, user_text FROM prompt_snapshots WHERE run_id = ?').all(runId) as Array<{ system_text: string; user_text: string }>;
    for (const r of rows) {
      expect(r.system_text.length).toBeGreaterThan(0);
      expect(r.user_text.length).toBeGreaterThan(0);
    }
  }, 30000);

  it('仅 CONTRACT 开（SHADOW off）：钉版生效但影子零行', async () => {
    bindProfile('p-only-contract');
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT: 'on' });
    const runId = freshRun(pinHash());
    const run = runsRepo.getRun(db, runId)!;
    expect(run.contractHash).toMatch(/^[0-9a-f]{64}$/);
    await runChapterPipeline({ db, provider: createDefaultMockProvider(), config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM prompt_snapshots WHERE run_id = ?').get(runId) as { n: number }).n).toBe(0);
  }, 30000);

  it('仅 SHADOW 开（CONTRACT off）：快照落库且 run.contractHash 为 NULL', async () => {
    bindProfile('p-only-shadow');
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' });
    const runId = freshRun(undefined, 2);
    const run = runsRepo.getRun(db, runId)!;
    expect(run.contractHash).toBeUndefined();
    await runChapterPipeline({ db, provider: rewriteRoundProvider(), config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    const versions = versionRows(runId);
    const snaps = contractsRepo.listPromptSnapshotsByRun(db, runId);
    expect(snaps.length).toBe(versions.length);
  }, 30000);

  it('resume 复用分支：快照 ≤ 版本且缺失行=复用版本（对账口径防假漂移）', async () => {
    // 独立素书（无风格绑定，沿 chapter.test.ts 场景一形态）：第一趟在影子开关出现前完成（模拟存量 run）
    const plainBookId = createBook(db, { title: '续跑素书', description: '素书描述。' }).id;
    db.prepare(
      'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
    ).run('ch-resume-1', plainBookId, 1, '第1章', JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
    const runId = runsRepo.createRun(db, { bookId: plainBookId, mode: 'generate', chapterScope: { from: 1, to: 1 } }).id;
    const configShadowOff = loadConfig(LEGAL_ENV);
    const outcome1 = await runChapterPipeline({ db, provider: createDefaultMockProvider(), config: configShadowOff, emit: () => {} }, { runId, bookId: plainBookId, chapterNo: 1 });
    expect(outcome1.status).toBe('done');
    const draftVersions = versionRows(runId);
    expect(draftVersions.map((v) => v.kind)).toEqual(['draft']);
    const draftId = draftVersions[0]!.id;
    // 第二趟：SHADOW 开 + resumeFrom='qc' 重入，draft 复用不重生成；qc blocker→good 走一轮 rewrite 产新版本
    db.prepare('UPDATE runs SET max_rounds = 2 WHERE id = ?').run(runId);
    const configShadowOn = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' });
    const outcome2 = await runChapterPipeline(
      { db, provider: rewriteRoundProvider(), config: configShadowOn, emit: () => {} },
      { runId, bookId: plainBookId, chapterNo: 1, resumeFrom: 'qc' },
    );
    expect(outcome2.status).toBe('done');
    const versions = versionRows(runId);
    const snaps = contractsRepo.listPromptSnapshotsByRun(db, runId);
    expect(snaps.length).toBeLessThanOrEqual(versions.length);
    const versionIds = new Set(versions.map((v) => v.id));
    const snapVersionIds = new Set(snaps.map((s) => s.versionId!));
    const missing = [...versionIds].filter((id) => !snapVersionIds.has(id));
    expect(missing).toEqual([draftId]); // 被复用的 draft 版本无快照
    for (const s of snaps) {
      expect(s.step).toBe('rewrite'); // 快照只记新建版本（复用 draft 不产快照）
      expect(versionIds.has(s.versionId!)).toBe(true);
    }
  }, 60000);
});
