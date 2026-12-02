# 执行卡 G1-B：对账模块 + 双钩子接线（G1 门硬前置第二卡）

## 根因

章程 §4 双写对账（每日/每 run 尾校验计数与抽样 hash）零生产实现：L1 批仅落了无调用方的查询原语（listPromptSnapshotsByRun），G1③「连续 3 天零漂移」读数空。前置=G1-A 已合入（0019 幂等锚+reconcile_log 表）。真值链：docs/plans/2026-12-03-g1-reconcile.md Card-G1B 节（本卡权威规格）← research-g1-reconcile.md ← DEC-2026-1203-01。

## 改动文件

- 新增 `apps/server/src/contract/reconcile.ts`（Task-2B：runTailReconcile/runDailyReconcile/maybeRunDailyReconcile，吞错永不抛）；
- 新增 `apps/server/src/db/repositories/reconcile.ts`（Task-2A：五仓储函数，签名=计划逐字）；
- 新增 `apps/server/test/contract/reconcile.test.ts`（Task-2D：8 it）；
- 新增 `apps/server/test/pipeline/reconcile-hook.test.ts`（Task-2E：3 it）；
- 修改 `apps/server/src/pipeline/chapter.ts`（Task-2C：import+finalize 签名第 7 参 config+:552 调用点+:599 后钩子 4 处；**失败路径 catch 块零改动**）；
- 修改 `apps/server/src/worker/queue.ts`（Task-2C：import+:32 takeoverStaleSteps 后一行 2 处）。
- **写集红线：上述六文件之外零改动**（禁触 migrations/、test/db/、contracts.ts——G1-A 已完成面；禁触 config.ts/assembler.ts——W 线材料）。

## 改法

照计划 Task-2A→2B→2C→2D→2E 步骤串执行。关键设计裁决已在计划钉死勿重开：R2 合法缺失谓词（done 步锚定+output_json 无 snapshotError，D2 SQL 逐字）；抽样策略（run_tail=钉版契约 1 条/daily=最近 5 条，D3）；钩子挂点（finalize :599 emit done 后/queue 循环头 :32 后，失败路径不挂，D4）；双 flag off 照跑记零（D5）；60s 节流+DB day 锚（D4）。对账全程吞错永不抛（`grep -n "throw" src/contract/reconcile.ts`=0 核对）。

## 先红后绿回归测试

- Task-2D 8 it（四缺失场景/scope 边界/抽样双态/daily 幂等锚/漂移处置只读证明）+Task-2E 3 it（done 落行/双 flag off 记零/失败路径不落行）——先落测试跑红（模块未接线/未实现态），后实现转绿；
- 既有用例零改动零删除（G1-A 钉值联动已完成，本卡零触 test/db/）；基线 899→910 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/contract/reconcile.test.ts test/pipeline/reconcile-hook.test.ts` 全绿 11 it；
3. `pnpm typecheck` 零错；
4. `pnpm -C apps/server exec vitest run` 全绿总数=910；
5. `pnpm deadcode`（knip）零新增死导出；
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起服（不连主库）→curl books 200→数秒后 node better-sqlite3 只读查临时库 reconcile_log 含 `{type:'daily', day:今日UTC, drift_count:0}`；
7. `grep -n "throw" apps/server/src/contract/reconcile.ts` = 0；`grep -c "maybeRunDailyReconcile" apps/server/src/worker/queue.ts` = 2；`grep -c "runTailReconcile" apps/server/src/pipeline/chapter.ts` = 2；
8. `git diff --stat` 恰六文件；提交（Conventional+中文描述+verify 行；只 commit 不 push）。

## 约束

- 时间盒 6h 执行+1h 验收；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读；
- 行号=计划快照（G1-A 合入后漂移），以符号锚点定位为准，漂移≠偏离；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证，主审复跑为准。
