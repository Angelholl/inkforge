import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { prunePastRuns, maybeRunPrune } from '../../src/db/repositories/runCleanup';
import { getReconcileCounts } from '../../src/db/repositories/reconcile';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDefaultMockProvider } from '../../src/llm/mock';
import type { AppConfig } from '../../src/config';

// 往期 run 自动清理回归（owner 令 2026-12-09；decision-critic H1/C1-C5 安全带钉死）
const H = 3600_000;
const NOW_MS = Date.parse('2026-12-09T00:00:00Z');
const WINDOW_H = 168;
const iso = (ms: number) => new Date(ms).toISOString();

let dir: string;
let db: Database;

/** 夹具基座：书+章+正文版本（current_version_id 指向 cv1）；presetGrace=true 预置已过期的宽限锚。 */
function setupBase(presetGrace = true): void {
  db.prepare('INSERT INTO books(id, title, created_at, updated_at) VALUES(?,?,?,?)').run('b1', '书', iso(NOW_MS - 300 * H), iso(NOW_MS - 300 * H));
  db.prepare('INSERT INTO chapters(id, book_id, chapter_no, created_at, current_version_id) VALUES(?,?,?,?,?)').run('c1', 'b1', 1, iso(NOW_MS - 300 * H), 'cv1');
  db.prepare("INSERT INTO chapter_versions(id, chapter_id, kind, content, word_count, params_json, style_sample_ids_json, created_at, run_id) VALUES('cv1','c1','final','正文内容勿删',6,'{}','[]',?,?)").run(iso(NOW_MS - 300 * H), 'r-body-source');
  if (presetGrace) db.prepare('INSERT INTO app_meta(key, value) VALUES(?, ?)').run('run_prune_first_enabled_at', iso(NOW_MS - 200 * H));
}

function addRun(id: string, status: string, createdMs: number, endedMs?: number): void {
  db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at, ended_at) VALUES(?,'b1','generate',?, '{\"from\":1,\"to\":1}', ?, ?)").run(id, status, iso(createdMs), endedMs != null ? iso(endedMs) : null);
}

function addStepChain(runId: string): void {
  db.prepare("INSERT INTO run_steps(id, run_id, chapter_id, step, attempt, status) VALUES(?,?,'c1','draft',1,'done')").run(`rs-${runId}`, runId);
  db.prepare('INSERT INTO partial_outputs(run_step_id, content, updated_at) VALUES(?, ?, ?)').run(`rs-${runId}`, '半成品', iso(NOW_MS));
}

const count = (sql: string, ...args: (string | number | null)[]): number => (db.prepare(sql).get(...args) as { n: number }).n;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-runcleanup-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

afterEach(() => {
  try { db.close(); } catch { /* ignore */ }
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows 锁瞬态 */ }
});

describe('prunePastRuns（C1-C5 安全带）', () => {
  it('C1 谓词真值表：终态超窗删；活动态永不动；窗内终态留；cancelled 锚 ended_at（残稿抢救窗不压零）', () => {
    setupBase();
    addRun('r-old-done', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-old-failed', 'failed', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-old-cancelled', 'cancelled', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-old-cancelled-noend', 'cancelled', NOW_MS - 200 * H); // ended NULL → COALESCE 回落 created_at
    addRun('r-recent-done', 'done', NOW_MS - 10 * H, NOW_MS - 10 * H); // 窗内
    addRun('r-active-queued', 'queued', NOW_MS - 200 * H); // 活动态超窗仍不删
    addRun('r-active-running', 'running', NOW_MS - 200 * H);
    addRun('r-active-paused', 'paused', NOW_MS - 200 * H);
    addRun('r-cancelled-recentend', 'cancelled', NOW_MS - 200 * H, NOW_MS - 5 * H); // 创建超窗但 cancel 于近 → 锚 ended_at 窗内留

    const deleted = prunePastRuns(db, WINDOW_H, NOW_MS);
    expect(deleted).toBe(4); // r-old-done/failed/cancelled/cancelled-noend
    for (const id of ['r-old-done', 'r-old-failed', 'r-old-cancelled', 'r-old-cancelled-noend']) {
      expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', id)).toBe(0);
    }
    for (const id of ['r-recent-done', 'r-active-queued', 'r-active-running', 'r-active-paused', 'r-cancelled-recentend']) {
      expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', id)).toBe(1);
    }
  });

  it('C1 关闭：retentionHours=0 → 零删除（不记宽限锚）', () => {
    setupBase();
    addRun('r-old-done', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    expect(prunePastRuns(db, 0, NOW_MS)).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', 'r-old-done')).toBe(1);
  });

  it('C2 存量宽限：首调只记锚不删；宽限期内不删；满窗才删', () => {
    setupBase(false); // 不预置宽限锚
    addRun('r-old-done', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    expect(prunePastRuns(db, WINDOW_H, NOW_MS)).toBe(0); // 首次：记锚不删
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', 'r-old-done')).toBe(1);
    expect(prunePastRuns(db, WINDOW_H, NOW_MS + 100 * H)).toBe(0); // 宽限 100h<168h 未满
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', 'r-old-done')).toBe(1);
    expect(prunePastRuns(db, WINDOW_H, NOW_MS + 200 * H)).toBe(1); // 满窗 → 删
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', 'r-old-done')).toBe(0);
  });

  it('C3 分批：60 个超窗终态 run 全删（≤50/批，跨批）', () => {
    setupBase();
    for (let i = 0; i < 60; i++) addRun(`r-batch-${i}`, 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    expect(prunePastRuns(db, WINDOW_H, NOW_MS)).toBe(60);
    expect(count("SELECT COUNT(*) AS n FROM runs WHERE id LIKE 'r-batch-%'")).toBe(0);
  });

  it('C4 未评分盲评豁免：未评分引用的 run 不删；已评分引用的可删；blind_eval 行保留', () => {
    setupBase();
    addRun('r-bea', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-beb', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-scoa', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addRun('r-scob', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    db.prepare('INSERT INTO blind_eval(id, book_id, chapter_no, run_a_id, run_b_id, label_map_json, scores_json, created_at) VALUES(?,?,?,?,?,?,NULL,?)').run('be1', 'b1', 1, 'r-bea', 'r-beb', '{}', iso(NOW_MS));
    db.prepare('INSERT INTO blind_eval(id, book_id, chapter_no, run_a_id, run_b_id, label_map_json, scores_json, created_at, scored_at) VALUES(?,?,?,?,?,?,?,?,?)').run('be2', 'b1', 1, 'r-scoa', 'r-scob', '{}', '{"甲":8,"乙":6}', iso(NOW_MS), iso(NOW_MS));

    const deleted = prunePastRuns(db, WINDOW_H, NOW_MS);
    expect(deleted).toBe(2); // 仅 r-scoa/r-scob
    expect(count("SELECT COUNT(*) AS n FROM runs WHERE id IN ('r-bea','r-beb')")).toBe(2); // 未评分豁免
    expect(count("SELECT COUNT(*) AS n FROM runs WHERE id IN ('r-scoa','r-scob')")).toBe(0); // 已评分可删
    expect(count('SELECT COUNT(*) AS n FROM blind_eval')).toBe(2); // 记录面行保留
  });

  it('C5 正文零损+对账不变+记录面保留：chapter_versions/chapters/current_version_id 不变；存活 run 对账计数相等；decision_log/blind_eval 保留；旧 run 过程数据+遥测删、daily 行留', () => {
    setupBase();
    db.prepare("UPDATE chapter_versions SET run_id='r-old' WHERE id='cv1'").run(); // 正文版本溯源指向将删的 run（run_id 无 FK 裸列）
    addRun('r-old', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    addStepChain('r-old');
    db.prepare('INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, created_at) VALUES(?, NULL, ?, ?, ?)').run('ps-old', 'r-old', 'b1', iso(NOW_MS));
    db.prepare('INSERT INTO attribution_log(id, run_id, book_id, version_id, alarm, label, created_at) VALUES(?,?,?,?,?,?,?)').run('al-old', 'r-old', 'b1', 'v-old', 'l0_check', 'L0', iso(NOW_MS));
    db.prepare('INSERT INTO reconcile_log(id, type, run_id, runs_count, snapshot_count, version_count, missing_count, drift_count, sample_total, sample_ok, day, created_at) VALUES(?,?,?,?,0,1,0,0,0,0,?,?)').run('rl-old', 'run_tail', 'r-old', 1, '2026-12-01', iso(NOW_MS));
    db.prepare('INSERT INTO reconcile_log(id, type, run_id, runs_count, snapshot_count, version_count, missing_count, drift_count, sample_total, sample_ok, day, created_at) VALUES(?,?,?,?,0,1,0,0,0,0,?,?)').run('rl-daily', 'daily', null, 1, '2026-12-08', iso(NOW_MS));
    db.prepare('INSERT INTO decision_log(id, run_id, code, choice, created_at) VALUES(?,?,?,?,?)').run('dl-old', 'r-old', 'C1', 'A', iso(NOW_MS));
    // 存活 run（窗内）
    addRun('r-survive', 'done', NOW_MS - 10 * H, NOW_MS - 10 * H);
    addStepChain('r-survive');
    db.prepare('INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, created_at) VALUES(?, NULL, ?, ?, ?)').run('ps-survive', 'r-survive', 'b1', iso(NOW_MS));

    // 清理前不变量
    const cvBefore = db.prepare('SELECT content, word_count FROM chapter_versions WHERE id = ?').get('cv1') as { content: string; word_count: number };
    const curBefore = (db.prepare('SELECT current_version_id AS v FROM chapters WHERE id = ?').get('c1') as { v: string }).v;
    const recBefore = getReconcileCounts(db, 'r-survive');
    const dlBefore = count('SELECT COUNT(*) AS n FROM decision_log');

    expect(prunePastRuns(db, WINDOW_H, NOW_MS)).toBe(1); // 仅 r-old

    // 正文零损（run_id 悬空可接受——无 FK 裸列）
    expect(db.prepare('SELECT content, word_count FROM chapter_versions WHERE id = ?').get('cv1')).toEqual(cvBefore);
    expect((db.prepare('SELECT current_version_id AS v FROM chapters WHERE id = ?').get('c1') as { v: string }).v).toBe(curBefore);
    // 存活 run 对账计数相等
    expect(getReconcileCounts(db, 'r-survive')).toEqual(recBefore);
    // 记录面保留
    expect(count('SELECT COUNT(*) AS n FROM decision_log')).toBe(dlBefore);
    expect(count('SELECT COUNT(*) AS n FROM blind_eval')).toBe(0); // 本测试未建盲评
    // 旧 run 过程数据+遥测删
    expect(count('SELECT COUNT(*) AS n FROM run_steps WHERE run_id = ?', 'r-old')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM partial_outputs WHERE run_step_id = ?', 'rs-r-old')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM prompt_snapshots WHERE run_id = ?', 'r-old')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM attribution_log WHERE run_id = ?', 'r-old')).toBe(0);
    expect(count('SELECT COUNT(*) AS n FROM reconcile_log WHERE id = ?', 'rl-old')).toBe(0); // run_tail 删
    expect(count('SELECT COUNT(*) AS n FROM reconcile_log WHERE id = ?', 'rl-daily')).toBe(1); // daily 留
    // 存活 run 遥测未受累
    expect(count('SELECT COUNT(*) AS n FROM prompt_snapshots WHERE run_id = ?', 'r-survive')).toBe(1);
  });
});

describe('maybeRunPrune（节流包装+关闭态）', () => {
  it('runRetentionHours=0 → 关闭：零删除不抛', () => {
    setupBase();
    addRun('r-old-done', 'done', NOW_MS - 200 * H, NOW_MS - 200 * H);
    maybeRunPrune(db, { runRetentionHours: 0 } as AppConfig, NOW_MS);
    expect(count('SELECT COUNT(*) AS n FROM runs WHERE id = ?', 'r-old-done')).toBe(1);
  });
});

describe('cancel 写 ended_at（C1 前提，HTTP 钉死）', () => {
  it('POST /api/runs/:id/cancel → status=cancelled 且 ended_at 落库', async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-cancel-'));
    const config = loadConfig({ STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs', INKFORGE_DATA_DIR: dir2 });
    const db2 = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db: db2, inlineQueue: true });
    try {
      const now = new Date().toISOString();
      db2.prepare('INSERT INTO books(id, title, created_at, updated_at) VALUES(?,?,?,?)').run('b1', '书', now, now);
      db2.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('r-cancel','b1','generate','done','{\"from\":1,\"to\":1}',?)").run(now);
      const r = await app.inject({ method: 'POST', url: '/api/runs/r-cancel/cancel' });
      expect(r.statusCode).toBe(202);
      const row = db2.prepare('SELECT status, ended_at FROM runs WHERE id = ?').get('r-cancel') as { status: string; ended_at: string | null };
      expect(row.status).toBe('cancelled');
      expect(row.ended_at).toBeTruthy(); // C1：cancel 写 ended_at（残稿抢救窗口锚）
    } finally {
      await app.close();
      try { db2.close(); } catch { /* ignore */ }
      try { fs.rmSync(dir2, { recursive: true, force: true }); } catch { /* Windows 锁瞬态 */ }
    }
  });
});