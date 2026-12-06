# 卡 S2-A：模型发现端点 GET /api/profiles/:id/models + discover.ts + UI「获取模型列表」

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S2-A（:739-796，本卡为其提取；**计划文与卡面冲突处以本卡为准**，裁决见下）；裁决 DEC-2026-1206-02；锚点调研 `docs/design/research-api-s2a-anchors-1206.md`（HEAD dfb3ec2）。
> **前置：S1 切片收口（HEAD dfb3ec2；基线 server 1164/126、web 289 全绿，主审实测）。**
> **行号重锚：语义锚点为主、行号为辅；实读发现行号漂移即按锚点（符号名/注释/相邻代码）定位并在报告注明，勿硬套。**

## 计划文不一致与补充裁决（主审，执行者照本卡执行勿回翻计划纠结）

- **D1''**：计划改动文件清单漏 `client.ts`（getProfileModels 方法唯一消费面）与 `SettingsPage.test.tsx`（web 用例载体——ProfilesPanel 无独立测试文件）；本卡钉全封闭清单 **7 文件**。
- **D2''（探针取值源+脱敏）**：owner 环境 providers.json 尚未生成（S1-A 后 app 未重启）——实机探针取值从 **config.json STRATA_***（readSettingsFile 只读）；若 ~/.inkforge/providers.json 已存在则用迁移 profile 的 baseUrl/keyRef。**探针输出贴 commit 正文必须脱敏：只含状态码+响应结构/模型名列表，密钥值零出现**（命令经 env 间接引用密钥，勿命令行明文回显）。
- **D3''**：discover.ts **零 import retry.ts/withRetry**——探针一次性语义（超时/网络错→ProviderError network，不重试）；调研实证 anthropic 仅 complete 内调用 withRetry、无全局副作用，不调用=天然隔离。
- **D4''（key 安全）**：listModels 收 keyRef——日志零打印、响应零回传（只回 models 列表）、commit 正文零出现（探针脱敏 D2''）；端点 502 错误文案不含 key。
- **D5''（端点数据源）**：GET /api/profiles/:id/models 从 **providers.json profile**（readProvidersFile）解析 baseUrl/keyRef——config.json STRATA_* 属迁移前遗留，端点不得依赖（调研 8）；profile 不存在 404 文案沿 mutateOrReply 前缀族「profile 不存在：${id}」。
- **D6''（补集审计，L-20261206-01 应用）**：全卡增量式（新端点/新文件/新按钮/新 stub 分路），全仓 grep `/v1/models|listModels|discover` 零命中——无既有测试钉改动面；唯一注意面=SettingsPage.test.tsx `stubFetchWithProfiles`（:339-367）追加分路勿破既有分路（用例净增不减）。
- **D7''（新建态按钮语义，计划未钉边）**：端点契约取 :id——新建态（draft.id=null）profile 未落 providers.json，按钮不可用；钉：**新建态显示提示文案「保存 profile 后可编辑获取模型列表」，编辑态（draft.id 非空）按钮可用**。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server **1164**（126 文件）、web **289**（主审 S1 收口实测）；删除测试用例禁止。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。
- key 安全：D2''/D4'' 三面零明文（日志/响应/commit 正文）。

## 根因

全仓 `/v1/models` 零命中（调研实证），模型名纯手填易错；SubTrans 参考要点 7（在线模型发现）。Strata 端点是否提供 `/v1/models` 需实机探针——不支持则端点回 `supported:false`，UI 回退手填。

## 改动文件（封闭清单，7 文件）

- Create `apps/server/src/llm/discover.ts`
- Modify `apps/server/src/http/routes.ts`（profiles 区块 :2285-2383 内插入端点，建议 PUT /api/roles :2377 之前）
- Create `apps/server/test/llm/discover.test.ts`（node:http stub 沿 anthropic.test.ts:28-45 startServer 先例）
- Modify `apps/server/test/http/profiles.test.ts`（端点用例 6，沿 :48 inject 手法）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（「获取模型列表」按钮+下拉/手填回退；model input :393-401、按钮区 :475-481 现值锚）
- Modify `apps/web/src/api/client.ts`（getProfileModels 方法，:362 putRoles 后追加，沿 req helper :147-154）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（web 用例；stubFetchWithProfiles :339-367 追加分路）

## 改法（签名钉死，计划 :750-765 原文）

```ts
// apps/server/src/llm/discover.ts
import { ProviderError } from './types'; // types.ts:26-35：kind 含 'other'/'network'，status 可选
export interface DiscoveredModels { supported: boolean; models: string[]; }
export async function listModels(
  prof: { baseUrl: string; keyRef: string },
  timeoutMs = 10000,
): Promise<DiscoveredModels>;
```

listModels 语义（逐条钉死）：
- URL 拼接：`${baseUrl.trim().replace(/\/+$/,'')}/models`（baseUrl 含 /v1 时拼成 /v1/models ✓）。
- 请求：GET，headers `{ 'x-api-key': keyRef, 'anthropic-version': '2023-06-01' }`，`AbortSignal.timeout(timeoutMs)`，`redirect:'error'`（anthropic.ts:36-50 模式参考；D3''：零 retry import）。
- 2xx：解析 `{ data: Array<{ id: string }> }`（Anthropic 形态）或裸 `string[]`（兼容形态）→ `{ supported:true, models }`；2xx 解析不出 → `{ supported:true, models: [] }`。
- 上游 404/405 → `{ supported:false, models: [] }`（端点不存在=回退手填）。
- 401/403 → `throw ProviderError(message, 'other', status)`（key 错≠不支持，透传端点回 502）；message 形态沿 anthropic.ts 先例（用例 4 钉子串 'anthropic http 401'）。
- 超时/网络错误 → `throw ProviderError(message, 'network')`（cause.code 并入 message 沿 anthropic.ts:89-91 先例）。

端点（routes.ts profiles 区块内）：
```
GET /api/profiles/:id/models
  → providers.json 无此 id（D5''）→ 404 { error:'profile 不存在：${id}' }
  → listModels 成功 → 200 DiscoveredModels
  → ProviderError → 502 { error }（文案不含 key，D4''）
```
只读端点：不经 mutateProvidersFile（零写）；profile 解析=readProvidersFile() ?? emptyProvidersFile() → find(id)。

UI（D7'' 钉死）：
- client.ts：`getProfileModels(id): Promise<DiscoveredModels>`（GET /api/profiles/${id}/models）。
- ProfilesPanel：**编辑态**（draft.id 非空）model 字段旁「获取模型列表」按钮（建议 :480 testConnection 旁）；点击→getProfileModels→成功且 models 非空→model 字段换下拉选择（options=列表）；`supported:false` 或空列表→行内提示「该端点不支持模型发现，请手动填写」（手填保留）。**新建态**（draft.id=null）→提示文案「保存 profile 后可编辑获取模型列表」，按钮不可用。
- 获取中态：按钮 loading（沿 saving aria-busy 惯例）；失败（502 等）→formError 行显示服务端 error 原文。

## 先红后绿回归测试

计划用例 1-6（node:http stub，anthropic.test.ts:28-45 startServer 先例）+ 主审补充：
1. `Anthropic 形态 {data:[{id:'m1'},{id:'m2'}]} → { supported:true, models:['m1','m2'] }`。
2. `裸数组形态 ['a','b'] → 同上`。
3. `上游 404 → { supported:false, models:[] }`。
4. `上游 401 → 端点 502 且错误含 'anthropic http 401'`（profiles.test.ts inject 层）。
5. `上游 5s 不响应 + timeoutMs=200 → ProviderError kind 'network'`（短超时可控）。
6. `端点：profile 不存在 → 404 文案「profile 不存在：」；stub server captured headers 断言 x-api-key 在场且 redirect:'error' 行为（3xx 不跟随）`。
7. `探针记录（施工步骤非自动测试，D2''）：对配置的 Strata 实机探针（取值源 config.json STRATA_* 或已存在 providers.json profile）——结果两种皆过：有列表→UI 下拉可用；404→手填提示可用；输出脱敏（状态码+结构/模型名）贴 commit 正文`。
8. （主审补）web 用例：stubFetchWithProfiles 加分路 supported:false → 编辑态点「获取模型列表」→ 行内提示「该端点不支持模型发现，请手动填写」；成功分支（models 非空）→ model 字段变下拉（可选加，净增）。
9. （主审补）新建态：draft.id=null → 提示「保存 profile 后可编辑获取模型列表」在场（D7''）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/discover.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
```

（后两条主审补充——静态检查完整性，计划原文列 5 条。）

## 约束

- timeoutMs 缺省 10000（探活语义；真测长超时归 S2-B 分开设——计划 :786）。
- 不发 GET 以外请求（计划 :786）。
- retry.ts/withRetry 零 import（D3''）；端点零依赖 config.json STRATA_*（D5''）。
- key 三面零明文（D2''/D4''）。
- web 变更属 GUI：提交信息注明「GUI 未验证（按钮面延 S2 切片收口 owner 实测）」（沿 09d389c 先例+11-24 分工令）；web 卡级链（test/typecheck/build）必绿。
- 基线 server 1164/126、web 289 只增不减；stubFetchWithProfiles 追加分路勿破既有分路（D6''）。
- 探针为只读 GET，对 owner 端点零配置改动；探针毕确认无残留进程。

## 步骤

- [ ] discover.test.ts 写用例 1/2/3/4/5，红（模块不存在）→ discover.ts 实现，绿
- [ ] profiles.test.ts 端点用例 6/4 红 → routes.ts 挂端点（profiles 区块 :2377 前），绿
- [ ] client.ts getProfileModels + ProfilesPanel 按钮/下拉/手填回退（D7'' 新建态提示）；SettingsPage.test.tsx 用例 8/9 红→绿
- [ ] Strata 实机探针（D2'' 取值源+脱敏），输出贴 commit 正文
- [ ] 全量双包测试绿（server 1164+/web 289+ 只增不减）+ typecheck/build/lint；commit（`feat(llm): 模型发现端点 /api/profiles/:id/models（Anthropic 路由，不支持回退手填）`）

## Interfaces

- Consumes：S1-C profiles 区块与 helpers（profileView/mutateOrReply 模式）、ProviderError（types.ts:26-35）、readProvidersFile（S1-A）、stub 先例（anthropic.test.ts:28-45）
- Produces：`listModels(prof, timeoutMs?)`/`DiscoveredModels`（**S2-B 探活层复用**——计划 :796）；`getProfileModels` client 方法（S3-B/UI 消费）；端点契约 GET /api/profiles/:id/models（200 DiscoveredModels / 404 / 502）