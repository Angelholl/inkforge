# 执行卡 Card-02 [C]：QC 门锚治理三件

以下命令均在项目根目录执行。唯一任务真值=docs/plans/2026-12-01-continuation-quality.md 的 Card-02 节。前置：Card-01 已合入（28575b9），开工前先 rebase 工作树状态核对（git log 顶部应为 28575b9）。

## 根因与改法
T3 门锚错位三件：① quote 去空白归一化核验（quality/l1.ts verifyQuote + L1Report.warnings，治每轮 2-5 条引用幻觉污染 rewrite 指令）；② beat_coverage 关键词 OR→AND 落点级（quality/l0.ts:264-274，治转述级假达标；收紧后 rewrite 压力上升=修复目标）；③ 人物真值源缺失降级（l0 报 characterTruthPresent，gate 对人物一致/设定一致降 minor 计数）。

## 步骤
按计划文档 Card-02 节 checkbox 串执行（先红后绿）。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C packages/shared typecheck && pnpm -C apps/server exec vitest run（当前基线 836/91，只增不减）

## 约束
只 commit 不 push；只改 quality/l0.ts、l1.ts、gate.ts 及 quality 相关测试；提交信息注明「GUI 未验证」；超卡即停。
