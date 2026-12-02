# 调研卡 L1 前置：契约层六源与钉版面盘点（只读）

背景一句话：墨炉重构 ①契约层（refactor-blueprint-2026-12-02.md §①）要把六源（description/八维/词表/fewshot/voiceRefMetrics/styleRules）编译为版本化、可重导出、hash 钉版的契约，每 run 钉 contract hash。本卡盘点六源现状与钉版缝隙，为拆卡供料。前置报告 docs/design/research-det-gains.md 已覆盖配比倒挂/正向缺失/flag 盘点/影子缝隙/A-B 脚本五题，**本卡不重复查这五题**，但可引用其结论（如 config.ts:111-139 档位表、assembler.ts:64 槽序）。

## ① 调研问题与范围

**R1 六源存储与加载路径**（每源一小节，给全：存储表/字段、写入方 API、读取方注入点、数据形态、当前预算）：
- description：设定集导入 refiner 精炼产物（预算 20000）落哪张表哪个字段；进 draft 哪个槽（worldview 槽还是独立槽）；谁写谁读。
- 八维：dims/profile 相关表与字段（dimsSource/nudgeWeights/splits）；styleDims 槽组装链（assembler 槽序 → render 渲染函数）；蒸馏生产方。
- 词表：landing-words.ts 加载器（env/~/.inkforge/%APPDATA% 三位置）的解析产物形态（分级结构如 [调情] 节、条目字段）；注入点 renderTaskSummaryBlock LANDING 池的消费方式。**词表正文零摘录，只报结构与条数。**
- fewshot：fewShot 槽（5000）数据来源表、选取/绑定逻辑（含「绑定数置 1」先例落点）、与 FEWSHOT_GUARD_TEXT 的关系。
- voiceRefMetrics：全仓定位该术语（或其实现载体）的存储/生产（蒸馏管线哪步）/消费（注入哪槽）。
- styleRules：styleRules 槽（1000）数据来源表/API、条目形态、增删改入口。

**R2 门参数面**（蓝图「派生自契约」候选盘点）：style_drift 阈值、cliche 敏感度、beat_coverage 目标、字数带分档表（config.ts 档位定义与 pickBudgetProfile 定义/调用点——已知「pickBudgetProfile 未接线」疑点在案，给证据定谳）；gate 判定参数（字数下限/shrinkGuard 85%/echo/cliche 等）逐个注明：硬编码 / config / 每书可配，落点 path:line。

**R3 run 钉版面**：runs/run_steps/chapter_versions 三表列清单（0001_core.sql、0002_runs.sql）；run 创建 → worker 执行 → 版本落库的链路上，可挂 contract hash 的候选点位（chapter_versions.prompt_hash 写点、hashPrompt 定义处）；gen_gate 指纹机制（0017 迁移、confirm 陈旧指纹 409 判定）：指纹怎么算、存哪张表哪个字段、校验时机。

**R4 worldview 摘要化素材**：worldview 文本来源表与注入链（设定集导入 → 精炼 → 落库 → 槽）；既有摘要基建盘点（summarize/plotReference/剧情档案蒸馏/人物光谱）哪些机制可复用于 worldview 摘要化。

**R5 迁移与测试惯例实证**：0017_drop_style_weights.sql 全文结构（有无 down、幂等手法）；迁移测试怎么写（钉值惯例、测试文件位置、跑法）；仓内最近一次「新建表」迁移先例（如 partial_outputs 或 gen_gate 相关），给出可抄的最小样板。

## ② 只读约束

禁止改动工作树任何文件；只读代码/迁移 SQL/测试文件，**禁止读数据库内容、词表正文、书目正文**（词表只报结构/条数/路径，正文零摘录）。你无落盘工具：报告全文经最终回复返回，由主审代落盘 docs/design/research-l1-contract-sources.md（先例 L-20261127-01）。大文件用 Read 的 offset/limit 分段读，禁整读无关超长文件。

## ③ 报告结构

结论先行（R1-R5 各一段）→ 分节证据（path:line + 关键摘录，每点 ≤3 行）→ 未找到项与已试搜索词 → 验收命令复核指引。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -rniE "voiceRefMetrics|voice_ref" apps/server/src apps/web/src --include="*.ts" -l` —— 应与报告 R1 voiceRefMetrics 节互证。
- `grep -rn "pickBudgetProfile" apps/server/src --include="*.ts"` —— 应命中报告 R2 证据。
- `ls apps/server/src/db/migrations/` —— 最新号应与报告 R5 一致。
- `grep -n "prompt_hash" apps/server/src/pipeline/chapter.ts` —— 应命中报告 R3 写点。

时间盒：90 分钟。
