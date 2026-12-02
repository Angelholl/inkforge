# 调研报告：rerun/adoptPartial UI 前置调研（R-RU）

（code-reader 产出，主审代落盘 2026-12-03；报告全文由调研员回报转录）

## 调研结论（五问各一句）

1. **API 形态**：rerun 与 adoptPartial 均为 POST、无 body；rerun 新建单章 generate run 返回 202+`{runId}`，不检查在途 run（无锁/幂等防护，可重复触发）；adoptPartial 取该 run 该章最新 partial_outputs 残稿，追加为 `kind:'draft'`、`params:{salvaged:true}` 的章节版本，返回 201+VersionDto，**不移动 current 指针**。
2. **状态机**：RunStatus 全集为 `queued|running|paused|cancelled|done|failed`（无 partial 态）；RunAsideCard 已按 ACTIVE/TERMINAL 分组渲染按钮，failed 属 TERMINAL（目前只给"查看章节"链接），rerun 后端不设状态门槛，任何态均可触发。
3. **运行面板结构**：两处运行 UI——`RunAsideCard.tsx`（书详情侧栏，活动行内联按钮 + done 态"产物"折叠展开先例）与 `RunPage.tsx`（run 详情页，无条件三按钮 暂停/继续/取消）；新按钮建议挂 RunAsideCard TERMINAL 分支（:63-67）与 RunPage 按钮组（:74-84）。
4. **交互语义**：rerun 返回新 runId，建议 invalidate `['book', bookId]` 后跳转 `/runs/{newId}`（RunAsideCard runAction 先例 :16-24）；确认弹窗可直接复用 `FusionGateDialog` 与 `SummaryConfirmDialog`（均在 BookDetailPage 接线）。
5. **风险面**：resume=同 run paused→queued 断点续跑，rerun=新建 run 重来，两者入口必须按状态区分（继续仅 paused 态、重跑仅 TERMINAL 态）防误触；adoptPartial 不动 current 指针，ChapterReaderPage 版本列表（listVersions）天然能看到新 draft 版本，UI 无需强制联动，但建议 adopt 成功后提示"已存为草稿版本，需去阅读页切换"。

## 涉及文件清单

- `apps/server/src/http/routes.ts:1020-1032` —— rerun 端点定义
- `apps/server/src/http/routes.ts:1088-1108` —— adoptPartial 端点定义
- `apps/server/src/http/routes.ts:1011-1018` —— resume 端点（边界对照）
- `apps/web/src/api/client.ts:239-240, 262-263` —— web API client 已有 rerunChapter/adoptPartial 封装（唯一 web 命中，无组件调用）
- `packages/shared/src/domain.ts:15` —— RunStatus 全集
- `apps/web/src/components/RunAsideCard.tsx:9-10, 43-67, 85-104` —— 运行卡状态分组/按钮组/产物展开
- `apps/web/src/pages/RunPage.tsx:57, 74-84` —— run 详情页 terminal 判定与按钮组
- `apps/web/src/components/FusionGateDialog.tsx` / `SummaryConfirmDialog.tsx` —— 可复用确认弹窗
- `apps/server/src/pipeline/partial.ts:10, 27, 51` —— partial_outputs 写入/清除（残稿来源）
- `apps/web/src/pages/ChapterReaderPage.tsx:17` —— 版本列表 UI（listVersions）

## 关键代码证据

**Q1 rerun**（routes.ts:1020-1031）：
```ts
app.post('/api/runs/:runId/chapters/:chapterNo/rerun', ...) {
  // 仅校验 run 存在 + chapter.blueprint 存在；不检查在途 run、无幂等键
  const rerun = runsRepo.createRun(db, { bookId: run.bookId, mode: 'generate',
    chapterScope: { from: no, to: no }, maxRounds: run.maxRounds, ... });
  reply.code(202).send({ runId: rerun.id });
}
```
**Q1 adoptPartial**（routes.ts:1088-1107）：取 `partial_outputs JOIN run_steps` 按 `updated_at DESC LIMIT 1`（即半章流式残稿最新快照），`appendChapterVersion({ kind:'draft', params:{ salvaged:true } })`，注释明示"不移动 current 指针"，404=无残稿。

**Q2 状态机**：`packages/shared/src/domain.ts:15` `RunStatus = 'queued'|'running'|'paused'|'cancelled'|'done'|'failed'`；`RunAsideCard.tsx:9-10` `ACTIVE={queued,running,paused}` `TERMINAL={done,failed,cancelled}`；失败 run 现状=红色徽标+"查看第N章→"链接，无重跑按钮。前端呈现 `needs_human` 于 `ui.tsx:76`（warn 色）但不在 RunStatus 集内。

**Q3 挂点**：RunAsideCard.tsx:63-67（TERMINAL 分支，现仅 Link）；RunPage.tsx:74-84（三按钮，未按状态禁用——本身即待修点）；产物展开先例 RunAsideCard.tsx:85-104（`showOutput` state + `enabled: showOutput && latest?.status==='done'` 条件查询）。

**Q4 弹窗先例**：`BookDetailPage.tsx:7-8` import 两弹窗；FusionGateDialog 为分析+确认两段式模态；SummaryConfirmDialog 为可编辑 textarea 确认弹窗（test :77 "摘要（可编辑）"）。

**Q5 版本链**：adoptPartial 落 draft 版本不入 current；`ChapterReaderPage.tsx:17` 与 `DiffPage.tsx:24` 用 `api.listVersions(bookId, no)` 拉版本列表，新版本会自动出现在列表中。

## 未找到项与已试搜索词

- rerun 的幂等键/在途 run 拦截逻辑：未找到。已试 `rerun`（routes.ts 全文）、`createRun` 调用点、`409`——rerun 端点无此类校验（对照 pause/resume 均有 409 状态门槛）。
- `apps/web/src` 中调用 `api.rerunChapter`/`api.adoptPartial` 的组件：零命中（仅 client.ts 定义处），实证"有 API 无 UI"。
- RunStatus 含 `partial` 态：未找到，残稿语义由 partial_outputs 表承载而非 run 状态。
