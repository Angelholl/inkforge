# 执行卡 T3-UI：章节摘要展示面（GET 端点+徽标+只读面板）

## 根因

DEC-2026-1127-02 遗留 [PROXY-DECISION] T3 经 owner 2026-12-03 驳回：已存章节摘要无 GUI 展示面（仅确认弹窗），既有产品缺口。摘要存 `chapter_summaries` 表（upsert 落库即终态），服务端零 GET 端点。权威规格=docs/design/research-t3-summary-ui.md（锚点全覆盖）。

## 改动文件

- 修改 `apps/server/src/http/routes.ts`（新增 GET `/api/books/:bookId/summaries` 端点，包 `continuityRepo.listSummaries`；book 不存在 404；行映射 `beats: JSON.parse(row.beatsJson || '[]')`、`openThreads` 同式（空串归一空数组=展示层显式钉值非兜底））；
- 修改 `apps/web/src/api/client.ts`（新增 `listSummaries(bookId)` 封装+返回类型）；
- 修改 `apps/web/src/pages/BookDetailPage.tsx`（新 query `['summaries', bookId]`；章节列表行 :1143-1163 Badge「有摘要」（ui.tsx:22 Badge tone=info，无摘要不显示）+「查看/收起」切换只读面板（沿 StyleProfilesSection :186-308 查看懒加载先例）：摘要全文 `max-h-64 overflow-auto whitespace-pre-wrap`（RunAsideCard :98 先例）+beats/openThreads 简列+EmptyState 无摘要态；confirmSummary 成功回调（:743 一带）追加 `invalidateQueries(['summaries', bookId])`）；
- 修改 `apps/web/src/components/RunAsideCard.tsx`（run done 分支 :20 一带追加 `invalidateQueries(['summaries', bookId])`——pipeline 写摘要的失效点）；
- 修改 `apps/server/test/http.routes.test.ts` 或相邻既有 routes 测试文件（新增 2 it：GET 端点 200 全字段/404）；
- 修改 `apps/web/src/pages/BookDetailPage.test.tsx`（新增 2-3 it：有摘要徽标在场/点查看面板渲染 summary 文本/无摘要不显徽标）。
- **写集红线：上述六文件之外零改动**（确认弹窗 SummaryConfirmDialog 零触碰——展示面≠确认面边界）。

## 改法

只读展示面三字段（summary/beats/openThreads）纯呈现；不含编辑/重确认/生成入口（生成入口=既有「补摘要」按钮，避免双入口）；不触碰 summarize/commit 端点。

## 先红后绿回归测试

服务端 2 it+web 2-3 it 先红后绿；既有用例零改动零删除；测试基线只增不减（记录发放时实数）。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run <routes 测试文件>` 全绿；
3. `pnpm -C apps/web exec vitest run src/pages/BookDetailPage.test.tsx` 全绿；
4. `pnpm typecheck` 零错；`pnpm -C apps/server exec vitest run` 与 `pnpm -C apps/web exec vitest run` 各自全量绿，总数只增；
5. `grep -n "books/:bookId/summaries" apps/server/src/http/routes.ts` ≥1；`grep -n "summaries" apps/web/src/api/client.ts` ≥1；
6. 提交信息注明「GUI 已验证（黑盒）/未验证」状态——执行者只做单测/集成测试，**GUI 黑盒目验由主审验收期执行**，执行者在提交信息如实标注「GUI 未验证（主审黑盒待跑）」；只 commit 不 push。

## 约束

- 时间盒 4h+1h；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；
- 展示面≠确认面红线：SummaryConfirmDialog/commit 端点零触碰；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
