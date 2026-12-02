# 执行卡 G1-A：迁移 0019——prompt_snapshots 幂等锚 + reconcile_log 读数表

## 根因

G1③ 门「双写对账零漂移连续 3 天」无生产读数：prompt_snapshots 无幂等锚（崩溃窗口孤儿行/重复行无 schema 级防御，章程 §4「重跑 run 不产生重复行」未落）；对账读数（reconcile_log）无落表。真值链：docs/plans/2026-12-03-g1-reconcile.md（计划真值，Card-G1A 节=本卡权威规格）← docs/design/research-g1-reconcile.md ← DEC-2026-1203-01 R2 口径。

## 改动文件

- 新增 `apps/server/src/db/migrations/0019_reconcile_anchor.sql`（SQL 全文=计划 Task-1A 逐字钉值，禁改一字）；
- 修改 `apps/server/src/db/repositories/contracts.ts`（Task-1C：appendPromptSnapshot INSERT→INSERT OR IGNORE 一处 + docblock 补一句）；
- 修改 `apps/server/test/db/migrate.test.ts`（Task-1B：`toBe(18)`→`toBe(19)` 8 处 + 新用例 1）；
- 修改 `apps/server/test/db/open.test.ts`（Task-1B：`toBe(18)`→`toBe(19)` 3 处）。
- **写集红线：上述四文件之外零改动**（含禁触 chapter.ts/queue.ts/contract//test/db 之外任何测试——G1-B/W 线后续卡的材料）。

## 改法

照计划 Task-1A/1B/1C 步骤串逐步执行，每步带核对命令（grep 计数/ls），锚定文本以计划为唯一真值：

1. Task-1A：按计划 SQL 全文落盘 0019（reconcile_log 表+daily partial UNIQUE 锚+created 索引+防御去重 DELETE+prompt_snapshots UNIQUE(version_id) 索引+回滚注释）。核对：ls 见 0019 文件、SQL 与计划逐字一致。
2. Task-1B：先红——新增 0019 用例（计划五组断言钉值：user_version=19/表+三索引在场/锚行为预演 OR IGNORE 保旧/v18 旧库模拟含异常重复行 's2'/重迁后去重保首 intact），跑定向确认新用例红（迁移未落地前置已在则直接核对语义）；后绿——钉值 8+3 处全量联动（行号清单在计划 :121-122，**open.test 3 处漏盘即停报**——C0 教训对应项）+落盘迁移后定向全绿。
3. Task-1C：contracts.ts 写点一行幂等化（INSERT OR IGNORE）+ docblock 补句。核对：`grep -c "INSERT OR IGNORE"` = 2。

## 先红后绿回归测试

- 新用例 `'0019 reconcile_log + prompt_snapshots 幂等锚：user_version=19 且迁移物在场；v18 旧库升级快照去重防御 intact'`（断言五组钉值见计划 Task-1B）；
- 既有用例零改动零删除（钉值联动 11 处为唯一例外，逐字核对 `git diff`）；测试基线 898→899 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` —— 零错；
2. `pnpm -C apps/server exec vitest run test/db/migrate.test.ts test/db/open.test.ts` —— 全绿且 migrate.test 用例数=既有+1；
3. `pnpm typecheck` —— 零错；
4. `pnpm -C apps/server exec vitest run` —— 全绿总数=899；
5. `grep -c "toBe(18)" apps/server/test/db/migrate.test.ts apps/server/test/db/open.test.ts` —— 双 0；`grep -c "toBe(19)" ...` —— 8 与 3；
6. `grep -c "INSERT OR IGNORE" apps/server/src/db/repositories/contracts.ts` —— 2；
7. `git diff --stat` —— 改动面恰四文件；提交（Conventional 前缀+中文描述，正文含 verify 行；**只 commit 不 push**）。

## 约束

- 时间盒 4h 执行+1h 验收；超盒停报不得自行展期；
- 卡外问题即停待裁决（发现邻卡材料缺陷→停报，勿顺手修）；
- 读取大于 4KB 的文件用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读；
- SQL 逐字按计划钉值禁发挥；执行者自测结果视为未验证，主审复跑验证链为准；
- 永不 `git add -A`；永不 `--no-verify`。
