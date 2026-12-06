# 卡 S1-A：预设表 + providers.json 读写 + 迁移（四夹具）+ 回滚演练 + 零 profile 可启动

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S1-A（本卡为其提取，内容一致）；裁决 DEC-2026-1206-02/03；底账 `docs/design/research-api-redesign-1206.md`。
> **前置：S0 四卡已合入（HEAD 78f1cc7，resolveRole/buildRoleProviders 在场）；基线全量 1121/123 全绿（主审实测）。**
> **行号重锚表（S0 合入后现值；计划原文行号→现值）**：config.ts ProviderConfig :7-17→不变；AppConfig :89-123→不变；envSchema :125-160→不变；STRATA_* 必填 min(1) :126-128→不变；INKFORGE_CLOUD_* :132 起→不变；pickBudgetProfile :237-239→不变；loadConfig :241→不变；local 构造 :246-249→不变；cloud 条件+构造 :255-262→不变；**roles 区块 :267-274→:267-278（S0-A roleRoute 后 +4）**；**dataDir :281**；**timeouts :293→:297（+4）**。settings.ts configFilePath :18 / readSettingsFile :23 / writeSettingsFile 原子写 :45-50→全部不变（S0 零触碰）。index.ts:17→不变。main.rs:25-28/:99-100→不变。**语义锚点为主、行号为辅；实读发现行号漂移即按锚点（符号名/注释/相邻代码）定位并在报告注明，勿硬套。**

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 现基线 **1121**（S0 收口主审实测）；删除测试用例禁止；改写既有断言仅限卡面注明的一条（config.test.ts「缺值抛错」→「零 profile 可启动」）。
- 配置读取顺序：文件压过 env（DEC-2026-1112-02）——providers.json 存在后为解析新真值，env STRATA_* 兜底仅活在迁移瞬间。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；**不新增 mock 文件开关**。
- 新配置文件落数据根（安装目录 `\data\`，DEC-2026-1123-01；dev 态 `~/.inkforge/`，即 configFilePath() 同目录）。
- 「堵死一律停」不动：queue.ts 停链语义零触碰（本卡本就不碰）。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。
- key 安全（DEC-2026-1206-01④附加条件，批 2 加密前置面）：本轮 keyRef=明文密钥值、字段名预留加密引用槽；读取面不回传明文；新文件权限不低于现 config.json（同目录落盘=继承同 ACL）。

## 根因

现配置仅 6 键 zod schema（settings.ts:7-16），无 profile 概念；STRATA_* 必填缺失时 loadConfig 抛错（envSchema :126-128 min(1)）→ index.ts:17 退出码 1、worker 崩溃循环；未知键被 zod strip（settings.ts:36）——回滚旧版保存一次即静默洗掉新键（HIGH_RISK 异议机制）——故新格式落**新文件**、旧 config.json 只读不写（回滚安全）、迁移幂等 + 四类边界夹具。

## 改动文件（封闭清单）

- Create `apps/server/src/llm/presets.ts`
- Create `apps/server/src/llm/providers-file.ts`
- Modify `apps/server/src/config.ts`（envSchema STRATA_*/CLOUD_* 改 optional；loadConfig 接 providers.json + 派生 providers.local/cloud 兼容桥；AppConfig 增 `llm: ProvidersFile`）
- Modify `apps/server/src/index.ts:17`（注释更新：缺值不再退出）
- Modify `apps/server/test/config.test.ts`（「缺值抛错」断言改写为「缺值→零 profile 可启动」，净增不减）
- Create `apps/server/test/llm/presets.test.ts`
- Create `apps/server/test/llm/providers-file.test.ts`

## 改法（签名钉死）

```ts
// apps/server/src/llm/presets.ts
export type LlmProtocol = 'anthropic' | 'openai';
export interface ProviderPreset {
  id: string; label: string; protocol: LlmProtocol;
  defaultBaseUrl: string; defaultModel: string;
  defaultContextWindow: number; defaultMaxOutput: number;
}
export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { id: 'strata',    label: 'Strata',   protocol: 'anthropic', defaultBaseUrl: '',                            defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'lm-studio', label: 'LM Studio', protocol: 'anthropic', defaultBaseUrl: 'http://127.0.0.1:1234/api/v0', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'custom',    label: '自定义',    protocol: 'anthropic', defaultBaseUrl: '',                            defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 },
];
export function getPreset(id: string | undefined): ProviderPreset; // 未命中返回 custom
```

```ts
// apps/server/src/llm/providers-file.ts
import type { RoleName } from '../config';
import type { LlmProtocol, ProfileCapabilityOverride } from './presets'; // 覆盖类型可放本文件，二选一钉死：overrides 类型声明在 presets.ts

export interface LlmProfile {
  id: string;                 // 'p_' + randomUUID()
  presetId?: string;          // 缺省=custom 语义
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  keyRef: string;             // 本轮=明文密钥值（key 加密批 2 挂账，字段名预留加密引用槽；DEC-2026-1206-03 owner 已确认批 2 全套）
  model: string;
  overrides?: ProfileCapabilityOverride; // { contextWindow?, maxOutput?, timeoutMs?, temperature?, topP? } 全可选
}
export interface RoleOverride { profileId?: string; model?: string; }
export interface LlmRoleBindings { defaultProfileId: string; overrides?: Partial<Record<RoleName, RoleOverride>>; }
export interface ProvidersFile {
  schemaVersion: 1;
  configVersion: number;      // S3 热切换单调递增；迁移产物=1
  profiles: LlmProfile[];
  roles: LlmRoleBindings;
}
export class ProvidersValidationError extends Error {}
export function providersFilePath(): string;  // process.env.INKFORGE_PROVIDERS_FILE ?? path.join(path.dirname(configFilePath()), 'providers.json')（数据根=DEC-2026-1123-01）
export function emptyProvidersFile(): ProvidersFile; // { schemaVersion:1, configVersion:1, profiles:[], roles:{ defaultProfileId:'' } }
export function validateProvidersFile(raw: unknown): ProvidersFile; // zod parse + 引用完整性（defaultProfileId/overrides.profileId ∈ profiles.id）→ 失败 throw ProvidersValidationError
export function readProvidersFile(p?: string): ProvidersFile | null; // 缺失/JSON 非法/校验失败 → null（不抛，调用方走迁移或保留旧份）
export function writeProvidersFileAtomic(f: ProvidersFile, p?: string): void; // tmp+rename（settings.ts:45-50 同手法，同步无 await）
export interface MigrationOutcome { file: ProvidersFile; migrated: boolean; placeholderSkipped: boolean; writeError?: string; }
export function migrateLegacyToProviders(env: NodeJS.ProcessEnv, settingsReader?: () => Record<string, string>): MigrationOutcome;
export function deriveLegacyProviders(file: ProvidersFile, legacy: { local: ProviderConfig; cloud?: ProviderConfig; thinking?: 'on'|'off' }): { local: ProviderConfig; cloud?: ProviderConfig; roles: Record<RoleName, { provider: 'local'|'cloud'; model: string }> };
```

迁移语义（migrateLegacyToProviders，全部钉死）：

- 时机：loadConfig 内 `readProvidersFile()===null` 时执行一次并 `writeProvidersFileAtomic` 落盘；已存在则直接读（幂等=presence check）。
- 占位判定（main.rs:25-28 不得迁成可用 profile）：`STRATA_BASE_URL==='http://127.0.0.1:1' || STRATA_API_KEY==='placeholder'` → 不产 profile（`placeholderSkipped=true`）；此时若 `INKFORGE_MOCK=1` 仍可 mock 演示。
- 本地 profile：合并值（文件压 env，DEC-2026-1112-02：`{...env, ...readSettingsFile()}`）STRATA_* 三键齐 → 产 `{ id:'p_'+randomUUID(), presetId:'strata', label:'Strata（迁移）', protocol:'anthropic', baseUrl, keyRef, model, overrides:{ contextWindow:524288, maxOutput:8192 } }`。
- cloud profile：INKFORGE_CLOUD_* 三键齐 → 产第二 profile（overrides `{ contextWindow:200000, maxOutput:8192 }`）；三键不全 → 忽略（同现行 loadConfig:255 条件）。
- roles：defaultProfileId=本地 profile id；overrides 空。configVersion=1。
- **Q3 豁免**：迁移不做同 baseUrl 多模型校验（兜底档不阻断启动；违规组合由用户下次经 API 保存时被 S1-C 校验拦截）。
- 写失败（目标不可写）：`writeError` 记录、返回内存态 file，不抛不阻断启动（logger 不可用=console.error）。
- 零 profile（env-only 且文件无值）：`profiles:[]`，LLM 路由 503（S1-B），设置路由可用。

config.ts 接线：

- envSchema：`STRATA_BASE_URL/API_KEY/MODEL` 与 `INKFORGE_CLOUD_*` 改 `.optional()`（删 min(1) 必填抛错路径）。
- loadConfig：`const pf = readProvidersFile() ?? migrateLegacyToProviders(env).file;` → `AppConfig.llm: ProvidersFile`；`providers`/`roles` 改由 `deriveLegacyProviders(pf, legacyLocalCloud)` 产出（兼容桥）：
  - `profiles.length===0` → local=占位 `{ name:'local', baseURL:'', apiKey:'', model:'', contextWindow:524288, maxOutput:8192, supportsJsonSchema:false }`，cloud=undefined，roles 六角色 `{provider:'local', model:''}`。
  - 非 0 → local=「defaultProfileId 解析 profile」投影（name:'local'）；cloud=首个与 default 不同的被引用 profile 投影（无则 undefined）；`roles[role].provider`：角色 override.profileId 存在且 ≠defaultProfileId → 'cloud'，否则 'local'；`roles[role].model`=角色解析 model。投影 ProviderConfig 挂 `thinking`（env INKFORGE_LLM_THINKING 沿用，Card-07 机制不动）。
- 旧键兼容：env STRATA_* 在 providers.json 存在后不再参与解析（文件压过 env 的新真值=providers.json；env 兜底仅活在迁移瞬间）。
- **S0 兼容红线**：resolveRole/pickProviderForRole/createAnthropicProvider 等 S0 消费面零改动通过（routing-e2e/queue/resolve 等既有测试零改动保持绿=兼容桥零破坏钉死）；S0-A 的 roles 区块（现 :267-278）被 deriveLegacyProviders 产出取代时，`config.roles` 形状不变（Record<RoleName,{provider,model}>）。

## 先红后绿回归测试

1. presets.test.ts：三预设逐字段断言（值=上表钉值）；`getPreset('nope')` 返回 custom。
2. providers-file.test.ts `迁移·正常双槽`：tmp 目录 INKFORGE_CONFIG_FILE+INKFORGE_PROVIDERS_FILE 指向 tmp；config.json 含 STRATA_*/CLOUD_* 全六键 → 迁移产 2 profile、roles.default=local、configVersion===1；旧 config.json 内容与 mtime 不变（旧只读不写钉死）。
3. `迁移·幂等`：跑两次 migrate，第二次 `migrated===false` 且 file 深相等。
4. `夹具①env-only`：config.json 缺失 + env STRATA_* → env 兜底档产 profile（C1）。
5. `夹具②cloud 部分填写`：仅 INKFORGE_CLOUD_BASE_URL → 只产本地 profile。
6. `夹具③首装占位`：`http://127.0.0.1:1`+`placeholder`+`mock`+`INKFORGE_MOCK=1` → `placeholderSkipped===true` 且 profiles===[]（main.rs:25-28 不得迁成可用 profile）。
7. `夹具④目标不可写`：providers 路径指向只读目录（fs.mkdirSync 后 chmod 0o444 或 Windows 下指向不存在的深层+只读父）→ `writeError` 非空、file 仍返回、进程不抛。
8. `回滚演练`：迁移后删除 providers.json 文件 → 重跑迁移产物与首次逐字段相等（新文件可删=回滚安全）；config.json 始终未被写。
9. `零 profile 可启动`：loadConfig（env 无 STRATA_*、无 config.json）不抛；`config.llm.profiles===[]`；`config.providers.local.baseURL===''`（index.ts:17 语义修正钉死）。
10. `派生兼容桥`：双 profile + roles default=local → `providers.local.model===local profile.model`、`providers.cloud!==undefined`、`roles.qc.model` 默认=local model；override {qc:{profileId:cloudId}} → `roles.qc.provider==='cloud'`。
11. `validateProvidersFile：defaultProfileId 指向不存在 id → throw ProvidersValidationError`；`overrides.profileId 不存在 → throw`。
12. `文件压过 env：providers.json 与 env STRATA_* 并存 → 解析取 providers.json`（DEC-2026-1112-02 新真值面钉死）。
13. `新文件与 config.json 同目录`：`path.dirname(providersFilePath())===path.dirname(configFilePath())`（权限不低于现 config.json 的等价断言）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/presets.test.ts test/llm/providers-file.test.ts test/config.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- `settings.ts` 零改动（configFilePath 复用既有 export）。
- 旧 config.json 全生命周期只读（迁移只读、无任何写路径）。
- 不新增 mock 文件开关；新文件权限=同目录落盘继承同 ACL。
- config.test.ts 改写 1 条既有断言（缺值抛错→可启动）+ 新增（基线只增不减，1121→1121+净增）。
- 单卡串行（无并行对）；`routes.ts`/`refine.ts`/worker/pipeline 文件集零触碰（S1-B 起才接）。
- Windows 注意：夹具④只读目录在 Windows 下 chmod 语义弱——按计划备选「指向不存在的深层+只读父」或等价不可写构造，测试内注明所用手法。

## 步骤

- [ ] 写 presets.test.ts 三预设断言，红（文件不存在）→ 建 presets.ts 变绿
- [ ] 写 providers-file.test.ts 用例 2/3/8/11（迁移主路径+幂等+回滚演练+校验），红 → 建 providers-file.ts（读写/校验/迁移），逐步变绿
- [ ] 补用例 4/5/6/7 四夹具，各自红→绿
- [ ] config.ts envSchema 改 optional + loadConfig 接线 + deriveLegacyProviders；写用例 9/10/12/13 红→绿
- [ ] 跑 test/config.test.ts：既有「缺值抛错」断言红 → 按 S1 语义改写（零 profile 可启动），其余全绿
- [ ] index.ts:17 注释更新；全量 `pnpm --filter @inkforge/server test` 绿（routing-e2e/queue/resolve 等既有测试零改动通过=兼容桥零破坏钉死；基线 1121 只增不减）
- [ ] commit（`feat(llm): profile 预设表 + providers.json 迁移（四夹具/幂等/回滚演练）+ 零 profile 可启动`）

## Interfaces

- Produces：`PROVIDER_PRESETS`/`getPreset`/`LlmProfile`/`ProvidersFile`/`validateProvidersFile`/`readProvidersFile`/`writeProvidersFileAtomic`/`migrateLegacyToProviders`/`deriveLegacyProviders`/`providersFilePath`（S1-B/S1-C/S2/S3 消费）；`AppConfig.llm`
- Consumes：`configFilePath`（settings.ts:18）、`pickProviderForRole` 语义（factory.ts，兼容桥保持其消费面不变）