# 卡 S4-D：listModels 协议感知——openai 走 Bearer 头（S4 批次1）

> DEC-2026-1206-04 | S4 批次1（与 S4-R0/S4-P 并行，文件集互斥）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-D」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：无（批次 1，与 R0/P 并行；S4-T 消费其新签名）。

**根因**：`apps/server/src/llm/discover.ts:22-23` 硬编码 `x-api-key` + `anthropic-version` 头——OpenAI 兼容端点（DeepSeek/SiliconFlow）的 `/models` 要求 `Authorization: Bearer`，openai profile 的模型发现对鉴权端点恒 401（降级为「发现不出、手填」，对无鉴权 Ollama 碰巧可用）。响应解析（:45-51）已兼容 OpenAI `{data:[{id}]}` 形态，零改动。

**改动文件**
- Modify `apps/server/src/llm/discover.ts`（签名加 protocol 参数；头分支）
- Modify `apps/server/src/http/routes.ts:2386`（调用点传 `profile.protocol`）
- Modify `apps/server/test/llm/discover.test.ts`（头分支断言）
- Modify `apps/server/test/http/profiles.test.ts`（openai profile 发现端点用例）

**改法**（签名钉死）
```ts
// apps/server/src/llm/discover.ts
export async function listModels(
  prof: { baseUrl: string; keyRef: string },
  timeoutMs = 10000,
  protocol: LlmProtocol = 'anthropic', // 缺省 anthropic=既有调用方零破坏
): Promise<DiscoveredModels>
```
- 头分支：`protocol === 'openai' ? { 'content-type':'application/json', Authorization: \`Bearer ${prof.keyRef}\` } : { 'x-api-key': prof.keyRef, 'anthropic-version': '2023-06-01' }`；URL/redirect:'error'/超时/404/405 语义/解析全零改动。
- routes.ts:2386：`listModels({ baseUrl, keyRef }, 10000, profile.protocol)`（第二参显式传默认值保持可读）。
- 错误文案前缀：现 `anthropic network error:` 对 openai profile 误导，改协议无关 `models network error: ...`，discover.test 既有断言同步改写（允许，逐处注明）。
- probe.ts:26 调用（`listModels(prof, PROBE_TIMEOUT_MS)`）零改动（第三参缺省 anthropic，S4-T 卡内补传）。

**先红后绿回归测试**
1. `discover：openai 协议 → 请求头含 Authorization: Bearer k、不含 x-api-key/anthropic-version`——现状红（参数不存在）。
2. `discover：anthropic（缺省）→ 既有头形态`（既有用例保持绿）。
3. `discover：openai + {data:[{id}]} 响应 → models 解析正确`（解析器复用钉测）。
4. `profiles：POST openai profile → GET /api/profiles/:id/models → fixture 校验收到 Bearer 头`（沿既有 profiles.test fixture 手法）。
5. `discover：network 错误文案前缀 models network error`（既有断言改写，注明）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/discover.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：本卡 discover.ts:23 既有直读保留、不新增（集合不超 5 处）
```

**约束**：routes.ts 仅动 :2386 一行（**行区间避撞：S4-D 独 routes.ts:2386 一带，S4-G 独 :2135 一带，异批次无并行冲突**）；probe.ts 调用点留给 S4-T（本卡不碰 probe.ts）；key 只进请求头、错误文案零回传（既有约束）；discover.ts:23 既有 keyRef 直读保留、不新增直读点。

**步骤**
- [ ] discover.test 用例 1 红 → discover.ts 签名+头分支 → 绿
- [ ] 用例 3/5（含既有断言改写），跑绿
- [ ] profiles.test 用例 4 + routes.ts:2386 传协议，跑绿
- [ ] typecheck + lint 绿；commit（`feat(llm): listModels 协议感知（openai→Bearer），DeepSeek/SiliconFlow 模型发现打通`）

**Interfaces**
- Produces：`listModels(prof, timeoutMs?, protocol?)` 新签名（S4-T 消费）
- Consumes：presets.ts `LlmProtocol`（类型）