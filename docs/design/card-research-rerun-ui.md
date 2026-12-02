# 调研卡 R-RU：rerun/adoptPartial UI 前置调研（DEC-2026-1203-03 第 6 项补卡）

## ① 调研问题与范围

背景：续写 run↔内容关联批（DEC-2026-1119-01，docs/plans/2026-11-19-run-content-link.md）落了 rerunChapter/adoptPartial 后端 API 但无 UI（该批 backlog 明记「有 API 无 UI 本批范围外」）。owner 2026-12-03 裁决无人值守期补 UI 卡。本调研为执行卡输入。

调研问题（逐项给 path:line 证据）：

1. **API 形态**：rerunChapter/adoptPartial 端点精确形状（method/path/payload/response；routes.ts 锚点）；幂等/锁语义（在途 run 存在时 rerun 被拒？）；adoptPartial 语义（部分采纳什么——半章/版本片段？落库到哪）。
2. **状态机**：run 状态全集（queued/running/paused/done/failed/partial?）与前端呈现现状；失败/中断 run 的 UI 现状（运行卡失败态长什么样、有哪些按钮）；rerun 从哪个态可用。
3. **运行面板组件结构**：RunPage/运行卡组件树（apps/web path:line）；活动行按钮组（暂停/取消）接线模式（SSE 事件+mutation）；完成态「产物」展开实现（六点位先例④）；新按钮挂点建议（failed/done 态按钮组）。
4. **交互语义建议输入**：rerun 触发后 UI 反馈（新 run 创建→跳转/替换当前面板？旧 run 记录保留？）；adoptPartial 触发确认弹窗先例（确认类弹窗组件清单——补摘要确认弹窗/融合门确认弹窗可复用件）。
5. **风险面**：rerun 与既有 resume 续跑语义的边界（resume=断点续、rerun=重来？两者 UI 入口如何区分防误触）；adoptPartial 对章节版本链的影响（版本列表 UI 是否需要联动）。

## ② 只读约束

禁止改动工作树任何代码文件。产出报告落盘 `docs/design/research-rerun-adopt-ui.md`。读取大于 4KB 的文件用 Read offset/limit 分段，禁整读。

## ③ 报告结构

结论先行+证据（path:line 摘录）+未找到项与已试搜索词。按①五问逐节作答，每节一句话结论+证据摘录。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -rn "rerun\|adoptPartial" apps/server/src/http/routes.ts | head -10` —— 端点锚点
- `grep -rln "rerun\|adoptPartial" apps/web/src | head -5` —— web 现状（预期零命中=无 UI 实证）
- `grep -rn "paused\|failed" apps/web/src/pages/RunPage* 2>/dev/null | head -10 || grep -rn "RunPage" apps/web/src --include="*.tsx" -l | head -5` —— 运行面板锚点
