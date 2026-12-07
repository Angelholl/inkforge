# 墨炉数据目录搬迁、换机与安全边界

> 批 2（DEC-2026-1207-01/02）收口文档。A 部=用户操作指引；B 部=归档/演练素材（**本卡不直接写 decision-log，归档动作归主模型**）。
> 真值源=已落地代码行为（B2-01 DPAPI 原语 / B2-04 数据根指针 / B2-05 H1 擦除 / B2-03 keyUnavailable 露出）+ `docs/decision-log.md` DEC 条目 + `docs/plans/2026-12-07-batch2-dpapi-dataroot.md`。
> **版本限定**：本文档描述批 2 新增能力，随下一发版生效；已发布版本（≤v0.2.6）的 key 仍为明文落盘、无指针搬迁。

---

## A 部 · 用户操作指引

### A1. 数据目录与加密概览

墨炉的数据（书、运行状态、模型接入）存放在**独立数据目录**：

- **release 数据根** = `<安装目录>\data\`（统一存放 providers.json / config.json / inkforge.db / inkforge.env / landing-words.txt / backups）。**就地升级/重装（同一安装目录）数据幸存**；要换安装目录须用指针搬迁（A2），否则旧数据目录被搁浅（看似丢失、实际未丢——旧目录内容原样在盘）。
- **dev 两根分裂**（仅开发态）：config.json/providers.json 在 `~/.inkforge\`，而库/词表在 `apps/server/data`（config.ts INKFORGE_DATA_DIR 缺省 `data`）——用户运行 release 不涉及此分裂。
- **API Key 静止加密**：`providers.json` 中的 key 经 Windows DPAPI（CurrentUser + 常量熵）加密落盘，密文以 `dpapi:v1:` 前缀自描述。加密验证通过后，`config.json`/`inkforge.env` 中的明文 key 字段会被擦除（H1=a），消除同目录明文残留。
- **擦除范围（诚实声明）**：擦除**只作用于当前数据根**的 config.json/inkforge.env。**旧 `%APPDATA%` 迁移源不在擦除范围**——迁移只拷不删源，从 `%APPDATA%` 时代升级的安装，旧目录 config.json 可能仍留明文 key（详见 B1·HR-2。**2026-12-07 owner 已裁扩域**，DEC-2026-1207-03，实施待卡——实施前本声明维持现状不变）。**擦除不可逆且应用不自动备份**——`providers.json` 密文即同机同用户恢复源（blob 不绑路径，同机换目录仍可解）。
- **密文不绑路径**：DPAPI blob 绑 user SID + machine + entropy，**不绑目录路径**——同机搬动数据目录密文仍可解（见 A2/A4）。

### A2. 数据目录搬迁与卸载

#### A2.1 搬迁操作步骤

场景：把数据目录搬到另一磁盘/位置（数据/exe 分离部署）。

1. **退出应用**（确认 service 进程已终止）。
2. **移动数据目录到新根**（把旧数据目录整体内容拷/移到目标位置）。
3. **写指针文件**：在 exe 旁 `data\` 下新建名为 `DATA_ROOT_REDIRECT` 的文件（**无扩展名**，见 A2.3 陷阱），内容=目标根**绝对路径**（如 `D:\inkforge-data`）。指针自身不随数据迁走（留在默认根，目标根不回写指针）。
4. **重启应用**。

#### A2.2 fail-stop 行为（严档语义）

指针文件存在、但解不出有效可达的绝对根时，应用**拒绝启动**——不静默回退默认根。触发条件（任一）：

- 指针文件存在但**读取失败**（如非 UTF-8 编码）；
- 指针内容为**空**（trim 后）；
- 指针内容为**相对路径或垃圾**（无法解析为绝对路径）；
- 指针是有效绝对路径，但**目标目录不存在/不可达/不可写**。

fail-stop 时壳不启动 service、以非零码退出；原因留痕于 `exe_dir\data\inkforge-shell.log`（壳无控制台，**此日志为唯一可观测通道**；**无弹窗**）。设计意图=杜绝「用户本意重定向但写错 → 应用静默用默认根 → 数据看似丢失」（R9/R10 不静默换根）。

**两个前置情形**（下列情况不触发指针 fail-stop）：

- **安装目录不可写** → 壳先回退旧 `%APPDATA%` 数据根（指针解析不涉及，解析序在默认根判定后）。
- **端口 8788 已有服务**（如实例未完全退出/孤儿 node.exe）→ 壳跳过 spawn 与指针解析，直接连既有服务（log 留痕「旧服务占用 8788 端口」）。

#### A2.3 操作陷阱与自检

- **无扩展名 / 放错位置**：指针文件名必须**恰好**是 `DATA_ROOT_REDIRECT`（无扩展名）。存成 `DATA_ROOT_REDIRECT.txt`、或把指针放错位置（exe 旁根目录、目标根内）时，壳均判「指针不存在」→ 走默认根（可能是空库）启动——这类「指针不存在」情形都**不触发 fail-stop**（与 A2.2 两个前置情形同），最易致「数据看似丢失」。
- **先写指针、后放数据（或同时）**：指针指向一个可写但空的目录会被采纳；若目标根无 `.inkforge-data-migrated` 互锁标记、而旧 `%APPDATA%` 有互锁标记，会以空根初始化。**迁移只从旧 `%APPDATA%` 搬数据，不会从旧默认根（exe_dir\data）搬**——故正确次序=先把数据移到目标根，再写指针。
- **生效确认**：重启成功后，**目标根** `inkforge-shell.log` 出现「指针采纳」行——以此确认目标根生效；fail-stop 时原因留痕在**默认根** `exe_dir\data\inkforge-shell.log`（采纳行与 fail-stop 行分属两个文件）。

#### A2.4 卸载与重装

- 卸载器（NSIS）**勾选「删除应用数据」且非升级时**才删除 `%APPDATA%`、`%LOCALAPPDATA%`、`$INSTDIR\data`（默认数据根；不勾选则全部保留，DEC:569「勾=全删不勾=全留」）——但清理清单**不含指针指向的外部根**（全文零引用 `DATA_ROOT_REDIRECT`）。
- 因此：指针生效后勾选卸载「删除应用数据」，**外部根下的书稿、库、备份、providers.json 密文都留在盘上**（密文对同机同用户仍可解）。如需清理，**须手动删除目标根目录**。
- 重装：安装目录不变**且卸载时未勾选「删除应用数据」**则 `data\` 幸存；装到不同目录会搁浅旧数据（指针也在旧安装目录内，随旧目录走）。勾选卸载删除会连同指针一起删——重装后要继续用外部根需重写指针。
- 卸载器与外部根：**2026-12-07 owner 已裁**（DEC-2026-1207-03）=卸载时若指针生效，**写提示让用户显式选择**外部根数据保留还是删除（不盲目跟随指针递归删）；实施待卡（NSIS 侧），实施前上述「外部根不随卸载清理」现状维持。

### A3. 换机指引（搬到新电脑）

**操作**：拷数据目录到新机 + 逐 profile 重输 key。

- `providers.json` 的 baseUrl / model / label / roles **全存活**（不绑机器）；**仅 key 需重输**——DPAPI 密文绑 user SID + machine，新机上解不开（定义性质，非缺陷）。
- **重输路径=profile 编辑（界面语义）**：key 字段**留空=不修改，输入新值=替换**。（API 层另有 `''`=清除语义，但界面表单仅在非空时提交 keyRef，清除不经表单暴露。）
- 密钥不可解的 profile 在列表显示黄色「**key 需重输**」徽标（悬停看原因）。注意：编辑表单的 key 字段占位仍是「已保存（留空=不修改）」（已存 key 零回显所致），与徽标状态不符——**以徽标为准**（此不一致已登记 backlog，见 B2 注）。
- **新机不会误擦 config.json key**：擦除前置门（D-4-C）要求「本进程能解密 providers.json 全部带前缀 keyRef」——换机拷贝场景密文不可解 → 门必不满足 → **不擦除**。拷来的 `config.json` 明文 key 得以保留（直到在新机重输 key、加密验证通过、且下次启动后才擦）。

### A4. DPAPI 安全边界（诚实声明）

- **加密强度**：Windows DPAPI，CurrentUser scope + 常量熵；`CRYPTPROTECT_UI_FORBIDDEN`（禁 UI 弹窗）。
- **绑定**：blob 绑 user SID + machine + entropy，**不绑路径**（同机换目录密文仍可解，见 A2；换机/换用户不可解=定义性质）。
- **「常量熵非秘密」（D-3 诚实声明）**：熵是模块内硬编码字节串常量（绑 `dpapi:v1:` 前缀版本），**是公开常量、不增加保密性**，仅使不带该常量的通用工具无法直接解密。DPAPI 本身已绑 user SID + machine，**不构成强密钥管理**。
- **同用户边界**：同机同用户下**任意进程**均可调 DPAPI 解密（常量熵已随安装包公开）。DPAPI 威胁模型=防同机**其他用户/其他机器**，不防已取得该用户权限的任意代码。
- **非 Windows 边界**：非 win32 平台 encryptKey 返回原样明文 + console.warn（平台门，dpapi.ts:195-198）——本项目运行于 Windows，此边界仅跨平台完备性声明。
- **加密失败硬失败（Windows）**：encryptKey 失败=抛错硬失败、不静默落明文，写路径拒绝（dpapi.ts:199-203）；读路径失败=降级空 key + keyErrors（A3）。
- **换机不可解的降级行为**：密文解不开 = 内存空 key + 「key 需重输」徽标（B2-03），**不阻断启动**；其余 profile 隔离不受影响。
- **擦除不可逆**：H1=a 擦除不可逆、无自动备份；`providers.json` 密文即同机同用户恢复源。回滚见 B1·回滚清单④；换机见 A3。
- **H2 语义（定案措辞）**：旧版（无加密支持）读 v2 文件会把密文当 key → 请求 401，但**配置存活可编辑**（触发器消除）；「读不出即缺失即迁移覆写」的销毁根因由 D-4-A（ENOENT-only 迁移：只有文件缺失才迁移，存在但非法→改名留证不覆写）另行封堵。

---

## B 部 · 归档与演练素材（本卡不直接写 decision-log，归档动作归主模型）

### B1. 归档素材段（H1=a 执行结果 → 主模型 decision-log 归档用）

- **H1=a 执行结果**：B2-05 已落地（`apps/server/src/llm/legacy-key-erase.ts`，提交 42cd318）。providers.json 经 DPAPI 加密 + D-4-C 三门验证通过后，擦除 `config.json`/`inkforge.env` 的 `STRATA_API_KEY`/`INKFORGE_CLOUD_API_KEY`。
  - **擦除前置门（D-4-C，磁盘真值现读）**：① `readProvidersFileDetailed` kind=ok ② 所有非空 keyRef 带 `dpapi:v1:` 前缀 ③ 本进程对全部带前缀 keyRef 解密成功。任一不满足 → 不擦 + `console.warn` 留痕。
  - **防反例**：数据根整目录拷到新机 → 密文不可解但拷来的 config.json 明文 key 仍有效 → 「有前缀就擦」会毁唯一可用 key——门③必需。
  - **擦除实现**：config.json raw JSON.parse 保未知键（不经 readSettingsFile 的 zod strip）→ delete 两 key 字段 → 原子写（**按标准 2 空格格式重写，键值保留而非字节保留**）；inkforge.env 逐行删 key 行、注释/空行/其余键（含 `INKFORGE_MOCK=1`）**逐字节**保留 → tmp+rename；两文件缺失各自跳过、parse 失败留痕跳过；幂等（字段已不存在 → no-op 不重写）。
  - **挂载**：`index.ts`（service only，`rewriteProvidersEncryptionAtStartup` 之后）；worker 不擦（R4 同款纪律）。失败不阻断启动（warn）。
- **副作用登记**：H1=a 后编辑既有 profile 时点「测试连接」而未重填 key，会以空 key 发请求（ProfilesPanel.tsx:289-293 → routes.ts:2209-2212 的 stored/env 兜底已恒空）；`GET /api/settings` hasApiKey/hasCloudApiKey 恒 false。web 零消费者（计划 §1.1 核值 19），settings.test.ts:71-78 仅钉无文件例无冲突（全量绿实证）。提交 42cd318 正文已登记。
- **[DEPENDENCY-IMPACT]「config.json 只读」不变量泛化复议提请**：H1=a 擦除使「config.json 只读」不变量（DEC-2026-1206-01 附加条件①）开例外（owner 授权规则变更）。此例外系**批 2 迁移一次性裁决**；**不变量是否泛化（config.json 是否永久开放给应用写）= 复议归 owner**。本卡只出素材不改日志，提请主模型归档时并列登记复议项。**[2026-12-07 更新]** owner 已应询获全量解释（含 HR-2 裁扩域后「一次性例外」已成第二个同类写路径的实义），AskUserQuestion 三选项呈报未获答——**复议仍待 owner 决**（规则变更域不代决），见 DEC-2026-1207-03。
- **裁断点 1 严档待 owner 确认**：B2-04 卡:9 明写「owner 认可审毕但未单独确认此点，裁断域归 owner」；截至本卡收口，decision-log 全文无「严档/裁断点」记载。严档（指针解不出有效可达绝对根→拒启，含相对路径/垃圾）系主模型派发裁断（2026-12-07），**且已落代码**（main.rs:283-288 相对路径/垃圾→Err fail-stop + 单测 :560-577）——owner 若要改回「忽略+notes+默认根」需改代码与单测（非仅卡面一行）。**此待确认项在此登记，勿于收口丢失。[2026-12-07 已裁]** owner 确认严档（DEC-2026-1207-03）——fail-stop 维持、不回退；计划 §8 第 3 步/§13 旧文案随之宣告失效（失效补记已入 DEC）。
- **计划 §8 第 3 步失效补记**：计划 §8 第 3 步与 §13（计划:253、:494）仍写「相对路径=无效忽略+notes+默认根」，已被 B2-04 卡严档与代码覆写（main.rs 相对路径/垃圾→Err fail-stop）。归档时补记该步失效。
- **回滚清单④影响说明（三处修正）**：
  - ④属 DEC-2026-1206-01，经 DEC-2026-1206-02 整体覆盖后仍是唯一在案回滚清单；「config.json 只读」不变量同时由 DEC:1330 重申。
  - ④本身含「删除 providers.json」一步（DEC:1314）——按 ④ 执行后 key 在盘上两处皆无（config.json 已擦 + providers.json 删除），**必须手动重输**。
  - 「恢复擦除前备份」**不成立为通用回滚路径**：应用在擦除前不自动备份（erase.ts 无备份逻辑），只有用户事先手动备份过数据目录才可用。
- **HR-1 卸载器影响登记（→ owner 复议）**：卸载器（NSIS）勾选「删除应用数据」且非升级时只删 `%APPDATA%`/`%LOCALAPPDATA%`/`$INSTDIR\data`（nsi:9733-9734 实证），全文零引用 `DATA_ROOT_REDIRECT`——指针生效后的外部根不随卸载清理（A2.4）。owner 拍板项 DEC:569「勾=全删」的前提被 B2-04 改变。**卸载器是否跟随指针=owner 独占**（本卡不代裁；critic 不建议卸载器跟随用户可编辑指针文件做递归删除，风险大于收益）。**[2026-12-07 已裁]** owner 裁=卸载时写提示让用户显式选择外部根数据保留/删除（DEC-2026-1207-03）——用户显式选择语义，非盲目跟随指针；实施待卡。
- **HR-2 擦除范围残留面登记（→ owner 决策）**：擦除只作用当前数据根；旧 `%APPDATA%` 迁移源（main.rs copy_contents 只拷不删源）不在擦除范围——从 `%APPDATA%` 时代升级、旧设置页存过真实 key 的安装，明文 key 仍留 `%APPDATA%\dev.inkforge.app\config.json`（代码推导，未实机核）。DEC:1390 把 H1 记为「发版前须处置完成」的安全缺口，故如实登记此残留面。**是否扩擦除范围到旧目录=owner 独占**（本卡不代裁）。**[2026-12-07 已裁]** owner 裁=扩域（DEC-2026-1207-03）——旧 `%APPDATA%` 源 config.json/inkforge.env 明文 key 一并擦除，门沿 D-4-C 同口径；实施待卡，实施前上述残留面维持现状。

### B2. 装机端到端演练清单（owner 真实测试域）

**隔离纪律与前置条件（L-20261206-02）**：

- **sidecar 直起（非壳层）**：env 先于启动 + 启动前断言 dataDir/端口非默认 + 启动-查杀-清理同脚本；不指主库 `apps/server/data`**及生产装机数据根**；不用默认端口 8787/8788；mock 仅认 env（`INKFORGE_MOCK` 不写任何文件通道）。
- **壳层演练（必用 8788）**：release 壳与 web 生产侧均写死 8788（main.rs:14、client.ts:167-168），点位 3、10 必经壳、必然用 8788——与 sidecar「不用 8788」不冲突，分属两条通道。壳层演练**前置条件**：①生产实例与孤儿 node.exe 完全退出（否则壳探活命中 8788 会直连生产服务、跳过 spawn 与迁移，main.rs:44-57）②演练安装目录 ≠ 生产安装目录 ③指针目标用临时根、且首启前写好 ④**演练前对生产数据根整目录备份**（擦除无自动备份）。

**演练点位**：

1. **迁移加密 + 擦除**：旧 config.json（含明文 key）+ providers.json 缺失 → 启动 → providers.json 生成全 `dpapi:v1:` 前缀；config.json 两 key 字段擦除、**其余键值保留（按标准 2 空格格式重写，勿以字节 diff 断言）**；inkforge.env key 行删除、**注释/空行/其余键逐字节保留**（逐行处理）。注：config.json 若含 `INKFORGE_MOCK` 等旧残留键，擦除会保留它们（raw parse 不 strip 未知键）——这些是**旧版残留未知键、应用不读取**（mock 仅认 env）。
2. **启动重写幂等**：v1 明文 providers.json → 启动 → 全前缀；重跑 → 文件字节零变化。
3. **数据根指针（严档 fail-stop）**：`DATA_ROOT_REDIRECT` 写有效绝对路径 + 目标可写 → 重启 → 数据根采纳目标（三 env 同根）+ 目标根 `inkforge-shell.log` 现「指针采纳」行；指针空 / 相对路径 / 垃圾 / 非 UTF-8 读不出 / 目标不存在或不可达 → fail-stop 拒启 + `inkforge-shell.log` 留痕（无弹窗、非零退出）。
4. **换机降级（D-4-C 门保护）**：拷数据目录（密文）到新机 / **模拟解密失败（手法：篡改 providers.json 某 keyRef 密文字节，或以不同 Windows 用户运行）** → 启动 → profile 显「key 需重输」黄徽标（悬停 reason）、baseUrl/model/roles 存活、**config.json 明文 key 未被擦**。
5. **擦除幂等**：重复启动 → no-op，config.json/inkforge.env 字节 + mtime 不变。
6. **跨机重输闭环**（承接点位 4 的数据根）：「key 需重输」profile → 编辑重输 key → 保存 → 徽标转「key 已保存」、providers.json 新密文；**重启 → 门③满足（全前缀且可解），config.json/inkforge.env 的 key 字段此时被擦；再重启 → no-op**（门③满足=擦除条件成立，擦除只在 service 启动时执行）。
7. **搬迁后 key 仍可解**（DEC-2026-1206-03 核心验收）：指针搬迁（同机）后启动 → key 仍可解、徽标保持「key 已保存」（blob 不绑路径）。
8. **D-4-A 手改坏**：手改坏 providers.json → 启动 → 改名 `providers.json.corrupted-<epochMs>` 留证、不覆写、可启动（空配置内存态）。**预期行为（非覆写）**：同一次启动里 worker 会以「文件缺失」态重建一份 providers.json（worker loadConfig→config 缺失即 migrateLegacyToProviders，config.ts:250-251）；H1=a 之后通常是空配置——看到新文件勿误判失败，原配置需人工从 `.corrupted` 文件修复。（此条由代码路径推出，未实跑）
9. **D-4-B 分支②**：对「key 需重输」的 profile 只改 label（不动 key）→ 保存 → 磁盘密文原串逐字节保留（不可解密密文上清除=无操作）。
10. **升级幸存**：覆盖安装（同安装目录）后 `data\` 与 `DATA_ROOT_REDIRECT` 指针都在。

**backlog 注（owner 目验留意，越 B2-06 文档卡范围不修）**：

- 「key 需重输」profile 的编辑框占位仍是「已保存（留空=不修改）」（ProfilesPanel.tsx:486 占位 JSX；:80、:106 为注释行），与徽标状态不符——B2-03 徽标已落地、表单占位未随 keyUnavailable 态调整，建议后续卡按 keyUnavailable 态调占位文案。
- UTF-8 BOM 的指针文件推断同样落 fail-stop（`trim` 不去 U+FEFF），建议补一枚单测（B2-04 卡域，未实跑 [UNVERIFIABLE]）。