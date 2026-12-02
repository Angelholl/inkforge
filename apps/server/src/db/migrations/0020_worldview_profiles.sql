-- 0020：L1 二阶段 #1 worldview 摘要化（docs/plans/2026-12-03-l1-wdigest.md；范式=0012_plot_profiles.sql 同构）。
-- worldview_profiles=世界观摘要档案（digest_text=prose 摘要，prompt 上限 2000 字）；books.worldview_digest_id=书绑定（无 FK 防悬挂绑定，0012 同例）。
-- source_hash=sha256(蒸馏时输入文本)（worldview.ts analyze 时计算）；失效检测在装配读取时比对（chapter.ts 取数分支，W-B）。
-- 回滚：DROP TABLE worldview_profiles; ALTER TABLE books DROP COLUMN worldview_digest_id;（user_version 不回退，旧代码零影响；SQLite ≥3.35 支持）
CREATE TABLE IF NOT EXISTS worldview_profiles(
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  source_hash TEXT NOT NULL DEFAULT '',
  digest_text TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL);
ALTER TABLE books ADD COLUMN worldview_digest_id TEXT;
