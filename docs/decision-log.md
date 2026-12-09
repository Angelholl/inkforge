# 墨炉（Inkforge）决策日志

## DEC-2026-1111-01 项目立项与技术选型定案（2026-11-11）

**背景：** 用户试用书童（Pagekin）与 MirrorNovel 均不合意，确认重新开发个人全自动小说生成流水线。经 interview-me 澄清需求（意向书见 docs/intent/novel-pipeline.md），派 decision-critic 评议（报告：docs/design/review-tech-choice-2026-11-11.md，375 行）。

**拍板（owner 确认）：**
1. 项目名：**墨炉（Inkforge）**；路径 `D:\inkforge`
2. 总体架构按评议立场定案：
   - headless 本地服务（Node 22 + TS + Fastify，REST+SSE）+ 浏览器 React 19 + Vite GUI；Electron 外壳仅后期可选
   - 单文件 SQLite(WAL) 唯一真相源；正文 TEXT + append-only chapter_versions + 结构化连续性表；FTS5 trigram
   - DB 持久化 run/step 状态机 + 独立 worker（concurrency=1）+ 租约心跳；崩溃断点续跑；残稿 salvage
   - 统一 OpenAI 兼容 client + 能力描述符 + 角色路由 + 上下文预算装配器（绝不整本送）；分隔符纯文本解析（iq3_xxs JSON 遵循不可靠）
   - 质检：L0 确定性校验 → L1 引用证据 rubric → 门控 → ≤2 轮定点重写 → needs_human
   - 风格：离线蒸馏不可变档案（量化规则 + 8-12 段样本），每章轮换 3 段；续写模式不注入，用 voice-match QC
   - 安全：run 前 VACUUM INTO 快照、导出 md、永不就地覆盖、单实例锁
   - 合规：clean-room，不抄代码/提示词/schema，建 docs/third-party-references.md 存证
3. MVP 切法：mock 单章闭环 → 真模型 3 章 + kill -9 恢复压测 → 20 章挂机 → 云端路由/GUI 完整化

**HIGH_RISK_OBJECTION 裁定：**
- R1（本地 126B 未实测速度即承诺 20 章挂机）：**采纳**。2026-11-11 已实测：ZCode 会话链路端到端 77s 产出约 1100 字正文，折算单章（4000 字 + QC/L1/重写 ≈ 3 次生成）约 15-20 分钟，20 章约 5-7 小时，**可行性确认**。遗留项：直连端点 tok/s 与 JSON 遵循率需在 Phase 2 用真实 client 复测。
- R2（无人值守下就地覆盖正文不可逆）：**采纳**，append-only + 快照入架构定案第 7 条。

**遗留信息缺口：** 本地端点 18500 的 apiKey（ZCode 会话层已托管，直连需自取）；云端 API 候选与预算上限；入口 A 样例小说。

## DEC-2026-1111-02 0.1 版范围与形态变更（2026-11-11，owner 拍板）

**拍板（owner 经问答确认，覆盖 DEC-2026-1111-01 相应条款）：**
1. **范围**：0.1 = 决策日志 MVP 全量四段（mock 单章闭环 → 真模型 3 章 + kill -9 压测 → 20 章挂机 → 云路由/GUI 完整化），今天（2026-11-11）开工，明天（2026-11-12）出 0.1 正式试用。排期风险已知悉并接受（挂机段实测折算 5-7 小时，与开发并行安排）。
2. **GUI 形态变更**：由浏览器 React GUI 改为**桌面 GUI，外壳用 Tauri**（替代原 Electron 后期可选方案）；内部仍为 React + Vite 前端，headless Fastify 服务由 Tauri 侧随壳管理。风险（Rust 工具链引入）已知悉，Task 0 须含工具链核验与回退预案。
3. **模型端点**：直连 Strata 端点（OpenAI 兼容，不经 ZCode 会话链路中转）；凭据写入项目 `.env`（不入库），base URL/模型名/apiKey 待 owner 提供，计划按 `.env` 配置驱动落笔。

**遗留信息缺口（阻塞真稿验证，不阻塞开发开工）：** Strata base URL/模型名/apiKey；入口 A 样例小说路径。

## DEC-2026-1111-03 Strata 端点核验与 client 协议修正（2026-11-11，主模型核验归档）

1. **协议修正**：Strata 端点为 **Anthropic Messages（/v1/messages）**，非 OpenAI 兼容。DEC-2026-1111-01 第 4 条"统一 OpenAI 兼容 client"修正为"统一 Anthropic Messages client"（内部抽象仍保留能力描述符/角色路由，仅传输层换协议）。2026-11-11 实测：`POST http://127.0.0.1:47831/v1/messages` + `x-api-key: strata` + `anthropic-version: 2023-06-01` 正常返回。
2. **端点参数**：base URL `http://127.0.0.1:47831/v1`；模型 `iq3_xxs`（= Qwen3.8-Flash-Next IQ3_XXS，512K 上下文，本地 GPU）；apiKey `strata`。凭据落项目 `.env`（gitignore，不入库）：`STRATA_BASE_URL` / `STRATA_API_KEY` / `STRATA_MODEL=iq3_xxs`。生成用同一模型，QC/L1 角色经角色路由可同模型降参（角色路由保留）。
3. **入口 A 样例缺口**：owner 提供的 `C:\Users\57850\Downloads\新建文件夹\` 为露骨色情文本（含性暴力题材），**主模型不可读取/蒸馏/据此生成**（内容红线，与本地/私有不相关）。风格档案卡改期：待 owner 提供非露骨样例，或用公版文学先建档案跑通链路；0.1 可按"续写模式不注入风格"先交付。流水线其余部分不受影响，按期推进。
4. **开工时点**：owner 定今晚（2026-11-11 夜）下达开工指令；此前完成计划卡产出。

## DEC-2026-1111-04 开工指令与执行模式（2026-11-11 夜，owner 拍板）

1. **开工**：owner 已下达开工指令，0.1 计划（docs/plans/2026-11-11-inkforge-0.1.md）进入执行。
2. **执行模式**：本会话任务由**主模型独自完成，不外派**（owner 明示，临时豁免 dispatch-discipline 派卡流程；验收链/提交纪律/verification-before-completion 仍有效，亲力亲为不等价于免验）。
3. 计划卡 card-plan-0.1.md 与计划产出已完成验收归档，转为执行依据。

## DEC-2026-1112-01 取消项目内容题材限制（2026-11-12，owner 拍板）

**拍板（owner 明示）：** 本项目不设内容红线、不限制任何题材、不设人为审查。覆盖 DEC-2026-1111-03 第 3 条的"内容红线"表述（历史记录保留不改）。

**落实口径：**
1. 流水线各环节（蓝图/生成/质检/蒸馏/导出）对一切题材正常处理，无过滤；质检六项均为质量维度，与题材无关。
2. 风格蒸馏走 `src/style/cli.ts`，样例文本直接进本地模型，无需主模型经手——owner 可直接对任意样例执行蒸馏。
3. 主模型亲手读写环节保留极窄回避类别（未成年人性内容、将性暴力色情化的文本）；该回避不构成项目功能限制，均存在不经主模型的技术路径（见第 2 条）。

## DEC-2026-1112-02 0.1 发版走 sidecar 真安装包 + 增补设置能力（2026-11-12，owner 拍板）

**背景：** 打包验收发现安装包不含 server（main.rs 用 pnpm 拉服务，脱离 monorepo 不可运行）；decision-critic 提出 [HIGH_RISK_OBJECTION] 四阻断项（A 无设置持久化、B 生产 /api 相对路径断连、C migrations/cliches 未随包、D worker 带 tsx），其中 B/C/D 由实现计划闭环。

**拍板：**
1. 发版形态：sidecar 真安装包（esbuild bundle server.mjs/worker.mjs + 生产 node_modules + node.exe externalBin/resources），驳回 SEA 与全量打包替代案。
2. 配置能力：**增补设置 API + GUI 设置页**（owner 选项 b），配置落 `%APPDATA%\dev.inkforge.app\config.json`，server loadConfig 以文件覆盖 env；首装默认 mock 开箱即用。README"设置中配置"口径由本任务兑现。
3. 签名：不签名，发布附安装包 SHA-256 校验值（"S码核对"）。
4. 前置提交 da5a41b（favicon/README/NSIS 开启）已入库；frontendDist 路径修复（../→../../）随本决策任务入库。

**影响决策：** DEC-2026-1111-02 第 3 条（.env 配置驱动）在安装态由 config.json 取代（dev 态 .env 不变）；DEC-2026-1112-01 第 2 条蒸馏 CLI 在安装包内不可用（已知限制，发布文档注明）。

## DEC-2026-1112-03 [PROXY-DECISION] 安装目录禁 C 与默认目录策略（2026-11-12）

**背景：** owner 2026-11-12 会话指示「项目禁止安装到C盘」。原计划钉值 `<install>`=%LOCALAPPDATA%\Programs\墨炉、Task-12 `/D=C:\inkforge-smoke` 均违令；owner 未指定非 C 选择算法/校验/无合格盘行为，decision-proxy 按四门代决（门1 owner 原话；门2 主模型+A' 与 critic 有条件支持 A' 一致；门4 critic 已评议，唯一 HIGH_RISK_OBJECTION「仅 C 盘用户不可安装」已采纳为严格拒绝语义）。

**裁决：**
1. 采纳 A'：默认目录=安装包所在盘（DriveType=3 固定盘非 C）`\墨炉`，否则字母序第一个非 C 固定盘 `\墨炉`；无合规盘报错中止（非零退出），绝不回退 C。
2. 目录页可编辑；拒绝任何归一化后落在 C 的路径（大小写/junction/UNC 映射 C）；静默 `/D` 同校验。
3. 自定义 NSIS 模板实现，不依赖默认 $LOCALAPPDATA 路径；计划钉值同步修订。
4. 发布阻断门（critic 三条件）：① DriveType=3 云盘实测（本机 F: Google Drive）；② 校验矩阵（/D、目录页手输、junction/UNC、无合规盘、目标盘不可写）；③ CLI 版本锁定。任一失败回 critic 复议。
5. Q1 射程：窄口径临时执行——仅程序目录禁 C；%APPDATA% config/data、快捷方式、注册表留 C，待 owner 裁定不阻塞 0.1。
6. 产品后果：仅 C 盘机器不可安装，发布说明与 README 明示；owner 放宽须另立决策。

## DEC-2026-1113-01 [PROXY-DECISION] 0.1.2 轮 D1 路线/排期/图标债务代决与发版放行挂回（2026-11-13）

**背景：** owner 无人值守轮（owner 原话「本次为无人值守，本轮任务完成后继续推进」+ 两项书面拍板：①范围=图标接线+D1/D3 收口发 0.1.2（含"真模型 3 章验证放行后发版"）；②追加=D2/D4 修复、QC 回归集+夹具库、过夜 20 章挂机复跑）。计划 `docs/plans/2026-11-13-inkforge-0.1.2.md` 经 decision-critic 评议（必改项 M1-M9，其中基线口径一条为 [HIGH_RISK_OBJECTION]，主模型全部采纳消解）后，decision-proxy 按四门对四项待决点代拍板。

**裁决内容：**
1. **D1 采纳路线一**：`renderQc`→`renderQcTask` 协议投递接线 + 解析器最小加固（围栏/全角冒号/杂质分值）+ 真模型 replay 夹具过门；过门不达标再叠路线二；路线三（切 JSON）违 DEC-2026-1111-01 第 2 条子项（分隔符纯文本协议，理由=iq3_xxs JSON 遵循不可靠，decision-log.md:13）+ config.ts:119 supportsJsonSchema=false，属架构级 owner 保留，本轮不采；路线 2.5（Anthropic tool_use）登记为 0.2 候选。闭合判据以 critic M4 修订版为准（3 份 good 语料合计 ≥1 条 quote⊆draft 合法 finding），未落地则本裁决基础失效须重入。
2. **D2 采纳执行顺序**：T-A→T-B→T-D1→T-C1→T-C2→T-C3→T-D2→T-E→T-F→T-H 三章早门→T-G 打包装机→T-H 20 章过夜→T-I 存证与 push；发版门=早门三判据加固版 + T-F 全绿 + T-G 装机目验过；20 章不达标→不发版、不撤本机、0.1.1 保持线上最新。
3. **D4 采纳 INSTALLERICON 空置推迟 0.2**：影响面仅 setup.exe/uninstall.exe 文件图标走 NSIS 默认（nsi:42/:45 空置、:147 条件生效）；ARP DisplayIcon（:5262）/桌面/开始菜单均随 exe 内嵌新图标；本轮 .nsi 禁改不变。观察项入账：nsi 模板 :37 `!define VERSION "0.1.0"` 冻结（0.1.1 构建产物 target/…/installer.nsi:37 同值）→ 0.1.2 安装包 ARP DisplayVersion 将显示 0.1.0，记入发版已知债务，T-G 记录实测值不阻断。
4. **D3 拒裁挂回 owner** [OUT-OF-SCOPE]+[MATERIAL_CONFLICT]：owner「发 0.1.2」是否覆盖 git tag + GitHub Release 上载存在歧义，且与计划 T-I 原有"打 tag 前 owner 放行"前置门自相矛盾、缺 critic/planner 表态。临时推进：commit/push/发版存证照走，tag 与 `gh release create` 挂起，安装包留本机。

**一致推荐名单：** D1=planner（推荐路线一）+critic（有条件支持，M4 已闭环）+主模型；D2=三方一致；D4=planner（本轮不动）+critic（影响面核实无异议）+主模型；D3 仅主模型单方认定，无一致性。

**风险与驳回回滚清单：** owner 驳回 D1→revert T-C1/T-C2 提交（夹具可留），成本 1 次 revert；驳回 D2→剩余卡重排，已提交不回滚；驳回 D4→补两行 define+重打包≈1 次 tauri build；tag/Release 未创建，全程无不可逆。

**owner 驳回/放行方式：** 任何后续表态即覆盖本裁决触发复议。D3 需 owner 逐字回答四问：①早门+T-F+T-G 通过后是否授权创建 tag v0.1.2 并 gh release 上载安装包；②或 Release 页只挂 notes+S码不上载安装包；③20 章复跑不达标时 Release 是否同样不发、只交晨检报告；④是否授权按①答复改写计划 T-I 前置门行。

## DEC-2026-1113-02 [OWNER] 新发版阻塞项：安装版纯 GUI（无 CMD 框）+ D3 部分答复（2026-11-13 10:50 前后）

**背景：** owner 上线后对 D3 四问当面答复，并新增一项发版阻塞需求；同时确认桌面快捷方式即全新安装的实机 0.1.2（图标显示层问题定性不受影响）。

**裁决内容（owner 亲决，覆盖 DEC-2026-1113-01/D3 挂起状态）：**
1. **新阻塞项**：owner 实测安装版启动带 CMD 控制台框，要求打包版本为纯桌面 GUI。主审已定位根因（`apps/desktop/src-tauri/src/main.rs` 无 `windows_subsystem` 属性，release 为 console 子系统），裁卡 `docs/design/2026-11-13-card-cmdfix.md` 修复+重打包+PE 子系统回归脚本（红→绿）。**修复合入并重装冒烟通过前，tag/Release 一律不做**——本项优先级高于 T-H 20 章段结论。
2. **四问③答复=同样不发版**：20 章晨检不达标（done<18/20、failed 未恢复、needs_human>2 任一）→ 维持 DEC-2026-1113-01/D2 口径，0.1.1 线上最新，tag/Release 均不做。
3. **四问④答复=授权改写**：计划 T-I 前置门行按本轮答复改写（新增纯 GUI 阻塞门 + 不达标不发门）。
4. **四问①②未决**（owner 以阻塞项替代作答）：待 CMD 修复合入+20 章晨检达标后再次呈请 owner 表态 tag/Release 形态。
5. **图标显示层降级存证**：exe 内嵌新图标三重程序化证据（ExtractAssociatedIcon 取出新设计/lnk→exe 链/早期 8/8 目验），本机 shell 缓存三连刷新（删缓存+重启 explorer/ie4uinit/lnk touch）均未生效，按交接既定口径走降级存证入发版文档，实机目验挂 owner。

**回滚：** 卡 cmdfix 为 1 行属性+1 回归脚本，revert 成本≈1 次构建；tag/Release 仍未创建，无不可逆操作。

## DEC-2026-1113-03 [OWNER] 0.2 立项：全量六项、与 0.1.2 收口混跑（2026-11-13）

**裁决内容（owner 亲决）：**
1. 0.2 纳入全部六项：入口 A、风格蒸馏、GUI 页面、DB 迁移、D4 残留模板系收敛、INSTALLERICON/ARP 版本债务（含 replay 语料扩充、recovery flake 修复）。
2. 节奏=直接混跑：0.2 代码卡即时开工落盘，与 0.1.2 存证 commit 同批 push，不等 T-I。
3. 约束沿用：同工作树 ≤1 卡串行（晨检卡到来时 0.2 卡须已收口或排队）；挂机 run 期间禁重启 server/worker；0.1.2 发版门与 tag/Release 挂起条款不受影响。

**流程：** code-planner 出计划草案 → decision-critic 评议 → owner 拍板 → 按计划拆卡。

## DEC-2026-1113-04 [OWNER] 架构选型裁决：留栈+折中吸收 SubTrans，换栈设触发门（2026-11-13）

**背景：** owner 提议整体切换 Python+WebView2+CLI（借鉴 I:\SubTrans）。两份 code-reader 调研（docs/design/research-0.2-subtrans-reference.md / research-0.2-port-surface.md）+ decision-critic 评议（[HIGH_RISK_OBJECTION]：移植实测 140-240 人时、9,764 行 NSIS 禁C 语义重做、测试 oracle 双变量缺陷、跨语言 DTO 长期税、GUI 收益≈0）后，owner 采纳「留栈+折中」并令 0.2 草案入库执行。

**裁决内容：**
1. **留栈**：Tauri+Fastify+TS 维持，0.2 十四卡草案（docs/plans/2026-11-13-inkforge-0.2-draft.md）入库执行；critic 0.2 评议必改项消解后拆卡。
2. **折中吸收（不换语言）**：M2=新增 CLI 卡（apps/server CLI 入口 cli.mjs+.cmd 启动器，复用 staged node.exe，顺手闭合 DEC-2026-1112-02 安装包无 CLI 限制）；M3=UI token/三栏独立卡组（SubTrans style.css token → Tailwind @theme 映射表+单页试点先行，禁止与栈变更捆绑）；M4=若 owner 要 Python 手感，tools/ 薄客户端（httpx 打 REST）另议另立。
3. **M7 架构红线**：独立 worker 子进程+DB 租约不得降级为进程内 asyncio（DEC-2026-1111-01 第 3 条前提）。
4. **换栈触发门（M5，此后按门不按感觉重议）**：满足其一才重启评估——①0.2.0 发版后连续 2 周日常使用无 P1；②出现 Python 独有能力需求（具体用例）；③Node 原生依赖维护实测 >2h/月 连续 3 个月；④owner 实测无法独立维护 TS（连续 3 次缺陷修复需外部介入）。评估形式=≤3 天单纵切 spike（DB+迁移+蒸馏 CLI+L0 双跑 diff）出实测工时报告。
5. 0.1.2 发版门与 DEC-2026-1113-02 三门前置不受影响；20 章挂机照跑。

**驳回回滚：** owner 日后按触发门重启换栈→spike 数据在案，成本≈3 天；本裁决无不可逆操作。

## DEC-2026-1113-05 [OWNER/主模型] 0.2 计划 v1 评议回应与 v2 修订令（2026-11-13）

**背景：** 0.2 草案 v1 经 decision-critic 评议=有条件通过，[HIGH_RISK_OBJECTION]×2（HR-1 发版物证保护、HR-2 D4 收敛逻辑与 F5 实证冲突）+M1-M15。

**裁决：**
1. HR-1/HR-2 均**采纳**（主模型回应，无 [PRESSURE-OVERRIDE]）。HR-1 即时动作已执行：0.1.2 新候选（CMD 修复后重建）S码=6e3dfd4b4c64358cc6569688b47e0e5fcf152344fce7420dfcc4867957f0af，副本 data/artifacts/0.1.2-rc-6e3dfd4b.exe（gitignore），旧交接文档 S码 88308e14… 作废。
2. owner 拍板：v0.1.2 tag **仅作里程碑标记**（不承诺从 tag 复现安装包，物证以 S码+副本为准，M2 按此落）。
3. owner 拍板：入口 A 导入章**加「可选摘要」卡**（手动触发单章 summarize，非自动）。
4. 原 planner 修订草案为 v2：M1-M15 全落 + CLI 卡/UI token 试点卡占位（DEC-2026-1113-04 M2/M3）+ 测试增量链重算。v2 出来后主审复核必改项覆盖再呈 owner 终审拆卡。

## DEC-2026-1113-06 [OWNER] push 节奏：任务结束后统一 push（2026-11-13）

晨检门② FAIL（1 done+19 needs_human）后 owner 拍板：不发版、tag/Release 均不做；本地 commit 照常累积，**全部任务结束后一次性统一 push**（push 前仍走 code-review+提交三查，push 后 ls-remote 复核）。T-I 发版存证相应降级为「不发版说明+已知债务与晨检引用」随收口批提交。

## DEC-2026-1113-07 [OWNER] 本会话执行模式与目标指令：不外派、立项功能全落地（2026-11-13）

**裁决内容（owner 本会话明示）：**
1. **执行模式**：本会话任务由主模型独自完成，不外派（同 DEC-2026-1111-04 第 2 条口径，豁免 dispatch-discipline 派卡流程）；验收链/提交纪律/verification-before-completion 仍有效。
2. **目标指令**：项目继续推进，**直到项目立项时的功能全部落地实现**（docs/intent/novel-pipeline.md 全项）。据此：0.2 计划收尾（T05/T15 + N-CLI 视窗口）照走；web 四 TAB 壳计划（docs/plans/2026-11-13-web-four-tab-shell.md）执行；**入口 B 生成模式（预设世界观/角色卡 → 蓝图 → 全新生成）纳入本期实现**——覆盖四 TAB 计划第二节待确认项 1 的「本期只交付占位」，T-02 占位页照计划落地后由入口 B 计划升级为真实向导。
3. **事实锚定**：实测基线 shared 2 / web 14 / server 173 = 189 全绿（lint/typecheck 同绿）；生产库 user_version=3（0.2-T02b 实迁已完成）；挂机 run `1dd814ed` 终态 done（M4 worker 落盘守卫解除）；Strata 端点 HTTP:000 离线 → 0.2-T05 replay 语料卡挂起待窗口（浮动卡属性，不阻塞功能交付）。
4. **T14 装机态动作维持待 owner 表态**：卸芽+回装 0.1.2 物证（incident-0.2-t14-arp-hijack.md 待决项）未经 owner 不执行；本指令不构成对该项的授权。

## DEC-2026-1114-01 [主模型] 入口 B 生成模式方案定案与四 TAB 壳收口（2026-11-14）

**背景：** owner 指令（DEC-2026-1113-07）下四 TAB 壳 T-01..T-07 全部完成收口（验证链全绿 194、GUI 黑盒 7 项过、commit 至 07b46db）；入口 B 为立项功能最后一项缺口，按指令授权实施，方案由主模型自定并归档（不外派模式，无 critic 评议轮）。

**裁决内容：**
1. **方案按 docs/plans/2026-11-14-entry-b-generate-mode.md 执行**：全书蓝图 = 行协议分块（`# 章号` + 块内 GOAL/BEATS/HOOK），一次 planner 调用产出；禁 JSON（DEC-2026-1111-01 第 2 条）；世界观直存 books.description 零迁移；绑定 UI 延续四 TAB D5 留书详情；生成复用 generate 管线。
2. **mock 态 outline-suggest 必然 502**（mock summarize 文样非蓝图协议，0.2 R7 同源）：GUI 验收以「502 显性暴露 + 手填兜底可用」为准；真模型验证并入 Strata 在线窗口。
3. **测试账本**：194 → 200（server +5、web +1），每 commit 点只增不减。
4. **版本冻结 0.1.2 不变**（入口 B 属 0.2 功能补全轮范围）。

**回滚：** 全部为新增文件/新增 key/页面重写，revert 三 commit 即净回退，无数据迁移无不可逆。

## DEC-2026-1114-02 [OWNER/主模型] Strata 唤醒口径修正与真模型门一开跑（2026-11-14）

**owner 指正：** Strata 可直接加载唤醒，不存在"离线"——此前 HTTP:000 系首请求含模型加载（实测首请求 84.9s），20s 探针超时被误判为离线。挂起清单第 1 项（T05）与真模型冒烟的环境前提就此解除。

**事实登记（真模型冒烟全 PASS，副本实例 8790 / data/smoke-1114 / mock=false）：**
1. 入口 B outline-suggest（chapterCount=3）→ HTTP 200 / 25.1s，三章蓝图语义连贯贴题，行协议解析零 error（iq3_xxs 对 GOAL/BEATS/HOOK 遵循良好，R2 风险降级）。
2. 入口 A blueprint-suggest（chapterNo=4，前接 3 章 original 文）→ HTTP 200 / 13.1s，蓝图衔接前文场景。
3. 冒烟实例已清理；挂机复跑已启动：bookId 7445327d（挂机-试炼之路）→ runId **0423945b**（20 章 generate，8787 生产服务 worker），首章已推进至 qc 步。晨检与 T05 语料采集（chapters 1/16/20）候 run 终态执行。
4. 纪律生效中：挂机期间禁重启 8787/worker；桌面应用勿开启（抢 8787 端口）。

## DEC-2026-1114-03 [主模型] 世界观/人物卡/剧情大纲功能扩展方案定案（2026-11-14）

**背景：** owner 指令「添加世界观、人物卡、剧情大纲等功能」；本会话延续不外派模式，方案主模型自定归档（同 DEC-2026-1114-01 先例，无 critic 评议轮）。

**裁决内容：**
1. **方案按 docs/plans/2026-11-14-worldview-characters-outline.md 执行**：人物卡复用既有 characters 表（UNIQUE(book_id,name)+character_states 联动，createBook 已收 characters 入参）零新表；剧情大纲=books.outline 新列（migration 0004，user_version 3→4）；世界观维持 books.description 直存。注入面=draft 新增可选 stable characters 槽（worldview 之后）+ outline-suggest 新增 characters/outline 两槽；rewrite/blueprint-suggest 本轮不动（范围控制）。伏笔手动 CRUD 为「等功能」候选，明确不在本轮。
2. **测试账本 200→211**（server +9、web +2），每 commit 点只增不减。
3. **GUI 黑盒沿用 8789+临时 data 隔离**；8787 生产态零触碰（0423945b 已终态 done，挂机纪律解除）。

## DEC-2026-1114-04 [OWNER] 装机四答：卸两装一/英文名 inkforge/升 0.2.0/暂不登录（2026-11-14）

**背景：** owner 确认桌面安装版过时（两安装位 web 资源均为 11-12 旧构建）并亲答四问（AskUserQuestion 直答）。

**裁决内容（owner 亲决）：**
1. **桌面版**：两个旧安装（D:\墨炉、D:\墨炉0.2芽）**都卸载，只安装一个新的**；**安装后名称改英文 inkforge**（与项目一致）→ 覆盖 incident-0.2-t14-arp-hijack 原「卸芽+回装 0.1.2 物证」待决项（物证副本 0.1.2-rc-6e3dfd4b.exe 与 S 码存档不动）。
2. **芽目录**：卸载（清被劫持的共享 ARP 键）。
3. **版本号**：**升 0.2.0**（tauri.conf version 0.1.2→0.2.0，覆盖 DEC-2026-1114-01 冻结口径；tag/Release 仍不发，DEC-2026-1113-01/02 发版门维持）。
4. **登录模块**：**暂不需要**（维持本地物理隔离；owner 提出的 GUI 登录诉求以此口径了结，功能开发聚焦世界观/人物卡/剧情大纲）。
5. **productName 墨炉→inkforge** 随 T13 stamp 链生效（UNINSTKEY=inkforge 独立，根除 ARP 键冲突根因；窗口标题暂不动）。

**回滚：** 卸载/重装为装机态动作，安装包可随时重建；代码侧为新增文件/新增键/页面重写，revert 可净回退，无数据迁移不可逆项（生产库 0004 迁移幂等顺序推进）。

## DEC-2026-1114-05 [主模型] WCO 功能收口 + 0.2.0 装机落地 + NSIS 模板快照根因（2026-11-14/15）

**事实登记（验证链）：**
1. 功能全绿：shared 2 / web 22 / server 187 = **211**（账本 200→211 精确命中）；lint/typecheck/build 全绿；GUI 黑盒目验全 PASS（docs/baseline/gui-verification-0.2-wco.md），目验抓出真 bug `deleteCharacter` 空 body 400（Fastify FST_ERR_CTP_EMPTY_JSON_BODY）并修复复验。
2. code-review 两轴（不外派模式，主模型亲审，基准 origin/master=81820f0，41 文件 +1088/-45）：Standards——无硬违规； judgement 项 3 条登记为已知小额债务：①POST/PUT 人物卡重名并发窗口可 500（UNIQUE 兜底，单机低险）；②renderCharacterCards 与 settingPreview 跨端扁平化逻辑重复（可上收 shared）；③settingRawText 命名与其「展平预览」语义略偏。Spec——计划全项交付，无 scope creep（装机三答为 owner 亲决新增）。
3. **0.2.0 装机落地（owner 四答 DEC-2026-1114-04 执行）**：两旧安装卸载（预检无用户数据）→ 新装 D:\inkforge → ARP 键 inkforge/0.2.0 → 冒烟全 PASS（health 0.2.0、旧库 user_version 2→4 自动迁移、outline 字段在场）。物证 SHA256=8c0231f7…（docs/release/0.2.0-local-build.md）。
4. **NSIS 模板快照根因（incident-0.2-t14 F6 闭环）**：自定义模板=整份生成的安装脚本快照，资源 File 清单与 defines 均为字面量，tauri 不重生成——新增迁移文件须手工补 File/Delete 两段；本次模板直改 defines（inkforge/0.2.0）+ 补 0003/0004 装卸行。教训入 docs/release/0.2.0-local-build.md 台账候选。
5. tag/Release 仍不发（0.2 发布门未过）；0.1.2-rc 物证（S码 6e3dfd4b）不受影响。

**回滚：** 模板/ conf 变更 revert 即净回退；装机态可随时以物证安装包重装。

## DEC-2026-1115-01 [OWNER 指令/主模型] 删书模块交付 + 蒸馏与 UI 两讨论稿入库（2026-11-15）

**背景：** owner 三点指令：①无删书模块；②蒸馏模组太简单，借鉴之前讨论过的项目（= SubTrans，DEC-2026-1113-04 源码级参考先例）；③UI 古旧，参考 SubTrans 设计语言并讨论。执行模式延续不外派（同 DEC-2026-1113-07 口径），除讨论外全部主模型亲做。

**事实登记（删书模块，已交付）：**
1. server：`DELETE /api/books/:bookId`（books.ts deleteBook 事务按依赖序清空 11 表——外键无级联；活动 run 409 拒删）+ web 书架两步确认删除；回归账本 211→215（server +3 / web +1），lint/typecheck 全绿。
2. 验证链抓出**遗留失败一例**：app.test.ts health 断言 0.1.2（a9d556e 版本升漏改），已修复（792af17）。
3. GUI 黑盒目验全 PASS（8789 隔离四件套 + puppeteer 真操作，零 console 错误）：docs/baseline/gui-verification-0.2-booksdel.md。首跑目验脚本定位器缺陷（多行书架全局首个匹配误命中他行）修正后重跑，应用侧零缺陷；已顺带反向佐证删除流程完整可用。
4. 环境事故：8789 被上会话遗留 0.1.2 实例（11-14 WCO 目验残留）以幻象监听占用，终止后重起；隔离清理须含 index.ts 自动拉起的 worker 子进程（M7 架构红线行为符合预期）。
5. 登记小额债务：删前存在性检查与 409 检查均非原子（单机单 worker 低险）；backups/ 快照不随删书清除（append-only 保留，可恢复性设计）。

**讨论开启（两稿入库，待 owner 拍板）：**
1. 蒸馏改进：docs/design/2026-11-15-discuss-distill-upgrade.md（借鉴 SubTrans 设置模式四批次：模板可编辑/自评接线补 F2/术语表/批量校对）。
2. UI 改造：docs/design/2026-11-15-discuss-ui-subtrans-style.md（平移 SubTrans 设计语言，承接 DEC-2026-1113-04 M3 未执行卡组；T-U1 token+rail 壳+书架试点先行）。

## DEC-2026-1115-02 [OWNER 指令/主模型] 立项 GitHub 项目公开文档二次实读：蒸馏稿增补 + 全流程对标稿入库（2026-11-15）

**背景：** owner 补充指令：①蒸馏功能还可参考立项时讨论过的 GitHub 项目；②写书/续写全流程也参考之。指即书童 Pagekin 与 MirrorNovel（DEC-2026-1111-01 clean-room 参考对）。

**事实登记：**
1. **clean-room 维持**：本轮 WebFetch 仅读两仓库公开 README（产品行为层），未触源码/提示词/schema/UI 文案；参考记录已追加 third-party-references.md（2026-11-15 行 ×2）。
2. **蒸馏稿增补**（2026-11-15-discuss-distill-upgrade.md）：并入 MirrorNovel 蒸馏设计（均匀 ≤20 段采样覆盖首/中/尾、七维档案、风格六轴、persona 快照、产物预览编辑确认门、注入 3×240 字）与 Pagekin 拆解仿写（结构+文风+蓝图反推→仿写约束）；**采样层整体缺席被定性为"太简单"的技术根因**（当前实现粘贴全文一次投喂）；批次重排为：一=采样+结构化档案+确认门、二=模板/参数+自评补 F2+抄用检测、三=persona 快照+版本视图、四=术语表+三阶段批量校对；拆解仿写列 0.3 候选。
3. **全流程对标稿入库**（2026-11-15-discuss-full-pipeline-benchmark.md）：逐阶段对照结论——inkforge 运行时骨架强于两家参照，差距集中四块：蓝图层级（单层 vs MirrorNovel 三级滚动卡）、人机协作层（全自动 vs Pagekin 审稿勾选/修稿差异确认）、设定维度（无题材标签）、连续性 UI（表在而无界面）；可平移项九件按投入产出排序，分四流程批次；明确不平移清单（MongoDB 形态/知识库向量检索/Skill 包机制）。

**待 owner 拍板：** 蒸馏批次范围与确认门取舍；产品路线（全自动为主 vs 人机协作为主）；三级蓝图是否立项；流程批次一小件先行与否；.epub 依赖；lucide-react 与 UI 范围（承接 1115-01 讨论问项）。

## DEC-2026-1115-03 [OWNER 授权/主模型代拍板→已驳回] UI/蒸馏/全流程讨论定案（2026-11-15）

> **[2026-11-15 owner 驳回]** owner 明示「待拍板事项先由我做决策再继续」——本条『主模型代拍板』授权被收回，下方全部 13 项裁决**恢复待 owner 拍板状态，不作为执行依据**；正文仅作代拍板草案存档，供 owner 逐项参考表态。计划文档 docs/plans/2026-11-15-decided-batches.md 同步降级为技术底稿（T-D1..U1 技术设计仍为候选方案，范围以 owner 拍板为准）。实施未动工（无代码改动）。

**背景：** owner 对 1115-01/02 两稿的全部待决项明示「进行拍板」——原解读为主模型亲持定案授权（不外派模式，无 critic 轮，同 DEC-2026-1114-01/03 先例）；owner 随即收回，本条降级存档。

**裁决内容：**

*UI（承接 1115-01 四问）：*
1. 范围=T-U1 试点先行（token @theme 映射 + rail 壳 + 书架页升级），目验后 owner 看实效果再定 T-U2/U3——M3 红线"单页先行"依归；
2. 引入 lucide-react（tree-shakable，与 SubTrans Lucide 同源风格）；
3. 双主题本轮不做（2026-11-12 黑底黑字缺陷后钉浅色为教训产物；T-U4 另立项）；
4. rail 品牌块「墨炉 inkforge」双行（窗口标题不动，DEC-2026-1114-04）。

*蒸馏（承接 1115-02 五问）：*
5. 范围=批次一+二（采样器+结构化档案+确认门；模板落库+高级参数+自评补 F2+抄用检测），批次三/四顺延；
6. 档案维度=七维字段+风格六轴全量，行协议分隔符格式（禁 JSON，DEC-2026-1111-01 第 2 条红线）；
7. **确认门采纳**：蒸馏→预览编辑→确认入库三步（MirrorNovel 式）——不可变档案入库后不改，入库前是唯一低成本修正点；HTTP distill 改为纯分析不入库（draft 返回前端），显式 create 才入库；CLI 保持 analyze+save 直通；
8. 抄用检测（与样本连续 15 字重合 L0 finding）随批次二落地；
9. Pagekin 拆解仿写登记 0.3 候选。

*全流程（承接 1115-02 四问）：*
10. **产品路线维持全自动挂机为主+人工介入可选**——立项核心需求即无人值守 20 章（DEC-2026-1111-01），运行时骨架是最强资产；Pagekin 式人审作为可选层叠加，不推翻主路线；
11. 三级蓝图/滚动执行卡登记 0.3 候选，本轮不立项（协议改造+迁移+GUI 全链，应在 0.2 发版门过后凭使用反馈立项）；
12. 流程批次一三小件先行开工：段落级四操作（续写/润色/扩写/改对话，纯 web 预设复用 rewrite 管线）、伏笔手动 CRUD（表已在，补 API+详情页 UI）、导出格式扩展（分章 md/TXT）；
13. .epub 本轮不做（依赖引入待议），.md/.txt 导入维持现状。

**实施顺序：** 蒸馏批次一 → 蒸馏批次二 → 流程批次一 → UI T-U1（壳层改动放最后统一目验，避免中途改壳重复目验）。计划：docs/plans/2026-11-15-decided-batches.md。

**回滚：** 每块独立 commit 净回退；无不可逆项（无新迁移——蒸馏结构化档案复用 rules_json 字段，零 DDL）。

## DEC-2026-1115-04 [OWNER 亲决] UI/蒸馏/全流程 13 项终审拍板（2026-11-15）

**背景：** owner 对 1115-01/02 待决项以选项形式亲决（AskUserQuestion 四轮逐项直答），覆盖 DEC-2026-1115-03 被驳回草案。**本条为现行有效裁决。**

**裁决内容（owner 亲决，★=与主模型推荐不同）：**

*UI：*
1. 范围=**T-U1+U2+U3 三卡一次排期**★（token+rail+书架 / 详情 aside+控制台+chip 条 / 全页扫尾；非单卡试点）
2. 图标=引入 lucide-react
3. 双主题=本轮不做（T-U4 另立项）
4. rail 品牌块=**仅「inkforge」**★（非双行）

*蒸馏：*
5. 范围=**全四批**★（一：分析输入升级+七维六轴档案+确认门；二：模板落库+参数+自评补 QC 链+抄用检测接线；三：persona 快照+版本视图；四：术语表+三阶段批量校对）
6. 档案维度=七维+六轴全量
7. 确认门=要（蒸馏→预览编辑→确认入库）
8. 抄用检测=接线启用（l0 plagiarism_ngram 已在，补 generate 模式 referenceTexts 传参）

*全流程：*
9. Pagekin 拆解仿写=**纳入本轮**★（结构拆解+文风提取+蓝图反推→仿写约束档案，绑定书注入 planner）
10. 产品路线=全自动挂机为主+人工介入可选
11. 三级蓝图/滚动执行卡=**本轮立项**★（MirrorNovel 式卷→阶段→滚动卡，动 planner 协议+迁移+GUI 全链）
12. 流程批次一三小件=先行开工（段落四操作/伏笔 CRUD/导出格式）
13. .epub=不做

**实施顺序（owner 选定「协议先行」）：** ①协议双件（三级蓝图+拆解仿写，数据模型/协议先行）→ ②蒸馏四批 → ③三小件 → ④UI 三卡收尾统一目验。

**风险登记（主模型注）：** 三级蓝图与拆解仿写均为 schema+协议级改造（migration 0005/0006、runs.mode 扩展需表重建、planner 行协议扩展）；本会话不外派无 critic 轮，设计风险由主模型亲担并在计划文档钉死关键决策；owner 可随时按决策日志驳回。

**计划：** docs/plans/2026-11-15-decided-batches.md 按 04 修订为 v2（全范围+四阶段序）。

## DEC-2026-1115-05 [OWNER] push 放行 + 发版形态①②拍板 + lessons 补登记令（2026-11-15）

**背景：** 计划 v2 四阶段收口后进度盘点，owner 对三项待决以 AskUserQuestion 直答。

**裁决内容（owner 亲决）：**

1. **push 放行**：本地领先 origin/master 的 11 个提交（901dd2c..af7576e）当场推送（91cdd8d..af7576e，ls-remote 复核一致；DEC-2026-1113-06「任务结束后统一 push」口径执行，push 前远程核对无分叉）。
2. **发版形态四问①②就此了结：tag+Release 上载安装包**（★非「仅 notes+S 码」）——GitHub Release 正文附安装包上载、tag 指向发布提交。0.2 发布门（20 章晨检等）未达标前不实际发出，本轮只定形态；达标后按此形态呈请执行，发版门精神延续。
3. **lessons 补登记令**：上轮完成通知披露但未走 config-write 协议的四条教训当场补登记——L-20261115-01..04（GUI 目验前时机，轻量入清单：无状态 stub/幽灵实例甄别/stub 兜底 Array.isArray 防御/stable 槽进 system）；顺带修复上轮悬挂双射三笔（L-20261110-01/L-20261114-01/L-20261114-02 补 ✓ 状态行，UN 8→5）。

**执行留痕：** 打点 C-20261115-1518 在先；一体命令 HARD=0 BACKUP-BASELINE-REFRESHED（锚点 20261115-1523 lines=134）+只读检查复跑 HARD=0；memory release012-owner-gates 同步刷新。登记口径勘正（code-reader 勘探实证）：「stable 槽」=hardRules/worldview/characters/styleRules 四固定槽进 system（fewShot/renderStyleBlock 属 volatile 走 user）；「Array.isArray」=web 侧 React Query fetch stub 兜底防御（非 server 解析层）。

## DEC-2026-1116-01 [OWNER] 四反馈方案裁决——critic 四异议采纳 + owner 四问答复（2026-11-16）

**背景：** owner 四条反馈（按钮不统一无底框/蒸馏效果太差/多版本无法删除/评分不知是否合意不知在哪调参）→ R1/R2 只读调研卡实证：①ui.tsx 无 Button 组件、全站 65 处裸按钮、16 处无边框无底色；②七维六轴产出落库但从未进生成上下文（chapter.ts 只取 rulesText/terms、fewShot 首参空串）、full 整章重写不传风格槽、六轴不参与 QC；③chapter_versions/style_profiles API+UI 均无删除通路，版本列表 SELECT * 连全文读；④阈值全硬编码（scoreThreshold 8.0 等），全 UI 唯一分数露点=版本 chip overall，无锚点无解释。→ 草案 33395f9 → decision-critic 四条 [HIGH_RISK_OBJECTION]+targetChars [MATERIAL_CONFLICT]，关键断言主审复核成立（线性父子链致叶子规则删不动/run 前快照不含本 run 版本/resume 用 getVersion!/runs.book_id NOT NULL/config.quality.targetChars 无消费方）。

**主模型裁定（异议回应，全部采纳）：** D1 删除机制重定（见 owner①）；风格档案删除语义=有绑定拒绝；⑨多选绑定移出本批另立 0.3 设计稿（合并语义/快照结构/drift 基准三题先决）；④蒸馏后台化改独立 distill_jobs 表+轮询（不塞 runs 状态机、不堵 worker 并发=1 生成）；targetChars 全局旋钮取消（settings 只留 scoreThreshold，maxRounds 去开跑入口 ≤3，OVERALL 锚点与阈值校准同批=D3）；批一修正=独立 styleDims 槽（预算 600 字，8k 档=0 注明）+六轴渲染语义句不裸注数字+targeted 重写也补 styleRules 精简槽+fewShot 空规则头一行修随批一；效果验收门=确定性装配测试+owner 盲评（qc-replay 语料只验解析不作效果门）；⑥档案删除去重归 D1；⑤重蒸前置 style_sources 原文留存。

**owner 亲决（AskUserQuestion 四问）：** ①章节版本=**硬删+删前快照+墓碑**（事务：backupBook 快照独立命名 `-predelete-` 保留 3 → 墓碑表（不存 content）→ 子版本 parent 置 NULL → 删行；拦截 current + queued/running/paused 的 output_version_id 引用；DTO 补 currentVersionId、Reader 回退、DiffPage 配对、报表墓碑显示同卡）；②风格档案=**有绑定拒绝删**（409+绑定书列表）；③按钮归一=**立即先行**（代价登记：后续功能卡对已替换页面 GUI 复验）；④文风示例=**全局默认关+逐书开关**（books.style_fewshot_on DEFAULT 0，存量绑定书一并关，owner 接受存量输出变化）。主模型随案钉设计细节一条（owner 可驳回）：④开关仅控注入，抄用检测 referenceTexts 恒取绑定样本，硬检查不随开关关闭。缓议默认通过：⑨设计稿+批三（.epub/persona 模板/仿写预览可编辑）→0.3；B1 盲评门。

**执行留痕：** 调研卡 1ba858c；R1 报告 fc27044；R2 报告 c62230a；Button 规范 fed8d00（SubTrans 四变体+65 处映射表实证）；计划草案 33395f9（已标取代）；计划 v2 31456fe+终拍板段与本日志同提交。计划真值=docs/plans/2026-11-16-four-feedbacks.md（code-planner 产出，writing-plans 粒度，owner 审后按 dispatch-discipline 派卡）。

## DEC-2026-1116-02 [OWNER] 四反馈执行轮收口——测试分工改口径、free 链兜底亲执与规格勘正集（2026-11-16）

**owner 新口径（执行中亲述，原话）：** 「项目不生成盲评材料进行测试，所有的测试都由我做真实测试，你只要做跑通测试即可。」

**释义与落地（修订 DEC-2026-1116-01 的效果验收门）：** agent ①不再生成盲评材料（已备的 v1/v2 材料仅在 temp 存档，不再生产、不作验收门）；②不再做自动化 GUI 黑盒目验（puppeteer 隔离栈/截图全停）；③每卡仍跑完整验证链硬序（typecheck→lint→定向→全仓→真服务冒烟→安全比基线，基线只增不减）；④提交信息 GUI 行统一写「未验证（owner 真实测试）」；⑤GUI/效果类验收权归 owner 本人。已入项目记忆 owner-real-testing-division。

**执行账：** Task0–Task11A 全部落卡收口。提交链：T9B=af4388f、T10A=21b70c6、T10B=54f996f、T11A=65b0f85（卡面 d40a634/d3ac9d7/27ccef0/57b700）；测试基线 296→319→324→329→333→338 只增不减；真服务冒烟均含跨进程持久/重启置 failed 等关键项；生产库与 backups/ 全程零接触（mtime 12:51 未变）。free 链 19 连 CHAIN_EXHAUSTED（14:00–18:41，三模型全 RATE_LIMIT，每轮候满 5 分钟未双轮转）：T9B/T10A/T11A 主审兜底亲执；T10B 执行者限流前半交付（client/shared/StyleBindSelect 三处与卡面逐字一致，主审核对采纳后续做）。未完成：Task11B（web 轮询 UI）——新会话按开工提示词执行。

**规格勘正集（执行中钉死，owner 可驳回）：** ①蒸馏 job result 附 `sourceText`（shared DistillStyleDraftDto 可选字段）——重蒸草稿须有整篇原文才能走「确认入库」，否则重蒸闭环断半路；入库侧 `ON CONFLICT(source_hash) DO NOTHING` 保证同 hash 只留一份原文。②DELETE 档案 409 文案改中文「该风格档案已被书绑定，请先解绑再删除」（仓库 409 文案惯例，计划原钉 'profile bound'）。③档案删除/绑定反查走路由内联 SQL（`styles.ts` 不存在，仓库档案投影本就内联于 routes.ts）。④每页一枚「质量轮数」select 统管本页全部生成入口（BookDetailPage 三处、NewBookPage 一处），UI 上限 3 轮。⑤迁移卡面模板固 §1.1 段：user_version 硬编码 7 处+旧库回滚块 DROP（0008 两表，style_sources 带 UNIQUE）。⑥全文 Qc 明细面板按轮 gate/l1 findings/L0 未过项渲染；质检明细仅新 run 版本携带。

**执行留痕：** 打点 C-20261116-2352/2353 在先（LEDGER 追加 L-20261116-02..06 + R-none）；本条目与 65b0f85（T11A）后单独 docs 提交归档；push 未做——本地 ahead origin 约 37 提交，push 前须 code-review（≥3 文件/≥100 行规则）+ owner 点头（沿「任务结束统一 push 需 owner 令」口径）。

## DEC-2026-1117-01 [OWNER] owner 实测七反馈修复拍板——设定统一落点/人物下线专用控件/mock 开关删除（2026-11-17）

**背景：** owner 真实测试 0.2（4b84222 后）实测反馈七条。根因调查（主模型亲勘，systematic-debugging 四阶段）：①文件选择原生 input 零样式（NewBookPage:167）；②导入后直落续写、缺剧情/字数/人物设置（向导第三步=详情页功能子集，targetChars 硬编码 3000 于 NewBookPage:132）；③TXT 导入乱码（readAsText 默认 UTF-8，GBK 全篇 U+FFFD）；④初始「AI 建议蓝图」与书架重入两套设定面板并存（同②根）；⑤蒸馏采样段数/温度裸参数无说明无默认（UI 空≠服务端默认 20/0.3）；⑥设置页 mock 开关无解释（factory.ts mock=假 LLM 全接管）；⑦蒸馏 400 报错为 zod issue 原始 JSON（档案名空串直发+parseBody 未人话化）。

**owner 亲决（AskUserQuestion 三问）：** ①②④设定统一落点=**直进书详情页**——导入成功即 navigate 详情页，向导第三步撤销，AI 建议蓝图/发起续写/字数（targetChars 可编辑）补进详情页蓝图编辑区，设定面板从此一套；「人物下线」=**专用下线控件**（服务端 0009 迁移 characters.offline_from_chapter：NULL=在场、N=第 N 章起下线；写手人物卡槽按章过滤（listActiveCharacters 下线当章即不在场），连续性快照增 [已下线] 防复活行；恢复在场=置 null）；mock 开关=**彻底删除**（设置页开关+GET 回显+PUT 链路全删，mock provider 保留供开发/测试环境变量 INKFORGE_MOCK 启用；owner 配置核查 INKFORGE_MOCK="0" 无遗留风险）。

**主模型随案钉细节（owner 可驳回）：** 蒸馏表单前置校验（空名/样本 <200 字拦截）+采样参数预填服务端默认（20/0.3）+一行人话说明；parseBody 400 人话化（「请求参数不合法：path: message」分号连接，无测试锚定文案，仅断言 400 状态码的既有用例不受影响）；新导向导文案「①建书→②导入原文→③到书详情页设定并发起续写」。

**验证链：** typecheck 全绿；定向（server 六文件 36/36、web 四文件 35/35）；全量 server 269/269 + web 77/77 + shared 2/2（基线 348 只增不减）；lint 零输出；build 冒烟 385.77kB 通过；安全深扫秘密正则零命中+pnpm audit --prod 零漏洞。GUI 未验证（owner 真实测试）。中文码点序教训：JS sort 按 UTF-16 码元（'乙'<'甲'），同毫秒 created_at 顺序无契约——断言用 Set 比对。

## DEC-2026-1117-02 [OWNER] 复测反馈：蒸馏面板文件选择漏改补齐（2026-11-17）

**背景：** owner 复测 349423b 后反馈蒸馏面板「选择文件」仍是原生裸 input（截图 StyleProfilesSection 表单）。根因（systematic-debugging 四阶段）：DEC-2026-1117-01 反馈①「文件选择原生 input 零样式」的修复只落 NewBookPage（虚线底框+回显），全库仅两处 file input，蒸馏面板 StyleProfilesSection 漏改；且该面板仍走 readAsText 无编码探测——同根因③（TXT 乱码）在此面板的第二处漏改。

**处置（沿用 1117-01 已拍板样式，无新拍板）：** 蒸馏面板文件选择对齐 NewBookPage——hidden input+虚线底框 label（虚线框、hover 描边、文件名「xx.txt · 已按 GB18030 解码（N 字）」回显）+decodeTextFile 编码探测（GBK 样本不再乱码）。回归测试先红后绿：GBK 字节→虚线框在场+正确解码回显（镜像 NewBookPage 反馈③用例）。

**验证链：** typecheck 全绿；定向 StyleProfilesSection 16/16 + NewBookPage 5/5；全量 server 269/269 + web 78/78 + shared 2/2（基线 349 只增不减）；lint 零输出；build 冒烟 386.41kB 通过；秘密正则零命中+pnpm audit --prod 零漏洞。GUI 未验证（owner 真实测试）。教训：反馈修复按 grep 全库点位清单逐处销号，不许只修报告里截图那一处（本次 ①③ 各漏一处）。

## DEC-2026-1117-03 [OWNER] 全库体检拍板三卡——章题识别扩展/mock 文件通道收尾/仿写校验（2026-11-17）

**背景：** owner 令全库检查。主模型三层体检（同类点位全库销号+近四提交 diff 审查+核心文件抽查）结论：无新增运行 bug；P2 一处拍板偏差（mock「彻底删除」只删 UI+PUT 链路，settings.ts:14 schema 仍认 INKFORGE_MOCK 且 config.ts:143 文件键覆盖环境变量，本机 config.json 实测残留该键值 '0'——通道在、现值安全）；P3 三项边缘观察。owner 拍板：①拆章识别「（一）/第一章等」修复+测试 ②P2 修复立项开工 ③P3-1 仿写校验随立项做；P3-2（NewBookIdeaPage 收编详情页）方向未拍板仍悬置，P3-3（distill_jobs 行积累）纯观察不动。

**三卡处置（计划真值 docs/plans/2026-11-17-chapter-title-and-mock-cleanup.md，主模型亲执）：** A 章题正则三分支——第X章节回（容忍「第 1 章」空格排版）|数字顿号「一、雪夜」（排顿号复现防「一、二、三」误切）|全/半角括号「（一）雪夜」；显式不支持半角点「1. 雪夜」（误伤「1.5 万」，样本再现再议）；防误判 18 组实证先行。B settingsSchema 删 INKFORGE_MOCK——zod strip 使 config.json 残留键成死数据、writeSettingsFile 下次保存顺带洗掉；env 通道保留（config.ts 不动）。C 仿写表单前置校验（空名/<200 字，文案对齐蒸馏面板）+反推章数 string 态提交钳 [1,50]、非法回退 12。

**验证链：** typecheck 全绿；定向 NewBookPage 9/9 + config 11/11 + ImitationProfilesSection 5/5；全量 server 272/272 + web 85/85 + shared 2/2（基线 359 只增不减）；lint 零输出；build 冒烟 386.79kB；秘密扫描命中均为测试夹具占位值零新增真实凭据+audit 零漏洞。GUI 未验证（owner 真实测试）。

## DEC-2026-1117-04 [OWNER] P3-2 瘦身收编 + 风格多选维度级杂糅 + 续写注入三拍板（2026-11-17）

**背景：** owner 令本会话拍板两项悬置：P3-2 新书流程方向（唯一出处 DEC-2026-1117-03 留悬置，二义=收编撤入口 vs 保留入口补字数）与风格多选杂糅（DEC-2026-1116-01 ⑨ 曾移出本批立 0.3 设计稿，三先决=合并语义/快照结构/drift 基准）。code-reader 两卡调研事实：NewBookIdeaPage（/new 三步向导，入口 App.tsx:34）独有能力=全书一次性 suggestOutline 批量蓝图+逐章采用，targetChars 写死于 NewBookIdeaPage.tsx:89（服务端 chapters.ts:128/134 兜底同值 3000，去写死不改默认行为），详情页对同一章（同一 PUT blueprint API）的编辑已含可改字数（min 500）且另有风格绑定/人物下线/续写/导出/伏笔/运行监控；风格档案=结构化七维文本（节奏/对话/描写/情感基调/写作特点/特色词汇/章节结构）+六轴 0-100 数值+规则+术语+样本（0001_core.sql:40、shared StyleAnalysisDto），books.style_profile_id 单外键+绑定快照，详情页 StyleBindSelect 单选下拉（BookDetailPage.tsx:11-29），注入按槽预算截断（styleDims 600/styleRules 1000/fewShot 1500≈draft prompt 31%，config.ts:99-110），continue 模式完全不注入档案、声线锚定前 3 章现算指标（chapter.ts:183/121），全库无权重/混合预留。

**owner 亲决（AskUserQuestion 三问）：** ①P3-2=**瘦身收编（保留入口缩职责）**——/new 向导保留并重定义为「建书+全书批量蓝图」专用：step2 撤全量 JSON textarea，只留逐章采用/弃用+标题+逐章 targetChars 编辑（默认 3000、min 500，修掉写死点），深度蓝图编辑归详情页独有，重叠从「两个编辑器」缩为「查看 vs 编辑」。②杂糅=**维度级拼装**——风格绑定改多选，七维各自独立勾选来源风格（默认跟随主风格），六轴按各风格实际贡献维度数加权平均（不设独立权重滑条），规则=主风格 rulesText 全量+辅风格去重补充，术语=主风格优先预算内并集，样本=fewShot 预算内按贡献维度数等比取样；构造上零冲突、dims 块长度≈单风格不膨胀。③续写口径=**续写也注入混合风格**——continue prompt=前章声线锚+混合风格块并存，并加一行指令「前文腔调优先，文风档案作质感参照」。

**主模型随案钉细节（owner 可驳回）：** 绑定多选上限 4 档案（1 主+≤3 辅，超出再议）；主风格=勾选中显式指定的一枚，维度下拉选项=主风格+已勾辅风格；快照结构=books.style_snapshot_json 升级为拼装映射（主档案+逐维来源 profileId+平均后六轴+合并规则/术语/取样样本），档案重蒸不自动刷新绑定快照（沿用现行快照语义，需手动重绑）；向导逐章字数随 putBlueprint 落库不新增 API；0.3 设计稿三先决中合并语义/drift 基准就此了结，快照结构按本条钉细节落地。

**执行留痕：** 本条拍板先归档；计划真值=docs/plans/2026-11-17-style-mixing-and-wizard-slim.md（code-planner 产出、writing-plans 粒度，owner 审后按 dispatch-discipline 派卡）；卡提交链与验证链收口时补记。主模型对码复核修 5 处（continue ids 断言/绑定行序/textarea 计数/:296 门保留/dims 来源缺失防御）。decision-proxy 初裁**拒裁缓派**（缺 critic 评议、缺逐 agent 表态、卡面未齐）；补齐后重提——decision-critic 评议总立场「有条件支持」，提 [HIGH_RISK_OBJECTION] 迁移窗口一项+两项 MATERIAL_CONFLICT+若干 MINOR，**主审全部采纳**：SM-02/03 并卡一次提交消 FK 窗口、派发前主审 VACUUM INTO 生产库快照、回填 INSERT OR IGNORE+主行部分唯一索引、merge 算法钉死七处（实际贡献计权/轴 w>0/规则 break 语义/样本顺延循环/id 命名空间 `${profileId}:`/去重/确定性 meta 测）、polish 取消二次轮转改直取、绑定面板挂载时机与初值同步等。主模型钉语义澄清两条（owner 可驳回）：向导 step3「发起生成」保留（导流非编辑面）；主风格零贡献时样本 0 席合意（完成通知知会）。快照冻结粒度以计划 D1 为准（bundle 存 per-profile 内容、合并产物注入时重算并带 mergeVersion=1）——取代本条钉细节原文「平均后六轴+合并规则/术语/取样样本」的字面冻结口径，理由=冻结合并产物会杀死样本逐章轮转。

**执行留痕补记（2026-11-17 批次收口）：** 派卡通道=ZCode Agent code-Executor 后台执行（opencode 外派通道 2026-11-16 整体清除，wrapper 末轮三 free 臂实测全「Free usage limit reached」），串行七卡一次通过全数验收放行：SM-01 a412dd9 / SM-02 并卡(02+03+04) 94e4bb0 / SM-04 07c7873 / SM-05 dfb870b / SM-06 880f334 / SM-07 b9cb8f9 / SM-08 4f317b7；主审验收期修正两件：018cb49（normalizeDimsSource 计划签名拿不到 aux 集合之计划内不自洽→执行者按测试真值消解，主审更正计划与 docblock 表述）、3e49a57（蓝图编辑区用例初值字数同步断言改 waitFor——SM-08 前既有渲染竞态，三发瞬态集中于该用例，修复后 10 连跑零红，断言强度不降）。SM-02 派发前置快照=apps/server/data/backups/inkforge-pre0010-20261117-1514.db（源/快照双侧 integrity ok、uv=9；生产库当时 0 书 0 绑定）。收口验证链（Task-09 亲跑）：typecheck 全 workspace 0 错、lint 零输出、定向各组全绿、全量 server 302+web 89+shared 2=**393**（基线 359 只增不减，与计划预计终账逐项吻合）、web build 389.06kB 冒烟 OK、audit --prod 零新增、逐提交秘密扫描零真实凭据。push：1a1abd1..94e4bb0 已按 owner 令推送（ls-remote 复核✓）；07c7873 起 7 提交（07c7873/018cb49/dfb870b/880f334/b9cb8f9/4f317b7/3e49a57）待 owner 令。验收采信偏差登记七项：①ts 取在事务闭包外（计划字面「事务内」，单值复用意图达成）；②targetChars 公式输入 0→3000 边缘语义（计划逐字公式，UI min500 已拦）；③normalizeDimsSource 实现收窄=仅主合法、merge 按 ids 全集解析（规格语义不变，无生产消费方）；④chapter.test 既有 's1' 断言→endsWith(':s1')（全局约束①命名空间适配授权）；⑤polishBenchmarks 签名扩 book.id（计划签名与「与 chapter 同构」自相矛盾，扩法最小）；⑥auxProfileIds 内部重复 id zod 未拦→落库撞 UNIQUE 出 500——UI 勾选不可触发、纯 API 客户端可达，**是否补 zod 去重规则待 owner 裁**；⑦上述 flake 根因修复。GUI 未验证（owner 真实测试）点位：向导 step2 三件套（标题/字数/只读预览）、绑定面板（勾选上限 4/主风格/七维来源/初值回显/换主重映射/解绑/fewshot 归零提示/chip 多选语义）、continue 注入混合风格与指令行效果、polish 合并术语基准。已知接受项：continue 注入 fewshot 样本但不做抄用检测（既有缺口本次不扩）。

## DEC-2026-1117-05 [主模型代决·owner 可驳回] 融合比例只驱动六轴+样本（取代 1117-04 权重条款）+ 融合成品延后 + 导出澄清 + 辅重复裁 400（2026-11-17）

**背景：** owner 第三轮实测反馈三条（截图=详情页绑定面板）：①风格档案杂乱，应有简化设置、直接设置各占比例不需细化设置；②风格档案仍只能二选一、没有融合（例：想结合两个蒸馏档案的特点一起添加进去）；③「导出 markdown」是什么意思。code-reader 两路调研：现版已多选上限 4（1主+3辅）非二选一，「二选一」观感=七维来源下拉每维单档案+**默认七维全归主→辅权重 0→六轴加权实际只用主档案**（merge.ts:195-203 权重=实际贡献维数、BookDetailPage.tsx:25-27/76 初值与保存均全归主）——此即「没融合」实态根因；导出 markdown=阅读页按钮把**全书**章节分章落盘服务端 data/exports/（非当前章、非浏览器下载、无文案解释，export.ts/routes.ts 返回仅 {files}）。AskUserQuestion 四问（比例形态/融合成品/导出处理/辅重复 id 500）owner 未答、令按最佳判断继续。decision-critic 评议总立场「有条件支持」，D1/D2 各一枚 [HIGH_RISK_OBJECTION]+M1-M7 必改修正项+INFO_GAP（owner 语义/实测版本——已实证截图控件仅存在于 4f317b7 后构建，视为测新版）。

**主模型拍板（对两枚 HIGH_RISK 的回应）：**
- **D1 采纳修正**（M1-M4）：绑定面板加档案比例 weights——**比例只驱动六轴加权平均与样本 3 席最大余数分配**；七维仍显式选来源（默认跟随基准档案），与比例正交；**删除**「按剩余权重自动分配七维」机制（critic：分配顺序/平手/空文本回退无原则，自动分配=新拼装感且显示与实际归属不一致）；主风格更名「基准档案」并注明规则全量+声线锚+画像默认归属归基准；比例标签钉「六轴与范例取样比例」，不承载规则/术语比例化（规则主全量+辅去重 400、术语并集≤10 本轮不动）；**禁 0%**：勾选即 ≥1（输入 0 按 1 处理再归一），整数百分比最大余数归一化保和 100，主保底 1 废除（旧「1」=一维权重与百分比语义不兼容）；新绑定默认比例=勾选档案均分（余数归基准）——直接修掉「辅权重 0」根因。
- **D2 融合成品采纳「延后」**：mergeStyleProfiles 输出是注入投影（样本 3 席/规则 400 字/术语 10 条封顶），直接落成档案出生即有损（样本轮转退化、再融合预算锁死、版本族空 selfScore、重蒸 409 文案误导、删除守卫不覆盖档案引用）；且 owner「融合」语义（绑定级共注入 vs 生成新文风）未确认。待 D1 落地 owner 实测融合感后另批；候选形态优先=融合配方（recipe 引用来源档案 live 重算）＞存全量并集的档案化（后者须另钉 metrics/source_hash/版本/重蒸/删除语义）。
- **D3 导出澄清采纳 M6**：阅读页按钮文案按真实行为改「导出全书正文（Markdown，保存到本机 data/exports/，不自动下载）」；路由返回 outDir、toast 报本机绝对路径；详情页导出区加一行说明；浏览器下载（zip/单文件）列 backlog 候选本轮不塞。
- **D4 辅重复 id 采纳「显式 400」**（非静默去重，与 zod 规则 4「主风格不可重复勾选」报错风格一致）：了结 1117-04 执行留痕验收偏差⑥「待 owner 裁」项——主模型代决，owner 可驳回。

**随案钉细节（owner 可驳回）：** 存储=book_style_profiles 加 weights_json 列（迁移 0011 ADD COLUMN DEFAULT '{}'，无 FK 重建）+快照 bundle V2 带 weights、mergeVersion 升 2；**legacy 兼容硬红线**：无 weights 的 bundle/weights_json='{}' 行走原「贡献维数计权+主保底1」路径（旧绑定书行为逐字节等价，旧快照 fixture deep-equal 验证），UI 该行显示「旧绑定：按贡献维数计权」不得显示成均分；setBookStyleBinding 同事务写表与 bundle；StyleBindBody/StyleBindingDto 加 weights、GET 回显带出；parseStyleBundle 缺 weights 容忍为 legacy，v 字段语义不动。
**知会（低危观察不修）：** schema 规则 2 早退使 `{profileId:'x',auxProfileIds:[…]}` 组合通过校验、路由归一静默丢 aux——与计划七规则原文一致，仅边角知会。
**治理与留痕：** 本条取代 DEC-2026-1117-04 裁决②「不设独立权重滑条」及「六轴按实际贡献维数加权+主保底1」条款（维度级拼装的显式选维、规则/术语/样本封顶条款仍有效，仅权重来源改读用户输入）；AskUserQuestion 未答≠owner 批准具体机制，本条记录「owner 令按最佳判断、主模型按 critic 修正拍板」。push 留痕：SM 批次 9 提交 94e4bb0..de3686c 已推送 ls-remote 复核✓（两轴 code-review：Spec 轴零发现；Standards 轴唯一硬违规 README:40 续写口径未同步→de3686c 修正；4 项 smell judgement call 登记不阻塞：chapter/polish 绑定装载链同构（本批可顺手抽 loadMergedProfile）、normalizeDimsSource 无生产消费方、{styleProfileId,styleSnapshotJson} data clump、continue 指令行两端硬编码同句）。执行：计划真值=docs/plans/2026-11-17-fusion-weights-ux.md（code-planner 产、writing-plans 粒度、主模型对码复核后按 dispatch-discipline 派卡）；卡提交链与验证链批次收口补记。测试基线 393 只增不减。

**执行留痕补记（2026-11-18 批次收口）：** owner 会中令「本会话由主模型独自完成，不外派」——FW-A~D 主模型亲执（无外派卡），串行五提交：FW-A 1f85cfa（merge.ts 双分支+mergeVersion=2+10 例单测）/ FW-B aea6b7b（迁移 0011+仓储 weights_json+zod 规则 4.5「辅档案不可重复勾选」（D4 了结，500→显式 400）+规则 8 键集/Σ=100+routes 落库）/ FW-C 273288a（绑定面板：基准档案更名+title、比例区 ≥2 勾选渲染、高级设置 details 默认收起、legacy 只读提示不预填、normalizeWeights 导出纯函数）/ FW-D 4eb1b8e（导出澄清：端点回传 outDir 绝对路径、阅读页按钮「导出全书正文（Markdown）」+旁注、toast 报位、详情页说明行）/ 1c5294f（自查修复 normalizeWeights 空入参除零卫语句）。主模型对码复核修正两处（相对计划）：FW-A 用例 2 fixture 改 pB 七维文本俱全字面量（abProfiles 型辅仅 3 维文本、余 4 维回落主 → 实际计权 4/3=64 而非 1/7=58，红线用例失真——教训：回归用例 fixture 须语义等价复刻）；FW-B 补计划漏列的 polish.test/chapter.test 两处合成 binding fixture（weights:{}，typecheck 兜底抓出）。前置快照=apps/server/data/backups/inkforge-pre0011-202611171547.db（VACUUM INTO 双侧 integrity ok、uv=10）；0011 已落码树，下次服务启动自动应用。验证链（主模型亲跑）：typecheck 全 workspace 0 错、lint 零输出、定向各组全绿、全量 server 316+web 98+shared 2=**416**（基线 393 只增不减，与计划预计终账逐项吻合）、web build 391.29kB 冒烟 OK（基线同数量级）、audit --prod 零新增、逐提交秘密扫描零命中。legacy 逐字节红线双证据：merge.test 既有 20 例零适配全绿+mergeVersion=1 直喂 fixture 回归 2 例。推送前两轴审查：owner 令不外派，code-review 子代理由主模型亲审替代（Standards 轴：命名/分层/测试风格与仓约定一致，1 项防御缺口已修 1c5294f；Spec 轴：DEC-2026-1117-05 各条款逐条对上，无缺失无 scope creep）。push：2ee71b7..HEAD 于收口时推送（ls-remote 复核✓）。GUI 未验证（owner 真实测试）点位：绑定面板（基准档案更名与 title、比例区默认均分/输入 0 钳 1/勾选增减重置、高级设置折叠、legacy 提示与不预填、保存 payload、单档案 {id:100}）、导出（阅读页按钮文案/旁注/toast 报本机绝对路径、详情页说明行）。

## DEC-2026-1118-01 [OWNER] 导出默认格式改 TXT（.md 不再默认）（2026-11-18）

**背景：** owner 实测 FW 批次导出澄清后追加反馈：「不需要把整本书的章节正文写成 .md 文件，当前默认为TXT格式」。三格式能力保留（分章 Markdown/全书合并仍可在详情页下拉选），仅默认值改 txt。

**处置（主模型亲执）：** 服务端路由缺省 'chapters-md'→'txt'（routes.ts:965）+ exportBook 函数默认参同改（export.ts:26，docblock 默认标记同步）；详情页导出格式下拉默认 'txt'（BookDetailPage.tsx:490）；阅读页按钮文案「导出全书正文（Markdown）」→「导出全书正文（TXT）」（ChapterReaderPage.tsx:73）；README:38 口径更新。回归测试按「改默认值必带回归测试」纪律：export.test 新增「默认格式=txt」用例+首例改显式 chapters-md（md 文件名/# 标题语义钉死不丢）、api.test 缺省断言 files 全 .txt、ChapterReaderPage 用例按钮名适配。

**验证链：** typecheck 全 workspace 0 错、lint 零输出、定向 export+api 11 绿+ChapterReader 5 绿、全量 server 317+web 98+shared 2=**417**（基线 416 只增不减）、web build 391.30kB 冒烟、audit --prod 零新增。GUI 未验证（owner 真实测试）。push：5456ae9..HEAD 收口推送（ls-remote 复核✓）。

## DEC-2026-1118-02 [OWNER+主模型] UI 全面重塑「松烟」立项：撤 SubTrans 对标、现代化第一诉求（2026-11-18）

**背景：** owner 判定现状 UI「整体风格不协调、严重割裂」，选择题四问全中（页面间不一致/气质不对味/布局与 IA/细节不精致）并追加「特别陈旧，像 1990-2010 年代作品，不够现代化」；会话约束=主模型独自完成，除设计师与评议员外不外派。现状勘探（隔离四件套 8791/5199+基线库副本+headless/CDP 截图 9 张）与 design-expert 只读设计卡（docs/design/ui-reshape-proposals-2026-11-18.md，514 行：审计 24 条+三方向完整规格+测试零改动通道）经主审抽查属实（裸 rounded border 71 处/ui.test 逐字钉 Button 串/App.test 钉 inkforge 文本节点/无快照测试）。

**owner 拍板（AskUserQuestion 三问）：** D1 方向=A「松烟」（墨色 primary+炉火橙 accent，直译墨炉）；D2=捆绑 Noto Serif SC（选项字面为 SemiBold+Bold 两字重 4.4-6MB）；D4 书详情 IA=锚点分区（弃标签页）；D3 纸色 #F7F6F3 与 D5 橙/danger 邻近性按设计师推荐默认接受。D2 问项同时确认「对标与否不重要，重要的是现代化」——DEC-2026-1115-04 的 SubTrans 对标方针由此撤换，SubTrans 对标 spec（spec-button-subtrans-2026-1116 等）降级为历史参考，Button class 串语义仍被 ui.test 钉死继续有效。

**decision-critic 评议回应（评议员 R1-R6+1 HIGH_RISK_OBJECTION+2 材料缺口，主模型逐项裁决）：**
- **[HIGH_RISK_OBJECTION] 表单控件边界/焦点对比度系统性回归 → 采纳。** 数值亲算复核：line #E7E4DE 对白 1.27:1（现状 currentColor 边 ≈15:1）、focus ring primary/15 合成 1.35:1，均低于 3:1。修正=新增 --color-line-control #948E83（对白 3.25:1）专用于表单控件边框；焦点改 focus-visible:outline-2 outline-primary（15.6:1）；装饰线维持 #E7E4DE；hover 边框 ink/50。配套采纳评议员验证建议：新增 design/tokens.test.ts 纯函数对比度单测（正文 4.5/控件边界 3/徽标 4.5 阈值钉死），测试基线随之 +N 只增不减。
- R1 其余：墨晕激活不可见→rail 左标加粗 3px（采纳）；disabled opacity-45 可读性→**复议维持**（ui.test 逐字钉串不可移除+WCAG 豁免 inactive 控件，登记已知取舍）；hover 弱反馈→Button base 加法追加 active:brightness-95（采纳）；Button font-medium vs 规格「按钮 600」→**复议维持 font-medium**（雅黑无 500/600 档，600 整字 Bold 过重，§2.7 该条款由本裁决取代）。
- R2 字体：Georgia 先行致中西混排 old-style/lining 数字基线错位→**采纳 Noto-first**（display 栈 'Noto Serif SC', Georgia,…）；**D2 收窄为仅捆 600**（700 与设计规格「禁 700 中文标题」自相矛盾=纯死重 2.2MB；此为对 owner 选项字面的偏离裁决，完成通知明示、owner 可一行补回 700）；装后核验 fontsource @font-face 带 font-display:swap 无 local()（采纳）；OFL LICENSE 拷贝 public/fonts/ 随包分发（采纳）；安装包 35MB→约 37MB（登记）；本地 NotoSerifSC-VF 遮蔽验证偏差仅影响「不捆绑」分支，捆绑后不存在（登记）。
- R3 协议：「class 名只增不改」改写为「**不改测试钉死字符串**」（采纳，测试未钉面可改）；无快照测试=无自动视觉回归护栏→以 tokens.test+双档截图自评部分补位（登记 residual）。
- R4 反例四条全采纳：BooksPage 空态保留 Link 续写向导+「还没有书」文案；锚点纯文本 <a> 禁节名 aria-label（防 getByLabelText 撞车）；刷新图标钮 aria-label 逐字「刷新」；**IntersectionObserver 禁用**（jsdom 无此 API=720 行测试全 ReferenceError），滚动跟随改 scroll 监听+rAF 节流+getBoundingClientRect，首屏高亮首锚/触底高亮末锚。
- R5：accent <18px 文字一律 accent-strong（采纳钉规则）；**warn 加深 #9A6A00→#8A6000**（warn-soft 上 4.05→4.79:1，评议员发现的真盲区 warn/danger protanopia 3.3 以「文字标签恒在场」缓解+tokens.test 钉）；逐徽标加图标→不采纳（文字即语义主载体，加图标=噪音）。
- R6：aside 断点 xl→lg（Tauri 默认窗 1280 含边框后 xl 不触发——恰是现状 L3 缺陷根因，采纳）；scroll-mt-16 与条高截图校准（采纳）；锚点条不被 overflow 祖先包住（约束登记）；窄窗页顶进度条/窗口 minWidth（延后 backlog）。
- 现代化缺口：全局 :focus-visible outline、scroll-behavior smooth+reduced-motion（采纳）；skeleton/toast（延后——toast 会破坏消息 getByText 测试面，登记 backlog）；appearance-none 自绘 select/去 number spinner（**复议延后**：原生 affordance 移除无完整自绘补偿=可用性倒退，整体自绘控件族另立项）；CVD 模拟截图（列 owner 实测观察项）。
- 材料缺口（无渲染 mockup/分发范围/700 用途/WCAG 是否验收项）：以「批次早期截图自评+终期 1440×1000 与 1280×820 双档 9 张同机位对照+owner 真实测试门」替代 mockup 门；分发范围按本机桌面应用现状；WCAG-lite（对比度单测+键盘可见）纳入验证链。
- 勘误登记：裸 border 实测 71 非 70；容器宽度六派非五派（max-w-3xl 两处）；报告「7/8 测试文件」表述不一致（以 §6.1 清单 8 文件为准）。

**计划真值：** docs/plans/2026-11-18-ui-reshape-songyan.md（writing-plans 粒度+评议员修正案 v2 已并入）。执行=主模型亲执（owner 会话令），不外派。提交三段（基座/常规页/复杂页）。GUI 未验证（owner 真实测试）。执行留痕与验证链收口时补记。

**执行留痕补记（2026-11-18 收口）：** 主模型亲执四提交：5f4358e（基座：token 全表+Field/DataTable/EmptyState/Section+tokens.test 对比度门+宋体 400/600 捆绑+eslint artifacts 忽略）/ d5a5842（常规页 11 文件）/ 4095e8d（书详情锚点+阅读沉浸 6 文件）/ a2f92cd（docs）。实现期裁决二：①D2 字重收窄再修正——阅读正文 400 必需，仅捆 600 会让长文渲染 SemiBold 过重，改捆 400+600（与 owner 批准的两字重体积等量；owner 选项字面为 SemiBold+Bold，此为偏离裁决，完成通知明示，可一行补回 700）；②eslint.config.js 增 artifacts/** 忽略（截图 chrome-profile 缓存 JS 致 2.4 万误报，生成产物目录豁免的 infra 修正）。验证链（主模型亲跑）：typecheck 全 workspace 0 错、lint 零输出、web 102+server 317+shared 2=**421**（基线 417 只增不减，+4=tokens.test 对比度门）、build 398.02kB 冒烟、audit --prod 零新增；**8 个既有 UI 测试文件 git diff 零改动实证**（测试钉串红线兑现）。推送：01e1826..a2f92cd 收口推送（ls-remote 复核✓）；推送前主模型亲审替代 code-review（owner 不外派令：Standards/Spec 两轴+测试零 diff+无 console.log+无 any 核查）。双档截图自评（1440×1000+1280×820）存 artifacts/ui-reshape/shots-new*/：裸边框清零/锚点条跟随/1280 断点 aside/阅读宋体渲染均实证。GUI 未验证（owner 真实测试）点位：全站视觉（书架书脊卡/锚点条滚动高亮/表单 focus-visible 键盘走查/运行中炉火呼吸点/宋体切片生效——owner 机装有 Noto Serif SC 本机字体时留意捆绑源生效）、书详情窄窗 aside。Backlog 登记（评议员现代化缺口延后项）：加载骨架、统一 toast 层、完整自绘 select/number 控件族、窄窗页顶进度条、Tauri minWidth。

## DEC-2026-1118-03 [OWNER] 七维来源新增「共存」选项：dimsSource 哨兵 __coexist__ 各档案文本拼接（2026-11-18）

**背景：** owner 指出书详情风格绑定面板「高级设置」七维来源依然只能二选一（N 选一），要求新增第三个选项「共存」——如特色词汇选共存后同时出现 A 和 B 的特色词汇。主模型亲执（owner 会话令本会话不外派），无异议项未走 critic 评议（低风险：纯增量选项，旧绑定行为逐字节保留）。

**拍板与实现要点：**
1. 哨兵常量 `DIM_SOURCE_COEXIST='__coexist__'`（packages/shared，双下划线包边不与真实档案 id 冲突）；`StyleBindBody.dimsSource` docblock 同步；shared 以 src 直出无需构建。
2. 服务端绑定 schema 规则 5：值合法集 = 主∪辅 ∪ {哨兵}；越权 id / 未知维度校验原样保留。
3. merge 算法钉死新增 1' 条：共存维按绑定序（主→辅）收集各档案该维 trim 非空文本、与已收段全等判重跳过、`；` 连接（保持 inject.ts `· 维度：text` 单行注入格式不被折行）；实际贡献=所有被收段档案（去重段不计贡献）。
4. legacy 贡献计权：每维给其贡献档案各 +1（共存维可多档案同加）；显式 weights 路径与共存正交不受影响；主 max(w,1) 保底不变。normalizeDimsSource（仅主合法收窄形态）不改——单主语义下哨兵归主本就正确。
5. UI：绑定面板高级设置每维 select 追加「共存（各档案拼接）」选项（勾选 ≥2 档案时渲染）+ 语义提示行「共存＝该维文本按绑定序（主→辅）拼接各勾选档案的非空文本，重复段去重。」；失勾至余下 <2 档案时共存键回落新主（select 不再渲染该选项，防悬空值）；换主重映射不影响哨兵键；保存经既有 dimsSource 通道落库快照。
6. 兼容性：旧快照（V1/V2）不含哨兵 → 合并行为逐字节不变；哨兵只经 UI 显式选择写入。

**验证链（主模型亲跑）：** lint 零输出、typecheck 全 workspace 0 错、全量测试 server 323+web 103+shared 2=**428**（基线 421 只增不减，+7=merge 5+http style 1+web 面板 1）、build 398.31kB、audit --prod 零新增。推送前主模型亲审替代 code-review（owner 不外派令，Standards/Spec 两轴）。GUI 未验证（owner 真实测试）点位：书详情→风格绑定→高级设置七维「共存」选项出现（勾 2+ 档案）/选共存保存回显/解绑重绑初值、生成时该维文本双档案拼接实际效果。

## DEC-2026-1119-01 [OWNER] 续写 run↔内容深度关联：入队提示可点+运行卡内联操作+按 runId 查产物正文（2026-11-19）

**背景：** owner 实测反馈——书详情发起续写后提示「续写已入队 run xxx，进度见右侧『运行』卡」，但（a）续写开始后无调整选择（暂停/取消不可达）、（b）无法直接查看续写内容。只读调研（调研卡 docs/design/card-research-run-continuation-gui.md，报告 docs/design/research-run-continuation-gui.md，3dc28cb）定性：**既有 IA 设计缺口非 bug、非 UI 重塑弄丢**——暂停/继续/取消 API 前后端齐全但唯一 UI 在 /runs/:runId 运行面板，运行卡零按钮、入队提示纯文本无跳转（对照新书向导 createRun 后 navigate 直达运行面板，两发起路径不对称）；内容落盘 chapter_versions（带 run_id）但 GUI 只能按章号进阅读页，无按 runId 查版本端点。主审抽查复核调研断言（文案渲染点/运行卡零 Button/向导 navigate）全部实证。

**拍板：** owner 于三选项（A 仅加跳转链接/B 运行卡内联操作+内容入口/C 深度 run↔内容关联）中拍板 **C**。范围=三项：①入队提示含「查看运行面板→」链接；②运行卡活动态内联暂停/取消（paused 态继续+取消）、终态「查看第N章→」跳章节阅读页；③新端点 GET /api/runs/:runId/versions（run_id 反查 chapter_versions 正文内联）+运行卡 done 态「产物」展开+仪表盘「正文」列展开。范围外不做：rerunChapter/adoptPartial 的 UI、GUI 目验。

**计划与执行：** 计划真值=docs/plans/2026-11-19-run-content-link.md（code-planner 产出七任务，主审审查通过；关键核实：RunDto 已含 chapterScope+bookId 无需扩类型）。执行=三卡串行（ZCode Agent code-Executor 通道，同工作树 ≤1 卡红线）：卡1=Task-01/02/03 后端契约（ea33ebe/aa50293/8ed14ff）、卡2=Task-04/05 前端交互（781766d/8219c61）、卡3=Task-06/07 内容展开（34fe3ad/620d1b9）。三卡主审逐卡验收：diff 对卡面范围零超界、实现与计划逐字一致；卡2 两处实测偏差合理（测试章号 effect 时序守卫 findByDisplayValue('3') 带注释、EventSource stub 改每测试重挂抗 afterEach unstubAllGlobals），断言与文案逐字未动。

**验证链（主审亲跑）：** lint 零输出、typecheck 全 workspace 0 错、全量测试 server 328+web 113+shared 2=**443**（基线 428 只增不减，+15=端点 5+提示 1+运行卡 6+仪表盘 3）、build:web 401.01kB 冒烟、安全深扫 secret 零真实新增（命中 2 处均为测试本地 mock 占位符沿既有先例）+audit --prod 零漏洞。推送前 code-review 双轴（Standards 轴：0 硬违规+7 条 judgement call，RunAsideCard 按钮组/展开容器 Duplicated Code 提取留待触碰时顺手重构；Spec 轴：七任务零缺失零越界零错实现）。推送：55bea54..620d1b9（v2rayN 代理挂，git 走 -c http.proxy= 直连），ls-remote 复核✓。**GUI 未验证（owner 真实测试）**点位：①书详情发起续写→提示含「查看运行面板→」可点跳运行面板；②运行卡活动行「暂停/取消」、paused 行「继续」生效后列表刷新（invalidateQueries ['book',bookId]+4s 轮询兜底）；③完成态「查看第N章→」跳章节阅读页；④运行卡 done 态「产物」展开 run 版本正文/「收起产物」；⑤仪表盘步行行「正文」展开该步版本正文、「版本已删」行不变；⑥操作失败错误文案（如暂停已完成 run 显「暂停失败：run is done」）。Backlog：Standards 轴 judgement call（按钮组 action 映射、展开容器共享组件、msg+queuedRunId 状态合并）。

## DEC-2026-1119-02 run 永远卡 queued：worker.lock 陈旧锁 pid 复用 → 心跳锁修复（2026-11-19）

**背景：** owner 报告运行 3a08a47a 永远停在 queued（两个前序 run 被取消也均 started_at=null）。根因链实证：①worker 被硬杀从不释放 worker.lock（`worker/main.ts:33-34` finally 不 release，supervisor.stop 直接 kill 无清理路径）——陈旧锁是常态；②锁探测只看 pid 存活不验身份（`procprobe.ts:2-10` process.kill(pid,0)，EPERM 也算活）；③下午 17:14 的 worker（node pid=1356）死后，20:46 系统把 pid 1356 复用给无关进程（`ta.bat label serve` 的 cmd.exe，与 inkforge 无关）；④22:50 晚间会话 server 正常起、spawn worker 撞锁 → `[worker] fatal: another instance holds lock (pid=1356)` exit(1) → supervisor 无限退避重启每次撞同一把锁 → 队列循环（`worker/main.ts:28` runQueueLoop）永远不存在 → 一切 run 永远 queued，且 worker 崩溃对 UI/DB 零暴露（stdio 只进被最小化的 server 控制台、无文件日志、onMessage 未接）。现场复现：带故障 DB 重启 dev server 即见 fatal 循环；删陈旧锁后 supervisor 下次重试自动接管、3a08a47a 立即 queued→running→done（步链 draft→qc→rewrite×3→summarize→finalize 全 done，终产物版本 abe159df）。

**拍板（主模型，bug 修复级选型未走 critic）：** 心跳锁。`acquireLock(dataDir, file?, opts?)` 持有者每 touchMs（默认 2s）touch 锁 mtime（unref 间隔，ENOENT 自停）；探测侧 pid 活着但锁 mtime 超 staleMs（默认 15s）→ 视为陈旧接管。被否方案：身份探测（需 koffi 原生调用查映像名，重且跨平台差）；仅优雅释放补 release（救不了硬杀，本次事故正是硬杀）。风险自知：持有者真活着但停表 >15s（调试断点/休眠边界）会被误接管，由 run_steps 租约（30s 心跳+takeoverStaleSteps）兜底防双执行；service.pid 同获修复（server 主进程同函数）。

**实现：** 仅改 `apps/server/src/singleinstance.ts`（+31/-4）+ 新增 `apps/server/test/singleinstance.test.ts`（回归 4 例：pid 活但 mtime 超龄→接管；pid 活且新鲜→仍拒；心跳按 touchMs 续鲜；死 pid 接管不回退）。调用点零改动（worker/main.ts:12、index.ts:19 默认值即生效）。临时处置（当时）：删陈旧 worker.lock 文件即解锁（未动用户 20:46 起的无关 cmd.exe 1356）。

**验证链（主模型亲跑）：** lint 零输出、typecheck 全 workspace 0 错、全量测试 server 332+web 113+shared 2=**447**（基线 443 只增不减，+4=锁回归）、server 起服冒烟（health ok+worker 干净拿锁+心跳 mtime 4s 前进两次实证）、secret 扫描零命中+audit --prod 零漏洞。事故 run 已收口：第 7 章生成完成。**GUI 未验证（owner 真实测试）**点位：书详情发起生成/续写 → 运行卡应正常 queued→running（不再永久 queued）。

**Backlog 登记：** worker 崩溃/重启对 UI 零暴露——supervisor onMessage 通道已支持但 index.ts 未接、无文件日志，worker fatal 循环时用户只见「一直 queued」无诊断线索（本次排障靠 DB+进程法证）；建议后续接 SSE 事件或落文件日志。

## DEC-2026-1120-01 [OWNER] 选段重写新增「改写全文」开关：单卡双模式+8000 字硬门（2026-11-20）

**背景：** owner 反馈——选段重写只能针对选段，存在对全文的调整和用词的润色等无法实现全文调整。勘探实证：rewrite-selection schema selection min(1) 必填（http/schemas.ts:114-117）+UI 双非空校验（SelectionRewrite.tsx:26-29），结构上不支持全文；既有批量校对 run（B10）三条 pass 指令钉死不收自定义指令；装配器超预算静默截断（context/assembler.ts:18-26），maxOutput=8192 tokens（config.ts:150-162）是全文输出真约束。**顺带发现相邻缺陷（本卡并入修复）：** handler 把选段全文内嵌 task 槽（budget 500/head）后才放【指令】（routes.ts:936-943）→ 选段 >~470 字符时指令被 head 截断丢失，真实模型收不到改写指令（mock 链路不可见）。

**拍板：** owner 三选项拍板 **A「选段卡加全文开关」**。要点：①同卡双模式，勾选「改写全文」后指令作用于当前所选版本整章正文、选段输入隐藏；②预设四键全文模式填充全文版文案；③同端点 schema selection 转可选，缺省=全文模式，params.fullText=true 落痕，产出仍 kind=revised 不动 current（回滚采纳语义一致）；④长度硬门 8000 字（countChars 口径，shared 常量 FULL_TEXT_REWRITE_MAX_CHARS 单一真值源；依据 maxOutput 8192 tokens 留余量），服务端 400 引导+UI 同串预检双保险，防静默截断与输出截断；⑤task 槽重构两模式统一「正文只走 original 槽、指令只走 task 槽」，修复上述指令截断缺陷并回归钉死。否案：B 独立卡（双份维护）、C 扩展批量校对 run（改动大、单章即时调整体验重）。本会话主模型亲执不外派（owner 令），选型未走 critic（单点增量+owner 显式拍板）。

**计划真值：** docs/plans/2026-11-20-fulltext-rewrite-toggle.md。执行留痕与验证链收口时补记。

**执行留痕补记（2026-11-20 收口）：** 主模型亲执单提交。实现=shared 常量 FULL_TEXT_REWRITE_MAX_CHARS=8000 + schema selection 转可选 + routes handler 全文分支（硬门 400 双 reason；两模式统一 task 槽「正文只走 original 槽、指令只走 task 槽」修 F2 指令截断）+ client.rewriteFull + SelectionRewrite 开关（aria-label=改写全文，勾选隐藏选段输入/预设 fullInstruction 四键/按钮「提交全文改写」/成功文案「已生成全文改写版本」/8000 预检与服务端 400 同串）+ ChapterReaderPage 传 fullTextChars。实现期裁决一：TS 别名收窄对 parseBody 返回类型不生效 → 改解构局部量（routes.ts selection/instruction）。验证链（主模型亲跑）：lint 零输出、typecheck 全 workspace 0 错、全量测试 server 338+web 116+shared 2=**456**（基线 447 只增不减，+9=服务端 6+组件 3）、build:web 402.14kB 冒烟、pnpm audit --prod 零漏洞、secret 扫描零真实新增（测试 STRATA mock 占位符沿 polish.test.ts 先例）。GUI 未验证（owner 真实测试）点位：①阅读页工具卡勾选「改写全文（整章正文，约 N 字）」→ 选段输入隐藏、预设四键填充全文版指令、按钮变「提交全文改写」；②全文改写提交成功提示「已生成全文改写版本…」且版本链出现 revised 新版本（不动 current，回滚采纳）；③超 8000 字版本提交 → 预检文案拦截不发请求；④长选段（>470 字）选段重写指令实际生效（F2 修复——旧版长选段指令被截丢，owner 若遇「改了没反应」即此缺陷）。

## DEC-2026-1120-02 [OWNER] 章节阅读页两反馈：工具卡返回入口 + 章节删除能力（2026-11-20）

**背景：** owner 实测反馈：①阅读页工具区没有返回按钮，必须滚回页顶点「← 返回书页」；②已生成章节（如 needs_human 的第 7/8 章）无法删除，无法删除重调剧情。勘探实证：①ChapterReaderPage 唯一返回入口在页顶 Link（ChapterReaderPage.tsx:66-68），工具卡按钮行（回滚/导出）无导航项；②全书仅书级级联删除（books.ts:293-311 deleteBook 显式依赖序），无章级删除 API/UI；run_steps.chapter_id REFERENCES chapters + FK ON（RESTRICT）→ 删章必须按依赖序显式清理；chapter_summaries/character_states 按章号存续写锚点与人物状态；outline_nodes（0005）为剧情大纲树、与生成章无行级引用。

**拍板（owner 明确令，主模型亲执不外派，选型未走 critic）：** ①工具卡按钮行行首加「返回书页」链接（复用「阅读」chip 形态）；②新增 DELETE /api/books/:bookId/chapters/:chapterNo + 章节行「删除」按钮（三态确认门沿版本删除先例）。一致性范围钉死：tx 内按依赖序删 partial_outputs→run_steps（按 chapter_id）→chapter_fts→chapter_versions→chapter_version_tombstones→chapter_summaries（book_id+chapter_no）→character_states（book 人物×chapter_no）→chapters；**runs 头行保留**（run 历史/报表存活，报表 chapterNo 0 降级与 versionDeleted 标记均已存在）；大纲树/伏笔 planted_ch 语义引用不动（owner 伏笔管理自理）；活动 run（queued/running/paused 且 chapter_scope 覆盖该章，坏 JSON 保守视为覆盖）→ 409 run-active；删前 backupBookPredelete 快照（VACUUM INTO 不能在事务内，沿版本删除先例）；删除后可经「蓝图编辑」重存蓝图重生成。

**执行留痕补记（2026-11-20 收口）：** 主模型亲执两提交。①返回入口=ChapterReaderPage 工具按钮行行首「返回书页」chip（复用「阅读」链接形态）+1 测试；②删章=chaptersRepo.deleteChapterWithCleanup（tx 依赖序七表清理+runs 头保留）+ DELETE /api/books/:bookId/chapters/:chapterNo（404/400/409 run-active，坏 scope JSON 保守视为覆盖）+ client.deleteChapter + BookDetailPage 章节行三态确认门 +2 测试 + server 3 测试。实现期裁决二：新「删除」按钮与人物卡「删除」按钮 accessible name 撞车 → 章节 delete 钮 aria-label=删除章节 消歧（既有测试面零改动）。验证链（主模型亲跑）：lint 零输出、typecheck 全 workspace 0 错、全量测试 server 341+web 119+shared 2=**462**（基线 456 只增不减，+6）、build:web 403.34kB 冒烟、pnpm audit --prod 零漏洞、secret 扫描零真实新增（mock 占位符沿先例）。GUI 未验证（owner 真实测试）点位：①阅读页底部工具卡行首「返回书页」可点回书页；②书详情章节行「删除」→ 确认门文案 → 确认删除 → 行消失+提示「第N章已删除」；③取消不删；④活动 run 覆盖章删除被拒（409「章节被 … 状态的运行引用」）；⑤删章后在「蓝图编辑」重存蓝图可重生成。

## DEC-2026-1120-03 [OWNER] 蒸馏工作台新增「剧情蒸馏」：剧情档案库+书绑定注入 planner（2026-11-20）

**背景：** owner 反馈「蒸馏功能应该再添加一个剧情的蒸馏功能，可以作为参考」。勘探实证：蒸馏工作台现有蒸馏模板+文风蒸馏（三态门，BookSamplePicker 书内样本）+仿写档案（analyzeImitation 三件套：STRUCTURE 结构拆解 5-8 条/文风规则/蓝图反推）；仿写绑定书后结构摘要仅注入 **AI 建议蓝图**（routes.ts blueprint-suggest planner 槽 imitationStructure budget 600，drafter 不注入=Pagekin 红线）；迁移按文件名序自动应用（migrate.ts user_version）。缺口=只蒸剧情的轻量档案（不背整套仿写三件套）。

**拍板：** owner 三选项拍板 **A「剧情档案库+书绑定注入」**。范围钉死：①迁移 0012_plot_profiles.sql（plot_profiles 表 id/name/source_path/source_hash/structure_json/created_at + books.plot_profile_id 无 FK 列）；②analyzePlot 单轮 LLM（PLOT 行协议 5-10 条：开篇钩子/卷级推进/多线交织节奏/高潮布局/收束方式/可复用桥段，sampleReferenceText 8×2000 抽样，200 字下限，沿仿写 baseReq 形态）；③五端点 POST analyze / POST save / GET list / DELETE（解绑引用）/ PUT /api/books/:bookId/plot 绑定（沿仿写先例逐一同构）；④blueprint-suggest planner 槽并列新增 plotReference（budget 600，【剧情参考】头，drafter 不注入红线不变）；⑤蒸馏工作台新增 PlotProfilesSection（名称+原文→剧情蒸馏→预览（结构行 textarea 可编辑）→确认入库→列表查看/删除/绑定书）。否案：B 仅存档查看（参考不可达）、C 并入仿写档案（空文风档案语义混浊）。本会话主模型亲执不外派，选型未走 critic。

**执行留痕补记（2026-11-20 收口）：** 主模型亲执单提交。实现=迁移 0012（plot_profiles+books.plot_profile_id）+ repo plot.ts（save/list/get/delete，delete tx 解绑防悬挂）+ books Book/toBook 增 plotProfileId + setBookPlotProfile + shared PlotDraftDto/PlotProfileDto/PlotSaveBody/PlotBindBody + plot.ts analyzePlot（PLOT 行协议 5-10 条、8×2000 抽样、200 字下限、沿仿写 baseReq）+ 五端点 + blueprint-suggest plotReference 槽（budget 600，与 imitationStructure 并列）+ client 五方法 + PlotProfilesSection（预览结构行 textarea 可编辑，兑现 DEC 预览编辑承诺）挂载蒸馏工作台。测试 server 6（analyze 解析/无 PLOT 行/200 字下限/repo 全链解绑/http analyze→save→bind→注入【剧情参考】/解绑与 404）+web 5。**实现期裁决三：** blueprint-suggest 的 planner 走 `state.plannerProvider ?? createRoleProvider(config,'planner')`（真实 STRATA 地址）——测试必须传 plannerProvider 注入缝，首跑挂死 30s 即此因（沿 imitation/import 测试同款先例）。迁移测试钉值更新（v11→v12、核心对象 16→17+plot_profiles、四处降级模拟补摘 0012 增量物）=每次迁移既有惯例，非弱化。验证链（主模型亲跑）：lint 零输出、typecheck 全 workspace 0 错、全量测试 server 347+web 124+shared 2=**473**（基线 462 只增不减，+11）、build:web 409.04kB 冒烟、pnpm audit --prod 零漏洞、secret 扫描零真实新增（mock 占位符沿先例）。GUI 未验证（owner 真实测试）点位：①蒸馏工作台出现「剧情蒸馏（剧情档案）」区；②粘贴 ≥200 字原文→剧情蒸馏→预览结构行可编辑→确认入库→列表可见结构行；③书选择+绑定→提示「AI 建议蓝图将注入该剧情参考」；④删档案三态确认+相关书解绑；⑤书详情「AI 建议蓝图」时绑定了剧情档案的书 planner 输出应体现剧情参考（观察项）。

## DEC-2026-1120-04 [OWNER] 设定集 MD 直接导入（新书/续写双入口）三裁决：完全加载扩槽+文风节入风格档案+导入后进蓝图审阅（2026-11-20）

**背景：** owner 提供预写的设定集 MD（文体=「设定集」：标题+定位引文+原文解剖/参照解剖/世界观/规则体系/人物圣经/总大纲（卷→篇→章）/场景库/关系阶梯/文风规范/改写对照/缺口清单 11 节骨架），要求新书与续写两入口都能直接导入并成功建书。勘探实证：两入口=NewBookIdeaPage（新书，生成模式三步向导）/NewBookPage（续写，建书→导入原文两步向导）；设定真正进生成管线通道=draft worldview 槽（**1000 字 head 截断**）/characters 槽（800）/每章蓝图（1000）/伏笔经 continuity 快照/三级大纲树；local contextWindow=**524288**、totalBudget≈515k 字符而 draft 槽合计仅 ~10k——扩槽余量巨大；风格档案蒸馏通道 style/analysis.ts `analyzeStyle`（行协议+修复重试+meta.step summarize 可 mock）现成可复用。

**拍板（owner 三问选项裁决，①为自由文本新要求；主模型亲执不外派，选型未走 critic）：**
① **完全加载**——owner 原话「要求如果是设定好的MD集，导入后能够完全加载」：导入落库无丢失（结构化字段+整篇归档 data/imports/），且管线槽位扩容承载全量设定。落点=BUDGETS_DRAFT worldview 1000→**16000**、characters 800→**8000**；BUDGETS_OUTLINE worldview 5000→**16000**、characters 1200→**8000**、outline 2000→**8000**；draft8k/qc/rewrite/planner 档不动（8k 小模型物理不可能完全加载，维持精简档）；config.test.ts 钉值同步更新（迁移测试钉值惯例）。扩槽只对长设定内容生效（短设定 slot 按实际长度取用），不触发溢出收缩逻辑（volatile 最大槽×0.9 仅在 sum>515k 时）。
② **文风规范节→顺带导入风格档案**（LLM 分析路径）：解析器提取文风节原文 → apply 建书事务+归档之后调 `analyzeStyle`（samples=[文风节原文]，planner provider，行协议 DIM/AXIS/RULES/TERMS）→ `saveStyleProfile`（source=samples=文风节原文，evaluation=[]）→ `buildStyleBundle` 单主绑定 `setBookStyleBinding`；<200 字非空白跳过+警示；任一步失败**不回滚建书**、warning 呈现（可在蒸馏工作台手动补）。否案：拼入世界观（挤占预算）、只归档不导入（违 owner 拍板）。
③ **新书导入确认后进蓝图审阅步**（维持计划原案）：章级梗概预填审阅列表逐章采用/编辑，不自动发起 generate run；设定集无章级大纲时回退现有 suggestOutline。

**计划真值：** docs/plans/2026-11-20-settings-import.md（已按本裁决修订）。执行留痕与验证链收口时补记。

**执行留痕补记（2026-11-20 收口）：** 主模型亲执单提交。实现=shared SettingsImport* DTO + settings-import.ts 解析纯函数（十条规则：H2 关键词分节/标题《》提取/description=定位句+世界观+规则聚合/人物三形态含「**标签**：」段落排除/总大纲卷篇章三形态含区间篇卡与兜底卡/悬置线 plantedCh=1/文风节提取，cap 200 卡 50 伏笔）+ 两端点（preview 纯解析；apply 事务建书+整篇归档 data/imports/<bookId>-settings.md+文风步 analyzeStyle→saveStyleProfile→buildStyleBundle 单主绑定，<200 字跳过、失败不回滚建书）+ 拍板①扩槽（BUDGETS_DRAFT 16000/8000、BUDGETS_OUTLINE 16000/8000/8000，config.test.ts 钉值同步）+ web SettingsImportPanel（粘贴/选文件→预览可编辑→确认建书）双入口接线（续写步①导入后流入原文步；新书含章级大纲跳过 LLM 直进蓝图审阅、无则走 suggestOutline）。**实现期裁决一：** counts.blueprintChapters 移除（apply 不落章，章数前端自 draft.outlineItems 可得）；**实现期裁决二：** Panel 补粘贴 textarea（沿 NewBookPage「粘贴全文，或选择本地文件」惯例，测试 2/3 依赖）；**实现期裁决三：** 阶段行后重置 stage（卷四 49/50 章卡不再误入「饭局篇」阶段）。冒烟注意：`~/.inkforge/config.json` 覆盖 env（STRATA_BASE_URL 等），冒烟起服须 aware——本次冒烟即以真实本机 STRATA 完成 LLM 文风分析（数据目录已隔离 tmp，真实 DB 未动）。验证链（主模型亲跑）：lint 零输出、typecheck 全 workspace 0 错、全量测试 server 367+web 130+shared 2=**499**（基线 473 只增不减，+26=server 解析 13+http 7、web panel 3+续写 1+新书 2）、真实样本 MD 冒烟（16696 字：preview title/2329 字 description/15 人物卡/7 卷 12 阶段 77 卡/73 章预填/8 伏笔/文风节 287 字零警示 → apply 201 建书+归档+文风档案《淫妻阿美·文风规范》v1 真实绑定+树回读 7/12/77）→ 冒烟数据已清理。**GUI 未验证（owner 真实测试）**点位：①续写页步骤①下方「或从设定集直接导入」→ 粘贴/选文件 → 解析预览（各区块+字数徽标+文风节勾选）→ 确认导入建书 → 流入步骤②导入原文；②新书页顶部「已有设定集？直接导入」→ 同上 → 含章级大纲直接进蓝图审阅（无「蓝图勾画中」）；③导入后书详情页七节落位（设定/大纲树/伏笔/人物卡/风格绑定）；④导入后从书详情发起续写/生成，设定应体现于草稿。

**追加裁决留痕（2026-11-20 第二轮，owner 两指令）：** ①「设定集现已是 v4（结构重排、矩阵扩容、字数变化），按已批的 16000 上限内调整精炼前置」+「槽位预算按 v4 重核再执行」——解析器 v4 适配（**实现期裁决四：** description 改全文精炼前置=定位句起头/文档序/表格压行 a｜b｜c/剥 markdown，v4 实测 13583/16000 达标**预算维持 16000/8000 不调**（outline 3133/8000、人物槽 1880/8000 同过）；**裁决五：** §6 v4 表格章行「|章|标题|线|落地|」成卡 goal=落地格+跨树章号去重（穿插示范重复章先到先得）+粗体阶段单元行建卷+H3 子节标题不成卷但其下新章挂子节题卷；**裁决六：** 区间卡逐章展开进 outlineItems（产能=先写开场 12 章可直发审阅）+伏笔 ／ 短语串回退（v3 引用化形态））。d92efd7 提交，测试 20 用例（基线 506 只增不减），真实 v4 端到端冒烟全过（preview 24 人物/7 卷 48 卡/48 items/伏笔 8 → apply 201 → 树回读一致）。②「D:\inkforge\inkforge-desktop.exe 更新到最新版」——tauri build 因本机无 MSVC rc.exe 不可用，改 **makensis 直编译**（模板迁移补 0006-0012+dist 装法改目录树+升级清残留+addincludedir，禁 C 定制保留，51f7fc6），装机四点全过+SHA 41c8a2ce 存证（详见 docs/release/0.2.0-local-build.md 2026-11-20 节）。**GUI 未验证（owner 真实测试）**：桌面端更新后 UI 冒烟（设定集导入双入口/书架/生成链）待 owner 实测；重新导入 v4 最新版经 GUI 双入口任选（导入即建新书，旧 v2 导入书可留可删）。

## DEC-2026-1120-10 [OWNER] 实测三反馈取证与拍板：生成管线落地接线+风格注入显著性四卡（2026-11-20）

**背景：** owner 实测三反馈（①v4 设定集导入后新书正文无 H 情景，检查是否设定有问题；②成品应像 Downloads 参考小说（阿美原文/堕绿仙家/舍友）；③勾选三本蒸馏档案但成品风格完全不符）。取证=删书前整库快照（backups/f714c7d1…/…predelete-1795150250651-0001.db）+真实管线函数离线重放（apps/server/data/probe-backup2-1120.cjs、replay-draft-1120.ts）。结论：**设定集导入无损**（description 13583 字全文、规则句在前 300 字内、57 张大纲卡带章题+落地格），断点在管线：①outline_nodes 生成期零消费、chapters 唯一写入口=手动 PUT blueprint（chapters.ts:115）、逐章预填不落库（schemas.ts:269）→蓝图无落地节拍、mustHaveBeats=[]；②blueprint-suggest 槽无 outline、task 300 字被协议行占 ~210、简介只剩 ~90 字；③beat_coverage 空数组空转（l0.ts:159-161）；④风格链路生效（weights 50/30/20、七维归属+三共存维、fewshot 开、styleRules 382 字全注入）但衰减实锤：styleDims 1411→600 头截（特色词汇/章节结构/六轴锚点消失）、fewShot 1746→1500 截（参考小说人名 TERMS ~450 字排范例前占预算）、辅档案 rules 400 封顶（第三档案零注入）、13583 字元文档 worldview 压场（system 16.5k vs user 2k）、成品套话「不是…而是」恰为设定集自身句式=模型模仿世界观槽。

**拍板（owner AskUserQuestion 三问裁决；范围经 decision-critic 有条件支持〔无 HIGH_RISK_OBJECTION〕，条件1/2/3 钉入卡面）：**
①排期=三件套四卡：**Task-01** 导入 apply 按卡落章骨架（章题+落地格经 parseLandingCell 解析→mustHaveBeats；critic 条件：区间重叠首卡胜、关键词≥2 字场景词为主、分级词表从 body 自身解析不硬编码共享码、识别失败入 warnings fail-open）；**Task-02** suggest 新增 outlineCard 专用槽（600）+解析后服务端确定性叠加落地格（不赌模型输出；LANDING 协议本批不加）+PUT 保存并集保留 mustHaveBeats（防「重新建议+保存」静默洗掉）+BUDGETS_PLANNER.task 300→800；**Task-03** rewrite 落地保全句+task 尾部摘要块（落地硬要求+文风铁则前 3 条，recency 杠杆，无声明书零污染）；**Task-04** styleDims 600→1600、fewShot 1500→2500、辅 rules 封顶 400→800、renderStyleBlock 块序反转为范例在前术语截 5 在后、refineForDescription 元信息降噪（版本行/修订记录/决策记录类）。
②模型修正：swift-iq3_xxs=Qwen-Next 138B 量化（owner 实测口径），模型能力非瓶颈——主模型此前「3-bit 小模型天花板」判断作废，归因修正=注入显著性工程（位置/预算/尾部摘要/元文档降噪），不赌换模型。
③验证档案=维持现三档（仙家/舍友/斗罗），接受其与设定集口吻（荤而不悲/台味自嘲）的冲突，阿美主档补蒸挂账后续。
验收闸门（critic 条件3）：合卡后离线重放新注入面（replay-gen-landing-1120.ts）贴存活面；行为翻转说明（写不出落地→beat_coverage 红灯→rewrite→needs_human 诚实红灯，替代原绿灯空转）随完成通知呈 owner；最终=owner 重建书实跑 ch1 对照参考小说。

**计划真值：** docs/plans/2026-11-20-gen-landing-style-inject.md（code-planner 产出，自审五查 PASS；其代理钉值经主模型采纳：draft/rewrite task 500→800、单卡 50 章/全局 300 章上限、apply counts 不加 chapters 键、PUT 并集致手工删节拍回填的代价已记卡面）。

**执行留痕补记（2026-11-20 收口）：** 四卡全落主审逐卡验收：Task-01 `47f880e`（ZCode Agent 通道，派于口径修正前）、Task-02 `485c07e`、Task-03 `4a3b66d`、Task-04 `65c7098`（后三卡走 opencode/hy4-flash-free wrapper 通道——owner 口径修正：窗口内非禁入执行卡全裁 hy4，勿窄读放量白名单三型）。**事故与裁决记录：** ①Task-03 r1 会话换卷致后台 bash 连坐 orphan（无契约、进程消失、render.ts 半程残留）——按看护规则「进程消失无契约→原令重派」，残留回滚后 r2 成功；②Task-04 执行期停工=计划冲击清单漏列 merge.test「规则多辅」用例（依赖旧 400 封顶）——主审补录辅 B 行 `repeat(120)→repeat(520)` 保 break 语义与 361 钉值（计划 4-5 补录=`bacb0ac`）；③执行期三裁决：1-5B 夹具改解析器原生形态（「N-M **题**」系阶段行非卡，重叠语义=跨卡重复章号，`41cf706`）、空值守卫钉 `==null`（DTO 实为 number|undefined）、lint 基线债务 `6f06205` 顺手修（光谱线合入漏网，L-20261113-01 重演）。**验证链主审亲跑终账：** server 402→416→421→426→**429**（净 +27，只增不减）；lint/根 typecheck/knip 全绿；cargo 本机未装→main.rs 未 cargo 验（与 cliches 行同形目审，随桌面下次编译补验）。**Task-05 闸门（主审跑，replay-gen-landing-1120.ts 离线重放）：** styleDims 1411→600 截→1411/1600 全存活（三共存维全文+六轴锚点齐）；styleRules 382→633 三档案 16 条全注入；fewShot 1746→1500 截且术语先占→1485/2500 范例在前术语截5殿后；task 尾部【本章硬要求】（带 grade）+【文风铁则】前 3 条；章 goal=落地格「H（撞见场：房东×阿美）」。行为翻转=写不出落地→beat_coverage 红灯→rewrite→needs_human（替代旧绿灯空转）。**push：** `0243653..bacb0ac` 九提交推清（ls-remote 一致）；code-review 两轴=Spec 零发现、Standards 两处 Duplicated Code 入 backlog（render 节拍行抽 renderBeat、routes 去重键抽 mergeBeats；另 judgement 项：300/49 魔数入常量、routes 内嵌展开逻辑可迁 settings-import）。**开放项（owner）：** ①实跑验收=重建书（v4 导入）→57 章骨架带落地格→ch1 实跑对照参考小说；②词表单字泛化词（干/手/指/含/骑…）误报权衡待 owner 在 landing-words.default.txt 删减；③阿美原文补蒸主档仍挂账。GUI 未验证（owner 真实测试）。

## DEC-2026-1121-01 [OWNER] 设定集 description/worldview 槽预算 16000→20000（2026-11-21）

**背景：** owner 反馈 16000 限额对更长设定集仍不一定够，令提升至 20000。worldview 槽消费链=设定集导入精炼全文（book.description，v4 实测 13583 字）注入 draft 管线（BUDGETS_DRAFT.worldview）与 outline-suggest/outline-tree-suggest（BUDGETS_OUTLINE.worldview）；导入警示阈值（settings-import.ts DESCRIPTION_BUDGET）与前端计数器（SettingsImportPanel.tsx DESCRIPTION_BUDGET）同值对齐设计，四处须同步改。local contextWindow=524288、总预算≈515k 字符（DEC-2026-1120-04①），+4000 余量无虞且扩槽只对长设定生效、不触发溢出收缩。

**拍板（owner 直接令，主模型亲执不外派）：** 四处 16000→20000（config.ts 两槽+settings-import.ts 阈值+SettingsImportPanel.tsx 计数器）；测试钉值同步（config.test.ts 两处、超长样本 17000→21000 字、v3 断言 <20000）；draft8k/qc/rewrite/planner 档不动。

**执行留痕（2026-11-21）：** 主模型亲执单提交。验证链（亲跑）：lint 零输出、typecheck 全 workspace 0 错、定向 config+settings-import.parse 39 全过、全量测试 server 429+web 144+shared 2=**575**（基线 575 持平，只增不减成立）、build:web 冒烟 3.62s 过、diff 安全扫零真实新增。GUI 未验证（owner 真实测试）点位：设定集导入预览 description 字数徽标上限显示 20000。

## DEC-2026-1122-01 [OWNER] 新书无H（v6 卷级大纲）事故与落地双层防线拍板（2026-11-22）

**背景：** owner 实测《少年阿磊》v6（dev 库 54a67d41）导入后新书仍无 H。取证=dev 库直查+真解析器离线实测：v6 §5 大纲按 11-21 令改为卷级叙述（outline_nodes 10 节点全卷/阶段/叙述卡，章级落地格行 0）→章骨架走 suggestOutline 模型回退→goal/beats 纯铺垫无性事节拍→mustHaveBeats=[]→beat_coverage 空集恒真通过→drafter 无落地硬要求→成品无 H；「每章必落分级制」只是 15712 字 description 里的散文（与 DEC-2026-1120-10「散文输给确定性槽」结论一致）。文风档案「主叙直露」系语气规则非节拍要求，不产出 H 场景。**根因泛化：** 强制链需求驱动——mustHaveBeats 全部三个写入方（apply 章卡/suggest 确定性叠加/PUT 并集）都以「逐章落地格已存在」为输入；书的创作硬要求若只以散文表达即蒸发，任何类型小说同理。**内容侧已修（owner 令「补回来」）：** v6 §5.1 补 23 行逐章落地表（ch1–23 峰值落地格；13 处〔追认〕/〔无〕标记待 owner 复核，清单见 .zcode/scratch/2026-11-22-noh/卷一弧1-4-逐章落地格候选.md；§3.2 钉「落地格记峰值、重场前戏自然抵轻」细则），真 parseSettingsCompendium 离线跑 PASS（23 卡全解析出 grade、无连续两章轻、warnings 空、description 16742/20000、42 人物/8 伏笔不变；probe=apps/server/data/probe-v6-table-1122.ts）。重新导入建带骨架新书=owner GUI 操作（旧 54a67d41 ch1–2 为回退废案可删）。

**拍板（owner AskUserQuestion 裁决=双层防线；decision-critic 有条件支持、无 HIGH_RISK_OBJECTION，四条件全采纳钉计划）：**
**层① 书级落地策略（landing mandate）：** books 加可空列 landing_mandate_json（migration 0014），shared 类型 {mode:'off'|'cadence', heavyEveryN?:number 默认2}；null=off=旧书零回归；纯函数 synthesizeMandateBeat(chapterNo,mandate) 章号奇偶排程（偶=H 奇=L）产 keywords=[] 带 grade 节拍；注入点=queue 拾章前**持久化**（critic 条件1：drafter 与 QC 两消费方必须同源，纯内存注入=假绿），保存语义=先剥离〔书级落地策略〕前缀条目→按当前卡重判→重追加（与 PUT 并集语义配对，防后补卡并存冲突）；BeatRequirement 加 source 标志（critic 条件4：l0「keywords 空+带 grade→只查分级词表 AND 层」的放宽仅对 mandate 条目生效；render.ts 尾部块对空 keywords 跳过「须出现关键词：」空行）；合成 H 节拍最小牙（critic 条件2：≥1 个 H 词命中或 ≥2 个不同 L 词命中才过，不动 DEC-2026-1120-10 既有条目语义）；UI=书籍设置「落地策略」下拉（关/分级制每2章重/自定义N）+ 导入 preview 全书无落地格且 description 含「分级制」字样时提示勾选启用（勾选制不自动猜）。措辞降级（critic 条件3）：不承诺「任意连续两章必现一重」（混合书卡章 L 与合成章 L 可相邻）；needs_human 红灯明细须标「书级 H 未达」归因。
**层② planner 落地格槽（critic 替代案升为主修复）：** blueprint-suggest planner 输出协议每章强制【LANDING】行（H/L（场景）形态），服务端 parseLandingCell 校验、不合格拒收重出（有限重试）；模型落地格与卡叠加并集、卡优先（有逐章卡的书零扰动）。
**否决项：** description 结构化提取（模型猜测违散文结论）；单层方案（owner 裁覆盖面不足）。**成本与风险：** 约 4-5 执行卡+1 migration；needs_human 洪水=低-中（默认 off+勾选闸门）；**NSIS 模板快照 hazard**（新迁移须手工同步桌面端模板，发版卡钉「0014 同步」项）。

**计划真值：** docs/plans/2026-11-22-landing-mandate.md（code-planner 产出，5 任务五查 PASS）。**主审裁决（2026-11-22，计划内已就地修正）：** 层②服务端 LANDING 强制范围=「该章无确定性落地才要求模型出格」（卡有书不付重试成本、无卡书无论 mandate 开关均吃层②红利），mandate 不参与判定；既有 bs.test 三例断言实测核过零破。**裁决②（2026-11-22 T01 执行期停手裁决）**：migrate.test 随迁钉值更新=6 处 user_version 13→14+4 回拨夹具补 DROP COLUMN landing_mandate_json（沿既有 books 增量列夹具形态，先例 0012/0013 钉值更新惯例），属随迁更新非改断言语义，计划 Task-01 步骤 7 与冲击清单 #13 已就地补录。**执行留痕补记（2026-11-22 批次前半）：** 内容侧 owner 双令落地——①弧1–4 十三处追认全过（scratch 候选表冻结归档）；②全书最低 H 程度＝口交：v6 §3.1-1 手交降入调情不算落地、§3.2 细则与表头图例同步、9 个 L 章落地格全部提档含口交文本（真解析器复跑 23 卡全带 grade PASS）；判定侧收口=landing-words.default.txt [L] 节删手交词（手/握/套弄/指/揉），闸门对 L 与 H（H 判=L词∪H词）一律按口交下限判定，注释写明恢复路径。**T01 `c825a2b`** 主审亲跑链绿放行（35 用例+根 typecheck+lint；typecheck 系卡面漏钉环节按 L-20261113-01 补跑）。**T02 `61bcc8d`**（hy4 通道，契约 exit 0 无 flags 零轮转）diff 逐行审全在卡面圈内；执行者全量自报「2 既有失败」**标误**——真身=open.test.ts:41/74/81 三处 user_version 钉值为 0014 随迁漏网（冲击清单 #13 只列 migrate.test，已扩展），主审按裁决②口径直修；修后主审亲跑全量 **server 456+web 147+shared 2=605** 全绿（基线 575 只增不减成立；web +3 系并行会话 d031222/44d51a2 蒸馏入口提交带入）。**T03 `9eb5c9d`**（hy4，契约 exit 0 零轮转）diff 逐行审=expectsLanding 主审裁决形态/重试恒 1/降级不 500/卡优先并集/模型条目不写 source 全落实，新用例 4+3 钉值到位；typecheck 唯一红点=queue.ts:83 TS2367——T02 引入冗余 kind 守卫（计划步骤 3 原令致错，已就地修正），T02/T03 卡面验收命令未钉 typecheck 故卡内未暴露（L-20261113-01 重演；主审每卡亲跑链均含 typecheck 兜住，T04 卡面已补钉），主审直修=无条件调用+注释（polish 已在 :62 分支 continue）。**T04 `70ac0b9`**（hy4，契约 exit 0 零轮转）diff 逐行审=勾选与建书同事务/独立 PUT 不合批/轮询防覆盖守卫/aria-label 钉值落实，新用例 2+2+2。**T05 收口（主审亲执）**：lint 零/typecheck 0/knip exit 0/全量 **server 465+web 151+shared 2=618**（基线 575 净 +43 只增不减，其中 web +3 系并行会话带入）；秘密扫零命中；push 前 code-review 两轴：**Standards 零硬违反**+6 处 judgement call（#1 parseLandingCell 四次解析应缓存、#2 landingErrors 无生产消费=删候选、#3 heavyEveryN 归一三处散落应收敛 shared 单点——三条入下批重构候选；#4 render 节拍格式=并入既有 renderBeat backlog；#5 l0 谓词差异可辩护；#6 select 断言窄化可选）；**Spec PASS**+主审口径追认③④：heavyEveryN 归一取严 ≥2（与 schema 钉值一致）、词表缺失/空时 mandate 条目 fail-open 放行（沿 AND 层跳过先例）——均不改代码仅此处留痕。**GUI 未验证（owner 真实测试）点位：** ①重导入 v6→23 章骨架带落地格→ch1 实跑对照参考小说（落地门翻转+口交下限首验）；②书籍设置「落地策略」下拉三态+自定义 N 保存；③导入面板「启用书级落地策略」勾选（对无落地格设定集 preview 警示后勾选）；④cadence 无卡书 ch1 的【本章硬要求】应现〔书级落地策略〕行。验证链收口完成，push d031222..be130b5 推清（ls-remote 一致）。**词表二次令追记（2026-11-22）：** owner 令手交词恢复但归入调情行列——装载器加未知分节护栏（`bb3a8f3`：任意 [X] 节=节头识别不入库，防被吸进前节；测试 ⑦ 钉值）+ 词表文末 `[调情]` 节收纳 手/握/套弄/指/揉（`363945f`：不入库=闸门仍按口交下限判 L/H，与 v6 §3.1-1 一致；头注恢复路径=移回 [L] 节）。修后全量 **619**（server 466）全绿、typecheck 0、lint 零，push 6c5e2a7..363945f 推清 ls-remote 一致。

## DEC-2026-1122-02 [OWNER] 落地词表外置化：项目默认中性空模板+用户可编辑可视化数据层（2026-11-22）

**背景：** owner 裁决（2026-11-22 口头令）：墨炉是通用项目，当前 H 类词表只是 owner 测试题材私货，项目不应自带默认露骨词表；词表应为**用户可编辑+可视化**数据层（`~/.inkforge/landing-words.txt` + 设置页编辑器 + GET/PUT API），项目默认只留中性空模板（注释+[H]/[L] 两空节无词行→空表=AND 层 fail-open 放行=新用户零落地判定，沿 l0.ts 既有语义）。承接 DEC-2026-1122-01 批次收口，交接自 sess_46bd572e。**执行分工：owner 令本会话调研/评议/规划/执行全型别主模型亲任，子代理全裁撤。**

**未决核查（交接文档两待办，本会话查清）：**
①装载接线=`apps/server/src/pipeline/chapter.ts:31-32` 模块级常量 LANDING_WORDS_PATH（`env INKFORGE_LANDING_WORDS_PATH ?? 编译产物相对路径回源 config/quality/landing-words.default.txt`），`:93` 每次 run 调 loadLandingWords 读盘无缓存→PUT 后下一次 run 生效的前提=路径解析从模块级常量改为按 run 解析函数。装载器未知分节护栏（`bb3a8f3`）已就位，外置后自定义节天然可用。
②装机版词表来源=tauri.conf.json:38 整目录 resources 映射（resources/server/config）+壳 main.rs:84 注入 env 指向包内副本；但 **NSIS 模板（apps/desktop/src-tauri/nsis/inkforge-installer.nsi）grep "landing" 仅 0014 迁移两行（:1525/:5383），无 landing-words.default.txt File 行**（cliches.default.txt 有行 :1511 先例）→**0.2.1/0.2.2 装机包内无词表文件，env 指向不存在路径→loadLandingWords fail-open→装机版落地词表一直为空（AND 层不判定）**，交接文档"装机版永远吃打包副本"前提不成立。hazard 判定：本批清空默认词表=文件保留仅内容变更，模板不需新行；本批顺手补 File 行+卸载段 Delete 行使装机 env 有效化（装机装上中性空模板，运行语义不变仍为空表）。

**评议（主模型亲任 critic 职责）：无 HIGH_RISK_OBJECTION，条件修正 R1–R7：**
- **R1（已裁决 2026-11-22 呈批）用户文件路径：** config.json 先例实际形态=env 优先+`~/.inkforge` 兜底（settings.ts:19 `INKFORGE_CONFIG_FILE ?? ~/.inkforge/config.json`），dev 与装机并不共享同一文件（壳注入 cfg_dir）。评审原推荐 C 案（固定主目录共享）；**owner 呈批复："要考虑普通用户而不是现在的开发环境，本机装机版是为了进行实测"→A 案落地**：沿 config.json 先例形态——新增 `INKFORGE_LANDING_WORDS_USER_PATH` env 优先、`~/.inkforge/landing-words.txt` 兜底；装机壳 release 分支注入 `%APPDATA%\dev.inkforge.app\landing-words.txt`（普通用户词表与库/config.json 同目录，数据归一处）；dev 走主目录兜底；一次性迁移=主目录与装机 cfg_dir 各拷一份（owner 两环境实测均吃到存量）。
- **R2（采纳）** 一次性迁移（现词表内容拷入用户文件）=主审手动做，不进代码；装机版因包内本无词表，无"打包副本压过用户文件"问题。
- **R3（采纳）** 开服 seed 规则砍掉：默认两侧均空后"用户文件缺失且默认非空→复制一次"永不触发=死代码，且与"不带默认露骨词表"精神一致；owner 存量靠一次性迁移，其他用户靠 API/手动。
- **R4（采纳）** PUT 校验节头**不设枚举白名单**：装载器护栏本就"未知 [X] 节识别不入库"，PUT 拒绝 [调情] 类自定义节会与之打架；校验=≤8KB+UTF-8 可解码+节头行格式 `/^\[[^\]]+\]$/`+词行非空；GET 返回补 sections 列表供 UI"其它节"展示。
- **R5（采纳）** 测试冲击面补漏：草案只列 l0.test ⑥；**⑦调情档护栏吃真实默认文件、断言依赖 [调情] 节，默认清空后必破**——⑥⑦一并改夹具（自造临时文件，中性词玉佩/窗棂系先例）；chapter/continue/queue 集成吃真实词表→空表更松，复跑定夺；新增路径解析优先级用例。
- **R6（采纳）** API 形态：`GET /api/landing-words` → `{text,counts:{h,l},sections,path}`；PUT 校验写用户文件回 `{counts,sections}`；生效=下一次生成 run（词表按 run 装载非热切），UI 文案沿阈值先例（"保存后下次生成生效；进行中 run 不受影响"）。路由挂载先例=/api/settings/distill-template（routes.ts:960/962）与 /api/settings/quality（:1420/:1425）。
- **R7（采纳）** 范围 fence：不做逐书词表（backlog 候选记一笔）；UI v1=textarea 原文编辑+解析摘要（H/L 计数+其它节列表+空池"闸门不判定"提示+「H 判=L词∪H词」说明），不做词条 chip 网格；grade 枚举 'H'|'L' 与落地格机制不动；上批重构 backlog 三项（parseLandingCell 缓存/landingErrors 删候选/heavyEveryN 归一）不并入本批。

**计划真值：** docs/plans/2026-11-22-landing-words-user.md（主模型亲任 planner，writing-plans 粒度，呈 owner 批后执行）。**执行留痕（2026-11-22 收口，主模型亲执全链）：** 计划 5 任务全落地——T1 服务层 quality/landing-words.ts 五函数+chapter.ts 接线改 resolveLandingWordsPath() 按章解析+新测试 8 例；T2 一次性迁移两份（943 字节=源一致：`~/.inkforge/landing-words.txt` 与 `%APPDATA%\dev.inkforge.app\landing-words.txt`）+默认词表中性化（750 字节注释+[H]/[L] 两空节）+l0.test ⑥⑦改钉（⑥=空表语义留痕、两节解析能力夹具承接；⑦=护栏夹具化，原吃默认文件断言段删除）；T3 GET/PUT /api/landing-words+路由测试 6 例（env 注入隔离、400 双例、PUT 空串=清空合法）；T4 设置页「落地分级词表」区块+web 测试 3 例；T5 NSIS 模板补 File(:1512)/Delete(:5371) 两行+壳 main.rs:85 注入 INKFORGE_LANDING_WORDS_USER_PATH=cfg_dir/landing-words.txt（cargo check 过）。**收口验证链：** lint 零→全量 **server 480+web 154+shared 2=636**（基线 619 净 +17 只增不减）→typecheck 全 0→knip 0→秘密扫零命中；push 前 code-review 两轴主模型亲审：**Standards 零硬违反**+2 judgement call（routes.ts schemas import 整行字母序重排=diff 噪音可接受；l0.test ⑦ 双读盘钉值形态可辩护），**Spec PASS**（R1–R7 逐条落实无 scope creep）。**GUI 未验证（owner 真实测试）点位：** ①设置页词表区块 GET 渲染摘要与生效路径（dev=~/.inkforge/landing-words.txt）；②编辑+保存→下一次生成 run 生效（进行中 run 不受影响）；③清空词表保存→「闸门不判定」提示；④非法输入（超 8KB/半括号节头）→400 错误文案；⑤装机版实测：词表落 %APPDATA%\dev.inkforge.app\landing-words.txt（迁移件已就位，与 dev 互不影响）。主提交 `cb82be9` push 推清（ls-remote 一致）。**挂账：** 逐书词表=backlog 候选；上批重构 backlog 三项不变；makensis 直编译验证挂下批发版卡（release-022 静检硬门届时跑）。

## DEC-2026-1122-03 [OWNER] 显性度注入修复四方向拍板：targeted 喂样本+QC 评准+显性词池进 prompt+few-shot 默认开+蒸馏尺度维（2026-11-22）

**背景：** owner 反馈（2026-11-22 晚）：《少年阿磊》（v6 设定集导入书）生成正文色情程度远低于源书（仙家/舍友/阿美），即使勾选蒸馏档案。实测诊断（同口径 23 露骨词/万字，读库只读探针）：源书密度 113–179；档案 rules 文本保住露骨词（仙家档案 177.7，内含高硬规则）；ch1 版本链=注入原文样本的 draft 密度 242（超全部源书）→ QC 改写后 revised 43.4（UI 当前展示版），改写回路砍 3–5 倍。主因（planner 复核收窄）：**targeted 重写**（QC 仅报 major 时走的路径）零样本零画像（chapter.ts:332-336；full 模式早已透传 :350-351）；few-shot 开关默认关且重绑静默归零（books.ts:123/:144）；落地词池只进 l0 校验不进 prompt（render.ts:90-107「须显性词」=空要求）；蒸馏七维无尺度维（analysis.ts:15-22）；freqTerms 仅展示不注入。

**owner 拍板（2026-11-22 晚）：** 四方向全修——①改写端喂样本+QC 评准（主因）②词池进 prompt ③few-shot 绑定默认开 ④蒸馏加尺度维（存量档案=owner UI 手动重蒸，不写批量脚本）。时机=词表外置化批次先收口（已满足：cb82be9+0421670 已推）。执行=11 卡全派，**新会话开工**。

**设计定断（owner 四项全部追认，执行时不得擅改）：**
- **D-A plagiarism 零改动：** 检查器（≥15 连续字、QC 循环对 draft 与 revised 全查，chapter.ts:283-294/:384）不动；防改写端误咬走 prompt 护栏（「不得复用连续 15 字以上原文」）。误咬失败形态=hardFail→full→maxRounds=2→needs_human，可见非静默（critic 核实 gate.ts:26-31；best 版本可取 revised，豁免=发布版本失去查抄底线）。观测期记录 needs_human 中 plagiarism 占比，显著上升先改样本摘录方式（分句打散）、检查器仍不动。
- **D-B 重绑语义：** 绑定/重绑→style_fewshot_on=1；解绑→0；手动关闭被尊重至下次重绑；新建未绑定书保持列 DEFAULT 0（不迁移）。
- **D-C 词池预算：** LANDING_POOL_BUDGET_CHARS=300 贪心填充（H 池在前、至少收 1 词）；l0 AND 层仅要求「≥1 H 词或 ≥2 不同 L 词」（l0.ts:191-192），词池=可执行清单非全量字典。
- **D-D 词池/铁则次序：** 【显性词参考】块末位（【文风铁则】之后），task 槽 keep:'head' 截尾时词池先于文风铁则让位；双钉=契约次序断言+管线 4 节拍挤压断言（critic 条件 2 采顺序对调案，否决预算 800→1100 案）。

**评议（decision-critic，2026-11-22）：** APPROVE_WITH_CONDITIONS。条件 1（必修，已修入计划）：任务 06 chapter.test.ts:296 `not.toContain('【文风画像】')` 在任务 05 后必翻红——styleDimsText 不受 fewshot 门控（chapter.ts:208 只判 dims&&axes），计划原「断言保持」论证漏了此半，已改翻钉用例名并纳入预期红标注。条件 2：词池块可把铁则挤出 task 槽（800，截尾）→主模型裁=D-D 对调+双钉，已修入。条件 3（可选）：StyleProfilesSection.test.tsx「七维」用例名文案陈旧并入任务 11 grep 自查。critic 独立复跑全量 636 绿；核实 D-A 链路可见非静默；核实老档案无尺度键优雅降级（inject.ts:60 `?? ''`、parseAnalysis 缺维补 ''、UI fromEntries 全兜底）；预算自洽（BUDGETS_REWRITE 9500→13600，成本约 +30-40%/重写轮，maxRounds=2 封顶）。

**计划真值：** docs/plans/2026-11-22-explicitness-injection.md（11 卡：01-03=③、04-07=①、08-09=②、10-11=④；强依赖 01→02/03、04→05→06、07→08、10→11；测试基线 636 只增不减）。卡面=docs/design/card-exp-2026-1122-01..11.md。执行通道=opencode/hy4-flash-free 限时窗（dispatch_guard 已过；同工作树≤1 卡串行）。收口主审亲执（验证链全序+code-review 两轴+提交五步+GUI 点位清单）。

**观测验收（owner 实测口径，非卡验收线）：** 重跑《少年阿磊》ch1（勾蒸馏档案+词表含 H 池），revised 相对 draft 密度比应从 43.4/242≈0.18 显著回升（建议目标 revised ≥100/万字或 ≥draft 60%，owner 实测定夺）；若仍含蓄化，残留病灶排查序=QC 评准线被忽略→full 重写温度→档案尺度维缺失（未重蒸）。

**执行留痕：**（2026-11-23 补记）owner 令本会话主模型独自完成（不派 opencode/hy4，执行通道变更）。11 卡按强依赖序全部落地，7 提交：c7fa297（③repo+测试改钉）→e017ef8（③UI 文案，GUI 未验证 owner 真实测试）→5bed503（①槽+护栏）→23c32a6（①②评准线+词池）→bac2eeb（④八维+指令）→f870d10（config 钉值连锁：rewrite 预算 deep-equal 补两键，计划外）→d50703d（knip：contract.test 消费 LANDING_POOL_BUDGET_CHARS 导出）。验证链全序绿：lint 零告警→定向各卡→全量 **648**（server 491+web 155+shared 2，=基线 636+12 新用例精确命中，只增不减）→typecheck 三包过→knip 零告警→diff 秘密扫描零新增。code-review 两轴主模型亲执（子代理通道回避露骨过滤器风险）：标准轴 0 硬违规+2 判断项（fewshotOn 三元小重复=卡面逐字形态；taskInstruction 双份模板串=先存形态）；规格轴四方向逐条对症核实、D-A/B/C/D 与 critic 双条件全落、1301 纪律全 diff 中性夹具、l0/gate/landing-words.ts/迁移零改动经 diff 复核。流程偏差如实记录：卡 03/07/08/09/10→11「先红」未单独跑红（红态由断言字符串不存在性保证），卡 01 实测红→绿、05→06 跨卡红实测；计划 grep 三文件漏 NewBookPage.test.tsx（八键连锁）与 config.test.ts（预算钉）、web 共存计数 7→8——均按钉值更新惯例修复。遗留=观测验收（owner 实测）+GUI 五点位（见完成通知）。


## DEC-2026-1123-01 [OWNER] 三反馈拍板：术语表去污双层防线／拆解仿写文件选择补位／装机版数据目录整体搬安装目录+dev 词表兜底改仓库 data（2026-11-23）

**背景：** owner 2026-11-23 实测三反馈。①术语表仍混入角色名——根因=默认蒸馏模板 TERMS 行本身要求「抽取人名/地名/专有词」（analysis.ts:20），解析端仅查非空零过滤（plainproto.ts:383-396）；②拆解仿写仍无上传按钮——ImitationProfilesSection 从未有任何文件选择控件，其余 4 个上传点位（建书/风格蒸馏/剧情光谱蒸馏 shell/设定集导入）均为「隐藏 input+虚线 label+FileReader→decodeTextFile」标准块，仿写=漏补的第 5 点位（截图虚线文案在当前源码与随附 dist 均零命中=装机 dist 快照差异，「仿写无控件」这一实质结论经源码+dist 双路调研证实不受影响）；③词表保存位置应在项目文件夹内——装机版词表+sqlite 库+config+备份导出全落 %APPDATA%\dev.inkforge.app（C 盘），dev 词表落 ~/.inkforge 而 dev 数据已在仓库 apps/server\data，两处不一致。

**owner 拍板（AskUserQuestion 呈报 2026-11-23）：** ①装机版落法=**整个数据目录搬安装目录**（词表+库+config+备份导出同迁，彻底不落 C 盘；否决「仅挪词表」「首启自选」）；②卸载器「删除应用数据」勾选=**勾选连新数据一并删**（追加 RmDir /r "$INSTDIR\data"，语义同旧版：勾=全删不勾=全留）；③通道=混合：三张小卡派 opencode/hy4-flash-free、搬迁卡主模型亲执。dev 词表兜底改仓库 data 目录=同原则默认项未另问。

**设计定断（主模型亲持，沿人物光谱先例）：** 术语表去污=双层防线——prompt 端 TERMS 改「抽取地名/专有词/称谓/器物/组织等世界观术语…严禁人物姓名」、FREQTERMS 同禁、新增 NAMES 报备行；解析端 NAMES 切分口径=spectrum.ts:45，名单非空时对 terms/freqTerms 按 findNameLeak 口径整条剔除 `${term} ${note}` 命中项并记 errors，名单空零过滤（用户自改 distill_template 优雅降级）；ParsedAnalysis/StyleAnalysisDto 零新增字段（无 shared 涟漪）。RULES 行/DIM 特色词汇人名引用=风格性引用不处理（fence）；存量已污染档案=owner UI 重蒸消化，不写批量脚本。

**评议（decision-critic 2026-11-23，有条件支持/普通级，无 HIGH_RISK）：** NSIS 现状逐行核实比预期安全——全模板无 RMDir /r "$INSTDIR"，升级不触发 DeleteAppData（:9691），data\ 天然幸存；三硬修正全采纳：①回退守卫落日志文件（windows_subsystem 无控制台，eprintln 零暴露）；②双副本互锁（旧侧 .inkforge-data-migrated-to 记目标，堵换目录重装二次迁移陈旧库）；③拷贝排除 pid/lock/stale/标记自身、必含 db-wal/-shm、新侧标记 create_new 原子写、试写残留即删。另采纳：孤儿服务占端口跳过 spawn 时留痕跳过迁移（不能无条件提前迁移，防对活库拷中间态）；便携语义钉入（exe 旁 data\=portable 默认，复制 exe 别处运行=数据分叉）；灾备前置=动真实数据前整目录 zip 备份 %APPDATA%（已落 16KB）。卡型归类：非 schema 迁移但搬运生产库+改 release 注入面+卸载语义，就高按禁入边缘处理=主模型亲执、禁走 free 通道（与 owner 混合通道拍板一致）。

**计划真值：** docs/plans/2026-11-23-three-feedbacks.md。**执行留痕（2026-11-23）：** 卡1 术语表去污 `cd307c6`（hy4；主审 diff 逐行复核+亲跑链：定向 44 绿、server 全量 502=495+7 净增、typecheck/lint 零错）；卡2 仿写文件选择 `0ec657d`（hy4；执行者对 decodeTextFile(ArrayBuffer) 卡面笔误按样板正确适配、routes GET 本已走 resolve 展示生效路径故仅 PUT 显式 ensure——两处偏离经主审判为正确适配予以采纳；web 156=155+1）；卡4 dev 词表兜底 `9d1ceeb`（hy4；ensure 迁移 4 例+改钉全显式注入 opts 隔离真实盘；server 506=502+4）；卡3 数据目录搬迁 `6ade1ed`（主模型亲执；cargo test 六例全绿、cargo check --release Finished 零警告；NSIS 卸载勾选 hunk+安装段永不递归删除注释块+README 重放约束两行；灾备 zip=C:\Users\57850\.zcode\backups\inkforge-appdata-20261123.zip）。**开放：** 重打包装机卡 t05（build-dist→tauri build 或 makensis 直编译→装机→首启迁移演练：新根内容齐+旧目录完好+互锁标记+shell.log 留痕+8788 健康+书稿可读）；GUI/实装点位（owner 真实测试）：①设置页词表「生效路径」装机版首启后=D:\inkforge\data\landing-words.txt、dev=apps/server\data\landing-words.txt（旧 ~/.inkforge 只拷不删）；②污染档案重蒸后术语表无人名且 errors 可见「含人名被过滤」；③拆解仿写虚线框点选本地 txt/md 回填样本并可拆解；④卸载「删除应用数据」勾选/不勾双态演练；⑤换目录安装二次启动不拷陈旧库（互锁）。backlog：dev config.json 兜底仍在 ~/.inkforge（同类不同件，owner 反馈仅词表）；装机升级 data 幸存演练随下次发版。

## DEC-2026-1123-02 — 0.2.3 发版两裁决（owner 直答，2026-11-23）

**背景：** owner 令「发版 0.2.3，但发版包内落地分级词表须全清空、不得带个人 DATA（蒸馏档案、API 设置等）一起打包」。code-reader 调研+主审三面复核（cmp 实证包内词表/套话表=仓库 tracked 中性默认字节级一致；NSI 3736 条 File 行源全限 build-dist 中性 resources 产物；esbuild 无 env/define 注入；inkforge.env=壳首启写 placeholder mock 模板 main.rs:20-30；config.json/inkforge.db/用户词表均在 `<安装目录>\data\` 现场生成、零 File 行）→ **现打包形态个人数据无泄漏向量**。但 0.2.1/0.2.2 发版均未做包内数据物理清点（Release 公开，0.2.2 存证有未认证 302 可达记录），本轮须实证闭环。

**裁决①（物理清点）：** 初拍「装 7-Zip 解包」经实测替代——owner 问 WinRAR 可否顶替，实测本机 WinRAR 6.24（D:\winrar）：控制台 UnRAR/Rar 不认 NSIS（「不是 RAR 压缩文件」），主程序 WinRAR.exe 为 GUI（30s 挂起零 stdout）不可脚本化。定案=**双物理证明、零新软件**：a) `makensis /V4` 编译日志=包内容宏展开文件清单（断言 File 行源仅 resources/target 主二进制/tauri plugins 三面，个人面 data\、%APPDATA%、.inkforge、config.json、inkforge.db、landing-words.txt 零命中）；b) 验证专用变体包（stamp-nsi --out+--product-name，墨炉芽共存先例）装临时目录 `/P /D=`，**落盘目录全量文件清单**=清点本体，兼覆模板机制回归+净装零数据路径。7-Zip 不装、WinRAR 不用。

**裁决②（模板机制）：** 0.2.2 挂账「NSIS 静态快照固化盘符」本轮修——已证 tauri build 对模板**原样拷贝**（生成 NSI :30-60 与模板零差异），机器依赖面=3736 条 resources 绝对前缀 + `!define MAINBINARYSRCPATH`（I:\ target）+ `!define ADDITIONALPLUGINSPATH`（C:\Users\57850 tauri 缓存）+ ICON 两行；修法收敛为模板头 5 条 define，由 stamp-nsi.mjs 以脚本相对（import.meta.url）/环境变量（LOCALAPPDATA）计算改写全部六行。失败模式安全（忘 stamp→makensis 对 File 缺源硬报错非静默）。执行=卡 t06（opencode/hy4-flash-free，打包层非禁入型），主审亲跑编译日志清点+全量 664。

**执行留痕补记（主模型亲执发版链）：** bump 0.2.3 八处、stamp 盖章、默认词表头注释 :2 路径修正、.gitignore 加固（*.db±wal/shm）、验证链硬序、build-dist→tauri build、发版静检、变体演练、提交五步→push→tag v0.2.3→Release 上载→digest 三验、docs/release/0.2.3-release.md 存证。

## DEC-2026-1123-03 — 发版链 CI 化两拍板（owner 直答，2026-11-23）

**背景：** 0.2.3 发版门本地已全绿（两轴 code-review 0 硬违反；演练二轮取证：首启前 4131 文件落盘清点个人面零命中、双默认表 cmp 与仓库 tracked 一致、词表生效路径=出厂默认、books=0、env=placeholder、互锁「本安装全新初始化不迁移」行在案、卸载回净后 ARP 正式装机注册无损；卸载残留 19 项系 Delete 行历史混合风格，挂账非本轮引入）。owner 问「打包与测试为何不在 GitHub 完成」；主审答：硬阻碍（模板盘符/用户名硬编码）已由 t06 宏化清除，CI 全新 runner 对「包零个人数据」是**结构性保证**（比事后清点更强），public 仓 Windows 分钟免费、GitHub 直连免代理波动、GITHUB_TOKEN 免 PAT 手工链；CI 替代不了 owner 真实测试与本机旧数据升级路径演练（CI 只能模拟净装）。1123-02 末段留痕系计划态误写为完成态（Spec 轴发现），以本条为准修正。

**裁决①：** 0.2.3 等 CI 链建成再发——本地已验证包（inkforge_0.2.3_x64-setup.exe，sha=eed2a8b4c576f5ca9878b94325536d6d05fee5d74049548b7ed7770aab35bd3f4）作废为参考件、不上载；发版物由流水线从 tag 提交重打。

**裁决②：** 排卡建 `.github/workflows/release.yml` 全链上 CI：tag `v*.*.*` 触发→依赖安装（pnpm 缓存+rust 缓存）→版本门（tag==tauri.conf.version）→全量测试+typecheck+lint+audit --prod→build-dist→tauri build→PE Subsystem 回归→生成 NSI 静态清点（宏形态计数/迁移对/依赖覆盖/个人面零命中）→**正式包验证装演练**（/P /D 净装→落盘清点→首启 health+词表 path+books+env 取证→杀树→卸载）→artifact 存档→Release 自动上载（GITHUB_TOKEN）→digest 回读比对→公开三验；`workflow_dispatch`=验证模式不建 Release。0.2.4 起发版=push tag，验收放行与 GUI 真实测试仍在 owner。

**执行安排：** 计划真值=docs/plans/2026-11-23-ci-release.md（code-planner 产出→critic 评议→owner 审→派卡）；卡拆两张：t07=CI 支撑脚本两文件（release-inventory.mjs 通用化+ci-verify-install.sh 参数化，本地可自证）、t08=release.yml+PE 脚本 CI 适配；首跑调试主模型亲执（REST+git-credential PAT 直连，gh CLI 本机无、不装）。

**终账补记（2026-11-23 晚，发版完成）：** 0.2.3 已经 CI 正式发布——tag `v0.2.3`→commit `1bc6d8c`，run `45177116267` 25 步全绿，Release id 455399069（latest），安装包 65,535,047 B sha256=`171d73e3…` 三方对拍闭环（CI 本 run 本地==服务端 digest==本机整下重哈希）。调试五轮三红三修（Build web 步 `568db43`/checkout depth0 `e1c5853`/剥星号 `1bc6d8c`，根因与形态全文入存证+计划 F1-F6）；critic H1 已闭环（ARP round=2 非空洞实证）。**发版形态就此定版：0.2.4 起发版=push tag，验收放行与 GUI 真实测试仍在 owner，本地链降为参考/兜底。** 全文存证=docs/release/0.2.3-release.md（含 owner 六点实测点位与挂账五项）。

## DEC-2026-1120-06 [OWNER·补录] 高频词总结展示线（2026-11-20，补录于 2026-11-25）

**背景：** 蒸馏输出增设 FREQTERMS 行协议（每行「词组：说明」），合并上限 `FREQ_TERMS_MAX=10`（merge.ts:27），前端展示；当时明示**仅展示不注入**（尚无消费方），注入隔离被写成硬约束。提交 646beb3，基线 389+131；卡面 docs/design/card-2026-1120-freq-terms.md。

**补录说明：** 本条为销账补录（代码注释 `merge.ts:27`、提交信息与前批卡面长期引用本 ID 而日志无档，沿 1120-07/09 先例），细节以 [[freq-terms-batch-state]] 批次账为准。**状态更新（DEC-2026-1125-03①）：**「仅展示」的注入隔离条款被显式推翻——高频词改走独立常注槽；展示面与 FREQ_TERMS_MAX=10 仍有效。

## DEC-2026-1120-07 [OWNER·补录] 建档直选蒸馏档案（2026-11-20，补录于 2026-11-24）

**背景：** owner 装机实测反馈（真实测试二反馈②）：建档时希望能直接选用已蒸档案，不必建完书再跑详情页。主模型亲执已推 `87ae074`。

**裁决：** NewBookPage 向导步骤①建书页内嵌风格档案勾选区（上限 4、首位=主档），复用既有绑定语义与共享 `buildStyleBindBody`；档案列表加载失败降级为隐藏该区（console.warn）不阻断建档；绑定失败不回滚建书，仍走原跳转链路。

**补录说明：** 本条为销账补录（代码注释 `NewBookPage.tsx:64/99/160` 长期引用本 ID 而日志无档），细节以代码与 [[realtest-two-feedbacks-state]] 批次账为准。

## DEC-2026-1120-09 [OWNER·补录] 人物光谱蒸馏（2026-11-20，补录于 2026-11-24）

**背景：** 蒸馏目标矩阵（[[distill-owner-target-matrix]]）人物维度缺口：planner 缺「人物原型谱」参考面。

**裁决：** 新增 spectrum 蒸馏沿 plot 五端点同构：ROLE/NAMES 单行协议（匿名化人物原型 3–8 条；NAMES 不入库、仅程序脱敏兜底校验）；绑定列 `books.spectrum_profile_id`（migration 0013）；注入面=blueprint-suggest planner 槽 `spectrumReference`（drafter/related 红线不注入，与 PLOT 同）；三提交已推，基线 402+144。

**补录说明：** 本条为销账补录（代码注释 `schemas.ts:252`、`books.ts:16/224`、`spectrum.ts:51`、`routes.ts:426/1124` 引用本 ID 而日志无档），全文以 [[spectrum-distill-batch-state]] 批次账为准。

## DEC-2026-1124-01 [OWNER] 生成前融合确认门批次收口（2026-11-24）

**背景：** owner 由 v6 设定集瘦身问题引出「世界观大纲文档 × 蒸馏档案 重合/冲突清洗」功能诉求，追加指认「v6 只是举例，功能不得围绕单份 md 定制」，再痛点陈述「生成前二次确认定偏向，避免正式生成不符合需求（当前反复迭代=没很好融合蒸馏档案）」。方案三轮演进（v1 A/B 类切分→critic HIGH_RISK 采纳降格 v2/v2.1 泛型/v2.2 片段级→owner 痛点重构门形态 v3→critic 复议**撤回异议** v3.1→owner 终拍）；库内诊断实证：今晚书仅绑主档文风规范、weights/dims 空、当晚重蒸阿美/仙家 v2 未绑入——融合机构全在、缺生成前强制过目的门。

**裁决：** MVP=生成前融合确认门（A 类载体驱动片段级剥节行+绑定快照/style 同槽行+LLM 张力对照行〔行协议、可见降级、超时不阻断〕+注入面指纹触发〔直通/重弹/不再提示；mandate 词表不入〕+单事务批量 confirm〔失败中止不入队、门内回显可重试〕；写全复用既有端点，planner 参考类只给绑/不绑不造假选项）。范围外：向导内嵌与书设置清洗按钮（P1 入口变体）、B 类四选一 LLM 裁决（P2）、fewshot 门内管理、词表、mandate 建议、LLM 改写正典。真实测试一律延批次收口（owner 11-24 令，卡级链不变）。

**执行留痕：** 六卡全收（FG-01 迁移型走 ZCode 通道避 hy4 禁入；FG-02~05 hy4 契约 exit0 无 flags；FG-06 主模型亲执）。主审对码修正四枚各带红绿留痕：①限段删除预修、②level-aware 段尾+段锚（嵌套 H3 全承载节剥除空转，计划层缺陷）、③confirm 失败门保持打开（原实现违 N5 门内回显）、④比对键剥编号前缀与行尾；（活体冒烟发现）。基线 664→**710**（server 543+web 165+shared 2 只增不减），knip/lint/typecheck 零，全批秘密扫零；migration 0015 真实库实测。活体冒烟（今晚书真数据）：§7+§10 自动剥、§4/§5/§11 尾行保守保留——P1 原则解挂账=解析器抽取时申报 carriedLines 替代事后字符串匹配；另挂门内逐节组合、向导内嵌、书设置清洗入口、B 类裁决 P2。commit 链 57a816b→3e6b10b→9ac548c→d4045f0→edcba19→7907333→bb9cda7→3a7d468+收口 docs 批；台账=artifacts/dispatch-ledger-hy4.txt；计划完成记录=docs/plans/2026-11-24-gen-fusion-gate.md 尾部。**开放：owner 真实测试点位七项（见计划完成记录）+今晚书门首弹实况验。**

## DEC-2026-1124-02 [主模型亲持·owner 未决免问] 设定集导入纯文本降级分节（2026-11-24）

**背景：** owner 反馈 TXT 文档导入后内容全落世界观、人物卡/卷级大纲/大纲树/伏笔全 0。根因经 code-reader 代码核实：TXT 与 MD 共用解析器 `parseSettingsCompendium`，只认 Markdown ATX 骨架（`settings-import.ts:45-72`），TXT 属契约外输入无降级通道；description=全文兜底属 DEC-2026-1121-01 既定设计不动。方向 A（解析器加纯文本降级分节）/B（只强提示收敛 .md）/C（正文通道）曾以选项形式呈 owner，owner 未应答并授权「你定」，主模型亲持选 A、C 列 S7 非目标。

**裁决：** decision-critic 评议=有条件支持 A、无 HIGH_RISK；异议①卷行须「第」起头或倒装、②编号偏移哨、③裸名与 form A 共用白名单+标签前缀判定、④红线措辞「含 H2/H3 骨架 MD 不变」四条全并入计划规格，条件闭环。TXT-01 四提交（1045ed9/03abbe6/0bcc4b4/af958e3，hy4 契约 exit0 无 flags）主审验收：亲跑定向 49/49、全量 725（基线 710+15 只增不减）、typecheck/lint/knip/秘密扫零、双轴 code-review 无硬违规（Standards 仅判断题级气味 1 条=卷行括号体可提取，留作后续顺手项）。

**活体冒烟与追卡：** 用 owner 真实文件《少年阿磊》世界观剥节稿（v6 母稿剥平残稿）重放：书名/世界观/分级制提示落对，但大纲仍 0 卷 0 卡——暴露计划外输入形态（关键词非行首节标题、编号前缀卷行、全角｜拍平表、年份串假 range）；人物/伏笔 0 系该稿本无对应节，非识别失败。追卡 TXT-02 按补录规格 S2a/S4a–e 修大纲面（计划真值=docs/plans/2026-11-24-settings-import-plaintext.md 补录节；卡=docs/design/card-2026-11-24-txt02-flattened-forms.md）。挂账：剥平稿「N. 非关键词短标题」以编号卡形态出现（撞章号被去重）视真实读数再决；短散文裸名残余面见计划挂账。

**TXT-02 收口补记（同日）：** TXT-02 卡 e3c04f9 验收推清（主审亲跑定向 54/全量 730/链零全绿；执行者 S2a 字符类补「全书」系计划示例自洽修正，采纳）。真实剥节稿重放再暴露三残留→主审直修 6ee6612（红3→绿57，全量 733）：倒装卷行拒冒号尾防引擎行假卷、字母弧段成阶段、plain 散行兜底拒长句/句读收尾。剥节稿终读数 3 卷 17 阶段 23 卡全带落地格零 warning（卷二/三 0 卡系母稿无逐章行，非失败）。另按 owner 需求交付《少年阿磊-完整剥平稿-1124.txt》测试稿（同目录）：42 人物卡/8 伏笔/文风/矩阵全识别、consumed 五节、warnings 空。基线 710→**733**。开放：owner 装机或 dev 环境真实导入两点位（剥节稿+完整稿）。

## DEC-2026-1124-03 [主模型亲持·owner 选项确认] 融合门可读性改造（档案名 + 全门白话化 + 陈旧指纹守卫，2026-11-24）

**背景：** owner 装机实测发截图反馈「让人无法理解」，三点位：①「风格绑定快照」裸显 32 位 UUID，分不清到底是哪本档案；②四选项「保持/权重滑条/维归属/剥 MD 文本」看不懂；③「档案参考（planner）」的「绑/不绑」不知道选完风格往哪边靠。code-reader 核实事实面：门数据唯一来源 `GET /fusion-gate`（`routes.ts:1317-1370` 组 binding），两调用页（`BookDetailPage.tsx:1060`、`NewBookIdeaPage.tsx:334`）只有风格档案列表、无 plot/光谱/仿写列表；服务端有现成按 id 查名 repository（`plot.ts:44`/`spectrum.ts:44`/`imitation.ts:61`/`style_profiles` 先例 `routes.ts:1302`）；confirm 是**持久写**（`fusion/apply.ts:38-136` 单事务写 books 与 book_style_profiles），「不绑」=永久解除绑定、设置面板 Chip 同步消失；指纹输入七键（`fusion/fingerprint.ts:8-15`）不含名称。

**裁决（owner 2026-11-24 选项确认，两项均取推荐项）：**
1. **风格区四选砍三选**：删「剥 MD 文本」假选项，改「保持现状 / 调整各档案占比 / 逐维度选跟随哪本档案」，正文残留只由上方片段勾选唯一决定。decision-critic 已证等价（组件 `:62` 两条路同写 `body.description = report.previewDescription`，strip 从不写 styleBinding），并顺带消除非 MD 书 `previewDescription` 为空串时选 strip 会把简介写空的隐患（`routes.ts:1339-1355`）。
2. **名称走服务端 DTO**：`FusionGateReportDto.binding` 增 `profileNames: Record<string,string>`（查不到的 id 不进 map，**不入指纹**），`FusionGateConfirmBody` 增可选 `fingerprint`；服务端 confirm 时与当下注入面指纹比对，不一致 → 409 零写（守卫在路由层、事务启动之前，`apply.ts`/`fingerprint.ts` 零改动）。critic 指出既有缺陷（非本次引入）：GET 弹门→POST confirm 之间无指纹校验，门悬停期间别处改绑定会在旧快照上静默覆盖新设置（TOCTOU，概率低/影响高）——本次正动 DTO，顺带修成本最低，故采纳。
3. **planner 行**：显示《绑定档案名》，「绑/不绑」改「作为参考/不作为参考」，写明真实后果（永久解除、之后每次生成都不再参考它）；无绑定的行禁用并标「未绑定X档案」。重绑指引取**精简版**「要重新绑定，请到「蒸馏」页里对应档案的绑定框」——critic 判原拟「恢复请到书籍设置」失实（BookDetailPage 无三类重绑 UI，真实入口=`App.tsx:55` 导航「蒸馏」→ `DistillPage.tsx:49` 三节 + `DistillProfilesShell.tsx:283-287` 绑定框），三节全名与绑定框占位名的读码存证保留在计划证据表、屏上不堆七八十字。全门九区块文案白话化（副标题/张力横幅/A 类节与 verdict 三态/风格区/fewshot/错误回显/「不再提示」）+ 标题区滚动 sticky。

**执行安排：** 计划真值=`docs/plans/2026-11-24-fusion-gate-readability.md`（code-planner 产出 → critic 评议 → owner 选项确认 → 主审就地精简 #5f 落档）。两卡串行：FG-A 服务端（`packages/shared/src/fusion.ts` + `apps/server/src/http/schemas.ts` + `routes.ts` + `test/http/fusion-gate.test.ts` 五用例先红后绿）、FG-B 前端（`FusionGateDialog.tsx` + `fusionGate.ts` + 旧钉 9 处随迁 + 新 6 例）。通道=opencode/hy4-flash-free（限时窗 DEC-2026-11-18-01 内、非禁入型，`dispatch_guard --check` exit0）。测试基线起点=本轮实跑（最近存证 ≥733，只增不减）。GUI 真实测试一律延批次收口由 owner 一次做（11-24 令），卡级验证链照旧。

**收口补记（同日）：** 两卡验收推清：FG-A `2affe94`（契约 exit0 无 flags 300s；执行者跑完链未 commit，由主审代提交并直修 web fixture 一行）、FG-B `b46fd7b`（661s）。主审直修共五枚、各带先红后绿：①无辅档悬空「＋辅助」②占比行 undefined/仅选占比时跟随草稿 ③张力区块漏在白话表外（节标题→「正文与档案的冲突对照」、MD 侧/档案侧→正文里/档案里）④文首窗口提示白话 ⑤Spec 轴抓到「主参考行与占比行的《名》缺 title=完整 UUID」→ 新增 `muted()/nameEl()` 单点（兼治 Standards 气味"双查 profileNames"）。双轴 code-review（base `6d88111`）：Standards 零硬违规+三气味（409 文案判类/指纹双写/双查——第三已并掉、前二挂账），Spec 一半做（已修）+一无害超规格。终账 **748**（571+175+2；733→738→744→748 只增不减），lint/typecheck/knip/秘密扫全零。push `6d88111..f6b7906` 五枚，ls-remote 复核一致。载体=dev 起服务（owner 选），用隔离测试库 `apps/server/data/gui-verify-fgreadab`（12:00 删前备份的《少年阿磊》+两份仿形档案，门状态清零），主库未动（owner 令「不恢复，主库保持空」）。**开放：owner GUI 十点位实测中。**

## DEC-2026-1124-04 [主模型亲持·owner 选项确认] 融合门张力行三选把手（2026-11-24）

**背景：** owner 在 dev 载体实测 DEC-2026-1124-03 成果时指出新缺口：门里「正文与档案的冲突对照」逐行给出拉扯双侧面与建议偏向，却**没有任何把手可选边**——例「叙述视角与文风绑定·拉扯」（正文要第三人称限制视角+读者透明律 vs 候选文风强制第一人称/高频生理描写/侮辱称谓），"不管选保留结构优势还是选文风特质都无法抉择"。根因不是渲染问题：DEC-2026-1124-01 给张力行的职责只有"行协议+可见降级+超时不阻断"，**从未配落点**。机制事实（两份 code-reader 调研）：`weights` 只作用于六轴加权均值与样本席位（`style/merge.ts:225-260`、`:307-353`），**不改各档案的维度文本/rules/词汇**；`dimsSource` 取值域只有"档案 id"与共存哨兵 `__coexist__`（`shared/api.ts:404`），非哨兵值在 `merge.ts:207` **静默回落主档**；`inject.ts:60` 对空文本自动跳过该维——故"该维不采用任何档案风格"必须新增哨兵才能表达。张力行协议为五段竖线、`split('|')` 段数零容忍（`fusion/tension.ts:86`），且 `tension.test.ts:40`、`fusion-gate.test.ts:86` 均整对象 `toEqual` 精确断言，扩字段必撞。

**裁决（owner 2026-11-24 选项确认三项 + 主模型对 HIGH_RISK 的回应）：**
1. owner 选：**真给选择权**（每行「不动 / 偏正文 / 偏档案」三选，非仅指引）；「偏档案」的档案来源=**模型点名当默认、行旁给下拉可改**；生效范围=**持久**（与门内其它裁决一致，走既有 styleBinding 落盘链，要改回书籍设置「风格」节「风格档案」面板）；占比类力度=**一步 ±20**（非 ±10、非砍掉）。
2. decision-critic 评议=**有条件支持**，一处 **[HIGH_RISK_OBJECTION]** 针对 `lever='weights'`：权重改不动文风规则文本，对"人称/生理描写"类拉扯近乎无效，"假把手比没把手更伤"，且与门内既有占比滑条逻辑重复。主模型回应=**部分采纳**：保留该把手（owner 明确要它并选定力道），但**行下灰字当场标注作用范围**（只改六轴画像与样本配比、不改文风规则文本）并给"回「调整各档案占比」滑条精调"跳转；`nudgeWeights` 收进 shared 纯函数一处实现、门内只做 ±20 快捷档，不重造滑条。critic 另四条修正**全采纳**：落点档案名**只认该书已绑集合**（未命中/同名多义/无 styleBinding 一律降 `lever='none'` 保留行）；`weights={}` 旧绑定须在 confirm 与 styleBind 两侧**放行空对象**（=legacy 按贡献维数计权、不动权重，不在用户点击时擅自把 legacy 转加权）、门内该类行禁用并说明；哨兵分支必须插在 `merge.ts:207` 回落之前，且**测试须断言到 prompt 注入文本层**（只断言落库值会漏"点了等于没点"）；`BookDetailPage` 逐维下拉必须加哨兵 option（否则 state 是哨兵而 select 回显空白=UI 欺骗）。
3. 协议形态：`TENSION:` 行扩 6 段（末段落点：`维度=<八维名>` / `占比=<档案名>` / `门外`），解析器**段数双收**（5 段旧格式→落点缺省 `门外`；>6 段仍丢行计 invalid，保持现状语义），非法落点降 `none` 不丢行，防"模型少给一段就整批降级"。

**执行安排：** 计划真值=`docs/plans/2026-11-24-tension-levers.md`（code-planner 产出→critic 评议→owner 选项确认→主审核计划采纳 planner 补钉 P-1~P-4：无绑定按 `none` 渲染/门内逐维下拉也补哨兵项/routes.ts system「五段」文案同步六段/zod v4 放行落点=superRefine 空对象分支）。四卡**串行**（同工作树 ≤1 卡）：TL-1 协议与 DTO（`tension.ts`+`shared/fusion.ts`+`routes.ts`+两测试）、TL-2 引擎哨兵（`shared/api.ts`+`merge.ts`+merge/chapter/polish 三测试）、TL-3 校验放行与设置侧回退（`schemas.ts`+`BookDetailPage.tsx`+style/fusion-gate/BookDetailPage 三测试）、TL-4 门内三选与合并落盘（`shared/fusion.ts` nudgeWeights+`FusionGateDialog.tsx`+shared/组件测试）。禁改 `apply.ts`/`fingerprint.ts`/六轴与样本席位算法/`books.ts` 双写/applied-skipped 语义。通道=opencode/hy4-flash-free（限时窗内、非禁入）。基线起点=TL-4 收口数 781，只增不减。GUI 仍属 owner 真实测试：张力行三选补完后由 owner 复测该点位，v0.2.5 发版等实测放行。
## DEC-2026-1124-05 [owner 拍板·形态主模型选] 风格维度八并六 + 存量读时别名不重写（2026-11-24）

**背景：** owner 于 dev 载体实测张力三选（DEC-2026-1124-04 交付面）期间追加并维诉求：八维表（节奏/对话/描写/情感基调/尺度/写作特点/特色词汇/章节结构）过细，且门里「叙述视角与文风绑定」类冲突没有对应维旋钮——视角/人称/POV/心理距离从来不是维名，只藏在「写作特点」档案文本里。机制事实（code-planner 调研三条修正，已入计划 §2.3）：①风格维度文本实存 `style_profiles.rules_json` 的 `dims` 键（**不是** `structure_json`，后者属 imitation/plot/spectrum）；②`schemas.ts` 两处 dim 键校验是读 `STYLE_DIMENSIONS` 常量的自定义校验（非 z.enum/字面量）→ 常量翻六维后写路径自动拒旧名、校验代码零改动；③「叙述视角」全仓无字面量，仅 `tension.test.ts:63` 的 `维度=视角→none` 语义承接（DM-3 折算销账）。崩点复核：读时别名不会键错位崩（`parseStyleBundle` 不按维名迭代、`inject` 以 `??` 容缺），真风险是旧键被静默忽略致文本落空 → 读侧三口（contentFromProfileRow/parseStyleBundle/getBookStyleBinding）+档案详情口必须接线并以红例钉死。

**裁决：**
1. owner 2026-11-24 拍板八并六：`语言与描写`(=对话+描写)、`特色词汇`、`结构与节奏`(=节奏+章节结构)、`情感基调`、`尺度`、`叙述方式`(=写作特点，吸收 视角/人称/POV/心理距离)；**第九维「叙述视角」取消**（不入维表，仅张力落点层折算承接）。
2. 存量数据**不重写**（owner 原话「维持不动，拿来作参考」）：五份存量档案与旧快照库内字节零变化，改**读时别名**——`mergeLegacyDimTexts`（旧组文本按旧表序「；」拼接、新键优先防双拼、trim 去重）与 `mapLegacyDimSource`（旧维绑定归组，组内异值按 `__coexist__`>`__none__`>主档 优先级折算并记 splits 诊断灰字文案，经 `StyleBindingDto.legacySplits` 透传前端）；写侧经常量自动六维。
3. 形态=**甲：真改维度表常量**（非丙「只并 UI 组」）——主模型提案、owner 选项确认。
4. 蒸馏模板加两句定向要求（owner 诉求）：`叙述方式` 显式覆盖 叙述视角（第一/第三人称）、人称与 POV 落点、心理距离（贴身内窥/旁观疏离）与心理描写手法；`语言与描写` 注明含对话腔与描写腔。旧名 DIM 行在写路径（蒸馏解析）记 errors 丢弃不并入——存量档案靠读时别名兜底；`app_meta.distill_template` 存量自定义模板不迁移（旧模板重蒸旧名行丢、缺行补空，属预期，用户自改模板即恢复）。

**预期现象（不当 bug 修）：** 指纹 face 含 styleBinding 整对象（归一后 dimsSource + 新增 legacySplits）→ 旧书首次过门指纹不一致门重弹一次；confirm/PUT 再冻结时自动产六维快照，旧键自然淘汰、无迁移代码。

**执行安排：** 计划真值=docs/plans/2026-11-24-style-dims-merge.md（code-planner 产出+主模型自审五查）。四卡**串行**（通道 opencode/hy4-flash-free 限时窗内、非禁入型）：DM-1 shared 六维表+别名纯函数+三口接线+全仓钉值随迁（14 测试文件只随迁不删例）；DM-2 蒸馏模板六维化+parseAnalysis 报错文案「现行六维」；DM-3 张力落点 `foldDimName` 折算（旧八维名 + 视角/人称/POV/pov/视点→叙述方式；`维度=描写密度`/`维度=叙述视角` 仍 none）；DM-4 web 六组展示+legacySplits 两处灰字提示+「七维」标签修正（既有屏显 bug：`StyleProfilesSection.tsx:349` 实为八维标七维，DEC-2026-1122-03 加维时漏改，顺本批统一改「六维」）。禁改红线：merge.ts 六轴(:225-260)/样本席位(:307-353)/逐维判定回落(:186-223) 本体、inject.ts、fingerprint.ts、apply.ts、books.ts setBookStyleBinding 双写、`apps/server/data/**` 一切真实数据。基线起点=TL-4 收口数 781，只增不减。GUI 归 owner 真实测试，v0.2.5 发版等实测放行。

**执行留痕（2026-11-25 凌晨收口）：** 四卡 hy4 通道全部验收合入：DM-1=`a281f9b`（执行者按纪律停 F4 卡外红，主审直修 `fusion-gate.test.ts` 两行钉随迁后代提交）、DM-2=`ffb3e95`、DM-3=`0362ef8`、DM-4=`6ef6471`。测试终账 **799**（781→789→793→796→799 只增不减，每环主审亲跑）；`apps/server/data/**` 全程零 diff=「存量不重写」红线实证。planner 冲击清单两处勘误入档（pipeline/polish 路径笔误；fusion-gate.test 误标「不动」实需随迁），执行者两处正确适配（E2 异值夹具、polish 按实际文件）均记计划完成记录。GUI 归 owner 实测（六组下拉/分裂灰字/六维标签/旧书首过门重弹观察/旧维名 PUT 400），随 TL 批点位一次做完；v0.2.5 发版等实测放行。

## DEC-2026-1125-01 [主模型直做·owner 选项确认] 蒸馏六维统一单维字数下限机制（DF 批，2026-11-25）

**背景：** owner dev 实测：仙家档案重蒸 V3（今日 09:26）不如 V2（11-23）详细，两者同源于阿美大源文（hash 8dade…）、均以 v1 为 base 重蒸。定量：dims 总字数 V2=434（均值 ~54/维）vs V3=261（均值 ~43.5）；合并维「语言与描写」V3=42 vs V2 两段合计 115，「结构与节奏」48 vs 100；连恒等映射三维也同步缩水 15-20%。同日两次 run 波动小（08:24 run 总 293），系统性缩水非采样噪声；terms/freqTerms 反而更满（7→9、3→8）。根因=六维指令对 DIM 行无单维量目标（「每维一行」被执行成单行粒度；RULES/TERMS/FREQTERMS 均有数量目标唯独 DIM 没有）；`app_meta` 无自定义模板（仅 quality_score_threshold），「旧八维模板残留致 DIM 整批丢弃」假设排除；nudgeWeights/张力三选/splits 不在蒸馏调用链。已入库档案无编辑端点、重蒸不注入旧内容（base_profile_id 仅记账）。

**裁决（owner 选项确认）：**
1. 三层强制逻辑认可：指令显式量条 → 解析端逐维校验不达门槛带反馈自动重试一次 → 仍不达草稿标 warning 人工补；证据词数量不进硬校验、只留指令建议措辞。
2. 合并维**不**要求双倍内容（owner：「再要求不低于旧维=白合并」）——采**六维统一单维字数下限 = 70 字/维**。
3. 仙家 V3 数据不动：只修机制管未来蒸馏，不做重蒸验收。

**执行安排：** 计划真值=code-planner 产出 `docs/plans/2026-11-25-dims-floor.md`（卡面 `docs/design/card-2026-11-25-df-planner.md`，通道 opencode/hy4-flash-free 限时窗 DEC-2026-11-18-01 内、非禁入型，dispatch_guard --check exit 0）。计划回账交 owner 审后再派执行卡。测试基线起点=最近存证全量 804，只增不减；回归测试最少三点位（校验触发重试/反馈内容/warning 透传）+边界例，先红后绿。若计划含 web 显示改动，GUI 真实测试延批次收口由 owner 一次做（11-24 令）。

**审批注记（2026-11-25）：** 计划回账主审验收通过，owner 选项批准照计划六卡串行（DF-1→DF-6），首卡 DF-1 派 opencode/hy4-flash-free。

## DEC-2026-1125-02 [owner 拍板] 人物光谱蒸馏容量放宽：3-8 → 3-16 条 + 抽样/注入预算联动（SP 批，2026-11-25）

**背景：** owner 实测《少年阿磊》设定集导入（42 人物卡）后光谱蒸馏只出 8 原型。code-reader 调研定性：非丢数据——输入本来就不是人物卡，而是原文均匀抽样（8 段×2000 字≈1.6 万字，`style/sample.ts` 与剧情蒸馏共用），prompt 明文「ROLE 行 3-8 条」+ `spectrum.ts:79-81` slice(0,8) 硬截断 + `schemas.ts:267` max(8)，聚类匿名是 DEC-2026-1120-09 有意设计；planner 注入槽仅 600 字（drafter 不注入红线不变）。owner 判断多人群像书承载不足，拍板放宽。

**裁决（owner 选项确认两问：方向=放宽上限+扩预算；参数=A 温和版）：**
1. ROLE 条数上限 **8 → 16**（三处同步：prompt「3-16 条」、`spectrum.ts` slice、save schema max(16)）；下限 3 条与「不足 3 条判失败」语义不动。
2. 抽样预算 **maxSegments 8 → 16**（segmentChars 2000 不变，≈3.2 万字/次）——只改 spectrum.ts 调用点入参，`sampleReferenceText` 默认值与他线共用口径不动。
3. planner 注入预算 `spectrumReference` **600 → 1500 字**（够放 16 行×~90 字）；脱敏重蒸机制保留，成本上升已知晓接受。

**执行安排：** 计划真值=code-planner 产出 `docs/plans/2026-11-25-spectrum-capacity.md`（改动面小、单卡量级，无重大架构决策故不另派 critic）。通道=opencode/hy4-flash-free（限时窗至 2026-12-02 内、非禁入型）。测试基线起点=DF 批终账 815，只增不减；钉值随迁点位：schema max、slice 截断例、prompt 条数文案断言、注入预算断言。存量已入库光谱档案不重蒸不迁移。GUI 归 owner 真实测试延批次收口一次做（11-24 令）。

**执行留痕（2026-11-25 批次收口）：** 三卡全过验收：SP-P-1=`03b3562`（hy4，diff 逐行审四钉值全中）、主审直修注释=`0658fd7`（:72 过时「8×2000」同步——本轮调研曾被此句误导）、SP-P-2=`fdf5ba8`（hy4，守 grep 确认 plot :226/:248 未动）、SP-P-3=`ad74070`（hy4，:456 唯一 1500、其余三槽 600 字面量不动）。主审亲跑验证链终账=**818**（server 610+web 196+shared 12，基线 815→816→817→818 只增不减）；typecheck/lint 全绿。卡面/计划归档=`0186c7a`。GUI 无变化（纯服务端钉值），owner 实测点位=零。

## DEC-2026-1125-03 [owner 选项确认·decision-critic 评议] 四反馈批：高频词强化+接线 / 蓝图 seed 扩展 / planner 接线补洞 / 批量蓝图 / 光谱→人物卡（FB 批，2026-11-25）

**背景：** owner 四条反馈——①高频词蒸馏能力依旧较弱；②小说续写应以光谱档案为根基用 AI 生成人物卡；③世界观与剧情大纲同样无法利用来续写；④蓝图应支持先手写部分情景/剧情再由 AI 扩展补充。事实真值=`docs/design/research-2026-11-25-four-feedbacks.md`（code-reader 调研，锚点抽查全命中）；decision-critic 四档「有条件支持」无 HIGH_RISK，评议全文随批归档。

**裁决（owner 选项确认逐项）：**
1. **F1 高频词**：指令强化（指令加显式量条=每行说明 ≥30 字+须含语境/功能、纳入 DF 同款「缺口带反馈重试一次+warning 透传」；**保留「无则省略本行」逃生门——硬下限只对「写了但不足」触发，样本真无高频词不得被重试强造**）＋注入接线=**独立常注槽（与 styleRules/styleDims 同族，不受 fewShot 开关门控）**——主模型/critic 原荐 A（随 fewShot 块与 terms 同等待遇），owner 终裁 B。FREQ_TERMS_MAX=10 不动；DF-5 自定义模板下限不变量测试随迁到 FREQTERMS。显式推翻 DEC-2026-1120-06 注入隔离条款（该条补录已随批入日志）。
2. **F4 蓝图 seed 扩展**：blueprint-suggest 输入 schema 增可选 seed 字段+前端「基于已有草稿扩展」按钮；保用户手写=**服务端确定性合并**（critic 实质修正、owner 采纳：seed.beats 原样置前、模型补充 beats 按 trim 全等去重追加、goal 非空以 seed 为准、mustHaveBeats 沿现 PUT 并集）；畸形 seed→400/忽略+warning 禁 500；`BookDetailPage.test.tsx:103` mock 随迁；expectsLanding 判定保持现状写进卡面。
3. **F3 planner 接线补洞**：blueprint-suggest 给 worldview 独立槽（预算 ~2000 字=拍板数，附「超预算截断」warning 可观测）+`plotReference` 600→1500 对齐 spectrum；排 SP-P-3 之后合入（同撞 routes.ts 槽区，已满足）；`blueprint-suggest.test.ts:45,72-75` task 槽断言随迁；renderBlueprintTask 移除【书籍简介】行的签名变化随迁全部调用方。**已知边界（critic 链条真相，写进决策）**：planner 槽须经「每章手动点 AI 建议→PUT 保存」生效——挂机续写不会自动吃档案。
4. **F5 批量蓝图建议**（owner 裁并入本批、接受容量挤压）：续写书对全部无蓝图章节一键批量生成，逐章串行队列（现状=`POST /api/runs` 对 blueprint-less 章直接 400）。
5. **F2 光谱→AI 实例化人物卡**（排最后=弹性阀）：行协议禁 JSON；解析产物 `{name, baseSetting}`，**baseSetting 须为 JSON 对象字符串**（renderCharacterCards 消费形态）；重名在草稿层标 warning（批内互撞+与既有卡撞名），保存撞 UNIQUE/409 前人已在审；单次 ≤8 张分批；张数>spectrum 行数行为钉死（同原型多卡）；未绑定书=按钮禁用+指引不静默隐藏；characters 槽 8000 超限行为带断言。
6. **执行序**：SP 批已收口 → **F1→F4→F3→F5→F2**；计划真值=code-planner 产出 `docs/plans/2026-11-25-four-feedbacks-batch.md`（本批五 feature 合并一计划）；通道=opencode/hy4-flash-free 串行、同工作树 ≤1 卡；测试基线起点=818 只增不减。GUI 归 owner 真实测试延批次收口一次做（11-24 令）。

## DEC-2026-1126-01 [OWNER] 绑定迁书页：剧情/光谱绑定条各归各区（2026-11-26）

**背景：** owner 实测反馈：剧情档案、人物光谱档案的绑定不应在「蒸馏」页做，应像风格档案一样在小说书页绑定（书页已有世界观与剧情大纲卡片、人物卡分区）。主模型以 AskUserQuestion 选项形式逐项呈报（推荐项标注、每选项附后果）。

**拍板（owner 亲决）：** 书页绑定控件形态=各归各区——人物卡分区顶部加「人物光谱档案」绑定条；世界观与剧情大纲分区的剧情大纲文本框旁加「剧情档案」绑定条；样式对齐现有 StyleBindPanel（select+保存绑定/解绑按钮组合）；风格面板本身不动。保存/解绑走既有 PUT `/api/books/:bookId/plot` 与 `/api/books/:bookId/spectrum`，后端绑定路由零改动。

**落实：** 计划真值=docs/plans/2026-11-26-bind-relocation-prose-draft.md（BR-2；执行序先立书页入口、后摘蒸馏页入口，全程不出现绑定无入口窗口）。执行留痕批次收口补记。

## DEC-2026-1126-02 [OWNER] 蒸馏页删绑定控件保列表 + 只读徽标 boundBooks（2026-11-26）

**背景：** 与 DEC-2026-1126-01 同轮 AskUserQuestion 呈报。

**拍板（owner 亲决）：** 蒸馏页卡保留新增/编辑/删除/指纹（structure 行/版本/查看/自评/重新蒸馏）等列表管理，去掉绑定下拉和按钮；卡片行上加只读徽标显示该档案当前绑在哪本书。server 三 list 端点（style/plot/spectrum）响应逐条附 `boundBooks: Array<{id,title}>`——plot/spectrum 走 books 镜像列反查、style 走 book_style_profiles 关联表反查（辅档命中）；仓库层返回形状不动、无新迁移。

**落实：** 计划 BR-1（server 数据链 `listBooksBoundToProfile`）+BR-3/BR-4（蒸馏页共享壳瘦身与徽标）。执行留痕批次收口补记。

## DEC-2026-1126-03 [OWNER] 风格蒸馏页绑定入口一并摘掉：三类统一「列表归蒸馏页、绑定归书页」（2026-11-26）

**背景：** 与 DEC-2026-1126-01/02 同轮呈报。核实现状：蒸馏页风格卡今日已无绑定入口（grep 全文仅 409 删除保护文案与错误文案命中「绑定」）。

**拍板（owner 亲决）：** 风格在蒸馏页的绑定入口一并摘掉——三类统一「列表归蒸馏页、绑定归书页」，绑定唯一入口=书页。现状已无入口 → 落地为守护断言（断言风格分区无绑定 select/按钮）钉死不回潮，非删除动作。

**落实：** 计划 BR-4（守护断言）。执行留痕批次收口补记。

## DEC-2026-1126-04 [OWNER] 蓝图直输散文：draftText→AI 扩写，合法 JSON 原路不动（2026-11-26）

**背景：** owner 实测反馈：蓝图编辑卡片直输纯中文散文草稿时，点「基于已有草稿扩展」报红字「当前蓝图草稿不是合法 JSON，无法作为扩展种子」被拒；owner 裁定：对直接输入文字的用户，「直输草稿→AI 扩写」才是正确方式。主模型 AskUserQuestion 呈报。

**拍板（owner 亲决）：** 非 JSON 草稿不再拒绝，作为新字段 `draftText` 发给 blueprint-suggest，由 LLM 扩写成完整蓝图 JSON 回填文本框（planner 草稿槽 budget 3000、head 截断+超限 warning）；合法 JSON 仍走现有结构化 seed 确定性合并路径（mergeSeedIntoBlueprint 语义不动）；空草稿就地提示不发请求；默认「AI 建议蓝图」按钮恒不传 seed/draftText（R-F4-3 语义钉死）；批量端点不吃 draftText。

**落实：** 计划 BR-5（server）+BR-6（web）。执行留痕批次收口补记。

## DEC-2026-1126-05 [OWNER] 仿写档案并入统一口径：四类「列表归蒸馏页、绑定归书页」（2026-11-26）

**背景：** 本批前四项拍板后 owner 追加第五项。此前计划曾将仿写分区（ImitationProfilesSection，挂蒸馏页风格档案区下，自带绑定下拉）划为「本批零触碰、留 owner 后续批次定夺」；owner 拍板要旨中「书页绑定控件各归各区」等的「等」字覆盖仿写——仿写不再留待后续批次。主模型 AskUserQuestion 呈报。

**拍板（owner 亲决）：** 仿写档案分区并入本批统一口径——四类档案（风格/剧情/光谱/仿写）全部「列表归蒸馏页、绑定归书页」。书页风格档案区（sec-style）加「仿写档案」绑定条（复用 ProfileBindBar，走既有 PUT `/api/books/:bookId/imitation`，后端零改动）；蒸馏页仿写卡删绑定下拉/按钮保列表管理+只读徽标（GET `/api/imitation-profiles` 附 boundBooks，反查复用 DEC-2026-1126-02 通道扩 imitation kind，镜像列 books.imitation_profile_id/迁移 0005、无新迁移）；融合门重绑指引文案同步改指书页（原指引指向蒸馏页绑定框，随本批摘除失实）。

**落实：** 计划 BR-7a（server 反查）+BR-7b（web 双端）；原计划 §2.4.5 仿写零触碰条款作废。执行留痕批次收口补记。

## DEC-2026-1126-06 [OWNER] 长章输出预算自适应，上限 512000（2026-11-26）

**背景：** 《阿美》第 7 章续写事故：三次生成 completionTokens 全部正好顶格 8192（config.ts:163/174 local/cloud 硬编码），中文约 3.3 token/字 → 单次输出天花板 ≈2500 字，6000 字目标在 token 层结构性不可达，正文停在半截拟声词。AskUserQuestion 呈报拍板。

**拍板（owner 亲决）：** 自适应输出预算——按目标字数×比率＋余量估算，上限调整为 512000。实现细则（主模型定）：不做运行期 /models 探测，clamp 用 config contextWindow 静态值（现实用量永不触顶；iq3_s 实际 n_ctx=393216 vs 硬编码 524288 差异留注释痕）；比率 4.0 token/字、余量 2048、prompt 预留 4096、floor 1024。

**落实：** 计划真值=docs/plans/2026-11-26-output-budget-stitch.md T1。执行留痕批次收口补记。

## DEC-2026-1126-07 [OWNER] finishReason 落库＋顶格续写拼接回路（2026-11-26）

**背景：** 同轮呈报。finishReason 已在 provider 层采集（anthropic.ts:75/:109-128）但全 src 零消费，截断静默入库、rewrite 轮对不可能达成的目标空转两轮。

**拍板（owner 亲决）：** 续写拼接回路——检测到顶格（finishReason=length）从断点续写再合并，而非整篇 rewrite；finishReason 落库优先 JSON 字段通道（params_json/run_steps.output_json），避免新迁移。

**落实：** 计划 T2（stitch.ts＋mock.ts finishReason 覆盖字段＋回路接线）。执行留痕批次收口补记。

## DEC-2026-1126-08 [OWNER] characters 槽护栏入开发批次；本书数据补齐归 owner UI（2026-11-26）

**背景：** 同轮呈报。事故中注入的 6 张人物卡全是设定集群像原型且第 1–6 章正文零出现，真正的主角/阿美/阿泰无卡——draft 把偷情双方写成赵启帆+马春桃、卡片细节原样入文；ch2–6 无摘要致 continuity 槽空转。owner 反问「是因为数据缺失导致的？」，主模型分症状答清（重复/矛盾/视角摇摆=注入污染＋小模型能力；中断/字数=纯代码）。

**拍板（owner 亲决）：** 加管线护栏入开发批次——characters 槽只注入本章蓝图涉及人物；补卡/批跑 summarize 属 owner UI 操作。缺卡检测不做中文人名抽取，复用 L1「人物一致」blocker 通道（事故中已抓到）。

**落实：** 计划 T3（roster.ts＋零命中全量保险丝＋warning 落 run_steps.output_json）；T4=owner 实测点位。执行留痕批次收口补记。

## DEC-2026-1126-09 [OWNER] 主生成模型切 iq3_s（Qwen3.8-Flash-Next），长篇不用 IQ3_XXS 小档（2026-11-26）

**背景：** 同轮呈报。IQ3_XXS 极限量化档 CJK 长篇典型句式回环；owner 已自行把 ~/.inkforge/config.json STRATA_MODEL 改为 iq3_s，实测在线 n_ctx=393216。

**拍板（owner 亲决）：** 换更大档跑长篇；小档只留短测试题。非代码任务，本批执行方式＝主模型亲执（三卡互锁 chapter.ts 天然串行＋hy4 首张计划卡 CHAIN_EXHAUSTED 事故按令兜底）。

**落实：** 批次收口验收点位=owner 补数据后重跑第 7 章（字数落带、结尾自然、人名零渗入、finishReason/stitchSegments 读数正常）。执行留痕批次收口补记。

## DEC-2026-1126-10 [PROXY-DECISION→RATIFIED] 补摘要确认弹窗+设定集精炼批：四项裁决与计划放行（2026-11-26）

**背景：** owner 反馈①章节点击补摘要无反应（根因=同步 LLM 全程 await 无 loading 的反馈缺失型假死，非接线断裂、非近期回归）②补摘要应由 LLM 生成后用户编辑确认；追问 64K 上下文模型的字数上限（40475 字设定集超 20000 预算警示）并要求给项目加精炼功能。三轮 code-reader 调研+decision-critic 评议（有条件支持，四闭环条件全采纳）。

**拍板：** D1 弹窗编辑范围=B 加强版（摘要可编辑；伏笔/人物状态逐行展示可勾选剔除并标注生效结果；节拍只读折叠）[owner 追认 2026-11-26]；D2 伏笔复活缺陷本批顺手修（planted 与全书同名含已回收比对，先钉现状再改）[owner 追认 2026-11-26]；D3 预算上限不手动调，以模型自适应做调节，混用账/档位接线仅注记不开任务 [owner 亲裁]；D4 精炼=单次 LLM + 分块 map-reduce 兜底（大窗口单次直精，输入超阈或小窗走分块）[代决推荐后 owner 改判加做分块]。

**落实：** 计划真值=docs/plans/2026-11-26-summary-confirm-refine-budget.md（hy4 计划卡产出+增补卡修订，主审通过）；执行拆卡 C0-C9 见计划「拆卡表」节，全走 hy4 限时窗（非禁入型）。GUI 黑盒必须真模型或带延迟 mock。

**派卡台账：**
- C0 run1=空跑推翻（契约 exit 0 但 files_touched=[]、domain.ts 反向删 refine、api.ts 零追加、末尾试图提问）；同令重派。
- C0 run2=验收通过：commit fec9fb0，diff 与计划 T0 逐字一致；主审亲跑 shared typecheck 零错+vitest 12/12；server 连锁红（Record<StepName> 缺 refine 键）为预期、由 C1 收口。执行者申报的计划缺口已补令：runs.ts STEP_ORDER 划入 C1 写集（refine:5 占位）。
- C1=验收通过：commit 73e1107，写集四文件（含主审②b补令 runs.ts）diff 逐行一致；主审亲跑全链 typecheck 零错+config.test 13/13。
- C4=验收通过（含追认越权）：commit 6c5858e，client.ts 符合计划 T4 签名；执行者动了写集外 BookDetailPage.tsx——理由成立（T4 硬验收物理绕不开消费者），提交信息如实申报最小适配并声明 C6 接管；主审追认。BookDetailPage.test.tsx 44/44 亲跑绿（:185 回归完好）。C6 开工基线=含此两段式代码。
- C5=验收通过：commit 70a5f03，写集两文件纯新增零越界；六类标注文案按计划归 T6 拼装、组件 props 逐字渲染（边界正确）；交互锚点齐（label/aria-busy/details/error testid/elapsed setInterval）；主审亲跑 6/6 绿，web 基线 209→215 只增。
- C2=验收通过：commit 8d72444，写集两文件精确匹配；D2 先红后绿全程留痕与计划步骤逐条吻合（钉现状绿→实现后翻红→改断言绿）；主审亲跑三件测试 39/39+全链 typecheck 零错；server 基线 650→656 只增。
- C3=验收通过：commit a18bb30，写集三文件精确匹配（import.test.ts 首例按新契约迁移、次例断言字面未动）；路由层钉值抽验逐条对上（guard 顺序/AbortController 断连即止/502 可读错误/stale-base-version 409 中文文案）；主审亲跑定向 10/10。
- C6=验收通过：commit 825018a，写集两文件精确匹配（基线=C4 追认的两段式代码上继续接线）；单在途锁+取消不落库+六类标注本地推导传 T5 props；延迟 mock 3100ms 硬步骤已走通；主审亲跑 BookDetailPage.test 48/48（:185 回归逐字保留），web 基线 215→219 只增。
- C7 run1=进程消失无契约（16:08 起跑约 49 分钟静默，止于侦察段；工作树零改动）；同令重派 run2。
- C7 run2=进程消失无契约（16:58 起跑即静默，末动作查计划文件大小返回空；疑似过滤器毒丸同型死法）→看护接手会话按原令重派 run3，附防过滤器条款（不连主库/输出与提交信息禁引原文）+非交互禁提问+files_touched 非空；10 分钟看护计时器已挂。
- C7 run3=验收通过：commit d7236b0，写集四文件精确匹配；diff 对照计划 T7 钉值逐条一致（触发 OR/段尺寸/40475→4map+1reduce/窗口边界 80000·65536·22143/失败口径不回填/per-call 超时共享 signal）；主审亲跑双文件 33/33 绿+全链 typecheck 零错。执行者自报基线 server 661→672，与台账前值 656 有 5 之差（口径漂移），收口全量核对时以实测锚定。防过滤器条款生效（提交信息零原文引用）。
- C8=已派（hy4，前置 C3✓+C7✓）∥ C9=已派（hy4，前置 C4✓+C7✓），双槽并行、写集互斥；两卡指令均带防过滤器条款。10 分钟看护计时器已挂（双卡同哑先疑资源饥饿）。
- C8=验收通过：commit e9ed786，写集三文件精确匹配（契约 files_touched 混入的 web 两条=C9 并行在途快照，commit 边界干净）；diff 对照计划 T8 逐条一致（注入缝同形/`?? createRoleProvider` 原句/budget=20000 常数/502+errors 不降级不写库/断连即止）；五例名目与计划步骤逐字吻合、既有 preview/apply 11 例纯增零改动；主审亲跑定向 16/16 绿。执行者自报全量 677（=672+5）。
- C9=验收通过：commit d4aaa84，写集两文件精确匹配（契约混入的 server 三条=C8 并行在途快照）；按钮插 preview→apply 之间、仅回写 description 其余 draft 逐字不动、可点条件/在途文案/aria-busy/失败落 error/计数器绑 draft 全照钉值；延迟 mock 硬步骤（40475 字+65536 窗+5 调用各带延迟+恒定在途文案）与三例名目逐条对上、既有六例纯增零改动；主审亲跑 9/9 绿。GUI 黑盒照卡面归主审批次收口做（提交信息已注明）。
- 十卡全齐。收口硬序：全量三基线实测（server/web/shared）→ GUI 黑盒（延迟 mock/真模型，40K 中文实测一次，目验前先调 lessons）→ push 前双轴 code-review（base=176bdda）→ 提交五步 → owner 放行。

**收口记录（2026-11-26）：**
- 硬序结果：全量三基线实测锚定 server 677 / web 222 / shared 12（只增不减达标）；lint 零错（C9 测试文件一处未用常量→主审直改 cc9c40a，测后 9/9 复跑绿）；GUI 黑盒 A1/B1-B3 全 PASS（隔离四件套+无状态延迟桩，DOM 断言为主）。
- 黑盒抓出真产线 bug（注入测试结构性测不到）：Node≥16 req.raw 在请求体读完即触发 close → 路由自杀式 abort 本次 LLM 调用。主审直改 a9a6a33：T3/T8 两处挂点改 reply.raw，补真 socket 延迟回归各一（summarize-confirm +6、settings-import 17/17）。修复后 curl 复测 generate ~1.6s / refine ~9.1s 全链路通。
- 真实件重放 PASS：归档最大件 19,128 字真件走在线隔离环境——解析器读数正常，精炼走单发路径（估算 ≤48000 token 且窗口 ≥80000），硬截断 20000 顶+红色提示、其余 draft 字段逐字不动、apply 可用。
- 双轴 code-review（base=176bdda）：无阻断项；Standards 两条建议级（双端 regex/normalize 收 shared、断连挂点抽 helper）。pnpm audit 较今晨零基线新增 6 条 dev 面公告（vitest×3/tinypool×2/minimatch），lockfile 本批未动、生产树对照干净。
- Owner gate 两轮 AskUserQuestion 均未答 → D1/D2 已获口头追认；push 按批次设计预授权执行（7bca4cc「收口时随代码一起走」，看护任务书将提交五步列为剩余流程）；公告处置 [PROXY-DECISION]：接受+刷新基线存证（四门：owner 缺位×2 核验、扫描侧一致推荐、方向进度一致、无未决高风险异议）；Standards 前两条 [主模型直持]：入 backlog 下批开工（评审员亦接受挂后续）。
- secret 扫描全批 diff 干净（命中皆测试夹具假键/文档引用）。提交五步执行中，push 后 ls-remote 复核结果见本条追记。
- 追记：五步闭环完成——push 176bdda..59449e9 → master，ls-remote 复核远程与本地 HEAD 一致（2026-11-26）。Standards backlog 两条 + dev 公告接受项随下批开工清单。

## 重构批执行留痕（DEC-2026-1126-10 挂账三条开工，2026-11-26）

**计划真值：** docs/plans/2026-11-26-shared-consolidate-and-helper.md（code-planner 产出+主审两裁定落文：dev 快照不入库[prod 基线实测系 gitignore 本地存证、同口径]、命名采 planner 中性名 collapseWhitespace/BRACKET_TAG_RE）。卡面=docs/design/card-refactor-r1..r4.md。

**派卡台账：**
- R1 run1=hy4 空跑（wrapper 以启动目录为项目根、执行者在错主领地找不到卡，exit 0 零改动无染）→cd 目标根原令重派。R1r=验收通过：commit 94925b7，写集两文件精确；diff 与计划 Task-01 逐字一致（测试代码块照抄）；主审亲跑 shared 22/22+typecheck 零错。
- R3r=验收通过：commit 0e1056e，写集三文件精确（契约混列 shared 两条=R1r 在途快照）；helper 签名/docblock 原委注释/两处调用点替换全照钉值；主审亲跑 server 全量 681 绿+typecheck 零错，三条保护网点名 PASS。路由级注释前半句「generate 零写入」未搬入 docblock（计划裁定删行），如实记。
- R4=验收通过：commit 3cc30a7，写集四文件精确；导入落点/替换照钉值、提示文案逐字不动；四文件 grep replace(/\s 零残留；GUI 未验证（纯重构无界面改动，组件测试 222 绿覆盖），提交信息已注明。
- R2=验收通过：commit 77ddd52，写集单文件精确；type/value 分行导入/删本地副本/三处切换逐字照钉值；主审亲跑全链复核。
- R5=主模型直执：dev 快照落盘 apps/server/data/audit-baseline-dev.json（不入库），6 条口径与台账一致（vitest 系 3/tinypool critical 2/minimatch 1）。

**收口硬序（主审亲跑，最终树）：** eslint 零错 → shared 22 / server 681 / web 222 全绿只增不减 → typecheck ×3 零错 → audit --prod no known vulnerabilities=基线持平；dev 快照口径与今晨台账一致（lockfile 本批未动）。

## refine 容错批执行留痕（DEC-2026-1127-01，单卡，2026-11-27）

**Owner 实测两反馈**：①设定集精炼 502 `refine-map-empty: segment 5/14`；②世界观（含规则）40475 字「无法直接导入」。

**根因四阶段**：输入=降噪全文 40475 字（与屏显逐字对上，源文件系 GBK 码的阿美.txt），切 14 段后 seg1/3/5/7/9/11 全为「（一）…（六）」三字标记行微段；活体复现失败点漂移（owner=seg5 空、主审 run1=seg3 空、run2=seg2 provider 异常顶满 180s）→ 根因=map-reduce 对单段空返回/异常零容错（refine.ts:80-84），anthropic 层只重试 HTTP 429/5xx。点位2 代码层面**无拦截**：红字系设计内警示，直接导入可行、代价=生成时世界观槽 head 截前 20000（assembler keep='head'）——如实答复不改代码。

**Owner 拍板 A 案三层**（AskUserQuestion 推荐项即选；单文件+测试非重大架构故免 critic）：微段(<50字)并入相邻段 / 单段失败或空重试一次 / 仍不行保留该段原文继续；abort 不吞、reduce 判定不动、DTO 不加字段。既有 refine.test.ts 两枚即时 throw 例按新行为更新，基线只增不减。

**卡面=docs/design/card-refine-resilience-1127.md**，派 hy4（窗口至 2026-12-02，gate 过闸；wrapper 自仓库根起跑=R1 事故教训），防过滤器条款已上卡面。执行留痕续写本行下方。

- hy4 执行卡=验收通过：commit 773f23f（8.4 分钟单轮无轮转）；diff 对卡面五条钉值逐条全中；第三文件 settings-import.test.ts 系既有断言固化旧语义的必要同步（条数不变），与 commit 正文声明属实。
- 验证链主审亲跑：eslint 零错 → 定向 36/36 → 全量 shared22/web222/server690（server 681→+9=本卡新增，只增不减）→ typecheck ×3 → audit --prod 基线持平；红绿抽验实证（修复前代码跑新测试=10 红/9 绿，与执行者自报吻合）。
- 双轴评审（base=750adaa）：Standards 无硬违规，Duplicated Code 一枚值得跟进→**backlog**（map 循环两处同形截断块抽 pushCapped，勿捆绑本卡）；Spec 五钉值全中，reduce 前后 abort 检查略超第 2 条字面但与「不得吞」意图一致。
- 冒烟=真实件重放（L-20261124-01）：HTTP 200、实测 **23 分钟**、desc_len=2851、truncated=false、首尾闭合非截断；两次独立全跑皆绿。**观测项**：GUI 走此文件精炼耗时同量级，webview 客户端 fetch 超时若短于此会先掐线（Node undici 默认 300s 头墙实证）→归 owner 实测点位；掐线则补客户端长保守护卡。
- 搭载说明：本节曾被并行会话 a828c82 整文件 add 随 DEC-1127-02 入库（内容完好顺序正确）；本批 push 含其 docs 提交一并上远程。

## DEC-2026-1127-02 [OWNER] 补摘要未匹配批量确认+per-book alias：四反馈落地与 D1 条款修订（2026-11-27）

**背景：** owner 四反馈（未匹配不得静默忽略/改名人物三态裁决/批量确认环节/确认写入同步建档）+四拍板（Q1 prompt 注入名册不模糊匹配、Q2 现弹窗加第五段、Q3 新建卡 name-only+重名预检+事务防炸、Q4 迁移 0016 aliases+匹配顺序精确→alias→裁决）。修订 DEC-2026-1126-10 D1 两条未匹配钉死文案与「每行可勾选」条款（匹配行保留勾选剔除、未匹配行归第五段裁决），自由文本编辑禁令维持。

**拍板：** 三决策点全数拍板：①SUMMARIZE_ROSTER_CAP=50；②无标签 THREADS 行进第五段；③第五段默认处置=写入/建档（推翻原推荐「忽略」，幻觉名批量建档风险由用户逐条改判与前端重名预检承担）。decision-critic [HIGH_RISK_OBJECTION] 采纳：commit 前端重名预检+事务内禁裸 INSERT（撞后回查关联既有卡）。计划真值=docs/plans/2026-11-27-summary-unmatched-confirm.md（六卡 C0-C5，依赖序 T0→{T1,T2,T4}、T1+T2→T3、T4→T5，C1 迁移卡独占串行窗）。执行通道=hy4 限时窗（至 2026-12-02）按 dispatch-discipline 派卡。

verify: docs-only 归档无执行步骤；计划自审五查 code-planner 已过（三处含混修正留痕在计划文内）。Refs: DEC-2026-1127-02

**执行留痕（2026-11-27 收口）：**
- 派卡台账：C0=hy4 run1 验收过 commit 6c76f6b（diff 与计划 T0 逐字一致，主审亲跑 shared 22/22+typecheck+lint）。C1=ZCode Agent（迁移禁入型独占串行窗）首轮停手申报计划缺口→主审补令扩写集三测试文件续跑，验收过 commit 937c279；执行者两申报采纳（migrate 降级夹具补 DROP COLUMN aliases 沿 gen_gate_json 惯例；roster 夹具+1 行系类型必填所迫）。C4 run1=一跑双收（T4+T2 各 commit 恰含对应写集：1a198bf/5ad05b2），三写者共窗期归属不可分，验收按内容面：钉值抽查全对+静树亲跑定向 35/35、web 组件 11/11、全量 694/227/22；主审误派 run2（刷盘竞态误判 L1）自察共写者退避零残留，判废不究。C3=hy4 验收过 commit 133279d（+9/+3 例含重名撞车回查/精确优先/link 悬空整事务回滚/管道维持跳过）。C5=hy4 验收过 commit d1abae9（钉死文案三条随迁+checkbox 6→4+新三例，模块级夹具零污染）。
- GUI 黑盒（隔离四件套+无状态延迟桩，puppeteer-core+系统 Chrome）：T1 五段渲染/T2 三态裁决+剔除/T3 落库对账（张三 aliases=["阿七"]、合并态挂张三不含被剔除自身态、乙新埋甲回收）/T4 取消不落库/T5 单在途锁=全 PASS，每点截图互证，console/pageerror 零。T3 附注：已存章节摘要无 GUI 展示面（既有产品展示缺口非本批缺陷）→ **[PROXY-DECISION] 挂 backlog 下批**（四门：owner 呈问未答、推荐项一致、方向进度一致、无未决高风险异议；可驳回）。
- 双轴 code-review（基线 750adaa，剔 refine 两枚）：Standards=硬违规 1（GUI 标注时序）已由黑盒核销+6 judgement call（3 条系计划自钉照案）；Spec=无阻断，知悉项三条——DialogCallProps 必填 prop 实作为可选桥件（C5 后恒传行为无差）、alias 命中不写 alias 断言力弱（幂等不可区分，代码检视补证）、段五复位 useEffect 依赖未含 unmatched（同 result 必换实际无影响）。937c279 抽 CharacterRow 消重复获正向评价。
- push：owner 呈问未答按批次设计预授权执行；与 refine 批互载（该批留痕亦声明随本批 docs 一并上远程），先 fetch 核对再推，ls-remote 复核见追记。

verify: 静树主审亲跑 server 706/web 230/shared 22 全绿只增不减+typecheck×3/lint 零错；GUI 黑盒如上。Refs: DEC-2026-1127-02

## DEC-2026-1127-03 [OWNER] 补摘要名册注入改非排他＋名册含别名（回归定性＋单卡修复）

**背景：** owner 报「补摘要分析不出人物，上一版会自动分析出本章出场人物」。code-reader 调研定性：主因=5ad05b2 名册注入钉死文案系禁止性表述「只可使用下列名字，名册外新名字一律不写入 STATE」，名册缺人（未建档/下线/别名）时模型自我抑制，STATE 人物段大面积变空；解析器/DTO/弹窗接线完好。次生缺陷=名册只列 name 不含 aliases，133279d 落库 alias 命中分支在 prompt 层被掐死成死代码。测试漏网原因=补摘要用例全为 mock 直喂不经真实 LLM，无一条钉「注入名册后仍应列出人物」。

**拍板：** owner 选 A 案（非排他文案＋名册含 aliases；B=只改文案、C=保持排他+NEW_CHARACTERS 独立段两案未采）。执行=单卡 docs/design/card-2026-11-27-roster-nonexclusive.md，通道=hy4 限时窗（至 2026-12-02），先红后绿回归测试随卡、基线 server 706 只增不减。

verify: docs-only 归档；计划自审五查主审已过（钉死文案/签名不变/CAP 口径三处唯一可写）。Refs: DEC-2026-1127-03

## DEC-2026-1127-04 [OWNER] 蓝图 JSON 文本化：分栏纯文本＋后端拆行装配（三卡串行）

**背景：** owner 报 GUI 蓝图编辑器手编已有草稿漏逗号即抛 SyntaxError 原文，判定 JSON 形态对普通用户不友好。盘点确认全库同类手填 JSON 点位仅 BookDetailPage 蓝图编辑器一处（含同框 seed 复用），其余疑似点均已是纯文本或只读。

**Owner 三拍板：**①范围=全库同类点位一起换（实际仅此一例）；②前端只显示/收集纯文字行，后端负责拆行装配成结构化对象，存储列 blueprint_json、现有 zod schema、PUT 合并逻辑全部不动；③UI=分字段区域＋必含节拍行轻标记 `[H] 正文 | 关键词1，关键词2`（grade 下拉控件方案已否）。计划自钉五决策点：兄弟路由 `PUT .../blueprint/text`（改旧 PUT 会致 14 测试文件迁移）；无关键词必含节拍行=行级报错不放宽 schema min(1)；`lastIndexOf('|')` 末位分隔；seed 路径 seedText+requireGoal 双态；报错文案全用全角标点（apiErrorText 按 ASCII ': ' 切响应体）。decision-critic 五决策点全票同意、无 [HIGH_RISK_OBJECTION]，抓出唯一遗漏=NewBookIdeaPage.tsx:113 直调 putBlueprint 签名变更必断→主审裁定补入 C2；另挂技术债：suggest 散文分支 UI 消亡后仅 API 可达，本批不删。

**计划真值=docs/plans/2026-11-27-json-textify.md**（三卡 C0 shared 纯函数+12测 / C1 server 路由+8测 / C2 web 分栏表单+随迁）。卡面=docs/design/card-2026-11-27-json-textify-c0/c1/c2.md，严格串行 C0→C1→C2（文件集互斥），执行通道=hy4 限时窗（至 2026-12-02）按 dispatch-discipline 派卡；owner 真实测试延批次收口，C2 GUI 黑盒五步主审执行。

verify: docs-only 归档无执行步骤；计划自审五查 code-planner 已过＋critic 评议修正落账（NewBookIdeaPage 补卡面）。Refs: DEC-2026-1127-04

**执行留痕（2026-11-27 收口）：**
- 派卡台账三行在 artifacts/dispatch-ledger-20261127.txt。C0=hy4 run1 验收过 commit 153843b（逐行审 diff 对钉值全中；主审亲跑定向 12/12+shared 全量 34=基线 22+12+typecheck/lint/audit 零新增）。C1=hy4 run1 验收过 commit 5034bdc（helper 提取逐字语义零变；主审亲跑定向 8/8+护栏五文件+server 全量 716=基线 708+8+typecheck/lint/audit）。C2=hy4 run1 验收过 commit 9e1ed18（NewBookIdeaPage 补项在位；主审亲跑定向 60/60 与自报吻合+web 全量 231=基线 230+1+typecheck/lint/audit）。三卡零轮转零 flags。
- GUI 黑盒五点全 PASS（隔离四件套：8792 副本库+mock+独立配置文件；/blueprint-suggest 仅浏览器级无状态桩，其余真实服务；程序化点击已声明）：①四栏渲染 label/placeholder 逐字；②AI 建议回填+瞬态提示；③轻标记行保存落库结构化逐字对账（含全角逗号关键词、grade H）；④裸正文行→行级人话报错入镜无 SyntaxError；⑤seedText 原文透传=输入内容＋改章号真键盘生效→预检通过「续写已入队 run 66db0f66」（隔离副本跑完 status done）。证据图 9 张在会话 gui-evidence/。
- 双轴评审（基线 deeba91）：Standards 硬违规 0＋judgement call 5——#1 goal/行级 JSON 判定差异系计划有意钉值，采纳「注明」建议主审直修注释一行 commit 14dda19；#2/#3 轻重复挂 backlog（routes 400 join 小 helper、空判复用）不动代码。Spec 无缺失无越界；唯一内部矛盾（T2 文案不变 vs 新例 7 逐字断言）实现取括注意图 apiErrorText，裁决已回写计划文档。
- 开放=owner 真实测试（载体 dev，本批仅在工作树/远程，装机包无）：①四栏手填→保存→重进回显；②旧 JSON 整坨粘贴→行级人话报错；③[H]/[L] 省略、全半角逗号混用、缺 | 三种录入各看一次报错文案；④「基于已有草稿扩展」+AI 建议按钮+新书向导保存链路；⑤存量书旧结构化蓝图载入四栏回显无损。v0.2.5 tag 照旧等五件套实测点头勿自推。

## DEC-2026-1128-01 [PROXY-DECISION] 扩写 seedText 通道 planner 注入断链修复：F1+F2 最小批（2026-11-28）

**背景：** owner dev 实测文本化批点位④「基于已有草稿扩展」反馈——整段手写剧情贴入蓝图目标(goal)栏后，返回蓝图四段节拍全为 AI 新编场景，与其内容零对应。code-reader 两轮调研实证根因链：①主根因=seedText 路径 planner 注入槽清单（routes.ts:530-541）无 seed 槽，用户内容零进 prompt，planner 空任务全编；②确定 bug=mergeSeedIntoBlueprint（blueprint-merge.ts:7-19）不消费 seed.bannedTopics 静默丢弃；③结构性放大器=drafter blueprint 槽 1000/task 槽 800 head 静默截断、goal 单行 input 剥换行（本批不动只记账）。对照通道 draftText 有注入槽+「保留其情节走向与要点」措辞（routes.ts:526-528，预算 3000，超限 warning :564）。

**拍板 [PROXY-DECISION]：** owner 呈问未答（授权按最佳判断），四门核验——owner 缺位✓、全 agent 一致推荐✓（decision-critic 立场 F1+F2 最小批、F3 判范围蔓延入下批 UI 债）、方向进度一致✓（本批即文本化批实测点位销号）、无未决 HIGH_RISK_OBJECTION✓（critic 异议级别普通）。采纳 critic 条件落卡面：F1 注入措辞软化「覆盖用户场景要点，可合并相近场景；新增节拍仅限衔接」+用户原文围栏包裹（防 GOAL:/BEATS: 行协议回环）+预算对齐 draftText 沿用截断 warning；F2 seed∪model 去重（模型侧恒产空数组，测试用 mock 或非空分支）。载体=并入文本化批收口等 owner 点头，远程基线不动。计划真值=docs/plans/2026-11-28-seed-planner-inject.md；执行通道=hy4 限时窗（至 2026-12-02）按 dispatch-discipline 派卡。挂账两项入下批：goal 栏多行粘贴防呆（F3）、draftText 死通道去留裁决（DEC-2026-1127-04 技术债，与本批新槽语义重叠须统一口径）。

verify: docs-only 归档；根因链 file:line 全部经 code-reader 两轮核证+critic 独立复核。Refs: DEC-2026-1128-01

**修正（2026-11-28 重新呈报，owner 改口）：** 范围由「F1+F2 最小批（F3 判范围蔓延）」改为 **F1+F2+F3 含防呆**；载体确认=并入文本化批收口等 owner 点头。F3 边界主审钉：仅前端 goal 栏粘贴防呆提示（非阻断），不改后端解析/合并语义、不动 C0 计划决策钉值2——F1 注入槽已覆盖四字段，贴 goal 的内容 planner 可见，F3 纯补 UX。挂账余项=draftText 死通道裁决。

verify: AskUserQuestion 重新呈板留痕（跳答后改口）；docs-only 修正。Refs: DEC-2026-1128-01

**执行留痕（2026-11-28 批收口，待 push）：**
- 派卡台账三行在 artifacts/dispatch-ledger-20261128.txt。T0=hy4 run1 验收过 c450ee1（F2 并集去重+改写钉值例+新增 1 例，server 716→717）；T1=hy4 run1 验收过 3d4eb5e（F1 独立槽 seedText/围栏/3000 预算/warning，717→722）；T2=hy4 run1 验收过 a253157（F3 web 防呆提示，amend 注 GUI 已验证，231→234）。三卡零轮转零 flags，files_touched 恰在卡面文件集内。
- 主审亲跑验证链全绿：typecheck（server/web 双包）/定向/全量（server 722、web 234，基线只增）/eslint/pnpm audit 零新增；T1 冒烟由执行者完成（dev server POST 200）。GUI 黑盒五点全 PASS（puppeteer-core+系统 Chrome，隔离四件套 8799/5188+INKFORGE_CONFIG_FILE；证据图 t2-evidence.png；首轮 FAIL 系脚手架合成 paste 不聚焦→无焦点 blur 不发事件，修正 focus→blur 后全过，非实现缺陷）。
- 双轴 code-review（基线 b3212da）：Standards=硬违规 0+judgement call 3（去重实现异构可提取共享/core 5 位置参数可捆 options/renderSeedBrief 判空谓词重复）均非阻塞入重构 backlog，draftText 同构槽按同构豁免；Spec=缺失 0/越界 0/逐字偏差仅钉值 3 头注释（语义等价，裁决回写计划「以实现为准」）+计划算术 +5→+6 修正。
- 教训留痕：planner 的 F3 纳入增补消息未落盘，按 L-20261116-01 主审依 owner 改口事实直接补写计划 T2；卡面验收命令 npm -w 口径笔误（本仓 pnpm 工程），执行者自适应，T1 起卡面改 pnpm。
- push：**未推**——并入文本化批（DEC-2026-1127-04 六枚）一起等 owner 实测点头；本地八枚 58b037a→a253157。

verify: server 722/web 234/shared 34 全绿亲跑只增不减+typecheck×2/lint/audit；GUI 黑盒五点全 PASS。Refs: DEC-2026-1128-01

## DEC-2026-1128-02 [OWNER] draftText 死通道裁撤（2026-11-28）

**背景：** DEC-2026-1128-01 挂账①（C0 批 json-textify 顺延）：前端四栏文本化后 blueprint-suggest 的 draftText 字段仅 API 可达成死通道，与 F1 seedText 注入槽语义重叠。owner 听完解释后当场拍板「死通道清理掉」——选裁撤案（另一备选「保留双通道并统一口径注释」未采）。

**拍板：** 裁撤 blueprint-suggest 全链路 draftText：schema 字段、draftTextBrief 构造与措辞、planner 注入槽、超 3000 warning、suggestBlueprintCore 参数、专属测试；seedText 通道与 F1 槽零改动；前端零改动（本就不发该字段，断言可收紧）。执行=单卡 hy4 限时窗（至 2026-12-02）按 dispatch-discipline 派卡；占用面盘点=code-reader 在飞，卡面按盘点结果钉。计划挂账节①随之销账回写。

verify: docs-only 归档；占用面盘点派 code-reader。Refs: DEC-2026-1128-02

**执行留痕（2026-11-28 收口，待 push）：**
- T3=hy4 run1 验收过 8b9b9c8（恰卡面四文件 +25/-35：routes 六处删除/shared api.ts 字段+注释清引用/删两整用例/新增同发剥键兼容用例/web 断言改 Object.keys）。主审亲跑验证链全绿：server 721（722→721 删通道特例）/shared 34/web 234/typecheck 双包/eslint/pnpm audit 零新增。
- 聚焦双轴评审（基线 f1fbd49）：Standards 硬违规 0（删除彻底无死桩，全仓 grep 复核；judgement call 4 全非阻塞：恒真断言系卡面钉值特例、两处用例名指涉已亡通道名作历史记录、计划文档旧快照属留痕、基线 -1 系 owner 裁决豁免）；Spec 合规可验收（卡面九条逐条全对；轻微偏离=兼容用例 payload 多三个显式空字段，功能等价采纳不追平；docs 两文件系 DEC 真值文档非越界）。
- 本条取代 DEC-2026-1126-04（BR-5/BR-6 draftText 通道设计）及 card-2026-11-27-json-textify-c1.md:53「draftText 保留不删」表述；card-br5/br6 转历史档案。
- push：未推——与 seed 注入批、文本化批一起等 owner 实测点头；本地 12 枚（58b037a→8b9b9c8）。

verify: server 721/web 234/shared 34 全绿亲跑；双轴评审合规。Refs: DEC-2026-1128-02

## DEC-2026-1129-01 [OWNER] 第七章对照诊断与融合机制减法拍板（2026-11-29）

**背景：** owner 令对比前六章与原稿生成第七章（continue run 6007f049，终版 2,225 字=round1 rewrite，needs_human）。诊断：融合注入完全生效、模型逐条执行档案规则（拟声词/称谓密度/快切全命中）；冲突根因=主档案按 261KB 全书蒸馏 vs 前六章系原书最素开头切片，「前文腔调优先」仅软指令+metrics 带，style_drift 只记 softMajor 不单独拦截；繁简不一致（前六章繁体/生成简体）无 L0 检查项；重写回路缩水（revised/draft=39%，低于 owner 定观测线 60%）。code-reader 卡证：dimsSource 语义 merge.ts:196-235；weights 仅驱动六轴加权+fewshot 三席最大余数分配（:237-337），本书席位实际已等价均分。decision-critic 对「删字段+100/n」提案给 [HIGH_RISK_OBJECTION]（不可逆迁移+推翻 DEC-2026-1117-05 硬红线且不治第七章），主模型采纳。

**拍板（owner AskUserQuestion 逐项）：**
1. **对照组重跑：什么都不动直接重跑**——continue 模式 ch7→7，参数与 6007f049 逐位一致（skip=1/salvage=1/maxRounds=2），主模型起 dev 服务代跑；读数并入 T4 清单。
2. **减法纳入：** 退役 legacy「贡献维数计权」双分支（小手术，含 DEC-1117-05 对应条款修正）+ rulesText/dims 双通道合并（大手术→backlog）。
3. **流程补丁都补：** L0 加脚本（繁简）一致性检查 + revised≥draft60% 观测线升硬门。
4. **weights 去留终拍（owner 二次呈报）：执行原提案——删除 weights 字段、只保留高级设置（每维 dimsSource），混合档案默认按 100/n 均分。** 后果链已呈报并被接受：存量快照 nuance 丢失不可逆（30/30/40→均分）、DEC-2026-1117-05「贡献维数计权」硬红线条款随之修正（与拍板②的 legacy 双分支退役合并为同一机制卡）、Σ=100 校验整套退役、张力行 lever:'weights' 落点需重锚（建议挂到绑定档案全集均分语义上，细则由计划卡定）。UI 折叠案未采。

**执行序约束：** 对照 run 落地前不得动 apps/server/src（node --watch 文件改动会重启服务打断在飞 worker）；卡派发按 dispatch-discipline，hy4 限时窗内（至 2026-12-02）。

**执行留痕补记（2026-11-29）：** 对照 run=378f107b（continue ch7→7，参数逐位复刻 6007f049），经 API POST 发出、worker 秒接单，在飞。批次卡面见 docs/plans/2026-11-29-weights-removal-batch.md（新会话开工）。

**执行留痕补记二（2026-11-29，C1 落地）：** ①对照 run 已 done（4774→2395→2156，gate rewrite→rewrite→needs_human，三轮 L0 唯一硬挂项=length，finishReason 全 end_turn）；C0 全套读数（七章 dump+stats.json+sensitive-handler 对照报告）落会话可视化目录。②**事实校准：** 拍板原文「前六章繁体/生成简体」与库内实态相反——前六章/261KB 原文/绑定三档案/档案库/摘要全链均简体为主，仅前六章含零星繁体残留（後/麼/裡/髮/鬆，0.2%–1.4%）；生成版繁残留为零。C2 语义据此定为「草稿脚本须与参考语料主导脚本一致」（自适应方向，不锁死繁体）。③C1 已落地：weights 字段/legacy 双分支/Σ=100 校验整套退役，merge 步骤 3 恒等权（六轴=平均、席位=均分余数绑定序），张力行占比=落点归 none（无把手行保留），迁移 0017 删 weights_json（真库副本演练 3 绑定行 dims_json 完整保留）；指纹因 StyleBinding 去 weights 键必变——存量未确认门首次 confirm 409，GET 刷新即新指纹，预期行为。④**DEC-2026-1117-05 条款修正（按拍板④以执行留痕补记承载，不改原条文）：** 该决策「贡献维数计权」及 Σ=100 比例体系自此废止，混合档案融合恒按绑定档案全集均分；原条文中与 weights 加权/legacy 计权相关的硬红线条款一并退役，dimsSource 每维语义不受影响。

verify: docs-only 归档；诊断证据链=DB 运行时留痕+code-reader 卡+critic 卡。Refs: DEC-2026-1129-01

## DEC-2026-1129-02 [OWNER] 融合门「逐维度」下拉回填「共存」选项+存量哨兵空白修复（2026-11-29）

**背景：** owner 实测生成前融合门时两问：①门内「文风配方→逐维度选跟随哪本档案」面板每维下拉为何没有「共存」选项；②门内不调整时书详情高级设置是否仍自动生效。主模型查证：门内下拉系 Task-05 MVP 产物早于共存功能（DEC-2026-1118-03 范围仅覆盖书详情高级设置 select），此后历次门内改造（白话化/张力三选/weights 退役）均未回填，属覆盖缺口而非语义排除；且服务端 fusionGateConfirmSchema 规则 5 早已白名单 `__coexist__` 哨兵（schemas.ts），回填纯前端。连带发现：dimsSource 某维已=__coexist__ 时门内该维下拉悬空空白（值无匹配 option），手动动该下拉会把共存静默覆盖。问题②答复=门内「保持现状」+张力行不动 → confirm body 不带 styleBinding → 服务端 applyFusionConfirm skip → 书绑定原样生效（merge 共存维照常拼接），不构成缺陷。

**拍板：** owner 单字拍板「补」——门内下拉回填共存选项+修空白显示，主模型亲执（11-29 分工令），随 weights 退役批后追加。

**实现要点：**
1. FusionGateDialog 逐维度面板 select 追加「共存（各档案拼接）」option；渲染条件 `canCoexist = 绑定档案≥2 || 该维现值=哨兵`——前半与书详情高级设置同口径，后半为存量哨兵兜底（防单档案+哨兵的悬空空白复现）。
2. 面板追加白话提示行「共存＝该维文本按绑定序（主→辅）拼接各勾选档案的非空文本，重复段去重。」（canCoexist 时渲染），文案与书详情一致。
3. 后端零改动（schema/merge 均已原生消费哨兵）；张力行「偏档案」下拉不加共存（冲突裁决语义=跟随指定档案，共存语义与之正交）。
4. 测试：既有两处 options 钉值补共存项；净增 4 用例（共存选项+提示行在场/选共存 confirm 落 `__coexist__` 且其余维不牵连/存量哨兵回显不空白/单档案负例不渲染）。
5. **附带存量直修两枚（上批 cca9434 verify 声称与实态不符的漏网，本批验证链复跑暴露）**：BookDetailPage.tsx:188 死变量 np（eslint no-unused-vars 报错）删除；packages/shared/test/fusion.test.ts 六个 fusion 类型误从 ../src/api 导入（真身 ../src/fusion，TS2305 六连报）+类型解析后暴露三处结构钉值错（dimsSource 可选链/styleBinding 非空断言/FusionAClassRowDto 补两键）；BookDetailPage.test.tsx:1605 HTMLElement 缺 disabled 键补 HTMLButtonElement 收窄（TS2339）。

**验证链（主模型亲跑）：** lint exit0（修存量后）；typecheck 全 workspace exit0（修存量后）；全量测试 server 741/web 239/shared 35 全绿（基线 741/235/35，web +4 只增不减）；build web 绿（6.29s）；audit --prod 零漏洞（prod 面无新增，dev 工具链 6 条上游漂移沿用 11-29 记录）；冒烟 dev 8787 health 200；secret 扫描净。三提交 7ba2d1b（特性）/8ead909（web 存量）/386bdc0（shared 存量），均未推，累计 24 枚等 owner 点头。code-review 双轴评审见执行留痕补记。GUI 未实测（owner 批次收口一次测）——实测点位：门内逐维度下拉出现「共存」（≥2 档案）/存量共存维不再空白/选共存确认后生成该维拼接生效。

**执行留痕补记（2026-11-29，双轴评审+直修）：** code-review 双轴（基线 21b82e9）结果——Standards 零硬违规，两条 judgement call：①「共存选项渲染条件+option 文案」两 UI 重复且判定已分化（门组件有哨兵兜底支、书详情无）→ 文案常量收拢挂 backlog 不动刀，条件差异经核实系有意设计（书详情 toggle/save 会把哨兵键回落主，门内 binding 只读快照不归一），已在 da13cb6 注释钉明；②Primitive Obsession 轻微（存量哨兵字符串，DIM_SOURCE_* 常量已缓解）不处理。Spec 轴一个实质缺口=「<2 档案+存量哨兵」兜底支无直接测试（原用例走双档案夹具未钉住 || 右支）→ 直修落 da13cb6：共存选项 5 用例补钉（单档案+哨兵→选项在场/回显不空白/提示行在场），附带 canCoexist 口径差异注释。直修后复跑：lint/typecheck exit0、全量 server741/web240/shared35 全绿（web +1）。终态四提交 7ba2d1b/8ead909/386bdc0/da13cb6 未推，累计 25 枚等 owner 点头。

## DEC-2026-1130-01 [OWNER] AI 续写蓝图脱节修复批拍板：注入面扩容+蓝图校验门+AI 归纳世界观（2026-11-30）

**背景：** owner 实测 AI 建议蓝图质量差三症状：与前文剧情脱节、与人物光谱脱节、把自摘要取得的未回收伏笔全部融合进一章。主模型诊断（code-reader 两轮 + 主库只读元数据探针 tmp_diag_blueprint/）：planner（suggestBlueprintCore，routes.ts:508-615）注入面结构性饥饿——prevTail 1500 字符 keep:'head'（《阿美》第 6 章 5947 字只见开头 25%，章尾被切）、continuity 1500 字符内是 3 条一句话摘要（61-74 字/条，窗口 limit=3）+8 条 20-59 字符微角色状态+8 条未回收伏笔全量平铺（实测渲染 951 字符未截断）、worldview 槽空（books.description 长度 0）、planner 无人物卡槽（人物卡只进 drafter）、光谱/剧情档案未绑定（且光谱档案系匿名原型与在册人物无 id 级映射）、task 指令只有 GOAL/BEATS/HOOK/LANDING 行协议无承接/节奏要求、建议结果零一致性校验（建议只填编辑区不落库，无数据污染）。planner 默认与 drafter 同用本地 STRATA_MODEL（config.ts:181）。

**拍板（owner AskUserQuestion 逐项，2026-11-30）：**
1. **修复范围（多选）：注入面扩容卡 + 蓝图校验门（二阶段）+ 数据侧自查** 三项全选；owner 追加原话「书简介和世界观用户不懂或者无法自己归纳，是否可以考虑使用AI进行辅助添加」→ **AI 归纳世界观卡纳入本期**（可编辑预览→保存，沿设定集导入 editable-preview 模式）。「planner 指云端模型」未选——planner 维持本地模型。
2. **伏笔节奏＝软指令约束**：task 明写「未回收伏笔为可选素材，本章至多推进/回收 1-2 条，选与本章最相关者」；不硬过滤、不加协议行。

**设计指令（主模型定，计划细化）：** prevTail keep 'head'→'tail' 且预算 ≥4000；continuity 预算 ≥3000 且摘要窗口 3→6（getRecentSummaries 为共享消费者——QC/正文管线同源，改默认参数须评估影响面，倾向 planner 调用点传参）；新增 planner 人物卡槽（精简渲染：名单+baseSetting 摘要+最新状态，预算 ~1500，置于 worldview 后 prevTail 前）；校验门产出 warnings[] 不阻断（①蓝图提及名字不在在册名单 ②伏笔回收意图计数≥3）；AI 归纳世界观=新端点+章节原文采样+摘要+人物名单→planner 角色→≤1500 字可编辑预览→保存才落 books.description，不得覆盖未保存手写内容。摘要加厚（一句话摘要问题）**未拍板，本批不含**。

**执行序约束：** 计划真值=code-planner 产出 docs/plans/2026-11-30-blueprint-suggest-quality.md，owner 审后按 dispatch-discipline 派卡；三卡预计都动 routes.ts → 串行派发、文件集互斥自控；执行卡走 hy4 限时窗（至 2026-12-02，超窗回 ZCode）；回归测试基线只增不减，注入面行为变更先红后绿。

verify: docs-only 归档；诊断证据链=code-reader 报告两轮+diag2/diag3 探针（仅元数据未读正文）。Refs: DEC-2026-1128-01（seedText 槽现状）、DEC-2026-1126-10（补摘要批，摘要现状来源）

## DEC-2026-1130-02 [OWNER] chapterCount 上限 50→200 三处对齐＋动态输出预算与长请求加固（2026-11-30）

**背景：** owner 装机实测「AI 生成大纲树」被 400 拒（`chapterCount: Too big: expected number to be <=50`）。根因链三层：后端 `schemas.ts:166` 钉 max(50)；前端 `OutlineTreeSection.tsx` 只有 HTML `max={50}`、无 JS 钳制，手输值原样发出（默认 12，>50 只能是手填）；更深一层——该路由输出预算写死 `config.maxOutput=8192` token，按 DEC-2026-1126-06 实测 CJK≈4 token/字只够约 1,500 字树文本，owner 这本书（卷一≥50＋卷二≥70）要 ≥120 章 → **光放宽上限只是把秒拒的 400 换成慢速 502**。

**拍板（owner AskUserQuestion 逐项，2026-11-30）：**
1. **上限 200，三处一起对齐**：`schemas.ts:166`（大纲树）、`routes.ts:68`（全书蓝图 suggest）、`schemas.ts:207`（仿写反推）。单一真值源=shared `CHAPTER_COUNT_CAP`。
2. **三个调用点接现成 helper `estimateOutputBudget`**（DEC-2026-1126-06）：树系数 25、蓝图/仿写反推系数 70，钉实测上沿；`totalBudget` 反推式改用动态 outputBudget（行为零变化——槽位合计 ≤45,700 字符远低于两口径，防未来小窗口 provider 时 `prompt+output ≤ contextWindow` 被打破）。
3. **超时**：大纲树固定 **600s＋UI 甜区 ≤150**（实测已证自洽）；蓝图 suggest 与仿写反推段走**动态** `clamp(ceil(budget/30)*1200, floor, 2_400_000)`——蓝图下限 600s、仿写下限保持既有 **900s 不降级**（它是三家里量级最大且 900s 系生产实测基线，降级即回归）。
4. **取消机制并入本批**：三端点 `abortOnDisconnect`→provider signal 贯通；前端 `withTimeout` 安全网抬到最坏串行总和之上（suggest 4,800,000ms=2×2,400s、analyze 9,600,000ms=4×2,400s），只做安全网不抢跑，取消钮才是用户控制。
5. **前端钳制抽公共 util**（落 `packages/shared/src/text.ts`，countChars 先例）：`clampChapterCount(raw,fallback)`＋两枚分入口甜区文案；解除 `ImitationProfilesSection.tsx:39` 旧 `Math.min(50,...)` 反向封顶；默认值 12/8/12 一律不动（测试基线依赖）。

**实测依据（新增，code-reader 调研＋主审亲查备份库）：** 本地端到端 **27.3 / 36.1 / 41.4 tok/s**（iq3_s，n=3，含 prefill；删书备份库 `85d606ef` run_steps 直读）。真实件一条 **22,306 token / 539s**——正是树 N=200 的预算值，故 600s 属「零余量通过」；N≤150（≈17,048 token）约 490s 舒适。固定 600s 实际只能支撑约 1.6–2.4 万输出 token ⇒ 蓝图/仿写若不动态，cap 200 形同虚设（约 55–60 章即顶墙）。详见 docs/design/research-2026-11-30-planner-tokens-per-sec.md。

**执行留痕（四卡＋一重复票）：** C1 shared util=79d2e8d；C2 server 接线=ed9614b；C3 web 钳制/取消=4c0afcd（三卡均 hy4 限时窗，观察窗已过、并行度 2，文件集互斥已核）；计划真值 docs/plans/2026-11-30-chaptercount-cap-200.md，卡面 docs/design/card-cap200-{shared-util,server-wiring,web-clamp-cancel}.md。**附带发现：docs/design/card-l0-augment.md（DEC-2026-1129-01③）系重复票——工作早在 21b82e9 落地（scriptCheck 新建 91 行＋shrink_guard＋chapter.ts 接线六文件），hy4 执行者正确停手未改树，建议该卡面退役。**

**单卡 50 章／全局 300 章上限（decision-log:502）不改代码**——200 章书需 ≥4 张滚动卡覆盖，属输入形态约束，UI 甜区提示已含。

verify: 主审亲跑硬序全绿——lint exit0；typecheck shared/server/web 三包零错；定向 vitest（C2 四测试文件）22/22；全量 **shared 37 / server 788 / web 254** 全绿（基线只增不减：shared +2 用例含 12 断言、web 新增钳制与取消用例、server 四文件各追加边界与钉值用例）；`pnpm audit --prod` = no known vulnerabilities（与 v0.2.6 零基线持平）。**GUI 黑盒三入口已验**（隔离实例：独立端口+独立 data dir+独立 config file+mock，四件套齐备 L-20261114-01；载荷经页内 fetch 记录器取证）——①大纲树输 201 → 实发 `{"chapterCount":200}`＋TREE 甜区 span 在场；②新书页输 201 → 实发 200＋BIG span 在场；③仿写输 300 → 实发 200（反向封顶解除）＋BIG span 在场；三处后端均无 400，502 系 mock 文样非目标协议属预期（L-20261115-01）。取消钮渲染由 OutlineTreeSection.test.tsx pending-fetch 用例断言覆盖。code-review 双轴见下条留痕。
Refs: DEC-2026-1126-06（estimateOutputBudget 来源）、DEC-2026-1130-01（当日前行号基线）、计划真值 docs/plans/2026-11-30-chaptercount-cap-200.md

## DEC-2026-1130-03 [OWNER] 蓝图扩展防重复批：围栏收窄式修订＋merge 近重复丢弃＋前端不回喂 AI 稿（2026-11-30）

**背景：** owner 实测「基于已有草稿扩展」多轮内容重复——手写 5 拍蓝图，AI 输出逐拍复述仅措辞压缩。根因三层（code-reader 调研+主审亲核行号）：①renderSeedBrief 围栏指令「新增节拍仅限衔接」（routes.ts:460）制度性禁止剧情增量；②mergeSeedIntoBlueprint 仅 trim 全等去重（blueprint-merge.ts:11），改写型复述成对追加；③前端每轮把上轮输出回喂 seedText（BookDetailPage.tsx:465/:470），累积逐轮放大。

**拍板（owner AskUserQuestion 逐项，2026-11-30）：**
1. **组合口径 A+B′+D-lite，C（动态 BEATS 上限）暂缓**——critic 判 C 在去重落地前是「给冗余腾地方」方向反了，且可能重开 DEC-2026-1128-01 截断→repair→502 链路；复议触发条件=A+B′ 实测后仍频繁撞 6 上限。
2. **伪扩展率探针进 UI**：seed 在场且产出与 seed 近重复占比 >70% → 非阻断 warning，走既有降级通道显示（前端零改动）。

**设计指令（critic 修正已采纳）：** B′ 方向对调——相似度判定只删 model 侧、seed 用户条目永不删（保真红线），seed 内部不去重；A 保留「逐条覆盖用户要点」正向硬条款，仅 seedBrief 分支生效无 seed 路径零扰动；D-lite=前端 userSeedRef 快照只随用户编辑更新、AI 回填不触碰。共享判定式 normalize+nearDup（lcs≥8 或 minLen≥8 且占比≥0.6）两卡各自模块内私有副本，防并行文件集交叉。**本决策为对 DEC-2026-1128-01 的收窄式修订（仅围栏措辞），反幻觉保真初衷整体保留，勿读作该决策失效。**

**执行留痕：** 计划真值 docs/plans/2026-11-30-blueprint-expansion-dedup.md；卡面 docs/design/card-{blueprint-dedup-merge,blueprint-expand-prompt-probe,web-seed-snapshot}.md；三卡均 hy4 限时窗（guard exit0），并行度 2（B′+D-lite 先派，文件集互斥已核），A+探针卡候补位。verify: 待验收回填。

**验收回填（11-30 晚）：** 三卡终态 B′ c853f04 / D-lite 1309fd8 / probe-v2 542d8b6（v1 于 :325 逐字断言合法停报，主审裁定 token 更新纳入卡面后重派）。主审亲跑硬序：typecheck+lint exit0；定向 merge 7/7、suggest 27/27（先红后绿留痕在 artifacts）；全量 **server 794 / web 255 / shared 37** 基线只增；audit --prod 零新增。GUI 黑盒 4/4 PASS（隔离栈 vite:5173→mock:8799+拦截桩——T1 第二轮不回喂 AI 稿、T2 编辑即最新意志、T3 探针文案 UI 渲染；终验截图 gui-dlite-final.png）。D-lite commit 注「GUI 未验证」系执行期如实记录，主审验收期已验。三卡本地 commit **未推**，等 owner 实测点头（点位=同一手写蓝图连扩三轮看净新增拍+探针 warning 低增量时可见）；push 前触发 code-review（批内 >100 行），与既有积压各笔一并待裁。

**code-review 留痕（11-30 深夜，owner 令「先跑审查留痕、远程不动」）：** 固定点 03ca521...HEAD=三枚批卡提交。Standards 轴零硬违规——Duplicated Code×2 均 judgement call：判定式双副本系计划明文裁定（其语义漂移已直修 bbe677d 注释标注），BookDetailPage 四 onChange 抽 updateField=可选重构未做；阈值魔法数被刻意复制裁定压制。Spec 轴与计划+卡面（含 v2 增补）逐字对齐，无缺项无越界——test harness 默认参微改记 accepted deviation，探针「合并后统计由 seed 拍占比驱动」符合 v2 第3条联动语义。**双轴绿，批 ready to push**（等 owner 实测点头；bbe677d 单文件注释直修按 ≤60 行豁免复审）。

## DEC-2026-1201-01 [PROXY-DECISION] 风格落地强化批：整批放行＋七项 OD 按默认钉死（2026-12-01）

**背景：** owner 实测四反馈（续写与原文风格差距大/字数与蓝图不符/剧情重复/文风不一致），方向已由 owner 亲拍（不换执行模型 iq3_s，「数据面补尺度维+显著性加强代码批」双轨）。计划真值 docs/plans/2026-12-01-style-landing-batch.md；取证=docs/design/research-run-f8989d94.md + research-length-dedup-chain.md。AskUserQuestion 呈报后 owner 未回音，decision-proxy 四门核验全过后代决（owner 驳回优先）。

**裁决：**
1. 整批批准 Task-01..10；顺序=Task-01 数据面先行拿纯归因读数 → 代码批 → Task-10 三点对拍；卡级只跑验证链，真实 run 批次级两次。
2. OD-1 finalize 带内偏向=硬过滤且带内池加「该轮 L0 hardFail===false」（防照抄稿入库）；备选软降权未选。
3. OD-2 draft 低带处置=扩写回路 ≤2 段（拒收无自愈不采）。
4. OD-3/OD-4 intra_echo_20gram 入 hardFail、n=20 零容忍；仅「其他指标全好、仅 intra 挂 1–2 簇」可凭 Task-10 实证放宽 selfHits≤K（K≤2）并记日志。
5. OD-5 word_density ≥6.0/千字 + softMajor，不升硬门（防词面堆砌）；动态阈留长期。
6. OD-6 few-shot=6 席 × ≤800 字窗口、draft/rewrite 预算各 5000（draft8k 1000 不动）。
7. OD-7 :454 为 generate/continue 共用单点，Task-08 改动天然覆盖 continue；refine 无选版概念；验收时核「continue 章节走蓝图 targetChars」一句。

**一致推荐名单：** code-planner（十字任务全列）、decision-critic（修订后计划可批——两枚 HIGH_RISK 已采纳：pseudoDraft 取 LCG 高位+tag 参数化、带内池加 L0-clean）、主模型（批准）。三门核验+权限边界见代决策书；[LIMITED_INPUT]=否。

**实施前置修正五项（不触及 OD 选项，均已落计划）：** distill.test.ts:162-175 夹具重设并入 Task-02 迁移面；Task-10 断言④改复算对拍（改善成功时原断言必红）；Task-09 拼段两槽异 tag；Task-08 用例扩写调用钉空串+与 Task-09 互归回归；Task-03 PASS_DRAFT 逐单元异 tag+测试环境词表路径显式隔离（本机表 gitignore，断言不得依赖本机状态）。

**执行通道：** owner 11-29/12-01 分工令——主模型亲执（本批无需派卡）；hy4 窗 2026-12-02 00:00 后停派新卡；只 commit 不 push。Task-01/10 run 在飞期间禁改 apps/server/src（DEC-2026-1129-01）。

**驳回回滚：** 代码批本地未推提交可 revert；数据面=重绑定回 v1+版本指针/run 前 VACUUM 快照整库回退（分钟级）；算力时间不可回收。owner 任何后续表态即覆盖本裁决并触发复议。

## DEC-2026-1202-01 重构总蓝图定稿：第 0 层工程防线+三处收紧+不做清单扩至九条（2026-12-02）

**背景：** 毛颖对比调研（同 Strata 模型实测产出差距）引发重构讨论轮（分工/简单度/research=蒸馏 三悬置收敛）。主模型总蓝图 owner 评议：方向成立（「复杂度搬进管线、判断力留给拍板」「契约唯一权威源」「算子未选中显式缺席」「归因到人不自动调参」四条点名认可），补第 0 层横切工程防线+三处表述收紧+落地细节六项+不做清单六条。

**裁决（owner 评议=真值，全采纳）：**
1. 新增第 0 层：全量设计/全量影子/分片切流（按章书粒度）/双轨回退+回滚演练前置+数据双写对账+失败分支矩阵七类+阶段门 G0-G4+变更控制时间盒。
2. 三问量化：质量问须占可测指标至少一（漂移误报率/收敛次数/盲评分/复现率/指令预算）；复杂度问设上限、新增旋钮默认拒绝（替代≥2 旧旋钮才准入）；目标问写预期变化值+止损线。
3. 契约权威源边界：生成与参数绑定派生自契约；echo/replay/plagiarism 绝对红线+L1 外部量规+人工盲评独立不派生（冲突时红线恒赢）；正向槽与 QC 正向项同源共源风险由独立采样盲评覆盖。
4. 显式缺席+最小安全算子集+拍板提示（不静默回退也不硬空）；A/B 拆两组防交互混杂归因；确定收益先落地不等实验；分诊低置信度回退规则门；供给层 G1 前压测+三级降级；门参数分档表随契约版本走；简报分层+证据链+一键导出；角色边界显式定义；模型迁移与架构重构不同批。

**真值文档：** docs/design/refactor-blueprint-2026-12-02.md（v1.0）。讨论源头 docs/design/research-maoying-vs-inkforge.md 设计附录。

**执行约束：** 蓝图属讨论轮产物，六层任何卡开工前须过 G0 准入清单；在飞批次（续写质量批等）与积压 34 提交不受本蓝图追溯；prevTail 双锚对 DEC 12-01 拍板 4000 单锚的修订仍单独待 owner 裁决。verify: 文档落盘待 owner 复核。

## DEC-2026-1202-02 [OWNER] 续写批收尾取消，执行模型维持 iq3_s 单模型（2026-12-02）

owner 令：续写质量批收尾（Card-05 双模型对评+收口三件套）不再需要；DEC-2026-1201-01「双模型对比测评」条款废止。执行模型维持 iq3_s，后续重构 A/B 组一仅存「毛颖 vs 墨炉管线形态」对比维度，不含双模型维度。批内已落代码卡（Card-01/02/03/04/07+修复五枚）随 34 提交积压保留，push 与否随积压拍板一并裁；计划文档 checkbox 不再维护，进度真值=git log。交接文档 temp\handoff-inkforge-2026-12-02.md 已同步。verify: 无代码改动，文档留痕。

## DEC-2026-1202-03 [OWNER] prevTail 维持 4000+追加次前章锚 500；灰度载体=阿美主档一轮+新书二轮对比（2026-12-02）

**裁决（AskUserQuestion 两题，owner 亲拍）：**
1. **prevTail**：维持 12-01 拍板的 4000 单锚不回退，追加次前章尾 500 字符锚（毛颖调研 #2 双锚方案的收窄落地；draft8k 档 0=守卫不产槽，8K 窗约束不动）。槽名 prev2Tail，volatile/tail，插 prevTail 之后。
2. **灰度载体**：重构影子/灰度第一轮=阿美主档（库中唯一真实书，7 章）；后续 owner 添加一本新书做第二轮，两轮读数对比后定全量切流（G3 门输入）。

**执行留痕：** 主模型亲执（11-29 分工令）。先红后绿：assembler.test.ts 新 describe 三用例（槽位序/tail 截断/空缺与预算 0 守卫）；实现=config.ts DraftBudgets.prev2Tail?（draft 500/8k 0）+assembler draftSlots 守卫槽+chapter.ts 两装配点传 prevTexts[1]+rewrite.ts RewriteSlotsInput 透传（full 模式复用 draft 装配自然覆盖修订链）。verify: typecheck/lint exit0；全量 server859(+3)/web258/shared37 只增；config 钉值表随迁移注明裁决号。

## DEC-2026-1202-04 重构启动批开工留痕：第 0 层章程落盘+双通道两卡并行派出（2026-12-02）

**性质：** 执行留痕（蓝图依赖序既有条款执行，非新拍板）：第 0 层章程先行→确定收益（flag+影子观测）→①契约。

**动作：**
1. 第 0 层章程落盘 docs/design/refactor-charter-layer0.md——阶段门 G0-G4 准入清单、失败矩阵触发点操作化、回滚演练四项、双写对账规则、flag 惯例（INKFORGE_REFACTOR_<层>_<件>，默认=旧路径，影子单独 _SHADOW flag）、时间盒。任何重构卡开工前过 G0 检查单（章程 §1①-⑤）。
2. 卡面 RD-1202（docs/design/card-research-det-gains.md）派 code-reader（云端通道）：确定收益落点调研——配比倒挂实证/正向缺失矩阵/flag 缝/影子观测缝隙/A-B 对评脚本口径。报告回报后主审落盘 docs/design/research-det-gains.md（执行者无落盘工具，L-20261127-01 教训沿用）。
3. 卡面 SH 取证卡（docs/design/card-sh-ameli-baseline.md）派 sensitive-handler（本地 iq3_s 通道，owner 令按纪律派发）：阿美书（DEC-2026-1202-03 灰度载体）现网装配基线取证——正/负指令字符配比读数+正向缺位清单，产出骨架读数件 docs/design/sh-ameli-baseline.md，敏感产物不出本机。
4. R1-R4（shared 收拢，DEC-2026-1126-10 挂账）核实已落地在库（collapseWhitespace/BRACKET_TAG_RE/abortOnDisconnect 在库），无需重做。

**执行约束：** 两卡并行（写集互斥：RD 只读回报、SH 只写 sh-ameli-baseline.md）；hy4 窗已停派新卡（12-01 24:00 起），全走 ZCode Agent 通道；确定收益执行卡待 RD 调研回来后拆卡，过 G0 再派。

## DEC-2026-1202-05 [OWNER 指引] 毛颖工作区素材挂接：J:\创作=A/B 组一毛颖侧基线+独立量规+⑥层样板（2026-12-02）

**owner 原话：** 「J:\创作有毛颖的成品和对作品的分析，可以拿来做对毛颖的参考对照」。

**素材盘点（结构级，正文未读）：**
- 成品：J:\创作\阿美续写\阿美-第七章-饯别.txt（27KB，毛颖管线今日 15:55 定稿）；
- 大纲：阿美续写大纲-v2.md（39KB，毛颖大纲师产物，原 v1 不覆盖）；
- 分析件 _derived/：原著情色写法考据.md、大纲基调审计.md、大纲要素溯源表.md（含露骨内容，不整读）；
- 工作流实录 _derived/：拍板记录.md（owner 四拍板含原话与依据）、续写素材台账.md（物证链/装置登记/锚句/状态机/签字链/定稿账）；
- 量规：_derived/_cal2.ps1（句级尺，owner 亲造）。

**挂接四件：**
1. **A/B 组一毛颖侧量化基线**=第七章定稿账读数（8356 字/情色句占比 32.9%/感叹号 6.91‰/气口 22.0‰/引号 126 配平）+原著基线（38399 字/34.6%/9.4‰/25.3‰）；墨炉侧改后产出以 _cal2.ps1 同尺对照。
2. **独立外部量规**：_cal2.ps1 独立于墨炉契约（防共源失效，蓝图①权威源边界条款），G2 门尺子件=owner 尺优先；尺子口径变更须停测留痕（失败矩阵「尺子错」行）。
3. **⑥界面层真实样板**：拍板记录（选项+依据+后果+owner 原话）与素材台账（简报形态）=毛颖形态下 owner 真实交互样本，⑥层「入口三动词」设计以此实证校准。
4. **素材台账 vs 墨炉伏笔系统对位调研**挂 backlog（毛颖锚句登记/指定回收处/状态机 vs 墨炉 foreshadow b6f1ec3）。

**敏感纪律：** 分析件与成品正文含露骨内容，主会话不整读；内容级取证走 sensitive-handler/骨架通道；装配侧基线（SH 取证卡）与产出侧基线（本件）互补。

## DEC-2026-1202-06 确定收益批验收收口：DG1/DG2 验收+双轴评审+四裁决（2026-12-02）

**收口：** 四提交推清至 33ec7ca（16e19a5 DG2 methodSlot → cfc4242 DG1 正向核对表/修法 → 149bc21 评审收口修正 → 33ec7ca docs 归档）。验证链：typecheck 零错+870/870 全绿+冒烟 8787 正常+安全面零新增（零依赖变更）。code-review 双轴（Standards/Spec）并行已跑，发现全处置。

**裁决四条：**
1. **Spec 疑点 1 驳回改法、保留现行取法**：评审建议按 top major finding 取 hint——核实 Finding 无 kind 字段（{dimension,severity,quote,comment}），QC 七维（设定一致/人物一致/情节推进/文风贴合/节奏/结尾钩子/重复度）与五禁令（L0 机械命中：套话/复文/脚本/缩水/防抄）不同构，硬映射稀疏退化。毛颖 #6 在墨炉侧正当落地=按 L0 命中域取方向（禁令+方向成对）；条件=存在 major（findings 驱动 rewrite，major=实质问题）+首个在场禁令。语义已写实进 appendPositiveFixHint docblock。
2. Spec 疑点 2 采纳：注释矛盾修准确+补 anchor<0 尾部追加用例（+1=870）。
3. Standards #1/#2/#4 采纳：renderMethodSlot 死转发删除（assembler 直用 METHOD_SLOT_TEXT，与卡面字面偏差留痕：卡面要求函数导出，意图=槽产出文本已由常量达成）；kind 枚举单源化（render.ts 导出 type+KINDS，删别名分支）；「直接输出」锚提 OUTPUT_ANCHOR 共享常量防静默失锚。
4. Standards #3（RewriteSlotsInput 九字段 Data Clumps）不修挂 backlog——既有结构非本次引入，重构收益低。

**观测计划（卡外，待跑）：** 隔离库（VACUUM INTO 副本+独立端口，A/B 脚本口径）跑阿美书章生成 → 导出正文 → _cal2.ps1 同尺读数 vs 毛颖第七章定稿账（8356 字/32.9%/6.91‰/22.0‰）；装配配比改前改后对照（methodSlot+正向核对段进入后正/负字符配比）。生成走 Strata API（owner 已切端点）。

## DEC-2026-1202-07 SH 取证验收+Strata 切档结论+基线锚点（2026-12-02）

**SH 取证卡验收 PASS**（sensitive-handler 本地 iq3_s，77 工具调用全程只读）：报告 docs/design/sh-ameli-baseline.md 四节齐备、零正文零引文（词表抽查 0）、重装配 vs promptTokens 三步同率 ≈1.97 字符/token 交叉核对支撑口径。

**基线锚点（目标 run=78813d52，第 7 章，重装配改后口径）：** 正向（P）13068 vs 负向（N）1518 字符（逐步求和含重复注入）；中性素材/协议（M）45350。正向缺位=qc×3+summarize 共 4 步（仅硬规则护栏在场）。

**口径注记两条：** ① 读数为改后口径——重装配用当前工作树代码（methodSlot 227/fixHint 39 已计入），作观测对照「改后」侧；「改前」侧从 RD 预算表手算（差 methodSlot 一项）。② QC 正向核对段（DG1 新增）随 qcTaskProtocol 归 M 类非 P——分类粒度 judgment call，不改判。

**数据态发现：** 阿美书供给槽实际填充远低于预算（worldview 542/20000、characters 182/8000、blueprint 322/1000）——毛颖调研「配比倒挂」（设定 28000 挤占）在阿美实际态不成立，实态=轻供给+中指导（P 13068/M 45350≈1:3.5）。③供给层按需查询（ContextService）对阿美态的增益重点在「供给不足」而非「供给挤占」，重构②指导层（正向加权）优先级高于③供给侧重排。

**Strata 切档结论（owner 12-02 告知端点切回）：** sensitive-handler 本地承载（new-provider-3/iq3_s）与墨炉 app 执行端点相互独立，切档未伤 ZCode 本地 agent 通道——SH 全程正常工作实证。[Strata切档杀sensitive-handler] 记忆的触发条件收窄：墨炉 app 内「切档类操作」（设置页切模型档位）曾致通道死，本次「切回 Strata API」（端点切换）不触发；后续仍按记忆纪律警戒切档类操作。DEC-2026-1202-02「执行模型维持 iq3_s」的墨炉侧状态由 owner 亲变更为 Strata API，重构 A/B 组一对比=同 Strata 模型下毛颖 vs 墨炉管线形态，维度更纯。

## DEC-2026-1202-08 观测对照收口：组一首批读数+两发现+尺子维护呈报（2026-12-02）

**观测卡验收 PASS**（sensitive-handler，58 分钟八步全过）：报告 docs/design/obs-ameli-ch7-ab.md。隔离库重跑阿美第七章（run 9beb82ac，Strata API，48.5 分钟 done，maxRounds=2 与基线同口径），owner 句级尺同尺对照毛颖定稿账。

**五项读数：** 字数 3962 vs 8356（47.4%）｜情色句占比 33.2% vs 32.9%（**持平**）｜感叹号‰ 1.0 vs 6.91（**−5.9**）｜气口‰ 25.2 vs 22.0｜引号双侧配平。末门禁 needs_human（降档入库）。

**发现两件：**
1. **rewrite 逐轮缩水（代码级事实）**：版本链 6647→5060→4045——draft 达标（6647/7000），rewrite 两轮各砍 24%/20%；shrinkGuardFix 60% 下限工作正常但数学上允许单轮砍 40%，终稿 4045=原稿 60.8% 贴线过。修法属参数裁决（owner 独占），已 AskUserQuestion 呈报。
2. **感叹号特征标缺失**：原著 9.4‰/毛颖 6.91‰ vs 墨炉 1.0‰——本次已含 DG1/DG2 正向注入仍如此，指向档案/词表层特征标内容缺口（owner 词表资产范畴），非注入结构问题。挂 backlog 待 owner 词表层处置。

**尺子维护呈报：** owner 原件 _cal2.ps1 无参数块+硬编码第二路输入已不在盘——本次按卡面条款用逐字同源副本（等价性在原著三项精确复现 38399/34.6%、242/1203 句）。建议 owner 择机给 _cal2.ps1 加参数块（防原件腐化后尺子断链）；失败矩阵「尺子错」警戒线内暂不阻塞（副本等价已验证）。

**解读纪律：** 单样本观测，不急断言端点差异（12-01 iq3_s run 产出 7000+ vs 本次 Strata 3962——端点/数据态变量未分离）；组一定位=蓝图「正文天花板」差距的量化证据成立，G2 门输入在案。

## DEC-2026-1202-09 [挂账] 两项待 owner 拍板（AskUserQuestion 已呈未答，2026-12-02）

1. **shrinkGuard 下限**：rewrite 逐轮缩水修法三选（85% 硬下限/软约束+观测/挂 backlog 等样本）——参数裁决 owner 独占，未拍前不改代码（主模型不代决）。
2. **_cal2.ps1 参数块**：owner 原件尺子维护（我加 param 块默认值兼容/owner 自改/不动）——owner 资产文件，未点头不动。期间同尺读数走逐字同源副本（等价性已三项复现验证，scratch 留档）。

两项目前状态：呈报在案，owner 随时拍板即生效；不阻塞①契约层开工（缩水修法属④环路参数，非①前置）。

## DEC-2026-1202-10 SG 卡验收收口：shrinkGuard 85% 落地（owner 拍板 DEC-2026-1202-09① 执行留痕）

**收口：** commit adc193d（4 文件 +17/-7）：chapter.ts shrinkGuardFix 文案+0.85、:384 minCharsFloor（gate 硬判定实际钉值，执行者主动定位）0.85；l0.ts shrink_guard 文案+注释（保留 DEC-2026-1129-01③ 历史裁决号+追加新号）；l0.test 钉值+新增 6647→5000（75%）应拦回归用例；gate.test fixture 同步。验证链：typecheck 零错+871/871 全绿（一次 ERR_MODULE_NOT_FOUND tsx 瞬态，三据定案非代码问题）。diff 逐行审全覆盖（17 行小卡，主审人审代双轴留痕）。grep 未改项核验：blueprint-merge/routes 的 0.6=近重复判定比例，语义无关未动 ✓。

**效果：** 本次观测场景重演时 rewrite#2 产 4045 < 新下限 5650 → 守卫拦截进重写回路，不再贴线过关；每轮最多缩 15%，两轮 ≥72% 原稿。

**注：** 卡面「下限 5649」系主审口算笔误（6647×0.85=5649.95，Math.round=5650），执行者按实现取整钉 5650 处理正确。

## DEC-2026-1202-11 SH 小卡验收收口：_cal2.ps1 参数块落地（owner 拍板 DEC-2026-1202-09② 执行留痕）

**收口：** sensitive-handler 本地通道改造 J:\创作\_derived\_cal2.ps1——文件头 param 块（$Target/$Baseline，默认值=原硬编码路径逐字节捕获回写非手敲），四行引用替换+param 插入外零改动；改前备份 _cal2.ps1.bak-20261202（SHA256 对齐+mtime 保留）。主审抽查头部：BOM 保留（卡面「无 BOM」描述系笔误，实况带 BOM，按字节保全未动）、param 落位与词表原样 ✓。

**行为零变化证明（两组金样对拍 diff 空）：** rerun 件五项 3962/33.2%(56/254)/1.0‰/25.2‰/102 逐字一致；原著基线 38399/34.6%/9.4‰/25.3‰ 与素材台账 §D 一致。尺子断链风险解除：今后任意稿件可 `-Target`/`-Baseline` 显式喂参，不带参数=现行行为。

## DEC-2026-1203-01 重构①契约层（L1 最小闭环）批次收口：四卡+两直修+双轴评审处置（2026-12-03）

**收口：** 七提交推清（8e20f58 C0 迁移 0018 → b667231 C1 编译器 → f06d86b C2 双 flag 接线 → c656664 直修 boundAt → fc34388 C3 查询面 → b82f353 直修 verify taxonomy → 467926c 评审收口）。验证链终态：lint/typecheck 零错+全量 vitest **898/898**（基线 871，+27：迁移 1+编译器 10+接线 9+查询面 6+直修回归 1）+knip 零新增+冒烟临时数据目录（不连主库）+安全面零新增（零依赖变更）。行为零变更宪法成立：两 flag（INKFORGE_REFACTOR_L1_CONTRACT/_SHADOW）缺省 off，既有用例零改动零删除=机械证明。

**四卡留痕：** C0=0018_contract_snapshots.sql（contract_versions hash UNIQUE 幂等锚+prompt_snapshots 影子+runs.contract_hash，TEXT 主键沿库事实）；C1=src/contract/**（compileContract 纯函数 canonical 键序 sha256、collect 六源聚合复刻 chapter.ts:136-185、缺源即抛 ContractSourceError 禁兜底）；C2=tryCompileContract 三调用点钉版+writePromptSnapshot 影子旁路（R2 对账口径：快照≤版本且缺失行=复用路径，resume 用例钉死）；C3=列表/直出/verify 三只读端点（drift 恒 200 显式化）。

**执行纪律记录：** C0 两轮合规停报（①4 回拨段漏删新列 duplicate column；②open.test.ts 钉值漏盘 3 处——R5 调研只盘了 migrate.test.ts）→ 主审实证后卡面修订授权续跑；C1/C3 一次过；C2 一次过+偏差申报①抓出 C1 真缺陷（boundAt）。派卡通道=ZCode Agent 串行（hy4 窗口已过期停派）。

**两处主审直修：** ①c656664 bundleBoundAt 退出契约面（live 回落时间戳致 hash 非确定性，幂等锚失效——Plan-待过 G1 必修项已闭环）；②b82f353 verify body 坏形 500 与源漂移 200 drift taxonomy 分开。

**双轴评审处置（Spec+Standards 并行，发现全处置）：** Spec：零越界（排除项五条逐核）；(c)1 defaults-pin 裸子串钉失效→采纳收紧（467926c/R9）；(c)2 voice 回落语义宽一档→维持（chapter.ts 同式，R8 勘误留痕）；(a) 文档滞后→计划 R7-R9 回填。Standards：#1 红线参数副本自相矛盾→notation 方案（defaults.ts 逐值标注派生/独立红线，echo/replay/plagiarism 四项④层禁消费，独立红线恒赢）；#2 voice 回落字面踩章程 §2→维持现行，**章程边界句修订呈 owner 裁**（源级回落≠编译器兜底，规则变更不代决）；#3 对账无生产接线+prompt_snapshots 无幂等锚（崩溃窗口孤儿行）→**G1 硬前置卡挂账**（与定时对账合并）；#4 钉版样板三处重复/#5 测试夹具四文件复制/#7 source union→backlog；#6 即 #6 收紧项已修。合规确认：flag 三位置齐、命名合 §5、0018 回滚注释合 0017 先例、裸 SQL 未上路由。

**挂账清单：** 【G1 门硬前置】对账生产化卡（定时对账任务+快照幂等锚/崩溃窗口容忍——G1③「零漂移连续 3 天」无此卡即空读数）；【owner 待裁】章程 §2 边界句（源级回落≠编译器兜底）；【backlog】deleteBook 补两新表清理、routes 钉版样板收拢（⑤层编排时）、测试夹具共享化、ContractSourceError source union、draft 侧 pickBudgetProfile 接线（③层）、open.test.ts 首用例标题陈旧（写 13 实 18）、#1 worldview 摘要化=L1 第二阶段（另起小计划，plot/spectrum 行协议范式可复用）。

**下一步：** ① L1 第二阶段（#1 worldview 摘要化）；② G1 前置对账卡；③ owner 实测点位（flag on 起服 POST run 看 contract_hash 钉版+GET contracts 查询面——两 flag 缺省 off 对 owner 现行使用零影响，实测随时可做）。

## DEC-2026-1203-02 章程 §2 边界句裁决：修正文版落地+回落白名单设立（2026-12-03）

**拍板：** owner 选修正文版（AskUserQuestion 三选：修正文版/原草案版/不修订章程，首轮呈报未答本轮重新呈报后拍板）。§2 契约编译错行后增边界句「源级回落≠编译器兜底」（三条件：(a) 章程末回落白名单登记含管线同式锚点 path:line，白名单外即违宪；(b) 回落末端以 ContractSourceError 收口禁 undefined/内置默认向量；(c) 回落方向收窄而非放宽，管线末端 undefined 容错不得镜像入编译器）+ 章程新设 §8 源级回落白名单，首条=voice 两步回落链（collect.ts:32-44 ↔ chapter.ts:169-187）。白名单增删=规则变更，须 owner 拍板。code-review 检查项=核 (a)(b)(c) 三条。

**critic 评议留痕：** decision-critic 立场=修正后赞同，对原草案出 [HIGH_RISK_OBJECTION]（「复刻管线语义」无白名单封口=为未来任意兜底开制度性缺口；「计划文档列明」约束力不足——计划文档随卡归档后不可检索比对，code-review 无固定真值源），主审采纳。采纳修正文后异议消。替代方案「改代码消灭回落」critic+主审双否：与生产链分叉致契约 hash 失真，违反 DEC-2026-1203-01「复刻 chapter.ts:136-185」拍板前提。事实抽查复核：collect.ts 两步回落末端 throw 在场、chapter.ts 生产链 undefined 容错与编译器方向差异属实。

**同批环境留痕：** hy4 限时通道节已自 dispatch-discipline skill 删除（2026-12-02 到期次日义务，含两处悬空交叉引用清理）；回切演练=dispatch_guard --check 实测 exit 2 正确报「已超窗回 ZCode Agent 通道」（TICKS C-20261203-0117 + 一体命令 BACKUP-BASELINE-REFRESHED，HARD=0）。

## DEC-2026-1203-03 无人值守授权总纲：owner 两批 AskUserQuestion 八项拍板（2026-12-03）

**背景：** owner 令「把所有待裁决的都发我裁决，之后新会话无人值守状态，一路开工到全部落地」。本条=授权真值，后续会话（含新会话）据此执行，勿重复呈报已拍事项。

**八项拍板终态：**
1. **施工范围=G1-G3 条件式预拍板**（owner 原答「G1-G3 现在就拍板」，语义确认选条件式）：各门准入清单全绿（主审+critic 复核留痕）即自动过门；需 owner 在场的条件（G2 盲评独立采样/新书二轮载体）不齐则该门挂账、后续层施工继续不停。施工覆盖蓝图依赖序②指导→③供给+④环路→⑤编排→⑥界面全层，flag 缺省 off 零行为变化宪法不变。无条件过门切流=与章程不做清单冲突，永不在执行选项内。
2. **flag-on 实验参数=主审亲持+decision-critic 评议留痕定值**，G2 切流前汇总呈 owner 追认（SG 85%「参数裁决 owner 独占」先例的 flag-on 路径例外授权；主路径零变化旋钮不进正文交付）。
3. **发版=积存不发版**：不打 tag 不发版（NSIS 模板快照 hazard 规避），提交积存 owner 回来统一发。
4. **资产类挂账三项全不动**：landing-words 单字泛化词删减/感叹号特征标补充（墨炉 1.0‰ vs 原著 9.4‰ 缺口）/阿美主档补蒸——全挂账等 owner 回来逐项裁，机器不碰 owner 词表与档案资产。
5. **T3 [PROXY-DECISION] 驳回→立即补卡**：章节摘要 GUI 展示面卡排入无人值守队列（web-gui-tester 黑盒验证+提交信息标注未 owner 实测）。
6. **rerun/adoptPartial UI 无人值守补卡**（同上验证纪律），不再等⑥层。
7. **卫生批插空清**：web backlog 存量四项（useRunEvents 死代码/回退轮询相对路径/错误消息嗅探结构化/SSE-404 探测零覆盖）+L1 批 backlog 六项（deleteBook 两新表清理/routes 钉版样板三处收拢/测试夹具共享化/ContractSourceError source union/open.test.ts 首用例标题/draft 侧 pickBudgetProfile 接线→W1 计划已裁本批不接线则顺延）+409 判类文案正则+L0 augment 重复票卡面删除。
8. **G1③ 计时起点注记（主审操作细节）**：对账零漂移 3 天实读数须真实影子流量，无人值守期以隔离库合成 run 验证定时器与读数形态（不碰主库、不烧 owner 端点配额长跑），正式计时自 owner 回来实跑起。

**验收纪律不变项：** 派卡/验收全流程守 dispatch-discipline；GUI 卡提交信息注明验证状态；切流类操作（真灰度/发版）零授权；owner 在场条件齐时门过留痕格式=「DEC-2026-1203-03 条件式预拍板第 N 门，清单逐项证据见 <路径>」。

## DEC-2026-1203-04 并行车道撞基线事故与 G1-A 停报裁决（2026-12-03）

**事件：** G1-A 执行卡全量环红 2 例（settings-import.test.ts 两例 expected 502 to be 200）合规停报。主审按 systematic-debugging 四阶段根因定位：**非环境非本卡缺陷，系并行车道碰撞**——C7 精炼引擎卡（DEC-2026-1126-10 批，另一会话车道）于 01:38:54 提交 eaa54bd 至 master（在 L1 批 454635d 收口后 36 分钟），按 T7 钉死口径把 refine 失败语义改为「不重试不降级不跨段合并」，同步改 refine.test.ts 101 行，但卡面边界外两枚 http 断言明知沿用旧重试语义而未触碰（其 commit message 留痕「按卡面边界未触碰」）。时间线自洽实证：454635d 时点 refine.ts:98 存在 attempt<2 重试（L1 收口 898/898 为真）。

**裁决（验收期修正分工：测试小改主审直修）：** 两枚测试对齐 T7 现行口径（502+reason 精确钉值 refine-map-failed: segment 3/4 / refine-map-empty: segment 2/4，标题同步改写防「标题陈述旧行为」陈旧复发），d8f941c；G1-A 四文件验收过（exec 契约判读+偏差申报复核+主审亲跑验证链：lint/typecheck 零错+定向 9/9+全量 899/899）commit 0e57c82。

**多车道拓扑（现场取证 01:47）：** master=eaa54bd（C7 车道，01:38）；**fb-f1 分支活跃**（bf8231d 01:41 FB-F1-1 FREQTERMS 30 字下限+缺口重试、3e17086 01:46 FB-F1-2 高频词独立常注槽 renderFreqTermsBlock 与 draftSlots 装配）——与 W-B 卡写集（config.ts/assembler.ts）语义相关；reflog 证实 G1-A executor stash/pop 无越权。

**后续纪律（本批起）：** ①每卡验收前 `git log --oneline -5` 重验基线（并行车道新提交=基线漂移须重跑全量）；②W-B 派卡前对 fb-f1 合入态重锚 assembler/config（BUDGETS_DRAFT 十三键/slotReport 形状）；③执行卡派发提示词加「写集外红测=车道噪声先 git log 核对，停报勿越界」条款。

**G1-A 卡面勘误注记：** 卡面写 toBe(19)=8 处实为 10 处——2 处系新用例自身断言（卡面内部口径不一致非漏盘，执行者如实申报）。

## DEC-2026-1203-05 无人值守批次执行留痕：全串行队列十卡落地（2026-12-03）

**范围：** unattended-authorization-1203 队列全清（W-A→W-B→T3-UI→RU-UI→HY-WEB→HY-SRV→L2-A→L2-B→L2-C 九提交十卡，ce551ad..8c1bcbb 共 10 commits，积存未推未发版）。

**通道事实：** opencode hy4-free（owner 令免费范围内派发）完成 W-A（断链一次）/W-B/T3-UI 红测试段；T3 中途+RU-UI 前后 free 链四模型全限（hy4/deepseek/mimo Free usage limit、glm 下架）→ 按 dispatch-discipline CHAIN_EXHAUSTED 条款主审兜底亲执 T3 实现、RU-UI 全卡、HY-WEB/HY-SRV/L2-A/L2-B/L2-C 全卡。

**关键裁决（验收期修正分工内）：**
1. 97e16f8 直修残留编译断点（daily sum 缺 missingCount）→ 一行级直修 7e75ddc，前后红绿留痕；上批「typecheck 绿」声称与实态不符（cca9434 同型第二次）——**后续直修提交 verify 行必须亲跑 typecheck 全仓**。
2. L2-C 调试教训：draft 方法论块（stable 槽）落 systemText 非 userText——GUI 断言锚错位消耗一轮，先查 assembler stable/volatile 分流再写断言。
3. IAB 标签页事件管线中途整体失活（对照既有按钮亦无响应）→ 关标签重开即恢复；环境故障勿先入应用缺陷归因。

**终账：** server 967 / web 272 / shared 域类型扩展；lint/typecheck/deadcode 全绿零新增；GUI 黑盒已验（T3 三点+RU 四点，截图 gui-test-screenshots/）；迁移 0021 冒烟 200。

**开放（挂账 owner）：** 全部提交积存待 owner 回来统一 push+发版（DEC-1203-03#3）；L2 flag-on 实验参数汇总表 G2 前追认；G1③ 计时=owner 实跑起；资产类三项仍不动。

## DEC-2026-1203-06 L2 flag-on 实验参数 owner 追认 + 发版门收紧（2026-12-03）

**发版门（owner 令）：** 本轮（无人值守十卡+重构各层）全部 owner 实测落地后才考虑 tag/发版；11 commits 积存继续 hold（DEC-1203-03#3 沿用并收紧：实测前不 push 不发版拍板不启动）。

**L2 flag-on 参数追认（DEC-1203-03#2 挂账销号，AskUserQuestion 两项均「追认全案」）：**
1. operator 独立 volatile 槽预算 draft 400 字符/draft8k 不产槽；flag on 注入时 methodSlot 收编为 0（常驻 800 字方法槽停用防双注入）；槽位 fewShot 之后、表头【写法要点·本章】——追认。
2. 缺席语义：算子未命中回退最小安全集+非阻塞 run.notice 拍板提示；契约钉版缺席三态（no hash/行缺失/损坏）显式 skip 发 guidance_skipped，不静默兜底不中断 run——追认。

**效力：** G2 切流前参数汇总义务已履行完毕；两 flag 仍缺省 off，实测前不切流。

## DEC-2026-1203-07 ③供给+④环路计划评议处置：六卡放行派卡（2026-12-03）

**计划真值：** docs/plans/2026-12-03-l3-supply-l4-loop.md（code-planner 产出 6 卡全串行 L3-A/B/C+L4-A/B/C，七 flag 缺省 off，基线 server 967/web 272 只增）。

**critic 评议（有条件支持放行）主审逐项处置：**
1. [HIGH_RISK_OBJECTION] 归因幂等锚吞同维度多 findings → **采纳修法①**：锚改 UNIQUE(version_id,alarm,label,anchor_key)，l1_finding 行 anchor_key=dimension||'#'||quote sha256 前 16 字；dimension 列 NOT NULL DEFAULT ''（critic 小项 1 同修并入）。计划 SQL/类型/钉值/it-3b 四处已改。
2. OPEN-3 → 条件采纳：8k 照常注入+Task-B5 it-5b original 收缩读数留痕（G2 裁 8k 禁用与否）。
3. OPEN-4 → 采纳：compact.test it-6b NaN→占位 `—` 断言。
4. D-2（L4_TELEM 单 flag 无 _SHADOW）采纳；D-7 采纳（warn 带 [attribution-reconcile] 前缀）；取舍点 1（9800 vs 47100 止损押 A/B 组一）与取舍点 2（BoundGateParams 结构性禁消费）维持。
5. OPEN-1/OPEN-2 属需求澄清呈 owner（AskUserQuestion）未应答 → **主审按 critic+planner 一致推荐代裁（可驳回）**：三轮=记忆累计窗口（maxRounds 维持 2）；continuity 按蓝图不保留第四槽，G2 盲评须显式覆盖「人物一致性」子项（主模型担责取证）。

**效力：** 六卡条件全闭环，L3-A 起按序派卡；切流/实测仍后置 G2，全 flag 缺省 off。

## DEC-2026-1203-08 ③供给+④环路批次执行留痕：六卡全落地（2026-12-03）

**提交链（积存未推未发版，DEC-2026-1203-06 发版门）：** L3-A 839d23a+ed7feb3（operator.test lint 漏网授权直修）→ docs 77480ea → L3-B cc9e5f6 → L3-C e0d3d8c → 直修 51e2436（ctxq 脚本缺席判 fail 语义修正）+docs 38e16b9 → L4-A 541ae04 → docs 4b18cd8 → L4-B 04ed23c → docs 514ef50 → L4-C a13a7dc。

**终账：** server **1024**（起点 967，+57 只增）/web 272/shared 37 全绿；lint/typecheck 全绿零新增；deadcode=knip oxc-parser Array buffer allocation failed 环境崩溃挂账（基线同崩非本批引入，跨 L3-A 起四卡复现）；八枚新 flag 全缺省 off 行为零变化；迁移 0022 独占跑+回滚演练抽演过。

**验收期主审直修/裁决留痕：** ①L2-C 基线 lint 漏网（operator.test 两处 unused）——「声称绿与实态不符」第三次同型，教训升格：验收亲跑链必须含 lint 实跑；②ctxq 脚本无蓝图章设计内缺席计 fail 污染 G1 读数——直修后真库 n=200 fail=0（p50=0.02ms p95=0.54ms，首份真库压测读数可直接进 G1② 准入清单）；③L4-A「零 catch」钉值与 parse 转 skipped 不可兼得→修正为「catch 仅限 JSON.parse 一处」（R4）；④web BookDetailPage 补摘要按钮用例全量轮一次超时 flaky——单跑+复跑三据定案非回归。

**偏离裁量汇总：** R3（L3-B 三项）/R4（L4-A 三项）/R5（L4-B 三项）/L4-C 两项（grep 计数旧口径+夹具自修）全部采纳，均已留痕计划修订记录。

**开放（等 owner）：** 全部积存 push+实测（发版门 DEC-2026-1203-06：全部落地实测后才发版）；⑤分诊+⑥界面层排程=下一批 planner+critic；G1 门动作（真库读数已备三项中并发一项）等实测阶段；资产类三项不动。

## DEC-2026-1203-09 ⑤分诊+⑥界面计划评议处置：六卡放行（2026-12-03）

**计划真值：** docs/plans/2026-12-03-l5-l6-plan.md（6 卡全串行 L5-A/B/C+L6-A/B/C，四 flag 缺省 off，迁移 0023=decision_log+blind_eval 两表，基线 server 1024/web 272/shared 37 只增）。

**critic 评议（有条件支持）主审处置（R6 已落计划）：** ①[HIGH_RISK] H1 skip 记账断言钉受检版 currentVersion（禁断言 best 版）；②[HIGH_RISK] H2 夹具显式钉 L4_MEM=off；③D-7 用例 1 文本残留清理；④OPEN-7 worldview_profiles 孤儿清理并入 L6-A Task-A4（主审代裁可驳回：books.worldview_digest_id 绑定同模式收口）；⑤OPEN-2 补 G2 观测分项「误报 skip 后章被打回率」；⑥OPEN-4 补评分 400 零污染断言；⑦OPEN-6 简报分层/诊断抽屉+融合门行级静默记账记「⑥层 v2 待裁」。OPEN-1/3/5/8 按推荐放行。首次派发遇 API 连接超时中断重派一次（网络故障非任务问题）。

## DEC-2026-1203-10 ⑤分诊+⑥界面批次收口：重构六层施工全部落地（2026-12-04 归档）

**提交链（本批）：** L5-A 02f0c4e → L5-B 87098c8 → L5-C 3dfcb50 → L6-A 51aac3f → L6-B 7874099 → L6-C 317874c + 直修 af84190（L4-B memory.ts untracked 漏网补提交——「验证链抓不到 untracked 在场盘面」，后续卡面已烙 commit 前 git status 逐一核对条款）。

**重构总账（蓝图 refactor-blueprint-2026-12-02 六层）：** 第 0 层章程+确定收益+G1 对账（前批）→①契约 454635d→②指导（无人值守批 79f7de6）→③供给+④环路（DEC-2026-1203-08，server 1024）→⑤分诊+⑥界面（本批）。**终态基线：server 1071 / web 279 / shared 37 全绿只增；重构 flag 全集缺省 off=零行为变化；迁移 0018-0023 全数在库。**

**L5/L6 验收裁量（R6-R8 已留痕计划）：** H1/H2 两 HIGH_RISK 修卡落地；OPEN-7 worldview_profiles 孤儿清理并入 L6-A（代裁可驳回）；L5-C skip 处置上移取行为钉值；L6-B/C GUI 黑盒四场景+三场景全 PASS（截图 gui-test-screenshots/l6b-*、l6c_*，l6c 截图未入库=沿 ru*/t* 先例）；泄盲防护（redactBlind 字段级剔除+评分 409+尺子 blind-r1）与「参数零写回」两止损线断言全绿。

**升级挂账（呈 owner）：** ①**migrate 对已迁移库二次启动 fatal（duplicate column 'outline'）**——L5-C 双进程竞态同根因，疑某迁移加列缺幂等守卫，常规 dev 重启路径待复核，建议实测阶段第一优先排查；②deadcode knip oxc-parser 内存崩溃（环境，基线同崩）；③web-gui-tester/lessons skill 执行环境不可用→CDP/playwright 黑盒替代（工具通道事实）。

**开放（全等 owner）：** 28 commits 积存（79f7de6..317874c）push+实测拍板（发版门 DEC-2026-1203-06：全部落地实测后才发版——**施工侧现已全落地，实测阶段条件成立**）；G1 门动作/G2 盲评（A/B 组一载体已备）/资产类三项；L1 二阶段 worldview 摘要化另起。

## DEC-2026-1205-01 面板拍板：OPEN-1/2+OPEN-7 追认、G1 对账卡执行、资产包延后 G2（2026-12-05）

**拍板（AskUserQuestion 四问，全选推荐项）：**
① OPEN-1/2 代裁照单追认（三轮=记忆窗口 maxRounds 2；continuity 按蓝图退预装）。
② G1 硬前置对账卡→现在排卡执行（范围=DEC-2026-1203-01 挂账原文：定时对账任务+快照幂等锚/崩溃窗口容忍；主审亲执；「G1③ 计时自 owner 实跑起」授权条款不变）。
③ 资产三件（landing-words 删减/感叹号特征标/阿美主档补蒸）→G2 读数完成后动，对照基线保持干净。
④ OPEN-7 照单追认（worldview_profiles 孤儿清理已并入 L6-A Task-A4 并验收）。

**顺带销陈旧：** 章程 §2 边界句已由 DEC-2026-1203-02 修正文版裁决落地，L1 批记忆中「呈 owner 裁」字样系陈旧；升级挂账①（migrate TOCTOU）已修于 68a4e4d。

**待面板（下批）：** OPEN-6 ⑥层 v2、毛颖迭代路线 P0-P3 处置、deadcode knip 崩溃对策、装机覆盖时机。

**执行留痕（DEC-2026-1205-01② G1 对账卡，12-05 主审亲执）：** 调研坐实定时任务/日锚+节流/reconcile_log 持久化/幂等锚/崩溃窗口容忍/drift 恒 200 查询面均已在场（queue loop tick 驱动），本卡新增=连续零漂移聚合只读端点 GET /api/reconcile/daily（days DESC ≤60 天+consecutiveZeroDriftDays；零漂移判定取 drift_count 字段值，断日破链、最新日漂移即止）+仓储聚合函数。测试：contracts 查询面新四用例先红后绿（红态=路由未建 404），queue 场景五接线钉首跑绿（buildApp 常驻 loop 落 UTC 今日行+合成 run 尾钩子行在场=授权条款 8 的套件内实证）。隔离库演练读数：首跑 inserted→同日双跑 duplicate（幂等锚）/节流窗无落行、连续三天全零 streak=3、最新日漂移即归零。G1③ 计时起点仍=owner 实跑。

## DEC-2026-1205-02 面板拍板第二批：⑥层 v2 延后、毛颖路线销账、deadcode 插空小卡、装机挂发版（2026-12-05）

**拍板（AskUserQuestion 四问，全选推荐项；第一批=DEC-2026-1205-01）：**
① OPEN-6（简报分层+融合门行级静默记账=⑥层 v2）→G2 读数完成后再动，避免污染归因。
② 毛颖迭代路线 P0-P3→确认已被重构总蓝图吸收，销账不另执行。
③ deadcode knip oxc-parser 崩溃→插空小卡排查（诊断能否降配跑通；坐实环境死则转手工抽样门禁）。
④ 装机覆盖 D:/inkforge→挂到发版后随新安装包自然销，实测载体=dev+隔离库。

**执行队列：** G1 硬前置对账卡（DEC-2026-1205-01②已批，主审亲执）→deadcode 插空小卡；均不碰发版门与资产基线。

**执行留痕（③ deadcode 插空小卡，12-05 即裁即行）：** 全量配置静默机器直跑通过零 OOM——12-03「跨四卡复现崩溃」系当时环境内存压力非工具死，无需降配/转手工抽样，门禁恢复常开。本卡自带新发现 migrate-child.ts（测试 fixture 进程 spawn 无静态 import）按 worker-plain.mjs 先例登记 knip.json entry；复跑确认误报清除、存量报告面不变。挂账②销。

## DEC-2026-1206-01 [PROXY-DECISION] API 接入层重设计四项代决：S0-S3 放行、S4/fallback 挂起、同运行时多模型附告警（2026-12-06）

**背景：** owner 缺位（AskUserQuestion 已呈报、owner 未应答）。API 接入层重设计方案经 decision-critic 有条件支持；唯一 `[HIGH_RISK_OBJECTION]`（迁移不可逆——回滚旧版会静默抹掉新配置与明文 key）已按「新格式落新文件、旧 config.json 迁移后只读不写、迁移测试+回滚演练」处置闭环。修正切片：S0 修存量 bug+能力按角色解析 → S1 profile 模型+迁移+设置 API/UI → S2 模型发现+连接测试 → S3 热切换 → S4 openai.ts（需求触发）。四门核验：门1 对 Q1/Q3/Q4 成立，Q2 为 owner 已表态点（`[OWNER-PRESENT]`）；门2 就代决范围成立；门3 成立（Q4 范围项无书面计划，`[LIMITED_INPUT]`）；门4 成立（高风险迁移项评议在案且异议闭环；Q1 需求、Q4 可搬迁需求属 owner 独占，留悬置）。

**裁决：**
1. **Q1 S4/openai.ts：本轮不排期 `[PROXY-DECISION]`。** 架构预留 `protocol` 字段与 factory 分支槽位，需求出现再排期。**「是否存在 OpenAI 接入需求」属需求澄清（owner 独占），留悬置待 owner**；悬置期默认=S4 零开工、槽位保留、不接 OpenAI 流量。依据：现网 Strata/LM Studio 全走 Anthropic（`apps/server/src/llm/factory.ts` 仅 createAnthropicProvider，无 openai.ts；`apps/server/src/config.ts` providers 仅 local/cloud），材料无 owner 需求证据；留槽为 DEC-2026-1111-03「统一 Anthropic client，内部保留角色路由」的扩展而非推翻。
2. **Q2 provider 失败策略：不代决（`[OWNER-PRESENT]`）。** owner 2026-12-01 已拍板「失败即停链、不降质续跑」；SubTrans 式自动 fallback 属同一决策点的反向选择，只能由 owner 新拍板。本条仅确认：本轮不排 fallback 任何工作；悬置期默认行为=堵死一律停（章失败→needs_human→run failed→停止续跑后续章；skipFailures 不再消费；证据 `apps/server/src/worker/queue.ts:26`、`docs/plans/2026-12-01-continuation-quality.md:99/:104`）。critic 的 `[DEPENDENCY-IMPACT]`「排期前需 owner 裁决」在本轮不排期下不触发。
3. **Q3 同一本地运行时多模型分流：允许 + UI 显著警示 `[PROXY-DECISION]`。** 文案=「同一运行时多模型，切换可能中断其他任务」。**放行前置条件：** ① 绑定/切换入口显著告警；② 上线前在目标 LM Studio 实机实测「同运行时切换模型是否中断其他通道/任务」并留痕，GUI 变更按项目规则黑盒验证；③ 实测确认中断时文案明示「会中断」，保留后续加同运行时校验/禁止多绑的退路。依据：critic 风险表 #5（概率中/影响高）+ DEC-2026-1202-07 切档类操作曾致共用运行时上的其他通道死（ZCode 本地 agent 通道实证；app 内多任务间是否同样中断未实测→由条件②闭环）；现有 `roles[role].model` 结构（`apps/server/src/config.ts:94`）本就按角色分模型，禁止多绑属新增限制、可能误伤合法用例。
4. **Q4 本轮批次范围：S0→S3 放行，四切片各自独立验收 `[PROXY-DECISION]`。** 按 S0→S1→S2→S3 依赖序推进；S4（Q1）与 fallback（Q2）挂起；key 加密属批 2 挂账。**「装机数据根是否要求可搬迁」属需求澄清（owner 独占），留悬置待 owner**；悬置期默认=本轮不做 key 加密、key 沿现状明文落新 provider 配置文件、数据根策略不变（DEC-2026-1123-01）。**附加条件：** ① S1 迁移卡须含迁移测试+回滚演练（新文件可删、旧 config.json 只读不写）；② 设置 API/UI 的 key 读取面不得回传明文（掩码/只写），新配置文件权限不低于现 config.json，备份/导出面不得新增明文 key 暴露，未涵盖则派卡前补入卡面；③ 不新增 mock 文件开关（DEC-2026-1117-03）、新配置读取顺序沿用文件压过 env（DEC-2026-1112-02）、新文件落数据根（安装目录，DEC-2026-1123-01）；④ 发版门不触碰，最终验收放行仍归 owner（DEC-2026-1203-06）。**范围项 `[LIMITED_INPUT]`：** 本批切片尚无 `docs/plans` 书面计划（仓库最新计划至 2026-12-03），依据=会话切片+现有方向证据；建议派卡前落计划文档留痕。

**一致推荐名单（门2）：** 主模型（四项均推荐；Q2 为维持既有 owner 拍板）；decision-critic（Q1 明确「S4 需求触发，材料无 owner 接入证据」；Q3 风险表 #5 判「概率中/影响高」并给「启用前实测+UI 告警」；整体计划有条件支持，唯一 `[HIGH_RISK_OBJECTION]` 已按新文件/旧只读/迁移测试/回滚演练闭环；Q2 标 `[DEPENDENCY-IMPACT]`「排期前需 owner 裁决」，本轮不排期故不触发）。Q2 不属代决事项，不纳入一致推荐票；Q1 需求、Q4 可搬迁需求属 owner 独占，不在代决范围。

**方向依据（门3）：** DEC-2026-1111-03（统一 Anthropic client、角色路由保留）；DEC-2026-1112-02（文件压过 env）；DEC-2026-1117-03（mock 仅认环境变量）；DEC-2026-1123-01（数据根在安装目录）；2026-12-01 owner 拍板「堵死一律停」（`queue.ts:26`、continuation-quality 计划 `:99/:104`）；DEC-2026-1202-07（切档中断共用通道）；DEC-2026-1203-06（发版门）；git HEAD `d6c4e96`（12-05 后无相关代码改动）。Q4 范围项无书面计划，`[LIMITED_INPUT]`。

**权限边界（门4）：** 无 owner 保留项被代决（Q1 需求、Q4 可搬迁需求留悬置；Q2 owner 已表态）；高风险迁移项 critic 已评议，唯一 `[HIGH_RISK_OBJECTION]` 处置闭环，未以「大家一致」替代评议；Q3 中高风险附条件闭环。

**主要风险与回退：** Q1 需求延迟→槽位预留、需求出现即排；Q2 单 provider 失败即停→质量优先的既有取舍，owner 可改判；Q3 同运行时切换可能中断其他任务→告警+实机实测，残余风险由用户知情选择，严重时可退到禁止多绑；Q4 迁移不可逆→新文件/旧只读/测试/演练已消除，切片独立验收保证可按卡回退；key 明文面→读取掩码/只写+权限条件；无书面计划→`[LIMITED_INPUT]`，派卡前补计划。

**驳回回滚清单：** 本裁决尚无已执行代码，当前无可回滚项。owner 若在落地后驳回：①Q1 改判有需求→直接排 S4，无回滚；②Q2 改判 fallback→属 owner 新决策（非回滚），已落地的停链逻辑不动即可；③Q3 驳回→移除多模型绑定入口/加同运行时校验（小改，约一卡）；④Q4 驳回→按 S0/S1/S2/S3 边界 git revert 对应提交，删除新 provider 配置文件（旧 config.json 从未被写，回退成本≈重配一次）；⑤key 加密若 owner 要求提前→批 2 提前，不构成回滚。不可逆部分：无（迁移已设计为可回退）。

**留悬置待 owner（逐字回答即可）：** ① 是否需要接入 OpenAI 协议 provider？若要，目标端点/模型/时间窗？② 是否维持 2026-12-01「provider 失败即停链、不降质续跑」不变？（默认维持；若要 fallback 请明确）③ 装机数据根是否要求可搬迁（换目录/换机后配置与 key 仍需有效）？（默认本轮不加密，批 2 再议）

**owner 驳回方式：** owner 任何后续表态（含对三项留悬置问题的回答）即覆盖本裁决并触发复议；高风险部分复议须重派 decision-critic 评议。

## DEC-2026-1206-02 owner 终决：API 接入层重设计四项（覆盖 DEC-2026-1206-01 代决）（2026-12-06）

**背景：** DEC-2026-1206-01 系 owner 缺位时的 [PROXY-DECISION]。owner 现已到场，经 AskUserQuestion 四项终决，按纪律 owner 表态覆盖代决并触发复议。逐项对照：Q2/Q4 与代决一致；Q1 明确需求（要接 OpenAI 协议，S4 排核心之后）；Q3 收紧（从"允许+警示"改为"禁止+不添加此功能"）。四项均为需求澄清或设计收紧，**无高风险翻案**（未推翻 2026-12-01「堵死一律停」拍板、未改迁移策略、原 [HIGH_RISK_OBJECTION] 迁移不可逆仍按新文件/旧只读/测试+演练闭环），故**无须重派 decision-critic 复议**，直接归档 owner 拍板。

**终决（owner，覆盖 DEC-2026-1206-01）：**
1. **Q1 OpenAI 协议（openai.ts/S4）：要接，排核心切片之后。** S4 进排期（S0→S3 之后），不再"无限期挂起"；架构保留 protocol 字段与 factory 分支槽位不变。需求确认：owner 明确「要接」，面向 OpenAI 协议提供商（DeepSeek/Ollama/SiliconFlow 等）；具体端点/模型/时间窗在 S4 开工前细化（S4 本轮零开工）。
2. **Q2 provider 失败策略：维持「堵死一律停」（=owner 2026-12-01 拍板）。** SubTrans 式自动 fallback 零工作；queue.ts 停链逻辑零触碰。
3. **Q3 同一本地运行时多模型分流：禁止，且项目不添加此功能。** 覆盖代决「允许+UI 警示」。设计落点：禁止多角色绑定到同一运行时（同一 baseUrl）的不同模型；S1 profile/角色绑定加校验——同 baseUrl 绑不同模型即拦截（400/409）。删除代决的「UI 警示文案」与「LM Studio 实机实测」两项放行前置（功能禁止，无实测必要）。依据：DEC-2026-1202-07 切档中断风险在配置层根除。
4. **Q4 批次范围：S0→S3 全做，四切片各自独立验收**（与代决一致）。S4（Q1）排 S0→S3 之后；key 加密仍批 2 挂账（待 owner 答数据根可搬迁性）。

**不变量（沿 DEC-2026-1206-01）：** 文件压过 env（DEC-2026-1112-02）；mock 仅认 env（DEC-2026-1117-03）；数据根在安装目录（DEC-2026-1123-01）；新文件隔离/旧 config.json 只读不写/迁移测试+回滚演练；发版门不触碰、最终验收放行归 owner（DEC-2026-1203-06）；回归基线只增不减。

**覆盖关系：** DEC-2026-1206-01 [PROXY-DECISION] 被本条整体覆盖（owner 决定优先）；其中 Q1/Q3 作废，Q2/Q4 结论与本条一致。迁移处置（HIGH_RISK_OBJECTION 闭环）不变。

**留悬置待 owner（不阻塞 S0-S3）：** 装机数据根是否要求可搬迁（批 2 key 加密前提）。

**执行影响：** code-planner 正按 1206-01 规格写 docs/plans/2026-12-06-api-redesign.md；Q3 改「禁止同运行时多绑」、Q1 改「S4 排期核心后」须同步——已发 SendMessage 通知，S1 卡面加「禁止同 baseUrl 绑多模型」校验任务，计划补 S4 占位节（核心后、本轮不开工）。

## DEC-2026-1206-03 owner 答数据根可搬迁：要求，批 2 全套（DPAPI 加密+可搬迁设计）（2026-12-06）

**背景：** DEC-2026-1206-01/02 留悬置「装机数据根是否要求可搬迁（批 2 key 加密前提）」。S0 切片收口汇报时经 AskUserQuestion 呈报（按 owner 令仅问一次）。

**owner 答：** 要求，批 2 全套——批 2 做 DPAPI key 加密落盘 + 数据根可搬迁设计（换目录/换机后配置与 key 仍有效）。

**影响：**
1. 批 2 范围确定=加密+可搬迁全套（原悬置期默认「本轮不加密、批 2 再议」升级为确定需求）；具体设计批 2 开工前另排计划。
2. 本轮 S0→S3 不变：S1-A keyRef 字段按计划「本轮=明文密钥值，字段名预留加密引用槽」执行；数据根策略沿 DEC-2026-1123-01（安装目录）至批 2 落地前。
3. S1 key 安全条款（读取面不回明文/只写、权限不低于 config.json、备份导出不新增明文暴露）仍有效，为批 2 加密的前置面。

**评议状态：** 纯需求澄清（owner 独占域表态），无设计翻案、无 HIGH_RISK_OBJECTION；原迁移不可逆异议仍按新文件/旧只读/测试+演练闭环。

## DEC-2026-1206-04 主模型裁决：S4 开工范围 + run.notice 转接档 + 批 2 登记（2026-12-06）

**背景：** API 接入层重设计 S0→S3 批收口（12/12 卡、24 commits 积存待 owner 三门）后，owner 开工令「项目继续未完部分」+「待决部分本会话裁决开工，现在决策」，把待决开发项委托本会话裁决并开工。三门（push/发版/验收放行）owner 明示「未答复」——本会话不触碰任何门控动作，S4 新提交继续积存。主模型拟三条裁决（排序/S4 范围/批 2），decision-critic 评议产出 [HIGH_RISK_OBJECTION]（worker 旁路）+ [DEPENDENCY-IMPACT]（run.notice 推翻 R2）；code-planner 独立同证 worker 旁路（计划勘误③）；code-reader 调研范围外直连点坐实用户可达泄漏。主模型亲核 main.ts:22 / factory.ts:21 / deriveLegacyProviders（providers-file.ts:298）/ config.ts:278 / app.ts:38-52 等关键断言后拍板。

**裁决（主模型，据 owner 委托 + critic 评议 + code-reader 调研）：**

1. **排序：S4 → 批 2。** S4 是 S0→S3 自然延续（DEC-2026-1206-02 Q1 owner 确认「要接」）；批 2 是独立 harder 设计（DPAPI 机器绑定）。keyRef 预留加密槽使两批相容、无硬依赖，主线先行。

2. **S4 范围（纯 OpenAI 协议：核心 6 卡 + 收敛补全 1 卡 + 接档 2 卡）：**
   - **核心 6 卡**：R0（retry 下沉 isRedirectRejection + 瞬态集扩 408/全 5xx；undici 匹配经 critic Node v24.21.0 实测结案——`redirect:'error'` 抛 `TypeError('fetch failed')`/`cause.message==='unexpected redirect'`/无 cause.code，anthropic.ts:12-14 现匹配有效）、P（presets 四行 DeepSeek/Ollama/SiliconFlow/openai-compatible + 跨协议 Q3 钉测 + web 镜像同步）、D（discover 协议感知 openai→Bearer 头）、O（openai.ts `/chat/completions` + SSE 流式，对齐 anthropic 骨架）、F（factory+worker 双路径分派收敛）、T（probe 层2 按协议分支）。
   - **S4-G（新增，分派收敛补全）**：code-reader 坐实 **rewrite-selection（routes.ts:2135）是唯一用户可达的 anthropic 硬编码泄漏**（中严重度）——state.provider（index.ts:28）经 deriveLegacyProviders 在 default profile 为 openai 时投影成 openai baseURL/key 但协议信息丢失（ProviderConfig 无 protocol 字段，providers-file.ts:279-291 projectProvider 无条件拷贝）。修法：rewrite-selection + backfill-summaries.ts:100 + style/cli.ts:44 改走 `createRoleProvider`（既有角色分派，S4-F 后继承 openai 分支，零新代码）；index.ts:28 state.provider 于 rewrite-selection 修后登记为残余（仅测试态 inlineQueue 消费，app.ts:52）；settings/test（routes.ts:2225，端点文案已明示 Anthropic 兼容地址）登记为已知限制。
   - **移出核心 → S4 后接档（owner 批「本轮完成后就可以接档继续」= R2 提级）**：E1（`config_hot_reload_invalid` code + queue 热载 invalid 接 deps.emit）、E2（worker→service IPC 事件桥）。code-planner 调研：run.notice 变体已存在（packages/shared/src/domain.ts:58，11 code）、IPC 管道已预留（supervisor.ts:39 'ipc' stdio + :42-44 onMessage 钩子），E1/E2=两端接线非新建变体；管线全量事件接线（queue.ts:89/:107 桩拆除）仍范围外（需 IPC 洪泛评估，单独拍板）。
   - **keyRef 纪律**（critic 裁决 1 条件，避免批 2 返工）：新增代码不直读 `profile.keyRef`，一律经 resolve 投影取 key；既有 5 处直读点（resolve.ts:60、providers-file.ts:284、probe.ts:48、discover.ts:23、routes.ts:2386）不新增；profile 增字段保持 `schemaVersion:1` 可选附加，版本升级留批 2 一次做完。验收 `grep -n "\.keyRef" apps/server/src` 直读点集合不超上述 5 处。

3. **HIGH_RISK_OBJECTION 回应：采纳。** critic 指出协议分派点不止 factory——worker/main.ts:22 buildRoleProviders 硬编码 `createAnthropicProvider(resolveRole(config, role).provider)` 无视 protocol，是生产唯一真实流量路径，单改 factory 则 S4 形同虚设；且此为今日既存缺陷（API 已收 `protocol:'openai'` schemas.ts:489，绑 default 后 worker 静默走 Anthropic，S1-B「禁静默走 anthropic」不变量只钉了 createRoleProvider 未钉 worker 路径）。主模型亲核坐实。S4-F 双路径收敛 + S4-G 泄漏修复满足 critic condition C（分派收敛、worker/probe 覆盖、范围外直连点逐一处置）。

4. **批 2 登记（开工前另排计划，不阻塞 S4）：** DPAPI key 加密 + 数据根可搬迁。**owner 澄清项（批 2 开工前须裁）**：「DPAPI 加密」与「换机后 key 仍有效」字面矛盾——DPAPI blob 换机不可解是其定义性质，只有口令派生密钥包裹 / 恢复码重认证 / 弱化为「仅换目录有效」几条路；此属需求层矛盾（owner 独占需求澄清域），主模型不代裁。另两技术前提：Node sidecar 无内置 DPAPI 可达路径（子进程/原生依赖/Tauri 侧，「谁调 DPAPI」待定）；DPAPI 是 Windows 专属（目标平台需确认）。
   - **owner 已答（2026-12-06 本会话）**：「维持『DPAPI 加密』，安全性更重要」→ **裁决（解本澄清项）：DPAPI 加密保留、安全优先；「换机后 key 仍有效」相应放宽**——DPAPI blob 换机不可解是其定义性质，换机须重输 key/重迁移（如要跨机须另评安全恢复机制，但安全优先、不为跨机削弱落盘加密）；数据根**换目录**可搬迁（同机同用户）仍与 DPAPI 相容。批 2 计划按「DPAPI 落盘加密 + 换目录可搬迁、跨机不保证」约束设计（owner 独占需求域表态，主模型仅 faithful 记录；跨机确切机制批 2 计划内再确认）。原三选一裁决向「放宽跨机有效性」收敛。

5. **委托留痕**（critic [INFO_GAP] 补档）：owner 指令链=「项目继续未完部分」+「未答复」（三门维持待决）+「待决部分本会话裁决开工，现在决策」（委托待决开发项裁决+开工）+「run.notice 在本轮完成后就可以接档继续」（R2 提级批准）。裁决范围覆盖：S4 细化（端点/模型/时间窗=现在；预设钉值=code-planner D1 草拟默认，验收以存在性+protocol+Q3 为准、数值可调不另开卡）/ S4→批 2 排序 / 批 2 延后。Q3 校验维持现状（validateRuntimeUniqueness 按 normalizeBaseUrl 分组、protocol 无关、mutate/loadHotReload 两写路径均强制，openai 预设自动继承，零校验代码改动，仅补跨协议钉测）——critic 提的「云端误伤/localhost 绕过」属既存限制，不在 S4 修（Q3 重设计范围外），登记已知。run.notice 经 owner 批准提级为接档。**三门（push/发版/最终验收放行）维持 owner 待决，本会话未执行任何门控动作。**

**评议状态：** decision-critic [HIGH_RISK_OBJECTION]（裁决 2c worker 旁路）已采纳（S4-F+S4-G 落地）；[DEPENDENCY-IMPACT]（run.notice 推翻 R2）已处置（移出核心、owner 批准转接档）；批 2 跨机 DPAPI 矛盾登记为 owner 澄清项（不代裁）。无未决异议。owner 委托范围明确（待决开发项裁决+开工），三门不在委托内、维持待决。

## DEC-2026-1207-01 主模型裁决：批 2（DPAPI+数据根）规划期裁决 + koffi 勘误 + owner 挂起登记（2026-12-07）

**背景：** S4 + 接档（E1/E2）全收口（HEAD 0520819，server/web/shared 全量测试绿、只增不减）后，owner 委托「待决部分本会话裁决开工」。批 2 = 最后待决开发项（owner 确认需求 DEC-2026-1206-03「数据根可搬迁」+ owner DPAPI 补充裁决「维持『DPAPI 加密』，安全性更重要」已登记 DEC-2026-1206-04 第 4 点）。code-planner 产批 2 计划草拟（docs/plans/2026-12-07-batch2-dpapi-dataroot.md，五卡 Task-01~05，draft 态未提交）；decision-critic 评议（读计划+代码+DEC），产 2 项 [HIGH_RISK_OBJECTION]（H1/H2）+ R1-R10 技术增量 + owner 决策点建议。主模型回应 HIGH_RISK + 亲持技术裁决；owner 独占域登记挂起（owner 静默、AskUserQuestion 两次未答）。

**1. [勘误 DEC-2026-1206-04] DPAPI 可达路径——正式更正：** DEC-2026-1206-04 裁决 4 登记「Node sidecar 无内置 DPAPI 可达路径」——**不成立，按 critic 建议（开工前正式归档）更正**。主模型实证（2026-12-07）：`koffi ^3.3.7` 已是 server 运行依赖（apps/server/package.json:19）；`power.ts` 有 koffi FFI 调 kernel32.dll SetThreadExecutionState 完整先例（injectKoffiForTest 测试注入 :13 / win32 门 :20 / koffi.load('kernel32.dll') :24 / try-catch 降级 :30-32）；build-dist.mjs EXTERNALS 含 koffi（打包闭环）；worker 进程生产已用 koffi（queue.ts）。→ **DPAPI 经 koffi FFI 进程内直调 crypt32.dll CryptProtectData/CryptUnprotectData 可达，零新增依赖**。计划 §1.3 koffi 前提据此更正（koffi 非「待引入」而「已在用」）。

**2. D-1 DPAPI 可达路径 = koffi FFI 直调 crypt32.dll（主模型亲持）：** owner 缺位，方案取舍按 AGENTS.md「常态 owner 决或主模型亲持」由主模型亲持；critic 支持（b'），驳回项对比成立（PowerShell=明文过管道+每次调用慢、napi-rs=新原生构建链重复造轮、Tauri 侧=破坏 dev 无壳部署）。**Task-01 spike 15 分钟实证证伪 + PowerShell 兜底逃生门**；critic 增量并入计划修订：ppszDataDescr 传 NULL（不用 out 指针+LocalFree）、spike 通过标准扩为「build-dist 产物 service+worker 双 bundle 真实往返」、真跨进程测试用例（spawn 子进程——同进程不能证 CurrentUser 跨进程语义）、entropy 常量钉死不可变（绑 dpapi:v1: 前缀版本）、CI 秒级门（DPAPI 不可用则 skip+mark）。

**3. H2 [HIGH_RISK_OBJECTION] D-4 单向门回滚销毁——采纳，alt-1 解（主模型亲持）：** critic 推理确认：v2 文件 + 旧 v1 代码 → readProvidersFile 回 null → migrateLegacyToProviders 覆写 v2 → profiles/overrides/role 绑定不可逆销毁（不在 config.json、重装机不可恢复）。**裁 = alt-1：不 bump schemaVersion，`dpapi:v1:` 前缀自描述**——旧版读 v2（schemaVersion:1 不变、keyRef 是密文串）把密文当 key 得 401 但**配置存活可编辑**，销毁根因消除；与计划自身「格式校验认前缀非认 schema」内部一致；DEC-2026-1206-04「版本升级留批 2」是预留语非强制。critic 所指销毁风险真实，但其 magnitude 取决于「v1 曾独立发版」——而 alt-1 使发布次序无关，无论 v1 是否曾发都根除销毁，裁决稳健。

**4. H1 [HIGH_RISK_OBJECTION] config.json 明文残留——采纳，处置登记 owner 挂起：** critic 事实链确认（settings.ts:9/12 明文 key 字段、v0.2.6 已写入 STRATA_API_KEY、PUT disabled 409 只读、POST /api/settings/test 仍消费明文、迁移只 copy 不删原件、inkforge.env 同型）。计划「搬迁=密文拷贝」只对 providers.json 成立；config.json/inkforge.env 明文残留 = 加密承诺破（同 key 仍明文在同目录）。**处置涉「config.json 只读」不变量（DEC-2026-1206-01 附加条件①）= 规则变更 + 回滚清单④ = owner 独占（AGENTS.md：规则变更任何情形不得代决；decision-proxy 四门亦求「无未决 HIGH_RISK_OBJECTION」，H1 正是）** → 登记 owner 挂起：选项 a（迁移后擦 key 字段，开只读不变量例外）/ b（维持只读+UI 告警）/ c（接受残留，与 owner「安全性更重要」矛盾）。[DEPENDENCY-IMPACT]：H1 处置后另启「config.json 只读」不变量复议。

**5. D-6 搬迁范围——登记 owner 挂起：** owner 独占（需求澄清——「数据/exe 分离」是否真实场景？）。选项 i：壳侧 DATA_ROOT_REDIRECT pointer（Task-04 壳卡）/ 选项 ii：整体搬安装目录（零代码+文档，tauri.conf currentUser 装机已满足「搬后数据存活」）。

**6. R1-R10 技术增量：** 待 owner 裁 H1/D-6 后并入计划修订（planner）——关键项：R3 迁移钩子（既有 v1 文件不被启动迁移加密，须「existing v1 则重写 v2」分支）、R4 v1→v2 重写只在 service 启动路径（worker 只读，避与 PUT 的 lost-update 竞态）、R5 写后复核（加密后立即解密比对，不符即中止，防「不 throw 但算错」的不可逆坏密文）、R8 解密失败分类（unreachable vs mismatch，写路径不得销毁密文）、R9/R10 指针 fail-stop（有效但目标不可达/空 → 不静默换根，fail-stop 或用户可见告警）、Task-02 拆分评估（02a/02b）、Task-05 文件集修正（排除 decision-log）、新增 config.json 残留处置卡（H1 裁后）。

**owner 状态与阻塞：** owner 静默（H1/D-6/三门/「下一步」均未答，AskUserQuestion 两次未答）。批 2 执行**阻塞待 owner H1（config.json 处置）+ D-6（搬迁范围）**——owner 独占（规则变更/需求澄清），按 AGENTS.md 不代决；H1 是 HIGH_RISK 安全缺口，owner「安全性更重要」裁决要求处置完成才发版。技术地基已备（D-1/D-4 已裁、koffi 勘误实证），owner 裁后 → planner 修计划（R1-R10 + H1 处置卡 + D-6 范围）→ 开工。

**评议状态：** decision-critic H1/H2 [HIGH_RISK_OBJECTION] 均采纳（H1 处置=owner 独占登记挂起不代裁；H2 alt-1 解主模型亲持）。主模型权限内无未决 HIGH_RISK。三门（push/发版/最终验收放行）维持 owner 待决，本会话未执行任何门控动作。S4+接档 commits + 本 DEC 积存待 push。

## DEC-2026-1207-02 owner 批 1 裁决：H1=a 迁移后擦 key + D-6=i 壳侧指针；批 2 处置（三门挂起/EOF 亲持）；D-1/D-4 升 critic 复审（2026-12-07）

**背景：** 主模型按 owner「所有待裁和需要重新裁决的都推我」令，全量呈报待裁/复裁项（批 1：H1/D-6/D-1/D-4；批 2：三门/EOF）。owner 裁批 1；批 2 三门未答→维持挂起；EOF 推主模型亲持；D-1/D-4 owner 令升 critic 复审。

**owner 裁决（批 1·owner 独占域）：**

1. **H1 = a 迁移后擦 key 字段**（规则变更域）：owner 授权规则变更——「config.json 只读」不变量（DEC-2026-1206-01 附加条件①）开**例外**：providers.json 经 DPAPI 加密迁移后，擦除 config.json/inkforge.env 中 STRATA_API_KEY/INKFORGE_CLOUD_API_KEY 等 key 字段，消除明文残留（同 key 不再明文暴露于同目录）。选项 b（维持只读+UI 告警）/c（接受残留，与「安全性更重要」相悖）驳回。**[DEPENDENCY-IMPACT]**：处置后另启「config.json 只读」不变量复议（本例外系批 2 迁移一次性裁决，不变量是否泛化待复议）。

2. **D-6 = i 壳侧 DATA_ROOT 指针**（需求澄清域）：owner 确认「数据/exe 分离」是真实部署场景——需 **Task-04 壳卡**：壳侧读 DATA_ROOT_REDIRECT 指针（或等价机制），数据与 exe 分离（exe 升级/重装不动数据）。选项 ii（整体搬安装目录、零代码+文档）驳回。DPAPI 绑用户 SID+机器+entropy 不绑路径，换目录后密文仍可解（与 DEC-2026-1206-04「换目录可搬迁、跨机不保证」一致）。

**D-1/D-4 升 critic 复审（owner 令）：** owner 选「加派 critic 复审再裁」——已派 decision-critic 独立复审（D-1=koffi FFI 直调 DPAPI；D-4=dpapi:v1: 前缀自描述/不 bump schemaVersion）。critic 结论回后主模型重裁 + 补记本 DEC。（critic 在飞。）

**批 2 处置：**
- **三门（push/发版/最终验收放行）：owner 静默，维持挂起**——owner 独占，按纪律不重复呈报、owner 未答前不执行任何门控动作。S4+接档 commits + DEC 仍积存未推。
- **EOF 截断处置：推主模型亲持**——主模型裁=**禁静默截断**；clean EOF 无 [DONE]/message_stop 时标 finishReason='eof_truncated'，管线视该结果为不完整（重试/告警，不得当完整章入库）；双协议统一（anthropic 同款缺口）。落地=独立 backlog 卡（流区敏感码：双协议+管线消费端+红绿测试，批 2 后从容做、不抢跑）。

**下一步：** critic 回 → 主模型重裁 D-1/D-4（补记本 DEC）→ planner 修批 2 计划（并入 H1=a 处置卡 + D-6=i Task-04 壳卡 + R1-R10 + D-1/D-4 终版）→ 批 2 执行。

**评议状态：** decision-critic 复审 D-1/D-4 中（在飞）。主模型权限内无未决 HIGH_RISK（H1 规则变更 owner 授权、D-6 需求 owner 确认、EOF 亲持系健壮性增量）。三门维持 owner 待决，未执行任何门控动作。

**[补记 2026-12-07 · critic 复审回 + 主模型重裁 + owner 批 2 裁决]**

**owner 批 2 裁决（AskUserQuestion 回传）：**
- **三门 = 三门全缓**：不执行 push/发版/最终验收放行；S4+接档 commits 仍积存未推。（与上文「维持挂起」一致——owner 确认缓行，未执行任何门控动作。）
- **EOF = 宽标 finishReason**：确认主模型亲持之宽标方案（无 [DONE] → finishReason='eof_truncated' + 管线视该结果不完整、重试/告警不当完整章入库）；落独立 backlog 卡。

**decision-critic 复审回（自动后台任务事件，非 owner 输入；主模型据技术 merit 回应）：**
- **D-1 koffi FFI：选型认可**（四依据核实 + critic 独立仓外实证：加解密往返成功 / 跨进程 service 写→worker 读解密成功 / PowerShell 逃生门同熵双向可解）。但提 **[HIGH_RISK_OBJECTION] 对验收标准**：实证发现往返测试抓不住的坏密文写法——`Buffer.from(koffi.view())`（零拷贝视图）后 `LocalFree` → use-after-free，2000 次中 1776 次字节被改写（仅 4 次解密失败，落盘间歇性坏密文）；正确写法 `Buffer.from(koffi.decode())`。增量：漏 LocalFree 每次泄漏 ~364B（长驻 service 线性增长，2 万次 +7.1MB）；错误码错熵/无熵/截断/翻转/垃圾 blob 全为 13、`koffi.errno()` 恒 0 不可用（须显式 GetLastError）；Win32 BOOL 4 字节而 koffi bool 1 字节（应声明 int）；crypt32.dll 不在 KnownDLLs（按名加载先搜 node 目录，应 System32 绝对路径加固）；CI windows-latest 有真 DPAPI 但 win32 不可用应硬失败非 skip。
- **D-4 alt-1：方向成立但需修改**。H2 触发器封死（代码核到：providers-file.ts:60-68 literal(1)+keyRef:z.string() 过校验、:263-264 presence check、config.ts:250-252 不进迁移瞬间）。但**「销毁根因消除」不准确**——alt-1 只消除 H2 触发器，根因「读不出即视为缺失即迁移覆写」（config.ts:251→providers-file.ts:263-269）原样留在新代码。提 **[HIGH_RISK_OBJECTION]** 要三处必改。另 [MATERIAL_CONFLICT]：计划草稿 :109-114/:227/:322/:350 仍写 schemaVersion 2 / 恒写 v2，与 DEC-01 alt-1 矛盾，派卡前必改。

**主模型重裁（critic 六项，全采纳——实证扎实、技术上成立）：**
1. **D-1 四条验收 + stage 断言 → 采纳**：Task-01 验收加 ①零拷贝视图扰动比对（加密后跑多次加解密扰动内存再比对解密，抓 use-after-free）②出参钉测（koffi.decode 非 view、规约禁用 view）③LocalFree 泄漏压测（≥10⁴ 次 PrivateUsage 入平台期）④原生崩溃面模糊测试（≥10⁵ 随机 blob）⑤stage 产物断言含 @koromix/koffi-win32-x64 的 koffi.node。
2. **D-4-A 只有 ENOENT 才迁移 → 采纳**：文件存在但非法（手改坏/截断/瞬时共享冲突 :104-107）→ 不覆写、改名留证后照常启动。关键性：H1=a 擦 config.json/env key 后，覆写非法 providers.json = 覆写唯一密文且无明文兜底 = 不可逆丢失。worker 经同一函数（main.ts:60），改一处两进程受益。
3. **D-4-B 磁盘原串贯穿读写 → 采纳**：同一明文两次加密产物不同（实测），「重复读写无漂移」自相矛盾；解密失败 profile 内存空串，用户改标签/角色绑定即把磁盘密文写成空串。改：仅用户真换/清 key 时该 profile 磁盘串才变，其余原样；不可解密密文上清除 = 无操作。
4. **D-4-C H1=a 擦除前置条件 → 采纳**：擦除条件须「密文在当前环境已验证可解」非「文件有 dpapi: 前缀」。反例：数据根整目录拷到新机（D-6=i 后更常见）→ 密文不可解但拷来的 config.json 明文 key 仍有效 → 「有前缀就擦」擦掉唯一可用 key。改：读回 providers.json、所有非空 keyRef 带前缀且本进程全部解密成功才擦；任一不满足不擦 + 留痕。次序 = 加密→写后复核→读回确认→再擦。（系 H1 处置卡前置条件提醒，非对 owner H1=a 裁决本身异议。）
5. **「销毁根因消除」→「H2 触发器消除，根因由 D-4-A 另行封堵」→ 采纳**（DEC-2026-1207-01 措辞更正）。
6. **H1=a [DEPENDENCY-IMPACT] 纳入「config.json 只读」复议 → 采纳**（DEC-2026-1207-02 已标；critic 强化：使「旧 config.json 明文源长期保留」前提失效，影响 DEC-2026-1206-01 条件①+回滚清单④安全论证）。

**终版：** D-1 = koffi FFI（选型不变）+ Task-01 验收扩写（四条 + stage 断言）；D-4 = 前缀自描述/不 bump schemaVersion（方向不变）+ A/B/C 三改写入 Task-02 + H1 处置卡。

**计划修订含义（planner 必并入）：** H1=a 处置卡（含 D-4-C 擦除前置）+ D-6=i Task-04 壳卡 + D-1 验收条件 + D-4 A/B/C + R1-R10 + [MATERIAL_CONFLICT] 修正（计划草稿 schemaVersion 2 旧稿）。

**评议状态（更新）：** decision-critic 两项 [HIGH_RISK_OBJECTION]（D-1 验收标准 / D-4 不可逆迁移）均**采纳**；critic 返回系自动后台任务、非 owner 输入，主模型据技术 merit 重裁。主模型权限内无未决 HIGH_RISK。三门 = owner 裁缓，未执行任何门控动作。

## DEC-2026-1207-03 [OWNER] 批 2 B1 待决四项之三裁：严档确认 / 卸载器提示让用户选择 / 擦除扩域；不变量泛化复议仍待 owner（2026-12-07）

**背景：** 批 2 七卡全收口（HEAD=7e6d929，终账 server 1293/web 303，三门全缓）。B2-06 文档（docs/data-migration-and-security.md B1）登记四项 owner 独占待决。owner 2026-12-07 消息逐项裁断①②③；第④项主模型先应询作全量解释（不变量出处/例外成因/扩域后例外已成模式的实义），再以 AskUserQuestion 呈报三选项（泛化迁移型允写/维持只读+例外登记/缓裁至发版后）——**未获答**，维持待决。

**owner 裁决（owner 独占域）：**

1. **裁断点 1 = 确认严档**：DATA_ROOT_REDIRECT 严档 fail-stop（指针存在但解不出有效可达绝对根——含相对路径/垃圾/读不出/目标不可达→拒启，不静默回退默认根）经 owner 确认**维持现状**，不回退「忽略+notes+默认根」；代码不动（main.rs:283-288+单测 :560-577，B2-04=3e23c15）。**失效补记（B1 登记要求，此履行）**：计划 §8 第 3 步（:253）/§13（:494）「相对路径=无效忽略+notes+默认根」旧文案随本确认宣告失效，严档为真值。
2. **HR-1 = 卸载器提示让用户选择**：卸载器在卸载时若检测到指针生效，**写提示让用户显式选择**外部根数据保留还是删除；不盲目跟随用户可编辑的指针文件递归删除（critic HR-1 风险顾虑以「用户显式选择」语义保住）。落地=后续 NSIS 卡（未派）；实施前「卸载不清理外部根、数据留盘」现状行为维持（文档 A2.4 诚实声明不变）。
3. **HR-2 = 擦除扩域**：H1 擦除范围扩至旧 `%APPDATA%` 迁移源——DPAPI 加密+D-4-C 三门验证通过后，旧目录（`%APPDATA%\dev.inkforge.app\`）config.json/inkforge.env 明文 key 字段一并擦除（消残留面）。落地=后续卡（legacy-key-erase.ts 扩域，门/原子写/保未知键/幂等沿 D-4-C 同口径；未派）；实施前擦除范围仍仅当前数据根（文档 A1 诚实声明不变）。

**第 4 项（「config.json 只读」不变量泛化复议）= 仍待 owner：** 规则变更域 owner 独占、任何情形不得代决（含 decision-proxy），主模型不猜答、不代裁。复议背景已全量向 owner 解释：不变量系 DEC-2026-1206-01 附加条件①（:1304）/DEC-2026-1206-02 重申（:1330）；H1=a（DEC-2026-1207-02）开一次性例外；owner 本条第 3 项裁「扩域」后应用将产生**第二个同类写路径**，「一次性例外」事实上已成模式——复议实质=不变量永久地位（维持只读+例外登记 vs 泛化「常态不写、迁移/清理型门槛允写」）。待 owner 下次到场呈报（勿臆断已答）。

**执行含义：** 第 2/3 项各转一枚后续实施卡（卸载器卡/擦除扩域卡），排期在批 2 三门之后（三门全缓维持：不 push/不发版/不验收）。B1 文档标记已同步（A1 擦除范围/A2.4/B1 四处）。

**[补记 2026-12-07 · 第 4 项不变量复议落裁]**

**owner 裁决（规则变更域，消息原文）：** 「『config.json 只读』不变量泛化取消，调整为可变」。

**落裁内容：** 「config.json 只读」不变量（DEC-2026-1206-01 附加条件①/:1304、DEC-2026-1206-02 重申/:1330）**调整为可变**——config.json 为应用可写文件；「泛化复议」程序随本裁决闭合（不再另行复议）。既有擦除路径护栏（D-4-C 三门/原子写/保未知键/幂等/留痕）保留为工程实践而非规则要求；HR-2 擦除扩域（本 DEC 第 3 项，第二个同类写路径）由此规则内化，未来 config.json 写入面不再以该不变量为由逐次呈报。历史条目原文不改写，以本补记为准。

## DEC-2026-1209-01 [OWNER] 往期 run 自动清理 + 整库快照全局帽：范围A全删 / 168h 窗 / 存量仅宽限期 / 快照留最近 10（2026-12-09）

**背景：** owner 2026-12-09 反馈「运行的数据应该只保留本次会话的，往期的做清除」→ AskUserQuestion 逐项确认＝应用自动清往期（长期机制）+ 近期时间段为界 + 磁盘动机。六卡拆分调研（run 数据模型/引用安全/清理先例/查询面/生命周期配置/既往决策）+ decision-critic 独立评议。评议抛 [HIGH_RISK_OBJECTION] H1（无人值守不可逆删除缺安全带，且「唯一代价」漏报——删步表连带丢存活版本质检明细与失败步骤用量史），四子项（a 存量零宽限 / b 残稿无抢救窗口 / c 代价漏报 / d 半删态假漂移）**全采纳**，闭环为合入前强制条件 C1-C5。

**owner 裁决（owner 独占域）：**
1. 处理方式＝**应用自动清往期**（长期机制，非一次性手工）。
2. 范围＝**近期时间段**（非「本次打开 App 至今」）。
3. 删除范围＝**A 全删**：往期 run 头+步+残稿+遥测（prompt_snapshots/attribution_log/reconcile_log·run_tail）全删；decision_log/blind_eval 记录面保留；正文三表（chapter_versions/chapters/chapter_summaries）绝不碰——chapter_versions.run_id 为无 FK 裸列，删 run 零伤正文/当前版本指针。owner 知情代价：旧 run 的报表页/重跑/采纳残稿/质检明细/盲评追溯失效。
4. 保留窗口＝**168 小时（7 天）**；存量＝**仅宽限期**（app_meta 记首次启用、满一个窗口期才首删，无墓碑无删前快照）。
5. 快照全局帽＝**留最近 10 份**整库快照（跨书递归扫、删最旧；现状 889MB/94 份 → ~95MB）。

**C1-C5 安全带（critic H1 全采纳，实现+回归测试钉死）：** C1 cancel 写 ended_at + 谓词 COALESCE(ended_at,created_at) + 终态白名单（活动态 queued/running/paused 永不动，残稿抢救窗不压零）；C2 存量宽限；C3 事务级 fail-closed（任一表缺失整体跳过）+ ≤50/批 + immediate 事务 + 事务内终态复核（漂移整批回滚）；C4 未评分 blind_eval 引用的 run 豁免；C5 回归钉死（活动态零删/正文三表行级不变/存活 run 对账计数相等/基线只增不减）。

**实现：** server 新 runCleanup.ts（prunePastRuns + maybeRunPrune）+ INKFORGE_RUN_RETENTION_HOURS（缺省 168，0=关）+ cancel 路径补 endedAt（routes.ts）+ worker 队列循环懒清钩子（queue.ts，60s 节流+吞错，清理后 VACUUM 真缩库）；backup.ts pruneSnapshotsGlobalCap + maybePruneSnapshots（10min 节流）+ INKFORGE_BACKUP_SNAPSHOT_CAP（缺省 10）+ worker 钩子。web VersionQcPanel 空态文案诚实化（H1-c 收尾：「往期明细可能已随保留期清理」，子串断言零改动）。

**验证：** server 1339 绿（基线 1319→1339，+20 只增不减：runCleanup 8 + config 留存 5 + config 快照帽 4 + backup 全局帽 3）/ typecheck / lint / e2e 双进程起服冒烟全过。

**挂账/开放：** ① deleteBook 未清记录面三表（decision_log/blind_eval/reconcile_log）孤儿口径，宜与本批保留策略对齐（critic 点名非核心项，owner 未裁是否随批做）。② Strata provider 云/本地归属未定（不影响本批）。③ backlog 批 8 commits 仍积存未推，push 时机待 owner 另裁（不与本批混推）。

## DEC-2026-1210-01 [OWNER] 思考模式开关按 profile 三态 + 硬规则措辞强化拦行首编号分节（2026-12-10）

**背景：** owner 2026-12-10 就第七章重跑反馈两项（源会话 sess_1e5e5617）：①Strata 调用是否有思考模式接入？有则应在项目中加「是否启用思考模式」开关。②第七章为何会自己在章内做「一二三」分段？主模型调研收口：thinking 接入存在但仅全局 env 开关（INKFORGE_LLM_THINKING，Card-07 机制），profile 层无字段、UI 无开关，是否思考由端点默认决定（47831 端点 reasoning 模型默认开——owner 观察属实）；「一二三」分段系模型自发行为——蓝图节拍以【节拍 N】逐条列出，模型照结构分节起行首编号（硬规则③字面只禁「标题」拦不住），实测第七章入库版=rewrite r1 无分段，分段版（draft 六节/rewrite r2 十节）仅出现在运行卡中间版。

**owner 裁决（owner 独占域，AskUserQuestion 呈报后拍板）：**
1. ①=**按 profile 三态**：profile 层加 thinking 字段，三态=缺省（跟随端点默认，不注入字段）/ on（强制开启，budget_tokens 4096）/ off（强制关闭）；解析优先级=profile 字段 > 全局 env INKFORGE_LLM_THINKING > 不注入（Card-07 机制保留为兜底）。HTTP 写面 PUT 以 null 显式清除回落「跟随端点默认」（只写语义沿 keyRef 手法）；设置页 profile 编辑器加三态选择器。
2. ②=**硬规则措辞强化**：硬规则③显式点名行首编号分节形态（禁「一、」「二、」「1.」等编号起头分节行），要求整章连续自然段；renderRewrite 输出格式行同族强化（rewrite 轮系编号分节扩写实证重灾区——第七章 r2 扩到十节）。

**实现：** providers-file.ts（LlmProfile.thinking 字段+profileSchema 磁盘态 optional，旧文件零迁移）/ resolve.ts（resolveRole：profile.thinking ?? env 兜底）/ schemas.ts（profilesPostSchema thinking nullable）/ routes.ts（POST 挂载、PUT 三态：缺省不改动/null 清除/on·off 显式）/ anthropic.ts（注释更新，注入逻辑零改动）/ render.ts（硬规则③+renderRewrite 输出行；「直接输出」锚串=OUTPUT_ANCHOR 定位依赖保留）；web client.ts（LlmProfileView/CreateBody 类型）+ ProfilesPanel.tsx（draft 字段+三态选择器落模型名与能力覆盖之间+保存映射 ''→null）。

**验证：** typecheck 三包绿 / lint 零告警 / 定向四文件 119 绿 / 全量 server 1347（基线 1339→1347，+8 只增不减：resolve 三态 4 + providers-file schema 1 + profiles HTTP 三态 1 + contract 措辞 2）/ web 306 / shared 41 / ci-audit PASS 零新增 / GUI 黑盒（隔离四件套 8790 栈+chrome-devtools）五点往返全 PASS：选择器渲染位置与三选项文案、新建 on→API+磁盘 thinking:"on"、编辑回显 value=on、改「跟随端点默认」保存→API+磁盘字段消失、再编辑回显 value=""。**GUI 已验证**。

**挂账/开放：** ① owner 实测点位=47831 端点 thinking 字段注入对输出行为的实际影响（12-02 探针结论在手：off→仅 text 块 / on→thinking+text 块，owner 可实跑复核）。② 全局 env INKFORGE_LLM_THINKING 去留未裁（现状=保留为 profile 缺省时的兜底，零行为变化）。③ 12-09 批 8 commits 积存未推与本批合并处置待 owner 另裁。
