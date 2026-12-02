# 执行卡 Card-03 [CFG]：draft prevTail 1500→4000

以下命令均在项目根目录执行。唯一任务真值=docs/plans/2026-12-01-continuation-quality.md 的 Card-03 节。

## 根因与改法
T2 声线真源供给薄：draft prevTail 槽仅 1500 字尾窗（config.ts:116）。改为 4000 对齐 planner 档；槽合计 45400≪总预算无收缩风险；draft8k 档不动。

## 步骤
按计划文档 Card-03 节执行：改 config.ts:116 + config.test.ts 钉值断言（先红后绿）。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C apps/server test config

## 约束
只 commit 不 push；只改 apps/server/src/config.ts 与其测试；与 Card-01 并行但文件集互斥勿触碰其他文件；超卡即停。
