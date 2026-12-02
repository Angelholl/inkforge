# 调研报告 R-T3：章节摘要 GUI 展示面前置调研

（code-reader 产出，主审代落盘 2026-12-03；报告全文由调研员回报转录）

### 调研结论
摘要存于 `chapter_summaries` 独立表（无 confirmed 态字段，落库即确认），服务端无任何读取摘要的 GET 端点，web 侧仅有确认弹窗（SummaryConfirmDialog）无展示面——需新增 GET 端点 + 展示组件，推荐落点为 BookDetailPage 章节列表行内徽标 + 展开/收起只读面板。

### 涉及文件清单
- `apps/server/src/db/migrations/0001_core.sql:25-29` —— chapter_summaries 表定义（数据模型）
- `apps/server/src/db/repositories/continuity.ts:21-62` —— Summary 接口、upsert/getRecent/listSummaries（读写仓）
- `apps/server/src/http/routes.ts:1709,1740` —— summarize 生成与 commit 端点；`:431-441` GET book 详情（不含摘要）
- `apps/web/src/api/client.ts:298-300` —— web 仅有的两个摘要 API 封装
- `apps/web/src/components/SummaryConfirmDialog.tsx` —— 确认弹窗（确认面，非展示面）
- `apps/web/src/pages/BookDetailPage.tsx:1143-1163` —— 章节列表（徽标落点）；`:333` book query
- `apps/web/src/pages/StyleProfilesSection.tsx:186-308` —— 「查看/收起」只读面板先例
- `apps/web/src/components/ui.tsx:22,27` —— Badge/Chip 组件
- `apps/web/src/components/EmptyState.tsx` —— 空态组件
- `apps/web/src/hooks/useRunEvents.ts` + `RunAsideCard.tsx:20` —— SSE 与 query 失效联动先例

### 五问逐答

**1. 摘要数据形态**：独立表 `chapter_summaries`（非 chapters 表列），无 confirmed 字段——commit 即 upsert 落库即终态（`0001_core.sql:25-29`：`summary TEXT NOT NULL, beats_json, open_threads_json, UNIQUE(book_id, chapter_no)`；upsert ON CONFLICT DO UPDATE `continuity.ts:28-37`）。端点仅有两个 POST：生成 `routes.ts:1709`、确认 `routes.ts:1740`（`summarize/commit`，含 stale-base-version 409 校验）；读取仅有仓内函数 `getRecentSummaries`/`listSummaries`（`continuity.ts:39,52`）供流水线/世界观归纳用，**无任何 GET 摘要端点**，GET `/api/books/:bookId`（`routes.ts:431-441`）返回 chapters 但不含摘要。web fetch 键：`client.ts:298-300` `summarize`/`summarizeCommit`；无摘要 query 键。

**2. GUI 现状盘点**：确认面已有——SummaryConfirmDialog 由 BookDetailPage `:1301-1311` 挂载，confirmSummary 在 `:743`；展示面全无（web 侧 summary 命中仅 5 文件，均为确认弹窗及测试）。章节列表渲染在 BookDetailPage `:1143-1163`（每行已有 Badge 展示 status，`:1151`，徽标可同位插入）；阅读页为 ChapterReaderPage（query 键 `['versions', bookId, no]`，`ChapterReaderPage.tsx:16`）；大纲树 OutlineTreeSection、运行面板 RunAsideCard 均与章节弱关联。**建议落点**：章节列表行 Badge「有摘要」+ 点开「查看」只读面板（沿 StyleProfilesSection `:186-308` 查看细节懒加载/收起先例），摘要数据可挂 `['summaries', bookId]` 新 query。

**3. 查询层范式**：轮询先例 `BookDetailPage.tsx:333` `['book', bookId]` refetchInterval 4000；characters 先例 `:338-339` `refetchCharacters`（补摘要确认后 `:752` 亦调用它刷新）。SSE 联动先例：`useRunEvents.ts` 收 run.status/step.status 事件仅更新本地 state，不失效 query；run 终态刷新靠 `RunAsideCard.tsx:20` `queryClient.invalidateQueries({ queryKey: ['book', bookId] })`。**摘要展示面 invalidation 点**：照 RunAsideCard 先例，run done 时失效 `['summaries', bookId]`（pipeline 也会写摘要）；手动补摘要确认路径在 confirmSummary 成功回调（`BookDetailPage.tsx:743` 一带）追加失效同键。

**4. 样式与组件复用**：只读展开面板先例 StyleProfilesSection `:305-308`（`{openDetail === p.id ? '收起' : '查看'}` 按钮 + 懒加载详情）；徽标/状态 chip：`ui.tsx:22` `Badge(tone)`、`:27` `Chip(active)`；空态：`EmptyState.tsx`。长文本截断**无现成 line-clamp 先例**（仅 `truncate` 单行/FusionGateDialog `:296`、`max-h-` 滚动容器 RunAsideCard `:98` `max-h-64 overflow-auto whitespace-pre-wrap`），摘要长文本可用 `max-h-* overflow-auto whitespace-pre-wrap` 同款或引入 line-clamp。

**5. 约束面**：只读展示不含编辑/重确认——重确认走既有流程（章节列表 `:1152-1163`「补摘要」按钮 disabled 绑定 `gen !== null`，与确认弹窗互斥）。空态语义：无摘要章节显示「无摘要」徽标或 EmptyState，不提供生成入口（生成入口即现有补摘要按钮，避免双入口）。边界：展示面≠确认面——确认面仅 SummaryConfirmDialog（生成结果确认，含 unmatched 处理），展示面纯呈现 summary/beats/openThreads 三字段，不触碰 commit 端点。

### 未找到项与已试搜索词
- 摘要 GET 端点：搜 `app.get.*chapters`（routes.ts）——不存在；`listSummaries` 仅被 server 内部调用（`routes.ts:552,857`、`backfill-summaries.ts:39,70`）。
- confirmed 态字段：搜 `chapter_summaries` 全库——表无 status 列，结论为「落库即确认」。
- line-clamp 长文本先例：搜 `line-clamp|truncate|max-h-`——无多行截断先例，已注替代方案。
- useRunEvents 内 invalidation：搜 `done|invalidat|refetch` 于 useRunEvents.ts——无（该 hook 纯本地 state），SSE 到 query 失效的桥梁在 RunAsideCard.tsx:20。
