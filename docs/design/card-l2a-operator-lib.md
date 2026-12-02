# 执行卡 L2-A：operator_lib 表 + 种子 + 仓储（②指导层存储面，迁移卡独占跑）

## 根因

重构②指导层（蓝图 §②）缺数据基座：无算子库表、无蒸馏种子、无选配取数仓储。前置=队列前序卡（G1/W1 线）已合入，本卡为 L2 三卡首卡（迁移卡禁并行，独占跑）。真值链：docs/plans/2026-12-03-l2-operators.md Card-L2-A 节（本卡权威规格，含 R1/R2 修订）← refactor-blueprint §② ← 毛颖调研 Q3。

## 改动文件

- 新增 `apps/server/src/db/migrations/0021_operator_lib.sql`（Task-A1 SQL 全文逐字钉值）；
- 修改 `apps/server/test/db/migrate.test.ts` + `apps/server/test/db/open.test.ts`（Task-A2：钉值→21 全量联动+新用例 1；**起点以发放时树 grep 实值为准**——预期 migrate.test `toBe(20)` 12 处=10+G1-A 新用例自带 2，open.test 3 处）；
- 新增 `apps/server/src/guidance/seeds.ts`（Task-A3：类型+6 行种子全文——**模板字面=主审终审稿，执行者禁改字面，发现歧义停报**）；
- 新增 `apps/server/src/guidance/library.ts`（Task-A4：三仓储函数，签名逐字）；
- 新增 `apps/server/test/guidance/seeds.test.ts`（Task-A5：6 it）。
- **写集红线：上述文件集之外零改动**（禁触 compiler.ts/config.ts/assembler.ts/chapter.ts——L2-B/C 材料）。

## 改法

照计划 Task-A1→A5 步骤串执行。关键钉值勿重开：行不可变演进=新 id 新行；种子幂等=INSERT OR IGNORE+计数对账（D8：补种后 COUNT<seeds.length → console.warn 显式化）；正选算子无一「空条件×phases 含 body」（兜底可达性守卫，种子测试 it1 断言）；JSON 列解析失败 throw 显式暴露脏行禁 catch 兜底。

## 先红后绿回归测试

Task-A5 六 it 先红后绿+迁移新用例；既有用例零改动零删除（钉值联动两文件唯一例外）；基线以发放时实数记录，+7 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/guidance/seeds.test.ts test/db/migrate.test.ts test/db/open.test.ts` 全绿 ≥基数+7；
3. `pnpm typecheck` 零错；
4. `pnpm -C apps/server exec vitest run` 全量绿总数只增；
5. `pnpm deadcode` 零新增死导出；
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 启动 200（无 HTTP 面，验迁移不炸）；
7. `grep -c "INSERT OR IGNORE" apps/server/src/guidance/library.ts` ≥1；`grep -c "minimalSafe: 1" apps/server/src/guidance/seeds.ts`（或等价钉值形态）=2；
8. 提交（Conventional+中文描述+verify 行；只 commit 不 push）。

## 约束

- 时间盒 4h+1h；迁移卡禁并行（独占跑）；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；迁移行号漂移以符号锚点定位；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
