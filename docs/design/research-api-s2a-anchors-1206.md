# API 重设计 S2-A 写卡前调研报告（HEAD dfb3ec2，2026-12-06）

> 只读调研卡产出（code-reader，主审转存）。基线 = HEAD dfb3ec2（S1 切片收口后）。
> 用途：S2-A 卡面（模型发现端点 GET /api/profiles/:id/models + discover.ts + UI「获取模型列表」）行号重锚与既有模式复用依据。

## 调研结论（逐问一句答案）

1. profiles 区块 = routes.ts:2285-2383（注释头 2285，五端点 2306/2316/2337/2364/2377，区块到 2383 结束、2384 是 registerRoutes 收尾）；插入点建议 = PUT /api/roles（2377-2383）之前、DELETE /api/profiles/:id（2364-2375）之后，即 GET /api/profiles/:id/models 放 2376 附近；404 前缀映射在 setNotFoundHandler routes.ts:150-156（仅 SPA 非 /api GET 回 index.html，其余统一 `Route ${method}:${url} not found`，无路径前缀白名单需改）。
2. ProviderError 定义于 apps/server/src/llm/types.ts:26-35，签名为 `constructor(message, public readonly kind: 'timeout'|'http_500'|'http_429'|'http_529'|'network'|'stream_interrupted'|'other', public readonly status?: number)`，从 './types' 具名导出，discover.ts 直接 import 即可（anthropic.ts:1 先例）。
3. anthropic.ts fetch 模式：fetch + headers `{content-type, x-api-key, anthropic-version}` + `signal` + `redirect:'error'`（:36-46），超时用 `AbortSignal.any([req.signal ?? AbortSignal.timeout(2**30), AbortSignal.timeout(req.timeoutMs)])`（:50），错误映射 :64-68（非瞬态→kind 'other'+status，瞬态→'http_500'）、网络层 :89-91（cause.code 并入 message，kind 'network'）；withRetry 挂点 = complete 内 :57-83——discover.ts 只要**不调用** withRetry 且不 import retry.ts 即天然隔离（withRetry 定义在 retry.ts:28，anthropic 仅 :2 import :57 调用，无全局副作用）。
4. profiles.test.ts fixture：beforeAll mkdtemp + INKFORGE_CONFIG_FILE/INKFORGE_PROVIDERS_FILE 指向 tmp（:25-32），buildApp({config, provider: createDefaultMockProvider(), db})，断言用 app.inject（postProfile helper :48），用例6 先例 :125-135；端点用例可沿 :48 inject 手法仿写。
5. ProfilesPanel.tsx：model 字段 input 在 :393-401（id=profile-model，draft.model 绑定）；编辑表单 `<form>` :301-484，提交/测试按钮区 :475-481（「获取模型列表」按钮建议插 :480 testConnection 按钮旁）；client.ts profiles 五方法 :354-362，req helper `async function req<T>(url, init?)` :147-154（getProfileModels 建议插 :362 putRoles 之后）。
6. SettingsPage.test.tsx stubFetchWithProfiles 在 :339-367（URL+method 双条件分路的 vi.fn，over 参数化 status），新端点 stub 在此追加分路即可。
7. 全仓 `/v1/models`、`'/models'`、`listModels`、`discover` 在 src+test 零命中——无既有实现，计划根因句成立；llm 目录 10 文件。
8. readSettingsFile = settings.ts:23-42（返回 `Record<string,string>`，容错返回 {}），STRATA_BASE_URL/STRATA_API_KEY/STRATA_MODEL 在 settingsSchema :8-10；注意 S1-C 后 PUT /api/settings 已 409 停用（profiles.test.ts:156-163），**取值从 providers.json profile（baseUrl/keyRef/model）更顺**——config.json STRATA_* 属迁移前遗留，新端点不应再依赖。
9. node:http stub 先例已有：test/llm/anthropic.test.ts:35-45 `startServer(handler)`（listen(0) 随机端口 + servers 数组 afterEach close，:28-33）；test/http/settings.test.ts:136/166 也有。计划测试节**非全新增**，可仿 anthropic.test.ts 手法。

## 涉及文件清单与证据

**apps/server/src/http/routes.ts**
- :150-156 setNotFoundHandler（404 前缀映射现状）
- :2285 注释头；:2286-2289 profileView；:2290-2304 mutateOrReply（notFound/referenced codeOverrides，starts 前缀匹配 'profile 不存在'/'该 profile'）
- 五端点：GET /api/profiles :2306；POST /api/profiles :2316；PUT /api/profiles/:id :2337；DELETE /api/profiles/:id :2364；PUT /api/roles :2377
- :2386 parseBody（zod 400 人话化）

**apps/server/src/llm/types.ts:26-35**
```ts
export class ProviderError extends Error {
  constructor(message, public readonly kind: 'timeout'|'http_500'|'http_429'|'http_529'|'network'|'stream_interrupted'|'other', public readonly status?: number)
```

**apps/server/src/llm/anthropic.ts**：:36-46 fetch(headers/redirect:'error'/signal)；:50 AbortSignal.any 双超时；:57-83 withRetry 挂点+retry 判定闭包；:66/:68 throw 'other'/'http_500'；:91 throw 'network'。retry.ts：:5 MAX_RETRIES=2、:9-15 isTransientStatus/isFastFailStatus、:28 withRetry。

**apps/server/test/http/profiles.test.ts**：:13-46 fixture（tmpdir+env 保存还原）；:48 postProfile inject helper；:125-135 用例6（PUT Q3 400 断言先例）；:147-153 用例8 configVersion 断言先例。

**apps/web/src/components/ProfilesPanel.tsx**：:393-401 model input；:301/:475-481 表单与按钮区；:174 提交时 model.trim；:238 testConnection 用 draft.model 传 /api/settings/test。

**apps/web/src/api/client.ts**：:147-154 req helper（!r.ok 抛 ApiError）；:157-162 ApiError(status/body)；:354-362 profiles 五方法（getProfiles/createProfile/updateProfile/deleteProfile/putRoles）。

**apps/web/src/pages/SettingsPage.test.tsx**：:35-48 stubFetch（双条件分路）；:339-367 stubFetchWithProfiles(over)。

**apps/server/src/settings.ts**：:8-10 STRATA_* schema 键；:23-42 readSettingsFile 签名。

**node:http stub 先例**：apps/server/test/llm/anthropic.test.ts:28-45；apps/server/test/http/settings.test.ts:136/:166。

**apps/server/src/llm/ 目录清单**：anthropic.ts、factory.ts、hash.ts、mock.ts、plainproto.ts、presets.ts、providers-file.ts、resolve.ts、retry.ts、types.ts。
**apps/server/test/llm/ 清单**：anthropic.test.ts、mock.test.ts、plainproto.test.ts、presets.test.ts、providers-file.test.ts、resolve.test.ts、retry.test.ts、routing-e2e.test.ts、routing.test.ts。

## 未找到项与已试搜索词
- `/v1/models`、`'/models'`、`listModels`、`discover`（glob `{apps,packages}/**/*.{ts,tsx}`）：零命中，符合预期。
- 未找到任何「discover/models 发现」既有实现或测试（同上搜索词覆盖 src+test）。

## 主审抽查命令建议
1. `rg -n "app\.(get|post|put|delete)\('/api/(profiles|roles)" apps/server/src/http/routes.ts`
2. `rg -n "class ProviderError" -A 9 apps/server/src/llm/types.ts`
3. `rg -n "withRetry|redirect: 'error'|AbortSignal.any" apps/server/src/llm/anthropic.ts`
4. `rg -n "stubFetchWithProfiles" apps/web/src/pages/SettingsPage.test.tsx`
5. `rg -n "/v1/models|listModels|discover" apps packages`（应零命中）