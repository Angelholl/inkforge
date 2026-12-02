# 调研报告：续写管线 prompt 装配链（只读调研，未改动任何代码，未读取章节正文值）

> 落盘说明：code-reader 于 2026-12-01 完成调研但未落盘，本文件由主审依其会话回报代为落盘；关键断言另经 decision-critic 只读抽查独立复核（config.ts:116/95、assembler.ts:103、render.ts:123-140、chapter.ts:128-133/302/310/456、continuity.ts:33）。

## 一、结论（先行）

续写与 generate 共用同一条章管线（`runChapterPipeline`），风格注入（画像/六轴/铁则/词表/高频词/fewShot）自 DEC-2026-1117-04 起对 continue 模式**全量生效**，续写另有「前文腔调优先」尾缀与前文 voice 基准（style_drift/script_consistency 以锚点前文为参考）。**主要缝隙有三处**：(1) draft 的 prevTail 槽只注入**最近 1 章原文**且预算仅 1500 字（tail 截断），剧情承接主要靠 2500 字的摘要 continuity 槽，原文语料薄；(2) 顶格续写/低带扩写回路（stitch/expand）是**裸 user 回灌**——只带已写正文与续写指令，不带任何风格槽（依赖 system 前缀沿用，风险中等）；(3) 剧情合理性主要靠蓝图 mustHaveBeats 的 beat_coverage 硬门（keywords OR + 落地词 AND 层）与 planner 侧承接约束，**无 draft 后的剧情因果类 L0/L1 检查**（L1 七维含文风贴合但无「剧情合理性」专门维度）。seed/goal 防呆为服务端确定性合并（mergeSeedIntoBlueprint），不赌模型遵循度。

## 二、完整 prompt 装配链（API 入口 -> 最终 messages）

### 2.1 入口与 run 创建（continue 锚点防呆）

- path: apps/server/src/http/schemas.ts:71 —— `mode: z.enum(['generate','continue']).default('generate')`，createRun 请求模式定义。
- path: apps/server/src/http/routes.ts:919-923 —— continue 锚点先验：`fromChapter-1` 章无 currentVersionId 即 400「无续写锚点」。
- path: apps/server/src/db/repositories/runs.ts:108 —— `createRun(..., mode: 'generate'|'continue', ...)` 落库。
- path: apps/server/src/worker/loop.ts / supervisor —— 排队后调 `runChapterPipeline`（入口在 apps/server/src/pipeline/chapter.ts:99）。

### 2.2 管线内素材装载（chapter.ts）

- path: apps/server/src/pipeline/chapter.ts:108-118 —— 取章/书/blueprint/targetChars、 cliches/landingWords 装载、`runMode = runRow?.mode ?? 'generate'`。
- path: apps/server/src/pipeline/chapter.ts:126-134 —— continuity 快照文本 + **回看前 3 章原文**存入 `prevTexts`。
- path: apps/server/src/pipeline/chapter.ts:138-159 —— 风格绑定：`loadStyleBundle` + `mergeStyleProfiles` 合并档案；continue 模式 `voiceRefMetrics = computeStyleMetrics(prevTexts.join('\n'))`（以锚点前文为声线基准）。
- path: apps/server/src/pipeline/chapter.ts:160 —— `hardRules = renderHardRules(targetChars)`。

### 2.3 风格素材展开（draft 与 rewrite 共用）

- path: apps/server/src/pipeline/chapter.ts:232-242 —— `styleRulesText/styleTerms/styleFreqTermsText/styleDims/styleAxes/styleSamples` 全部取自 merged（continue 不设门）。
- path: apps/server/src/pipeline/chapter.ts:244 —— `styleDimsText = renderStyleDimsBlock(...)`（七维画像+六轴锚点）。
- path: apps/server/src/pipeline/chapter.ts:246-249 —— fewShot 块：受 `book.styleFewshotOn` 逐书开关（默认关），样本来自 merged.samples。
- path: apps/server/src/style/inject.ts:16-27 —— `renderStyleBlock`：规则行+范例片段+术语段（terms 截 5 条）。
- path: apps/server/src/style/inject.ts:30-34 —— `renderFreqTermsBlock`：高频词常注块（不受 fewShot 开关门控）。
- path: apps/server/src/style/inject.ts:65-80 —— `renderStyleDimsBlock`：六轴值 <40 取 low、>60 取 high 语义句（AXIS_GUIDES，inject.ts:37-62）。
- path: apps/server/src/style/merge.ts:25-28 —— 合并常量：RULES_TOTAL_BUDGET=800、TERMS_MAX=10、FREQ_TERMS_MAX=10、SAMPLE_QUOTA=6。

### 2.4 人物卡注入

- path: apps/server/src/pipeline/chapter.ts:260-265 —— `filterRosterForChapter(listActiveCharacters(bookId, chapterNo), blueprintText)`（已下线角色不进槽）-> `renderCharacterCards`。
- path: apps/server/src/http/character-instantiate.ts、apps/server/src/pipeline/roster.ts:7 —— roster 过滤与空蓝图判定。
- path: apps/server/src/prompts/render.ts:53-59 —— `renderCharacterCards`：【人物卡】姓名+设定行。

### 2.5 draft 槽装配（最终 messages）

- path: apps/server/src/pipeline/chapter.ts:266-284 —— `assembleContext(draftSlots({...}, config.budgets.draft), totalBudget)`；槽内容：
  - hardRules（:269）、worldview=book.description（:270）、characters（:271）、styleDims（:272）、styleRules（:273）、freqTerms（:274）、blueprint=JSON.stringify（:275）、continuity=快照文本（:276）、prevTail=**prevTexts[0]**（最近 1 章原文，:277）、fewShot（:278）、task（:279）。
- path: apps/server/src/pipeline/chapter.ts:279 —— task 行四段拼接：`renderDraft(...)` + continue 模式尾缀 `'\n前文腔调优先，文风档案作质感参照。'` + fewShot 防抄护栏 FEWSHOT_GUARD_TEXT（:72）+ `renderTaskSummaryBlock({ mustHaveBeats, styleRulesText, landingWords, freqTerms, scaleDimText: styleDims?.['尺度'] })`。
- path: apps/server/src/context/assembler.ts:64-109 —— `draftSlots` 槽序钉死：stable=hardRules/worldview/characters/styleDims/styleRules/freqTerms（system，KV 前缀）；volatile=blueprint/continuity/prevTail(tail)/fewShot/task（user）。
- path: apps/server/src/prompts/render.ts:16-26 —— `renderDraft`：【任务】+【本章目标】(blueprint.goal)+【节拍 N】(beats)+【必含节拍】(mustHaveBeats，含 grade/keywords)+【禁区】(bannedTopics)。
- path: apps/server/src/prompts/render.ts:149-192 —— `renderTaskSummaryBlock`：块序钉死【本章硬要求】->【文风铁则】（rulesText 前 3 非空行+尺度行）->【显性词参考】（H∪L/L 池贪心 300 字）->【高频词提醒】（前 5 条贪心 300 字）。
- path: apps/server/src/context/assembler.ts:32-62 —— `assembleContext`：单槽超预算 head/tail 截断；全槽超总预算迭代收缩最大 volatile 槽 10%。

### 2.6 采样参数与顶格/低带回路

- path: apps/server/src/pipeline/chapter.ts:285-300 —— drafter 调用：`temperature: 0.9, topP: 0.9`，maxOutputTokens=estimateOutputBudget(targetChars, sumSlotBudget, providers.local)，timeout=config.timeouts.draft。
- path: apps/server/src/pipeline/chapter.ts:80-95 —— `runStitchLoop`：finishReason==='length' 时用 `renderStitchContinuation(written)` 追加，最多 3 段。
- path: apps/server/src/prompts/render.ts:123-130 —— `renderStitchContinuation`：user=「从断点直接续写…【已写正文】全文【从断点继续】」（无风格槽，仅靠 system 延续）。
- path: apps/server/src/pipeline/chapter.ts:306-313 —— 低带扩写回路：`lowerBand = targetChars*0.8`，`while countChars < lowerBand && expandSegments < 2` 用 `renderExpandContinuation(draftText, deficit)` 续写（a8fea99 Task-09）。
- path: apps/server/src/prompts/render.ts:133-140 —— `renderExpandContinuation`：同样是裸回灌形态。

### 2.7 qc / rewrite 链

- path: apps/server/src/pipeline/chapter.ts:346-360 —— L0 装载：continue 模式 `referenceText: prevTexts.join('\n')`（script_consistency 基准）、generate 模式 `referenceTexts: styleSamples`（plagiarism）。
- path: apps/server/src/quality/l0.ts:169-308 —— 13 项检查（见旋钮清单）；beat_coverage 在 :264-274。
- path: apps/server/src/quality/l1.ts:45 —— L1 qc provider `temperature: 0.2`。
- path: apps/server/src/pipeline/chapter.ts:396-437 —— rewrite 槽：targeted 模式有 styleRules/styleDims/freqTerms/fewShot（:411-414）；full 模式另加 worldview/blueprint/continuity/prevTail（:426-434）。task 尾同样拼 renderTaskSummaryBlock（:400）。
- path: apps/server/src/pipeline/chapter.ts:440-446 —— rewriter `temperature: 0.7, topP: 0.9`。

### 2.8 planner（蓝图生成）链与 seed/goal 防呆

- path: apps/server/src/http/routes.ts:581-634 —— `suggestBlueprintCore` 槽表：hardRules/continuity(planner 专用 6 章摘要窗口 :587)/imitationStructure/plotReference/spectrumReference/outlineCard/worldview/plannerCharacters/prevTail(tail)/seedText/task。
- path: apps/server/src/http/routes.ts:639-647 —— planner 采样：`temperature: 0.3, topP: 0.9`，timeout 180000；provider=`state.plannerProvider ?? createRoleProvider(config,'planner')`（:565/:638，角色路由 env INKFORGE_ROLE_PLANNER，config.ts:94）。
- path: apps/server/src/http/routes.ts:469 —— `renderSeedBrief`（seedText 围栏防协议回环）；:490-498 seedText 解析回写；:632 seedText 槽 budget 3000 head 截断。
- path: apps/server/src/http/blueprint-merge.ts:24-38 —— `mergeSeedIntoBlueprint`：seed.beats 原样置前+nearDup 去重、`seed.goal?.trim() && (clone.goal = seed.goal)`（goal 非空以 seed 为准）、mustHaveBeats/bannedTopics 并集置前。
- path: apps/server/src/http/routes.ts:690-691 —— 建议后确定性合并：`report.blueprint = mergeSeedIntoBlueprint(seed, report.blueprint)`。
- path: apps/server/src/prompts/render.ts:246-266 —— `renderBlueprintTask`：【剧情承接】【人物一致】【伏笔节奏】负约束 + 上一章末尾 30 字/连续性 30 字摘录。

## 三、文风传递缝隙分析

1. 续写 vs 改写：风格槽集合一致（styleRules/styleDims/freqTerms/fewShot 双链都有，chapter.ts:273-274 与 :411-414）。无「落地词表只在某链装载」的缺口——landingWords 每章管线装载一次（chapter.ts:115），draft task 块与 rewrite task 块均经 renderTaskSummaryBlock 注入。
2. 缝隙 A：draft/rewrite 的 prevTail 只取 `prevTexts[0]`（最近 1 章），预算 1500 字 tail 截断（config.ts:116、assembler.ts:103 keep:'tail'）。其余前 2 章原文只进 L0 检查（prevTexts，:129-134）不进 prompt。
3. 缝隙 B：stitch/expand 回路的续写 user 消息无任何风格槽，若 system 与 user 组合下模型注意力衰减，续段文风可能漂移；缓解项：continue 尾缀+voiceRefMetrics 门控（chapter.ts:159、l0.ts:300-304）。
4. 前文原文注入与截断：draft prevTail=1500 tail；planner prevTail=4000 tail（config.ts:150）；顶格续写回灌的是「已写全文」（不限字数，render.ts:123-130，可能逼近 totalBudget，由 assembleContext 收缩机制兜底但 task 槽自身 budget 1200 优先保协议行）。

## 四、剧情合理性缝隙分析

1. beats 覆盖检查存在：path: apps/server/src/quality/l0.ts:264-274 —— mustHaveBeats keywords OR 层 + grade 分级词表 AND 层（H=L∪H 池 ≥1 H 词或 ≥2 L 词；L=≥1 L 词），missed 非空即 hardFail（:306 硬失败名单）。
2. planner 侧承接约束是纯 prompt 软约束（render.ts:260-262），无 L0 级「与上一章钩子衔接」的机械检查；L1 七维（packages/shared/src/domain.ts DIMENSIONS）偏文本质量，无独立剧情因果维度（path: apps/server/src/prompts/render.ts:90-91 列维度清单）。
3. 低带续写触发条件（a8fea99）：chapter.ts:306-313 —— `countChars(draftText) < Math.round(targetChars*0.8)`（严格小于，恰带内不触发），上限 2 段，每段一次完整 drafter 调用（temperature 0.9）。
4. 顶格续写（DEC-2026-1126-07）：finishReason==='length' 触发，最多 3 段（chapter.ts:80-95）。

## 五、可调「质量旋钮」清单

| 旋钮 | 位置 | 当前默认值 |
|---|---|---|
| draft 各槽预算（hardRules/worldview/characters/styleRules/styleDims/freqTerms/blueprint/continuity/prevTail/fewShot/task） | path: apps/server/src/config.ts:106-119 | 500/20000/8000/1000/1600/600/1000/2500/1500/5000/1200 |
| draft8k 档预算 | path: apps/server/src/config.ts:121-133 | freqTerms/styleRules/styleDims=0（低配关闭） |
| rewrite 槽预算 | path: apps/server/src/config.ts:137-147 | hardRules 500/styleRules 400/styleDims 1600/freqTerms 600/fewShot 5000/original 6000/findings 800/factBaseline 1000/task 1200 |
| planner 槽预算 | path: apps/server/src/config.ts:150 | hardRules 300/continuity 3000/prevTail 4000/task 800 |
| quality 阈值（targetChars/scoreThreshold/minGain/maxRounds） | path: apps/server/src/config.ts:205 | 3000/8.0/0.05/2 |
| scoreThreshold 入库覆盖（逐书/逐 run，DB 设置优先） | path: apps/server/src/pipeline/chapter.ts:121（readScoreThreshold，apps/server/src/settings.ts） | config 值 8.0 |
| drafter 采样 | path: apps/server/src/pipeline/chapter.ts:289-290 | temperature 0.9 / topP 0.9 |
| rewriter 采样 | path: apps/server/src/pipeline/chapter.ts:443-444 | temperature 0.7 / topP 0.9 |
| planner 采样 | path: apps/server/src/http/routes.ts:642-643 | temperature 0.3 / topP 0.9 |
| L1 qc 采样 | path: apps/server/src/quality/l1.ts:45 | temperature 0.2 |
| 角色路由（planner/drafter/qc/rewriter/summarizer 走 local/cloud） | path: apps/server/src/config.ts:94-99 | 全 local |
| 顶格续写段数上限 maxExtraSegments | path: apps/server/src/pipeline/chapter.ts:83 | 3 |
| 低带扩写：下限系数 0.8 / 段数上限 2 | path: apps/server/src/pipeline/chapter.ts:306-309 | 0.8 / 2 |
| 修订缩水门系数（60%） | path: apps/server/src/pipeline/chapter.ts:355、:393 | draftCharCount*0.6 |
| fewShot 逐书开关 styleFewshotOn | path: apps/server/src/pipeline/chapter.ts:246-249 | 书级字段，默认关 |
| fewShot 席位 SAMPLE_QUOTA | path: apps/server/src/style/merge.ts:28 | 6 |
| 辅档案规则封顶 RULES_TOTAL_BUDGET / TERMS_MAX / FREQ_TERMS_MAX | path: apps/server/src/style/merge.ts:25-27 | 800 / 10 / 10 |
| 显性词池预算 LANDING_POOL_BUDGET_CHARS | path: apps/server/src/prompts/render.ts:143 | 300 |
| 高频词提醒条数（slice 前 5） | path: apps/server/src/prompts/render.ts:183 | 5 |
| 铁则行数（rulesText 前 3 非空行） | path: apps/server/src/prompts/render.ts:159 | 3 |
| 六轴注入带（<40 low、>60 high） | path: apps/server/src/style/inject.ts:71 | 40/60 |
| replay_ngram 阈值 | path: apps/server/src/quality/l0.ts:229 | n=8, 0.35 |
| tail_replay 阈值 | path: apps/server/src/quality/l0.ts:232-233 | n=8, tail=200, 0.20 |
| echo/intra_echo 20-gram 零容忍 | path: apps/server/src/quality/l0.ts:236-249 | n=20, 0 命中 |
| plagiarism 连续字下限 | path: apps/server/src/quality/l0.ts:138 | 15 字 |
| word_density 软门阈值 | path: apps/server/src/quality/l0.ts:279 | ≥6.0/千字 |
| style_drift 基准与带宽 | path: apps/server/src/style/metrics.ts driftOverBandItems；基准选择 chapter.ts:159 | continue=前文 metrics / generate=绑定档案快照 |
| gate 判定序与阈值 | path: apps/server/src/quality/gate.ts:26-62 | hardFail/softMajor+major>=2/blocker/minGain/scoreThreshold |
| 落地词表（H/L 池）来源与优先级 | path: apps/server/src/quality/landing-words.ts:19-23、:101-112；默认词表 apps/server/config/quality/landing-words.default.txt | 用户文件 > INKFORGE_LANDING_WORDS_PATH > 仓库默认 |
| 套话表 | path: apps/server/src/pipeline/chapter.ts:32；apps/server/config/quality/cliches.default.txt | INKFORGE_CLIQUES_PATH 可覆盖 |
| 落地格确定性叠加（outline card LANDING） | path: apps/server/src/http/routes.ts:676-679 | 卡有落地则直接并 mustHaveBeats |
| 前文回看章数（prevTexts 窗口） | path: apps/server/src/pipeline/chapter.ts:129 | 3 章 |
| planner 摘要窗口 | path: apps/server/src/http/routes.ts:587 | 6 章 |
| 总预算公式 | path: apps/server/src/pipeline/chapter.ts:165 | contextWindow - maxOutput - 500 |
| 槽溢出收缩步长 | path: apps/server/src/context/assembler.ts:40 | 10% |
| timeouts（draft/qc/rewrite/summarize/refine） | path: apps/server/src/config.ts:206 | 3600000/900000/3600000/1200000/180000 |
| provider contextWindow/maxOutput | path: apps/server/src/config.ts:166-167、:177-178 | local 524288/8192；cloud 200000/8192 |

`nudgeWeights`：**未找到**（全库 Grep `nudgeWeights|nudge` 零命中，apps/server/src 与 packages 均无）。已试搜索词：nudgeWeights、nudge。

## 六、未找到项与已试搜索词

- `nudgeWeights`：未找到（搜索词：nudgeWeights、nudge）。该卡面提及的旋钮在本代码库不存在，或属尚未落地/已移除项。
- 提交锚点 ca4ce37/70a0d66/a8fea99/153843b/5034bdc/9e1ed18/c853f04/8f9be5d/e58944b：本调研环境无 git 执行能力（只读工具集无 Bash），未逐一核对提交；但对应功能均已按 DEC 编号在代码中定位（DEC-2026-1126-07 顶格续写、DEC-2026-1201-01 Task-07/09、DEC-2026-1128-01 F1、DEC-2026-1125-03 FB-F4-2 等，见上文 path:line）。
- 「draft 后的剧情因果/逻辑合理性机械检查」：未找到专门 L0 检查项；L0 名单（l0.ts:8）共 13 项，无 plot/coherence 类。已试搜索词：plot coherence、剧情、合理、causal。
