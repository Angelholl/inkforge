# SH 基线读数报告 — books.id = 30eeb376-dd1a-4b1f-a85e-63206858927a

来源卡：`docs/design/card-sh-ameli-baseline.md`。本报告只含块名、字符数、计数、缺位标记、日期；零正文、零档案原文、零 prompt 原文。DB 全程 `mode=ro` 打开（dev 服务器在跑，未发任何写操作）。

## 1. 书元数据表

| 项 | 值 |
|---|---|
| 总章数 | 7 |
| 有摘要章数 | 7（chapter_summaries 行数 7，覆盖 distinct 章号 7） |
| 人物卡数 | 4 |
| 最近 run 条数（≤20 实得） | 5 |
| 最近 run 状态分布 | done=3；cancelled=2 |
| 最近 run 创建时间范围 | 2026-12-01T02:57:47.999Z ～ 2026-12-01T13:59:03.662Z |

档案分类计数（本书口径）：

| 类别（表名） | 本书条数 | 全库行数（参考） |
|---|---|---|
| book_style_profiles（绑定行） | 1（主档 1，辅档 0；快照在场） | — |
| style_profiles（被本书引用） | 1 | 6 |
| plot_profiles | 0 | 1 |
| spectrum_profiles | 0 | 2 |
| imitation_profiles | 0 | 0 |
| foreshadowings | 17（现值未回收 16 / 已回收 1） | — |
| outline_nodes | 0 | — |
| chapter_summaries | 7 | — |
| character_states | 24 | — |

books 行附注：landing_mandate_json=空；gen_gate_json=在场（更新于 2026-12-01T13:59:03.648Z）——两者为配置资产，非装配注入块，不计入第 2 节。

## 2. 装配读数表（目标 run：最近一个完成的含 draft 步骤的 run）

| 项 | 值 |
|---|---|
| run id | 78813d52-824d-428a-b473-64553f0a196a（done；创建 2026-12-01T13:59:03.662Z，结束 2026-12-01T14:21:25.811Z） |
| 处理章号 / 字数目标 | 第 7 章 / 7000 |
| 步骤序列（均 done） | draft(1) → qc(1) → rewrite(2) → qc(2) → rewrite(3) → qc(3) → summarize(1) → finalize(1) |

归属列：P=风格指导类，N=禁令/红线/护栏类，M=素材/协议类（映射表见第 4 节）。字符数=预算截断后实际入窗长度。

### draft (attempt 1) — 实测 promptTokens=5378

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| styleDims | 1274 | P | system |
| worldview | 542 | M | system |
| methodSlot | 227 | P | system |
| styleRules | 218 | P | system |
| characters | 182 | M | system |
| hardRules | 173 | N | system |
| prevTail（预算4000截断） | 4000 | M | user |
| fewShot | 2499 | P | user |
| prev2Tail（预算500截断） | 500 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| taskProtocol | 431 | M | user(task) |
| ironRules | 112 | P | user(task) |
| guardFewShot | 56 | N | user(task) |

### qc (attempt 1) — 无 token 落库；被测版本=第7章 draft 版

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| hardRules | 173 | N | system |
| draftContent（预算6000截断） | 6000 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| qcTaskProtocol | 995 | M | user(append) |

### rewrite (attempt 2，整章重写档) — 实测 promptTokens=5367

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| styleDims | 1274 | P | system |
| worldview | 542 | M | system |
| methodSlot | 227 | P | system |
| styleRules（预算400截断） | 218 | P | system |
| hardRules | 173 | N | system |
| prevTail（预算4000截断） | 4000 | M | user |
| fewShot | 2499 | P | user |
| prev2Tail（预算500截断） | 500 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| findingsList | 306 | M | user(task) |
| reviseRequirement | 212 | N | user(task) |
| ironRules | 112 | P | user(task) |
| fixHint(含引导词) | 39 | P | user(task) |
| outputFormat | 32 | M | user(task) |

### qc (attempt 2) — 无 token 落库；被测版本=第7章修订版#1

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| hardRules | 173 | N | system |
| draftContent | 3768 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| qcTaskProtocol | 995 | M | user(append) |

### rewrite (attempt 3，整章重写档) — 实测 promptTokens=5371

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| styleDims | 1274 | P | system |
| worldview | 542 | M | system |
| methodSlot | 227 | P | system |
| styleRules（预算400截断） | 218 | P | system |
| hardRules | 173 | N | system |
| prevTail（预算4000截断） | 4000 | M | user |
| fewShot | 2499 | P | user |
| prev2Tail（预算500截断） | 500 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| findingsList | 314 | M | user(task) |
| reviseRequirement | 212 | N | user(task) |
| ironRules | 112 | P | user(task) |
| fixHint(含引导词) | 39 | P | user(task) |
| outputFormat | 32 | M | user(task) |

### qc (attempt 3) — 无 token 落库；被测版本=第7章修订版#2

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| hardRules | 173 | N | system |
| draftContent（预算6000截断） | 6000 | M | user |
| blueprint | 322 | M | user |
| continuity | 132 | M | user |
| qcTaskProtocol | 995 | M | user(append) |

### summarize (attempt 1) — 无 token 落库；正文=入库指针版（第7章修订版#2）

| 块名 | 字符数 | 归属 | 位置 |
|---|---|---|---|
| systemRole | 21 | M | system |
| sumContent | 7058 | M | user |
| summarizeProtocol | 160 | M | user |
| foreshadowBlock（3条伏笔行） | 131 | M | user |
| rosterBlock（4条名册行） | 80 | M | user |

### finalize (attempt 1) — 无 LLM 调用，零注入块

| 汇总行 | 全 run 合计字符数 |
|---|---|
| **正向（P）总字符** | **13068** |
| **负向（N）总字符** | **1518** |
| 中性素材/协议（M）总字符（附加行，非卡面要求） | 45350 |

## 3. 正向缺位清单

各步注入块清单中无任何正向指导块（P=0）的步骤：

| 步骤 | P 字符数 | N 字符数 | 备注 |
|---|---|---|---|
| draft (1) | 4330 | 229 | 在场，非缺位 |
| qc (1) | 0 | 173 | 缺位——仅硬规则护栏在场 |
| rewrite (2) | 4369 | 385 | 在场（含修法句单列 39） |
| qc (2) | 0 | 173 | 缺位 |
| rewrite (3) | 4369 | 385 | 在场 |
| qc (3) | 0 | 173 | 缺位 |
| summarize (1) | 0 | 0 | 缺位（正负皆无） |
| finalize (1) | 0 | 0 | 无装配步骤，不适用 |

缺位计数：qc×3、summarize = 4 步无正向指导块（finalize 为无 LLM 装配，单列不计入缺位数）。

## 4. 口径说明

- **探库路径**：`sqlite_master` 取表名清单 → `PRAGMA table_info` 逐表探列；连接一律 `file:...?mode=ro`（python sqlite3 URI / better-sqlite3 readonly），dev 服务器在跑期间零写入。
- **journal 口径**：DB 无 journal 表，run_steps.output_json 与 chapter_versions.params_json 仅存 usage/gate/l0/l1/finishReason 等读数（无槽位清单落库）；第 2 节注入块清单由代码定义（context/assembler、prompts/render、style/inject、quality/l1、pipeline/rewrite·methodology·summarize）+ 本书数据本地重装配得出，预算取 config 默认档（profile=draft，qc 标准档）。
- **运行时刻口径**：各步可见状态=created_at < run.started_at 的行（本 run 自身的摘要/状态/伏笔写入发生在 summarize 落库之后）；被测正文/被修订正文=该 run 版本链原行；prevTail/prev2Tail=第6/5章在 run 开始前最新版；书绑定与风格档案快照视为运行期未变更。
- **字符数口径**：预算截断后的实际入窗长度（截断处已在块名括注）；分隔符按代码拼接方式归属到相邻组件行；summarize 的名册/伏笔行含空白折叠近似，±个位数误差。全局收缩回路未触发（各步合计 ≪ 总预算），无解析失败重试块。
- **分类映射表**：P={styleDims, styleRules, freqTerms, methodSlot, fewShot, ironRules, fixHint}；N={hardRules, guardFewShot, reviseRequirement(修订要求行)}；M={worldview, characters, blueprint, continuity, prevTail, prev2Tail, taskProtocol, draftContent/original/findings/factBaseline, qcTaskProtocol, repairPrompt, systemRole, rosterBlock, foreshadowBlock, outputFormat}。本 run 无 freqTerms/【高频词】内容（合并档案该字段为空），故未产槽；ironRules/fixHint 为 task 槽内嵌组件单列。
- **交叉核对**：重装配合计 vs 落库 promptTokens——draft 10668字/5378tok、rewrite#2 10588字/5367tok、rewrite#3 10596字/5371tok，字符/token≈1.97 三步同率 ✓（支撑重装配口径）。
- **合计行口径**：P/N/M 为逐步骤求和——同一块在多个步骤重复注入按步计次（全 run 注入负载视角）；卡面要求的两行汇总=P 总计 vs N 总计。

---
词表抽查（本文件对卡面 grep 式）：0 ✓
