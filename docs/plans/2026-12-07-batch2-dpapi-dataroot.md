# 批 2：DPAPI key 加密 + 数据根可搬迁 —— 实现计划（修订 v2）

> **草拟态（保留标注）——定案裁决已全部并入，待主模型审计划后拆卡派发。**
> 本文件为施工任务票，未开工、未动任何代码、未 commit、未派卡。v1 草稿的 [MATERIAL_CONFLICT]（schemaVersion 2 旧稿四处）已按 DEC-2026-1207-02 补记修正（§2 对照表）。

- 日期：2026-12-07（v2 修订同日）
- 拟定：code-planner（技术方案拆解员）
- 修订依据：`docs/decision-log.md` **DEC-2026-1207-02 及其 [补记 2026-12-07]**（主依据）+ DEC-2026-1207-01（koffi 勘误 / D-1 D-4 初裁 / H1 H2 采纳 / R1-R10）
- 真值源（全部实读核证，见 §1 核值表）：DEC-2026-1206-03（:1338）、DEC-2026-1206-04（:1351）、`apps/server/src/power.ts`、`apps/server/src/llm/providers-file.ts`、`apps/server/src/config.ts:246-252`、`apps/server/src/worker/main.ts:60`、`apps/server/src/index.ts:18`、`apps/server/scripts/build-dist.mjs`、`apps/desktop/src-tauri/tauri.conf.json`、`apps/desktop/src-tauri/src/main.rs`、`apps/server/src/settings.ts`、`apps/server/src/http/routes.ts`
- 前序基线：S4（OpenAI 协议）+ 接档（run.notice）已收口；keyRef 直读纪律 5 点钉死（DEC-2026-1206-04 裁决 2）；回归基线=开工日 HEAD 实测，验收=测试数只增不减

---

## 0. 裁决定案总表（本计划的边界真值——全部已定案，本计划不再设待决策点）

### 0.1 owner 已裁需求（沿 v1，继续有效）

| 需求项 | 裁决 | 出处 |
|---|---|---|
| DPAPI 加密 key 落盘 | 做，安全优先 | DEC-2026-1206-04 owner 补记 |
| 换机后 key 仍有效 | 放宽——换机须重输 key/重迁移，不为跨机削弱落盘加密 | 同上 |
| 数据根换目录可搬迁（同机同用户） | 要求，配置与 key 仍须有效；数据/exe 分离=真实部署场景 | DEC-2026-1206-03 + DEC-2026-1207-02 §2 |
| S1 key 安全前置 | 读取面不回明文/只写、权限不低于 config.json、备份导出不新增明文暴露——仍有效 | DEC-2026-1206-03 影响 3 |

### 0.2 本批定案（DEC-2026-1207-01 + DEC-2026-1207-02 补记，六项重裁全采纳）

| 定案 | 内容 | 出处 |
|---|---|---|
| **H1 = a** | providers.json 经 DPAPI 加密迁移后，擦除 config.json/inkforge.env 的 key 字段（STRATA_API_KEY/INKFORGE_CLOUD_API_KEY 等）。「config.json 只读」不变量（DEC-2026-1206-01 附加条件①）开例外=**owner 授权规则变更**。[DEPENDENCY-IMPACT]：处置后另启「config.json 只读」不变量泛化复议 | DEC-2026-1207-02 §1 + 补记重裁 6 |
| **D-6 = i** | 壳侧 DATA_ROOT_REDIRECT 指针（数据/exe 分离；案 ii 整体搬家驳回）；指针 fail-stop（R9/R10） | DEC-2026-1207-02 §2 |
| **D-1 终版** | koffi FFI 直调 crypt32.dll CryptProtectData/CryptUnprotectData（CurrentUser + 常量熵，`dpapi:v1:<b64>` 自描述）；spike 15 分钟实证 + PowerShell 兜底逃生门（critic 仓外实证：往返成功/跨进程可解/同熵 PowerShell 互通）；Task-01 验收扩写九条（§3） | DEC-2026-1207-01 §2 + 补记 critic 复审 + 重裁 1 |
| **D-4 终版** | **不 bump schemaVersion（保持 1）**，`dpapi:v1:` 前缀自描述；三改 A/B/C（§4.3/4.4/§6） | DEC-2026-1207-01 §3 + 补记重裁 2/3/4 |
| **H2 措辞更正** | 「销毁根因消除」→「**H2 触发器消除**（旧版读 v2=密文当 key→401，但配置存活可编辑），**根因由 D-4-A 另行封堵**」 | 补记重裁 5 |
| **R1-R10** | 已见明细并入：R3 迁移钩子 / R4 仅 service 重写 / R5 写后复核 / R8 解密失败分类 / R9-R10 指针 fail-stop / Task-02 拆分评估（→02a/02b）/ Task-05 文件集排除 decision-log / 新增 H1 处置卡。R1/R2/R6/R7 未在 DEC 登记文展开（DEC 仅列「关键项」），不臆造；若 critic 原单另有明细由主模型审计划时补并入 | DEC-2026-1207-01 §6 |
| **批 2 三门** | push/发版/最终验收放行=owner 裁缓，本计划不涉任何门控动作 | 补记 owner 批 2 |

---

## 1. 现状核值表（code-planner 实读核证，2026-12-07；[INFO_GAP]=无）

> 「✓」=本日实读；「沿草稿」=v1 草稿 1.x 节 planner 核值、本轮未重读且无矛盾。

### 1.1 key 存储与消费面

| # | 锚点 | 核值 | 核证 |
|---|---|---|---|
| 1 | `apps/server/src/llm/providers-file.ts:10,:17,:55` | keyRef=明文密钥值落盘（注释「字段名预留加密引用槽」/ `LlmProfile.keyRef: string` / zod `keyRef: z.string()`） | ✓ |
| 2 | `providers-file.ts:60-68` | `providersFileSchema`；`:61` `schemaVersion: z.literal(1)` | ✓ |
| 3 | `providers-file.ts:101-119` | `readProvidersFile` 三路→null：readFileSync 失败 `:104-107`（吞瞬时共享冲突）/JSON 败 `:108-113`/校验败 `:114-118` | ✓ |
| 4 | `providers-file.ts:132-139` | `loadHotReload` 热载（read null→invalid 保留旧份；configVersion 同→不变） | ✓ |
| 5 | `providers-file.ts:142-147` | `writeProvidersFileAtomic`：`<p>.tmp` + rename 原子写 | ✓ |
| 6 | `providers-file.ts:190-205` | `mutateProvidersFile`：同步读改写 + bump configVersion；string 返回=端点 400 语义 | ✓ |
| 7 | `providers-file.ts:262-275` | `migrateLegacyToProviders`：`:263-264` presence check 幂等；`:268-273` 写失败 writeError+内存态不阻断启动 | ✓ |
| 8 | `providers-file.ts:284` | `projectProvider` keyRef→apiKey（deriveLegacyProviders 兼容桥） | ✓ |
| 9 | `apps/server/src/config.ts:246-252` | `loadConfig`：`:250` existingPf=readProvidersFile / `:251` null→migrateLegacyToProviders 兜底 / `:252` migrationMoment 判定——「读不出即视为缺失即迁移覆写」根因链=config.ts:251→providers-file.ts:263-269 | ✓ |
| 10 | `apps/server/src/worker/main.ts:60` | worker 走同一 `loadConfig(process.env)`——双进程同读函数，改一处两进程受益 | ✓ |
| 11 | `apps/server/src/index.ts:18` | service 启动 `loadConfig`（R4「仅 service 启动路径」挂点） | ✓ |
| 12 | `apps/server/src/settings.ts:9,:12,:18-20,:45-50` | config.json key 字段 STRATA_API_KEY/INKFORGE_CLOUD_API_KEY；`configFilePath()` 默认 `~/.inkforge/config.json`；原子写手法 | ✓ |
| 13 | `apps/server/src/http/routes.ts:2288-2290` | `profileView` 剥 keyRef→`hasKey` 布尔 | ✓ |
| 14 | `routes.ts:2186-2197` | GET /api/settings：`hasApiKey` :2191 / `hasCloudApiKey` :2194 | ✓ |
| 15 | `routes.ts:2199-2202` | PUT /api/settings 409（「旧 config.json 全生命周期只读」不变量） | ✓ |
| 16 | `routes.ts:2206-2244` | POST /api/settings/test：`:2212` key 兜底序=表单值→stored.STRATA_API_KEY→env | ✓ |
| 17 | `routes.ts:2328,:2353,:2386` | 写点 POST create（`keyRef: body.keyRef ?? ''`）/ PUT 三态（undefined=不改/值=替换/''=清除）/ listModels 直读 | ✓ |
| 18 | `apps/web/src/api/client.ts:83-107` | `LlmProfileView.hasKey` :91；写 DTO keyRef 三态 :101/:106-107；DTO 全在 web（shared 零 keyRef，沿草稿 grep） | ✓ |
| 19 | web hasApiKey 消费面 | grep `hasApiKey|hasCloudApiKey|keyUnavailable` apps/web/src=**零命中**——GET /api/settings 两布尔无 web 消费者（H1 擦除无 UI 副作用） | ✓ |
| 20 | `apps/server/test/http/settings.test.ts:71-78,:133+` | 仅钉「无文件 GET hasApiKey=false」；settings/test 例均表单传 key——与 H1 擦除无冲突 | ✓ |

### 1.2 进程链与解密可达性

- release：Tauri 壳 spawn node.exe sidecar service（`main.rs:89-104`，env 注入 :92-102）→ service spawn worker（`index.ts:29-33` → supervisor，`env: process.env` 全量继承，沿草稿核值）→ worker 自行 `loadConfig`（`worker/main.ts:60`）。
- **加解密必须在 service 与 worker 双进程可达**：两进程都 readProvidersFile→resolveRole。DPAPI CurrentUser scope=同 Windows 用户任意进程可解，天然覆盖。
- dev：壳走 pnpm 直起 service（`main.rs:61-70`），service 可脱离壳独立运行——「DPAPI 只在壳侧可达」方案会切断 dev/无壳部署（D-1 案 c 驳回依据）。

### 1.3 koffi 前提（DEC-2026-1206-04 勘误已归档 DEC-2026-1207-01 §1）

| # | 锚点 | 核值 | 核证 |
|---|---|---|---|
| 21 | `apps/server/package.json:19` | `koffi ^3.3.7` 运行时依赖（非新增） | ✓ |
| 22 | `apps/server/src/power.ts:14-16,:20,:24,:30-32` | koffi FFI 调 kernel32 完整先例：`injectKoffiForTest` 注入门（require 绕 ESM mock，不能 vi.mock）/ win32 门 / `koffi.load('kernel32.dll')` / try-catch 降级 | ✓ |
| 23 | `apps/server/scripts/build-dist.mjs:30` | EXTERNALS 含 `koffi`；`:132-161` optionalDependencies BFS staging（平台原生件随闭包 dereference 落盘） | ✓ |
| 24 | node_modules 实测 | 原生件实际落点=`node_modules/.pnpm/@koromix+koffi-win32-x64@3.3.7/.../@koromix/koffi-win32-x64/win32_x64/koffi.node` → stage 后应为 `resources/server/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node` | ✓ |
| 25 | `apps/desktop/src-tauri/tauri.conf.json:34-42` | resources **整目录**打包（`resources/server/node_modules` 目录级映射）——stage 内原生件自动随包 | ✓ |

### 1.4 数据根现状（release 壳定根=全链定根）

| # | 锚点 | 核值 | 核证 |
|---|---|---|---|
| 26 | `main.rs:20-30,:83-86` | `DEFAULT_ENV_TEMPLATE` 首启写 inkforge.env（含 `STRATA_API_KEY=placeholder` 等行；仅 release） | ✓ |
| 27 | `main.rs:98-100` | 壳以所选根注入三 env（LANDING_WORDS_USER_PATH/DATA_DIR/CONFIG_FILE 同根）——壳定根=全链定根，Node 零改动即随迁 | ✓ |
| 28 | `main.rs:116` | dataroot 模块 cfg 门 `#[cfg(any(not(debug_assertions), test))]` | ✓ |
| 29 | `main.rs:123-138` | `skip_name` 清单（pid/lock/标记/shell.log/.write-test/*.stale 不迁移） | ✓ |
| 30 | `main.rs:141-150` | `log_line`（无控制台壳唯一可观测通道） | ✓ |
| 31 | `main.rs:210-256` | `choose_data_root`：试写校验 `:213-216` / MARKER_NEW 短路 `:224-227` / MARKER_LEGACY 互锁 `:228-238` / 迁移+回退 `:239-251` | ✓ |
| 32 | `main.rs:160-189` | `copy_contents` 永不删源（续跑跳过已拷 `:180-183`） | ✓ |
| 33 | `main.rs:258-344+` | dataroot Sandbox 单测基建（fresh/migration/half-copy 等；v1 称 6 例，本轮实读 3 例，余沿草稿） | ✓/沿草稿 |
| 34 | dev 态 | `INKFORGE_DATA_DIR` 默认 `'data'`；providers.json 默认落 `dirname(configFilePath())`——dev 态两根分裂（~/.inkforge vs apps/server/data）=DEC-2026-1123-01 backlog，本批不动（§12） | 沿草稿 |

### 1.5 备份/导出面

- 书库备份=`apps/server/src/db/backup.ts:40` VACUUM INTO（不含 providers.json）；providers.json 无任何备份/导出通道 → 加密后搬迁拷贝=密文拷贝；批 2 禁新增导出通道（沿草稿核值）。

### 1.6 测试与 CI 基建

- CI=`.github/workflows/release.yml`（windows-latest + `pnpm -r run test`，沿草稿核值）→ 真 DPAPI 集成测试可在 CI 运行。
- src-tauri dataroot 单测先例 main.rs:258+；server 测试文件 `apps/server/test/llm/providers-file.test.ts`、`test/http/profiles.test.ts` 等在库（glob 实证）。
- **keyRef 直读纪律基线集合（grep `\.keyRef` apps/server/src，本日钉死=8 命中）**：
  - 5 直读点：`resolve.ts:60`、`providers-file.ts:284`、`probe.ts:49`、`discover.ts:24-25`、`routes.ts:2386`
  - 2 写点：`routes.ts:2328`、`routes.ts:2353`
  - 验收命令（每张 server 卡收口必跑）：`grep -n "\.keyRef" apps/server/src` → 命中集合不得超出上述 8 处。

---

## 2. [MATERIAL_CONFLICT] 修正对照表（v1 草稿四处，已全部按 D-4 终版重写）

| v1 草稿位置 | 旧稿（错误：schemaVersion 2 / 恒写 v2） | v2 修订（定案：不 bump / 前缀自描述） |
|---|---|---|
| :109-114（§D-4 落盘格式与版本） | `schemaVersion: 1→2`、schema 放宽 union、恒写 v2、「v2 对旧版不可读单向门」 | §4.1：schemaVersion **保持 literal(1) 不动**；版本语义由 `dpapi:v1:` 前缀承载；旧版读 v2=密文当 key→401 但配置存活可编辑（H2 触发器消除） |
| :227（Task-02 标题） | 「providers-file 加解密接入 + schemaVersion 2 + 迁移降级」 | Task-02a/02b 标题与根因改用「前缀自描述（不 bump schemaVersion）」（§10） |
| :322（§7.7 提交序） | 「+schemaVersion 2+迁移降级」 | §10.8 提交序重写，零 schemaVersion 字样 |
| :350（§9 回退段） | 「批 2=新增能力+单向格式门；已落 v2 需重输 key」 | §13 回退段重写：格式门=前缀判定，无 schema 单向门；v2 卡内 revert 后旧代码读密文得 401（配置存活），重输 key 即恢复 |

---

## 3. D-1 终版：koffi FFI 直调 crypt32.dll（选型定案 + Task-01 验收九条）

**选型**：koffi FFI 进程内直调（零新依赖、零打包改动、双进程同可用、dev 无壳部署不受影响）。驳回项沿 v1 §2 对比表：PowerShell（明文过管道+spawn 慢）/ napi-rs（新原生构建链）/ Tauri Rust 侧（切断 dev 独立运行）。critic 仓外实证四依据：加解密往返成功、跨进程 service 写→worker 读解密成功、PowerShell 逃生门同熵双向可解、打包闭包已含原生件（§1.3 核值 23-25）。

**FFI 实现规约（Task-01 卡面硬约束，逐条有验收）**：

1. **加载**：crypt32 按 **System32 绝对路径** `koffi.load('C:\\Windows\\System32\\crypt32.dll')`——crypt32 不在 KnownDLLs，按名加载会先搜应用目录/PATH（DLL 劫持面）。kernel32 沿 power.ts 按名（KnownDLLs 成员）。
2. **BOOL 声明 int**：Win32 BOOL 4 字节而 koffi `bool` 仅 1 字节——CryptProtectData/CryptUnprotectData 返回类型声明 `'int'`，`!== 0` 判成功。
3. **DATA_BLOB struct**：`{ cbData: uint32(4 字节), pbData: pointer }`；entropy 传常量 DATA_BLOB；`CRYPTPROTECT_UI_FORBIDDEN(0x1)` flag；pvReserved/pPromptStruct 传 NULL。
4. **ppszDataDescr 传 NULL**（CryptUnprotectData 出参描述串不取——DEC-2026-1207-01 §2 裁定，免 out 指针管理）；若 spike 证伪 NULL 可用，回退=out 指针+LocalFree（spike 决定，卡内记录）。
5. **出参拷贝用 `koffi.decode()`，规约禁用 `koffi.view()`**：`pDataOut.pbData` 必须 decode 成 Buffer 拷贝后再 `LocalFree`（kernel32）。critic 实证：`Buffer.from(koffi.view())`+LocalFree=use-after-free，2000 次中 1776 次字节被改写（间歇性坏密文的根源）。
6. **错误码显式 GetLastError**：`koffi.errno()` 恒 0 不可用——BOOL 失败后同线程紧接 kernel32 `GetLastError()` 取码；reason 走人话映射（如 13/ERROR_INVALID_DATA→「密文无效或熵不匹配」），零 key 子串。
7. **常量熵钉死不可变**：模块内硬编码字节串常量（非秘密，D-3 诚实声明），绑 `dpapi:v1:` 前缀版本——改熵=升前缀版本另批另议。
8. **R8 解密失败分类（进程内自检）**：首次解密失败现做一次「加密→解密已知哨兵串」往返自检；自检失败=「DPAPI 不可达」，成功=「密文与当前环境不匹配（换机或换用户）」；分类结果进程内缓存。
9. **win32 DPAPI 不可用=硬失败非 skip**：非 win32 平台允许 skipIf；win32 上 crypt32 加载失败或真 DPAPI 往返失败=测试 FAIL（本条取代 DEC-2026-1207-01 §2「DPAPI 不可用则 skip+mark」旧表述——补记重裁在后）。

**spike（Task-01 第一步，≤15 分钟）**：上述规约最小往返；通过标准=真 DPAPI 往返相等 + spawn 子 node 进程解密成功（跨进程 CurrentUser 语义）；失败=停卡上报，走 PowerShell 回退重评（D-1 逃生门），本卡作废不合并。

---

## 4. D-4 终版：前缀自描述（不 bump schemaVersion）+ A/B/C 三改

### 4.1 落盘格式

- `schemaVersion` **保持 1 不动**（`providers-file.ts:61` zod literal(1) 零改动；`ProvidersFile` 接口 :33 零改动）。DEC-2026-1206-04「版本升级留批 2」是预留语非强制（DEC-2026-1207-01 §3）。
- keyRef 值格式自描述：`dpapi:v1:<base64(blob)>`。格式校验在 I/O 层前缀判定，不上 schema（schema 只管结构）。
- **旧版共存语义（H2 触发器消除）**：旧 v1 代码读含密文 keyRef 的文件——schema 过（仍是 1+字符串）、密文当 key 用→远端 401，但 **profiles/overrides/role 绑定全部存活可编辑**，重输 key 即恢复。措辞按定案：「H2 触发器消除；『读不出即视为缺失即迁移覆写』的根因由 D-4-A 另行封堵」。

### 4.2 加解密收敛层（keyRef 纪律的批 2 形态——单点收敛在 providers-file.ts I/O 边界）

5 直读点+2 写点**代码零改动**（内存态 keyRef 恒=明文）。读侧：

- 新增导出 `readProvidersFileWithKeyState(p?): { file: ProvidersFile; keyErrors: Record<profileId, reason>; diskKeyRefs: Record<profileId, { disk: string; plain: string; ok: boolean }> }`：
  - parse 后逐 profile：`isEncryptedKeyRef(keyRef)` 前缀命中→`decryptKey`；ok→内存 keyRef=明文、diskKeyRefs 记 `{disk: 原串, plain, ok: true}`；!ok→内存 keyRef=`''`、diskKeyRefs 记 `{disk: 原串, plain: '', ok: false}`、keyErrors[profileId]=R8 分类文案。
  - 非前缀明文（v1 惰性未迁/迁移写失败残留）→ 原样入内存（disk=disk=原串）。
- 旧 `readProvidersFile` = 包装丢 keyErrors/diskKeyRefs，返回形状 `ProvidersFile | null` 不变（调用方零破坏）。
- 解密随读发生：热路径成本=每 profile 一次进程内 CryptUnprotectData（亚毫秒级）；如实测有压力，mtime 缓存=不做清单（§12）。

写侧（见 4.4）：`writeProvidersFileAtomic(f, diskKeyRefs?)` 增加可选第二参；无参=全部明文加密（迁移/新建语义），有参=D-4-B 原串贯穿。`mutateProvidersFile` 内部改用 WithKeyState 读并把 diskKeyRefs 传给写。**写点调用方（routes.ts:2328/:2353）签名零变化。**

### 4.3 D-4-A：只有 ENOENT 才迁移（不可逆覆写封堵）

- **根因链**（critic 核到）：`config.ts:251` readProvidersFile 出 null（任何原因）→ `providers-file.ts:263-269` migrate presence check 再 null → buildMigrationFile → `writeProvidersFileAtomic` **覆写**。H1=a 擦 config.json/env key 后：覆写非法 providers.json = 覆写唯一密文且无明文兜底 = 不可逆丢失。
- **改法**：新增 `readProvidersFileDetailed(p?): { kind: 'ok'; file } | { kind: 'missing' } | { kind: 'invalid'; reason: string }`；`readProvidersFile` 改为其包装（ok→file，其余→null，外部形状不变）。`migrateLegacyToProviders` 用 detailed：
  - `missing`（ENOENT）→ 照旧迁移；
  - `invalid`（文件存在但手改坏/截断/瞬时共享冲突 :104-107）→ **不覆写**：改名为 `providers.json.corrupted-<epochMs>` 留证 → 返回 `{ file: emptyProvidersFile(), migrated: false, corruptedRenamed: true, ... }` + console.error 留痕 → 照常启动（空文件内存态；改名失败（如仍被占用）→ 不改名不写、内存态启动+留痕）；
  - `loadHotReload`（:132-139）**永不改名不写**（章边界热路径只读）——invalid 时既有 invalid 保留旧份语义天然满足，零改动。
- worker 经同一函数（`worker/main.ts:60`→config.ts:251），改一处两进程受益。

### 4.4 D-4-B：磁盘原串贯穿读写

- **依据**（critic 实测）：同一明文两次加密产物不同——「重复读写无漂移」自相矛盾，v1 草稿该测试删除。且解密失败 profile 内存 keyRef=`''`，若写路径一律重加密，用户仅改标签/角色绑定就会把磁盘密文写成空串=毁 key。
- **写侧四分支**（`writeProvidersFileAtomic(f, diskKeyRefs?)`，逐 profile）：
  1. diskKeyRefs[id] 存在且 `ok: true` 且内存 keyRef === plain（用户未碰 key）→ **写 disk 原串逐字节不变**；
  2. diskKeyRefs[id] 存在且 `ok: false`（不可解密）且内存 keyRef === '' → **写 disk 原串（不可解密密文上清除=无操作）**；
  3. diskKeyRefs[id] 存在且内存 keyRef ≠ plain（真换 key 或对可解密 key 真清除 ''）→ 分支 3a 真换：`encryptKey(新值)` 落新密文；分支 3b 真清：落 `''`；
  4. 无 diskKeyRefs[id]（新建 profile/迁移构建）→ 非空则加密、空则空。
- **预期输入输出示例**：磁盘串 `dpapi:v1:AAA…`（可解密为 `sk-test`），mutate 仅改 label `a`→`b` → 落盘该 profile keyRef 字段仍为 `dpapi:v1:AAA…` 逐字节相等，全文件 diff=label+configVersion 两处；mutate 换 key 为 `sk-new` → 落盘 `dpapi:v1:BBB…`（≠AAA，可解密为 `sk-new`）。

### 4.5 R5 写后复核（防「不 throw 但算错」的不可逆坏密文）

- `writeProvidersFileAtomic`：写 `<p>.tmp` 后、rename 前，重解析 tmp 内容，对每个带前缀 keyRef 解密并与期望明文比对；任一不符 → 删 tmp + throw（rename 不发生，原文件字节无损）。调用方语义：mutate=返回错误串（端点 400，原文件无损）；迁移=writeError+内存态（沿 :270-272 先例）；启动重写=warn 留痕下次重试。
- 仅当本次发生加密时复核（全空 key 文件跳过，零开销）。

### 4.6 R3/R4：既有 v1 文件启动重写 v2——只在 service 启动路径

- **R3**（迁移钩子补口）：既有 v1 明文文件不被 migrate 触达（presence check 直接返回）→ 新增 `rewriteProvidersEncryptionAtStartup(): void`：readProvidersFileDetailed→ok 且存在非前缀非空 keyRef→按 4.4 加密+R5 复核写；**全部已前缀→幂等 no-op（文件字节零变化）**；失败→console.warn 留痕、文件不动、下次启动重试。
- **R4**（进程纪律）：该钩子**仅 `index.ts:18` loadConfig 之后调用**（service 启动路径）。worker 只读——worker 的 loadConfig（worker/main.ts:60）不含此钩子，避免与 PUT /api/profiles 的 lost-update 竞态。worker 首启 migrate-创建（文件缺失时）=现状既有行为非新增（双进程竞态沿 v1 §9 登记不动）。
- 挂点次序：`index.ts` main() 内 = loadConfig(:18) → rewriteProvidersEncryptionAtStartup → H1 擦除门（§6，Task-05 挂载）。

### 4.7 迁移面残余窗口（诚实评估，措辞更正版）

「启动加密写失败 且 用户从不写配置」时明文文件持续存在=不劣于现状（今天就是明文），warn 留痕；「existing v1 则重写 v2」分支（R3）补上后，仅剩写失败窗口。

---

## 5. D-5 解密失败降级（沿 v1，reason 接 R8 分类）

- `readProvidersFile` 返回形状不变；解密失败 profile：内存 keyRef=''（=现状「未保存 key」语义）、**不触发 loadHotReload invalid**（baseUrl/model 仍有效，changed 照常）。
- keyErrors reason=R8 分类人话文案：mismatch→「加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key」；unreachable→「DPAPI 不可达（系统层），请重启应用或联系支持」。
- GET /api/profiles（Task-03）`keyUnavailable: true` + reason；只写语义不破（零明文零 blob 回显）。
- 加密失败两路：迁移/启动重写=降级 warn 可续跑（可用性优先）；mutate 写路径=**拒绝写**不落明文（安全优先）。零「加密失败静默落明文」路径。
- 内存明文暴露面：与现状完全等价不新增（登记非退化项）。非 win32：明文保持+console.warn（power.ts 门先例）。

---

## 6. H1=a 处置：迁移后擦除 config.json / inkforge.env key 字段（D-4-C 擦除前置门）

- **授权**：owner 拍板 H1=a（规则变更域，「config.json 只读」不变量开例外）。
- **擦除前置门（D-4-C，任一不满足→不擦+console.warn 留痕）**：
  1. 磁盘读回 providers.json 成功且 schema 合法（readProvidersFileDetailed kind=ok）；
  2. 所有非空 keyRef 带 `dpapi:v1:` 前缀；
  3. 本进程对全部带前缀 keyRef 解密成功。
  - 门检测用**磁盘真值**（现读，非内存缓存）。
  - 防反例：数据根整目录拷到新机→密文不可解但拷来的 config.json 明文 key 仍有效→「有前缀就擦」会毁唯一可用 key——故门 3 必需。
- **次序**：加密（迁移创建/R3 启动重写）→ R5 写后复核 → 读回确认（三门）→ 再擦。
- **擦除实现**（新模块 `apps/server/src/llm/legacy-key-erase.ts`）：
  - config.json：**raw JSON.parse**（不经 readSettingsFile 的 zod strip，保未知键）→ delete `STRATA_API_KEY`/`INKFORGE_CLOUD_API_KEY` → `writeSettingsFile(原对象)` 原子写（settings.ts:45-50 手法，写入对象不被 schema 过滤）。
  - inkforge.env：逐行处理，删 `^\s*(STRATA_API_KEY|INKFORGE_CLOUD_API_KEY)\s*=` 行，注释/空行/其余键（含 `INKFORGE_MOCK=1`）逐字节保留 → tmp+rename 原子写。
  - 两文件缺失→各自跳过；parse 失败→留痕跳过（不擦）。
- **幂等**：字段已不存在→no-op（可重复启动）。
- **挂点**：`index.ts`（service only，rewriteProvidersEncryptionAtStartup 之后）——worker 不擦（R4 同款纪律）。失败不阻断启动（warn）。
- **副作用登记**（验收核查项）：擦除后 `POST /api/settings/test` :2212 的 stored 兜底恒空（表单值/env 兜底仍在，本地端点无 key 场景不受影响）；`GET /api/settings` hasApiKey/hasCloudApiKey 恒 false——web 零消费者（§1.1 核值 19），settings.test.ts:71-78 仅钉无文件例无冲突。
- **[DEPENDENCY-IMPACT]**（补记重裁 6）：擦除使「旧 config.json 明文源长期保留」前提失效，影响 DEC-2026-1206-01 条件①与回滚清单④安全论证——「config.json 只读」不变量是否泛化=复议归 owner；本计划仅在 §12/§13 登记并列素材（Task-06），不改日志。

---

## 7. 安全评审面（批 2 自查清单，验收逐条核）

1. 落盘加密强度：DPAPI CurrentUser+常量熵；blob 绑 user SID+machine+entropy，**不绑路径**（§8 搬迁相容）；换机不可解=定义性质（owner 已接受）。
2. DPAPI scope：CurrentUser（LocalMachine 驳回）；`CRYPTPROTECT_UI_FORBIDDEN`。
3. 内存明文暴露面：与现状等价不新增（§5 登记）。
4. 备份/导出明文边界：providers.json 无导出通道（§1.5）；搬迁拷贝=密文拷贝；禁新增导出通道（Task 卡面约束）。
5. 加密失败处理：读=降级空 key+keyErrors；写=拒绝不落明文；迁移/启动重写=内存态+warn。零静默落明文路径。
6. 读取面掩码不回退：profileView/hasKey/GET settings 掩码逐字不动；keyUnavailable=布尔+人话 reason，零明文零 blob。
7. 权限不低于 config.json：同目录同默认 ACL；密文落盘=强度只增。
8. 测试态 key 零泄漏：detail 文案零 key 钉测（probe.ts:22 既有约束）继续生效；新增测试断言落盘文件不含明文 key 子串。
9. FFI 面（D-1 九条，§3）：view 禁用/LocalFree/GetLastError/System32 加载/BOOL=int 各有验收。
10. H1 擦除面：D-4-C 三门+磁盘真值+留痕（§6）；擦除失败方向=保守不擦。

---

## 8. D-6=i 数据根搬迁：壳侧 DATA_ROOT_REDIRECT 指针（R9/R10 fail-stop 修订）

- **DPAPI × 搬迁相容**：blob 绑 user SID+machine+entropy，不含文件路径——换目录密文仍可解（验收落断言：Task-01 跨目录用例 encrypt 到 tmpA、移 tmpB、decrypt 成功）。providers.json 结构零绝对路径字段（providers-file.ts:49-58 实证）。
- **指针机制**：`exe_dir\data\DATA_ROOT_REDIRECT` 文件（常量名 `DATA_ROOT_REDIRECT`），内容=目标根**绝对路径**（禁相对防 cwd 混淆）。
- **choose_data_root 解析序**（`main.rs:210` 扩展，签名改 `Result<(PathBuf, Vec<String>), String>`，Err=fail-stop 原因）：
  1. 指针文件不存在 → 既有逻辑零漂移；
  2. 存在且 trim 后为空 → **fail-stop**（R10：用户配置意图明确但未完成，不静默换根）；
  3. 存在且非空但无法解析为绝对路径（相对/垃圾）→ 无效忽略+notes 留痕+默认根（fail-safe，沿 v1 草稿语义）；
  4. 绝对路径：目标目录存在且试写通过 → **采纳目标根**，后续互锁标记/has_migratable_content/copy_contents 迁移逻辑全部以目标根为 new_root 走同一套（§1.4 核值 31）；
  5. 绝对路径但目标不可达/不可写 → **fail-stop**（R9：有效但目标不可达→不静默换根）。
- **fail-stop 动作**：`spawn_service` release 分支拿到 Err → `log_line` 留痕（尽力落 exe_dir\data）→ 壳不 spawn service、进程退出非零（windows_subsystem=windows 无控制台，用户可见=应用未启动+log 可查）。MessageBox 用户可见弹窗=不做清单（§12）backlog。
- **指针自身不随迁**：`skip_name`（main.rs:128-138）追加 `DATA_ROOT_REDIRECT`；指针留在默认根、目标根不回写指针。
- **env 注入链零改动**：`main.rs:98-100` 以 choose_data_root 返回根注入三 env——返回根即全链根，测试断言三 env 同根。
- **log_line 留痕**：每次指针采纳/无效忽略/fail-stop 落一行（main.rs:141-150 先例）。
- 用户操作（批 2 文档化，Task-06）：退出应用 → 移动数据目录到新根 → 在 exe 旁 data\ 写指针文件（绝对路径）→ 重启。
- 随迁清单沿 v1 §5.2；不迁清单沿 skip_name。

---

## 9. 跨机澄清 UX（沿 v1 §6，不迁移 blob，优雅降级）

- 换机检测=解密失败（异机 blob 必败）→ D-5 全链路：keyRef='' → keyUnavailable=true → web 三态 Badge+R8 分类文案。
- 重输路径=既有 PUT /api/profiles/:id 三态（routes.ts:2353）零新增 API；真换 key 后写路径落新密文（D-4-B 分支 3a）。
- 数据搬迁（换机）文档指引：拷数据目录到新机 + 逐 profile 重输 key；providers.json 的 baseUrl/model/label/roles 全存活，仅 key 需重输。**换机拷贝场景 H1 门必然不满足（解密失败）→ 不会误擦新机 config.json 可用明文 key（D-4-C 防反例）。**
- 明确不做：跨机 blob 迁移、恢复码、口令派生包裹（owner 放宽，§12）。

---

## 10. 拆卡清单（Task-01 / 02a / 02b / 03 / 04 / 05 / 06）

> 卡面六件套=根因 / 改动文件 / 改法（步骤 2-5 分钟级、每步带可核对结果）/ 先红后绿回归测试 / 验收命令 / 约束+依赖。同工作树并行卡文件集互斥（§10.7 矩阵）；执行者只 commit 不 push。

### Task-01：DPAPI 模块（koffi FFI crypt32.dll）——新增

- **根因**：D-1 定案需 Node 侧加密/解密原语模块；现状零 DPAPI 代码；critic 复审实证同名风险面（use-after-free/泄漏/错误码/BOOL/加载路径）须实现期钉死。
- **改动文件**（全部新增）：
  - `apps/server/src/llm/dpapi.ts`（新）
  - `apps/server/test/llm/dpapi.test.ts`（新）
- **改法**：
  1. **spike（≤15 分钟）**：按 §3 规约 1-5 建 `dpapi.ts` 最小往返——System32 绝对路径 load crypt32、`DATA_BLOB{koffi.struct: cbData uint32 + pbData pointer}`、两函数 `__stdcall` 返回 `'int'`、常量熵 DATA_BLOB、`CRYPTPROTECT_UI_FORBIDDEN=0x1`、ppszDataDescr=NULL、出参 `koffi.decode()` 拷贝后 `LocalFree`。核对结果：临时断言 encrypt→decrypt 相等。失败=停卡上报走 PowerShell 回退重评（本卡作废不合并）。
  2. **跨进程 spike 核验**：spawn `node`/`tsx` 子进程执行 decryptKey（argv 传 b64）成功——证 CurrentUser 跨进程语义。核对结果：子进程 stdout 明文与父进程相等。
  3. **正式导出面**（沿 power.ts 手法）：`encryptKey(plain: string): string`（''→''；非空→`dpapi:v1:<b64>`）、`decryptKey(ref): { ok: true; plain } | { ok: false; reason }`（非前缀恒 ok 透传——全平台；前缀→DPAPI）、`isEncryptedKeyRef(s): boolean`、`injectDpapiFfiForTest(loader)` 注入门（power.ts:14-16 同款，require 绕 ESM 不能 vi.mock）。核对结果：typecheck 过。
  4. **win32 门**：非 win32 `encryptKey` 返回原样明文+console.warn、`decryptKey` 非前缀 ok/前缀 ok:false；win32 上 DPAPI 不可用=错误对象（不静默降级）。核对结果：门分支单测绿。
  5. **错误码+reason**：显式 GetLastError（§3 规约 6）→人话映射表；零 key 子串、零 console 明文。核对结果：错熵/垃圾 blob 的 reason 断言。
  6. **R8 分类**：首次解密失败→哨兵串进程内加解密往返自检→mismatch/unreachable 文案+进程内缓存（§3 规约 8）。核对结果：两类 reason 单测可区分（注入假 FFI）。
- **先红后绿回归测试**（真 DPAPI 例 `describe.skipIf(process.platform !== 'win32')`——仅平台门允许 skip；win32 内 DPAPI 失败=FAIL 即 §3 规约 9）：
  - 真 DPAPI 往返：`encryptKey('sk-test-123')` → 前缀 `dpapi:v1:`、输出不含 `sk-test-123` 子串、decrypt 相等；两次 encrypt 同明文产物不同（记录性钉测，服务 D-4-B 依据）。
  - 跨目录解密：encrypt 于 tmpA、密文移 tmpB、decrypt 成功（§8 搬迁相容断言）。
  - **验收①零拷贝视图扰动比对**：`const c = encryptKey(longSecret)` 存副本 → 循环 ≥2000 次对其他值加解密扰动堆 → `c` 与副本逐字节相等且 decrypt(c)===原明文（抓 use-after-free；critic 实测坏写法 1776/2000 改写）。
  - **验收②出参钉测**：读 `dpapi.ts` 源码断言含 `koffi.decode`、不含 `koffi.view`（规约禁 view）。
  - **验收③LocalFree 泄漏压测**：≥10⁴ 次 encrypt+decrypt（每次 decode+LocalFree），分段采样 `process.memoryUsage().rss`——末段（如末 2000 次）增量 < 2MB（漏 LocalFree≈364B/次，10⁴ 次≈+3.6MB 会破线）；如 CI 波动大允许放宽阈值但保留「末段增幅 < 首段增幅」趋势断言。
  - **验收④原生崩溃面模糊测试**：≥10⁵ 个随机 blob（16-64 字节、前缀/非前缀混合）→ decryptKey 全部返回结果对象、进程不崩、预算 <60s。
  - **验收⑥错误码**：错熵/无熵/截断/翻转/垃圾 blob 解密失败 reason 非空且含错误码或映射文案。
  - 注入假 FFI：加/解失败路径、非 win32 门、非前缀透传、垃圾 base64→ok:false、R8 两类自检分支。
- **验收命令**：`pnpm --filter @inkforge/server test -- test/llm/dpapi.test.ts`；`pnpm --filter @inkforge/server typecheck`；`pnpm lint`；**⑤stage 产物断言**：`node apps/server/scripts/build-dist.mjs` 后存在 `apps/desktop/src-tauri/resources/server/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node`（实际子路径以 build-dist staging 输出为准，卡内记录）；`grep -n "koffi.view" apps/server/src/llm/dpapi.ts` 零命中。
- **约束**：纯新增零触碰既有文件；禁新增 npm 依赖；明文/密钥零日志零错误串；熵常量钉死（改动=升前缀版本另批）；错误 reason 人话化不含 key 子串。
- **依赖**：无（链首）。

### Task-02a：providers.json 读路径解密（keyState + R8 + 内存明文不变量）——修改

- **根因**：keyRef 明文落盘（providers-file.ts:17/:55）；D-4 终版读侧=前缀判定+解密+keyErrors/diskKeyRefs 带出；D-5 降级语义。
- **改动文件**：
  - `apps/server/src/llm/providers-file.ts`（修改）
  - `apps/server/test/llm/providers-file.test.ts`（修改，只增）
- **改法**：
  1. 红：新例——构造 `keyRef: 'dpapi:v1:<假 b64>'` 文件 + `injectDpapiFfiForTest(假 FFI)`（假 FFI=透明 base64 映射，跨平台确定语义）→ 跑 `readProvidersFile` → 红（现无解密逻辑，返回原串）。核对结果：红。
  2. `readProvidersFileWithKeyState` 实现绿（§4.2 形状）；`readProvidersFile` 改包装（返回形状不变）。核对结果：步骤 1 转绿；内存 keyRef=明文断言过。
  3. `readProvidersFileDetailed`（§4.3 的三态基元，本卡先建 ok/missing/invalid 判定；改名留证动作为 Task-02b）——`readProvidersFile`/WithKeyState 均经它。核对结果：三态单测绿。
  4. 解密失败降级：!ok→内存 ''+keyErrors[R8 文案]+其余 profile 不受影响；`loadHotReload` 语义钉测——解密失败文件 changed 按 configVersion 照常、invalid 空（零改动预期，测试钉死）。核对结果：新例绿。
  5. 热路径回归：既有 providers-file/routing/resolve 测试全绿（调用方零破坏）。核对结果：全绿基线只增。
- **先红后绿回归测试**：v2 密文读→明文内存；解密失败→''+keyErrors+隔离；WithKeyState 形状钉测；非前缀透传（v1 惰性）；loadHotReload 两钉测；`grep -n "\.keyRef" apps/server/src` 集合不超 §1.6 八处。
- **验收命令**：`pnpm --filter @inkforge/server test -- test/llm/providers-file.test.ts test/llm/routing.test.ts test/llm/resolve.test.ts test/config.test.ts`；`pnpm --filter @inkforge/server typecheck`；`pnpm lint`。
- **约束**：禁改 5 直读点/2 写点；keyErrors reason 零 key 子串；本卡不写盘（写路径归 02b）；readProvidersFile 外部形状不变。
- **依赖**：Task-01。

### Task-02b：写路径加密 + R5 写后复核 + D-4-A ENOENT-only + R3/R4 启动重写——修改

- **根因**：写侧加密落盘+防不可逆（D-4-A 覆写唯一密文/R5 坏密文/D-4-B 写空串毁 key）；既有 v1 文件无迁移加密口（R3）；重写须限 service 路径（R4，避 PUT lost-update 竞态）。
- **改动文件**：
  - `apps/server/src/llm/providers-file.ts`（修改）
  - `apps/server/src/index.ts`（修改：`:18` loadConfig 后挂 `rewriteProvidersEncryptionAtStartup()` 一处）
  - `apps/server/test/llm/providers-file.test.ts`（修改，只增）
  - `apps/server/test/app.test.ts`（如启动钩子需集成钉测，只增；不增也可）
- **改法**：
  1. 红：D-4-B 原串贯穿——假 FFI 下 v2 文件 mutate 仅改 label → 期望落盘 keyRef 逐字节=改前原串。核对结果：红（现路径无原串概念）。
  2. `writeProvidersFileAtomic(f, diskKeyRefs?)` 四分支（§4.4）+ 加密时 R5（写 tmp→重解析→解密比对→不符删 tmp throw，§4.5）。核对结果：步骤 1 转绿；R5 注入坏密文例绿。
  3. `mutateProvidersFile` 内部改 WithKeyState 读+传 diskKeyRefs；加密 throw→返回错误串（端点 400 语义既有，原文件字节不变）。核对结果：拒绝写例绿（读回比对原文件字节）。
  4. D-4-A：`migrateLegacyToProviders` detailed 分支——missing 照旧迁移；invalid→改名 `providers.json.corrupted-<epochMs>` 留证+返回 `emptyProvidersFile()`+`corruptedRenamed: true`+console.error 留痕+照常启动；改名 throw→不改名不写+内存态+留痕（§4.3）。核对结果：invalid（手写坏 JSON）例——原串文件变名存在、无 providers.json 覆写、MigrationOutcome.file 为空文件；非 ENOENT 读失败（vi.mock node:fs 抛 EACCES）例——不写盘。
  5. R3/R4：`rewriteProvidersEncryptionAtStartup`（全部已前缀→no-op 字节零变化；有明文→加密+R5 写；失败→warn 文件不动）+ 仅挂 `index.ts:18` 后。核对结果：v1 明文文件→钩子→落盘全前缀；重跑→文件字节零变化；`grep -n "rewriteProvidersEncryptionAtStartup" apps/server/src` 仅 providers-file.ts 定义+index.ts 调用（worker/main.ts 零命中）。
  6. 迁移创建路径：buildMigrationFile 产物（明文）→ writeProvidersFileAtomic 无参加密+R5。核对结果：迁移例落盘全前缀+可解。
- **先红后绿回归测试**（基线只增）：D-4-B 四分支各一例（原串贯穿/真换→新密文可解新值/真清→落 ''/不可解密+''→原串保留，含 §4.4 输入输出示例）；R5 坏密文中止（tmp 不存在+原文件字节不变）；D-4-A 三态+改名失败；启动重写幂等；热载既有例全绿；落盘文件全文不含明文 key 子串。
- **验收命令**：`pnpm --filter @inkforge/server test`（全量，基线只增不减）；`pnpm --filter @inkforge/server typecheck`；`pnpm lint`；`grep -n "\.keyRef" apps/server/src` 八处不超；`grep -n "rewriteProvidersEncryptionAtStartup\|eraseLegacyKeyFields" apps/server/src`（前者仅 2 命中=定义+service 调用；后者本卡应为 0 命中，归 Task-05）。
- **约束**：禁改 5 直读点/2 写点调用方；schemaVersion 保持 literal(1) 零触碰（:61 不动）；禁新增明文导出通道；`loadHotReload` 永不写盘；文件权限不降级；worker/main.ts 零触碰。
- **依赖**：Task-02a（同文件串行，禁止与 02a 并行派发）。

### Task-03：keyUnavailable 露出（API+web 徽标）——跨机降级 UX

- **根因**：解密失败（换机/换用户/DPAPI 不可达）须用户可见并给出重输路径（D-5+§9）；现状 hasKey 无法区分「没输过」与「不可解」。
- **改动文件**：
  - `apps/server/src/http/routes.ts`（修改：profileView+GET /api/profiles，:2288-2316 段）
  - `apps/web/src/api/client.ts`（修改：`LlmProfileView` :83-94 加可选 `keyUnavailable?: boolean` + `keyUnavailableReason?: string`）
  - `apps/web/src/components/ProfilesPanel.tsx`（修改：Badge 三态）
  - `apps/server/test/http/profiles.test.ts`（修改，只增）
  - `apps/web/src/pages/SettingsPage.test.tsx`（修改，只增）
- **改法**：
  1. 红：profiles.test 新例——假 FFI 注入解密失败 → GET /api/profiles 该 profile `keyUnavailable:true`+reason（R8 文案）、`hasKey:false`（与内存 '' 一致）、响应零明文零 blob。核对结果：红。
  2. routes：GET /api/profiles 改用 `readProvidersFileWithKeyState`；profileView 可选接收 keyErrors（POST/PUT 响应路径维持现形状+effective 语义零漂移）。核对结果：步骤 1 转绿。
  3. web：ProfileRow（client.ts LlmProfileView）+ProfilesPanel Badge 三态（key 已保存/未保存/**key 需重输**——keyUnavailable 优先，warn 徽标，文案=reason 首选或兜底「换机或换用户后加密密钥不可解，请重新输入」）。核对结果：web 单测红转绿。
  4. web 钉测：徽标渲染+只写语义（SettingsPage.test.tsx 既有例不动只增）。核对结果：绿。
- **先红后绿回归测试**：上述例；GET /api/settings 掩码面零漂移（settings.test 既有例全绿）；web 全量。
- **验收命令**：`pnpm --filter @inkforge/server test -- test/http/profiles.test.ts`；`pnpm --filter @inkforge/web test`；**GUI 变更 → web-gui-tester 黑盒验证后再提交（提交信息注明 GUI 已验证；目验前先调 lessons）**；typecheck+lint。
- **约束**：响应面零明文零 blob（S1 读取面条款）；keyUnavailable 仅布尔+人话 reason；shared 包零改动（DTO 在 web，§1.1 核值 18）；routes.ts 其余段落零触碰；禁新增 providers.json 导出通道。
- **依赖**：Task-02a（WithKeyState）；可与 Task-02b 并行（文件集无交集）。

### Task-04：数据根搬迁——壳侧 DATA_ROOT_REDIRECT 指针（Rust，R9/R10 fail-stop）

- **根因**：owner 裁 D-6=i 数据/exe 分离为真实部署场景（exe 升级/重装不动数据）；现状仅整体搬家；R9/R10 要求指针异常不静默换根。
- **改动文件**：
  - `apps/desktop/src-tauri/src/main.rs`（修改：dataroot 模块常量+skip_name+choose_data_root+spawn_service release 分支+测试）
- **改法**：
  1. 红：Rust 测试先行——`DATA_ROOT_REDIRECT` 存在+目标根可写 → 返回目标根；目标不可写 → `Err`（fail-stop）；指针空内容 → `Err`；相对路径 → 默认根+notes 留痕；指针不随迁。核对结果：红（现无指针逻辑）。
  2. 常量 `pub const DATA_ROOT_REDIRECT: &str = "DATA_ROOT_REDIRECT";` + `skip_name` 追加（main.rs:128-138）。核对结果：编译过。
  3. `choose_data_root` 签名改 `Result<(PathBuf, Vec<String>), String>`，解析序按 §8 五步（默认根判定后、迁移判定前读指针；目标根走同一套试写+互锁+迁移逻辑）。核对结果：步骤 1 全部转绿。
  4. `spawn_service` release 分支适配 Err：`log_line` 留痕（尽力落 exe_dir\data）→ 不 spawn → `std::process::exit(非零)`（§8 fail-stop 动作）。核对结果：fail-stop 单测断言 Err 文案；编译过。
  5. log_line 留痕每次采纳/无效忽略/fail-stop（main.rs:141-150 先例）。核对结果：notes 断言含指针事件行。
  6. env 注入链零改动说明钉注释：`main.rs:98-100` 以返回根注入三 env（choose_data_root 返回值即根）。核对结果：注释+测试断言返回根。
  7. DPAPI 跨目录相容：注释钉「blob 不绑路径」+交叉引用 Task-01 跨目录用例结果。核对结果：注释落。
- **先红后绿回归测试**（Rust 新例 ≥5：生效/目标不可写 fail-stop/空指针 fail-stop/相对路径无效忽略/skip 自身；既有 6 例零漂移全绿）。
- **验收命令**：`cd apps/desktop/src-tauri && cargo test`；`cargo check --release` 零警告。
- **约束**：release 态路径（`#[cfg(any(not(debug_assertions), test))]` 门沿用 main.rs:116）；指针仅绝对路径语义；不动 Node 侧任何文件；copy_contents 永不删源语义不破（:180-183 先例）；fail-stop 仅壳侧退出、不碰数据文件。
- **依赖**：无硬依赖（与全链并行——文件集零交集）；「搬迁后 key 仍有效」端到端验收引用 Task-01 跨目录用例。

### Task-05：H1=a 处置——迁移后擦除 config.json / inkforge.env key 字段（D-4-C 前置门）

- **根因**：owner 拍板 H1=a（明文残留消除，「config.json 只读」开例外）；D-4-C 擦除前置门（密文须当前环境已验证可解，防新机误擦唯一可用 key）。
- **改动文件**：
  - `apps/server/src/llm/legacy-key-erase.ts`（新）
  - `apps/server/test/llm/legacy-key-erase.test.ts`（新）
  - `apps/server/src/index.ts`（修改：rewriteProvidersEncryptionAtStartup 之后挂擦除门一处）
- **改法**：
  1. 红：门测试——假 FFI 注入「解密失败」→ `shouldEraseLegacyKeys()` 期望 false。核对结果：红。
  2. `shouldEraseLegacyKeys(): { erase: boolean; reason?: string }`——§6 三门（磁盘真值读回/全前缀/全解密成功），任一不满足 false+reason 留痕。核对结果：步骤 1 转绿；三门各有正反例。
  3. `eraseLegacyKeyFields()`：config.json raw parse 删两 key 字段→writeSettingsFile 原子写（未知键保留）；inkforge.env 逐行删 key 行（注释/其余键逐字节保留）→tmp+rename；缺文件跳过；parse 失败留痕跳过（§6）。核对结果：单测绿。
  4. index.ts 挂载：门过→擦→console.log 留痕（`[key-erase] 已擦除 config.json/inkforge.env 明文 key 字段`）；门不过→warn 留痕不擦不阻断。核对结果：grep 挂点唯一；集成冒烟（app.test 或手动 tmp 根）绿。
  5. 幂等钉测：字段已不存在→no-op。核对结果：绿。
- **先红后绿回归测试**：全条件满足→config.json/inkforge.env key 字段消失且**其余内容逐字节保留**（含未知键/注释/`INKFORGE_MOCK=1`）；前缀缺失→不擦；解密失败注入→不擦+留痕；providers.json 缺失/非法→不擦；零 profile（vacuous 全过）→擦 placeholder；幂等重跑；`grep -n "eraseLegacyKeyFields\|shouldEraseLegacyKeys" apps/server/src` 仅 legacy-key-erase.ts+index.ts。
- **验收命令**：`pnpm --filter @inkforge/server test -- test/llm/legacy-key-erase.test.ts`；`pnpm --filter @inkforge/server test`（全量基线只增）；typecheck+lint。
- **约束**：不经 readSettingsFile 的 zod 通道读擦（丢未知键）；routes.ts PUT 409 零触碰（只读端点语义不变）；worker 零触碰；测试不指主库 `apps/server/data`、不用默认端口（L-20261206-02）；POST /api/settings/test 与 GET /api/settings 副作用=登记不修（§6，验收核查项）。
- **依赖**：Task-02b（R5+启动重写先行——index.ts 同文件串行，禁止与 02b 并行派发）；可与 Task-03 并行（文件集无交集）。

### Task-06：文档收口 + 搬迁操作指引 + 换机指引 + 归档素材

- **根因**：D-4 终版语义、D-6=i 用户操作、§9 换机指引、H1=a [DEPENDENCY-IMPACT] 须落文档；decision-log 归档动作归主模型（本卡只出素材）。
- **改动文件**：
  - `docs/` 用户文档（README 或 docs/ 搬迁/换机节，执行时按仓库布局定名；**文件集排除 `docs/decision-log.md`**）
- **改法**：
  1. 搬迁三步操作（退出→移动数据目录→exe 旁 data\ 写绝对路径指针→重启）+ fail-stop 行为说明（指针异常应用不启动+log 位置）。
  2. 换机指引（拷目录+逐 profile 重输 key；providers.json 其余字段存活；明示新机不会误擦 config.json key——D-4-C 门保护）。
  3. DPAPI 安全边界（CurrentUser+常量熵+「常量熵非秘密」诚实声明 D-3；H2 语义=旧版读密文得 401 配置存活可编辑，措辞按定案「H2 触发器消除，根因由 D-4-A 另行封堵」）。
  4. 归档素材段（交主模型）：H1=a 执行结果+[DEPENDENCY-IMPACT]「config.json 只读」复议提请+回滚清单④影响说明。
  5. 装机端到端演练清单（owner 真实测试域；演练隔离按 L-20261206-02，不指主库、不用 8787/8788；mock 仅认 env 不写文件通道）。
- **回归测试**：无代码；验收=文档评审（主模型+critic）。
- **验收命令**：无（评审制）。
- **约束**：不写代码；`docs/decision-log.md` 零触碰（归档动作归主模型）。
- **依赖**：Task-02b/03/04/05 全部落地后收口。

### 10.7 串并行图与文件集互斥矩阵

```
Task-01 (dpapi.ts 新增)
  └→ Task-02a (providers-file.ts 读侧)
        ├→ Task-02b (providers-file.ts 写侧 + index.ts) ─→ Task-05 (legacy-key-erase.ts + index.ts)
        └→ Task-03 (routes.ts + web)                        └──────────────┐
Task-04 (src-tauri/main.rs) ═══ 全程并行 ═══                                ├→ Task-06 (docs 收口)
```

| 卡 | 独占文件集 | 依赖 | 并行约束 |
|---|---|---|---|
| Task-01 | `apps/server/src/llm/dpapi.ts`、`apps/server/test/llm/dpapi.test.ts` | 无 | 链首，可即刻开工 |
| Task-02a | `providers-file.ts`、`test/llm/providers-file.test.ts` | 01 | 串行链 |
| Task-02b | `providers-file.ts`、`test/llm/providers-file.test.ts`、`index.ts` | 02a | **与 02a 同文件——禁止并行** |
| Task-03 | `routes.ts`、`test/http/profiles.test.ts`、`apps/web/src/api/client.ts`、`apps/web/src/components/ProfilesPanel.tsx`、`apps/web/src/pages/SettingsPage.test.tsx` | 02a | 可与 02b/05 并行（交集=无） |
| Task-04 | `apps/desktop/src-tauri/src/main.rs` | 无 | 全程并行 |
| Task-05 | `apps/server/src/llm/legacy-key-erase.ts`、`apps/server/test/llm/legacy-key-erase.test.ts`、`index.ts` | 02b | **与 02b 同 index.ts——禁止并行**；可与 03 并行 |
| Task-06 | `docs/*.md`（**排除 `docs/decision-log.md`**） | 02b/03/04/05 | 收口 |

- 并行组合仅两闸：`{02b ∥ 03}` 与 `{05 ∥ 03}`；其余同链串行。Task-05 文件集排除 decision-log=定案并入（R 项修正）。
- 执行者纪律：只 commit 不 push；超卡即退回；每卡独立验收命令可跑。

### 10.8 提交序建议（单卡单 commit，Conventional 前缀+中文描述，正文 `verify:` 验证结果 + `Refs: DEC-2026-1207-01/02`）

1. `feat(server): DPAPI 加密原语模块（koffi crypt32，含跨进程/泄漏/模糊测试）`
2. `feat(server): providers.json 读路径解密+keyState（dpapi:v1: 前缀自描述，schemaVersion 保持 1）`
3. `feat(server): 写路径加密+写后复核+ENOENT-only 迁移+service 启动 v1→v2 重写`
4. `feat(server,web): key 需重输态露出（keyUnavailable 跨机降级 UX，GUI 已验证）`
5. `feat(desktop): DATA_ROOT_REDIRECT 数据根搬迁指针（fail-stop）`
6. `feat(server): 迁移验证后擦除 config.json/inkforge.env 明文 key 字段（H1=a，D-4-C 前置门）`
7. `docs: 批 2 搬迁/换机指引与安全边界收口`

---

## 11. 约束节（全局，写入每张执行卡）

1. **执行者只 commit 不 push**；超卡即退回；卡面自足不扩散。
2. **不碰主库**：`apps/server/data` 零触碰（测试/演练一律临时根）。
3. **隔离纪律 L-20261206-02**：env 先于启动 + 启动前断言 dataDir/端口非默认 + 启动-查杀-清理同脚本；绝不指主库；绝不用默认端口 8787/8788；**堵死一律停（停链行零触碰）**。
4. **mock 仅认 env**：INKFORGE_MOCK 不进任何文件通道（settings.ts:14 已移除先例）；测试/文档演练不得把 mock 开关写入 config.json/inkforge.env。
5. **keyRef 纪律**：新增代码不直读 `profile.keyRef`，一律经 resolve 投影；`grep -n "\.keyRef" apps/server/src` 集合不超 §1.6 八处（每张 server 卡收口必跑）。
6. **验证链硬序**：静态检查→定向测试→全量测试（基线只增不减）→（GUI 卡）web-gui-tester 黑盒→收口；任一环失败即停。
7. **工作树 debris 勿动**：nil、`.zcode/`、`gui-test-screenshots/`、`tmp-smoke/`、`docs/plans/2026-12-03-l5-l6-plan.md` 改动——本批各卡不触碰。
8. **堵死停手上报**：卡内遇设计外情况（spike 失败/验收不可满足/文件集被迫越界）=停卡上报主模型，不临场改设计。
9. 提交五步沿全局规则：secret 扫描→Conventional 前缀+中文描述（`verify:`+`Refs:`）→三查；**永不 --no-verify、永不 `git add -A`**。

---

## 12. 不做清单（owner 已裁/范围外，禁顺手做）

1. 跨机 key 迁移（恢复码/口令派生包裹/blob 导出导入）——owner 放宽，安全优先。
2. key 轮换——DPAPI 无独立密钥材质，无轮换对象。
3. 非 Windows 平台 DPAPI——目标平台 Windows 桌面 app；非 win32 明文保持+warn。
4. dev 数据根分裂修复（~/.inkforge vs apps/server/data）——DEC-2026-1123-01 backlog；本批范围=装机数据根。
5. 搬迁 UI 向导——批 2=机制+文档。
6. providers.json 备份/导出通道——禁新增（S1 明文暴露边界）。
7. 内存明文消除（mlock/SecureString 类）——DPAPI 模型边界外，登记非退化。
8. 既有 5 直读点重构——加解密收敛在 I/O 层使重构无必要。
9. fail-stop 用户可见弹窗（MessageBox）——log 留痕已可观测；弹窗 backlog 另议。
10. DPAPI 不可达的自动恢复/重加密向导——R8 仅分类诊断。
11. 「config.json 只读」不变量泛化复议——H1=a [DEPENDENCY-IMPACT]，owner 域（Task-06 出素材）。
12. 热路径解密 mtime 缓存——如实测有压力另批。

---

## 13. 风险与回退（措辞更正版）

| 风险 | 等级 | 处置 |
|---|---|---|
| koffi struct/out 指针能力不足（含 ppszDataDescr=NULL 不可用） | 低（critic 仓外已实证往返） | Task-01 spike ≤15 分钟前置证伪；失败→PowerShell 回退重评（D-1 逃生门），卡面自足不扩散 |
| use-after-free 坏密文（view+LocalFree） | 已约束 | 验收①扰动比对+②decode 钉测+规约禁 view（Task-01） |
| LocalFree 泄漏长驻增长 | 已约束 | 验收③≥10⁴ 压测入平台期 |
| R5 拦截「不 throw 但算错」坏密文 | 已约束 | tmp 复核失败=中止写，原文件无损，启动重试 |
| D-4-A 迁移误覆写唯一密文 | 已封堵 | 只有 ENOENT 才迁移；invalid→改名留证照常启动 |
| 改名留证文件（*.corrupted-*）累积 | 低 | 留证设计意图；人工/文档清理指引（Task-06 不做自动删除） |
| v2 密文文件对旧版 app | 低 | **H2 触发器消除**：旧版读 v2=密文当 key→401，配置存活可编辑；「读不出即覆写」根因由 D-4-A 另行封堵 |
| 启动加密写失败 | 低 | writeError/warn+内存态+下次重试（providers-file.ts:270 先例）；明文面=现状不劣化 |
| H1 擦除误伤（新机密文不可解仍擦） | 已封堵 | D-4-C 三门+磁盘真值+留痕；任一不满足不擦 |
| 擦除后 settings/test stored 兜底失效 | 低 | 表单值/env 兜底仍在；GET settings 布尔 web 零消费者（§1.1 核值 19）；登记核查 |
| 换机后 keyUnavailable 大量出现 | 低（预期行为） | 三态徽标+重输路径（PUT 三态既有）；文档指引 |
| 双进程首启迁移竞态（worker 也 migrate-创建） | 低 | 既有 presence-check 竞态=现状非新增；原子 rename 已有；R4 重写仅 service；登记不动 |
| 搬迁指针异常 | 已约束 | 空/目标不可达=fail-stop 不静默换根；相对路径=无效忽略+notes 留痕（Task-04 钉测） |

**回退**：批 2 全部为新增能力+前缀自描述格式门（无 schema 单向门）；卡内 revert 后旧代码读密文 keyRef=401（配置存活，重输 key 即恢复）。不可逆部分：无——providers.json 旧明文迁移源 config.json 在 H1 擦除前全生命周期只读；**擦除执行后**该兜底消失=[DEPENDENCY-IMPACT] 登记（§6，回滚清单④影响归 owner 复议）。

---

## 14. 计划自审五查（结果）

| # | 检查 | 结果 |
|---|---|---|
| 1 | **锚点核值**：全部 `文件:行号` 经 2026-12-07 实读或显式标「沿草稿」；keyRef 纪律集合 grep 钉死（8 命中=5 读+2 写）；[INFO_GAP]=无 | 通过（§1 表 35 项） |
| 2 | **定案逐项并入**：DEC-2026-1207-02 补记重裁六项（①D-1 四条验收+stage 断言②D-4-A③D-4-B④D-4-C⑤措辞更正⑥[DEPENDENCY-IMPACT]）+ H1=a + D-6=i + R3/R4/R5/R8/R9/R10 + Task-02 拆分 + Task-05 文件集排除 | 通过（§0.2 对照；R1/R2/R6/R7 无明细已如实标注不臆造） |
| 3 | **[MATERIAL_CONFLICT] 清零**：v1 草稿 :109-114/:227/:322/:350 四处 schemaVersion 2 旧稿全部重写 | 通过（§2 对照表） |
| 4 | **卡面六件套+粒度**：七卡（01/02a/02b/03/04/05/06）齐六件套，步骤 2-5 分钟级且每步带可核对结果，先红后绿，验收命令可独立执行 | 通过（§10） |
| 5 | **文件集互斥+验证链**：并行卡两两无交集（唯一并行闸 02b∥03、05∥03）；同文件卡（02a↔02b、02b↔05）标禁止并行；隔离纪律/停链/mock/只 commit 不 push 全部入约束节 | 通过（§10.7、§11） |
