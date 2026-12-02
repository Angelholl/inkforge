# 执行卡 Card-05 [EV]：双模型 A/B 对比测评（本地敏感通道）

以下命令均在项目根目录执行。唯一任务真值=docs/plans/2026-12-01-continuation-quality.md 的 Card-05 节。owner 拍板：执行模型不做默认变更，先同章 A/B 对比测评拿读数再定。

## 任务
1. 探测本地模型端点可用模型清单；若不存在升档量化档（B 档，q4_k_xl 级），即停并回报缺口，勿自行下载。
2. 隔离库：从主库 copy 一份到独立临时路径，不连主库；正文敏感纪律=不读取/不回传任何正文，只记录结构化读数。
3. 同一章（书 30eeb376 的 ch7 或卡面计划钉的章）A/B 各跑一次完整章管线：A=现行 iq3_s 档，B=升档档（INKFORGE_CONFIG_FILE 切换，config.ts:159 文件覆盖 env）。
4. 先单章计时（评议员预警：升档吞吐约降 30-50%）。
5. 产出对比读数：五维风格指标（句长均/中位/σ、短句%、对话占比、人称频次——用 apps/server/src/style/metrics.ts 的 computeStyleMetrics 口径，对照前文锚）、L0/L1 QC 分与 hardFail 项、tok/s、总耗时。报告落盘 docs/design/research-model-ab-eval.md（全骨架化）。

## 验收命令
ls docs/design/research-model-ab-eval.md

## 约束
不改任何源码与默认配置（scripts/eval/continuation-ab.mjs 新文件除外）；不 commit；报告无露骨原文；超时或模型缺口即停报。
