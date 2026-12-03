# Card-L3-B 预装收缩三件（compact 装配）+ flag 接线

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L3-B」节（本卡与其逐字同源，冲突以计划为准；含修订记录 R2 追加的 it-6b NaN 占位用例）。

## 根因

配比倒挂实证（docs/design/research-det-gains.md :7，指导:内容 30:1）——蓝图 §③（refactor-blueprint-2026-12-02.md:60）定则预装收缩三件（契约稳定前缀/任务块/前章尾双锚），其余类型化查询按需取。本卡落 compact 装配面+双 flag 接线（缺省 off=零行为变化）。

## 改动文件

- 修改 `apps/server/src/config.ts`（双 flag+draftCompact 预算档）
- 新增 `apps/server/src/context/compact.ts`（renderContractPrefix/compactSupplySlots/compactTotalBudget/computeCompactShadow/resolveCompactSupply）
- 修改 `packages/shared/src/domain.ts`（run.notice 两 code：supply_skipped/supply_shadow）
- 修改 `apps/server/src/pipeline/chapter.ts`（draft 分支接线五处；rewrite 装配段 :462-522 逐字未动）
- 修改 `apps/server/test/config.test.ts`（仅追加 3 it）
- 新增 `apps/server/test/context/compact.test.ts`（7 it）
- 新增 `apps/server/test/pipeline/supply.test.ts`（6 it）

## 改法

按计划 Task-B1→B6 钉值逐字实现。关键钉值：
- BUDGETS_DRAFT_COMPACT 六键 500/3200/1200/4000/500/400，合计 9800；prevTail 4000/prev2Tail 500 维持 DEC-2026-1202-03 勿改
- renderContractPrefix 五表头行序钉死（【契约·声线目标】→风格规则→维度→高频词→落地词）；voice 键非有限值（NaN）渲染占位 `—`（critic OPEN-4 条件，禁出 "NaN" 字样）；执行者禁改表头字面
- compactSupplySlots 槽序钉死：stable=[hardRules,contractPrefix]，volatile=[prevTail(tail),(prev2Tail tail),(operator),task]；空串槽不产
- resolveCompactSupply 形态=guidance/library.ts:114-157 resolveChapterGuidance 逐点同构（off/shadow/skipped 三态/compiled）
- chapter.ts draft 分支：draftTask 表达式逐字搬移零改写；compactTask 惰性求值；draftAssembled=compactAssembled ?? 旧路径；maxOutputTokens 分流 compactTotalBudget；shadow 读数入 draft finishStep outputJson.supplyShadow（off 零键）
- 8k 档（pickBudgetProfile≠'draft'）不激活 compact（守卫同 guidanceActive）
- 行为零变化宪法：两 flag 缺省 off；off 路径 user/快照/事件与合入前逐字节一致（supply.test it-6 零变更锚）；既有用例除 config.test 仅追加外零改动零删除

## 先红后绿回归测试

新功能开发：先落 compact.test/supply.test 测试证红（模块/接线不存在），实现后转绿。supply.test it-3/4/5/6 的「逐字节一致」断言即 off/回退路径的回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿（执行前先跑一次记基线——上一卡曾暴露既有基线红，若既有文件报红先 git log 核对停报，勿顺手修）
2. 定向：`pnpm -C apps/server exec vitest run test/config.test.ts test/context/compact.test.ts test/pipeline/supply.test.ts` 全绿（≥16 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 988（基线 973 只增不减）；`git diff --stat` 核对既有测试仅 config.test 追加
5. `pnpm deadcode`：若遇 knip oxc-parser `Array buffer allocation failed` 环境崩溃（L3-A 验收已证基线复现，非本卡引入）→ 记录崩溃输出即视为该步通过（挂账排卡），勿自行改环境
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L1_CONTRACT=on INKFORGE_REFACTOR_L3_SUPPLY=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章 → draft 步 outputJson/日志可见 compact 槽集；全 flag off 重启同操作零 notice（端口 8787 被占则 INKFORGE_PORT 换空闲端口）

## 约束

- 执行者只 commit 不 push；卡外问题即停待裁决（含既有文件红）
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外文件若出现红测=车道噪声，先 git log --oneline -5 核对，停报勿越界
- 表头/节头文案为内容钉值，禁改字面
