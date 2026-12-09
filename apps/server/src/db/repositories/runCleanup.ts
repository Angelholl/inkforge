import type { Database } from '../open';
import type { AppConfig } from '../../config';

/**
 * 往期 run 自动清理（owner 令 2026-12-09：范围A全删 / 168h 窗口 / 磁盘动机 / 存量仅宽限期）。
 *
 * 删除对象：终态（done/failed/cancelled）且 COALESCE(ended_at,created_at) 超窗的 run；活动态（queued/running/paused）永不动。
 * 删除集（依赖序，FK ON→RESTRICT 先子后父）：partial_outputs → run_steps → prompt_snapshots → attribution_log → reconcile_log(run_tail) → runs 头。
 * 记录面：blind_eval 行保留（未评分引用的 run 豁免清理 C4）；decision_log 保留不删（拍板留痕，deleteBook 亦不清）。
 * 正文三表（chapter_versions/chapters/chapter_summaries）绝不碰——chapter_versions.run_id 为无 FK 裸溯源列，删 run 零伤正文/当前版本指针。
 *
 * 安全带（decision-critic H1 / C1-C5）：
 *   C1 终态白名单 + COALESCE(ended_at,created_at) 谓词（cancel 路径已写 ended_at，残稿抢救窗口不压零）；
 *   C2 存量宽限（app_meta 记首次启用时刻，满一个窗口期才首删，防升级后一次删光存量）；
 *   C3 事务级 fail-closed（任一目标表缺失整体跳过）+ ≤50/批 + immediate 事务 + 事务内终态复核（漂移整批回滚）；
 *   C4 未评分 blind_eval 引用的 run 豁免清理。
 * 哲学同 reconcile 影子：全程吞错永不抛；磁盘动机（owner 令）：删除发生后 VACUUM 真缩库文件。
 */

const PRUNE_BATCH_SIZE = 50; // C3：每批 ≤50 run，单事务 <2s
const PRUNE_CHECK_THROTTLE_MS = 60000; // 同 maybeRunDailyReconcile 节流
const GRACE_KEY = 'run_prune_first_enabled_at'; // C2：存量宽限锚（app_meta 键）
const TERMINAL_IN = "'done','failed','cancelled'"; // C1：终态白名单（活动态永不动）

let lastPruneCheckMs = 0;

/**
 * 清理超窗终态 run，返回删除 run 数。吞错永不抛。
 * @param retentionHours 窗口（小时）；<=0 关闭（直接返回 0，不记宽限锚）。
 * @param nowMs 测试注入点（同 maybeRunDailyReconcile 口径）。
 */
export function prunePastRuns(db: Database, retentionHours: number, nowMs?: number): number {
  if (retentionHours <= 0) return 0; // 0/off=关闭清理
  let deleted = 0;
  try {
    const now = nowMs ?? Date.now();
    const windowMs = retentionHours * 3600_000;
    // C2 存量宽限：首次调用记启用时刻，本轮与宽限期内不删（防升级重启首清一次删光全部历史 run）
    const graceRow = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(GRACE_KEY) as { value: string } | undefined;
    if (!graceRow) {
      db.prepare('INSERT INTO app_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO NOTHING').run(GRACE_KEY, new Date(now).toISOString());
      return 0; // 首次启用：只记锚不删
    }
    if (now - Date.parse(graceRow.value) < windowMs) return 0; // 宽限期未满

    // C3 fail-closed 预检：任一目标表缺失整体跳过（防半删态制造假漂移）
    for (const t of ['partial_outputs', 'run_steps', 'prompt_snapshots', 'attribution_log', 'reconcile_log', 'runs']) {
      if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?").get(t)) {
        console.error(`[runCleanup] 目标表缺失 ${t}，整体跳过清理`);
        return 0;
      }
    }

    const cutoff = new Date(now - windowMs).toISOString();
    // C1：COALESCE(ended_at,created_at) 锚 + 终态白名单；C4：未评分 blind_eval 引用的 run 豁免
    const candidates = db
      .prepare(
        `SELECT r.id FROM runs r
         WHERE r.status IN (${TERMINAL_IN})
           AND COALESCE(r.ended_at, r.created_at) < ?
           AND NOT EXISTS (
             SELECT 1 FROM blind_eval b WHERE b.scores_json IS NULL AND (b.run_a_id = r.id OR b.run_b_id = r.id)
           )
         ORDER BY COALESCE(r.ended_at, r.created_at)`,
      )
      .all(cutoff) as Array<{ id: string }>;
    if (candidates.length === 0) return 0;

    for (let i = 0; i < candidates.length; i += PRUNE_BATCH_SIZE) {
      const batch = candidates.slice(i, i + PRUNE_BATCH_SIZE).map((r) => r.id);
      const ph = batch.map(() => '?').join(',');
      const tx = db.transaction(() => {
        // C1/C3 事务内复核：整批仍须终态，否则抛整批回滚（fail-closed，防半删态）
        const drifted = db
          .prepare(`SELECT COUNT(*) AS n FROM runs WHERE id IN (${ph}) AND status NOT IN (${TERMINAL_IN})`)
          .get(...batch) as { n: number };
        if (drifted.n > 0) throw new Error('批次含非终态 run，整批回滚');
        // 依赖序删除（FK ON→RESTRICT 先子后父）；正文三表不在此列
        db.prepare(`DELETE FROM partial_outputs WHERE run_step_id IN (SELECT id FROM run_steps WHERE run_id IN (${ph}))`).run(...batch);
        db.prepare(`DELETE FROM run_steps WHERE run_id IN (${ph})`).run(...batch);
        db.prepare(`DELETE FROM prompt_snapshots WHERE run_id IN (${ph})`).run(...batch);
        db.prepare(`DELETE FROM attribution_log WHERE run_id IN (${ph})`).run(...batch);
        db.prepare(`DELETE FROM reconcile_log WHERE type='run_tail' AND run_id IN (${ph})`).run(...batch);
        db.prepare(`DELETE FROM runs WHERE id IN (${ph})`).run(...batch);
      });
      tx.immediate(); // C3：immediate 事务（双进程 WAL 下避免 deferred 先读后写抢锁）
      deleted += batch.length;
    }
    return deleted;
  } catch (e) {
    console.error('[runCleanup] 清理失败（吞错不抛）：', (e as Error).message);
    return deleted; // 已提交批次数；失败批已事务回滚
  }
}

/**
 * 节流包装（同 maybeRunDailyReconcile）：60s 节流 + 吞错，挂 worker 队列循环顶部（run 处理间隙=空闲上下文）。
 * 磁盘动机（owner 令）：删除发生后 VACUUM 真缩库文件（回收空闲页）；VACUUM 吞错（双进程锁竞争偶发失败，空闲页仍可复用）。
 */
export function maybeRunPrune(db: Database, config: AppConfig, nowMs?: number): void {
  try {
    const now = nowMs ?? Date.now();
    if (now - lastPruneCheckMs < PRUNE_CHECK_THROTTLE_MS) return;
    lastPruneCheckMs = now;
    if (config.runRetentionHours <= 0) return; // 关闭
    const deleted = prunePastRuns(db, config.runRetentionHours, now);
    if (deleted > 0) {
      console.log(`[runCleanup] 清理往期 run ${deleted} 个（窗口 ${config.runRetentionHours}h）`);
      try {
        db.exec('VACUUM');
      } catch (e) {
        console.error('[runCleanup] VACUUM 失败（吞错，空闲页仍可复用）：', (e as Error).message);
      }
    }
  } catch (e) {
    console.error('[runCleanup] 清理检查失败（吞错）：', (e as Error).message);
  }
}