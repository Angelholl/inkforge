-- 0021：重构②指导层最小面（docs/plans/2026-12-03-l2-operators.md；章程 §4 新表 operator_lib 先例）。
-- operator_lib=参数化算子库（毛颖六技能蒸馏物，离线种子导入）：行不可变（演进=新 id 新行，旧行 enabled=0）。
-- condition_json/positions_json/phases_json/params_json/qc_items_json 均为 JSON 文本，schema 由 src/guidance/seeds.ts 类型守卫（库层不校验）。
-- source/lifecycle/reusable=蓝图指令块三标签（观测层留痕，本批无消费方）。
-- 回滚：DROP TABLE operator_lib;（user_version 不回退，旧代码零影响；SQLite ≥3.35）
CREATE TABLE IF NOT EXISTS operator_lib(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  condition_json TEXT NOT NULL DEFAULT '{}',
  positions_json TEXT NOT NULL DEFAULT '[]',
  phases_json TEXT NOT NULL DEFAULT '[]',
  template TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  qc_items_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'maoying-distill',
  lifecycle TEXT NOT NULL DEFAULT 'volatile',
  reusable INTEGER NOT NULL DEFAULT 1,
  minimal_safe INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);
