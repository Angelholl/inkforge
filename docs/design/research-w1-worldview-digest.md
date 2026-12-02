# 调研报告 R-W1：worldview 摘要化前置调研（L1 二阶段 #1）

（code-reader 产出，主审代落盘 2026-12-03；报告全文由调研员回报转录）

### 调研结论
worldview 槽取数即 books.description（导入时已 20000 预算精炼），#1 增量确为「在已精炼 description 之上做面向 draft 的按需摘要」；plot/spectrum 提供完整可复用范式（行协议蒸馏+档案表+hash 版本关联+手动五端点+planner 注入槽），存储需仿 0012/0013 新建表，触发时机三处均无自动摘要先例。

### 涉及文件清单
- `apps/server/src/config.ts:117,133,164` —— worldview 预算槽定义（draft 20000 / draft8k 200 / outline 20000）
- `apps/server/src/context/assembler.ts:85,105,118` —— draft 槽装配（worldview/blueprint/task）
- `apps/server/src/pipeline/chapter.ts:312,475` —— worldview 取数来源 `book.description`
- `apps/server/src/settings-import.ts:12,215,861-863` —— 导入精炼 DESCRIPTION_BUDGET=20000 与 refineForDescription
- `apps/server/src/plot.ts:6-48` —— PLOT 行协议蒸馏（范式件）
- `apps/server/src/db/migrations/0012_plot_profiles.sql` / `0013_spectrum_profiles.sql` —— 存储先例
- `apps/server/src/db/repositories/plot.ts:27,49-55` —— 档案仓储与解绑
- `apps/server/src/http/routes.ts:599-632,1377-1418` —— planner 注入槽与五端点
- `apps/server/src/config.ts:108-109,222-223` + `pipeline/chapter.ts:148` + `docs/design/card-l1-c2-wiring.md:18-23` —— flag 三位置先例
- `docs/plans/2026-11-26-summary-confirm-refine-budget.md:12,20` —— pickBudgetProfile draft 侧未接线挂账

### 六问逐答

**Q1 worldview 槽现状**
结论：draft 档 worldview=20000（draft8k=200），装配取 `book.description`，keep head 截断；task=1200、blueprint=1000（8k 档 task=200/blueprint=500）。
- `config.ts:117` `worldview: 20000, // DEC-2026-1121-01：16000→20000`；`config.ts:133` `worldview: 200`（draft8k）
- `config.ts:123,128` `blueprint: 1000` / `task: 1200`
- `assembler.ts:85` `{ name: 'worldview', content: input.worldview, budgetChars: budgets.worldview, stable: true, keep: 'head' }`
- `chapter.ts:312` `worldview: book.description,`
- 截断逻辑：`assembler.ts:19 applySlot`（超预算截断并记 slotReport，:15）
- 另注意：outline/planner 侧 worldview 槽 20000（`config.ts:164`）、planner 独立槽 2000（`routes.ts:632`）

**Q2 数据源与设定集关系**
结论：是同一字段同一数据——worldview 槽直读 books.description，该列由导入时 refineForDescription 精炼产出（预算 20000），故 #1=在已精炼文本上再做按需摘要。
- 数据流：导入 `settings-import.ts:861` `const description = refineForDescription(raw)` → :942 写入 books.description → `chapter.ts:312` `worldview: book.description` → `assembler.ts:85` 装配
- `settings-import.ts:12` `const DESCRIPTION_BUDGET = 20000;`；:862-863 超预算仅告警不截存

**Q3 蒸馏范式盘点**
结论：plot/spectrum 范式件齐备，可整套复用。
- 蒸馏函数：`plot.ts:19 analyzePlot`（单轮 LLM，temperature 0.3，maxOutputTokens 4096，抽样 `sampleReferenceText` 8×2000 ≈1.6 万字，:39）
- 行协议：`plot.ts:6-9` PLOT_INSTRUCTION（`PLOT: <判断>` 行，5-10 条）；解析 :41-46
- LLM 走通用 provider（`plot.ts:3` LlmProvider，`deps.provider.complete`，step 标 'summarize' :36）；spectrum 同构 `spectrum.ts`（routes.ts:32 import analyzeSpectrum）
- 注入：`routes.ts:629-630` planner 槽 `plotReference`/`spectrumReference`，budgetChars 1500，stable false，keep head；构造 :599-609（绑定才注入，drafter 红线不注入）

**Q4 存储与迁移前瞻**
结论：books 表无现成 worldview 摘要列（除 description/outline），需仿 0012 新建表+books 加绑定列；版本关联用 source_hash（sha256）先例。
- `0012_plot_profiles.sql:4-9`：`plot_profiles(id, name, source_path, source_hash, structure_json, created_at)` + `books.plot_profile_id`；0013 同构 spectrum
- hash 先例：`plot.ts:27` `createHash('sha256').update(source)` —— 摘要失效检测可比对 description 重算 hash
- 迁移机制：`db/migrate.ts:11-23` 顺序 user_version 迁移，现最大 0018

**Q5 触发时机先例**
结论：plot/spectrum 均为手动端点触发（analyze→save→bind 五端点），无导入时/生成前自动蒸馏先例。
- `routes.ts:1378` `POST /api/plot-profiles/analyze`；:1389 save；:1396 list；:1400 delete；:1406 `PUT /api/books/:bookId/plot` 绑定；:1418 起 spectrum 同构五端点
- worldview 摘要三时机现状约束：导入时=settings-import 只精炼不摘要；生成前=chapter.ts 直读 description 无摘要钩子；手动=无相关端点

**Q6 flag 三位置先例与 pickBudgetProfile**
结论：三位置=config.ts:108-109 定义、config.ts:222-223 读取入 AppConfig、chapter.ts:148 消费+card-l1-c2-wiring.md 文档；pickBudgetProfile 已用于 qc 档（quality/l1.ts:29）但 draft 装配仍硬编码 budgets.draft，挂账见计划文档。
- 定义 `config.ts:108-109`；读取 `config.ts:222-223`；消费 `chapter.ts:148`、`routes.ts:875`
- 挂账：`docs/plans/2026-11-26-summary-confirm-refine-budget.md:12` 「pickBudgetProfile 有调用方 quality/l1.ts:29（qc 档），但未接入 draft 装配路径」（draft 槽档位硬编码 `config.budgets.draft`，:20 勘误注记）；若 #1 改预算分配须先决定是否接线该 backlog

### 未找到项
- 「draft 槽 worldview 摘要」任何现成实现/字段：已搜 `worldview`、`summary`、`digest` 于 apps/server/src——无。
- books 表除 description 外可存摘要的现成列：已查 `repositories/books.ts:41,51` 全列清单——无（outline 列为剧情大纲用途，不宜混用）。
- 蒸馏产物与蓝图精炼联动的版本检测：无 hash-against-description 先例，仅 plot.ts:27 对原始样本文本 hash，需自行借范式。
