# RD-1202 确定收益落点调研报告（2026-12-02）

> 主审代落盘（code-reader 无落盘工具，L-20261127-01 教训沿用）。执行卡=card-research-det-gains.md。

## 调研结论（五问各一段）

1. **配比倒挂实证**：成立。draft 装配（`draftSlots`，钉序 12 槽）中正向块合计预算 45000+ 字符（worldview 20000/characters 8000/fewShot 5000/prevTail 4000/styleDims 1600/continuity 2500 等），负向块仅 hardRules 500 + task 槽内嵌的 FEWSHOT_GUARD_TEXT/bannedTopics 行（无独立预算，挤占 task 1200）。rewrite 侧正向 original 6000 + fewShot 5000 + styleDims 1600，负向同样仅 hardRules 500 + task 内嵌五段禁令串。配比约 30:1 倒向供给而非正向写作指导，且"正向写作指导"（怎么写好）与"供给素材"（写什么）混在同一池。
2. **正向缺失矩阵**：管线步骤 draft/qc/rewrite/summarize/stitch/expand 中，draft 与 rewrite 有风格正向注入（styleRules/styleDims/freqTerms/fewShot/renderTaskSummaryBlock）；stitch 与 expand 续写仅 contStyleBlock（规则+词表+尺度，无样本无 dims 完整画像）；summarize 无任何风格/正向指导；qc 评准含一条正向评准句（renderQcTask 文风贴合评准）。缺位步骤=stitch/expand（画像不完整）、summarize（零注入）、qc task 本体。
3. **flag 缝**：全仓 26 枚 `INKFORGE_*` flag。三位置惯例已在第 0 层章程 §5 钉死（定义=config/env 读取模块、读取=管线分支点、文档=docs/），缺一即 code-review 打回；新路径按 `INKFORGE_REFACTOR_<层>_<件>` + `_SHADOW` 后缀，应挂 config.ts envSchema、管线分支点（chapter.ts 步骤入口）、docs/design/refactor-charter-layer0.md 或卡面文档。
4. **影子观测缝隙**：run_steps 表无 params/journal 列——只有 `output_json`（步骤输出）与 `output_version_id`；prompt 全文不落库，仅 `chapter_versions.prompt_hash`（hashPrompt 的 hash，不可还原）。装配产物（system/user/slotReport）在内存中用完即弃。加影子表：迁移目录 `apps/server/src/db/migrations/`，最新号 0017（0018 起顺延），双写对账规则见章程 §4，仓内尚无已落地的双写先例（仅章程条文与 decision-log 决议）。
5. **A/B 对评脚本**：`scripts/eval/continuation-ab.mjs` 在案（dc0b304 归档件）。口径=隔离库（VACUUM INTO 副本）+ 独立端口实例 + INKFORGE_CONFIG_FILE 切臂 + 同章 generate 采集；五维对照（句切分/对话占比等按 `apps/server/src/style/metrics.ts` 口径），基线=原文章节三样本同脚本读数。确定收益卡可直接复用该采集脚本与隔离口径。

## 一、配比倒挂实证

### 步骤 x 注入块 x 正/负归属 x 预算来源表

| 步骤 | 注入块 | 正/负 | 预算（默认档） | 来源 |
|---|---|---|---|---|
| draft | hardRules（字数硬约束 3 条） | 负 | 500 | config.ts:111 |
| draft | worldview | 供给 | 20000 | config.ts:113 |
| draft | characters（人物卡） | 供给 | 8000 | config.ts:114 |
| draft | styleDims（六维六轴画像） | 正 | 1600 | config.ts:116 |
| draft | styleRules | 正 | 1000 | config.ts:115 |
| draft | freqTerms 常注槽 | 正 | 600 | config.ts:117 |
| draft | blueprint | 供给 | 1000 | config.ts:118 |
| draft | continuity | 供给 | 2500 | config.ts:119 |
| draft | prevTail | 供给 | 4000（c2c7530） | config.ts:120 |
| draft | prev2Tail | 供给 | 500（DEC-2026-1202-03/a39ffe6 落地点） | config.ts:121 |
| draft | fewShot | 正 | 5000 | config.ts:122 |
| draft | task（renderDraft 协议+铁则块+显性词参考+高频词提醒） | 正负混 | 1200 | config.ts:123 |
| draft | FEWSHOT_GUARD_TEXT（防抄护栏） | 负 | 无独立预算（拼入 task） | chapter.ts:74 |
| draft | bannedTopics【禁区】行 | 负 | 无独立预算（renderDraft 内） | render.ts:23 |
| draft | contStyleBlock（stitch/expand 续写注入） | 正 | 无预算参数 | chapter.ts:253, render.ts:150 |
| rewrite | hardRules | 负 | 500 | config.ts:144 |
| rewrite | styleRules 400 / styleDims 1600 / freqTerms 600 / fewShot 5000 | 正 | 同列 | config.ts:145-148 |
| rewrite | original 6000 / findings 800 / factBaseline 1000 / task 1200 | 供给/混 | — | config.ts:149-152 |
| rewrite | taskInstruction 内五段禁令（clicheFix/echoFix/scriptFix/shrinkGuardFix/fewShotGuard） | 负 | 无独立预算 | chapter.ts:395-401 |

正向"写作指导"类（styleDims+styleRules+freqTerms）draft 仅 3200 字符，负向禁令集中在 hardRules+task；供给类（worldview+characters+prevTail+continuity+blueprint）占 35500。8K 档（config.ts:126-139）风格族全零。

### 关键证据

- `apps/server/src/pipeline/chapter.ts:74`：`const FEWSHOT_GUARD_TEXT = '范例片段仅供腔调与尺度参照，不得复用其中连续 15 字以上的原文…'`（draft/rewrite 双侧共用）。
- `apps/server/src/pipeline/chapter.ts:284`：draft task = renderDraft + continue 腔调句 + FEWSHOT_GUARD_TEXT + renderTaskSummaryBlock（铁则+显性词+高频词，块序钉死 render.ts:175）。
- `apps/server/src/pipeline/chapter.ts:399`：shrinkGuardFix 禁令串；`:404-405` targeted/full 两式 taskInstruction 均以禁令为主体。
- `apps/server/src/context/assembler.ts:64`：draft 槽序注释钉死；`:107` prev2Tail 槽（预算 0 不产槽）。
- `apps/server/src/pipeline/rewrite.ts:37`：buildRewriteSlots。

## 二、正向缺失矩阵

| 步骤 | 有无正向指导注入 | 证据 |
|---|---|---|
| draft | 有（styleDims/styleRules/freqTerms/fewShot/铁则块/显性词参考） | chapter.ts:270-289 |
| qc | 部分（评准正向句一条；task 本体无风格指导） | render.ts:92（文风贴合评准） |
| rewrite | 有（targeted 亦补 styleDims+fewShot，DEC-2026-1122-03①） | chapter.ts:409-444 |
| stitch（顶格续写回路） | 部分（仅 contStyleBlock=规则+词表+尺度，无 dims/fewShot） | chapter.ts:307/463, render.ts:124-148 |
| expand（低带扩写回路，上限 2 段） | 部分（同 contStyleBlock） | chapter.ts:314-318, render.ts:136 |
| summarize | 无 | summarize.ts:62 仅 renderSummarize 结构字段 |
| polish（三 pass 校对） | 部分（pass 2 风格一致为正向但对齐句长/占比等 metrics，非档案画像） | polish.ts:21 |
| backfill-summaries | 无（复用 summarize 渲染） | backfill-summaries.ts |

**缺位清单**：stitch/expand 画像不完整（续写浓缩块 28575b9 有意为之防 plagiarism，但正向指导也一并缩水）；summarize/backfill 零注入；qc 无正向写作指导（只有评准）。

## 三、flag 缝（INKFORGE_* 盘点）

26 枚，全清单（定义处=首次读取处）：
- 配置域：INKFORGE_LLM_THINKING（config.ts:103,175,187；读取 anthropic.ts:26；文档 card-contq-07-thinking.md:6 + research-model-ab-eval.md）、INKFORGE_PORT/DATA_DIR/MOCK/CLOUD_BASE_URL/CLOUD_API_KEY/CLOUD_MODEL/ROLE_*6 枚（config.ts:91-103）、INKFORGE_CONFIG_FILE（settings.ts:19）、INKFORGE_CLOUD_ 前缀匹配（llm/factory.ts:10）、INKFORGE_WEB_DIST（routes.ts:57）、INKFORGE_TEST_SSE_PING_MS（routes.ts:987）、INKFORGE_MIGRATIONS_DIR（db/migrate.ts:6）、INKFORGE_WORKER_ENTRY（index.ts:10）、INKFORGE_WORKER_TSX（supervisor.ts:13）、INKFORGE_WORKER_EXIT_ZERO（worker/main.ts:20）、INKFORGE_STALE_MS（queue.ts:29）、INKFORGE_TEST_HEARTBEAT_MS（loop.ts:15）、INKFORGE_CLIQUES_PATH（chapter.ts:32, polish.ts:16）、INKFORGE_LANDING_WORDS_PATH/_USER_PATH（landing-words.ts:98/16）。
- 验收命令命中文件集（14 文件）与上表一致。
- **三位置惯例已操作化**：`docs/design/refactor-charter-layer0.md:42-44`——命名 `INKFORGE_REFACTOR_<层>_<件>`、默认=旧路径、影子单独 `_SHADOW`、缺一位置即打回。新路径 flag 应挂：config.ts（envSchema+AppConfig）、管线分支点（chapter.ts draft/rewrite 入口）、卡面/章程文档。

## 四、影子观测缝隙

- `apps/server/src/db/migrations/0002_runs.sql:11-21`：run_steps 列=step/attempt/status/lease_owner/heartbeat_at/started_at/ended_at/error/**output_version_id/output_json**。**无 params/journal 列**（runs 表亦无 journal；已试搜索词 `journal`、`params_json|ALTER TABLE run`，仅 chapter_versions.params_json 与 runs.kind 命中）。partial_outputs 表存流式半成品（:22-24）。
- **prompt 快照不落库**：仅 `chapter_versions.prompt_hash`（0001_core.sql:21；chapter.ts:325/470 写 hashPrompt(system,user) 的 hash）。装配产物 system/user/slotReport（assembler.ts:52-61）内存即弃。
- 影子表落点：迁移目录 `apps/server/src/db/migrations/`（migrate.ts:6），最新 0017_drop_style_weights.sql（0018 起顺延；章程 :38 钉「迁移号顺延现行序列，先例=0017」）。
- 双写对账：章程 §4（refactor-charter-layer0.md:34-38）有规则条文（双写+每 run 尾校验计数抽样 hash+幂等）；**仓内无已落地双写代码先例**（decision-log.md:1039/1065 为决议留痕）。

## 五、A/B 对评脚本现状

- 脚本在案：`scripts/eval/continuation-ab.mjs`（dc0b304 归档）。句切分/对话占比按 `apps/server/src/style/metrics.ts` 口径；场景线索=脚本内置固定表。
- 执行口径（research-model-ab-eval.md:56/166/238）：主库 VACUUM INTO 隔离副本 → 独立端口实例（8791-8794）→ `INKFORGE_CONFIG_FILE` 切臂（config.ts:159 文件覆盖 env）→ 同书同章 `POST /chapters/{n}/generate` maxRounds=2 → 五维对照，基线=原文章节 ch1/ch3/ch6 同脚本读数。
- 组一「同交互比生成」定义：refactor-blueprint-2026-12-02.md:71-72（同章同设定、两路径无人在环产出、盲评生成质量，量「喂什么」差距）；G2 门输入（refactor-charter-layer0.md:11②）。注意 decision-log.md:1050：双模型维度已废止，组一仅存「毛颖 vs 墨炉管线形态」对比。

## 未找到项与已试搜索词

- run_steps/journal 列：搜 `journal`、`params_json|ALTER TABLE run`（migrations 目录）——不存在，卡面「journal 列」假设不成立。
- prompt 快照落库：搜 `promptHash|prompt_hash|prompt_snapshot`——仅 hash 落库。
- 双写对账落地代码：搜 `双写|对账|影子`（docs/）——仅章程条文与决议留痕，无代码先例。
- 「显性度注入」（提交 e1a8249）：代码落点=render.ts 显性词池（renderTaskSummaryBlock :176-206，LANDING 池贪心预算）；未找到名为「显性度」的独立注入槽，已试 `显性|salience`。

## 验收命令复核指引

- `grep -rn "INKFORGE_" apps/server/src --include="*.ts" -l` → 应命中本报告第三节 14 文件集。
- `grep -n "prev2Tail" apps/server/src/pipeline/*.ts` → chapter.ts:282/436 + rewrite.ts:32/50（a39ffe6 落地点，与第一节表互证）。
