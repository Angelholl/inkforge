import type { Database } from '../db/open';
import type { AppConfig } from '../config';
import { getRun } from '../db/repositories/runs';
import { getContractVersionByHash } from '../db/repositories/contracts';
import { collectContractSources } from './collect';
import { compileContract } from './compile';
import { listReconcilableRunIds, getReconcileCounts, listRecentContractVersions, getLastDailyReconcileDay, appendReconcileLog } from '../db/repositories/reconcile';

/** 对账模块（章程 §4 双写对账；Card-G1B Task-2B）。影子只读旁路：全程吞错永不抛，漂移=落行+ERROR 日志，禁自动回滚禁手工修数。 */

const DAILY_SAMPLE_LIMIT = 5;
const DAILY_CHECK_THROTTLE_MS = 60000;

const todayUtc = (): string => new Date().toISOString().slice(0, 10);

/** 抽样 hash 复算（D3，借 http/routes.ts verify 端点形态）：坏形/抛错/不等三态全记 'drift'。 */
const recomputeContractHash = (db: Database, config: AppConfig, row: { bookId: string; hash: string; bodyJson: string }): 'ok' | 'drift' => {
  try {
    const body: { sources?: { compileChapterNo?: number } } = JSON.parse(row.bodyJson);
    if (typeof body.sources?.compileChapterNo !== 'number') return 'drift';
    const sources = collectContractSources(db, row.bookId, config, body.sources.compileChapterNo);
    const recomputed = compileContract(sources);
    return recomputed.hash === row.hash ? 'ok' : 'drift';
  } catch (e) {
    console.error('[reconcile] sample recompute failed:', (e as Error).message);
    return 'drift';
  }
};

export function runTailReconcile(db: Database, config: AppConfig, runId: string): void {
  try {
    const counts = getReconcileCounts(db, runId);
    const driftMissing = counts.versionCount - counts.snapshotCount - counts.legalMissingCount;
    let sampleTotal = 0;
    let sampleOk = 0;
    const contractHash = getRun(db, runId)?.contractHash;
    if (contractHash) {
      sampleTotal = 1;
      const row = getContractVersionByHash(db, contractHash);
      if (row && recomputeContractHash(db, config, row) === 'ok') sampleOk = 1;
    }
    const driftCount = driftMissing + (sampleTotal - sampleOk);
    appendReconcileLog(db, { type: 'run_tail', runId, runsCount: 1, snapshotCount: counts.snapshotCount, versionCount: counts.versionCount, missingCount: counts.legalMissingCount, driftCount, sampleTotal, sampleOk, day: todayUtc() });
    if (driftCount > 0) {
      console.error(`[reconcile] drift run_tail ${runId}: drift=${driftCount} missing=${counts.missingCount} legal=${counts.legalMissingCount} sample=${sampleOk}/${sampleTotal}`);
    }
  } catch (e) {
    console.error('[reconcile] run_tail reconcile failed:', (e as Error).message);
  }
}

export function runDailyReconcile(db: Database, config: AppConfig): 'inserted' | 'duplicate' {
  try {
    const runIds = listReconcilableRunIds(db);
    const sum = runIds.reduce(
      (acc, id) => {
        const c = getReconcileCounts(db, id);
        acc.snapshotCount += c.snapshotCount;
        acc.versionCount += c.versionCount;
        acc.legalMissingCount += c.legalMissingCount;
        acc.missingCount += c.missingCount;
        return acc;
      },
      { snapshotCount: 0, versionCount: 0, legalMissingCount: 0, missingCount: 0 } as { snapshotCount: number; versionCount: number; legalMissingCount: number; missingCount: number },
    );
    const driftMissing = sum.versionCount - sum.snapshotCount - sum.legalMissingCount;
    const samples = listRecentContractVersions(db, DAILY_SAMPLE_LIMIT);
    let sampleOk = 0;
    for (const row of samples) {
      if (recomputeContractHash(db, config, row) === 'ok') sampleOk++;
    }
    const driftCount = driftMissing + (samples.length - sampleOk);
    const verdict = appendReconcileLog(db, { type: 'daily', runsCount: runIds.length, snapshotCount: sum.snapshotCount, versionCount: sum.versionCount, missingCount: sum.legalMissingCount, driftCount, sampleTotal: samples.length, sampleOk, day: todayUtc() });
    if (verdict === 'duplicate') return 'duplicate'; // daily 锚撞车（双进程双跑）静默，不 ERROR
    if (driftCount > 0) {
      console.error(`[reconcile] drift daily ${todayUtc()}: drift=${driftCount} missing=${sum.missingCount} legal=${sum.legalMissingCount} sample=${sampleOk}/${samples.length}`);
    }
    return 'inserted';
  } catch (e) {
    console.error('[reconcile] daily reconcile failed:', (e as Error).message);
    return 'duplicate';
  }
}

let lastDailyCheckMs = 0;

export function maybeRunDailyReconcile(db: Database, config: AppConfig, nowMs?: number): void {
  try {
    const now = nowMs ?? Date.now();
    if (now - lastDailyCheckMs < DAILY_CHECK_THROTTLE_MS) return;
    lastDailyCheckMs = now;
    const due = getLastDailyReconcileDay(db) !== todayUtc();
    if (due) runDailyReconcile(db, config);
  } catch (e) {
    console.error('[reconcile] daily check failed:', (e as Error).message);
  }
}
