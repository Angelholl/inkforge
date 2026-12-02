# 执行卡 L2-B：指导编译器 + 双 flag + operator 槽（②指导层编译装配面）

## 根因

L2-A 落库面已就绪但无编译消费：缺纯函数编译器（二维 join 选配+模板插值+贪心压缩）、双 flag 三位置、assembler operator volatile 槽。前置=L2-A 已合入。真值链：docs/plans/2026-12-03-l2-operators.md Card-L2-B 节（本卡权威规格，含 R1/R2 修订）。

## 改动文件

- 新增 `apps/server/src/guidance/compiler.ts`（Task-B2：chapterPhase/conditionMatches/compileGuidance 三导出，签名逐字；**零 catch 零 LLM**，未知占位符 throw）；
- 修改 `apps/server/src/config.ts`（Task-B1：双 flag envSchema+AppConfig 顶层 l2Operator/l2OperatorShadow+loadConfig 映射+DraftBudgets.operator 可选键+BUDGETS_DRAFT operator:400+BUDGETS_DRAFT_8K operator:0 五处）；
- 修改 `apps/server/src/context/assembler.ts`（Task-B3：draftSlots input 追加 operator 可选键+task 槽前插入 operator 槽（预算 0/未传不产槽）+:65 槽序注释同步三处）；
- 修改 `apps/server/test/config.test.ts`（Task-B4：4 it）；
- 新增 `apps/server/test/guidance/compiler.test.ts`（Task-B5：10 it）；
- 修改 `apps/server/test/context/assembler.test.ts`（Task-B6：3 it）。
- **写集红线：上述六文件之外零改动**（禁触 chapter.ts/library.ts/render.ts——L2-C 材料）。

## 改法

照计划 Task-B1→B6 步骤串执行。关键钉值勿重开：谓词求值=子句 AND+闭区间含端点+目标键 undefined→子句 false 收窄+空条件恒真（仅 minimal_safe 行或 phases 不含 body 行允许）；选配确定序=id ASC；贪心 ≤400 至少收 1 条（render.ts:230-234 同式）；块表头 `【写法要点·本章】`（刻意异于 METHOD_SLOT_TEXT 防断言子串互染）；慢热档排除回归（axes['节奏']=30 不命中 op-payoff-ratio/op-hook-rotation）钉在 it3。

## 先红后绿回归测试

Task-B4/B5/B6 合计 17 it 先红后绿；既有用例零改动零删除（config.test refactor 组 toEqual 字面零触碰=顶层字段先例）；基线以发放时实数记录，+17 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/config.test.ts test/guidance/compiler.test.ts test/context/assembler.test.ts` 全绿 ≥17 it；
3. `pnpm typecheck` 零错；
4. `pnpm -C apps/server exec vitest run` 全量绿总数只增；
5. `pnpm deadcode` 零新增死导出；
6. 冒烟：env 不设启动 200；`INKFORGE_REFACTOR_L2_OPERATOR=on` 启动 200（未接线无行为，验 env 解析不炸）；
7. `grep -c "catch" apps/server/src/guidance/compiler.ts` = 0；`grep -c "INKFORGE_REFACTOR_L2" apps/server/src/config.ts` = 4；
8. 提交（Conventional+中文描述+verify 行；只 commit 不 push）。

## 约束

- 时间盒 5h+1h；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；行号漂移以符号锚点定位；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
