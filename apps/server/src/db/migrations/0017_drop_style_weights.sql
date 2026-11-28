-- 0017：weights 退役（DEC-2026-1129-01④）：删 book_style_profiles.weights_json。
-- 混合档案融合比例恒按绑定档案全集均分，legacy「贡献维数计权」与 Σ=100 加权路径整套退役；
-- 存量比例 nuance（如 30/30/40）不可逆丢失=owner 已接受。0011 注释预留的回滚路径就此执行。
-- 回滚：ALTER TABLE book_style_profiles ADD COLUMN weights_json TEXT NOT NULL DEFAULT '{}';（数据不可恢复；user_version 不回退）
ALTER TABLE book_style_profiles DROP COLUMN weights_json;
