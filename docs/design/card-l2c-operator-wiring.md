# 执行卡 L2-C：管线接线 + QC 正向项 + 拍板提示（②指导层闭环面）

## 根因

L2-A/B 存储+编译面就绪但管线零消费：缺 chapter.ts 接线（契约钉版取数+draft 注入+methodSlot 收编）、run.notice 事件变体、renderQcTask 派生项透传。前置=L2-A/L2-B 已合入；**外部依赖=L1 CONTRACT flag（run 契约钉版在场），不在场=显式 skip 不阻断**。真值链：docs/plans/2026-12-03-l2-operators.md Card-L2-C 节（本卡权威规格，**含 R2 修正=预算覆写基座**）。

## 改动文件

- 修改 `packages/shared/src/domain.ts`（Task-C1：RunEvent 联合追加 run.notice 变体，code 三枚举）；
- 修改 `apps/server/src/prompts/render.ts`（Task-C2：renderQcTask 可选参 derived，无参逐字节不变）；
- 修改 `apps/server/src/quality/l1.ts`（Task-C2：runL1Qc input 追加 positiveItems+唯一调用点透传）；
- 修改 `apps/server/src/guidance/library.ts`（Task-C3：追加 resolveChapterGuidance，签名逐字，skip 三态显式化）；
- 修改 `apps/server/src/pipeline/chapter.ts`（Task-C3：编译入口+guidanceActive 判定+预算链+draftSlots operator 注入+三态 notice emit+QC 派生项传递五处；**rewrite 装配段逐字不动**）；
- 修改 `apps/server/test/prompts/contract.test.ts`（Task-C4：追加 2 it，DG1 既有两 it 零改动）；
- 新增 `apps/server/test/pipeline/operator.test.ts`（Task-C5：8 it）。
- **写集红线：上述七文件之外零改动**（web 侧零改动——run.notice 非穷举消费事实；禁触 assembler.ts/config.ts——L2-B 面）。

## 改法（含 R2 关键修正）

照计划 Task-C1→C5 步骤串执行。**R2 修正（critic MATERIAL_CONFLICT 级，执行正确性红线）：预算覆写基座必为 chapter.ts 现行 `draftBudgets`（W-B/WDIGEST 先行产出，可能为 draftDigest 档），禁以 `config.budgets.draft` 为基座**——组合表达式=`const guidanceBudgets = guidanceActive ? { ...draftBudgets, methodSlot: 0, operator: OPERATOR_SLOT_BUDGET } : draftBudgets;`，:324/:334 消费 `guidanceBudgets`；核对项含 `grep -n "draftDigest\|draftBudgets\|guidanceBudgets" apps/server/src/pipeline/chapter.ts` 交叉核对，发现基座写错即停报。其余钉值勿重开：skip 三态（no_contract_hash/contract_row_missing/contract_body_corrupt）显式 notice 不静默不 throw；shadow 主 off 时只算不注入不收编；fallback 两算子 qcItems 恒空数组；8k 机不特判（槽预算 0 守卫挡）。

## 先红后绿回归测试

Task-C4 两 it+Task-C5 八 it 先红后绿；**行为零变更宪法=本卡止损线**：既有用例零改动零删除（DG1 两 it 无参逐字节锚+flag off 路径逐字节）；基线以发放时实数记录，+10 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/prompts/contract.test.ts test/pipeline/operator.test.ts` 全绿 ≥10 it；
3. `pnpm typecheck` 全仓（server+web+shared）零错；
4. `pnpm -C apps/server exec vitest run` 全量绿总数只增；
5. `pnpm deadcode` 零新增死导出；
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L1_CONTRACT=on INKFORGE_REFACTOR_L2_OPERATOR=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章→事件流含 guidance 类 notice 或 slotReport 含 operator 行；flag 全 off 同操作零 notice；
7. `grep -n "resolveChapterGuidance" apps/server/src -r` 恰 2；`git diff apps/server/src/pipeline/chapter.ts` 确认 rewrite 段零触碰；
8. 提交（Conventional+中文描述+verify 行+「GUI 未验证」；只 commit 不 push）。

## 约束

- 时间盒 6h+1h；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；行号漂移以符号锚点定位（W-B 已改 :324/:334 区域——以 draftBudgets 符号锚定）；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
