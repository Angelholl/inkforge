# 卡 C0：迁移 0018——契约版本表+影子快照表+runs 加列（重构①契约层串行链第一环）

**根因/背景：** 重构蓝图 §①（docs/design/refactor-blueprint-2026-12-02.md）要求契约层落地 contract_versions（版本化契约，hash UNIQUE 幂等锚）与 prompt_snapshots（装配影子快照，章程 §4 双写对账落点）两新表，runs 表钉 contract_hash。迁移号顺延现行序列（最新 0017，先例章程 §4）。行为零变更：本卡纯 schema，无任何代码消费方。

**改动文件集（互斥声明：本卡独占 migrations 与 test/db/migrate.test.ts、test/db/open.test.ts，后续卡不得碰）：**
- 新增 `apps/server/src/db/migrations/0018_contract_snapshots.sql`
- 修改 `apps/server/test/db/migrate.test.ts`（钉值 17→18 共 6 处 + 新用例 1 条 + 4 行回拨补丁）
- 修改 `apps/server/test/db/open.test.ts`（【修订授权② 2026-12-03，主审】钉值 17→18 共 **3** 处 :41/:74/:81——:74 是首个用例内幂等重迁后的第二处断言，vitest 在 :41 首败即中止用例故全量只现 2 failed；3 处全改）

**改法：**

1. **先红**：`migrate.test.ts` 全文件 `toBe(17)` → `toBe(18)`（2026-12-03 快照 :33/:91/:103/:141/:167/:208 共 6 处，改后 `grep -c "toBe(17)"` = 0、`grep -c "toBe(18)"` = 6）。
   **【修订授权 2026-12-03，主审】** 既有 4 个旧库回拨用例（v2/v4/v9/v10 模拟段）回拨 drop 序列末尾（`pragma user_version = N` 之前）各补一行 `db.exec('ALTER TABLE runs DROP COLUMN contract_hash');`（共 4 行）——0018 给 runs 加列后，回拨段漏删该列则重迁撞 `duplicate column name: contract_hash`（执行实证：4 既有用例全数同因红）。断言与用例数零改动。
2. **先红**：新增 it `'0018 契约/影子两新表 + runs.contract_hash 列：user_version=18 且迁移物在场；v17 旧库升级 runs 数据 intact'`（结构样板=同文件 0010 用例 :150-185 旧库回拨重迁手法），断言钉值：
   1. 全量 migrate 后 `pragma user_version` `toBe(18)`；
   2. `sqlite_master` 查 `contract_versions`/`prompt_snapshots` 两表在场；`pragma_table_info('runs')` 含 `contract_hash`；索引 `idx_contract_versions_book`/`idx_prompt_snapshots_run` 在场；
   3. 模拟 v17 旧库：`DROP TABLE IF EXISTS prompt_snapshots`/`contract_versions`、`DROP INDEX IF EXISTS idx_contract_versions_book`/`idx_prompt_snapshots_run`、`ALTER TABLE runs DROP COLUMN contract_hash`；INSERT books 一行（id 'b18'）+ runs 一行（id 'r18'，mode 'generate'，chapter_scope_json `{"from":1,"to":1}`）；snapshot runs 行；`pragma user_version = 17` 回拨；
   4. 重迁后 version `toBe(18)`、runs snapshot 数据 intact、`r18.contract_hash` 为 NULL、两表两索引复位。
3. 跑 `pnpm -C apps/server exec vitest run test/db/migrate.test.ts` 确认红（钉值 18 无 SQL 必红）。
4. **后绿**：新建 `0018_contract_snapshots.sql`，SQL 全文逐字如下（id/FK 用 TEXT：books/chapters/runs/chapter_versions 主键均为 TEXT UUID，0001_core.sql:1-24 代码事实；建表派幂等样板=0012_plot_profiles.sql；回滚 SQL 写注释）：

```sql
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
```

   索引依据：`idx_contract_versions_book` 供后续按书列表排序；`idx_prompt_snapshots_run` 供章程 §4 每 run 尾对账计数。`runs.contract_hash` 可空无默认（存量行 NULL=未钉版语义）。
5. 重跑定向转绿 → `pnpm typecheck` 绿 → `pnpm lint` 绿 → 全量 `pnpm -C apps/server exec vitest run` 绿。
6. commit（**只 commit 不 push**；`git add` 显式两文件路径，**永不 `git add -A`**）。

**回归测试：** 全量用例总数 ≥ 改前基线 B0+1（开工第一步先跑全量记录 B0）；既有用例零删除。

**验收命令（以下命令均在项目根目录执行）：**
- `pnpm lint`（零错）
- `pnpm -C apps/server exec vitest run test/db/migrate.test.ts`（全绿，用例数 ≥ 原数+1）
- `pnpm typecheck`（零错）
- `pnpm -C apps/server exec vitest run`（全绿，总数 ≥ B0+1）
- 冒烟=全量绿即认（本卡无独立运行面）

**约束：** 时间盒 4h 执行+1h 验收，超盒停报；不碰两文件之外的任何文件；SQL 与测试断言逐字照卡面，发现代码事实与卡面冲突即停报不得擅改；卡面行号为 2026-12-03 快照，漂移时以符号锚点（断言文本/迁移号）定位为准。
