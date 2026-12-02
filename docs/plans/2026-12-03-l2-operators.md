# 实现计划：L2 指导层最小面——参数化算子库 + 指导编译器（三卡 L2-A / L2-B / L2-C）

**目标：** 落地重构蓝图 §②指导层最小面（refactor-blueprint-2026-12-02.md:57-58）：毛颖六技能蒸馏为参数化算子（`operator_lib` 表 + repo 种子文件），指导编译器按「风格契约条件 × 叙事位置」二维 join 选配实例化、压缩成 volatile 短句注入独立 `operator` 槽，同步生成 QC 正向项；稀疏时显式缺席 + 最小安全算子集 + 非阻塞拍板提示。flag `INKFORGE_REFACTOR_L2_OPERATOR`（主开关）与 `INKFORGE_REFACTOR_L2_OPERATOR_SHADOW`（影子）**缺省均 off=零行为变化**。运行时零新增 LLM 调用（压缩=纯模板插值；蒸馏=离线种子进 repo）。

**架构：** 三卡纵向切片。L2-A=存储与种子面（迁移 `0021_operator_lib.sql` + 种子 `src/guidance/seeds.ts` + 仓储 `src/guidance/library.ts` + 迁移钉值联动；迁移卡独占跑）。L2-B=编译器与装配面（纯函数 `src/guidance/compiler.ts` + config 双 flag/预算键 + assembler `operator` volatile 槽；chapter.ts 未接=纯旁路）。L2-C=管线接线与 QC 面（library.ts 追加管线取数入口 + chapter.ts draft 注入/methodSlot 收编/拍板提示 + shared `run.notice` 事件 + renderQcTask 可选派生项 + runL1Qc 透传 + 管线测试）。A→B→C 全串行（B 消费 A 表/仓储，C 消费 B 编译器）。

**规格（权威源）：**
- 蓝图 §②指导层全文 + 权威源边界 + 防线清单 + 量化三问：`docs/design/refactor-blueprint-2026-12-02.md:6-14`（三问）、`:52-58`（权威源边界+②层+稀疏兜底）、`:78-83`（防线与不做清单）；
- 毛颖调研 Q3 六技能清单 + 设计附录 v2：`docs/design/research-maoying-vs-inkforge.md:30-43`（六技能=蒸馏源）、`:73-85`（负向门两类/三层形态/标签化剥除/优先级预算/QC 分表）；
- L1 契约面：`apps/server/src/contract/compile.ts:89`（`operatorInput` 预留空槽）、`apps/server/src/contract/types.ts:64`、`apps/server/src/contract/defaults.ts:5-8`（独立红线 notation：④层禁消费 replayRatio/tailReplayRatio/plagiarismMinChars/echoNgramLen 四项）；
- 先例件：DG1 positiveChecklist（`apps/server/src/prompts/render.ts:88-114` + `test/prompts/contract.test.ts:411-426`；QC 正向核对表，门不消费只观测——parseFindings 不捕获 additive 行，`apps/server/src/llm/plainproto.ts:38-41`）/ DG2 methodSlot（`apps/server/src/pipeline/methodology.ts:3-9` + `apps/server/src/context/assembler.ts:100-103`，beat-pacing 要点常驻 draft stable 尾 800，已落 adc193d）；
- 章程：`docs/design/refactor-charter-layer0.md` §4:37（operator_lib 列为新表，迁移双写/对账/幂等）、§4:39（迁移号顺延，先例 0017）、§5:43-45（flag 命名/三位置/影子单独 flag/缺省 off）、§6:49（时间盒）、§7:9（G0 检查单）、§8（源级回落白名单——本批编译器消费已落库契约 body，非 L1 六源编译器，白名单不适用；取数语义显式钉死见 Task-C3）；
- 计划形态先例：`docs/plans/2026-12-03-l1-wdigest.md`（计划形态/观测口径写法/D6 顶层字段先例）。

## G0 检查单结论（章程 §7，主审留痕 2026-12-03）

- **质量问：** 指令预算可测——flag on 后 draft 指导供给从「methodSlot 800 常驻 stable（与风格无关）」变为「operator 槽 ≤400 volatile（契约×位置选配）」，slotReport 可读 `operator` 行 `usedChars`；QC 正向判据条数从静态 4 条变为 4+派生 N 条。止损线=灰度期盲评（G2 门独立采样）不降 + methodSlot 收编后 draft stable 前缀缩短不得劣化复文率（l0 echo 门读数对照）。
- **复杂度问：** 零新增用户旋钮（两 flag 为工程开关；算子库=repo 种子文件非用户配置面；无 GUI）。
- **目标问：** 正文天花板·风格一致性/节拍——正向指导从「全网文通用」变为「随风格契约分档」（附录 :84 回归项：文艺/慢热档不注入爽点配比算子，Task-B5 用例钉死）。
- **改动文件集+回滚点：** 见「排程与文件集互斥」矩阵；回滚点=每卡 revert 其 commit（0021 表保留无害：off 路径无消费方）+ 运行时回滚=flag 置 off（回滚演练第 1 项等价：off 路径与本批合入前逐字节同）。
- **时间盒：** L2-A 4h+1h（迁移卡）、L2-B 5h+1h、L2-C 6h+1h（管线面显式放长）。
- **feature flag 与影子落点：** `INKFORGE_REFACTOR_L2_OPERATOR`（主开关，缺省 off）+ `INKFORGE_REFACTOR_L2_OPERATOR_SHADOW`（影子：只计算选配+事件留痕，不注入不收编，缺省 off；章程 §5「影子模式单独 flag」）。影子读数落 run.notice 事件流；注入模式的持久读数走既有 `prompt_snapshots.slot_report_json`（L1_CONTRACT_SHADOW 面）。
- **不动资产声明：** 不改 run 语义/本地降级路径/既有表结构（仅新增 operator_lib 表）；不碰 ④层门判定与 defaults.ts 独立红线 notation；不碰 compile.ts 契约 body 形状（operatorInput 恒 {}，见排除项 1）；rewrite 装配路径（chapter.ts:450-490）零触碰。

## 设计决策钉值（七项，逐项钉死+论证）

### D-1 算子 schema（operator_lib 表，迁移号 0021）

列集钉死（全列清单与 SQL 全文见 Task-A1）：`id`（TEXT PK，恒定不可变——演进=新 id 新行，旧行 enabled=0，沿 style 档案「version+1 不可变、新蒸馏新 id」惯例，types.ts:30 注释同源）/ `name` / `category`（枚举 `'pacing'|'opening'|'hook'|'craft'`）/ `condition_json`（风格契约条件谓词，见 D-3）/ `positions_json`（叙事位置：`'draft'|'rewrite'` 数组，v1 种子恒 `['draft']`，`'rewrite'` 枚举值预留不实现）/ `phases_json`（章位：`'opening'|'body'`，opening=chapterNo≤3）/ `template`（实例化模板，`${param}` 占位）/ `params_json` / `qc_items_json`（`[{key,text}]`，key 恒 `op_` 前缀）/ 标签三列 `source`（`'maoying-distill'`）/ `lifecycle`（`'volatile'`——蓝图 :57「任务级方法论套路必须 volatile」钉死，本批观测层只留标签不消费）/ `reusable`（0|1）/ `minimal_safe`（0|1，最小安全集标记）/ `enabled` / `created_at`。

迁移号钉 0021（0018 契约表→0019 对账锚→0020 worldview_profiles【W-A 先行】→0021；发放时树值复核，若队首插入他迁移以主审卡面确认为准）。迁移幂等=CREATE TABLE IF NOT EXISTS；种子导入幂等=INSERT OR IGNORE（PK 锚，ensureContractVersion :6-14 同式）；对账口径=启动补种后 `SELECT COUNT(*)` 对比 `OPERATOR_SEEDS.length`（operator_lib 无 run 数据双写面，章程 §4 双写规则以「种子完整性计数对账」落地，理由：该表写点唯一=种子导入，无新旧路径双写语义）。

### D-2 算子内容生产管线=离线种子（决策钉死：非运行时端点）

蓝图 :57「人终审，LLM 打草稿」钉为：LLM 打草稿=主审离线完成（不入 repo、不留运行时调用），终审定稿内容=本计划 §种子钉值进 `apps/server/src/guidance/seeds.ts`（类型化常量，开发者侧文件）。启动后首次选配入口 `ensureOperatorSeeds(db)` 幂等补种（INSERT OR IGNORE 保旧行）；修订算子=改种子文件 + 新 id 新行（旧行须 SQL 手工 enabled=0 或后续管理面，本批不做 CRUD 端点）。**运行时零新增 LLM 调用=成本面归零**（对比否决的「运行时端点」方案：蒸馏端点会引入运行时 LLM 成本+输出不确定性，违背「编译器=纯函数」蓝图定位）。首版 4 正选算子 + 2 最小安全算子，全部蒸馏自毛颖六技能（映射见 Task-A3 表下注）。

### D-3 二维 join 语义（谓词键白名单钉死）

**风格契约条件谓词**（`OperatorCondition`，纯 JSON 声明式，编译器纯函数求值）只允许两个键族，直读**已落库契约 body**：

```ts
export interface OperatorCondition {
  axes?: Partial<Record<StyleAxis, [number, number]>>;   // 键=STYLE_AXES 六轴名（api.ts:432），值=闭区间 [min,max]（0-100）
  voice?: Partial<Record<'medianSentenceLen' | 'p90SentenceLen' | 'dialogueRatio' | 'uniqueCharRatio', [number, number]>>; // 契约 body.voice 四键闭区间
}
```

求值语义钉死：①所有在场子句 AND；②闭区间含端点；③**目标键 undefined → 该子句 false（收窄，不默认命中）**——axes 为 Partial 形态（merge 第 4 步 P 空不写入，chapter.ts:278-279 事实），缺键命中=把「未测轴」当「中位档」是放宽，禁；④空条件 `{}`=恒真（**仅允许 minimal_safe=1 行或 phases 不含 body 的行使用**——种子守卫保证正选全域恒真算子不存在，稀疏兜底路径恒可达，见 Task-A5 it1）。

**禁入谓词键（白名单外即违宪，code-review 检查项）**：`styleProfile.dims/rulesText`（自由文本非机器可判定）、`gateParams` 全部（门参数属④层绑定面；其中 replayRatio/tailReplayRatio/plagiarismMinChars/echoNgramLen 四项系独立红线镜像，defaults.ts:5-8 禁消费 notation **同款适用于②层**——共源失效原理同构）、`priority`（叙事性列表）、`operatorInput`（恒 {}，见排除项 1）。

**叙事位置枚举钉值**：位置维= `positions: 'draft' | 'rewrite'`（管线注入位；v1 注入仅 draft，'rewrite' 预留——rewrite 已有 DG1 正向修法句通道 render.ts:125-140，v2 视灰度读数再接）；章位维= `phases: 'opening' | 'body'`，派生纯函数 `chapterNo <= 3 ? 'opening' : 'body'`（常量 `OPENING_CHAPTER_LIMIT = 3`，源=毛颖 golden-opening 前三章职能分工，research :34）。runMode（generate/continue）**不作谓词维**（v1 不分模式——同章同契约同位置同算子=重放一致性前提；模式分化留给 v2）。

### D-4 编译器输出形态与装配落点（与 DG2 methodSlot 关系=收编）

- **编译器=纯函数**：`compileGuidance({ contractBody, chapterNo, step, rows, fallbackRows })` → 选配（enabled=1 且 minimal_safe=0 且 positions 含 step 且 phases 含章位且 condition 命中，按 id ASC 确定序）→ 逐算子模板插值（`${param}` ← params_json；**未知占位符 throw**，种子缺陷显式化禁兜底）→ 贪心拼块（按 id 序逐条追加 `- <短句>`，块含表头 ≤400 字符，至少收 1 条，render.ts:230-234 landing pool 贪心同式）。
- **装配落点=独立 volatile `operator` 槽**（否决「并入 task 槽」：task 槽 1200 已承载协议行+铁则+显性词+高频词四段，render.ts:204-251，并槽会挤压协议行触发截断乱序；独立槽读数可 diff）。槽位钉死：volatile 区 task 槽前一位（即 fewShot 之后），`stable: false, keep: 'head'`；预算钉值 **draft 档 400 / draft8k 档 0（不产槽）**；块形表头 `【写法要点·本章】`（刻意异于 METHOD_SLOT_TEXT 表头「【本章写法要点】」，防两 flag 断言子串互染）。
- **与 DG2 methodSlot 关系=收编（决策钉死）**：flag on 且注入将发生（选配成功且 draft 档）→ chapter.ts 调用侧以 `{ ...config.budgets.draft, methodSlot: 0, operator: 400 }` 抑制常驻槽——复用 assembler 既有「预算 0=不产槽」守卫（assembler.ts:101，assembler.test.ts:166 先例），**assembler 零逻辑变更**；flag off → methodSlot 照旧。论证：METHOD_SLOT_TEXT 内容=beat-pacing 要点=算子库首批种子的无档位前身，双注入=同要点重复占双预算；蓝图 :57「stable 前缀只放契约稳定摘要」定则方法论套路必须 volatile，收编即向终态收敛。影子模式**不收编**（methodSlot 照旧，影子≠切流）。
- **契约取数**：编译器消费 `runs.contract_hash` → `getContractVersionByHash`（contracts.ts:47-53）→ `JSON.parse(bodyJson)` 形状守卫。**依赖序 ①→② 钉死**：flag on 但 `run.contract_hash` 为 NULL（L1 off/编译失败）→ 显式 skip（非兜底非静默，emit run.notice，见 D-6）。

### D-5 QC 正向项同步生成（与 DG1 关系=共存，静态四判据保留）

- 算子 `qc_items_json` 随选配结果同步出件：`compileGuidance` 返回 `qcItems: Array<{key,text}>`；qc 步（chapter.ts:406 `runL1Qc`）传入 `positiveItems` 透传至 `renderQcTask(derived?)`（l1.ts:53 调用点）。
- **renderQcTask 增可选参**：`renderQcTask(derived?: Array<{ key: string; text: string }>)`——无参/空数组 → 输出**逐字节不变**（DG1 既有两用例 contract.test.ts:412-425 零改动，无例外）；有派生项 → 静态四判据行（render.ts:93-96）之后追加 `- ${key}：${text}` 行，additive 输出行（render.ts:103）键集扩为 `{ openingHook|midTurn|endCliffhanger|payoff|<op_key>...: {pass, evidence} }（N 键齐备…）`。
- 派生键钉死规则：恒 `op_` 前缀（种子完整性测试断言），语义避让静态四键（判据不与 openingHook/midTurn/endCliffhanger/payoff 重叠——蒸馏时人终审把关，种子测试含防撞断言）。
- **门不消费**：parseFindings 不解析 additive 行（plainproto.ts:38-41 事实），派生项与静态四判据同为观测层；**共源风险登记不缓解**（蓝图 :55 缓解=人工盲评/外部量规独立采样，归 G2 门准入；本批观测层只留 `source/lifecycle/reusable` 标签列）。
- 传递条件钉死：仅「选配成功且注入生效（draft 档）」时传 `positiveItems`（8k 机无注入→不传——派生判据对应写手实际收到的要点，写手没收到的不判）。

### D-6 稀疏兜底（显式缺席≠没有指导）

- 选配空集（无正选算子命中）→ **最小安全集**= `minimal_safe=1` 且 enabled 的算子（钉值 2 条通用算子：`op-generic-loop` 节拍环句 / `op-generic-hook` 章尾钩子句，种子全文见 Task-A3；不参与常规选配——minimal_safe=1 被常规选配查询排除，仅兜底路径进入；块内顺序随 id ASC=`[op-generic-hook, op-generic-loop]`）。兜底可达性由种子条件保证（D-3 ④守卫：正选算子无一「空条件×全 phases」）。
- 拍板提示落点=**新 RunEvent 变体**（非阻塞）：`{ type: 'run.notice'; runId; code; message; ts }`，code 枚举钉 `'guidance_minimal_safe' | 'guidance_skipped' | 'guidance_shadow'`。共享联合类型附加变体（packages/shared/src/domain.ts:46-58）——web 侧 `if (ev.type === …)` 非穷举消费（apps/web/src/hooks/useRunEvents.ts:33-36 事实），SSE 透传，flag off 零事件=既有用例零改动。minimal_safe 文案钉：`本档未命中风格算子，已回退通用最小安全集——是否补充风格档案后重编译契约？`（蓝图 :58 拍板提示句同构；回退动作记录=⑥层拍板 UI，本批不做）。
- 契约缺席三态（flag on 时）：`no_contract_hash` / `contract_row_missing` / `contract_body_corrupt` → 显式 skip + run.notice(`guidance_skipped`)，不注入、不静默默认集、不 throw 中断 run（指导供给缺失≠管线失败，观测显式化即蓝图「显式缺席」语义）。

### D-7 独立红线与共源缓解登记

④层禁消费四项照旧（defaults.ts:5-8 notation 零触碰）；②层算子谓词同禁（D-3 白名单杜绝对称落地）；正向槽（operator 块）与 QC 正向项同源自契约的共源风险按蓝图 :55 **登记不缓解**——缓解=独立采样盲评（G2 门准入③），本批观测层留标签三列供后续归因面消费。

## 全局约束

- **行为零变更宪法：** 两 flag 缺省 off 时全部既有用例逐字节不变、零改动零删除（机械证明：`git diff` 既有测试文件仅 migrate.test.ts / open.test.ts 两文件钉值联动）；测试基线只增不减，B0=898（W1 计划口径 2026-12-03；执行者开工前 `pnpm -C apps/server exec vitest run` 复核记录实际值，不符停报）。既有断言改动仅限钉值联动两文件，除此之外禁触任何既有断言。
- **迁移规则（章程 §4）：** 迁移号钉 0021（前序 0019 reconcile / 0020 worldview_profiles 已排定；发放时树 grep 复核，异常停报主审）；迁移卡禁并行（全局硬红线）——L2-A 独占跑；迁移测试钉值随迁：migrate.test.ts `toBe(<起点>)` 快照 10 处（:34/:93/:105/:144/:171/:213/:232/:263/:280/:339，2026-12-03 基线值 19）+ open.test.ts 3 处（:41/:74/:81）→ `toBe(21)`；起点以发放时树 grep 实值为准（预期 20，W-A 先行后 migrate.test 为 `toBe(20)` 12 处=10+其新增用例 2），除 `toBe` 外 open.test.ts:38 标题与 :51-72 表清单系 `toContain` 非计数断言不改。
- **flag 三位置留痕（章程 §5）：** ①定义=config.ts envSchema（Task-B1）；②读取=chapter.ts 指导编译入口（Task-C3）；③文档=本节登记：`INKFORGE_REFACTOR_L2_OPERATOR`=on 且 run 契约钉版在场时 draft 装配注入 operator volatile 槽并收编 methodSlot（选配空集回退最小安全集）；`INKFORGE_REFACTOR_L2_OPERATOR_SHADOW`=on 时只计算选配+事件留痕，不注入不收编（主开关联动优先：两 flag 同开=注入模式）。缺一即 code-review 打回。
- **config 落点=顶层字段（W1 D6 先例）：** `AppConfig` 加顶层 `l2Operator: boolean; l2OperatorShadow: boolean;`——refactor 组加键必破 config.test.ts:154/:160 `toEqual` 全字面断言，顶层字段保既有断言零改动。
- **验证链硬序（每卡）：** `pnpm lint` → 定向 vitest → `pnpm -C apps/server exec vitest run` 全量 → `pnpm typecheck` → 冒烟。任一环失败即停。
- **提交：** Conventional 前缀 + 中文描述；执行者只 commit 不 push（全局红线）；永不 `git add -A` / `--no-verify`。
- **测试命令统一：** `pnpm -C apps/server exec vitest run <相对 apps/server 的 test 路径>`。
- **观测口径（灰度对照读数，钉实现点）：** ①注入读数=`slotReport` 行 `name==='operator'` 的 `requestedChars/usedChars/truncated` → `prompt_snapshots.slot_report_json` 持久化（灰度 run 需 `INKFORGE_REFACTOR_L1_CONTRACT_SHADOW=on`，与 L2 独立）；②methodSlot 收编对照=同 run slotReport 无 `methodSlot` 行；③事件读数=run.notice 三 code（SSE/worker 日志）；④QC 正向判据扩容=prompt 快照 user 文本含 `- op_` 行数。
- **行号口径：** 全文 `文件:行号` 为 2026-12-03 快照（HEAD 未含本批与队列前序卡改动）；执行时以符号锚点（函数名/常量名/断言文本）定位为准，行号漂移 ≠ 偏离。

## 排程与文件集互斥

```
G1-A → G1-B → W-A → W-B → T3 → RU → HY-WEB → HY-SRV → 【L2-A → L2-B → L2-C】全串行（队尾衔接）
```

- **衔接位置=现行串行队列队尾**（HY-SRV 之后）。L2-A 为迁移卡，独占跑（迁移卡禁并行全局红线）；L2-B 串行依赖 L2-A（消费 operator_lib 表/仓储/种子）；L2-C 串行依赖 L2-B（消费 compileGuidance/预算键/槽）。三卡与前序队列卡写集交集以发放时各卡卡面为准，本计划仅声明 L2 三卡内部互斥。
- **L2 生效外部依赖：** L1 CONTRACT flag（run 契约钉版在场）；不在场=显式 skip（D-6），不阻断。

**文件集互斥矩阵：**

| 卡 | src 文件 | test 文件 | 其他 |
|---|---|---|---|
| L2-A | （新增）`apps/server/src/db/migrations/0021_operator_lib.sql`、`apps/server/src/guidance/seeds.ts`、`apps/server/src/guidance/library.ts` | （修改）`apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`；（新增）`apps/server/test/guidance/seeds.test.ts` | — |
| L2-B | （新增）`apps/server/src/guidance/compiler.ts`；（修改）`apps/server/src/config.ts`、`apps/server/src/context/assembler.ts`（:65 槽序注释+operator 槽） | （修改）`apps/server/test/config.test.ts`、`apps/server/test/context/assembler.test.ts`；（新增）`apps/server/test/guidance/compiler.test.ts` | — |
| L2-C | （修改）`apps/server/src/guidance/library.ts`（追加 resolveChapterGuidance）、`packages/shared/src/domain.ts`（RunEvent 联合）、`apps/server/src/prompts/render.ts`（renderQcTask 可选参）、`apps/server/src/quality/l1.ts`（positiveItems 透传）、`apps/server/src/pipeline/chapter.ts`（编译入口+draft 注入+qc 派生项+notice） | （修改）`apps/server/test/prompts/contract.test.ts`（仅追加新用例）；（新增）`apps/server/test/pipeline/operator.test.ts` | web 侧零改动（run.notice 非穷举消费事实） |

互斥说明：三卡写集两两零交集（library.ts L2-A 创建、L2-C 追加，串行消解）；chapter.ts 仅 L2-C 触；config.ts 仅 L2-B 触。

---

## Card-L2-A operator_lib 表 + 种子 + 仓储

### G0 三问

- **质量问：** 迁移确定性与种子完整性——migrate.test 新用例三断言（user_version=21/迁移物在场/旧库数据 intact）+ seeds.test 用例（schema 守卫/id 唯一/占位符可解析/键防撞/幂等补种）。止损线=任一迁移用例红即停（失败矩阵「迁移错」行：回滚迁移+排查，禁手工修数）。
- **复杂度问：** 零新增用户旋钮（种子=repo 文件；本卡无 flag 接线，落库面 off 无消费方=纯旁路）。
- **目标问：** ②层算子库数据基座——表=算子可寻址；种子=蒸馏物版本化进 repo；不可变演进=新 id（风格档案同惯例）。
- **回滚点：** 0021 注释内回滚 SQL（DROP TABLE）；user_version 不回退，旧代码零影响。
- **时间盒：** 4h 执行 + 1h 验收。

### Task-A1 迁移 0021

**文件：** 新增 `apps/server/src/db/migrations/0021_operator_lib.sql`

SQL 全文钉死（规格钉值；样板=0018_contract_snapshots.sql:1-14 同构）：

```sql
-- 0021：重构②指导层最小面（docs/plans/2026-12-03-l2-operators.md；章程 §4 新表 operator_lib 先例）。
-- operator_lib=参数化算子库（毛颖六技能蒸馏物，离线种子导入）：行不可变（演进=新 id 新行，旧行 enabled=0）。
-- condition_json/positions_json/phases_json/params_json/qc_items_json 均为 JSON 文本，schema 由 src/guidance/seeds.ts 类型守卫（库层不校验）。
-- source/lifecycle/reusable=蓝图指令块三标签（观测层留痕，本批无消费方）。
-- 回滚：DROP TABLE operator_lib;（user_version 不回退，旧代码零影响；SQLite ≥3.35）
CREATE TABLE IF NOT EXISTS operator_lib(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  condition_json TEXT NOT NULL DEFAULT '{}',
  positions_json TEXT NOT NULL DEFAULT '[]',
  phases_json TEXT NOT NULL DEFAULT '[]',
  template TEXT NOT NULL,
  params_json TEXT NOT NULL DEFAULT '{}',
  qc_items_json TEXT NOT NULL DEFAULT '[]',
  source TEXT NOT NULL DEFAULT 'maoying-distill',
  lifecycle TEXT NOT NULL DEFAULT 'volatile',
  reusable INTEGER NOT NULL DEFAULT 1,
  minimal_safe INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL);
```

（无索引：0012/0013 先例均无，小表全扫。）

**步骤：**
- [ ] 按上述全文落盘。核对：`ls apps/server/src/db/migrations/` 出现 `0021_operator_lib.sql` 且 SQL 文本与本计划逐字一致。

### Task-A2 迁移测试钉值联动 + 0021 新用例

**文件：** 修改 `apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`

**步骤：**
- [ ] 发放时复核起点：`grep -c "toBe(19)" apps/server/test/db/migrate.test.ts`（2026-12-03 快照=10 处 @:34/:93/:105/:144/:171/:213/:232/:263/:280/:339；若 W-A 已先行则实值为 `toBe(20)` 12 处=10+其新增用例 2）。
- [ ] migrate.test.ts 全文件 `toBe(<起点>)` → `toBe(21)`（机械全量替换）。
- [ ] open.test.ts 全文件 `toBe(<起点>)` → `toBe(21)`（基 3 处 @:41/:74/:81；:38 it 标题与 :51-72 表清单为 toContain 非计数断言不改——operator_lib 亦不加清单，0018 先例同口径）。
- [ ] 新增 it（样板=migrate.test.ts:276-357「0019」用例结构）：`'0021 operator_lib 算子库表：user_version=21 且迁移物在场；v<起点> 旧库升级 runs 数据 intact'`，断言钉值：
  1. 全量 migrate 后 `pragma user_version` `toBe(21)`；
  2. `sqlite_master` 查 `operator_lib` 在场；空表 `SELECT COUNT(*)` `toBe(0)`（种子经应用侧补种，迁移不夹带数据）；
  3. 模拟旧库：`DROP TABLE IF EXISTS operator_lib`、INSERT books/runs 行（'b21'/'r21'）、snapshot runs 行、`pragma user_version = <起点>` 回拨；
  4. 重迁后 version `toBe(21)`、runs snapshot 数据 intact、operator_lib 在场且空。
- [ ] 核对：`grep -c "toBe(21)" apps/server/test/db/migrate.test.ts` = 替换数 + 2；`grep -c "toBe(<起点>)"` 两文件均 = 0。

### Task-A3 种子文件

**文件：** 新增 `apps/server/src/guidance/seeds.ts`

**接口（签名精确）：**

```ts
import type { StyleAxis } from '@inkforge/shared';

/** 风格契约条件谓词（D-3 白名单：仅 axes/voice 两键族；目标键 undefined=该子句不命中（收窄）；空对象=恒真） */
export interface OperatorCondition {
  axes?: Partial<Record<StyleAxis, [number, number]>>;
  voice?: Partial<Record<'medianSentenceLen' | 'p90SentenceLen' | 'dialogueRatio' | 'uniqueCharRatio', [number, number]>>;
}

export type OperatorCategory = 'pacing' | 'opening' | 'hook' | 'craft';
export type OperatorPosition = 'draft' | 'rewrite'; // 'rewrite' v1 预留不实现（种子禁用）
export type OperatorPhase = 'opening' | 'body';     // opening=chapterNo<=3（OPENING_CHAPTER_LIMIT）

export interface QcItem { key: string; text: string } // key 恒 'op_' 前缀且不与静态四键同名

export interface OperatorSeed {
  id: string;
  name: string;
  category: OperatorCategory;
  condition: OperatorCondition;
  positions: OperatorPosition[];
  phases: OperatorPhase[];
  template: string;        // ≤120 字符；`${param}` 占位符必须可在 params 解析
  params: Record<string, string>;
  qcItems: QcItem[];
  source: 'maoying-distill';
  lifecycle: 'volatile';
  reusable: boolean;
  minimalSafe: boolean;
}

/** 首版种子（毛颖六技能蒸馏，主审离线终审定稿；演进=新 id 新行）。 */
export const OPERATOR_SEEDS: readonly OperatorSeed[] = [ /* 下表 6 行 */ ];
export const OPENING_CHAPTER_LIMIT = 3; // 毛颖 golden-opening 前三章职能分工（research:34）
export const OPERATOR_SLOT_BUDGET = 400; // operator 槽 draft 档预算（draft8k 档显式 0）
```

**种子 6 行全文钉值（模板字面为主审终审稿；执行者禁改字面，发现歧义停报）：**

| id | name | category | condition | positions | phases | minimalSafe | template | params | qcItems |
|---|---|---|---|---|---|---|---|---|---|
| op-beat-loop | 正反馈环节拍 | pacing | `{"axes":{"节奏":[60,100]}}` | ['draft'] | ['opening','body'] | 0 | `本章完成一次「目标→行动→收获」闭环：主角带明确目标入场，行动后当场给出收获或代价，不留空转章。` | {} | `[{key:'op_beat_loop',text:'本章是否完成一次「目标→行动→收获」闭环'}]` |
| op-opening-incident | 前 300 字出事 | opening | `{}` | ['draft'] | ['opening'] | 0 | `开篇即入事：前 300 字内出现具体事件或张力（冲突/异常/抉择），不做天气、设定倾销或起床流水账式开场。` | {} | `[{key:'op_opening_incident',text:'开头 300 字是否直接入事且无设定倾销'}]` |
| op-hook-rotation | 章尾钩子轮换 | hook | `{"axes":{"节奏":[40,100]}}` | ['draft'] | ['opening','body'] | 0 | `章尾留改变下一章前提的钩子（新威胁/新信息/关系变化/未决抉择任一）；与前两章同型须换型，禁空悬。` | {} | `[{key:'op_hook_fresh',text:'章尾钩子是否改变下一章前提且与前两章不同型'}]` |
| op-payoff-ratio | 压抑-爽点配比 | pacing | `{"axes":{"节奏":[60,100]}}` | ['draft'] | ['body'] | 0 | `压抑不过量：受挫/压制篇幅不超过本章六成，压抑后须兑付至少一次小爽点（反击/进展/揭示/情感回报任一）。` | {} | `[{key:'op_payoff_ratio',text:'本章压抑占比是否不超过六成且兑付至少一次小爽点'}]` |
| op-generic-loop | 通用节拍环（兜底） | pacing | `{}` | ['draft'] | ['opening','body'] | **1** | `本章保持「目标→行动→收获」推进，章内至少一次起伏。` | {} | `[]` |
| op-generic-hook | 通用章尾钩子（兜底） | hook | `{}` | ['draft'] | ['opening','body'] | **1** | `章尾留改变下一章前提的钩子，禁空悬。` | {} | `[]` |

（六行统一：source='maoying-distill'、lifecycle='volatile'、reusable=true。蒸馏映射：beat-pacing→op-beat-loop/op-payoff-ratio/op-generic-loop；golden-opening→op-opening-incident/op-generic-hook；review-checklist→qcItems 映射面；foreshadow-discipline/suspense-craft/volume-craft→本批不蒸（排除项 8）。风格分档钉值=op-beat-loop/op-payoff-ratio 条件 axes['节奏']∈[60,100]、op-hook-rotation∈[40,100]——附录 :84 回归项「文艺/慢热档不注入爽点配比算子」由 Task-B5 it3 钉死；正选算子无一「空条件×phases 含 body」，保证稀疏兜底路径恒可达（op-hook-rotation 若空条件将使兜底死代码，故钉节奏轴条件）。）

**步骤：**
- [ ] 落盘 seeds.ts（类型 + 常量 + 6 行种子）；核对：`pnpm typecheck` 绿。

### Task-A4 算子库仓储

**文件：** 新增 `apps/server/src/guidance/library.ts`

**接口（签名精确）：**

```ts
import type { Database } from '../db/open';
import { OPERATOR_SEEDS, type OperatorCondition, type OperatorSeed } from './seeds';

export interface OperatorRow {
  id: string;
  name: string;
  category: string;
  condition: OperatorCondition;
  positions: string[];
  phases: string[];
  template: string;
  params: Record<string, string>;
  qcItems: Array<{ key: string; text: string }>;
  source: string;
  lifecycle: string;
  reusable: boolean;
  minimalSafe: boolean;
}

/** 种子幂等补种（INSERT OR IGNORE 保旧，ensureContractVersion 同式）+ 计数对账：补种后 COUNT < seeds.length 时
 *  console.warn（对账漂移显式化，禁静默；漂移仅可能来自历史行被手工删除，种子行 PK 恒在）。 */
export function ensureOperatorSeeds(db: Database): void;

/** 常规选配取数：enabled=1 且 minimal_safe=0，ORDER BY id ASC（选配确定序）。 */
export function listActiveOperators(db: Database): OperatorRow[];

/** 最小安全集取数：enabled=1 且 minimal_safe=1，ORDER BY id ASC。 */
export function listMinimalSafeOperators(db: Database): OperatorRow[];
```

实现钉值：`ensureOperatorSeeds` 内部 `INSERT OR IGNORE INTO operator_lib(id,name,category,condition_json,positions_json,phases_json,template,params_json,qc_items_json,source,lifecycle,reusable,minimal_safe,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`，JSON 列 `JSON.stringify`，`created_at=new Date().toISOString()`（每次调用同值即可，OR IGNORE 下首写为准）；`listActiveOperators`/`listMinimalSafeOperators` 行映射反序列化四 JSON 列（`JSON.parse` 直用——行由 ensureOperatorSeeds 写入，形状受 seeds.test 守卫；解析失败会 throw 显式暴露脏行，禁 catch 兜底）。

**步骤：**
- [ ] 落盘 library.ts 三函数；核对：`grep -c "INSERT OR IGNORE" apps/server/src/guidance/library.ts` ≥ 1；`pnpm typecheck` 绿。

### Task-A5 种子完整性测试

**文件：** 新增 `apps/server/test/guidance/seeds.test.ts`（夹具：tmpdir + openDb + migrate，open.test.ts 同款）

**用例钉值（6 it）：**
1. `'种子 schema 守卫：id 唯一、positions 恒含 draft 且无 rewrite、模板 ≤120 字符、minimal_safe 恰 2 行、正选（minimal_safe=0）无一「空条件×phases 含 body」（兜底可达性守卫，D-3 ④）'`——遍历 OPERATOR_SEEDS 断言；`OPERATOR_SLOT_BUDGET` `toBe(400)`、`OPENING_CHAPTER_LIMIT` `toBe(3)`。
2. `'占位符可解析：模板 ${param} 键均存在于 params'`——正则 `/\$\{(\w+)\}/g` 提取逐键断言。
3. `'qc 键防撞：恒 op_ 前缀且不与静态四键（openingHook/midTurn/endCliffhanger/payoff）同名'`。
4. `'条件键白名单：condition 仅含 axes/voice 两键，axes 键 ∈ STYLE_AXES，voice 键 ∈ 四键，区间 [min,max] 满足 min<=max'`。
5. `'ensureOperatorSeeds 幂等：连跑两次后 COUNT=OPERATOR_SEEDS.length 且逐行条件/模板与种子一致'`（listActiveOperators+listMinimalSafeOperators 回读比对）。
6. `'选配取数分面：minimal_safe 行不出现在 listActiveOperators；enabled=0 行（手工 UPDATE）两侧均不出现'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：`pnpm -C apps/server exec vitest run test/guidance/seeds.test.ts test/db/migrate.test.ts test/db/open.test.ts` 全绿且用例数 ≥ 基数 +7；
- [ ] `pnpm typecheck` 绿；
- [ ] 全量 vitest 绿，总数 ≥ B0+7，既有用例除钉值联动两文件外零改动零删除（`git diff --stat` 核对）；
- [ ] `pnpm deadcode`（knip）无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（本卡无 HTTP 面，只验启动无迁移错）。

---

## Card-L2-B 编译器纯函数 + flag + 装配槽

### G0 三问

- **质量问：** 选配确定性与二维 join 正确性——compiler.test 十用例（条件命中/慢热排除/缺键收窄/章位判定/兜底/占位符 throw/400 贪心/块形）。预期 100% 过；止损线=任何确定性用例红即停。
- **复杂度问：** 零新增用户旋钮（两 flag=工程开关；预算键为 config 常量）。
- **目标问：** 风格分档指导落地——同契约同章选配可重放（纯函数+确定序）。
- **回滚点：** revert 本卡 commit（config/assembler/compiler 三文件；A 卡表保留无害）；flag off=运行时等价合入前。
- **时间盒：** 5h 执行 + 1h 验收（3 src + 3 test）。

### Task-B1 config：双 flag + 预算键

**文件：** 修改 `apps/server/src/config.ts`

**规格钉值：**
- envSchema（:109 `INKFORGE_REFACTOR_L1_CONTRACT_SHADOW` 之后）追加：

```ts
INKFORGE_REFACTOR_L2_OPERATOR: z.enum(['on', 'off']).default('off'), // 重构②指导层算子注入开关（缺省 off=零行为变化；docs/plans/2026-12-03-l2-operators.md）
INKFORGE_REFACTOR_L2_OPERATOR_SHADOW: z.enum(['on', 'off']).default('off'), // 重构②影子开关（只计算选配+事件留痕，不注入不收编；影子开≠切流）
```

- `AppConfig`（:69-87）追加**顶层**字段 `l2Operator: boolean; l2OperatorShadow: boolean;`（顶层而非 refactor 组=W1 D6 先例：config.test.ts:154/:160 `toEqual` 全字面断言破不得）。
- `loadConfig` 返回对象（:224 refactor 组之后）追加 `l2Operator: e.INKFORGE_REFACTOR_L2_OPERATOR === 'on', l2OperatorShadow: e.INKFORGE_REFACTOR_L2_OPERATOR_SHADOW === 'on',`。
- `DraftBudgets`（:26 methodSlot 行之后）追加 `operator?: number; // ②层指导槽（L2-OPERATOR）：draft 档 400、8k 档 0；可选，缺省 0=不产槽（同 methodSlot/prev2Tail 口径）`。
- `BUDGETS_DRAFT`（:122 methodSlot 行之后）追加 `operator: 400, // ②层 volatile 短句槽（契约×位置选配，OPERATOR_SLOT_BUDGET 同值）`；`BUDGETS_DRAFT_8K`（:138 methodSlot 行之后）追加 `operator: 0, // ②层低配档关闭（预算 0=不产槽）`。

**步骤：**
- [ ] 五处落盘；核对：`grep -c "INKFORGE_REFACTOR_L2" apps/server/src/config.ts` = 4（两 flag×定义+读取）；`pnpm typecheck` 绿。

### Task-B2 编译器纯函数

**文件：** 新增 `apps/server/src/guidance/compiler.ts`

**接口（签名精确）：**

```ts
import type { ContractBody } from '../contract/types';
import { OPENING_CHAPTER_LIMIT, type OperatorCondition, type OperatorPhase } from './seeds';
import type { OperatorRow } from './library';

export interface CompiledGuidance {
  kind: 'selected' | 'fallback';
  block: string;                                   // 实例化压缩后的 volatile 块（含表头，≤400 字符，非空）
  qcItems: Array<{ key: string; text: string }>;   // 选中算子 qcItems 保序并集（id 序去重）
  operatorIds: string[];
}
export type GuidanceOutcome = CompiledGuidance | { kind: 'empty' }; // empty=库空（选配与兜底均无行）

/** 章位派生（D-3）：chapterNo<=OPENING_CHAPTER_LIMIT → 'opening'。 */
export function chapterPhase(chapterNo: number): OperatorPhase;

/** 条件求值（D-3 语义）：子句 AND；闭区间含端点；目标键 undefined → 该子句 false（收窄）；空条件恒真。 */
export function conditionMatches(condition: OperatorCondition, body: ContractBody): boolean;

/** 选配+实例化+压缩（纯函数，禁 LLM）：常规选配（rows 内已限 minimal_safe=0）空集 → fallbackRows 兜底；
 *  块形='【写法要点·本章】\n' + 逐条 '- <实例化短句>'；贪心 ≤400 字符至少收 1 条（id 序）；
 *  未知占位符 throw（种子缺陷显式化）。rows/fallbackRows 均空 → { kind:'empty' }。 */
export function compileGuidance(input: { contractBody: ContractBody; chapterNo: number; step: 'draft'; rows: OperatorRow[]; fallbackRows: OperatorRow[] }): GuidanceOutcome;
```

**实现钉值：**
- `compileGuidance` 内部先按 `positions.includes(step)` 与 `phases.includes(chapterPhase(chapterNo))` 与 `conditionMatches` 过滤 rows（保持入参 id 序——library 查询已 ORDER BY id ASC）；空集则同法过滤 fallbackRows 且 kind='fallback'。
- 插值：`template.replace(/\$\{(\w+)\}/g, (_, k) => { const v = params[k]; if (v === undefined) throw new Error(\`算子 ${id} 占位符未定义: ${k}\`); return v; })`。
- 贪心：表头行先置入；逐条候试行 = `- ${instantiated}`，`块长 + 1 + 候行长 > 400` 且已收 ≥1 条即停（至少收 1 条，render.ts:230-234 同式）。
- `qcItems`：选中算子序遍历展开，按 key 去重（首个保留）。
- 零 catch、零默认向量、零 LLM 调用；同输入恒同输出。

**步骤：**
- [ ] 落盘 compiler.ts 三导出；核对：`grep -c "catch" apps/server/src/guidance/compiler.ts` = 0；`pnpm typecheck` 绿。

### Task-B3 assembler：operator volatile 槽

**文件：** 修改 `apps/server/src/context/assembler.ts`

**规格钉值：**
- `draftSlots` input 类型追加 `operator?: string;`（:79 task 邻位）。
- task 槽 push（:118）之前插入：

```ts
// ②层指导槽（L2-OPERATOR）：volatile 区 task 前一位；预算 0/缺省（draft8k 档/未接线）不产槽——methodSlot :101 守卫同款
if (input.operator && input.operator.length > 0 && (budgets.operator ?? 0) > 0) {
  slots.push({ name: 'operator', content: input.operator, budgetChars: budgets.operator!, stable: false, keep: 'head' });
}
```

- :65 槽序钉死注释同步：volatile 清单改 `blueprint/continuity/prevTail(tail)/(prev2Tail(tail))/fewShot/(operator)/task`（纯注释，零行为）。

**步骤：**
- [ ] 三处落盘；既有槽序/预算语义零变化（未传 operator 时槽列与合入前逐字节同）。
- [ ] 核对：`pnpm typecheck` 绿。

### Task-B4 config 单元测试

**文件：** 修改 `apps/server/test/config.test.ts`（LEGAL_ENV 夹具沿用；仅追加）

**用例钉值（4 it）：**
1. `'L2 双 flag 缺省 off（零行为变化）'`——`loadConfig(LEGAL_ENV).l2Operator` `toBe(false)`、`.l2OperatorShadow` `toBe(false)`，且同断言 `.refactor` `toEqual({ l1Contract: false, l1ContractShadow: false })`（锚定 refactor 字面未被本卡改动）。
2. `'INKFORGE_REFACTOR_L2_OPERATOR=on/SHADOW=on → true/true'`。
3. `'INKFORGE_REFACTOR_L2_OPERATOR 非法值 → ZodError(/INKFORGE_REFACTOR_L2_OPERATOR/)'`（:149-150 thinking 先例同构）。
4. `'draft 预算钉值：operator=400、methodSlot=800、draft8k 两键=0'`——`c.budgets.draft.operator` `toBe(400)`、`c.budgets.draft8k.operator` `toBe(0)`，methodSlot 两档断言 `toBe(800)`/`toBe(0)`（锚定 DG2 钉值未被本卡漂移）。

### Task-B5 编译器测试

**文件：** 新增 `apps/server/test/guidance/compiler.test.ts`（夹具：Task-A4 ensureOperatorSeeds 灌种子 + 手造 ContractBody 最小全形对象——operatorInput 恒 {}、styleProfile.axes 按用例指定、voice 四键钉 20/34/0.3/0.6；章位场景缺省 chapterNo=4 即 body）

**用例钉值（10 it）：**
1. `'chapterPhase：1/2/3 → opening；4 → body'`。
2. `'conditionMatches：axes['节奏']=80 → op-beat-loop 命中'`。
3. `'慢热档排除：axes['节奏']=30 → op-payoff-ratio 与 op-hook-rotation 均不命中（附录 :84 回归项）'`。
4. `'缺键收窄：axes 无节奏键 → 含该子句算子不命中（不默认中位档）'`。
5. `'voice 区间：dialogueRatio=0.3 ∈ [0.2,0.5] 命中 / 0.1 不命中（测试内直插带 voice 条件的临时行）'`。
6. `'章位 join：chapterNo=3 → op-opening-incident 命中；chapterNo=4 → 不命中'`。
7. `'选配空集 → fallback：种子库 + axes={} + chapterNo=4 → kind='fallback'、block 含两条 generic 短句、operatorIds=[op-generic-hook,op-generic-loop]（id ASC 序）'`。
8. `'实例化+块形：block 以【写法要点·本章】开头、逐条 - 前缀、id 序'`。
9. `'400 贪心：构造 6 行超限库（测试内直插 operator_lib 非种子），块 ≤400 且至少收 1 条'`。
10. `'未知占位符 → throw /占位符未定义/；rows 与 fallbackRows 均空 → { kind:'empty' }'`。

### Task-B6 assembler 测试

**文件：** 修改 `apps/server/test/context/assembler.test.ts`（既有 INPUT/BUDGETS 夹具沿用；仅追加）

**用例钉值（3 it）：**
1. `'operator 槽：传入 operator + budgets.operator=400 → volatile 区 task 前一位、stable=false、进 user'`（槽序断言 `['hardRules','worldview','methodSlot','blueprint','continuity','prevTail','operator','task']` 形态）。
2. `'预算 0 不产槽：budgets.operator=0 或未传 operator → 槽列不含 operator'`。
3. `'off 形状零变化：不传 operator 时 slotReport 行键集不变（toEqual 四键逐行）'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：config.test + compiler.test + assembler.test 全绿（≥17 it）；
- [ ] `pnpm typecheck` 绿；
- [ ] 全量 vitest 绿，总数 ≥ B0+7（A）+17，既有用例除钉值联动两文件外零改动零删除；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：flag 不设启动 200；`INKFORGE_REFACTOR_L2_OPERATOR=on` 启动 200（未接线无行为，验 env 解析不炸）。

---

## Card-L2-C 管线接线 + QC 正向项 + 拍板提示

### G0 三问

- **质量问：** 接线语义正确性与零变更证明——operator.test 八场景断言钉死（注入/收编/兜底 notice/三态 skip/shadow/8k/off 逐字节）。止损线=任何 off 路径用例红即停（行为零变更宪法破线）。
- **复杂度问：** 零新增用户旋钮（接线只读两 flag 与既有契约钉版）。
- **目标问：** ②最小面闭环——指导供给从常驻通用变契约分档，QC 正向判据随算子扩容，槽位读数进影子快照。
- **回滚点：** 运行时=flag 置 off（与合入前逐字节同）；代码=revert 本卡 commit（A/B 产物保留无害）。
- **时间盒：** 6h 执行 + 1h 验收（5 src + 2 test，管线夹具较重，显式放长）。

### Task-C1 RunEvent 扩展

**文件：** 修改 `packages/shared/src/domain.ts`

**规格钉值：** RunEvent 联合（:46-57）追加变体：

```ts
| { type: 'run.notice'; runId: string; code: 'guidance_minimal_safe' | 'guidance_skipped' | 'guidance_shadow'; message: string; ts: string };
```

（附加式扩展：web 侧 if 链非穷举消费 useRunEvents.ts:33-36，SSE 透传，零破坏。）

**步骤：**
- [ ] 落盘；核对：`pnpm typecheck` 全仓绿（server+web）。

### Task-C2 renderQcTask 可选派生项 + runL1Qc 透传

**文件：** 修改 `apps/server/src/prompts/render.ts`、`apps/server/src/quality/l1.ts`

**规格钉值：**
- `renderQcTask` 签名（:88）改 `export function renderQcTask(derived?: Array<{ key: string; text: string }>): string`；`derived` undefined/空数组 → 输出与现行**逐字节一致**（DG1 既有用例零改动锚）。
- 有派生项时：静态四判据行（:93-96）之后逐行追加 `- ${item.key}：${item.text}`；additive 行（:103）键集与键数联动：`positiveChecklist: { openingHook|midTurn|endCliffhanger|payoff|<key1>|<key2>…: {pass, evidence} }（${4 + derived.length} 键齐备，pass 取 true/false，evidence 引原文不超过 20 字）`。
- `runL1Qc` input（:26）追加 `positiveItems?: Array<{ key: string; text: string }>`；:53 `renderQcTask()` → `renderQcTask(input.positiveItems)`（l1.ts 全文件仅此一处调用；修复重试路径 :60 复用 firstUser 自动带判据——钉语义：修复轮判据集不变）。

**步骤：**
- [ ] 三处落盘；核对：`pnpm typecheck` 绿；定向 `test/prompts/contract.test.ts` 全绿（既有两 it 零改动即绿=无参逐字节锚）。

### Task-C3 chapter 接线

**文件：** 修改 `apps/server/src/guidance/library.ts`（追加入口函数）、`apps/server/src/pipeline/chapter.ts`

**规格钉值（分支语义，置于 :308 `const draftAssembled = assembleContext(` 之前）：**

```ts
// ②层指导编译器（flag INKFORGE_REFACTOR_L2_OPERATOR，缺省 off=零行为变化；docs/plans/2026-12-03-l2-operators.md）。
// 消费已落库契约钉版（依赖序 ①→②）：run.contract_hash → contract_versions.body_json；缺席三态显式 skip + notice（禁静默默认）。
const guidanceOutcome = resolveChapterGuidance(db, config, { runRow, chapterNo: args.chapterNo });
```

- `resolveChapterGuidance`（置于 library.ts，**签名精确**）：

```ts
import type { AppConfig } from '../config';
import type { CompiledGuidance, GuidanceOutcome } from './compiler';
import { compileGuidance } from './compiler';
import * as contractsRepo from '../db/repositories/contracts';

export type ChapterGuidanceOutcome =
  | { kind: 'off' }
  | { kind: 'shadow'; outcome: GuidanceOutcome }
  | { kind: 'skipped'; reason: 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' }
  | { kind: 'compiled'; outcome: CompiledGuidance };

export function resolveChapterGuidance(db: Database, config: AppConfig, input: { runRow: { contractHash?: string } | undefined; chapterNo: number }): ChapterGuidanceOutcome;
```

实现钉值：双 flag off → `{kind:'off'}`；shadow on（主 off）→ ensureOperatorSeeds + 取数 + compileGuidance（body 同下）→ `{kind:'shadow',outcome}`；主 on → `runRow?.contractHash` 缺 → skipped('no_contract_hash')；`contractsRepo.getContractVersionByHash` undefined → skipped('contract_row_missing')；`JSON.parse(bodyJson)` 抛错或 body 缺 `styleProfile`/`voice` 键 → skipped('contract_body_corrupt')（形状守卫：parse 抛错捕获后转 skipped reason，无替代产出——非兜底，skip 是显式缺席非默认值）；齐备 → ensureOperatorSeeds + `listActiveOperators`/`listMinimalSafeOperators` + `compileGuidance({ contractBody, chapterNo, step: 'draft', … })` → `{kind:'compiled',outcome}`。shadow 与主开关同开=主优先（章程 §5 影子开≠切流）。8k 机不特判（注入由槽预算 0 守卫挡，Task-C5 it8 钉断言）。

- **draft 注入与 methodSlot 收编**（:308-327 改动点清单）：
  - 注入生效判定钉死：`const guidanceActive = guidanceOutcome.kind === 'compiled' && pickBudgetProfile(config.providers.local.contextWindow) === 'draft';`
  - 预算对象钉死（**R2 修正：基座=W-B 产出值，禁 config.budgets.draft**）：W-B（WDIGEST，队列先行）已在本函数引入 `draftBudgets`（=`useDigest ? config.budgets.draftDigest : config.budgets.draft`）。本卡**以现行 `draftBudgets` 为覆写基座**——若照抄 `config.budgets.draft` 为基座，useDigest 且 L2 同开时 digest 档重排静默丢失（worldview/task 退回 20000/1200，prompt 暴涨）：

    ```ts
    const guidanceBudgets = guidanceActive ? { ...draftBudgets, methodSlot: 0, operator: OPERATOR_SLOT_BUDGET } : draftBudgets;
    ```

    （收编=调用侧预算抑制，assembler 守卫 :101 复用；off/shadow/skipped/8k 四态 methodSlot 照旧；两 flag 正交可组合，guidanceActive 与 useDigest 无耦合冲突。）
  - :324 与 :334 的预算实参（W-B 落后名为 `draftBudgets`，本卡改后为 `guidanceBudgets`）：消费 `guidanceBudgets`（即 `sumSlotBudget({ ...guidanceBudgets })`，W1 D7 同款联动）。
  - draftSlots input 对象追加 `operator: guidanceActive && guidanceOutcome.kind === 'compiled' ? guidanceOutcome.outcome.block : undefined,`。
  - 顶部 import 追加：`resolveChapterGuidance`、`OPERATOR_SLOT_BUDGET`（seeds）；`pickBudgetProfile` **值导入**——chapter.ts:14 现为 `import type { AppConfig } from '../config';`（type-only），须另加 `import { pickBudgetProfile } from '../config';`（sumSlotBudget 已在 :25 引入无需动）。
- **拍板提示事件**（emit 先例 :192；三态文案钉死）：
  - `guidanceOutcome.kind === 'skipped'` → `emit({ type: 'run.notice', runId: args.runId, code: 'guidance_skipped', message: \`指导编译器跳过：${guidanceOutcome.reason}\`, ts: now() })`；
  - `kind === 'compiled' && outcome.kind === 'fallback'` → `emit({ …, code: 'guidance_minimal_safe', message: '本档未命中风格算子，已回退通用最小安全集——是否补充风格档案后重编译契约？', … })`；
  - `kind === 'shadow' && outcome.kind !== 'empty'` → `emit({ …, code: 'guidance_shadow', message: \`指导影子选配：[${outcome.operatorIds.join(',')}]\`, … })`（shadow outcome kind==='empty' 不发）。
- **QC 派生项传递**（:406 runL1Qc 调用）：input 对象追加 `positiveItems: guidanceActive && guidanceOutcome.kind === 'compiled' && guidanceOutcome.outcome.kind === 'selected' ? guidanceOutcome.outcome.qcItems : undefined,`（fallback 两算子 qcItems 恒空数组——种子钉值，等价不产行；8k 不传，D-5 传递条件）。

**步骤：**
- [ ] library.ts resolveChapterGuidance + chapter.ts 五处改动落盘；rewrite 装配段（:450-490）逐字未动（`git diff` 核对）。
- [ ] 核对：`grep -n "resolveChapterGuidance" apps/server/src -r` = 2（定义+调用）；`grep -rn "INKFORGE_REFACTOR_L2" apps/server/src` 命中 config.ts + chapter.ts（三位置惯例②留痕）；`grep -n "draftDigest\|draftBudgets\|guidanceBudgets" apps/server/src/pipeline/chapter.ts` 交叉核对——覆写基座必为 W-B 产出 `draftBudgets`（R2），发现 `guidanceBudgets` 基座写成 `config.budgets.draft` 即停报。
- [ ] 核对：`pnpm typecheck` 绿。

### Task-C4 renderQcTask 派生项测试

**文件：** 修改 `apps/server/test/prompts/contract.test.ts`（仅追加新 describe，DG1 既有两 it 零改动）

**用例钉值（2 it）：**
1. `'renderQcTask() 无参 → 输出与钉版逐字节一致'`——断言四判据行各恰一次（复用 :416 手法）+ additive 行 `toBe` 钉版全文（复制现行 :103 字面）。
2. `'renderQcTask([{key:'op_x',text:'判据'}]) → 四判据后追加 - op_x 行、additive 行五键、（5 键齐备）'`。

### Task-C5 管线接线测试

**文件：** 新增 `apps/server/test/pipeline/operator.test.ts`

**夹具钉值（沿 test/pipeline/chapter.test.ts harness）：** tmpdir+openDb+migrate；`capturing()` 包装 provider（chapter.test.ts 同款，记录每步 system/user）；**场景章钉第 4 章**（chapters 种入第 4 章 blueprint_json/target_chars=500、runs chapter_scope `{from:4,to:4}`、管线入参 chapterNo=4——body 章位排除 op-opening-incident 章位干扰，使条件轴场景正交）；书 fixture `createBook`；契约 fixture=**直插 contract_versions 行**（`ensureContractVersion(db, { bookId, hash: 'h-fix', bodyJson })`，bodyJson=手造最小全形 ContractBody——styleProfile.axes 按 scenario 定（命中档 `{"节奏":80}` / 稀疏档 `{}`）、voice 四键 20/34/0.3/0.6、operatorInput `{}`），聚焦 ② 消费 stored body，不经 L1 编译；runs 种入（freshRun 同构）后 `UPDATE runs SET contract_hash='h-fix'`；config=`loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on' })`（off/shadow 场景另起）；各场景先 `ensureOperatorSeeds(db)`。

**用例钉值（8 it）：**
1. `'flag on + 命中档（axes=节奏 80，第 4 章）：draft user 含【写法要点·本章】与 op-beat-loop/op-hook-rotation/op-payoff-ratio 三条实例化短句（id 序）；METHOD_SLOT_TEXT 不出现（收编生效）'`。
2. `'flag off + 同 fixture：draft user 含 METHOD_SLOT_TEXT、不含【写法要点·本章】（零变更逐字节）'`。
3. `'flag on + 稀疏档（axes={}）：fallback 算子注入（op-generic-hook/op-generic-loop）+ run.notice(code=guidance_minimal_safe) 事件在场'`。
4. `'flag on + 无 contract_hash（runs 不 UPDATE）：无 operator 块、METHOD_SLOT_TEXT 照旧、run.notice(guidance_skipped) message 含 no_contract_hash'`。
5. `'flag on + hash 指向不存在行 / bodyJson 坏形：skip + notice，METHOD_SLOT_TEXT 照旧'`（两断言一 it）。
6. `'shadow 单开（主 off）：run.notice(guidance_shadow) 含 [op-beat-loop,op-hook-rotation,op-payoff-ratio]；user 无 operator 块且 METHOD_SLOT_TEXT 照旧（影子不收编）'`。
7. `'flag on + 命中档：qc 步 user 含 - op_beat_loop： 行与静态四判据共存（QC 正向项同步生成）'`。
8. `'flag on + 8k 机（contextWindow=8192 窄对象覆写）：user 无 operator 块、METHOD_SLOT_TEXT 照旧、qc user 无 - op_ 行'`。

**步骤：**
- [ ] 8 it 落盘；核对：`pnpm -C apps/server exec vitest run test/pipeline/operator.test.ts` 全绿。

**验收（验证链硬序，本批收口）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：contract.test + operator.test 全绿（≥10 it）；
- [ ] `pnpm typecheck` 全仓（server+web+shared）绿；
- [ ] 全量 vitest 绿，总数 ≥ B0+7+17+10，既有用例除钉值联动两文件外零改动零删除（`git diff --stat` 核对）；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L1_CONTRACT=on INKFORGE_REFACTOR_L2_OPERATOR=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 起 run 一章 → run 事件流/日志含 guidance 类 notice 或 draft slotReport 含 operator 行；flag 全 off 重启同操作零 notice（不连主库）。

---

## 观测口径汇总（灰度对照读数，G2 门取证用）

1. **注入读数**：slotReport `operator` 行 `requestedChars/usedChars/truncated` → `prompt_snapshots.slot_report_json`（灰度 run 需 `INKFORGE_REFACTOR_L1_CONTRACT_SHADOW=on`）。
2. **收编对照**：同 run slotReport 无 `methodSlot` 行 = 收编生效；shadow/off run 恒有（draft 档）。
3. **事件读数**：run.notice 三 code（`guidance_minimal_safe`/`guidance_skipped`/`guidance_shadow`），SSE/worker 日志可查，非阻塞。
4. **QC 正向扩容**：prompt 快照 qc 步 user 文本中 `- op_` 行数 = 派生判据数（选中算子 qcItems 并集）。
5. **量化三问读数落点**：指令预算（指导槽字符数·指令条数）=①+②+④；风格分档有效性=慢热档（节奏轴<40）run 的 operator 块不含「爽点」字样（Task-B5 it3 上游保证）。

## 排除项（本批不做，列明防越界）

1. **operatorInput 填充**：契约 body 该槽恒 {}（compile.ts:89 零触碰）。论证：填充会让契约 hash 随算子库内容漂移（算子库独立演进面 ≠ 六源），破坏「同契约可重放」边界；算子选配结果落影子快照/事件流观测面，不入契约。
2. **归因遥测**（报警→契约维度标签→版本留痕→人读报告）：④层件，本批不做（蓝图 :62 归属）。
3. **指令去重图谱 + 优先级预算消融三态**（附录 :81）：P3 件，本批选配=全量命中+id 序贪心，无 top-k/替换去重。
4. **⑥层拍板 UI**（回退通用集确认交互/拍板记录）：提示只进 run.notice 事件/日志；拍板记录面后续卡。
5. **rewrite 注入位**（positions='rewrite'）与 runMode 谓词维：枚举预留，v1 不实现（rewrite 已有 DG1 正向修法句通道）。
6. **算子 CRUD 端点/GUI 管理面**：种子经 repo 文件演进（新 id 新行）；管理面=⑥层后续。
7. **foreshadow-discipline / suspense-craft / volume-craft 三技能蒸馏**：首版 4 正选算子带内（3-5），扩档待灰度读数。
8. **operator_lib 管理面迁移（enabled 翻转工具）**：本批旧行退役=SQL 手工，不做工具。

## 偏离申报（对任务骨架，主审可驳回）

- **D1 影子 flag 增设**：任务骨架只列主 flag 一枚；章程 §5:45「影子模式单独 flag（_SHADOW 后缀）」为硬惯例，且 G1 影子全量门需要「只计算不注入」模式。增设 `INKFORGE_REFACTOR_L2_OPERATOR_SHADOW`（缺省 off，零行为）。
- **D2 config 落点顶层字段**：沿 W1 D6 先例（refactor 组 toEqual 字面断言破不得），`l2Operator/l2OperatorShadow` 落 AppConfig 顶层而非 refactor 组。
- **D3 注入落点=独立 operator 槽而非 task 槽尾**：骨架两选项中钉独立槽（budget 400 volatile）；task 槽 1200 已承载协议行+铁则+显性词+高频词四段（render.ts:204-251），并槽挤压协议行。独立槽读数可 diff、slotReport 可归因。
- **D4 methodSlot 关系=收编（预算抑制式）**：骨架要求「收编/共存二选一必钉」。钉收编：flag on 且注入生效 → `{...draft, methodSlot: 0}`（复用 assembler 既有预算 0 守卫，assembler 零逻辑变更，DG2 既有测试全绿）；影子模式不收编。共存方案被否决理由=同要点双注入占双预算且违 blueprint :57 volatile 定则。
- **D5 run.notice 新事件变体**：骨架给「run 事件/日志」两选项，钉 run 事件（shared RunEvent 附加变体）；console 日志不可断言不可回读。web 侧非穷举消费事实（useRunEvents.ts:33-36）保零破坏。
- **D6 QC 派生项=静态四判据共存而非替换**：DG1 面消费形态不变（renderQcTask 可选参，无参逐字节）→ DG1 既有测试零改动、无例外；算子派生键 op_ 前缀防撞。
- **D7 谓词禁吃 gateParams**：骨架问「消费契约 body 哪些键」给出 gateParams 候选；钉白名单=axes+voice 两键族，gateParams 全禁（含派生自契约四项）——②层谓词吃门参数会扩共源面，且四独立红线镜像禁消费 notation 同构适用于②。
- **D8 迁移对账口径改写**：章程 §4 双写规则对 operator_lib 落地为「种子计数对账」（无 run 数据双写面），已在本计划正文登记理由，非豁免。

## 修订记录（执行期+评审期，主审留痕）

- R1（2026-12-03 规划期自审修正，主审留痕）：①op-hook-rotation 条件 `{}` → `{"axes":{"节奏":[40,100]}}`——原钉法使「空条件正选算子」恒命中，稀疏兜底路径死代码；②新增种子守卫断言（Task-A5 it1：正选禁「空条件×phases 含 body」）；③id 序期望修正为 ASCII 序 `[op-generic-hook,op-generic-loop]`（Task-B5 it7/Task-C5 it3）；④Task-C5 场景章钉第 4 章（body 章位排除 op-opening-incident 干扰，条件轴场景正交），shadow 期望 ids 修正为三条；⑤互斥矩阵 L2-C 补 `guidance/library.ts`（resolveChapterGuidance 落点）；⑥Task-C2「两处 renderQcTask()」勘误为一处（l1.ts:53，:60 复用 firstUser）；⑦Task-C3 pickBudgetProfile 导入钉值精确化（chapter.ts:14 type-only import 事实）。
- R2（2026-12-03 critic 评议采纳，主审留痕）：**Task-C3 预算覆写基座修正**——`{ ...config.budgets.draft, ... }` → 以 W-B 产出 `draftBudgets` 为基座、消费 `guidanceBudgets`（critic 定性 [MATERIAL_CONFLICT] 级执行正确性问题：照抄字面会在 useDigest+L2 同开时静默丢失 digest 档重排）；Task-C3 核对项追加 grep 交叉核对。D1-D8 全采纳（critic 复核结论：D4 收编灰度混变量=设计内生可接受，slotReport 净字符可读；D7 voice 键族非冗余系扩档演进预留；D6 QC 预算无挤压实证——qc 步无槽预算概念，N 实际 ≤3-4 由 400 贪心天然限定）；种子蒸馏保真度=合格（1:2:1:1 数值/黄金三章职能两处为有意识取舍非遗漏，判定依据在 critic 评议留痕）。

---

自审五查（复审 2026-12-03，R1 修正后）：①每步骤单动作+可核对结果（grep 计数/vitest 文件/断言值齐全）=过；②签名/SQL/种子表/预算/事件 code/文案/断言钉值到执行者无需自行决策=过（条件求值收窄语义、贪心至少收 1 条、skip 三态、shadow 优先级、8k 不特判、兜底可达性守卫均钉死）；③无死行、代码块仅类型/SQL/签名/规格钉值（种子模板=内容钉值非实现代码）=过；④写集互斥矩阵+全串行序及依据（迁移卡禁并行+B 消费 A/C 消费 B）已声明，队尾衔接注记留痕=过；⑤不确定点已查代码定死零 TBD（migrate.test toBe 起点 10 处快照+预期 20×12 处、open.test 3 处与 toContain 非计数、config.test:154 toEqual 字面、DG1 两 it 断言形态、parseFindings 不捕获 additive、web 非穷举消费、runs.contractHash 映射 :88、merged.axes Partial 语义、l1.ts:53 唯一调用点、chapter.ts :14 type-only import/:25 sumSlotBudget/:145 runRow/:308/:322/:334/:406 锚点、id ASCII 序）=过；对任务骨架偏离申报 8 项（D1-D8）待主审裁决，规划期自审修正 7 项见修订记录 R1。
