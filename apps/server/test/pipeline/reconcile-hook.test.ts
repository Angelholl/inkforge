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
import { collectContractSources } from '../../src/contract/collect';
import { compileContract } from '../../src/contract/compile';
import * as contractsRepo from '../../src/db/repositories/contracts';
import { createDefaultMockProvider, createMockProvider } from '../../src/llm/mock';
import { pseudoDraft } from '../quality/fixtures';
import { STYLE_DIMENSIONS } from '@inkforge/shared';
import { runChapterPipeline } from '../../src/pipeline/chapter';

// harness 沿 contract-shadow.test.ts；钉值：finalize 落 run_tail / 双 flag off 记零 / 失败路径不挂
const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};
const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

const blockerQc = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 引文锚定测试块（blocker）`;

/** qc 首调 blocker、之后恒 good；draft/rewrite 文样沿 chapter.test.ts 场景二。 */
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

function insertProfileRow(id: string): { rulesJson: string; samplesJson: string } {
  const dims = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, '从容']));
  const axes = { 叙述温度: 50, 语言密度: 50, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
  const rulesJson = JSON.stringify({ rulesText: '短句为主。', dims, axes });
  const samplesJson = JSON.stringify([{ id: 's1', text: '样本一。' }, { id: 's2', text: '样本二。' }]);
  db.prepare(
    'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, '档案', 'src/x.txt', 'hash', 1, rulesJson, samplesJson, JSON.stringify(VOICE), new Date().toISOString());
  return { rulesJson, samplesJson };
}

function bindProfile(id: string): void {
  const { rulesJson, samplesJson } = insertProfileRow(id);
  setBookStyleProfile(db, bookId, id, { profileId: id, version: 1, rulesJson, samplesJson });
}

function insertChapter(no: number): string {
  const cid = `ch-hook-${no}`;
  db.prepare(
    'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(cid, bookId, no, `第${no}章`, JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
  return cid;
}

function freshRun(contractHash?: string, maxRounds = 2): string {
  const id = runsRepo.createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 1 }, contractHash }).id;
  db.prepare('UPDATE runs SET max_rounds = ? WHERE id = ?').run(maxRounds, id);
  return id;
}

/** 六源齐备：契约编译+ensureContractVersion（生产写点=routes.ts:881 run 创建时，直种须同形），返回 hash 钉 run。 */
function pinHash(): string {
  const config = loadConfig(LEGAL_ENV);
  const { hash, bodyJson } = compileContract(collectContractSources(db, bookId, config, 1));
  contractsRepo.ensureContractVersion(db, { bookId, hash, bodyJson });
  return hash;
}

function tailRows(runId: string): Array<Record<string, unknown>> {
  return db.prepare("SELECT * FROM reconcile_log WHERE type='run_tail' AND run_id = ?").all(runId) as Array<Record<string, unknown>>;
}

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-reconcile-hook-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '钩子测书', description: '一段非空描述。', outline: '大纲：示例卷一。' }).id;
  insertChapter(1);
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

describe('对账钩子接线（Task-2E 钉值 3 it）', () => {
  it('finalize 落 run_tail 行：SHADOW on 1:1 零漂移', async () => {
    bindProfile('p-hook-shadow');
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT: 'on', INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' });
    const runId = freshRun(pinHash());
    const outcome = await runChapterPipeline({ db, provider: rewriteRoundProvider(), config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    expect(['done', 'degraded']).toContain(outcome.status);
    const rows = tailRows(runId);
    expect(rows.length).toBe(1);
    expect(rows[0]!.version_count).toBe(rows[0]!.snapshot_count);
    expect(rows[0]!.drift_count).toBe(0);
  }, 60000);

  it('双 flag off 照跑记零（D5 读数连续性）', async () => {
    const config = loadConfig(LEGAL_ENV);
    const runId = freshRun(undefined, 1);
    const outcome = await runChapterPipeline({ db, provider: createDefaultMockProvider(), config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    const rows = tailRows(runId);
    expect(rows.length).toBe(1);
    expect(rows[0]!.snapshot_count).toBe(0);
    expect(rows[0]!.version_count).toBeGreaterThanOrEqual(1);
    expect(rows[0]!.drift_count).toBe(0); // 版本全为合法缺失（done 步锚定无 snapshotError）
  }, 60000);

  it('失败路径不挂：管线抛错无 run_tail 行', async () => {
    const config = loadConfig(LEGAL_ENV);
    const runId = freshRun(undefined, 1);
    const provider = createMockProvider({ draft: { error: 'timeout', afterMs: 1 } });
    await expect(runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId, chapterNo: 1 })).rejects.toThrowError();
    expect(tailRows(runId).length).toBe(0);
  }, 60000);
});
