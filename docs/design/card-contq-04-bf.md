# 执行卡 Card-04 [BF]：存量章节摘要回填 CLI

以下命令均在项目根目录执行。唯一任务真值=docs/plans/2026-12-01-continuation-quality.md 的 Card-04 节。

## 根因与改法
T2：ch1-6 为导入存量无摘要，continuity 槽起草时空转。新增 pipeline/backfill-summaries.ts CLI，复用 runSummarizeStep（summarize.ts 零改动），幂等/升序/仅计数输出。**本卡只交付 CLI+测试，不执行真实回填**（真实回填排在代码批合入后，runbook 在计划内）。

## 步骤
按计划文档 Card-04 节执行（先红后绿）。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C apps/server test backfill

## 约束
只 commit 不 push；只新增计划列出的文件；不连主库真实数据（测试用临时库）；超卡即停。
