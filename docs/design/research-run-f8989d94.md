# 取证报告：run f8989d94（阿美 ch7→7，2026-12-01）

取证副本：`C:\Users\57850\AppData\Local\Temp\inkforge-forensics-f8989d94\`（db+wal+shm 三件套复制后 node:sqlite 只读打开；脚本 analyze*.cjs 同目录）。
敏感内容纪律：本报告不引用任何原文句子/长段摘录，只给数字、长度、偏移与 n-gram 统计。所有偏移基于去空白文本（与 countChars 口径一致，packages/shared/src/text.ts:2）。

## 1. 运行环境判定 —— dev(8787)，置信度 ~95%；三张防重复卡当时在跑的代码里（~90%）

**结论：f8989d94 跑在 dev(8787) 实例上。** 证据链：
- run 行落在 `apps/server/data/inkforge.db`（dev 数据目录；根 `.env` 与 `apps/server/.env` 均 INKFORGE_PORT=8787、DATA_DIR=data，pnpm --filter 以 apps/server 为 cwd）。
- 装机版数据根 `%APPDATA%\dev.inkforge.app\data\inkforge.db`：runs=0、books=0，目录最后活动 Nov 23（pid/lock 文件时间），release 端口固定 8788（apps/desktop/src-tauri/src/main.rs:14）；当前 8788 无监听。
- 模型指纹：三个版本行 model=iq3_s = `~\.inkforge\config.json` 的 STRATA_MODEL（mtime Nov 26）。dev 走 homedir 兜底路径读该文件并覆盖 .env 值（src/config.ts:159 merged={...env,...readSettingsFile()}，settings.ts configFilePath）；装机版则被桌面壳注入 INKFORGE_CONFIG_FILE=自带根（当前无此文件→落 mock 占位）。.env 的 iq3_xxs ≠ run 读数，恰证明跑的是读 homedir 兜底的 dev。
- run 启动瞬间的服务端行为：`data/backups/30eeb376…/30eeb376…-1796093868086-0001.db`（epoch=2026-12-01T02:57:48.086Z，即 run 开始前 <1s）——「run 前 VACUUM INTO 快照」由持有 dev 库的服务进程写出。
- gen_gate_json updatedAt=02:57 前 7 分钟（02:50:36.185Z）：UI→dev API 活动；run created→started 间隔 0.3s，worker 秒接单。

**三卡是否在跑的代码里：在（置信度 ~90%）。** c853f04/542d8b6/bbe677d/b6f1ec3 均改动 apps/server/src；dev 会话以 `pnpm dev`=node --watch 运行（package.json scripts.dev），DEC-2026-1129-01 明文「对照 run 期间 node --watch 文件改动会重启服务」证明该时段 watch 会话活着——src 每次落盘改动都会让子进程载入新码；即便会话是 Nov30 晚间之后新起，启动即读当前盘=含全部提交。唯一反例场景（非 watch 的 pnpm start 且早于 18:17 起跑）无证据支持。注意：三卡只作用于蓝图扩展/planner/前端路径，**不参与 generate 管线本体**——在不在跑对本 run 的生成都没有因果影响。今日 12:14 整套栈（watch 父进程+service+worker+vite+desktop debug）由 start-gui.bat 新起，与 run 时刻实例无关。

## 2. 字数对账 —— 三者对不上的位置：模型输出从未达标，入库版是三轮中分数最高的第1轮草稿(4104)

| 读数 | 值 | 来源 |
|---|---|---|
| 蓝图设计读数 | goal+**4 beats**（mustHaveBeats=[]、bannedTopics=[]），无字数/节拍字数字段；beat_coverage=全覆盖通过 | chapters.blueprint_json（303B） |
| target_chars | **7000 = 用户设定**（UI 默认档 3000：BookDetailPage.tsx:361、NewBookIdeaPage.tsx:123；原文各章仍=3000） | chapters.target_chars |
| QC 通过带 | ±1400（target 的 ±20% → [5600, 8400]） | qc output details |
| 入库正文实际字数 | **4104**（=第1轮 draft 版 0b7cb106，chapters.current_version_id 指向它） | chapter_versions.word_count |

qc 三轮记录（steps 表 + versions.params_json，阈值 app_meta.quality_score_threshold=9）：
- r1 draft（02:57:48→03:06:45）：4104，length FAIL；style_drift softMajor×2（对话比 cur=0.09/base=0.22、去重字符比 cur=0.13/base=0.05）；L1 overall=7（重复度 major×1+minor×4）；gate→rewrite。
- r2 rewrite round1（03:09:08→03:18:29）：5909，**length PASS（唯一一次）**；echo_20gram FAIL（硬，hits=2，首命中当前文 offset≈635 即 10.7% 处）+style_drift softMajor×1 → hardFail；L1 overall=4、invalidQuotes=6；gate→rewrite。
- r3 rewrite round2（03:21:14→03:30:13）：3604，length FAIL；style_drift softMajor×2；L1 overall=5（重复度 major「同一身体反应句式反复出现」+设定一致 major×2 等 7 findings）；gate→**needs_human**。
- finalize（03:35:09.204）：按「overall 最大取 best」规则选中 r1 draft(7>5>4) 落指针 → **入库=第1轮草稿**。唯一字数合规的 r2 因 echo 硬挂+L1 低分被弃。max_rounds=2 = 至多两次 rewrite（draft+rw×2=3 代 3 检，与步链一致）。
- 对账结论：设计侧 4 beats×~1750字/拍；模型三轮产出 4104/5909/3604，入库版距 target -41.4%、距带下限 -26.3%。字数不符的直接机制=best-by-score 选择了最短的 r1。

## 3. 重复实据（≥12字连续 shingle，去空白坐标）—— 逐拍照抄发生在 r2（对原文第六章），入库版内无 ≥12 字重合

| 对照 | FINAL(4104) shared-12 | LCS max | Round2 | Round3 |
|---|---|---|---|---|
| 原文 ch1–ch6 | **0 / 全部** | ≤7（vs ch6：queryOff=38/srcOff=4790） | vs ch6：**uniq=21**，连续串 q206↔s5012、q604↔s5423，LCS=21 @q635/s5452 | 0 |
| 样本池 s6/s7/s8（few-shot 三段） | **0** | ≤4 | 0 | 0 |
| 蓝图拍行（goal+4 beats） | 0 | ≤8（<12，最长在 beat4：LCS=8@3715/45） | — | — |

分层判定：
- **正文照抄样本池**：无（三轮对 s6/s7/s8 全部 0 shared-12；plagiarism_ngram≥15 全绿）。
- **逐拍复述前文（照抄原文章）**：**坐实在 Round2**——对原文第六章 21 个共享 12-gram、最长连续串 21 字，与 QC echo_20gram「hits=2、首命中 offset=635」完全互证（该检查=当前版 vs 前文最近三章 n=20 交集硬门，l0.ts:193）。Round2 未入库。
- **章内自重复**：FINAL 弱（n=12 重复簇 14 个/31 次出现，多落在 offset 2408–2700 与结尾 3579–4100）；Round2 爆发（n=12 簇 **723**，含 ~40+字整段回环 [1558↔3675]、[2071↔2295]）；Round3 高（簇 60）。QC replay_ngram(n=8)=当前版 vs 前文比率：r1 0.000 / r2 0.0089（≈52 个 8-gram 命中 ch4–6，与我方统计吻合）/ r3 ~0。
- **剧情级（语义）复述**：字符串统计不可判；旁证=入库版摘要含蓝图没有的场景（路上电话段），且 L1 在 r1/r3 均给重复度 major/minor「同一身体标记高频复现、同类小动作反复」——句式模板化堆砌是数据面可见的重复形态，但属句法层非 ≥12 字照抄。

## 4. 文风断裂剖面 —— 入库版内不存在「前半像原文后半像公文」的位置性断裂带；偏差是全章一致的、方向与直觉相反

目标词表命中（每段计数；FINAL 36 段，按 9 段窗口）：
- FINAL：hits=1/6/6/6（窗口0-8/9-17/18-26/27-35），总计 鸡巴8+精液2+阴部9+屁眼0+爽0+幹0；密度 4.6/k字。
- CH1 对照：hits=1/5/22/3（14段窗）总 31，密度 10.3/k字；CH6：4/4/15/15（27段窗）总 38，密度 6.4/k字。
- 样本池 s6/s7/s8 合计命中 0+1+7——few-shot 源本身该词表极稀（来自蒸馏画像的 400字窗口）。

同口径结构指标（按 code computeStyleMetrics 公式复算，全章值与 QC 输出逐位吻合：dlg 0.089≈0.09、uniq 0.131≈0.13）：
| 窗口 | FINAL median/p90/dlg | CH1 | CH6 |
|---|---|---|---|
| w1 | 21/31/0.111 | 38/94/0.069 | 24/62/0.218 |
| w2 | 21/28/0.067 | 25/78/0.262 | 23/49/0.123 |
| w3 | 18/28/0.100 | 36/88/0.076 | 31/54/0.149 |
| w4 | 19/28/0.072 | 9/47/0.250 | 34/68/0.214 |

- 四项指标在 FINAL 前后半全部平坦（median 18–21、p90 28–31、dlg 波动无单调趋势）→ **段落级及以上粒度看不到断裂带**。
- 真实画风断裂是**全章性系统偏移**：对话比 0.089 vs base 0.223（-60%，出带）；去重字符比 0.131 vs base 0.045——**方向相反**（生成文本字种多样性远高于样本池基线，不像「公文」的重复堆叠）；句长 p90 28 vs base 72（-61%，但 l0 style_drift 不检 p90=盲区）；目标词表密度仅为原文 ch1/ch6 的 45–72%。
- **拼接回路边界**：partial_outputs 表本 run 零行、每个生成步仅一条 usage → draft/rewrite 均为单次调用，无分段拼接，断裂点不可能落在拼接回路边界。「前半像原文后半像公文」若确为主观实感，其载体更可能是上表的全球偏移+句法模板化（L1 major），而非位置性断裂。

## 5. 模型与执行读数 —— iq3_s；每步单次调用；37分21秒=生成 73% + QC 22% + 摘要 4.7%

- 实际执行模型 id：**iq3_s**（三个版本行 model 字段一致），来源=config.providers.local.model ← `~\.inkforge\config.json`（覆盖 .env iq3_xxs）。角色路由全 local（planner/drafter/qc/rewriter/summarizer，.env）。
- usage 逐 step（DB 持久化仅生成步）：draft p3982/c25612→4104字；rw-r1 p4050/c27356→5909字；rw-r2 p3850/c22409→3604字。completionTokens≈输出字的 5–6.6 倍 → 大头是思考/reasoning token（finishReason 全 end_turn）。吞吐 draft 47.7、rw1 48.7、rw2 41.6 tok/s——三者一致，支持**每步单次调用**；无多段拼接记录。
- 耗时构成（started→ended）：draft 537s | qc1 142s | rw-r1 562s | qc2 165s | rw-r2 539s | qc3 191s | summarize 105s | finalize ~0s；总计 2241s=37min21s（run 行 02:57:48.287→03:35:09.228Z）。生成调用合计 1638s（73.1%）、QC-L1 调用 498s（22.2%）、摘要 105s。步间队列间隙≈0。**数据缺口**：L1-QC 与 summarize 的 prompt/completion tokens 未落库（qc output 只有 usageProvider 标签，summarize output_json=null），dev 无文件日志 → token 成本无法全量拆分。
- L1 overall 序列 7→4→5（阈值 9）：分数不升反降后 gate needs_human；invalidQuotes r2=6（引用校验失败最多的一轮恰是字数唯一达标轮）。

## 综合归因（数据面可坐实 vs 无法判定）

**字数不符**——可坐实：目标 7000 为用户设定（默认档 3000），带 [5600,8400]；三轮产出全部未达或仅一轮达标，入库版=第1轮草稿 4104（-41.4%）。机制链=①模型思考 token 占比 ~85%，单次调用产文稳定在 4–6k 字、贴不到 7000；②finalize「best-by-L1-score」规则选择了分数最高但字数不达标的 r1，唯一合规的 r2 被 echo 硬门+L1=4 淘汰。蓝图 4 beats 对 7000 字（≈1750/拍）的设计读数与模型产能不匹配是背景条件（拍数本身是用户/AI 混合产物，无法判定设计意图应给多少字）。

**剧情重复**——可坐实：字面级重合在入库版为零（对原文各章/样本池/蓝图拍行 ≥12 字全部无交集）；「照抄前文」实据在 Round2↔原文第六章（21×12-gram、最长 21 字串，与 QC echo_20gram 互证）；「章内自重复」强度 r1(14簇)≪r3(60)≪r2(723)，重写回路存在把前轮句段回炉+从前文搬句的退化倾向（L1 对 r1/r3 的重复度 major 与入库版尾部密集重复簇一致）。**无法判定**：剧情级（语义）与前六章的重复——字符串统计测不出来，需人工/语义模型比对。

**文风不一致**——可坐实：入库版内无位置性断裂带（四指标前后半平坦、无拼接边界可言——本来就无分段）；偏差是全章一致的三件套：对话比 -60% 出带、句长 p90 大幅低于基线（L0 盲区）、目标词表密度仅为原文的 45–72%，且生成全简体 vs 原文混有零星繁体残留（DEC-2026-1129-01 校准在案，generate 模式 script_consistency 不启用）。**无法判定**：「前半像原文后半像公文」的主观观感来源——数据面不支持断裂带假说；基线本身按蒸馏画像(400字样本窗)计，与整章统计天然失配（uniq 方向反号即为例证）。

## 附：可复现命令
- 副本只读查询：`cd C:\Users\57850\AppData\Local\Temp\inkforge-forensics-f8989d94 && node -e "...require('node:sqlite'); new DatabaseSync('./inkforge.db',{readOnly:true})..."`（三件套复制自 apps/server/data，12:43 完成）。
- shingle/剖面：同目录 `analyze.cjs`、`analyze2.cjs`、`analyze3.cjs`（输出 analyze2.out；口径=去空白 n≥12 滑窗 + computeStyleMetrics 原式复算）。
- 关键 DB 读数：runs/run_steps/chapter_versions/chapters(blueprint_json)/style_profiles(samples_json)/app_meta/chapter_summaries/partial_outputs/backups。
