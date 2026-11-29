# 卡 C：AI 归纳世界观（DEC-2026-1130-01）

以下命令均在项目根目录执行。

## 根因
owner 实测无法自己归纳书籍简介/世界观（books.description 为空 → planner 世界观槽空转），拍板由 AI 辅助生成：章节采样+摘要+人物名单 → planner 归纳 ≤1500 字简介 → 可编辑预览 → 用户点保存才落库（DEC-2026-1130-01）。前置：卡 A（4020a91）与卡 B（669ffdf）已合入，routes.ts 行号基线=B 卡后状态。

## 改动文件（卡外禁改）
- Modify apps/server/src/db/repositories/continuity.ts（追加 listSummaries 全量升序）
- Modify apps/server/src/refine.ts（追加 normalizeDescriptionDraft 纯函数）
- Modify apps/server/src/prompts/render.ts（追加 renderDescriptionSuggestTask 三行）
- Modify apps/server/src/http/schemas.ts（追加 descriptionSuggestSchema = z.object({}).optional()）
- Modify apps/server/src/http/routes.ts（新端点 POST /api/books/:bookId/description-suggest）
- Create apps/server/test/http/description-suggest.test.ts
- Modify apps/server/test/refine.test.ts、test/db/repositories.test.ts、test/prompts/contract.test.ts（各追加用例）
- Modify apps/web/src/api/client.ts（descriptionSuggest）
- Modify apps/web/src/pages/BookDetailPage.tsx（世界观面板「AI 归纳」按钮 + dirty 覆盖确认）
- Modify apps/web/src/pages/BookDetailPage.test.tsx（追加三用例）

卡外禁改：settings-import 相关端点与解析器、refine.ts 既有三函数（estimateRefineTokens/splitRefineSegments/refineDescriptionWithLlm）、blueprint-suggest 全链路（A/B 已定稿）、正文管线、books 表结构。

## 改法
钉值与逐步骤（C1 数据面四小件 → C2 端点+HTTP 测试 → C3 前端按钮+确认门 → C4 验收）按 docs/plans/2026-11-30-blueprint-suggest-quality.md 的「卡 C」节逐字执行：采样每章头尾各 800、累计 24000 封顶升序；slots samples(24000,head)/summaries(4000,tail，行前缀 `[第N章摘要] `)/characters(1500,head，复用 renderPlannerCharacterBrief state=null)/task(800)；baseReq 参数面沿 routes.ts:562-570（meta.step='summarize' 无 chapterNo）；归一 trim→剥围栏→slice(0,1500)；空产物 502；**任何路径不写库**；前端 dirty 判定与 window.confirm 文案逐字、返回后 setWorldText 不自动 putBookMeta。

## 先红后绿回归测试
- C1.1/C1.3/C1.4 用例先行红后绿；C2.1 七用例（404/装配钉值/采样上限/围栏+1500cap/502/不写库/空 body）先红后绿；C3.3 三用例（直填/dirty 放行/取消拦截）。
- 基线只增不减；既有用例零改动全绿。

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
