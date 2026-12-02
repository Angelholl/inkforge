# 调研报告：毛颖插件 vs 墨炉——注入面与 QC 链对拍

（2026-12-02；调研卡与本报告同文件；Q1/Q2 证据出自 code-reader 调研，Q3 由主审克隆仓库直读补证，Q4 综合两方）

## 结论（先行）

差距根源坐实为「喂什么」而非「用什么模型」：

1. **注入配比倒挂**：墨炉一次 draft 注入 worldview 20000 + characters 8000（共 28000 字符设定/连续性），而「怎么写」的指令槽 task 仅 1200、blueprint 仅 1000——毛颖反过来：设定按需自取（agent 自己 read，非预注入），创作纪律（方法论技能 ~29KB 全文按场景加载）与五维章纲才是常驻重点。
2. **指令性质不同**：墨炉 renderDraft/renderRewrite 以硬规则+禁令为主（防写错）；毛颖写手拿的是正向方法论——目标→行动→收获环、1:2:1:1 打脸节拍、压抑≤60%、每章必有小爽点、章尾钩子四型（教怎么写好）。
3. **审校是正向核对表**：毛颖七层清单（语言/节奏/人设/逻辑/伏笔/剧透/风格）每层带「该有什么」的判据与 P0/P1/P2 分档、连「本维无问题」都要明说；墨炉 L1 是七维负向找茬 + 机器门缺陷清单。
4. **闭环粒度**：毛颖每章必走 写→审→修→定稿维护（台账回填）六步，审校报告 ≤400 字、问题位置精确可跳转；墨炉 maxRounds=2 且仅门触发时才 rewrite，polish 三 pass 是手动链路不在自动闭环内。

## Q1 墨炉注入面盘点

一次 draft 注入（`apps/server/src/config.ts:109-122` BUDGETS_DRAFT，槽序 `apps/server/src/context/assembler.ts:64-110`）：

- stable/system：hardRules 500 / worldview(=book.description) 20000 / characters 8000（roster 出场过滤后，`apps/server/src/pipeline/roster.ts`，调用点 `apps/server/src/pipeline/chapter.ts:264-268`）/ styleDims 1600 / styleRules 1000 / freqTerms 600。
- volatile/user：blueprint（JSON 全文）1000 / continuity 2500 / prevTail（前 1 章尾）4000 / fewShot（6×800，默认关）5000 / task 1200。

要点：`prevTexts` 取前 3 章但 prevTail 槽只放 `prevTexts[0]` 截尾（`chapter.ts:130-136, 281`）；task=renderDraft+腔调句+防抄护栏+摘要块（`chapter.ts:283`）；超总预算按最大 volatile 槽迭代收缩 10%（`assembler.ts:35-43`）；输出预算 `targetChars*4+2048` 夹逼 [1024,512000]（`apps/server/src/pipeline/budget.ts:19-32`）。

## Q2 墨炉 QC/审校链盘点

- L0 机器门 13 项（length/cliche/replay/plagiarism/beat_coverage/continuity_facts/style_drift/tail_replay/echo/script_consistency/shrink_guard/word_density/intra_echo，`apps/server/src/quality/l0.ts:8-29`）。
- L1 模型审：整章送 qc 角色 temp 0.2，七维 + OVERALL 锚点 + QUOTE/COMMENT 协议（`apps/server/src/prompts/render.ts:88-108`），finding 过 verifyQuote 幻觉引文丢弃（`apps/server/src/quality/l1.ts:64-82`）。
- 门控 `decideGate`（`apps/server/src/quality/gate.ts:32-81`）：硬挂/softMajor+major≥2/overall<8.0 → rewrite，maxRounds=2（`config.ts:210`），增益<5% 停。rewrite 指令=逐条 findings + 禁令句（`render.ts:110-120`、`chapter.ts:394-404`），缩水门 60%。
- polish 三 pass（结构/风格/去 AI 化，`apps/server/src/pipeline/polish.ts:19-23`）为手动独立链路；stitch 顶格续写最多 3 段（`chapter.ts:82-97`）。

## Q3 毛颖做法提炼（克隆仓库直读：presets/maoying/agent.cordis.yml + skills/ 六技能）

**六个方法论技能**（README 写四个，实际 skills/ 有六个：golden-opening 6.4KB / beat-pacing 5.1KB / review-checklist 5.3KB / foreshadow-discipline 4.2KB / suspense-craft 4.1KB / volume-craft 3.8KB）。要点摘录：

- golden-opening：前三章职能分工（世界钩子→动机确立→冲突引爆）、开篇四型选型、**前 300 字出事原则**（禁天气/设定倾销/起床流水账）、世界观每章释放 ≤150 字挂冲突上、主角三要素（想要/阻碍/筹码）、章尾钩子自检清单。
- beat-pacing：**目标→行动→收获**即时正反馈环每章闭合一次；打脸四拍 **1:2:1:1**（铺垫/压制/升级/爽感）；压抑 ≤ 本章 60%、压抑 2 章的爽点兑付 ≥ 半章；单章小爽点/3-5 章中爽点/卷末大爽点三级曲线；同型爽点连用 ≤3 次；章尾钩子四型（危机逼近/悬念抛出/反转揭示/强期待）连用两章同型须换；灌水警报（无信息量变化章砍或并、对话 >30 行无冲突压成 10 行）。
- review-checklist：七层逐项，每层是**正向核对表**（「开头 300 字入戏了吗」「章内至少一次起伏」「钩子改变下一章前提了吗」）+ 红线量化（never_do 越线 P0、回忆倒叙 >300 字 P1、阵营纪律/信息知情权 P0），输出固定格式：七层勾选行 + P0/P1/P2 + 位置精确到引用。
- foreshadow-discipline：**无预期回收章的伏笔不许埋**；推进间隔 high≤10/normal≤15/low≤30 章到限必须轻提醒；活跃 >15 条报警；「好回收=意外+合理」回收前重读全部相关埋设。

**写手 persona**（agent.cordis.yml delegation-draft）：自取上下文清单=本章 frontmatter（大纲+五维字段：认知框架/情感锚点/世界质感/具体悬念/人际张力）+ 前章结尾 ~1500 字 + 出场角色卡 + 活跃伏笔 + style.md；**写法纪律全是正向句**（叙事覆盖五维层次、章尾留钩子、快节奏强反馈、对话推动剧情少长独白、拿不准宁可保守）；完成后回报字数+五维覆盖+伏笔异动清单+设定变更需求。

**主编上下文纪律**：「委派给指针不给转述——你的转述只是路标不是事实源」「长条目 >100 行只读锚点段」——设定永不整本预注入，谁用谁读原文。

**审校 persona**：只读不改，先加载 review-checklist 技能再通读，六维扫描「该维无问题也要明说」，报告 ≤400 字，建议给主编转写手。

## Q4 差距归因与改法候选（更新版）

| # | 候选 | 对应毛颖做法 | 墨炉落点 | 量级 |
|---|------|------------|---------|------|
| 1 | 注入配比重排：worldview 20000→按需摘要（蓝图期已精炼过，draft 只给冲突/金手指相关段），省出的预算给 task/blueprint 指导槽扩到 3000+ | 设定自取不预注入 | config.ts:109-122 + assembler | 行级~卡级 |
| 2 | prevTail 改双锚精取：前章尾 ~1500 字 + 次前章尾 500 字（prevTexts 已在手，只改槽装配） | 前章结尾 1500 字口径 | chapter.ts:281 | 行级 |
| 3 | 新增方法论槽（methodSlot）：按章型注入 beat-pacing 要点（正反馈环/爽点配比/钩子四型/灌水警报），~800 字符入 stable 尾 | 六技能按场景加载 | assembler.ts + config.ts + render.ts | 批级 |
| 4 | renderQcTask 升级为正向核对表：保留七维找茬，增列「该有项」勾选（前 300 字出事/章内起伏/钩子改变前提/本章小爽点） | review-checklist 正向判据 | render.ts:88-108 | 行级~卡级 |
| 5 | 蓝图/章纲五维叙事字段（情感锚点/悬念/人际张力）——墨炉 blueprint beats 有落点无戏剧语义，可借五维做 beats 字段扩展 | 五维字段 | blueprint schema + planner | 卡级（依赖 #3 排期） |
| 6 | rewrite 指令给「改写方向」而非纯禁令：对 top major finding 附一句正向修法示例 | 建议写给写手非缺陷清单 | chapter.ts:394-404 / render.ts:110-120 | 行级 |
| 7 | 伏笔排期注入：活跃伏笔节选带 expected_resolve 与到限提醒（high>10 章未推进标红）进 continuity 槽 | foreshadow 推进纪律 | roster/continuity 渲染 | 卡级 |

优先序建议：#2+#6+#4（行级速赢，可并入续写质量批）→ #1+#3（配比+方法论，一批两卡）→ #5/#7 视实测效果。

## 未找到项与已试搜索词

- 墨炉 gen_gate 迁移 0015 存在但正文 QC 真值源为 quality/gate.ts（decideGate），未深挖 0015。
- 毛颖 suspense-craft / volume-craft 两技能未逐字读（与本卡四问非直接相关，已计字号）。
- code-reader 阶段：Glob 访问 %TEMP% 被权限拒、全仓 grep 超时改 docs 目录——由主审克隆补证解决。

## 验收命令留痕（主审亲跑，项目根）

- `ls docs/design/research-maoying-vs-inkforge.md` ✓（本文件）
- `grep -cE "(apps/server|...)[^ ]*\.ts:[0-9]" 本文件` = 11 ✓（证据以 `文件:行号` 形态计，卡面原拟 `path:` 字面串不匹配本报告格式）
- `git status --porcelain`：无调研卡外新增改动 ✓（报告即本文件）

---

## 设计附录：风格感知指导层 v2（2026-12-02 owner 评议收窄，P2/P3 卡面蓝本）

owner 对 Q4/双向收口分析的六点收紧，全部经代码库核实采纳（l0.ts 阈值硬编码实证、fusion/engine.ts 段号剥除实证）：

1. **负向门分两类**：机制稳定硬门（格式/字数硬边界/replay·echo 绝对红线/合规）保持风格无关；参数门（style_drift 阈值、cliche 敏感度、beat_coverage 目标、节奏密度带）必须从风格档案派生或分档配置——现状 l0.ts:231/235/302 硬编码 + l0.ts:324 voiceRefMetrics 已风格化，属隐性不一致，需显式化。
2. **三层形态取代「骨架×档案」乘法**：①风格契约层（dims/styleRules/词表/fewshot 编译成目标向量+冲突优先级）→ ②方法论算子库（毛颖技能拆为带适用条件/参数来源/门对应关系的可选拿子）→ ③指导编译器（按契约选算子子集、实例化参数、压缩成 volatile 指导槽、同步生成 QC 正向核对项）。算子未选中=显式缺席，不静默回退默认。
3. **门报警归因回写闭环**：报警项→映射契约维度→判「边界违规」或「风格目标冲突」→前者调门参数、后者回写算子选择/参数；报警样本+正向槽版本号留痕可追溯。
4. **标签化剥除取代段号剥除**：指令块打 source/lifecycle/reusable 标签（如 style_projection/draft/false），融合导出按标签剥；stable 前缀只放风格契约稳定摘要，任务级方法论套路必须 volatile。
5. **指令去重图谱+优先级预算**：风格契约>硬边界>正向算子>示例；正向槽压缩为可执行算子短句；消融三态（纯叠加/替换去重/top-k 算子）挂装配快照观测面。
6. **QC 分表**：正向核对表（路径是否服务风格目标，尽量映射机器特征）与负向七维表（是否越界）分开出，不并表。

对 P2/P3 拆卡的影响：原 #3「方法论槽卡」升格为「指导编译器卡」，验收增两项回归——文艺/慢热档不注入爽点配比算子、门报警归因输出格式落盘；快照观测卡兼载去重簇标注与消融。
