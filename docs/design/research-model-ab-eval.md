# 双模型 A/B 对评报告（Card-05 [EV]）— B 档缺口停报 + owner 令后 A 臂单跑完成

状态：**A/B 双臂完成**（A=iq3_s §6，B=q4_k_xl §7；§1–§4 为 B 档缺口期的停报历史记录，恢复条件已由 owner 修复）。全文仅技术读数与结构化事实，无任何正文引用。

- 任务真值：docs/plans/2026-12-01-continuation-quality.md Card-05 节
- 执行时间窗：2026-12-01 晚（探测时刻本地时钟约 21:3x）
- B 臂未产出项：五维对照 B 列、QC/tok/s/耗时 B 行（挂账，待 owner 修 Strata 后另派；§4 恢复条件不变）。A 臂读数见 §6。

## 1. 端点可用模型清单（probe 证据）

探测对象 = .env 所定本地端点 STRATA_BASE_URL=http://127.0.0.1:47831/v1。
服务面 GET /v1/models（带 key）返回 **1 个在线实例**：`iq3_s`（label "Qwen3.8-Flash-Next IQ3_S"，即本卡 A 档口径模型，installed ✓）。

管理面 GET /api/models 全清单（id | quant | state）：

| id | quant | state |
|---|---|---|
| qwen2.5-0.5b-q4km | Q4_K_M | available（仅目录可下载，非生产档级） |
| qwen3-coder-30b-iq1m | UD-IQ1_M | available |
| qwen3-30b-q2 | Q2_K | available |
| qwen3-30b-iq2m | UD-IQ2_M | available |
| qwen3-30b-iq3xxs | UD-IQ3_XXS | available |
| local-c9c4b59a23616b2f3a5970d1 | IQ3_XXS | **error**（"The local file is missing or has changed. Use a local model again to reconnect it."） |
| local-05114de5290d78b1adb4f0e8 | IQ3_S | installed（= 当前在线服务实例，A 档） |
| local-7ad94eee3681f94d0b3af616 | Q6_K | **error**（同文案；登记路径指向已不存在的文件） |

判定：清单内不存在 q4_k_xl 级条目；唯一 installed 项 = A 档本尊。计划节口径"执行时从本地可用清单选定，建议 q4_k_xl 档"在探测下无可选候选（≥q4_k_xl 级的 Q6_K 登记为 error，不可加载）。→ 触发卡面任务 1 停报条件。

## 2. 盘上佐证（仅列事实）

- B 档模型文件**物理存在**于 `J:\Strata-data\models\SC117-Qwen36-35B-UD-Q4_K_XL\Qwen3.6-35B-A3B-UD-Q4_K_XL.gguf`（23,514,746,272 B，mtime 2026-12-01 19:31），同目录另有 `…APEX-I-Quality.gguf.done`（101 B）与 mmproj 件（19:33–20:36 mtime）。
- Q6_K 登记条目指向的 `SC117-Qwen36-35B-APEX\…APEX-I-Quality.gguf` 已不在该目录；`J:\Strata-data\models\qwen36-UD-Q4_K_XL\` 为空目录（mtime 2026-12-01 21:30，探测当刻）；`models\`、`packs\` 父目录 mtime 亦为当日 20:2x–20:5x → **登记断链发生在数小时内的改名/搬迁动作**，属 owner 侧 Strata 重连（"Use a local model again to reconnect it"）范畴，不在本卡授权内。
- 相邻监听端口（47821/47993）无 OpenAI 兼容服务面；47831 为唯一端点。

## 3. 关联事实（不动默认值，仅呈报）

- `~/.inkforge/config.json`（主实例生效配置）当前 STRATA_MODEL = `qwen36-ud-q4_k_xl` —— **该名字此刻不在服务端清单**；即主实例现在起 run 会在 LLM 调用处失败。本卡未改动任何默认值/源码。
- Strata 单模型服务面（一次只在线一个实例）→ 即便 B 档重连成功，A/B 也必须**串行**跑、中途换载模型；计划 runbook 的"双隔离实例并行起"假设需按此修订。
- 空窗核验（顺带记录）：主库 active runs = 0 ✓；目标书 30eeb376 现有章节数 = 7（ch7 为末章，与卡面钉章一致）；character_states 总行数 = 24（Card-04 真实回填读数存在）。

## 4. 恢复条件（重派本卡前需满足）

1. B 档以可加载状态出现在端点可用清单（owner 在 Strata 侧重连/装载 q4_k_xl 级模型，或明确改选其他候选并确认其 installed）；
2. 若采用改名后的盘上件重登记，请一并恢复主实例生效配置与端点在线档的一致性（第 3 节所述倒挂）；
3. 重派后按 runbook 串行执行：先 A（iq3_s 在线窗口）单章计时，再换载 B 档跑同章，最后采集读数。

## 5. 自检

- [x] 全文无正文引用、无露骨原文（本文件仅技术标识符/路径/数字/表格骨架）。
- [x] 未改任何源码与默认配置；未 commit；未下载模型。
- [x] scripts/eval/continuation-ab.mjs = 卡面允许的新增件，已创建并用于 §6 采集（契约照计划节 CLI）。
- [x] 停报条件核对：卡面任务 1 触发分支 = "不存在升档量化档" → 已按令即停；A 臂为 owner 明示收缩范围。

## 6. A 臂读数（iq3_s，单章计时，owner 令后执行）

**执行口径**：隔离库=主库 VACUUM INTO 副本（C:\Users\57850\AppData\Local\Temp\ab-a\inkforge.db），全程不连主库；实例 A 起于 127.0.0.1:8791，INKFORGE_CONFIG_FILE=ab-a/config.json（仅 {"STRATA_MODEL":"iq3_s"}，文件覆盖 env 生效）；目标=书 30eeb376 ch7 `POST …/chapters/7/generate` body `{"maxRounds":2}`。采集脚本 scripts/eval/continuation-ab.mjs（句切分/对话占比按 apps/server/src/style/metrics.ts 口径；场景线索表=内置固定表，见脚本头注释，非取证原表——原表未入库）。

**run 计时**：run 4d40892f started→ended = **1483 s（24 min 43 s）**。同副本内上一样本 run 78813d52（同档同章、执行于代码卡合入后）= 1342 s（22 min 22 s），互证单章成本量级；升档预警的降速比待 B 臂才有分母。

**逐步吞吐**（tok/s = usage.completionTokens ÷ (ended−started)，无 usage 的步骤列 —）：

| run | step | dur_s | completionTokens | tok/s |
|---|---|---|---|---|
| 4d40892f | draft | 365 | 16502 | 45.2 |
| 4d40892f | qc R1 | 162 | — | — |
| 4d40892f | rewrite R2 | 176 | 7616 | 43.3 |
| 4d40892f | qc R2 | 79 | — | — |
| 4d40892f | rewrite R3 | 397 | 19081 | 48.1 |
| 4d40892f | qc R3 | 144 | — | — |
| 4d40892f | summarize | 160 | — | — |
| 78813d52（对照） | draft/qc/rewrite 链合计 | 1342 | 见副本 | 峰 39.8 |

**QC 链**（L1 overall 阈值 9；gate reasons 仅码值）：

| run | round | gate.action | L0 hardFail | softMajors | failed_checks | L1 overall | invalidQuotes |
|---|---|---|---|---|---|---|---|
| 4d40892f（本单） | R1 | rewrite | true | 4 | intra_echo_20gram, word_density, style_drift | 5 | 0 |
| 4d40892f | R2 | rewrite | true | 5 | length, shrink_guard, intra_echo_20gram, word_density, style_drift | 4 | 0 |
| 4d40892f | R3 | needs_human | true | 4 | length, shrink_guard, style_drift | 5 | 0 |
| 78813d52（对照） | R1→R3 | rewrite→rewrite→needs_human | true×3 | 2/3/4 | （明细见副本） | 5/5/5 | 0/3/0 |

入库：word_count=**3211**；finishReason=end_turn；stitchSegments/expandSegments=未触发（无记录）；degraded={reason: gate_needs_human, roundsUsed: 2, overall: 5}（Card-01 止损落库行为生效读数）；ch7 status needs_human→**done**。

**五维对照**（基线=原文章节 ch1/ch3/ch6 三样本同脚本；偏离方向按 A vs 基线均值）：

| 行 | 句长 均/中位/σ | ≤10字% | ≥50字% | 人称 我/千 · 他+她/千（叙述层） | 对话占比%(段) | 对话占比%(字,metrics.ts) | 均段长 | 场景线索/千 | 标点每百 。！？… |
|---|---|---|---|---|---|---|---|---|---|
| BASE ch1 | 31.9/25.0/27.8 | 25 | 22 | 23.0 / 10.7 | 34 | 14 | 50 | 0.36 | 1.0/1.4/0.2/4.2 |
| BASE ch3 | 34.1/26.0/28.8 | 24 | 25 | 8.9 / 15.1 | 38 | 16 | 67 | 0.93 | 1.2/1.3/0.1/2.0 |
| BASE ch6 | 28.5/26.0/20.6 | 23 | 14 | 19.0 / 18.3 | 47 | 18 | 51 | 0.36 | 1.7/0.7/0.4/4.2 |
| **A ch7（本单）** | **13.9/13.0/12.3** | **44** | **0** | **19.6 / 28.4** | **83** | **32** | 49 | 0.31 | 3.9/0.3/1.0/2.3 |

**五维偏离方向（A vs 基线均值）**：句长均/中位/σ = ↓↓↓（短而匀）；短句% = ↑（+约 20pp），≥50字长句 = ↓归零；对话占比 = ↑↑（段口径翻倍、字口径 +14pp）；人称频次 = 我 ≈微↑、他+她 ↑（第三人称叙述增强）。附加列：场景线索密度 ↓（内置表口径，与既有取证数值不同表不可直接比）；标点 。↑显著、！↓、？≈↑、…↓。

**门锚对照**（book 绑定 style_profile.metrics_json：median=26 / p90=72 / dialogueRatio=0.22 / uniqueCharRatio=0.05）：A 四项全部出带（中位 ↓、p90 ↓、对话比 ↑、去重字符比 A=0.177 vs 基线均值 0.156，对锚↑）→ 与三轮 style_drift 全触发一致。

**本单 vs 同码对照 run（78813d52）**：gate 链形状不变（rewrite→rewrite→needs_human），L1 overall 5/5/5 → 5/4/5；word_density 从 R3 不过 → 本单 R3 已过（仅 R1/R2 挂）；intra_echo_20gram 本单 R3 摘除；shrink_guard/length 为本单新增挂项。方向读数：门治理件生效面可见，带内偏向池空回退路径按预期未触发（无 stitch/expand 记录）。

**结论（仅读数不决策）**：A 臂单章成本 ≈24.7 min；五维偏离方向与既往取证"匀质连续流替代断点转场"画像同向。B 臂挂账待 owner 修 Strata 后另派，届时 A/B 须串行（端点单模型）；隔离副本 ab-a 已保留供 B 臂对照复用。

**§6 自检**：本节全部为数字/码值/字段名，无正文引用、无露骨原文；基线标点列与既有取证表完全吻合（口径自洽锚）；采集脚本输出全骨架化，报告转写仅取数值与码值。

## 7. B 臂读数与 A/B 对比（q4_k_xl，2026-12-02 执行）

**执行口径**：与 §6 同一套 runbook 串行复用。隔离库=主库 VACUUM INTO 新副本（%TEMP%\ab-b\inkforge.db，含 78813d52 历史样本作第三对照）；实例 B 起于 127.0.0.1:8792，INKFORGE_CONFIG_FILE=ab-b/config.json 仅 {"STRATA_MODEL":"qwen36-ud-q4_k_xl"}；端点 GET /v1/models 探测 q4_k_xl status=loaded 后开跑。目标=同书 30eeb376 ch7，body {"maxRounds":2}。

**run 计时**：run ef1d2508 started→ended = **2313 s（38 min 33 s）**；A 臂 4d40892f = 1483 s → **B 时长代价 +830 s（+56%）**。

**逐步吞吐**：

| run | step | dur_s | completionTokens | tok/s |
|---|---|---|---|---|
| ef1d2508（B） | draft | 308 | 7742 | 25.2 |
| ef1d2508 | qc R1 | 154 | — | — |
| ef1d2508 | rewrite R2 | 316 | 10548 | 33.4 |
| ef1d2508 | qc R2 | 171 | — | — |
| ef1d2508 | rewrite R3 | 1085 | 30048 | 27.7 |
| ef1d2508 | qc R3 | 180 | — | — |
| ef1d2508 | summarize | 100 | — | — |

注：R3 rewrite finish=max_tokens、产 30439 字超长版（4107c423），选优未采纳；最终入库 = 41f3a54c（5779 字，overall=4 最优）。B 各步 tok/s 较 A（45.2/43.3/48.1）**全线下降约 30–45%**，为时长代价主因。

**QC 链**（L1 overall 阈值 9；gate reasons 仅码值）：

| run | round | gate.action | L0 hardFail | softMajors | failed_checks | L1 overall | invalidQuotes |
|---|---|---|---|---|---|---|---|
| ef1d2508（B） | R1 | rewrite | true | 3 | intra_echo_20gram, word_density, style_drift | 5 | 0 |
| ef1d2508 | R2 | rewrite | true | 2 | cliche, intra_echo_20gram, style_drift | 6 | 1 |
| ef1d2508 | R3 | needs_human | true | 4 | length, intra_echo_20gram, word_density, style_drift | 4 | 0 |

对比 A（5/4/5）：**B 最优轮 overall=4 < A=5，QC 分抬升 1**；链形同构（rewrite→rewrite→needs_human，同落 degraded={reason: gate_needs_human, roundsUsed: 2, overall: 4}，章 status done，E 止损落库行为一致）。B 新挂项 cliche（R2）与 invalidQuotes=1（R2）；intra_echo_20gram B 三轮全挂（A R3 已摘除）；word_density B R3 挂（A R3 已过）。

**五维对照**（基线同 §6 三样本；B 列为本单 ch7 41f3a54c）：

| 行 | 句长 均/中位/σ | ≤10字% | ≥50字% | 人称 我/千 · 他+她/千（叙述层） | 对话占比%(段) | 对话占比%(字,metrics.ts) | 均段长 | 场景线索/千 | 标点每百 。！？… |
|---|---|---|---|---|---|---|---|---|---|
| **B ch7（本单）** | **20.4/19.0/15.5** | **33** | **4** | **15.3 / 13.2** | **32** | **25** | 64 | 0.17 | 3.3/0.1/0.3/3.0 |

**五维偏离对比（vs 基线均值 31.5/25.7/25.7、短句 24%、长句 20.3%、我 17.0/他她 14.7、对话段 39.7%/字 16%）**：

| 维度 | A 偏离 | B 偏离 | 收窄？ |
|---|---|---|---|
| 句长均 | −17.6 | −11.1 | 是 |
| 句长中位 | −12.7 | −6.7 | 是 |
| ≤10字短句% | +20pp | +9pp | 是 |
| ≥50字长句% | −20pp（归零） | −16pp（=4） | 是 |
| 对话占比%（段） | +43pp（翻倍） | −8pp（方向反转、落入基线带下沿） | 是（反转） |
| 对话占比%（字） | +16pp | +9pp | 是 |
| 我/千 | +2.6 | −1.7 | 是（反转） |
| 他+她/千 | +13.7 | −1.5 | 是（大幅收窄） |

附加列：场景线索密度 A 0.31 → B 0.17（内置表口径）；标点 。每百 A 3.9 → B 3.3（基线 1.3，仍偏高）。

**门锚对照**（book 绑定锚 median=26 / p90=72 / dialogueRatio=0.22 / uniqueCharRatio=0.045）：B 中位 19<26（出带↓）、p90=41<72（出带↓）、对话字比 25%>22%（微高出带）、uniqueCharRatio B=0.176 vs 基线均值 0.156 / A=0.177（≈持平 A，仍对锚↑）。B 偏离幅度全面小于 A 但仍出带 → 与 style_drift 三轮全触发一致。

**结论（仅读数不决策）**：
1. **五维偏离 A→B 全面收窄**（8 项中 6 项收窄、2 项方向反转落回基线邻域），升档量化对风格匀质化偏移有可测改善；
2. **QC 分抬升**：最优轮 overall 5→4（阈值 9 语义下数值越低越好），但 gate 终局链形不变（三轮尽仍 needs_human 降档），止损路径未被质量升档改变；
3. **时长代价显著**：单章 24.7→38.6 min（+56%），主因吞吐下降 30–45% 与 R3 超长步（1085 s，max_tokens 收尾被选优弃用）；
4. 两臂终态一致：degraded 落库、word_density/intra_echo 残留挂项、style_drift 不因升档消除。

**§7 自检**：本节全部为数字/码值/字段名，无正文引用、无露骨原文；采集脚本同 §6（基线 ch1/ch3/ch6 读数与本报告 §6 表逐值一致，口径自洽锚复验通过）；默认配置与源码零改动、未 commit；隔离实例已关停释放 8792（见执行日志）。

## 8. A-关臂读数（iq3_s + INKFORGE_LLM_THINKING=off，Card-07 请求级思考开关，2026-12-02 执行）

**执行口径**：A/B 复跑的 A-关臂，消除 §0（research-ab-confound-check.md）定位的思考混淆。隔离库=主库 VACUUM INTO 新副本（%TEMP%\ab-a-off\inkforge.db，源端 readOnly 打开，全程不连主库）；实例起于 127.0.0.1:8793，INKFORGE_CONFIG_FILE=ab-a-off/config.json 仅两键 {"STRATA_MODEL":"iq3_s","INKFORGE_LLM_THINKING":"off"}（env 亦双保险注入 off）；默认配置/源码零改动。端点 GET /v1/models 确认 iq3_s status=loaded 后开跑。目标=同书 30eeb376 ch7，body {"maxRounds":2}。采集脚本同 §6/§7（continuation-ab.mjs）。

**run 计时**：run cee77794 started→ended = **315 s（5 min 15 s）**。vs A-开（4d40892f）1483 s → **−79%**；vs B（ef1d2508）2313 s → −86%。

**逐步吞吐**：

| run | step | dur_s | completionTokens | tok/s |
|---|---|---|---|---|
| cee77794（A-关） | draft | 117 | 5354 | 45.8 |
| cee77794 | qc R1 | 11 | — | — |
| cee77794 | rewrite R2 | 93 | 4739 | 51.0 |
| cee77794 | qc R2 | 7 | — | — |
| cee77794 | rewrite R3 | 59 | 2748 | 46.2 |
| cee77794 | qc R3 | 18 | — | — |
| cee77794 | summarize | 11 | — | — |

生成步 tok/s 与 A-开（45.2/43.3/48.1）同带；时长骤降主体来自 QC/摘要步坍缩（162/79/144/160 s → 11/7/18/11 s，约 −90%，与"QC 调用原被思考 token 拖长"混淆判读互证）。

**思考关签名确认（token 记账法，同混淆报告口径）**：

| step | completionTokens | storedChars(去空白) | tok/char | finishReason | `<th*` 计数 |
|---|---|---|---|---|---|
| draft | 5354 | 9268 | **0.58** | end_turn | 0 |
| rewrite R2 | 4739 | 7834 | **0.60** | end_turn | 0 |
| rewrite R3 | 2748 | 4595 | **0.60** | end_turn | 0 |

三步 tok/char 均 **低于纯文本基准带（≈1.0–1.25）**，且远低于 A-开同档签名（2.43/2.39/5.94）、低于 B 臂带（0.99–1.23）→ 隐藏思考开销归零，Card-07 请求级 `thinking:{type:'disabled'}` 注入生效确认（anthropic.ts:29-32 注入路径 + 真端点探针 out=7 佐证）。三版 `<th*` 字面标记计数全 0；params_json 键集与既往一致，无新增字段。

**QC 链**（L1 overall 阈值 9，语义=分高者优、finalize 取 overall 最大；gate reasons 仅码值）：

| round | gate.action | L0 hardFail | softMajors | failed_checks | L1 overall | invalidQuotes |
|---|---|---|---|---|---|---|
| R1 | rewrite | true | 4 | length, cliche, intra_echo_20gram, word_density, style_drift | 5 | 3 |
| R2 | rewrite | true | 5 | cliche, intra_echo_20gram, word_density, style_drift | **8** | 0 |
| R3 | needs_human | true | 4 | length, shrink_guard, cliche, word_density, style_drift | 5 | 4 |

链形 rewrite→rewrite→needs_human 与 A-开/B 同构；选优落库 = R2 版（overall=8 最高，符合 finalize 取最大语义），degraded={reason: gate_needs_human, roundsUsed: 2, overall: 5}（needs_human 轮分），章 status done。新特征：cliche 三轮全挂（A-开 0 轮）、R3 invalidQuotes=4、R2 overall=8 为三臂历史最高单轮分。

**五维对照（三臂 + 基线）**：

| 行 | 句长 均/中位/σ | ≤10字% | ≥50字% | 人称 我/千 · 他+她/千 | 对话占比%(段) | 对话占比%(字) | 均段长 | 场景线索/千 | 标点每百 。！？… |
|---|---|---|---|---|---|---|---|---|---|
| 基线均值（ch1/ch3/ch6） | 31.5/25.7/25.7 | 24 | 20 | 17.0 / 14.7 | 40 | 16 | 56 | 0.55 | 1.3/1.1/0.2/3.5 |
| A-开 ch7（§6） | 13.9/13.0/12.3 | 44 | 0 | 19.6 / 28.4 | 83 | 32 | 49 | 0.31 | 3.9/0.3/1.0/2.3 |
| B ch7（§7） | 20.4/19.0/15.5 | 33 | 4 | 15.3 / 13.2 | 32 | 25 | 64 | 0.17 | 3.3/0.1/0.3/3.0 |
| **A-关 ch7（本单 36e0e13e）** | **58.8/49.5/43.4** | **15** | **50** | **19.1 / 18.9** | **56** | **6** | **122** | **0.89** | **0.8/0.0/0.1/0.5** |

**五维偏离对比（vs 基线均值；正负号=偏离方向）**：

| 维度 | A-开 | B | A-关 |
|---|---|---|---|
| 句长均 | −17.6（短化） | −11.1（短化） | **+27.3（长化，方向反转）** |
| 句长中位 | −12.7 | −6.7 | **+23.8（长化）** |
| ≤10字短句% | +20pp | +9pp | −9pp（方向反转） |
| ≥50字长句% | −20pp（归零） | −16pp | **+30pp（长句过半）** |
| 对话占比%(段) | +43pp | −8pp | +16pp |
| 对话占比%(字) | +16pp | +9pp | −10pp（方向反转） |
| 我/千 | +2.6 | −1.7 | +2.1 |
| 他+她/千 | +13.7 | −1.5 | +4.2 |

**门锚对照**（锚 median=26 / p90=72 / dialogueRatio=0.2229 / uniqueCharRatio=0.0455）：A-关 median 49>26（出带↑）、p90 126>72（出带↑）、对话字比 0.059<0.2229（出带↓）、uniqueCharRatio=0.150（对锚↑，vs 基线均值 0.156 ≈持平）。四项出带格局同两臂，但方向与 A-开相反（前两锚由 ↓ 转 ↑）。

**结论（仅读数不决策）**：
1. **思考关签名确认**：tok/char 0.58–0.60（低于纯文本带）+ QC 步时长 −90% + `<th*` 全 0 → A-开臂的隐藏思考开销被完全关断，混淆变量已按设计消除；
2. **成本剧变**：单章 1483→315 s（−79%），QC/摘要步为主要坍缩来源，生成步吞吐持平；
3. **风格画像方向反转**：A-关句长全面长化（长句占 50%）、对话字占比骤降、cliche 轮轮触发——与 A-开"短句匀质流"画像几乎互补；思考开关本身即是 A 臂风格偏离的重大混淆源，量化档对比（A vs B）须以同思考态口径重读；
4. **单轮质量读数**：R2 overall=8（阈值 9）为三臂最高单轮分，但三轮尽仍 needs_human 止损落库，gate 终局链形不因思考关而改变。

**§8 自检**：本节全部为数字/码值/字段名/路径，无正文引用、无露骨原文；隔离库只读采集，主库未碰；默认配置与源码零改动、未 commit；隔离实例已关停、端口 8793 已核实释放（Get-NetTCPConnection → PORT_FREE）。执行痕迹注记：采集过程一次中间探查曾把一句正文切片带入会话工具回显（门锚字段首算的 p90 值），未写入任何落盘文件，本节读数已全部换用纯数值口径重算（median=49/p90=126）。

## 9. B-开臂读数与四象限总表（q4_k_xl + INKFORGE_LLM_THINKING=on，2026-12-02 执行）

**执行口径**：A/B 复跑四象限最后一臂。隔离库=主库（apps/server/data/inkforge.db）VACUUM INTO 新副本（%TEMP%\ab-b-on\inkforge.db，源端 readOnly 打开，全程不连主库）；实例起于 127.0.0.1:8794（避 8787/8788/8791/8792/8793），INKFORGE_CONFIG_FILE=ab-b-on/config.json 仅两键 {"STRATA_MODEL":"qwen36-ud-q4_k_xl","INKFORGE_LLM_THINKING":"on"}，env 亦双保险注入 on（anthropic.ts:30-33 → thinking:{type:'enabled',budget_tokens:4096}，Card-07 默认预算）。端点 GET /v1/models 确认 q4_k_xl status=loaded 后开跑。目标=同书 30eeb376 ch7，body {"maxRounds":2}。采集脚本同 §6-§8（continuation-ab.mjs + 附加数值脚本）。

**run 计时**：run 5d8fc243 started→ended = **1239 s（20 min 39 s）**。vs B-关（ef1d2508）2313 s → −46%；vs A-开 1483 s → −16%；vs A-关 315 s → +293%。

**逐步吞吐**：

| run | step | dur_s | completionTokens | tok/s |
|---|---|---|---|---|
| 5d8fc243（B-开） | draft | 284 | 7742 | 27.3 |
| 5d8fc243 | qc R1 | 144 | — | — |
| 5d8fc243 | rewrite R2 | 204 | 7498 | 36.7 |
| 5d8fc243 | qc R2 | 129 | — | — |
| 5d8fc243 | rewrite R3 | 262 | 9290 | 35.5 |
| 5d8fc243 | qc R3 | 130 | — | — |
| 5d8fc243 | summarize | 86 | — | — |

**思考开签名核查（token 记账法）——判定为不可确证，端点级探针否决**：

| step | completionTokens | storedChars(去空白) | tok/char | finishReason | `<th*` 计数（本单全部版本） |
|---|---|---|---|---|---|
| draft | 7742 | 7570 | **1.02** | end_turn | 0 |
| rewrite R2 | 7498 | 4774 | **1.57** | end_turn | （合计 0） |
| rewrite R3 | 9290 | 7249 | **1.28** | end_turn | （合计 0） |

**端点级探针（同短 prompt，Anthropic Messages 形态，2026-12-02 实测）**：thinking enabled 两次 → blocks=thinking,text（out=1071/1068）；thinking **disabled** 两次 → **blocks 仍=thinking,text**（out=1519/675）。→ **qwen36-ud-q4_k_xl 端点忽略 thinking 参数、恒产出思考块**（与 iq3_s 行为不同：§8 A-关 disabled 后 tok/char 0.58–0.60 证明 iq3_s 尊重 disabled）。旁证：B-开 QC 步时长 144/129/130 s ≈ B-关 154/171/180 s（未坍缩，与 §8 A-关 11/7/18 s 形成对照）。

**异常记录（draft 逐字节一致）**：本单 draft 版本（029b6f92，7570 字）与 §7 B-关 draft 版本（80f32b33，7570 字）**sha256 前 12 位哈希完全一致（c96fed549a20）**，且 usage.completionTokens 同为 7742。温度 0.9 采样下独立生成不可能复现；端点请求级缓存/去重机制为最可疑成因（本单端点连续短探针 P1/P2 同请求两次输出不同 → 缓存行为非普适，成因待 Strata 侧定位，不在本卡授权内）。R2/R3 两版本哈希互异（3e351a96f1b4/c48413ce2d79 vs B-关 7da1e67dd4fb/e42cdf3d1380）。

**判定**：客户端注入路径生效面（config 两键+env 双保险+anthropic.ts 注入码位+Card-07 探针记录）齐备，但**端点对 q4_k_xl 忽略该参数 → "思考确实开"的签名确认不成立**；本臂实际读数 = B 档在"模型恒思考"行为下的复跑样本，与 B-关在模型行为上不可区分（四象限中 B 开/关两格在端点层面合并为同一行为）。

**QC 链**（L1 overall 阈值 9、分高者优；gate reasons 仅码值）：

| round | gate.action | L0 hardFail | softMajors | failed_checks | L1 overall | invalidQuotes |
|---|---|---|---|---|---|---|
| R1 | rewrite | true | 3 | intra_echo_20gram, word_density, style_drift | 5 | 0 |
| R2 | rewrite | true | 2 | length, cliche, word_density, style_drift | **6** | 2 |
| R3 | needs_human | true | 3 | intra_echo_20gram, style_drift | 4 | 1 |

链形 rewrite→rewrite→needs_human 与其余三臂同构；选优落库 = R2 版 b1926e8d（overall=6 最高，finalize 取大语义）；degraded={reason: gate_needs_human, roundsUsed: 2, overall: 4}，ch7 status done；model=qwen36-ud-q4_k_xl ✓；params_json 键集 degraded/finishReason/overall/provider/round/usage，无新增字段。

**五维对照（本臂列）**：

| 行 | 句长 均/中位/σ | ≤10字% | ≥50字% | 人称 我/千 · 他+她/千 | 对话占比%(段) | 对话占比%(字) | 均段长 | 场景线索/千 | 标点每百 。！？… |
|---|---|---|---|---|---|---|---|---|---|
| **B-开 ch7（本单 b1926e8d）** | **27.2/27.0/16.3** | **18** | **9** | **12.8 / 13.3** | **49** | **18** | **116** | **0.00** | **2.9/0.1/0.2/1.7** |

**门锚对照**（锚 median=26 / p90=72 / dialogueRatio=0.2229 / uniqueCharRatio=0.0455）：本单 median 27（**对锚带内**，vs 其余三臂全出带）、p90=47（出带↓）、对话字比 0.1833（带内↓微偏）、uniqueCharRatio=0.1982（对锚↑）。**median 首次落带**为四臂唯一。

**四象限总表（2×2：模型 × 思考注入）**：

| 臂 | 模型 | 思考注入 | 模型实际思考态 | run | 总耗时 | 生成步 tok/s 带 | QC 最优 overall | 门终局 | 最优轮贴基线度（五维偏离幅度） |
|---|---|---|---|---|---|---|---|---|---|
| A-开（§6） | iq3_s | 未注入 | 开（模型自发） | 4d40892f | 1483 s | 43–48 | 5 | needs_human→done | 大（句长 −17.6、对话段 +43pp） |
| A-关（§8） | iq3_s | off 显式 | 关（参数被尊重） | cee77794 | **315 s** | 46–51 | **8**（单轮历史最高） | needs_human→done | 反向大（句长 +27.3、长句 +30pp） |
| B-关（§7） | q4_k_xl | 未注入 | 开（模型恒思考） | ef1d2508 | 2313 s | 25–33 | 6 | needs_human→done | 小（8 维 6 收窄 2 反转） |
| B-开（§9 本单） | q4_k_xl | on 显式（budget 4096） | 开（端点忽略参数，与关不可区分） | 5d8fc243 | 1239 s | 27–37 | 6 | needs_human→done | **最小**（句长均 −4.3/中位 +1.3、对话字 +2pp、median 落带） |

**定档结论（三轴，仅读数供决策）**：
1. **QC 最优分**：A-关 8 > B(关/开) 6 > A-开 5；但 A-关的 8 伴随 cliche 轮轮触发与句长画像强反向偏移，B 档两臂分数稳定 6；
2. **五维贴基线度**：B-开/B-关最优；B-开本单 median 首次落入门锚带（27 vs 锚 26），偏离幅度四臂最小；A-开最差；A-关方向反转；
3. **单章成本**：A-关 315 s（约 5 min） << B-开 1239 s ≈ A-开 1483 s << B-关 2313 s（B-关含一次未复现的超长 R3 步 1085 s，成本带存抽样方差）。
4. **综合推荐读数**：B 档（q4_k_xl）为质量/风格贴基线最优档，且其"恒思考"行为使 Card-07 开关在 B 档无效——B 档不存在"关思考省时"选项；若追求成本且可接受风格强偏移，A-关最快但 QC 分与风格风险互斥；**推荐档位=B（q4_k_xl，参数缺省即可）**，思考开关治理应转向端点/模型侧（q4_k_xl 的 thinking 参数被忽略属 Strata 侧行为，挂账待 owner 定夺）。

**§9 自检**：本节全部为数字/码值/字段名/路径，无正文引用、无露骨原文；采集全程脚本化输出纯数字（哈希/计数/码值），工具回显无正文切片；主库只读（VACUUM INTO 源端 readOnly），隔离副本 %TEMP%\ab-b-on 全程独立；默认配置与源码零改动、未 commit；隔离实例已关停、端口 8794 已核实释放（Get-NetTCPConnection → PORT_FREE）；"思考确实开"验收项按探针证据如实判为不可确证（端点忽略参数），未以配置面证据代替行为面证据。
