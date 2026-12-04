import { randomUUID } from 'node:crypto';
import type { Database } from '../open';

/** 对账仓储（章程 §4 双写对账读数面；Card-G1B Task-2A）。scope=D4：runs 表在场且 kind != 'polish'。 */

export interface ReconcileCounts {
  runId: string;
  snapshotCount: number;
  versionCount: number;
  missingCount: number;
  legalMissingCount: number;
}

export function listReconcilableRunIds(db: Database): string[] {
  const rows = db.prepare("SELECT id FROM runs WHERE kind != 'polish' ORDER BY created_at, rowid").all() as Array<{ id: string }>;
  return rows.map((r) => r.id);
}

export function getReconcileCounts(db: Database, runId: string): ReconcileCounts {
  const snapshotCount = (db.prepare('SELECT COUNT(*) AS n FROM prompt_snapshots WHERE run_id = ?').get(runId) as { n: number }).n;
  const versionCount = (db
    .prepare("SELECT COUNT(*) AS n FROM chapter_versions WHERE run_id = ? AND kind IN ('draft','revised')")
    .get(runId) as { n: number }).n;
  const missingCount = (db
    .prepare(
      `SELECT COUNT(*) AS n FROM chapter_versions v
       WHERE v.run_id = ? AND v.kind IN ('draft','revised')
         AND NOT EXISTS (SELECT 1 FROM prompt_snapshots s WHERE s.version_id = v.id)`,
    )
    .get(runId) as { n: number }).n;
  // D2 合法缺失谓词（唯一真值源）：missing 子集且 done 步锚定且 output_json 无 snapshotError
  const legalMissingCount = (db
    .prepare(
      `SELECT COUNT(*) AS n FROM chapter_versions v
       WHERE v.run_id = ? AND v.kind IN ('draft','revised')
         AND NOT EXISTS (SELECT 1 FROM prompt_snapshots s WHERE s.version_id = v.id)
         AND EXISTS (SELECT 1 FROM run_steps st WHERE st.run_id = v.run_id
                     AND st.output_version_id = v.id AND st.status = 'done'
                     AND (st.output_json IS NULL OR st.output_json NOT LIKE '%"snapshotError"%'))`,
    )
    .get(runId) as { n: number }).n;
  return { runId, snapshotCount, versionCount, missingCount, legalMissingCount };
}

export function listRecentContractVersions(db: Database, limit: number): Array<{ bookId: string; hash: string; bodyJson: string }> {
  const rows = db
    .prepare('SELECT book_id, hash, body_json FROM contract_versions ORDER BY created_at DESC, rowid DESC LIMIT ?')
    .all(limit) as Array<{ book_id: string; hash: string; body_json: string }>;
  return rows.map((r) => ({ bookId: r.book_id, hash: r.hash, bodyJson: r.body_json }));
}

export function getLastDailyReconcileDay(db: Database): string | undefined {
  const row = db.prepare("SELECT day FROM reconcile_log WHERE type='daily' ORDER BY day DESC LIMIT 1").get() as { day: string } | undefined;
  return row?.day;
}

/** G1③ 读数面（DEC-2026-1205-01②）：daily 行倒序（≤60 天窗口）+ 连续零漂移天数聚合。 */
export interface DailyReconcileRow {
  day: string;
  driftCount: number;
  sampleOk: number;
  sampleTotal: number;
}

export function listDailyReconcileRows(db: Database): DailyReconcileRow[] {
  return db
    .prepare("SELECT day, drift_count AS driftCount, sample_ok AS sampleOk, sample_total AS sampleTotal FROM reconcile_log WHERE type='daily' ORDER BY day DESC LIMIT 60")
    .all() as DailyReconcileRow[];
}

/** 零漂移判定=drift_count 字段为 0（不扩抽样口径）；自最新行倒数，断日破链、最新日漂移即 0。 */
export function computeZeroDriftStreak(rows: DailyReconcileRow[]): number {
  let streak = 0;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i]!.driftCount !== 0) break;
    if (i > 0 && dayGapDays(rows[i - 1]!.day, rows[i]!.day) !== 1) break; // DESC 序列：相邻两行须恰差一天
    streak++;
  }
  return streak;
}

const dayGapDays = (newer: string, older: string): number => Math.round((Date.parse(`${newer}T00:00:00Z`) - Date.parse(`${older}T00:00:00Z`)) / 86_400_000);

export function appendReconcileLog(
  db: Database,
  input: { type: 'daily' | 'run_tail'; runId?: string; runsCount: number; snapshotCount: number; versionCount: number; missingCount: number; driftCount: number; sampleTotal: number; sampleOk: number; day: string },
): 'inserted' | 'duplicate' {
  const res = db
    .prepare('INSERT OR IGNORE INTO reconcile_log(id, type, run_id, runs_count, snapshot_count, version_count, missing_count, drift_count, sample_total, sample_ok, day, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(randomUUID(), input.type, input.runId ?? null, input.runsCount, input.snapshotCount, input.versionCount, input.missingCount, input.driftCount, input.sampleTotal, input.sampleOk, input.day, new Date().toISOString());
  return res.changes === 0 ? 'duplicate' : 'inserted';
}
