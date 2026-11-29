# 卡 B：蓝图校验门（DEC-2026-1130-01）

以下命令均在项目根目录执行。

## 根因
AI 建议蓝图零一致性校验：劣质建议（提及不在册人物、把未回收伏笔全量塞进一章）直达编辑区无任何提示。owner 拍板：确定性校验门产 warnings 非阻断（DEC-2026-1130-01）。前置：卡 A（4020a91）已合入，routes.ts 行号基线=A 卡后状态。

## 改动文件（卡外禁改）
- Create apps/server/src/quality/blueprintGate.ts（纯函数：findUnknownNames / longestCommonSubstringLength / countForeshadowingHits / runBlueprintGate）
- Create apps/server/test/quality/blueprint-gate.test.ts
- Modify apps/server/src/http/routes.ts（import + suggestBlueprintCore 尾部 seed 合并后接 gate，warnings push 进既有数组，键保持条件式）
- Modify apps/server/test/http/blueprint-suggest.test.ts（既有夹具书补建 阿美/房东 两人物作基线保护，断言零改动；追加 gate describe）
- Modify apps/web/src/api/client.ts（suggestBlueprint 返回类型加 warnings?: string[]）
- Modify apps/web/src/pages/BookDetailPage.tsx（suggest() 成功分支消息拼接校验提示）
- Modify apps/web/src/pages/BookDetailPage.test.tsx（追加两用例）

卡外禁改：quality/ 既有文件（l0/l1/landing-words/regression）、parseBlueprint/repairPrompt、blueprint-batch、正文管线、路由其他端点、卡 A 已定稿区域（槽位/预算/渲染器）。

## 改法
算法与钉值（校验①左边界 2 字滑窗+KNOWN_SURNAMES 逐字清单、校验②去空白标点归一后 LCS≥4 计命中≥3、warning 文案逐字、warnings 键条件式）与逐步骤（B1 先红纯函数 → B2 server 接线 → B3 前端展示 → B4 验收）按 docs/plans/2026-11-30-blueprint-suggest-quality.md 的「卡 B」节逐字执行。注意 B2.2 的 planner mock 必须回完整行协议（GOAL/BEATS/HOOK/LANDING——只回 GOAL 会 parse 502 走不到 gate）。

## 先红后绿回归测试
- B1.1 纯函数用例先行全红，实现后绿；B2.2 gate describe 先红后绿。
- 基线只增不减：blueprint-suggest.test.ts:248/:354 无 warnings 键断言不得动（夹具补人物吸收 阿美，使其仍无 warning）。

## 验收命令
pnpm lint
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/server typecheck
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck

## 约束
- 双禁：不连主库（测试一律用临时目录夹具库，禁碰 apps/server/data）；输出禁引任何书籍原文。
- 只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文含 verify: 验证结果与 Refs: DEC-2026-1130-01。
- 预期外既有用例红 → 停止并回报，不得擅自改断言。
