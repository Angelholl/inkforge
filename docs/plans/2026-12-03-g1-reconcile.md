# 实现计划：G1 门硬前置——契约对账生产化（G1-A 迁移 0019 / G1-B 对账接线双钩子）

**目标：** 把章程 §4 双写对账规则从「影子测试内断言」升级为生产基础设施——① 0019 迁移给 `prompt_snapshots` 落幂等锚（`UNIQUE(version_id)`）+ 新建 `reconcile_log` 读数表；② `src/contract/reconcile.ts` 按 R2 口径实现对账（计数 + 抽样 hash 复算 + 漂移落表 + ERROR 日志）；③ 双钩子接线（每 run 尾=chapter.ts finalize done 路径；每日=worker 队列主循环日界检查），支撑章程 G1③「双写对账零漂移连续 3 天」（refactor-charter-layer0.md:10）实读数。**行为主路径零变更**：对账=影子侧记账基础设施，恒启不引入 flag；既有用例零改动零删除（钉值迁移用例除外，见全局约束）。

**架构：** 两卡纵向切片，全批全串行 **G1-A → G1-B → W-A(0020) → W-B**（2026-12-03 排程裁决：W-A 亦为迁移卡，触「迁移卡禁并行」硬约束）。G1-A=迁移 0019（锚+读数表）+ 仓储写点一行幂等化 + 迁移测试钉值全量联动（8+3 处）；G1-B=对账模块（`src/contract/reconcile.ts` 语义 + `src/db/repositories/reconcile.ts` 查询）+ 双钩子（chapter.ts finalize / worker/queue.ts 主循环）+ 测试两文件。读数消费本批不走 HTTP/GUI（⑥层后续卡），以 SQL 直查为门判定出口。

**规格：** ①调研报告 `docs/design/research-g1-reconcile.md`（六问全答，主要事实源；其问 4「每日可挂 worker/loop.ts 主循环」一处锚点已勘正，见 §锚点勘正）；②章程 `docs/design/refactor-charter-layer0.md` §4 双写对账规则（:34-38）/§5 flag 惯例（:41-45）/§6 时间盒（:47-49）/§7 G0 检查单（:51-55）/G1③ 门定义（:10）；③决策日志 `docs/decision-log.md` DEC-2026-1203-01（:1150-1156，R2 对账口径 @ :1154：「快照≤版本且缺失行=resume 复用路径，resume 用例钉死」）；④L1 计划先例 `docs/plans/2026-12-03-l1-contract.md`（计划形态/迁移卡写法/R 修订节样式）。失败矩阵「迁移错」行（章程 :38）：对账漂移 >0 → 回滚迁移+排查，**禁止手工修数**；本卡对账自身为只读旁路，**不自动回滚**（处置=记 drift 行+ERROR 日志+人工按失败矩阵）。

## G0 检查单结论（章程 §7 + §1①-⑤ 过一遍，2026-12-03）

- **质量问：** 对账判定正确率——R2 口径四场景（全 1:1 / 复用缺失 / 写失败缺失 / 弃用缺失）+ 抽样双态 + 幂等锚，用例钉值见 Task-2D/2E（合计 ≥11 it），预期 100% 判定正确；迁移确定性=钉值 19+锚行为用例（Task-1B）。止损线=任一判定用例红即停；对账运行期漂移 >0 → 人工按失败矩阵「迁移错」行（回滚迁移+排查，禁手工修数）。
- **复杂度问：** 零新增用户旋钮——**不引入任何新 flag/env**（对账=影子侧基础设施恒启，章程 §5 flag 三位置本卡零适用：无定义处/读取处变更，文档处=本节登记）。
- **目标问：** G1③ 门读数基座——`reconcile_log` 表=「连续 3 天零漂移」的判定数据源；幂等锚=章程 §4「重跑 run 不产生重复行」的 schema 级落点。
- **回滚点：** 执行 0019 注释内回滚 SQL（DROP reconcile_log + 两索引；快照锚索引可 DROP，快照数据不删）；G1-B 代码回滚=revert commit（reconcile_log 留库无害，旧代码不读）。user_version 不回退（0017/0018 先例）。
- **时间盒：** G1-A 4h+1h；G1-B 6h+1h（2 src 改 + 2 src 新建 + 2 test 新建，显式放长，章程 §6）。超盒停报 owner。
- **不动资产声明：** 既有表结构语义零改动（0019 仅新表+新索引+影子表防御去重 DELETE，runs/chapter_versions 零触碰）；run 语义零触碰（status 生命周期/claim/step 机制不动）；本地降级路径零改动；`packages/shared/**`、`apps/web/**` 零改动。

## 全局约束

- **行为主路径零变更明细：** 本批全部行为性改动=① finalize 函数追加第 7 参 + 一次 `runTailReconcile` 调用（:599 emit 之后）；② queue 主循环头一行 `maybeRunDailyReconcile`；③ `appendPromptSnapshot` INSERT→INSERT OR IGNORE（影子写点，撞锚静默保旧）。三者均为影子侧记账，主路径装配/落库/事件序零变化。既有用例零改动零删除=机械证明（唯一例外=钉值迁移列明处）。
- **迁移测试钉值联动（C0 卡两轮停报教训的全量版）：** `user_version` 钉值 `toBe(18)` 散布 **migrate.test.ts 8 处（:33/:92/:104/:143/:170/:212/:231/:262）+ open.test.ts 3 处（:41/:74/:81）**，0019 落地须 11 处全量联动 `toBe(19)`。核对命令：改后 `grep -c "toBe(18)" apps/server/test/db/migrate.test.ts apps/server/test/db/open.test.ts` 双双 = 0、`grep -c "toBe(19)"` = 8 与 3。既有用例内的 `db.pragma('user_version = 17')` 旧库模拟行（migrate.test.ts:90/:141/:168/:210/:260）**不动**（语义=模拟 v17 存量库）；open.test.ts:38 用例标题「user_version=13、18 个核心对象」为历史文档字符串，不动（其对象清单为 `toContain` 非计数，新表无需入列——0018 先例未入列）。除钉值外既有断言零改动。
- **测试基线只增不减：** 现基线 **898**（DEC-2026-1203-01 收口终态，decision-log.md:1152）。预期账：G1-A +1（迁移新用例）→ 899；G1-B +11（reconcile.test.ts 8 it + reconcile-hook.test.ts 3 it）→ **910**。每卡合入后总数 ≥ 上一卡值，终账与预期逐项核对。
- **验证链硬序（每卡）：** `pnpm lint` → 定向 vitest → `pnpm typecheck` → `pnpm -C apps/server exec vitest run`（全量）→ 冒烟。任一环失败即停。
- **提交：** Conventional 前缀 + 中文描述；执行者只 commit 不 push（全局红线）；永不 `git add -A`。
- **测试命令统一：** `pnpm -C apps/server exec vitest run <相对 apps/server 的 test 路径>`；全量 `pnpm -C apps/server exec vitest run`；类型检查 `pnpm typecheck`。
- **行号口径：** 全文 `文件:行号` 为 2026-12-03 调研快照（G1-A 合入后 G1-B 开工时行号可能漂移）；执行时以符号锚点（函数名/常量名/断言文本）定位为准，行号漂移 ≠ 偏离。

## 任务依赖与文件集互斥矩阵

```
G1-A（0019 迁移 + 锚写点 + 迁移测试钉值）──→ G1-B（reconcile 模块 + 双钩子 + 测试）──→ W-A（0020，W 线）──→ W-B
```

**全批全串行（2026-12-03 排程裁决）：W-A 亦为迁移卡（0020），迁移卡禁并行；G1-A 必须全批首卡先行（迁移测试钉值卡互斥的根源）。**

| 卡 | Create | Modify |
|---|---|---|
| G1-A | `apps/server/src/db/migrations/0019_reconcile_anchor.sql` | `apps/server/src/db/repositories/contracts.ts`（appendPromptSnapshot 1 行 SQL）、`apps/server/test/db/migrate.test.ts`（钉值 8 处+新用例 1）、`apps/server/test/db/open.test.ts`（钉值 3 处） |
| G1-B | `apps/server/src/contract/reconcile.ts`、`apps/server/src/db/repositories/reconcile.ts`、`apps/server/test/contract/reconcile.test.ts`、`apps/server/test/pipeline/reconcile-hook.test.ts` | `apps/server/src/pipeline/chapter.ts`（import+finalize 签名+调用点+钩子 4 处）、`apps/server/src/worker/queue.ts`（import+主循环挂载 2 处） |

互斥说明：G1-A 写集 ∩ G1-B 写集 = ∅（G1-B 不触 migrations/、test/db/、contracts.ts；G1-A 不触 chapter.ts/queue.ts/contract/）。W 线 W-B 预期共触 `chapter.ts`（世界观槽位）——**全串行消解**，W-B 基于 G1-B 合入后代码开工，行号按符号锚点重定位。

---

## Card-G1A 迁移 0019：prompt_snapshots 幂等锚 + reconcile_log 读数表

### G0 三问

- **质量问：** 迁移确定性——`user_version` 钉值 19、建表派幂等（同库双迁不炸）、v18 旧库回拨重迁数据 intact 且**去重防御生效**（同 version_id 重复快照行保首弃余）。可测指标=migrate.test.ts 新用例断言组（Task-1B），预期 100% 过；止损线=任一迁移用例红即停（失败矩阵「迁移错」行：回滚迁移+排查，禁手工修数）。
- **复杂度问：** 零新增用户旋钮（纯 schema + 影子写点一行幂等化，无配置面无 GUI 面）。
- **目标问：** G1③ 读数数据源（reconcile_log）+ 章程 §4 幂等锚的 schema 落点（重跑 run 不产生重复行）。
- **回滚点：** 0019 注释内回滚 SQL；user_version 不回退，旧代码不读新表零影响（此时 G1-B 未合入）。
- **时间盒：** 4h 执行 + 1h 验收。

### 设计决策 D1（规格钉死+论证）：幂等锚选型 = UNIQUE(version_id)

**候选评估（本计划裁决记录）：**

| 方案 | 判定 | 理由 |
|---|---|---|
| `UNIQUE(run_id, step)` + INSERT OR IGNORE | **否** | 保旧弃新陷阱：崩溃重做 draft 产新 version V2+新快照 S2，OR IGNORE 保 S1(→弃用 V1) 弃 S2 → **活版本 V2 永久缺快照**，违反 L1 影子意图（contract-shadow.test.ts:194「快照只记新建版本」）且对账必然误报漂移 |
| `UNIQUE(run_id, step)` + UPSERT(DO UPDATE) | **否** | 崩溃重做后 S1 被**改写**指向 V2 → 弃用版本 V1 变永久缺失行；R2 口径只豁免「复用路径」，弃用版本要么误计漂移（崩溃后 G1③ 永远过不了门）要么须扩 R2 口径（超钉定文本）；且 UPSERT 销毁弃用装配历史 |
| `UNIQUE(run_id, step)` + 先删后插 | **否** | 数据终态同 UPSERT（弃用版本缺失+历史销毁），且非原子（DELETE 与 INSERT 间崩溃=无快照态） |
| 复合键 `UNIQUE(run_id, step, version_id)` | **否（实效等价但劣）** | version_id 为全库唯一 UUID，复合键与单列 version_id 锚实效等价；多两列无增益，且失去「按 version_id 探测」的对账索引复用（对账按版本查快照恰需该索引） |
| **`UNIQUE(version_id)`（钉此）** | **✓** | 锚语义=「一个章版本至多一条装配快照」，与 R2 对账不变式（版本:快照=1:1，复用/关旗/存量版本可缺）同构无歧义；resume 重做产**新** version_id → INSERT 不撞锚，活版本必保快照（避开保旧弃新陷阱）；同 version_id 重复写才撞锚且保旧（现行写路径 appendChapterVersion fresh UUID 与 writePromptSnapshot 1:1 配对（chapter.ts:358→:370、:508→:519），撞锚不可达，纯 schema 级防御）；索引兼作对账探测索引 |

**写入点配套（contracts.ts:22-23）**：`INSERT INTO` → `INSERT OR IGNORE INTO`（先例=ensureContractVersion contract_versions.hash UNIQUE + OR IGNORE，research 问 2「0019 可照抄」）。撞锚（同 version_id 重复写）静默保旧——与锚语义一致且与 ensureContractVersion 先例同式。

**存量孤儿行 backfill 策略 = 保留不删 + 防御去重保首：**
- **孤儿保留**：孤儿判定沿 R2 口径与调研问 5——孤儿=「run_id 不在 runs 表」的快照行（成因=删书清 chapter_versions/runs 而不清 prompt_snapshots，L1 计划排除项 6 登记）。「保留」理由：影子表=只读旁路记账（章程回滚演练第 3 项），删历史破坏审计；且孤儿**不进对账 scope**（scope=runs 表在场 run，见 G1-B 决策 D4），不产生假漂移。
- **防御去重保首**：建 UNIQUE 索引前先 `DELETE` 同 version_id 重复行保最小 rowid（首行）。理由：现行写路径下重复行不可达（fresh UUID 1:1 配对），但「迁移必须在任意生产库上成功」是硬要求（失败矩阵防线），一行 DELETE 消除整类失败面；保首（MIN rowid）与 OR IGNORE 保旧语义一致。

### Task-1A 新建迁移 0019

**文件：** 新增 `apps/server/src/db/migrations/0019_reconcile_anchor.sql`

SQL 全文钉死（规格钉值；样板=0018 建表派幂等 + 注释内回滚，0017/0018 回滚注释形态）：

```sql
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
```

- 列规格（对应调研问 6 最少读数集）：`created_at`=时间戳、`type`=daily|run_tail、`runs_count`=对账覆盖 run 数、`snapshot_count`/`version_count`=快照/版本数、`missing_count`=合法缺失行数、`drift_count`=漂移计数、`sample_total`/`sample_ok`=抽样 hash 比对结果、`run_id`=run_tail 归属（daily 为 NULL）、`day`=daily 幂等锚。
- partial UNIQUE 索引（`WHERE type='daily'`）必要性：run_tail 同日同 run 多行（多章 run 每章尾各一行），全列 UNIQUE 会误伤；better-sqlite3 内置 SQLite ≥3.8 支持 partial index（0018 同级别先例）。
- id 类型 TEXT：全库主键 TEXT UUID 惯例（0018 注释同款依据）。

**步骤：**
- [ ] 按上述全文落盘。核对：`ls apps/server/src/db/migrations/` 出现 `0019_reconcile_anchor.sql`，SQL 文本与本计划逐字一致；migrate.ts:11-27 按文件名序自动发现（0019 落盘即被加载，无注册表改动）。

### Task-1B 迁移测试钉值迁移 + 0019 新用例

**文件：** 修改 `apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`

**步骤：**
- [ ] migrate.test.ts 全文件 `toBe(18)` → `toBe(19)`（2026-12-03 快照 :33/:92/:104/:143/:170/:212/:231/:262 共 8 处）。核对：`grep -c "toBe(18)" apps/server/test/db/migrate.test.ts` = 0、`grep -c "toBe(19)"` = 8。
- [ ] open.test.ts 全文件 `toBe(18)` → `toBe(19)`（:41/:74/:81 共 3 处）。核对：`grep -c "toBe(18)" apps/server/test/db/open.test.ts` = 0、`grep -c "toBe(19)"` = 3。（**C0 教训对应项**：open.test 3 处漏盘即停报重审，本次已在计划列明全量清单。）
- [ ] 新增 it（放 0018 用例 :227 之后，样板=0018 用例 :227-263 结构）：`'0019 reconcile_log + prompt_snapshots 幂等锚：user_version=19 且迁移物在场；v18 旧库升级快照去重防御 intact'`，断言钉值：
  1. 全量 migrate 后 `pragma user_version` `toBe(19)`；
  2. `sqlite_master` 查 `reconcile_log` 表在场；`idx_reconcile_log_daily`/`idx_reconcile_log_created`/`idx_prompt_snapshots_version` 三索引在场；
  3. 锚行为预演（迁移后新库）：`appendPromptSnapshot(db, {...versionId:'v1', systemText:'旧文'...})` 写入后再次以同 versionId 写 `'新文本'` → `COUNT(*) WHERE version_id='v1'` `toBe(1)` 且留存量文本 `toBe('旧文')`（INSERT OR IGNORE 保旧）；
  4. 模拟 v18 旧库：INSERT books('b19')+runs('r19', generate, kind 'pipeline')+chapters('c19')+chapter_versions('v1', run_id='r19', kind='draft')+prompt_snapshots 两行（'s1'→v1 与 's3'→v2，v2 为第二个版本行）；再注入异常重复行 's2'→v1（system_text='重复'）；snapshot prompt_snapshots 全行；`DROP TABLE reconcile_log`、`DROP INDEX IF EXISTS idx_reconcile_log_daily/idx_reconcile_log_created/idx_prompt_snapshots_version`；`pragma user_version = 18` 回拨；
  5. 重迁后 version `toBe(19)`、三索引复位、reconcile_log 复位、runs/chapter_versions 数据 intact、prompt_snapshots 去重后恰为快照集 `['s1','s3']` 且 s1 的 system_text 为原文（保首弃 s2）。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] `pnpm -C apps/server exec vitest run test/db/migrate.test.ts test/db/open.test.ts` 全绿且 migrate.test.ts 用例数 = 既有 +1；
- [ ] `pnpm typecheck` 绿；
- [ ] `pnpm -C apps/server exec vitest run` 全绿，总数 = 899（898+1）；
- [ ] 冒烟=全量绿（本卡无独立运行面）。

### Task-1C 影子写点幂等化

**文件：** 修改 `apps/server/src/db/repositories/contracts.ts`（:22-23 一处 SQL）

**步骤：**
- [ ] `appendPromptSnapshot` 的 `INSERT INTO prompt_snapshots(...)` 改 `INSERT OR IGNORE INTO prompt_snapshots(...)`；docblock 补一句「幂等锚 0019 UNIQUE(version_id)：同版本重复写保旧（先例 ensureContractVersion）」。函数签名零变化，调用方零变化。
- [ ] 核对：`grep -c "INSERT OR IGNORE" apps/server/src/db/repositories/contracts.ts` = 2（ensureContractVersion + appendPromptSnapshot）；`pnpm typecheck` 绿。

---

## Card-G1B 对账模块 + 双钩子接线

### G0 三问

- **质量问：** R2 口径判定正确率——四缺失场景（全 1:1 / 复用缺失=合法 / snapshotError 缺失=漂移 / 弃用版本缺失=漂移）+ scope 边界（polish/孤儿出界）+ 抽样双态（ok/drift）+ 幂等落表，用例钉值 Task-2D（8 it）+ Task-2E（3 it）。止损线=任一判定用例红即停；运行期 drift>0 → ERROR 日志+人工按失败矩阵，**禁自动回滚禁手工修数**。
- **复杂度问：** 零新增用户旋钮（对账恒启不接 flag——读数连续性要求，见决策 D5；无配置面无 GUI 面）。
- **目标问：** G1③「双写对账零漂移连续 3 天」实读数——reconcile_log daily 行序列即门判定数据源（判定 SQL 见本卡末「G1③ 读数出口」）。
- **回滚点：** 运行时回滚=revert 本卡 commit（钩子两处+模块两文件净删除）；reconcile_log 留库无害。
- **时间盒：** 6h 执行 + 1h 验收（2 src 改 + 2 src 新建 + 2 test 新建，显式放长，章程 §6）。

### 设计决策 D2（规格钉死+论证）：R2 口径操作化——何为漂移 / 何为合法缺失

**scope（对账范围）：** runs 表在场且 `kind != 'polish'` 的 run（runs.ts:10 kind ∈ 'pipeline'|'polish'）。排除 polish 依据=L1 计划 R2 法定例外②「polish run 产 revised 版本但无快照钩子」；孤儿快照（run_id 不在 runs 表=删书残留）自然出界（scope 从 runs 表出发枚举）。版本计数只取 `chapter_versions.kind IN ('draft','revised')`（管线新建版本，R2 原文「pipeline run 本次新建版本」；'original'/'final'/'manual_edit' 与 run 无关不入）。

**合法缺失（missing_count，R2 豁免行）：** 版本行无对应快照（`NOT EXISTS prompt_snapshots s WHERE s.version_id = v.id`），且该版本是 done 步的产出或复用对象，且写快照未报错——SQL 谓词钉死：

```sql
EXISTS (SELECT 1 FROM run_steps st WHERE st.run_id = v.run_id
        AND st.output_version_id = v.id AND st.status = 'done'
        AND (st.output_json IS NULL OR st.output_json NOT LIKE '%"snapshotError"%'))
```

依据链：(a) resume 复用版本=done draft 步的 outputVersionId（chapter.ts:294-297），contract-shadow.test.ts:165-197 用例 4 钉死「缺失行=被复用的 draft 版本」；(b) 写序保证 done 版本正常必有快照（chapter.ts:358 append → :370 snapshot → :371 finishStep），故「done 步锚定+无快照」仅余两类成因——快照特性启用前/flag off 期的存量与复用版本（合法），以及 `snapshotError` 记账的写失败（非法，outputJson 含键可甄别，writePromptSnapshot chapter.ts:227-236 返回形态钉死该键名）；(c) LIKE 判据是 JSON 键存在性的工程近似，键名 `snapshotError` 由 writePromptSnapshot 形态钉死为稳定契约。

**漂移（drift_count，>0 触发失败矩阵）：** ① 非合法缺失的缺快照版本（=弃用版本：appendChapterVersion 与 writePromptSnapshot 之间崩溃且步未 done——两语句相邻无 await，窗口≈0，真发生即真报）；② snapshotError 写失败的活版本；③ 抽样 hash 复算失败条数（见 D3）。恒等式：`drift_count = (version_count − snapshot_count − missing_count) + (sample_total − sample_ok)`。

**漂移处置动作（钉死）：** 写 reconcile_log（drift_count 照实入列）+ `console.error('[reconcile] ...')` worker 日志 ERROR（含 runId/type/drift/missing/sample 摘要）。**不自动回滚、不自动修数**——对账为影子只读旁路，回滚=人工按章程失败矩阵「迁移错」行（回滚迁移+排查，禁手工修数）。

### 设计决策 D3（规格钉死+论证）：抽样 hash 复算与策略

- **复算方法**：借 verify 端点形态（routes.ts:919-941）——按行取 `contract_versions`（book_id, hash, body_json）→ `JSON.parse(bodyJson)` 取 `sources.compileChapterNo` → `collectContractSources(db, bookId, config, compileChapterNo)` + `compileContract` 重算 → hash 相等='ok'。坏形/抛错/不等三态全部记 'drift'（verify 端点 taxonomy 同款：body 坏形≠源漂移，但对账侧只计 drift 总数、细节进 ERROR 日志文本）。
- **抽样策略钉值**：run_tail=当前 run 的钉版契约至多 1 条（`runs.contract_hash` 非空时取 `getContractVersionByHash`；NULL 跳过，sample 0/0）；daily=`listRecentContractVersions(db, 5)` 最近 5 条契约（`ORDER BY created_at DESC, rowid DESC LIMIT 5`，不足全取；确定性取序=读数可复现）。钉值 `DAILY_SAMPLE_LIMIT=5`：覆盖近期契约面，成本 5 次 collect+compile（毫秒级，相对章生成分钟级可忽略）。
- **不做快照保真采样**（`hashPrompt(snapshot.system,user)` vs `chapter_versions.prompt_hash`）：登记排除项 2（backlog），本批抽样=契约 hash 复算（章程 §4「抽样 hash」的本卡钉法，任务设计要求指定复用 compileContract+collectContractSources）。

### 设计决策 D4（规格钉死+论证）：触发接线——每 run 尾与每日

**每 run 尾钩子 = chapter.ts finalize done 路径（:572-601），失败路径（:553-568）不挂。** 论证：
1. 挂点=finalize 内 `emit run.status done`（:599）之后、`rounds` 计算（:600）之前——此时本章全部版本/快照/步已落库（finalize 步 :584/:587 已 done），读数反映完整落章状态；finalize 为每章必经且幂等复用（:580-588），天然「run 尾」。
2. 失败路径不挂三理由：(a) 失败瞬间处于异常瞬态（inflight 步刚标 failed、可能有弃用版本），立即读数易产假漂移→误触「迁移错」停报；(b) 失败 run 此后状态冻结无新写入，每日对账兜底其终态读数，G1③ 证据不漏；(c) catch 块零改动=主路径失败语义零变更红线。
3. 多章 run（chapterScope from..to，queue.ts:59 循环）每章尾各记一行 run_tail（读数=该 run 截至当前累计态）——与每日对账同粒度（run 级），可比；章级读数粒度细分登记排除项。
4. finalize 签名追加第 7 参 `config: AppConfig`（唯一调用点 :552 传 `config`，:131 解构在场均可得）——抽样复算需 config（collectContractSources 形参）。

**每日定时 = worker 队列主循环日界检查（queue.ts runQueueLoop 循环头），非 setInterval 24h。** 论证：
1. 生产主循环事实=runQueueLoop（worker/main.ts:28 + app.ts:49-53 内联）；**调研报告问 4「每日可挂 worker/loop.ts」勘正：workerLoop（loop.ts:13）无生产调用方**（grep 全库仅定义一处），挂那里=死代码。挂载点钉：queue.ts:32 `takeoverStaleSteps` 之后一行 `maybeRunDailyReconcile(db, deps.config)`——忙/闲迭代均经过，闲日（无 run）也产零行读数，满足读数连续性。
2. 触发条件=**持久化日界锚**而非内存计时器：`getLastDailyReconcileDay()`（reconcile_log 最后 daily 行的 day）≠ 今日 UTC（`new Date().toISOString().slice(0,10)`）即触发。对比 setInterval 24h：内存定时器随进程重启清零，每日重启的部署形态下可能永远凑不满 24h→日读数饿死；DB 锚重启无损。
3. 节流：模块级 60s 内存节流（`DAILY_CHECK_THROTTLE_MS=60000` 钉值）——主循环闲时 500ms 一迭代（queue.ts:36-38），裸查每迭代一次 SELECT 过频；节流后 ≤1 次/分钟。重启清零节流→重启后首个迭代即补检（day=当日则跳过，跨日则补跑）——**服务重启定时语义=「每日 UTC 首见循环迭代补跑当日一次」，不丢日**。
4. 双进程双跑幂等：写点唯一性=对账只存在于拥有队列的进程（worker 子进程或 inline 单进程，二者生产互斥）；即便测试/误配双跑，daily 行 partial UNIQUE + INSERT OR IGNORE 使第二写静默落空（appendReconcileLog 返回 'duplicate'，不重复 ERROR）。

### 设计决策 D5（规格钉死+论证）：flag 语义——双 flag off 照跑记零

**钉死：对账恒启，`INKFORGE_REFACTOR_L1_CONTRACT`/`_SHADOW` 双 off 时照常对账记零行（快照 0/漂移 0），不跳过。** 论证：
1. **读数连续性**：G1③ 判定=「连续 3 个 UTC 日各有 daily 行且 drift_count=0」；若 flag 关闭期跳过，flag 翻转前后出现行空档，「连续 3 天」判定须额外解释空档合法性，复杂化门评审；记零行证明「无写入=无漂移」，链条无断点。
2. **不违 flag 惯例**：章程 §5 约束的是行为 flag（旧路径缺省）；对账=影子侧记账基础设施（L1 计划定位「影子只读旁路」的自然延伸），非行为路径，不设 flag 即不违「缺省=旧路径」。
3. **成本**：flag off 的 run_tail 行=纯计数 SELECT（快照 0/版本 N/合法缺失 N/漂移 0——版本全为 done 步锚定无 snapshotError，全部合法缺失）；daily 同理，空表毫秒级。
4. 快照表空≠跳过的镜像面：SHADOW on 但尚无任何 run（新库）→ daily 照记零行，同理由。

### Task-2A 对账仓储（新建 repositories/reconcile.ts）

**文件：** 新增 `apps/server/src/db/repositories/reconcile.ts`

**接口（签名精确，代码块=规格钉值）：**

```ts
import type { Database } from '../open';

export interface ReconcileCounts { runId: string; snapshotCount: number; versionCount: number; missingCount: number; legalMissingCount: number }

export function listReconcilableRunIds(db: Database): string[];
// SELECT id FROM runs WHERE kind != 'polish' ORDER BY created_at, rowid（scope=D4：孤儿快照自然出界）

export function getReconcileCounts(db: Database, runId: string): ReconcileCounts;
// snapshotCount=COUNT(prompt_snapshots WHERE run_id=?)；versionCount=COUNT(chapter_versions WHERE run_id=? AND kind IN ('draft','revised'))
// missingCount=有版本无快照计数（NOT EXISTS s.version_id=v.id）；legalMissingCount=missingCount 中满足 D2 合法谓词的子集（run_steps done 锚定且 output_json NOT LIKE '%"snapshotError"%'）
// 恒等式自检：versionCount ≥ snapshotCount；driftMissing = versionCount - snapshotCount - legalMissingCount（reconcile.ts 侧计算，仓储不重复实现）

export function listRecentContractVersions(db: Database, limit: number): Array<{ bookId: string; hash: string; bodyJson: string }>;
// SELECT book_id, hash, body_json FROM contract_versions ORDER BY created_at DESC, rowid DESC LIMIT ?

export function getLastDailyReconcileDay(db: Database): string | undefined;
// SELECT day FROM reconcile_log WHERE type='daily' ORDER BY day DESC LIMIT 1

export function appendReconcileLog(db: Database, input: { type: 'daily' | 'run_tail'; runId?: string; runsCount: number; snapshotCount: number; versionCount: number; missingCount: number; driftCount: number; sampleTotal: number; sampleOk: number; day: string }): 'inserted' | 'duplicate';
// randomUUID + INSERT OR IGNORE INTO reconcile_log(...)；changes===0 → 'duplicate'（daily 同日双跑幂等，D4）
```

**步骤：**
- [ ] 落盘；两个缺失计数的 SQL 谓词逐字按 D2（合法谓词是漂移判定的唯一真值源，禁止两处实现）。
- [ ] 核对：`pnpm typecheck` 绿。

### Task-2B 对账模块（新建 src/contract/reconcile.ts）

**文件：** 新增 `apps/server/src/contract/reconcile.ts`

**接口（签名精确）：**

```ts
import type { Database } from '../db/open';
import type { AppConfig } from '../config';

export function runTailReconcile(db: Database, config: AppConfig, runId: string): void;
// finalize 每章尾调用（done 路径）；全程 try/catch，异常 console.error('[reconcile]', ...) 后吞掉——影子侧零侵入，永不抛

export function runDailyReconcile(db: Database, config: AppConfig): 'inserted' | 'duplicate';
// 日界已到时执行每日对账并落 daily 行；daily 锚撞车（双进程）返回 'duplicate' 静默；测试直接调用（绕开节流）

export function maybeRunDailyReconcile(db: Database, config: AppConfig, nowMs?: number): void;
// queue 主循环每迭代调用；模块级 60s 节流（DAILY_CHECK_THROTTLE_MS=60000）；due=getLastDailyReconcileDay()!==todayUtc
// todayUtc=new Date().toISOString().slice(0,10)；nowMs 形参仅供测试注入；内部吞错永不抛
```

**内部形态钉死（模块私有助手）：**

```ts
// 抽样复算（D3，verify 端点 routes.ts:919-941 形态借形）：
const recomputeContractHash = (db: Database, config: AppConfig, row: { bookId: string; hash: string; bodyJson: string }): 'ok' | 'drift' => {
  // JSON.parse 失败 → 'drift'；typeof body.sources?.compileChapterNo !== 'number' → 'drift'（verify 坏形同类）
  // collectContractSources/compileContract 抛 → 'drift'；重算 hash === row.hash → 'ok' 否则 'drift'
};
```

**流程钉死：**
- `runTailReconcile`：counts=getReconcileCounts(runId) → driftMissing=versionCount−snapshotCount−legalMissingCount → 抽样：`runsRepo.getRun(db, runId)?.contractHash` 非空则取 `contractsRepo.getContractVersionByHash` 复算 1 条（行缺失亦计 drift——锚坏），sample 0/1 否则 0/0 → driftCount=driftMissing+(sampleTotal−sampleOk) → appendReconcileLog({type:'run_tail', runId, runsCount:1, ...}) → driftCount>0 时 `console.error('[reconcile] drift run_tail <runId>: drift=N missing=N legal=N sample=ok/total')`。
- `runDailyReconcile`：runIds=listReconcilableRunIds → 逐 run getReconcileCounts 求和（**不建聚合 SQL**：漂移判定单一实现防两处口径漂移；规模注：runs 千级、单查询亚毫秒） → 抽样 listRecentContractVersions(db, 5) 逐条复算 → appendReconcileLog({type:'daily', runId 不传, runsCount:runIds.length, ...}) → 'duplicate' 直接 return（不 ERROR）→ driftCount>0 时 `console.error('[reconcile] drift daily <day>: ...')` 同款摘要。

**步骤：**
- [ ] 落盘；核对 `grep -n "catch" apps/server/src/contract/reconcile.ts` 存在且每个 catch 均为吞错记账（无 fallback 重试分支）。
- [ ] 核对：`grep -n "process.exit\\|throw" apps/server/src/contract/reconcile.ts` = 0（影子侧永不炸宿主进程）。
- [ ] `pnpm typecheck` 绿。

### Task-2C 双钩子接线

**文件：** 修改 `apps/server/src/pipeline/chapter.ts`（4 处）、`apps/server/src/worker/queue.ts`（2 处）

**步骤：**
- [ ] chapter.ts 追加 import：`import { runTailReconcile } from '../contract/reconcile';`（:13 contracts import 相邻处）。
- [ ] chapter.ts :552 调用点改 `return finalize(db, chapter.id, best, args, emit, degraded, config);`；:572 finalize 签名追加第 7 参 `config: AppConfig`（AppConfig 类型 :14 已 import）。核对：`grep -n "finalize(" apps/server/src/pipeline/chapter.ts` 恰 2 处（1 调用 + 1 定义）。
- [ ] chapter.ts :599 `emit run.status done` 行之后插入（失败路径 :553-568 catch 块零改动）：

```ts
  // G1 对账钩子（章程 §4 每 run 尾；影子侧零侵入）：runTailReconcile 内部吞错，失败不炸主路径
  runTailReconcile(db, config, args.runId);
```

- [ ] 核对：`grep -n "runTailReconcile" apps/server/src/pipeline/chapter.ts` 恰 2 处（1 import + 1 调用）。
- [ ] queue.ts 追加 import：`import { maybeRunDailyReconcile } from '../contract/reconcile';`；:32 `takeoverStaleSteps(db, staleMs);` 之后插入一行 `maybeRunDailyReconcile(db, deps.config);`（deps 于 :28 在场）。核对：`grep -n "maybeRunDailyReconcile" apps/server/src/worker/queue.ts` 恰 2 处。
- [ ] `pnpm typecheck` 绿；`grep -rn "INKFORGE_REFACTOR" apps/server/src --include="*.ts"` 命中文件集不变（config.ts/routes.ts/chapter.ts——本卡零新增 flag 读取点）。

### Task-2D 对账语义测试（新建 test/contract/reconcile.test.ts）

**文件：** 新增 `apps/server/test/contract/reconcile.test.ts`

夹具：临时库 `openDb(tmp)+migrate`；六源样书沿 contract-shadow.test.ts 形态（description 非空 + insertProfileRow + setBookStyleProfile）；run/step/version/snapshot 以仓储+直插 SQL 种入；config=`loadConfig(LEGAL_ENV)`。

**用例钉值（8 it）：**
1. `'全 1:1：drift=0 且计数齐'`——1 run（pipeline）+1 版本（draft, done draft 步 outputVersionId 锚定）+1 快照 → runTailReconcile 后 reconcile_log 该 run_tail 行 `{snapshotCount:1, versionCount:1, missingCount:0, driftCount:0, sampleTotal:0, sampleOk:0, runsCount:1}`。
2. `'复用缺失=合法缺失，drift=0（R2 口径防假漂移）'`——版本有 done draft 步锚定、无快照、output_json 无 snapshotError → `missingCount:1, driftCount:0`（镜像 contract-shadow.test.ts:165-197 用例 4 场景的 DB 态）。
3. `'snapshotError 写失败=漂移'`——done draft 步锚定 + output_json 含 `"snapshotError"` 键、无快照 → `driftCount:1`。
4. `'弃用版本缺失=漂移'`——版本无快照、无任何步锚定 → `driftCount:1`。
5. `'scope 边界：polish run 与孤儿快照出界'`——kind='polish' run 的版本无快照不计数；孤儿快照（run_id='gone' 不在 runs 表）不计数——daily 行 runsCount/counts 均不含二者。
6. `'抽样 hash：源未漂 ok / description 漂 drift'`——pinHash 形态种入真契约（compileContract+ensureContractVersion，contract-shadow.test.ts:92-97 手法）→ runDailyReconcile → `sampleOk=sampleTotal=1, driftCount=0`；`UPDATE books SET description=...` 后再跑（先 DELETE 旧 daily 行或换 day 注入 nowMs）→ `sampleOk:0, sampleTotal:1, driftCount:1`。
7. `'daily 幂等锚：同日双跑只一行，duplicate 静默'`——同 day 连跑 runDailyReconcile 两次 → 第一次 `'inserted'` 第二次 `'duplicate'`，`COUNT(*) WHERE type='daily'` `toBe(1)`；run_tail 行同日多行不受锚限制（两 run 各一行）。
8. `'漂移处置：drift>0 落行+ERROR 日志，不抛不回滚'`——构造场景 4 的漂移库 → spy `console.error`（vi.spyOn）→ runTailReconcile 不抛且被调（`toContain('[reconcile]')`）→ reconcile_log 行 driftCount=1 在场；prompt_snapshots/chapter_versions 行数前后不变（只读旁路证明）。

### Task-2E 钩子接线测试（新建 test/pipeline/reconcile-hook.test.ts）

**文件：** 新增 `apps/server/test/pipeline/reconcile-hook.test.ts`

夹具：runChapterPipeline harness 沿 contract-shadow.test.ts（mock provider + 六源书/素书两种）。

**用例钉值（3 it）：**
1. `'finalize 落 run_tail 行：SHADOW on 1:1 零漂移'`——双 flag on 跑单章（rewriteRoundProvider 形态）→ done → reconcile_log 有该 run 的 run_tail 行，`snapshotCount==versionCount` 且 `driftCount=0`。
2. `'双 flag off 照跑记零（D5 读数连续性）'`——无 flag env 跑单章 → done → run_tail 行在场：`snapshotCount:0, versionCount≥1, driftCount:0`（版本全为合法缺失——done 步锚定无 snapshotError）。
3. `'失败路径不挂：管线抛错无 run_tail 行'`——provider draft 抛错使 runChapterPipeline reject → `expect(reconcile_log 该 runId 的 run_tail 行数).toBe(0)`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：`pnpm -C apps/server exec vitest run test/contract/reconcile.test.ts test/pipeline/reconcile-hook.test.ts` 全绿（11 it）；
- [ ] `pnpm typecheck` 绿；
- [ ] 全量 vitest 绿，总数 = 910（899+11），**既有用例零改动零删除**（钉值迁移已随 G1-A 完成，本卡零触 test/db/）；
- [ ] `pnpm deadcode`（knip）无新增死导出（reconcile 两模块各导出均有消费方：runTailReconcile←chapter.ts、maybeRunDailyReconcile←queue.ts、runDailyReconcile←测试+内部、仓储五函数←contract/reconcile.ts）；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 dev 实例 → `curl -s http://127.0.0.1:8787/api/books` 200 → 等 worker 首迭代数秒后以 node better-sqlite3 只读查 `<临时目录>/inkforge.db`：`SELECT type, day, drift_count FROM reconcile_log` 含 `{type:'daily', day:'今日 UTC', drift_count:0}`（不连主库，GUI 零改动无 web-gui-tester 面）。

### G1③ 读数出口（门判定 SQL，供 G1 评审取证；非本卡交付物）

```sql
SELECT day, runs_count, snapshot_count, version_count, missing_count, drift_count, sample_total, sample_ok
FROM reconcile_log WHERE type='daily' ORDER BY day DESC LIMIT 3;
-- G1③ 判定：3 行 day 分属 3 个连续 UTC 日且 drift_count 全 0
```

---

## 排除项（本批不做，列明防越界）

1. **HTTP/GUI 读数面**：reconcile_log 查询端点/UI=⑥层后续卡；本批门判定走 SQL 直查。
2. **快照保真采样**（`hashPrompt(snapshot.system_text, snapshot.user_text)` vs `chapter_versions.prompt_hash`，hash.ts:4）：登记 backlog 候选小卡；本批抽样=契约 hash 复算（D3 钉法）。
3. **deleteBook 清理新表**（prompt_snapshots/contract_versions/reconcile_log 残留孤儿）：L1 计划排除项 6 已挂 backlog，本批不扩；孤儿出 scope（D4）已消解其对账假漂移面。
4. **reconcile_log 归档/清理策略**：量级=每章 1 行 run_tail + 每日 1 行 daily，年千行级，零清理可接受；增长超预期再议。
5. **自动回滚/自动修数**：禁（章程 §4 漂移>0=人工按失败矩阵「迁移错」行；对账自身只读旁路）。
6. **worker/loop.ts 死代码处置**：workerLoop 无生产调用方为本卡调研发现（§锚点勘正），删除/接线属独立小卡，本批不动（不动资产）。
7. **attribution_log**：章程 :36 提及的未来表名，库中无此表（调研问 6），本批不建；reconcile_log 与其并存不冲突。
8. **章级读数粒度细分**（run_tail 行内再分章）：多章 run 每章尾已各记一行，章内细分无判定增益，不做。

## 锚点勘正与偏离申报（信息透明，主审可驳回）

- **E1 调研报告问 4 勘正**：「每日可挂 worker/loop.ts 主循环」不成立——`workerLoop`（loop.ts:13）grep 全库无生产调用方（仅定义）；生产主循环=`runQueueLoop`（worker/main.ts:28 worker 子进程 + app.ts:49-53 inline 单进程）。每日定时挂 queue.ts 循环头（D4）。计划按实接线锚点落笔，不按报告字面。
- **E2 finalize 签名扩边**：主路径函数 finalize 追加第 7 参 `config`（唯一调用点 :552）——替代方案「钩子不取样免 config」违章程 §4「每 run 尾校验计数与抽样 hash」两级均含抽样的字面；扩参为最小侵入（行为零变化，既有用例不触 finalize 直签）。
- **E3 run_tail 粒度**：调研问 4「每章一 run 语义」系对 :598 注释（事件层语义）的误读——DB 层 run 可多章（chapterScope from..to）。钩子挂 finalize（章尾）即「每章一读数」，读数聚合粒度=run 级累计态；G1③ 判定只看 drift_count，粒度差异无判定影响。
- **E4 missing_count 语义**：任务最少读数列「缺失行数」钉为**合法缺失**（R2 词汇「缺失行=复用路径」直译）；总缺失=version_count−snapshot_count 可导出，drift_count=真漂移（D2 恒等式）——信息完备且门判定单列无歧义。

## 修订记录（评审/执行期，主审留痕）

- **R1（2026-12-03 排程更新，coordinator 裁决）**：原「G1-B 与 W 线 W-A 并行、文件集互斥表按并行设计」作废——W-A 亦为迁移卡（0020），触「迁移卡禁并行」，全批全串行 G1-A→G1-B→W-A→W-B；互斥矩阵改为全串行说明，W-B 与本卡共触 chapter.ts 亦串行。

---

自审五查：①每步骤单动作+可核对结果（grep/断言值/计数齐全）=过；②签名/SQL/谓词/抽样钉值/节流与日界钉值到执行者无需自行决策=过；③无死行、代码块仅签名/SQL/规格钉值（未抄函数体）=过；④写集互斥矩阵+全串行序及依据（W-A 迁移卡禁并行）已声明=过；⑤不确定点已查代码定死零 TBD（run_steps 列名 runs.ts:141/open.test.ts:93、runs.kind runs.ts:10、workerLoop 无调用方 grep 证据、finalize 唯一调用点 :552、钉值 11 处行号逐一核过、基线 898 decision-log.md:1152）=过；锚点勘正 1 项（E1）+偏离申报 3 项（E2-E4）已列。
