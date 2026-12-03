-- 0023：重构⑥界面层记录面（docs/plans/2026-12-03-l5-l6-plan.md；蓝图 :58 拍板记录+:67 答拍板+:71-73 A/B 组一盲评；0018 两表先例）。
-- decision_log=拍板记录（回退动作留痕，蓝图 :58；参数变更永远人裁决=决策留痕非参数写回，禁自动调参消费方）。
-- blind_eval=A/B 组一盲评载体（同章同设定两路径产出匿名对照盲评，蓝图 :71-73）；label_map 服务端创建时随机，评分读面前不回传（防泄盲）。
-- 对账口径申报（章程 §4）：两表写点唯一=HTTP POST 人工操作，无新旧路径双写面→计数对账不适用（operator_lib 先例同口径，L2 计划 D-8）。
-- 幂等锚：decision_log UNIQUE(run_id,code)（一 run 一码一拍，重跑产新 run_id）；blind_eval PK id，scores_json 未评分(NULL)可写、已评分由服务端 409 守护。
-- 回滚：DROP TABLE IF EXISTS blind_eval; DROP TABLE IF EXISTS decision_log;（user_version 不回退，旧代码零影响）
CREATE TABLE IF NOT EXISTS decision_log(
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  code TEXT NOT NULL,
  choice TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(run_id, code));
CREATE TABLE IF NOT EXISTS blind_eval(
  id TEXT PRIMARY KEY,
  book_id TEXT NOT NULL,
  chapter_no INTEGER NOT NULL,
  run_a_id TEXT NOT NULL,
  run_b_id TEXT NOT NULL,
  label_map_json TEXT NOT NULL,
  scores_json TEXT,
  created_at TEXT NOT NULL,
  scored_at TEXT);
