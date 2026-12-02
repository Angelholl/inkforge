-- 0019：G1 门硬前置（refactor-charter-layer0.md §4 双写对账 / G1③ 门读数；决策 DEC-2026-1203-01 R2 口径）。
-- prompt_snapshots 幂等锚：UNIQUE(version_id)=「一个章版本至多一条装配快照」。resume 重做产新 version_id 不撞锚
-- （活版本必保快照，避开 (run_id,step) 锚 INSERT OR IGNORE 保旧弃新的陷阱）；同 version_id 重复写保旧（现行写路径
-- fresh UUID 1:1 配对不可达撞锚，纯防御）。存量孤儿行（run_id 不在 runs 表=删书残留）保留不删：影子=只读旁路记账，
-- 孤儿不进对账 scope（repositories/reconcile.ts）不产生假漂移。建索引前防御去重保首（MIN rowid，与 OR IGNORE 保旧同向）。
-- reconcile_log=对账读数落表（最少读数集）：type daily|run_tail；missing_count=合法缺失（R2 豁免：复用/关旗/存量路径）；
-- drift_count=漂移总数（非合法缺失+抽样 hash 失败，>0 触发失败矩阵「迁移错」行，人工处置禁自动回滚）；
-- day=UTC 日期，daily 行以 partial UNIQUE 锚定「每日至多一行」（重启/双进程双跑幂等）。
-- 回滚：DROP TABLE reconcile_log; DROP INDEX IF EXISTS idx_prompt_snapshots_version;（prompt_snapshots 数据不删、contract_versions 不动；user_version 不回退，旧代码零影响）
CREATE TABLE IF NOT EXISTS reconcile_log(
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK(type IN ('daily','run_tail')),
  run_id TEXT,
  runs_count INTEGER NOT NULL,
  snapshot_count INTEGER NOT NULL,
  version_count INTEGER NOT NULL,
  missing_count INTEGER NOT NULL,
  drift_count INTEGER NOT NULL,
  sample_total INTEGER NOT NULL,
  sample_ok INTEGER NOT NULL,
  day TEXT NOT NULL,
  created_at TEXT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reconcile_log_daily ON reconcile_log(day) WHERE type='daily';
CREATE INDEX IF NOT EXISTS idx_reconcile_log_created ON reconcile_log(created_at);
DELETE FROM prompt_snapshots WHERE version_id IS NOT NULL AND rowid NOT IN (
  SELECT MIN(rowid) FROM prompt_snapshots WHERE version_id IS NOT NULL GROUP BY version_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_prompt_snapshots_version ON prompt_snapshots(version_id);
