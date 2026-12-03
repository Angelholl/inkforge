-- 0022：重构④质量环路归因遥测（docs/plans/2026-12-03-l3-supply-l4-loop.md；蓝图 :62；章程 §4 新表先例 0021）。
-- attribution_log=归因遥测（报警→契约维度标签→版本留痕→人读报告；禁自动调参——表无任何参数写回消费方）。
-- 幂等锚 UNIQUE(version_id,alarm,label,anchor_key)：resume 重跑同版本重写保旧（INSERT OR IGNORE，0019 保旧同向）。
-- anchor_key=alarm+label 之外的判重键：l1_finding 行=dimension||'#'||quote sha256 前 16 字（防同维度多条不同引文 findings 撞锚静默吞行——critic HIGH_RISK_OBJECTION 修法①，DEC-2026-1203-07）；l0/gate 行=dimension 原值（l0 行 label 已含检查名）。dimension 列恒存原值且 NOT NULL DEFAULT ''（NULL 不参与 UNIQUE 判重，小项 1 同修）。
-- label 映射表钉死见计划 Task-C3（gateParams.*=派生自契约 / independent.*=独立红线（禁契约消费）/ n/a=机制项）。
-- 对账口径=gate 行计数守恒（每 qc done 步恰 1 行 gate；run 尾校验漂移>0 console.warn 显式化，D-7）。
-- 回滚：DROP TABLE attribution_log; DROP INDEX IF EXISTS idx_attribution_log_run;（user_version 不回退，旧代码零影响）
CREATE TABLE IF NOT EXISTS attribution_log(
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter_id TEXT,
  chapter_no INTEGER,
  version_id TEXT NOT NULL,
  contract_hash TEXT,
  alarm TEXT NOT NULL CHECK(alarm IN ('l0_check','l1_finding','gate')),
  label TEXT NOT NULL,
  dimension TEXT NOT NULL DEFAULT '',
  severity TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL,
  anchor_key TEXT NOT NULL DEFAULT '',
  UNIQUE(version_id, alarm, label, anchor_key));
CREATE INDEX IF NOT EXISTS idx_attribution_log_run ON attribution_log(run_id);
