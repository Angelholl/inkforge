# API 重设计 S1-B 锚点调研报告（HEAD e038107，2026-12-06）

> 只读调研卡产出（code-reader，主审转存）。基线 = 当前 HEAD e038107。
> 用途：S1-B 卡面（resolveRole 接 profile + temperature/topP/timeoutMs 收编 + openai 槽位显式报错 + LLM 路由 503）行号重锚依据。
> **主审抽查注记**：§3a 汇总行计数与表体有出入（「resolveRole 10 处」表体列 8；「createRoleProvider 13 处…共 14」）——卡面以 grep 自查令为准、本表为辅。

## 调研结论（逐问一句答案）

1. `resolve.ts`：RoleResolution 4 字段 + resolveRole 单函数，S1-B「接 profile」只需改此文件接口与返回体。
2. `factory.ts`：pickProviderForRole + createRoleProvider 两函数，mock 分支在 :18；openai 槽位报错落点在 pickProviderForRole 的 cloud 分支同型处。
3a. routes.ts 中 resolveRole 10 处、createRoleProvider 13 处，映射见下表；仅 refine(:436-444)、imitation(:1448-1453)、fusion-gate(:1704-1731)、summarize(:1876-1891) 包 try/catch。
3b. routes.ts 内 temperature/topP 硬编码 9 组（含 body 透传 1 处）。
3c. timeoutMs 硬编码 5 处（180000×2、600000、120000、10000），估算式 1 处。
3d. `llmGuard` / 503 helper：**不存在**，已确认。
3e. registerRoutes 签名在 `routes.ts:132`，helper 插入点建议 :133 之后（解构行后）。
4. chapter.ts temperature/topP/timeoutMs 3 组：draft :425-431、triage(qc) :572-575、rewrite :698-701。
5. summarize :71-74、quality/l1 :47-50、refine（`src/refine.ts`）:54-57——refine 旧 :54-55 行号恰好未漂移。
6. config.timeouts 是 `Record<Exclude<StepName,'finalize'>, number>`（:111），默认值 :321；roles 区块 :96/277-300，`llm: ProvidersFile` :98。
7. pickBudgetProfile 消费链 4 处全部吃 **resolveRole 结果的 contextWindow**（chapter.ts ×4、quality/l1.ts:31、contract/collect.ts:51-52），S1-B 用例 4 前提已满足。
8. 测试基建齐备：resolve/routing/chapter/api 测试形态见下；502 错误断言可仿 `settings-import.test.ts:455`。
9. 全仓 temperature 出现点 20+ 处，分类清单见下（分析器 7 文件不在本批）。
10. retry 层在 `src/llm/retry.ts`：**503 在 TRANSIENT_STATUSES 内（:3），被 isTransientStatus 视为瞬态会重试**——S1-B 503 guard 须绕开/区别于 provider 层重试语义。

## 1. `apps/server/src/llm/resolve.ts`（全文 22 行）

```ts
// resolve.ts:4-22
export interface RoleResolution {
  provider: ProviderConfig; // 解析后的槽位（local 或 cloud）
  model: string;            // = provider.model（bug① 修正：不再恒取 local.model）
  contextWindow: number;    // = provider.contextWindow
  maxOutput: number; // = provider.maxOutput
  label: string;            // S0 = provider.name（'local'|'cloud'）；S1-B 升级 `${profileId}:${model}`
}
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution {
  const provider = pickProviderForRole(config, role);
  return { provider, model: provider.model, contextWindow: provider.contextWindow, maxOutput: provider.maxOutput, label: provider.name };
}
```
export 共 2 个：`RoleResolution`（:4）、`resolveRole`（:13）。文件无 profile/temperature 字段——S1-B 扩展点即此。

## 2. `apps/server/src/llm/factory.ts`（全文 20 行）

- `pickProviderForRole(config, role): ProviderConfig` :7-14——roles[role].provider 路由，指 cloud 未配置抛 `role X 指向 cloud 但未配置 INKFORGE_CLOUD_*`（:10）。
- `createRoleProvider(config, role): LlmProvider` :17-20——mock 分支在 :18（`if (config.mock) return createDefaultMockProvider();`），否则 `createAnthropicProvider(pickProviderForRole(config, role))`。无 openai provider 分支——S1-B openai 槽位显式报错落点即此函数。

## 3. `apps/server/src/http/routes.ts`

### 3a. resolveRole / createRoleProvider 调用点映射（计划旧行 -> 现值）

| 计划旧行 | 现行 | 内容 | 所在端点 | try/catch |
|---|---|---|---|---|
| :208 | 209 | `createRoleProvider(config,'planner')` | POST /api/books/:bookId/characters/instantiate (:200) | 否 |
| :387 | 388 | `createRoleProvider(config,'planner')` | POST /api/settings-import/apply 的文风节分支 (:289) | 是（:387-410，catch 只 push warnings） |
| :434 | 435 | `createRoleProvider(config,'refiner')` | POST /api/settings-import/refine (:430) | 是（:436-444，catch 502） |
| :437 | 438 | `resolveRole(config,'refiner').provider` | 同上 | 同上 |
| :530 | 531 | `createRoleProvider(config,'planner')` | POST /api/books/:bookId/blueprint-suggest/batch (:523) | 否 |
| :583 | 581 | `resolveRole(config,'planner')` | POST /api/books/:bookId/description-suggest (:544) | 否 |
| :583b | 585 | `createRoleProvider(config,'planner')` | 同上 | 否 |
| :656 | 655 | `resolveRole(config,'planner')` | suggestBlueprintCore（被 :504 blueprint-suggest 与 batch 复用） | 否 |
| :656b | 659 | `createRoleProvider(config,'planner')` | 同上 | 否 |
| :757 | 752 | `resolveRole(config,'planner')` | POST /api/books/:bookId/outline-suggest (:732) | 否 |
| :757b | 761 | `createRoleProvider(config,'planner')` | 同上 | 否 |
| :818 | 814 | `resolveRole(config,'planner')` | POST /api/books/:bookId/outline-tree-suggest (:788) | 否 |
| :818b | 823 | `createRoleProvider(config,'planner')` | 同上 | 否 |
| :877 | 882 | `resolveRole(config,'planner')` | POST /api/books/:bookId/outline-check (:862) | 否 |
| :877b | 883 | `createRoleProvider(config,'planner')` | 同上 | 否 |
| :1376 | 1382 | `createRoleProvider(config,'summarizer')` | POST /api/style-profiles/distill (:1371) | 否（async void job） |
| :1409 | 1415 | `createRoleProvider(config,'summarizer')` | POST /api/style-profiles/:id/redistill (:1405) | 否 |
| :1441 | 1447+1449 | `createRoleProvider(config,'summarizer')` + `resolveRole(config,'summarizer').provider` | POST /api/imitation-profiles/analyze (:1439) | 是（:1448-1453，catch 502） |
| :1696 | 1702 | `resolveRole(config,'planner')` | POST /api/books/:bookId/fusion-gate/analyze (:1614) | 是（:1704-1731，catch 降级 degraded:true，不 502） |
| :1696b | 1703 | `createRoleProvider(config,'planner')` | 同上 | 同上 |
| :1868 | 1875 | `createRoleProvider(config,'summarizer')` | POST /api/books/:bookId/chapters/:chapterNo/summarize (:1864) | 是（:1876-1891，catch 502） |

汇总（主审 grep 复核实证）：resolveRole grep=8 处（:438,581,655,752,814,882,1449,1702，表体准确，原汇总行「10 处」系笔误）；createRoleProvider grep=16 命中=14 调用点（:209,388,435,531,585,659,761,823,883,1382,1415,1447,1703,1875，表体准确）+2 注释行（:123/:126 RouteState JSDoc，非调用点）。全部调用点为 `state.<role>Provider ?? createRoleProvider(...)` 注入缝形态。

### 3b. routes.ts temperature/topP 现值

| 行 | 值 | 端点 |
|---|---|---|
| 589-590 | 0.3 / 0.9 | description-suggest |
| 663-664 | 0.3 / 0.9 | suggestBlueprintCore（baseReq） |
| 765-766 | 0.3 / 0.9 | outline-suggest |
| 827-828 | 0.3 / 0.9 | outline-tree-suggest |
| 887-888 | 0.2 / 0.9 | outline-check |
| 1384 | `body.temperature` 透传 | style-profiles/distill |
| 1709-1710 | 0.3 / 0.9 | fusion-gate/analyze |
| 2086-2087 | 0.7 / 0.9 | versions/:id/rewrite-selection（注意：此处仍直读 `config.providers.local`，未走 resolveRole，:2082/2088/2097） |
| 2190-2191 | 0 / 1 | settings/test 连接测试 |

### 3c. routes.ts timeoutMs 现值（计划旧 590/663/1705 -> 现）

| 计划旧 | 现行 | 值 | 端点 |
|---|---|---|---|
| :590 | 592 | 180000 | description-suggest |
| :663 | 666 | 180000 | suggestBlueprintCore |
| — | 768 | `estimateRequestTimeoutMs(outputBudget, 600_000)` | outline-suggest（估算式，非硬编码） |
| — | 830 | 600000 | outline-tree-suggest |
| — | 890 | `config.timeouts.summarize` | outline-check |
| :1705 | 1712 | 120000 | fusion-gate/analyze |
| — | 2089 | `config.timeouts.rewrite` | rewrite-selection |
| — | 2193 | 10000 | settings/test |

### 3d. llmGuard / 503 helper
不存在。已试搜索词：`llmGuard`、`503`（src 内仅 retry.ts TRANSIENT_STATUSES 出现 503）、`ServiceUnavailable`、`reply.code(503)`——routes.ts 无任何 503 响应。

### 3e. registerRoutes
`routes.ts:132` `export async function registerRoutes(app: FastifyInstance, state: RouteState): Promise<void>`；:133 解构 `const { db, config, provider, bus, runAborts } = state;`；首个路由 :153。RouteState 接口 :119-130（含 plannerProvider/summarizerProvider/refinerProvider 三注入缝）。helper 插入点建议 :134-151 之间。

## 4. `apps/server/src/pipeline/chapter.ts`

| 行 | 值 | 语义 |
|---|---|---|
| 425-426 + 431 | temperature 0.9 / topP 0.9 / `config.timeouts.draft` | draftComplete（draft 步，:421 起的闭包，含 stitch/expand 复用） |
| 572-573 + 575 | 0.2 / 0.9 / `config.timeouts.qc` | L5 分诊 triage（qc 角色单调用，旧计划 :567-568 即此） |
| 698-699 + 701 | 0.7 / 0.9 / `config.timeouts.rewrite` | rewriteComplete（rewrite 步） |

计划旧 :420-421(draft)/567-568(triage qc)/693-694(rewrite) -> 现 425/431、572/575、698/701。管线级角色解析在 :160-161（`resolveRole(config,'drafter'/'rewriter')`）。

## 5. 其余消费点现值

- `apps/server/src/pipeline/summarize.ts:71-74`：temperature 0.3 / topP 0.9 / maxOutput=`resolveRole(config,'summarizer').maxOutput` / `config.timeouts.summarize`（行号未漂移，旧 :70-71 -> 现 :71-72）。
- `apps/server/src/quality/l1.ts:47-50`：0.2 / 0.9 / qcCap.maxOutput / `config.timeouts.qc`；:30-31 `qcCap=resolveRole(config,'qc')`、`profile=pickBudgetProfile(qcCap.contextWindow)`。注意实际路径是 `src/quality/l1.ts` 不是 `src/pipeline/l1.ts`。
- `apps/server/src/refine.ts:54-57`：0.3 / 0.9 / `config.timeouts.refine`；实际路径 `src/refine.ts`（非 src/llm/refine.ts）。

## 6. `apps/server/src/config.ts`

- `timeouts: Record<Exclude<StepName,'finalize'>, number>` :111；默认值 :321 `{ draft: 3600000, qc: 900000, rewrite: 3600000, summarize: 1200000, refine: 180000 }`。
- `roles: Record<RoleName, { provider: 'local'|'cloud'; model: string }>` :96；兼容桥构造 :277-300（文件 override 优先，回落 INKFORGE_ROLE_* env）。
- `llm: ProvidersFile` :98（S1-A profile 真值源）；`mock: boolean` :94。
- `pickBudgetProfile` :242-243：`contextWindow <= 8192 ? 'draft8k' : 'draft'`。

## 7. pickBudgetProfile 消费链（S1-B 用例 4 核对）

全部消费点吃的都是 **resolveRole 解析后的 contextWindow**，非 config.providers 直读：

- `chapter.ts:316` `pickBudgetProfile(drafterCap.contextWindow) === 'draft'`（guidanceActive）
- `chapter.ts:334`（compactActive）、`:371`（useDigest）、`:470`（supplyShadow）
- `chapter.ts:686` `pickBudgetProfile(rewriterCap.contextWindow) === 'draft8k'`（memShadow）
- `quality/l1.ts:31` `pickBudgetProfile(qcCap.contextWindow)`，:32 选 `config.budgets.qc8k : config.budgets.qc`
- `contract/collect.ts:51-52`：`config.roles ? resolveRole(config,'drafter').contextWindow : config.providers.local.contextWindow`（手工 config 无 roles 时回落 local——测试 fixture 注意点）

结论：「8k 档 profile -> draft8k 预算」用例可直接复用 l1.ts 先例；唯一陷阱是 collect.ts:51 的 roles 缺省回落分支。

## 8. 测试基建

### 8a. `apps/server/test/llm/resolve.test.ts`（62 行）
用例 6 个：全 local 逐字段相等 / 角色指 cloud 未配置抛错 / label 恒 local|cloud 二值 / INKFORGE_ROLE_QC=cloud 取 cloud 槽 / roles[role].model 自洽 / cloud 槽能力 200000+8192。
fixture 手法：**`loadConfig(BASE)` 直接传 env 对象**（`BASE={STRATA_BASE_URL,STRATA_API_KEY,STRATA_MODEL}`，cloud 三 env：`INKFORGE_CLOUD_BASE_URL/API_KEY/MODEL`，角色路由 `INKFORGE_ROLE_QC:'cloud'`）——不手工构造 AppConfig。

### 8b. `apps/server/test/llm/routing.test.ts`（47 行）
两个 describe：`pickProviderForRole` 4 用例（默认全 local / qc->cloud / 未配置抛错 / supportsJsonSchema=false 走 plain）、`createRoleProvider` 1 用例（mock=1 走默认 mock）。**尚无 openai provider 相关用例**——S1-B openai 槽位报错用例需新增。

### 8c. `apps/server/test/http/api.test.ts`
手法：`app = await buildApp({ config, provider: createDefaultMockProvider(), inlineQueue: true })` + `app.inject({ method, url, payload })`（:15-26）。buildApp 选项见 `src/app.ts:12-24`（含三角色注入缝 plannerProvider/summarizerProvider/refinerProvider）。
api.test.ts 本身无 502/503 断言；可仿先例：`settings-import.test.ts:455`「provider error -> 502 可读 error，不降级不写库」（mock provider 注入抛错 -> 断言 statusCode 502）；description-suggest.test.ts:157 亦同型。503 无先例。

### 8d. `apps/server/test/pipeline/chapter.test.ts`
- config fixture：`loadConfig({ STRATA_BASE_URL, STRATA_API_KEY, STRATA_MODEL })`（:31-35）。
- 捕获手法：`capturing(inner)` 包装 provider（:18-29），在 `complete(req)` 入口 push `{ step, system, user }` 后委托 inner——**现捕获字段不含 temperature/timeoutMs**，S1-B 断言收编值需扩展该包装器捕获字段。
- mock 注入：`createDefaultMockProvider()` / `createMockProvider({ draft: {...}, qc: {...}, rewrite: { sequence: [...] }, summarize: {...} })`（自 `src/llm/mock`）；管线注入走 `runChapterPipeline({ db, provider, config, emit }, {...})`，角色级注入走 `deps.providers`（chapter.ts:172 `roleProvider` 缝）。

## 9. 全仓 `temperature` 出现点分类（apps/server/src）

消费点（S1-B 本批收编对象）：
- routes.ts :589,663,765,827,887,1384,1709,2086,2190（见 3b）
- chapter.ts :425,572,698；summarize.ts :71；quality/l1.ts :47；refine.ts :54
- pipeline/polish.ts :101（temperature 0.5 / topP 0.9 / `config.timeouts.rewrite` :104）——polish 在计划「19 调用点」内与否请卡面自核，属消费点。

分析器（不在本批，不动）：
- `src/plot.ts:32-35`（0.3/0.9/900000）
- `src/spectrum.ts:66-69`（0.3/0.9/900000）
- `src/worldview.ts:34-37`（0.3/0.9/900000）
- `src/imitation.ts:48-54`（baseReq 缺省 900000；:51-52 0.3/0.9）
- `src/style/analysis.ts:50-53`（`input.temperature ?? 0.3`/0.9/900000）
- `src/style/distill-job.ts:98`（`input.temperature` 透传，无 topP/timeoutMs 键）
- `src/http/character-instantiate.ts:78-81`（0.3/0.9/900000）

类型/协议面（不动）：
- `llm/types.ts:7-10`（CompletionRequest 字段）、`llm/presets.ts:11-13`、`llm/providers-file.ts:44-46`（zod optional）、`http/schemas.ts:137`、`llm/anthropic.ts:24-25`（透传 anthropic API，top_p 命名）。

## 10. S0-B 重试层与 503 交互

重试层在 `apps/server/src/llm/retry.ts`（无 client.ts）：
- :3 `TRANSIENT_STATUSES = new Set([429, 500, 502, 503, 504, 529])`——**503 是瞬态，isTransientStatus(:9-11) 返回 true**。
- `anthropic.ts:64/77`：provider 层遇 503 会走 withRetry（MAX_RETRIES=2，共 3 次，:27-43）。

S1-B 503 路由 guard 交互核对结论：provider 对上游 503 会先重试 3 次才抛；若 S1-B 语义是「openai 槽位/未配置 -> 立即 503」，该 503 是本地合成响应不经过 provider 层，无冲突；但若 guard 拦「provider 报 503」，须注意报错前已经历 3 次重试（含 500ms/1s 退避）。

## 未找到项与已试搜索词

- `llmGuard`、503 helper：未找到（搜索词：`llmGuard`, `503`, `ServiceUnavailable`, `reply.code(503)`）。
- `apps/server/src/llm/client.ts`：不存在，重试层实际在 `apps/server/src/llm/retry.ts`。
- `src/pipeline/l1.ts`、`src/llm/refine.ts`：不存在；实际路径 `src/quality/l1.ts`、`src/refine.ts`。

## 建议主审抽查命令

```
grep -n "resolveRole(" apps/server/src/http/routes.ts
grep -n "createRoleProvider(" apps/server/src/http/routes.ts
grep -n "timeoutMs" apps/server/src/http/routes.ts apps/server/src/pipeline/chapter.ts
grep -rn "temperature:" apps/server/src --include="*.ts" | grep -v test
grep -n "TRANSIENT_STATUSES" apps/server/src/llm/retry.ts
```