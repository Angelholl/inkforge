# 调研报告：generate run 字数震荡/剧情重复/拼接回路（f8989d94 代码面）

> 落盘说明：本报告由 code-reader 调研卡产出（执行者无写工具），主模型代落盘，内容照抄。2026-12-01。
> 关联反馈：风格落地差距大 / 字数与蓝图不符 / 剧情重复 / 文风不一致。姊妹件 [[research-run-f8989d94]]（DB 实据）。

## 调研结论（100字内）
target 7000 是用户在蓝图编辑区逐章手设字段 targetChars；qc 长度判定 ±20% 硬门。4104->5909->3604 三轮读数 = draft + 2 轮 rewrite（maxRounds=2），末轮仍越带且轮数耗尽 -> needs_human。剧情重复防护只比前 3 章，不查章内自重复；DEC-2026-1130-03 三卡只作用蓝图扩展，正文层重复现有机制管不到。

## 问 1：字数链路

### 7000 的来源：用户逐章手设，非默认、非蓝图表决推算
- `apps/web/src/pages/BookDetailPage.tsx:1223-1225` —— 蓝图编辑区「本章目标字数」输入框，用户直接填 7000。
- `apps/web/src/pages/BookDetailPage.tsx:444` —— 切章号时同步该章存量 `ch?.targetChars ?? 3000`。
- `apps/server/src/http/routes.ts:439-453` —— `putBlueprintChapter` 保存蓝图时透传 `targetChars`。
- `apps/server/src/http/schemas.ts:46,59` —— schema 允许任意正整数（无上限校验，7000 不会被拦）。
- `apps/server/src/db/repositories/chapters.ts:128,134` —— 缺省值 3000；batch 蓝图建议 `blueprint-batch.ts:27` 显式回传 `ch.targetChars` 防 3000 覆盖（`pipeline/mandate.ts:28` 注释钉了此语义）。
- 结论：config 默认 3000（`config.ts:205`），7000 只能是 UI 手设入库。

### prompt 层注入
- `apps/server/src/prompts/render.ts:6-12` —— `renderHardRules(7000)`：写「以 7000 字为目标，落在 6300-7700，8400 绝对上限，写完自行清点」。硬规则同时进 draft 槽（`chapter.ts:157,257`）与 rewrite 槽。
- `render.ts:3,18` —— draft 任务行再钉一遍「字数目标 7000 字，允许偏差 ±20%」。

### 输出预算（自适应 512000）
- `apps/server/src/pipeline/budget.ts:5-32` —— `TOKENS_PER_CHAR=4.0`，`estimateOutputBudget(7000,...)` = 7000*4+2048=30048 tokens，clamp [1024, 512000]。7000 字在 token 层可达，预算不是字数短缺原因。

### qc 长度判定
- `apps/server/src/quality/l0.ts:146-149`：

```ts
const charCount = countChars(input.draft);
const band = input.targetChars * 0.2;
const lengthPass = Math.abs(charCount - input.targetChars) <= band;
checks.push({ name: 'length', pass: lengthPass, ... });
```

容差 ±20%（5600-8400 通过带）。`l0.ts:248`：length 在硬失败名单内。
- 另有缩水门（DEC-2026-1129-01③）：`chapter.ts:332` 修订轮传 `minCharsFloor = draftCharCount*0.6`；`l0.ts:152-161` 修订版 ≥ 原草稿 60% 才过 shrink_guard。4104*0.6≈2462，故 3604 过缩水门但过不了长度带。

### 震荡机制（代码面推断）
- 无任何程序化长度收敛机制：长度只靠 prompt 文字要求（模型自报清点），rewrite 的 targeted 模式还要求「仅修复所列问题，其余保持原样」（`chapter.ts:375`），模型对长度的服从是概率性的。
- gate 选 best 只看 L1 overall 分（`chapter.ts:454`），**不偏向字数靠近 target 的版本**——3604 若分数最高会被落指针。
- 4104 起步短：draft 一次性自然收尾（finishReason=stop）即不触发拼接；rewrite1 冲到 5909（仍差 91 字不够 5600 下限，fail）；rewrite2 掉回 3604（fail）。三轮全越带 -> 每轮 hardFail -> `gate.ts:36-38` rewriteOrFail -> `chapter.ts:116,355-357` 轮数用满 maxRounds=2 -> needs_human。

## 问 2：拼接回路

### 触发条件
- `apps/server/src/pipeline/chapter.ts:77-92` —— `runStitchLoop`：仅当单次 completion `finishReason==='length'`（顶格截断）才续写，最多追加 3 段（共 4 段），自然收尾即停。draft（:289-290）与每轮 rewrite（:432-433）各自独立走一遍。拼接段数记入 version params `stitchSegments`（:291,434），DB 实据卡可直接查该字段。
- `budget.ts:8` —— CEILING_TOKENS=512000（DEC-2026-1126-06 自适应预算）。

### 接缝已知机制与盲区
- `apps/server/src/pipeline/stitch.ts:3-20` —— 接缝只裁「后缀-前缀最长重叠 ≤40 字」；**超 40 字完整重叠时约定「宁可留重复，不做半截裁剪」原样拼接**（:8-9,17 注释）。这是已知重复源：续写段若大段复述已写内容（>40 字），不裁、不报。
- 续写指令有软约束 `render.ts:123-130`「禁止重复已写内容」，但无程序化章内查重。
- 接缝文风断裂：无任何检测——段间仅做字面 overlap 裁剪，无风格连续性校验。
- 测试：`apps/server/test/pipeline/stitch.test.ts:6-17` 三例（≤40 裁剪/无重叠原样/超限不误裁），**无「续写段与已写段大面积改写级重复」用例，无文风断裂用例**。

### 38 分钟节奏推断
3 个 qc 长度读数 = draft + rewrite1 + rewrite2 共 3 次生成回合。每次生成 maxOutputTokens=30048，超时按 `budget.ts:38-44` `estimateRequestTimeoutMs`：30048/30 tokps *1.2 ≈ 20 分钟/次（上限 2400s=40min）。若 draft 与 rewrite 各触发了 1-2 段拼接，3 回合 x 1-2 次长调用 x 8-13 分钟/次 ≈ 30-40 分钟——**38 分钟完全符合「多轮 qc + 可能的拼接续写」节奏，而非单次生成**。两者区分以 version params 的 `stitchSegments` 与 steps 表 attempt 数为准（DB 卡）。

## 问 3：DEC-2026-1130-03 三卡作用域：只覆盖蓝图扩展，管不到正文

计划真值 `docs/plans/2026-11-30-blueprint-expansion-dedup.md`，逐卡：
- c853f04（B′ 近重复丢弃）：改 `apps/server/src/http/blueprint-merge.ts`（计划 :25）——`mergeSeedIntoBlueprint` 仅被 `routes.ts:677` 蓝图 suggest/merge HTTP 路径调用，**不进 pipeline**。
- 1309fd8（D-lite 用户草稿快照）：改 `apps/web/src/pages/BookDetailPage.tsx`（计划 :60）——`userSeedRef` 只切断 web 端「AI 稿回喂 seedText」回路，与 generate run 无关。
- 542d8b6（围栏放宽 + 探针）：改 `routes.ts:460` renderSeedBrief 文案与 :677 后探针 warning（计划 :38,49）——同属 `/blueprint/suggest` HTTP 路径。
- 计划 :10 全局约束自证：「改动仅作用 seed 在场路径」。

**正文层防重复的现有机制**（`l0.ts`）全部是「本章 vs 前 3 章」跨章比对：`replay_ngram`（:186-187, 8-gram 0.35）、`tail_replay`（:190-191, 章尾 200 字 0.20）、`echo_20gram`（:194-199, 20-gram 交集硬门）——`chapter.ts:126-131` prevTexts 只取前 3 章已入库版本。**章内自重复（本 run 第 7 章正文内部前后复述）无任何 L0 检查项**，只能依赖 L1 qc 的剧情维度 finding（软性、靠模型自觉）。结论：若 owner 看到的「剧情重复」发生在单章正文内部，现有修复（含 1130-03）根本管不到。

## 问 4：few-shot 污染面

- 注入块本身无护栏：`apps/server/src/style/inject.ts:16-27` —— `renderStyleBlock` 只拼【范例片段】原文，无「禁止抄写」字样；`chapter.ts:234-237` fewShotBlock 进 draft 槽。
- prompt 层防抄只在 **rewrite** 指令里（draft 无）：`chapter.ts:372` fewShotGuard「不得复用其中连续 15 字以上的原文（去空白比对，plagiarism 闸门硬拦）」。（注：此句为报告摘录，非阿美原文。）
- 程序化抓手：`l0.ts:116-125` `hasLongCopy` ≥15 连续字精确匹配（去空白后 substring），:202-203 `plagiarism_ngram` 硬失败；generate 模式以本次注入的 few-shot 样本为参考（`chapter.ts:333-334`）。
- **现成失败模式**：模型把样本段落**改写级搬运**（同义换词、每处改动 <15 字连续重合）不触发 plagiarism_ngram，也无语义级查重——照抄改写不足的样本段可畅通入库。≥15 字逐字照抄会在 draft 后被 L0 拦下转 rewrite，属已覆盖。
- 词表门/落地显著性（词汇级特征抓手）：
  - `l0.ts:207-224` beat_coverage AND 层：mandate 条目按 H/L 分级验词，H=≥1 H 词或 ≥2 不同 L 词、L=≥1 L 词（:218-219）——只验「出现与否」，**不验密度/频率**。
  - `chapter.ts:224` 高频词常注槽 + `render.ts:132-170` 显性词池 300 字贪心注入——纯 prompt 引导。
  - `l0.ts:252-270` style_drift 只看句长中位数/对话比/去重字符比三指标，±40% 带，**对粗口/身体名词等词汇级密度无任何度量**；每超带项仅记 1 softMajor。
  - 即：词表的实际抓手=「关键字出现次数的 OR/AND 门」+ prompt 文字，无密度量化与硬门。

## 问 5：测试覆盖缺口

| 项 | 现有测试 | 缺口 |
|---|---|---|
| 1 字数链路 | `apps/server/test/quality/l0.test.ts`（length 判定）；`test/quality/gate.test.ts`；`test/pipeline/chapter.test.ts` | 无「三轮长度越带 -> needs_human 终态」端到端用例；无 rewrite 长度不收敛行为测试；gate 无「字数偏离不参与 best 选择」的钉值 |
| 2 拼接回路 | `test/pipeline/stitch.test.ts:6-17` | 无超 40 字改写级重复场景断言（现行约定「宁留重复」无负向警示测试）；无接缝文风断裂检测（功能本身缺失）；无 runStitchLoop 多段时长/轮次集成测试 |
| 3 正文重复 | `test/quality/l0.test.ts:57-152`（replay/tail/echo 均为 vs prevTexts） | **零章内自重复检查**（无 draft vs draft 自身的 ngram/节拍复述检测）；1130-03 三卡测试（blueprint-merge.test.ts / blueprint-suggest.test.ts）不涉正文 |
| 4 few-shot | `l0.test.ts:64` plagiarism ≥15 字 | 无「改写级搬运逃逸」用例；draft 槽 fewShotGuard 缺失（仅 rewrite 有）无契约测试钉此不对称；词表无密度级断言（landing-words.test 只测出现/缺失） |

## 未找到项与已试搜索词
- 「蓝图表决数推算 targetChars」：未找到任何从蓝图/beats/表决推算字数的代码；已试 `targetLength|wordTarget|lengthTarget|7000|表决|vote`——targetChars 唯一来源=UI 手设（默认 3000）。
- 章内自重复检查器：未找到；已试 `self.*replay|intra|selfDup|nearDup`（nearDup 仅存在于 blueprint-merge/blueprintGate 语义，不入 pipeline）。
- few-shot 密度类抄用检测（fuzzy/similarity）：未找到，仅 hasLongCopy 精确 substring。
- 注：首度全库 Grep 超时，均改在 `apps/server/src`、`apps/web/src` 目录级搜索完成，无遗漏源码面（node_modules/dist 未查，无需查）。

## 三症状最可能机制假设（代码面推断，待 DB 实据对拍）

1. **字数不符（4104/5909/3604 vs 7000）**：长度只靠 prompt 文字约束 + 模型自报清点，无程序化长度收敛/扩写回路；7000 远超本地模型单次自然产出舒适区，rewrite 轮在「缩水门（仅 60% 地板）+ targeted 模式保原样」约束下随机游走，最终 best 按 L1 分而非字数贴近度选定 -> 落库版本大概率仍越带。对拍点：version params 的 `finishReason`/`stitchSegments`、steps 表 qc attempt 数。
2. **剧情重复**：若重复在章内——无任何检查项（L0 全部只比前 3 章，stitch 超 40 字重叠明确不裁）；若在跨章——replay/echo 门可能在第 7 章因前 3 章窗口外（如与第 1-3 章重复不检，prevTexts 只取 chapterNo-1 到 -3）而放行。对拍点：steps 表 qc outputJson 的 l0 checks details。
3. **文风不一致**：style_drift 仅 3 个统计指标、每项 1 softMajor、±40% 宽带；词汇级特征（粗口/身体名词）无密度度量无硬门；若本次走的是 rewrite targeted 模式，其注入面比 full 模式窄（`chapter.ts:378-394` 无 blueprint/continuity/prevTail 槽），修订段与原段文风断裂无检测。对拍点：qc outputJson 的 style_drift details 与 rewrite step 的 mode。
