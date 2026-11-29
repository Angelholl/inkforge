# 卡 A：planner 注入面扩容（DEC-2026-1130-01）

以下命令均在项目根目录执行。

## 根因
AI 建议蓝图（suggestBlueprintCore）注入面结构性饥饿：prevTail 1500 字符 keep:'head'（上一章 5947 字只见开头 25%，章尾被切）、continuity 1500 内摘要窗口仅 3 且摘要系一句话梗概、planner 无人物卡槽、task 指令无承接/人物/伏笔节奏要求 → 蓝图与前文剧情/人物脱节、未回收伏笔全量融合进一章。诊断证据与拍板见 docs/decision-log.md 的 DEC-2026-1130-01。

## 改动文件（卡外禁改）
- apps/server/src/config.ts（:148 BUDGETS_PLANNER 钉值）
- apps/server/src/db/repositories/continuity.ts（getContinuitySnapshot 加可选参 summaryLimit=3 + 新增 getActiveCharacterBriefs）
- apps/server/src/prompts/render.ts（settingSummary 提取 + renderPlannerCharacterBrief 新增 + renderBlueprintTask 追加三行指令）
- apps/server/src/http/routes.ts（:514 快照调用传 6；:546-557 槽位插 plannerCharacters + prevTail keep 改 'tail'）
- 测试：apps/server/test/config.test.ts、apps/server/test/prompts/contract.test.ts、apps/server/test/http/blueprint-suggest.test.ts、apps/server/test/db/repositories.test.ts

卡外禁改：pipeline/**、assembler.ts、summarize.ts、draftSlots、renderCharacterCards 对外行为、其他 BUDGETS_*、PLANNER_HARD_RULES、plainproto、前端全部文件。

## 改法
全部钉值与逐步骤（A1 先红测试 → A2 config → A3 continuity 仓库 → A4 render → A5 routes 接线 → A6 验收）按 docs/plans/2026-11-30-blueprint-suggest-quality.md 的「卡 A」节逐字执行：预算 {300,3000,4000,800}、prevTail keep 'tail'、planner 摘要窗口 6（QC/summarize 默认 3 不动）、人物槽 plannerCharacters 1500 插 worldview 后 prevTail 前、task 三行指令文案逐字、renderPlannerCharacterBrief 输出格式逐字、getActiveCharacterBriefs SQL 逐字。

## 先红后绿回归测试
- A1 测试先行落地并确认红（config 钉值 / contract 两块 / blueprint-suggest 五用例），实现后按 A6 验收全绿；repositories.test.ts 用例红转绿。
- 基线只增不减；config.test.ts:80 planner 钉值更新是唯一计划内基线变更。

## 验收命令
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/server typecheck

## 约束
- 双禁：不连主库（测试一律用临时目录夹具库，禁碰 apps/server/data）；输出禁引任何书籍原文。
- 只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文含 verify: 验证结果与 Refs: DEC-2026-1130-01。
- 预期外既有用例红 → 停止并回报，不得擅自改断言。
