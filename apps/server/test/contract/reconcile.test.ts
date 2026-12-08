import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { appendChapterVersion } from '../../src/db/repositories/chapters';
import { collectContractSources } from '../../src/contract/collect';
import { compileContract } from '../../src/contract/compile';
import { runTailReconcile, runDailyReconcile } from '../../src/contract/reconcile';
import { STYLE_DIMENSIONS } from '@inkforge/shared';

// 夹具沿 contract-shadow.test.ts 形态（六源样书：description 非空 + insertProfileRow + setBookStyleProfile）
const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};
const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

let db: Database;
let dir: string;
let bookId: string;
let config: ReturnType<typeof loadConfig>;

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

let chapterSeq = 0;

function insertChapter(): string {
  const no = ++chapterSeq;
  const cid = `ch-recon-${no}`;
  db.prepare(
    'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(cid, bookId, no, `第${no}章`, JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
  return cid;
}

/** 种入 1 run + 1 版本（draft）；默认锚定 done draft 步（outputVersionId，output_json 无 snapshotError）。 */
function seedRun(opts?: { kind?: 'pipeline' | 'polish'; stepStatus?: 'done' | 'inflight'; outputJson?: object; anchorStep?: boolean; contractHash?: string }): { runId: string; versionId: string; chapterId: string } {
  const runId = runsRepo.createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 1 }, kind: opts?.kind, contractHash: opts?.contractHash }).id;
  const chapterId = insertChapter();
  const version = appendChapterVersion(db, { chapterId, kind: 'draft', content: '正文。'.repeat(20), runId });
  if (opts?.anchorStep !== false) {
    const step = runsRepo.appendStep(db, { runId, chapterId, step: 'draft', attempt: 1 });
    runsRepo.markStep(db, step.id, { status: opts?.stepStatus ?? 'done', endedAt: new Date().toISOString(), outputVersionId: version.id, ...(opts?.outputJson ? { outputJson: opts.outputJson } : {}) });
  }
  return { runId, versionId: version.id, chapterId };
}

/** 1:1 场景（版本+快照+done 步锚定）→ runTailReconcile 落 run_tail 行。 */
function seedRunWithSnapshot(opts?: Parameters<typeof seedRun>[0]): { runId: string; versionId: string } {
  const { runId, versionId, chapterId } = seedRun(opts);
  contractsRepo.appendPromptSnapshot(db, { runId, bookId, chapterId, versionId, step: 'draft', systemText: '系统提示', userText: '用户提示', slotReport: [] });
  runTailReconcile(db, config, runId);
  return { runId, versionId };
}

function tailRow(runId: string): Record<string, unknown> | undefined {
  return db.prepare("SELECT * FROM reconcile_log WHERE type='run_tail' AND run_id = ? ORDER BY rowid DESC LIMIT 1").get(runId) as Record<string, unknown> | undefined;
}

function dailyRow(): Record<string, unknown> | undefined {
  return db.prepare("SELECT * FROM reconcile_log WHERE type='daily' ORDER BY rowid DESC LIMIT 1").get() as Record<string, unknown> | undefined;
}

function clearDaily(): void {
  db.prepare("DELETE FROM reconcile_log WHERE type='daily'").run();
}

beforeEach(() => {
  chapterSeq = 0;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-reconcile-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '对账测书', description: '一段非空描述。', outline: '大纲：示例卷一。' }).id;
  bindProfile('p-recon');
  config = loadConfig(LEGAL_ENV);
});

afterEach(() => {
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

describe('对账语义 8 it（Task-2D 钉值）', () => {
  it('全 1:1：drift=0 且计数齐', () => {
    const { runId } = seedRunWithSnapshot();
    expect(tailRow(runId)).toMatchObject({ snapshot_count: 1, version_count: 1, missing_count: 0, drift_count: 0, sample_total: 0, sample_ok: 0, runs_count: 1 });
  });

  it('复用缺失=合法缺失，drift=0（R2 口径防假漂移）', () => {
    // 版本有 done draft 步锚定、无快照、output_json 无 snapshotError（镜像 contract-shadow 用例 4 的 DB 态）
    const { runId } = seedRun();
    runTailReconcile(db, config, runId);
    expect(tailRow(runId)).toMatchObject({ snapshot_count: 0, version_count: 1, missing_count: 1, drift_count: 0 });
  });

  it('snapshotError 写失败=漂移', () => {
    const { runId } = seedRun({ outputJson: { usage: {}, snapshotError: 'write failed' } });
    runTailReconcile(db, config, runId);
    // E4 语义：missing_count=合法缺失；snapshotError 缺失不合法 → 只记 drift
    expect(tailRow(runId)).toMatchObject({ missing_count: 0, drift_count: 1 });
  });

  it('弃用版本缺失=漂移', () => {
    // 版本无快照、无任何步锚定（append 与 snapshot 间崩溃且步未 done）
    const { runId } = seedRun({ anchorStep: false });
    runTailReconcile(db, config, runId);
    expect(tailRow(runId)).toMatchObject({ missing_count: 0, drift_count: 1 });
  });

  it('scope 边界：polish run 与孤儿快照出界', () => {
    const pipeline = seedRunWithSnapshot();
    // polish run：版本无快照不计数
    seedRun({ kind: 'polish', anchorStep: false });
    // 孤儿快照（run_id 不在 runs 表=删书残留）
    db.prepare('INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      'orphan-snap', 'orphan-ver', 'gone', bookId, 'ch-recon-1', 'draft', 's', 'u', '[]', new Date().toISOString(),
    );
    clearDaily();
    expect(runDailyReconcile(db, config)).toBe('inserted');
    expect(dailyRow()).toMatchObject({ runs_count: 1, snapshot_count: 1, version_count: 1, missing_count: 0, drift_count: 0 });
    expect(tailRow(pipeline.runId)).toBeTruthy();
    expect(tailRow('gone')).toBeUndefined();
  });

  it('抽样 hash：源未漂 ok / description 漂 drift', () => {
    const { hash } = compileContract(collectContractSources(db, bookId, config, 1));
    const { runId, versionId } = seedRun({ contractHash: hash });
    contractsRepo.appendPromptSnapshot(db, { runId, bookId, chapterId: 'ch-recon-1', versionId, step: 'draft', systemText: 's', userText: 'u', slotReport: [] });
    const compiled = compileContract(collectContractSources(db, bookId, config, 1));
    contractsRepo.ensureContractVersion(db, { bookId, hash: compiled.hash, bodyJson: JSON.stringify(compiled.body) });
    clearDaily();
    expect(runDailyReconcile(db, config)).toBe('inserted');
    expect(dailyRow()).toMatchObject({ sample_total: 1, sample_ok: 1, drift_count: 0 });
    // 源漂移：改 description 后同日重跑（先删旧 daily 行）
    db.prepare('UPDATE books SET description = ? WHERE id = ?').run('漂移后的描述。', bookId);
    clearDaily();
    expect(runDailyReconcile(db, config)).toBe('inserted');
    expect(dailyRow()).toMatchObject({ sample_total: 1, sample_ok: 0, drift_count: 1 });
  });

  it('daily 幂等锚：同日双跑只一行，duplicate 静默', () => {
    seedRunWithSnapshot();
    seedRunWithSnapshot();
    clearDaily();
    expect(runDailyReconcile(db, config)).toBe('inserted');
    expect(runDailyReconcile(db, config)).toBe('duplicate');
    expect((db.prepare("SELECT COUNT(*) AS n FROM reconcile_log WHERE type='daily'").get() as { n: number }).n).toBe(1);
    // run_tail 行同日多行不受锚限制（两 run 各一行）
    expect((db.prepare("SELECT COUNT(*) AS n FROM reconcile_log WHERE type='run_tail'").get() as { n: number }).n).toBe(2);
  });

  it('漂移处置：drift>0 落行+ERROR 日志，不抛不回滚', () => {
    const { runId } = seedRun({ anchorStep: false }); // 场景 4 漂移库
    const before = {
      snaps: (db.prepare('SELECT COUNT(*) AS n FROM prompt_snapshots').get() as { n: number }).n,
      versions: (db.prepare('SELECT COUNT(*) AS n FROM chapter_versions').get() as { n: number }).n,
    };
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => runTailReconcile(db, config, runId)).not.toThrow();
    expect(spy).toHaveBeenCalled();
    expect(spy.mock.calls.map((c) => String(c[0])).join('\n')).toContain('[reconcile]');
    spy.mockRestore();
    expect(tailRow(runId)).toMatchObject({ drift_count: 1 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM prompt_snapshots').get() as { n: number }).n).toBe(before.snaps);
    expect((db.prepare('SELECT COUNT(*) AS n FROM chapter_versions').get() as { n: number }).n).toBe(before.versions);
  });
});
