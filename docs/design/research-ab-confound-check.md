# A/B 混淆变量排查 + 质量复核（敏感通道本地件）

状态：完成。全文仅技术标识符/路径/数字/字段名，无正文引用、无露骨原文；隔离库全程只读打开，主库未碰，源码零改动，未 commit。

## 0. 结论先行

1. **混淆成立（高置信）**：客户端对两臂均未显式设置思考开关（grep 全仓 0 命中），两臂差异来自服务端/模型侧默认行为——**A 臂（iq3_s）呈现系统性隐藏 token 开销签名（疑似思考开启），B 臂（q4_k_xl）基本无此签名（疑似默认关）**。方向与"大档更爱思考"的直觉相反：是 A 在思考、B 没怎么思考。§6/§7 的五维偏离差因此**不可单独归因于量化档**。
2. **质量复核抽验**：§6/§7 五维表全部数值经本地重算逐一复现 ✓（基线 ch1/ch3/ch6 两副本内容哈希一致）；门锚 median=26/p90=72/dialogueRatio=0.2229/uniqueCharRatio=0.0455 实测自库 ✓；阈值 app_meta=9 ✓。发现 **3 处标注级错误**（不改变数值本身，见 §3），其中 §7 的"最优轮"方向表述与代码语义相反。
3. **B 臂 R3「30439 字超长版被选优弃用」成因链已定位**（三环，全部有码位+算术钉死）：预算超配约 4× → 模型顶格跑满 30048 token；stitch 续写回路因 **finishReason 词表不匹配**（'length' vs Anthropic 'max_tokens'）永不触发 → 截断单发直接成为候选；finalize 选优按代码规则（overall 取大、平手取后入池）正确丢弃了它。详见 §4。

## 1. 任务一①：客户端思考参数显式控制 = 无

- `grep -riE "thinking|reasoning|chat_template_kwargs|enable_thinking"` 于 apps/ packages/ scripts/（*.ts/*.mjs/*.js，排除 node_modules）→ **0 命中**。
- 出站请求体字段集固定：`apps/server/src/llm/anthropic.ts:12-20` = model / max_tokens / system / messages / temperature / top_p / stream。两臂完全同构。
- usage 解析面只取 input_tokens/output_tokens（`anthropic.ts:67,74`；`types.ts:18`）——应用层拿不到 reasoning 分项，**直接字段证据不可能**，只能走 token 记账法（§2）。
- content 过滤只保留 text 块（`anthropic.ts:71`）：非文本块（思考类）不进正文但计入 output_tokens → 这正是可检测签名。流式路径同理只累计 text_delta（`anthropic.ts:116-119`），output_tokens 在 message_delta 取整次调用值（`:120-123`）。
- 两臂实例配置仅 STRATA_MODEL 一行（ab-a/ab-b config.json 实测）：iq3_s / qwen36-ud-q4_k_xl，无任何思考相关键。

## 2. 任务一②：usage/token 构成读数（只记布尔/计数）

**think 标记计数**（存储正文内 `<th*` 前缀开标签/闭合标签出现次数，逐版全 0）：A 臂三版 [0,0,0]、B 臂三版 [0,0,0] → **无字面 <think> 段痕迹**。

**token 记账矩阵**（completionTokens ÷ 存储正文非空白字数；纯文本步基准带 ≈1.0–1.25，两 tokenizer pack 不同路径但实测同带）：

| run | step | completionTokens | storedChars(去空白) | tok/char | finishReason |
|---|---|---|---|---|---|
| A 4d40892f (iq3_s) | draft | 16502 | 6788 | **2.43** | end_turn |
| A 4d40892f | rewrite R2 | 7616 | 3185 | **2.39** | end_turn |
| A 4d40892f | rewrite R3 | 19081 | 3211 | **5.94** | end_turn |
| B ef1d2508 (q4_k_xl) | draft | 7742 | 7570 | **1.02** | end_turn |
| B ef1d2508 | rewrite R2 | 10548 | 5779 | **1.83**(歧义) | end_turn |
| B ef1d2508 | rewrite R3 | 30048 | 30439 | **0.99** | max_tokens |
| ctrl 78813d52 (q4_k_xl) | draft | 7392 | 5999 | **1.23** | end_turn |
| ctrl 78813d52 | rewrite R2 | 8460 | 3719 | **2.27**(歧义) | end_turn |
| ctrl 78813d52 | rewrite R3 | 7734 | 6965 | **1.11** | end_turn |

读数判读：A 臂三步全部 ≥2.4（R3 ≈自身带 2.4×）＝稳定超额开销，与"思考块计入 usage、不计入正文"签名一致；B 臂 draft/R3 贴纯文本基准带 → 无隐藏开销；B/ctrl 各自的 R2 单步抬升为歧义点（同位置同步抬升，两 run 互证），不足以下结论。

**版本行 model/params 字段读数**：A 臂三版 model=iq3_s ✓；B 臂三版 model=qwen36-ud-q4_k_xl ✓；ctrl 78813d52 三版 **model=qwen36-ud-q4_k_xl**（见 §3-B 标注错误项）。params_json 键集两臂一致：usage/round/provider/finishReason[/overall/degraded]，无思考开关痕迹字段。

**服务端旁证**（.strata/data，只读）：job 时间线 = q4_k_xl 13:33/13:43（ctrl run 窗口）、iq3_s 14:22 装载 → 覆盖 A 臂 16:14–16:39、q4_k_xl 17:07 装载 → 覆盖 B 臂 17:10–17:48 ✓。实例设置文件：q4_k_xl 件 anthropic_thinking=absent；iq3_s 各件绝大多数 absent（一个 on_request，mtime 2026-11-25，装载不重写文件故无法钉死服务 A 臂的具体文件）→ **配置面不能独立定案**，结论主要靠 token 记账矩阵。

## 3. 任务二：五维+门锚抽验结果

重算口径 = scripts/eval/continuation-ab.mjs（句切分 /[。！？；\n]+/、引号段占比、内置固定表）与 apps/server/src/style/metrics.ts（metrics_json 四字段）逐字一致；基线三章内容哈希两副本一致 ✓。

**A. 数值抽验 ✓（全部复现）**：
- BASE ch1 = 31.9/25.0/27.8, 25, 22, 23.0/10.7, 34, 14, 50, 0.36, 1.0/1.4/0.2/4.2 ✓
- BASE ch3 = 34.1/26.0/28.8, 24, 25, 8.9/15.1, 38, 16, 67, 0.93, 1.2/1.3/0.1/2.0 ✓
- BASE ch6 = 28.5/26.0/20.6, 23, 14, 19.0/18.3, 47, 18, 51, 0.36, 1.7/0.7/0.4/4.2 ✓
- A ch7 = 13.9/13.0/12.3, 44, 0, 19.6/28.4, 83, 32, 49, 0.31, 3.9/0.3/1.0/2.3 ✓（word_count=3211 ✓ / finishReason=end_turn ✓ / stitch、expand 键缺失=未触发 ✓ / degraded={gate_needs_human, roundsUsed:2, overall:5} ✓）
- B ch7 = 20.4/19.0/15.5, 33, 4, 15.3/13.2, 32, 25, 64, 0.17, 3.3/0.1/0.3/3.0 ✓（word_count=5779 ✓）
- 门锚实测：median=26 / p90=72 / dialogueRatio=0.2229 / uniqueCharRatio=**0.0455**；A 四字段重算 = 13/32/0.317/0.177 ✓、B = 19/41/0.247/0.176 ✓、基线均值 uniqueCharRatio=0.156 ✓ → "四项全部出带 / B 收窄但仍出带"与 style_drift 触发记录一致 ✓。
- QC 链：A 三行（rewrite/rewrite/needs_human，hardFail true×3，softMajors 4/5/4，failed_checks 名单、overall 5/4/5、iq 0）逐格对库复现 ✓；B 三行（softMajors 3/2/4，R2 cliche+invalidQuotes=1，overall 5/6/4）✓；ctrl 行（5/5/5, sm 2/3/4, iq 0/3/0）✓。阈值 app_meta=9 ✓。

**B. 标注级错误 ✗（数值对、标签/方向错）**：
1. §7 line-121 "(5779 字，overall=4 最优)"——入库行 params_json 实记 **overall=6**；4 是 R3 轮分。落库版自身分数与 degraded 标记内 overall(4)（=needs_human 轮分）被混写。
2. §7 line-131 "B 最优轮 overall=4 < A=5…阈值 9 语义下数值越低越好"——代码语义相反：**finalize 取 overall 最大**（chapter.ts:485），阈值 9=达标线、分高者优。按正确语义：B 最优轮=6 > A 最优轮=5，"升档改善方向"结论不变，符号与措辞需改。
3. §6 line-58/71/97 称 ctrl 78813d52 为"同档"对照——其版本行 model=q4_k_xl（B 档模型），非 iq3_s；§6 用它做 A 臂 gate 链形对照实为跨模型对照。
4. （微瑕）§6 line-95 uniqueCharRatio 写 0.05，实测 0.0455（§7 写对）。

## 4. B 臂 R3 超长弃用异常——成因链定位

1. **预算超配 → 顶格**：rewrite max_tokens = estimateOutputBudget(target=7000, promptEstimate=ΣBUDGETS_REWRITE=17100, window=524288) = min(ceil(7000×4)+2048, 503092) = **30048**（budget.ts:5 TOKENS_PER_CHAR=4.0 + :6 MARGIN=2048）——实测该步 usage.completionTokens **恰为 30048**，算术钉死：模型跑满全部预算才停。实际 tok/char≈1.0 → 系数 4.0 超配约 4×（注释"约 4 token/字"方向存疑），给了失控生成跑到 ~30k 字的空间；intra_echo_20gram 三轮全挂与复读型退化一致。
2. **stitch 未触发链路 = finishReason 词表不匹配**：续写回路条件 `finishReason==='length'`（chapter.ts:91，OpenAI 词汇），而本管线唯一传输层是 Anthropic Messages，客户端原样透传 stop_reason='max_tokens'（anthropic.ts:75）→ **该回路在此传输下永不进入**；全仓所有 run（含 ctrl、A/B 全部步骤）stitchSegments 记录为 0 ✓ 与代码行为一致。截断单发直接成为候选，无续写拼接。
3. **选优弃用 = 代码正确行为**：finalize 偏向池=带内(±20%，l0.ts:191-193；7000±1400)且无硬挂轮次——B 三轮 hardFail 全 true → 池空回退全体取 overall 最大（chapter.ts:483-485，平手取追加序后者）。候选分 {draft=5, R2→41f3a54c=6, R3→4107c423(超长)=4} → **6 胜出落库**；超长版分最低被丢，且其长度本就出带。A 臂同规则自洽：候选 {5,4,5} 平手取后入池 → 84d9cf7a ✓。
4. 代价链：R3 步 1085 s + qc R3 180 s ≈ 1265 s，占 B 臂 +830 s 时长增量的主体来源之一（其余为全线 tok/s 下降）。

## 5. 建议（不决策）

- 定案实验：同一 ch7 prompt 在两模型上各跑 draft 单步、显式强制思考 off/on 各一次，比对 tok/char 带——便宜、决定性；当前混淆判读为高置信方向性结论。
- §6/§7 若继续引用：修正 §3-B 四项标注（尤其"越低越好"方向句与 ctrl run 的档位标签）；五维数值本身可放心沿用。

## 6. 自检

- [x] 隔离库 ab-a / ab-b 全程 readonly 打开（better-sqlite3 mode=ro），未写入、未 checkpoint。
- [x] 主库 data/inkforge.db 与主仓源码零改动；仅新增本报告文件；未 commit。
- [x] 全文无正文引用、无露骨原文；引文位点一律 path:line；think 痕迹只记计数。
- [x] 数值抽验：五维三基线+A+B 全列复现 ✓；门锚/阈值/字数/finishReason/degraded 对库 ✓；标注错误 3+1 项已列。
- [x] 异常成因三环各附码位与算术证据（30048=ceil(7000×4)+2048 精确命中）。
