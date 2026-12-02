-- 0018：重构①契约层（refactor-blueprint-2026-12-02.md §①；章程 §4 双写对账 / §5 flag）。
-- contract_versions=六源编译契约版本（hash=canonical body sha256，UNIQUE 幂等锚）；prompt_snapshots=影子快照（不进交付）。
-- id/FK 用 TEXT：books/chapters/runs/chapter_versions 主键均为 TEXT UUID（0001_core.sql:1-24 事实）。
-- 回滚：DROP TABLE prompt_snapshots; DROP TABLE contract_versions; ALTER TABLE runs DROP COLUMN contract_hash;（user_version 不回退，旧代码零影响；SQLite ≥3.35）
CREATE TABLE IF NOT EXISTS contract_versions(
  id TEXT PRIMARY KEY, book_id TEXT NOT NULL, hash TEXT NOT NULL UNIQUE,
  body_json TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_contract_versions_book ON contract_versions(book_id, created_at);
CREATE TABLE IF NOT EXISTS prompt_snapshots(
  id TEXT PRIMARY KEY, version_id TEXT, run_id TEXT, book_id TEXT NOT NULL,
  chapter_id TEXT, step TEXT, system_text TEXT, user_text TEXT,
  slot_report_json TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_prompt_snapshots_run ON prompt_snapshots(run_id);
ALTER TABLE runs ADD COLUMN contract_hash TEXT;
