# 调研卡 R-T3：章节摘要 GUI 展示面前置调研（DEC-2026-1203-03 第 5 项驳回补卡）

## ① 调研问题与范围

背景：DEC-2026-1127-02 补摘要未匹配批遗留 [PROXY-DECISION] T3——「已存章节摘要无 GUI 展示面（既有产品缺口非本批缺陷）」。owner 2026-12-03 裁决驳回挂账、立即补卡。本调研为该执行卡的输入。摘要确认流程已存在（confirmSummary 落库），缺的是「已存摘要」的查看面。

调研问题（逐项给 path:line 证据）：

1. **摘要数据形态**：章节摘要存哪张表哪列（补摘要批 DEC-2026-1126-10 产物；chapters 表/独立表？confirmed 态字段？）；读写 API 端点清单（含 confirmSummary 端点与 GET 章节详情是否已带摘要返回）；app/web 侧现有 fetch/query 键。
2. **GUI 现状盘点**：阅读页/章节列表/大纲树/运行面板四个候选面的组件结构（apps/web 页面组件树 path:line）；现有章节详情类面板先例（人物卡面板/档案查看面板 StyleProfiles「查看/收起」只读面板 958bdbf 先例）——摘要展示面落点建议（推荐阅读页章节内+列表徽标，给证据后定）。
3. **查询层范式**：react-query 用法先例（characters query 轮询/refetchCharacters 先例 cc1d514）；SSE 与 query 失效联动先例（run 完成后刷新哪些 query）；摘要展示面应挂的 invalidation 点。
4. **样式与组件复用**：web 端现有只读展开面板组件（查看/收起模式）、徽标/状态 chip 组件清单；摘要长文本截断/展开先例。
5. **约束面**：只读展示（不含编辑/重确认——重确认走既有 confirmSummary 流程）；空态（无摘要章节）语义；与补摘要弹窗（运行中确认 UI）的边界——展示面≠确认面。

## ② 只读约束

禁止改动工作树任何代码文件。产出报告落盘 `docs/design/research-t3-summary-ui.md`。读取大于 4KB 的文件用 Read offset/limit 分段，禁整读。

## ③ 报告结构

结论先行+证据（path:line 摘录）+未找到项与已试搜索词。按①五问逐节作答，每节一句话结论+证据摘录。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -rn "confirmSummary\|summary" apps/server/src/http/routes.ts | head -15` —— 摘要端点盘点
- `grep -rln "summary" apps/web/src | head -10` —— web 侧现状（预期：确认弹窗有、展示面无）
- `grep -rn "refetchCharacters\|invalidateQueries" apps/web/src --include="*.ts*" | head -10` —— 查询层范式
