# 执行卡 W-B：WDIGEST flag 三位置 + 装配切换 + 预算重排（L1 二阶段 #1 接线面）

## 根因

#1 数据基座（W-A）已落但无消费方：缺 flag 三位置、draft 装配切换、预算重排档、source 观测标记。前置=W-A 已合入（0020/仓储/五端点）+G1-B 已合入（chapter.ts 串行消解）。真值链：docs/plans/2026-12-03-l1-wdigest.md Card-W-B 节（本卡权威规格）。

## 改动文件

- 修改 `apps/server/src/config.ts`（Task-WB-1：envSchema 追加 INKFORGE_REFACTOR_L1_WDIGEST + AppConfig 顶层 wdigest 字段（**顶层非 refactor 组**，D6=保 config.test refactor toEqual 零改动）+loadConfig 映射+BUDGETS_DRAFT_DIGEST 全文钉值+budgets.draftDigest 键）；
- 修改 `apps/server/src/context/assembler.ts`（Task-WB-2：ContextSlot/slotReport 行/draftSlots input 追加可选 `source: 'digest'|'description'`+worldview 槽透传四处）；
- 修改 `apps/server/src/pipeline/chapter.ts`（Task-WB-3：:308 前 useDigest 四条件分支+四处改动点（:312 worldviewText/:312 同对象 worldviewSource 键/:324 draftBudgets/:334 sumSlotBudget 联动）+三 import；**rewrite 段 ：450-487 逐字不动**）；
- 修改 `apps/server/test/config.test.ts`（Task-WB-4：4 it）；
- 修改 `apps/server/test/context/assembler.test.ts`（Task-WB-4：2 it）；
- 新增 `apps/server/test/pipeline/wdigest.test.ts`（Task-WB-5：5 it）。
- **写集红线：上述六文件之外零改动。**

## 改法

照计划 Task-WB-1→5 步骤串执行。关键钉值勿重开：useDigest 四条件=flag on 且绑定在场且 sha256(description)==sourceHash 且 pickBudgetProfile==='draft'（8k 机=等价 off）；回落=description+config.budgets.draft（flag on 新路径内源级回落语义显式钉死）；预算档=仅动 worldview/task/blueprint 三键至 3000（单变量灰度归因机械锁=Task-WB-4 it4 逐键对比）；flag off 时 worldviewSource 键不透传（槽形状零变化=Task-WB-4 it2 机械锁定 Object.keys 恰四键）。

## 先红后绿回归测试

- Task-WB-4 六 it+Task-WB-5 五 it——先落测试跑红后实现转绿；
- **行为零变更宪法=本卡止损线**：既有用例零改动零删除（config.test 既有 refactor toEqual 逐字节不动=机械证明）；基线（W-A 后=919 口径）→+11 只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/config.test.ts test/context/assembler.test.ts test/pipeline/wdigest.test.ts` 全绿 ≥11 it；
3. `pnpm typecheck` 零错；
4. `pnpm -C apps/server exec vitest run` 全绿总数≥919+11（按发放时基线记录实数）；
5. `pnpm deadcode` 零新增死导出；
6. `grep -n "INKFORGE_REFACTOR_L1_WDIGEST" apps/server/src/config.ts` 恰 2 处（定义+读取）；`grep -n "useDigest" apps/server/src/pipeline/chapter.ts` 恰 4 处；`git diff apps/server/src/pipeline/chapter.ts` 确认 rewrite 段零触碰；
7. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server`（flag off）books 200→加 `INKFORGE_REFACTOR_L1_WDIGEST=on` 重启仍 200；
8. `git diff --stat` 恰六文件；提交（Conventional+中文描述+verify 行+「GUI 未验证」无 GUI 面；只 commit 不 push）。

## 约束

- 时间盒 5h 执行+1h 验收；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；行号以符号锚点定位为准；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
