# 卡 S4-O：createOpenAiProvider——/chat/completions + SSE 流式（S4 批次2）

> DEC-2026-1206-04 | S4 批次2（依赖 S4-R0 已落定 3a39ee6）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-O」节 +「关键设计钉值·openai.ts 协议映射」
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4-R0（retry.ts 导出 `isRedirectRejection` + 区间化 `isTransientStatus`，已落定 3a39ee6）。anthropic.ts:119 `readSse` 需导出——**export 关键字改动并入本卡**（零逻辑改动）。

**根因**：owner 拍板接入 OpenAI 协议端点（DEC-2026-1206-02 Q1），`factory.ts:21` 槽位无实现可分支。本卡产出 `createOpenAiProvider`，供 S4-F（factory/worker 双路径分派）与 S4-T（probe 层2）消费。

**改动文件**
- Create `apps/server/src/llm/openai.ts`
- Modify `apps/server/src/llm/anthropic.ts:119`（`async function* readSse` 前加 `export`，仅关键字，零逻辑改动）
- Create `apps/server/test/llm/openai.test.ts`

**导出签名**
```ts
/** OpenAI 兼容端点（DeepSeek/Ollama/SiliconFlow 等，DEC-2026-1206-02 Q1）。 */
export function createOpenAiProvider(cfg: ProviderConfig): LlmProvider
```
结构对齐 anthropic.ts：`rawRequest`（fetch+redirect:'error'）→ `complete`（withRetry+deltaSent+AbortSignal.any+错误归一）→ `consumeJson` / `consumeStream`（消费 readSse）。

**协议映射钉值**（对齐 anthropic.ts 形态，逐条钉死）
- 端点：`POST ${cfg.baseURL}/chat/completions`；头：`content-type: application/json` + `Authorization: Bearer ${cfg.apiKey}`；`redirect: 'error'`。
- 请求体：`{ model: req.model ?? cfg.model, messages: [{role:'system',content:system},{role:'user',content:user}], max_tokens: req.maxOutputTokens, temperature, top_p, stream: !!req.onDelta }`；流式追加 `stream_options: { include_usage: true }`（DeepSeek/SiliconFlow 支持末 chunk 带 usage；Ollama 忽略未知键——决策草拟点 D2：若实测某端点 400 则删该键，用例 4 已钉 usage 缺省不炸语义）。
- `cfg.thinking` 不注入（Anthropic 专属语义，openai 分支零消费）；`cfg.supportsJsonSchema` 不消费。
- 超时语义逐字沿 anthropic.ts:50：`AbortSignal.any([req.signal ?? AbortSignal.timeout(2 ** 30), AbortSignal.timeout(req.timeoutMs)])`。
- 重试骨架逐字沿 anthropic.ts:52-91：deltaSent 首增量跟踪、withRetry + isRetryable 序（Abort/Timeout→false；fast-fail 状态→false；非瞬态状态→false；fast-fail 网络→false；stream_interrupted→false；deltaSent→false；isRedirectRejection→false）。
- 非流式响应映射：`choices[0].message.content` → text；`usage.prompt_tokens/completion_tokens` → usage；`choices[0].finish_reason` → finishReason（**恒等透传**：OpenAI 原生 `length` 即管线 stitch 回路词汇 chapter.ts:131，不做 anthropic 式 `max_tokens→length` 映射）。
- 流式映射（消费 anthropic.ts readSse 导出）：`data: [DONE]` → break；`choices[0].delta.content` → text 追加 + onDelta；`choices[0].finish_reason` 非空 → finishReason；`usage` 键在场（含末 usage chunk，choices 可为空数组）→ 覆盖 usage；chunk 含 `error` 键 → `ProviderError('openai SSE error：'+截断, 'stream_interrupted')`（对齐 anthropic :159-161 语义）。
- HTTP 非 ok 映射沿 anthropic.ts:64-68：瞬态 → `ProviderError('openai http <status>', 'http_500', status)`；非瞬态 → `ProviderError('openai http <status>: <text 前200>', 'other', status)`。网络层沿 :89-91：`openai network error: <msg>（<cause.code|message>）`，kind 'network'。

**先红后绿回归测试**（沿 anthropic.test.ts 既有 `startServer` node:http stub 手法；SSE fixture 手写 `data: {...}\n\n` 帧）
1. `非流式 200 → text/usage/finishReason 映射正确`（fixture：choices[0].message.content + usage + finish_reason 'stop'）。
2. `非流式 finish_reason 'length' → 原样透传`（stitch 回路词汇钉死）。
3. `流式多 chunk + [DONE] → text 拼接、onDelta 逐段回调、usage 取自末 usage chunk`（fixture 含 `choices:[]` 纯 usage 帧）。
4. `流式无 usage 帧（端点不支持 include_usage）→ tokens 0 不炸、text 完整`。
5. `流式 error chunk → ProviderError kind 'stream_interrupted'，不重试`（请求计数===1）。
6. `流式首增量后连接中断 → 不重试 stream_interrupted`（deltaSent 语义对齐 anthropic）。
7. `429 → 重试 3 次`（计数===3）；`401 → 一次即抛`；`400 → 一次即抛 kind 'other' 带 status`。
8. `408 → 重试 3 次`（R0 扩容在 openai 路径生效）。
9. `302 redirect → 拒绝跟随一次即抛`（isRedirectRejection 复用钉死）。
10. `连接拒绝 → ProviderError kind 'network'，message 含 cause.code，不重试`。
11. `请求形状断言：捕获请求体——system/user 两消息、max_tokens=请求值、temperature/top_p 透传、stream 标志随 onDelta；捕获头——Authorization: Bearer ***、无 x-api-key；URL 为 ${baseURL}/chat/completions`。
12. `cfg.thinking 设置 → 请求体零 thinking 键`（Anthropic 专属不泄漏）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/openai.test.ts test/llm/anthropic.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：本卡 openai.ts 经 cfg.apiKey 取 key，不新增直读点（集合不超 5 处）
```

**约束**：openai.ts 经 `cfg.apiKey` 取 key（resolve 投影，**不直读 profile.keyRef**——约束15）；openai.ts 不消费 cfg.thinking/cfg.supportsJsonSchema；mock.ts 零触碰；anthropic.ts 仅 readSse 加 export 一处；usage 缺省=0 沿 mock 先例（mock.ts:163）；所有文案前缀 `openai `（routes /api/settings/test 类依赖 message 定位）；redirect:'error' 钉死（key 不跨源重放）；错误文案零回传 key。

**步骤**
- [ ] anthropic.ts:119 加 export + anthropic.test 全绿（哨兵）
- [ ] openai.test 用例 11/1 红（模块不存在）→ openai.ts 最小实现（rawRequest+consumeJson）→ 绿
- [ ] 用例 3/4/5/6 红 → consumeStream → 绿
- [ ] 用例 7/8/9/10 红（重试骨架接线 retry.ts）→ 绿
- [ ] 用例 2/12 绿；typecheck + lint 绿
- [ ] commit（`feat(llm): OpenAI 协议 provider（/chat/completions + SSE 流式），对齐 anthropic.ts 重试/流式语义`）

**Interfaces**
- Produces：`createOpenAiProvider`（S4-F/S4-T 消费）
- Consumes：retry.ts `withRetry/isTransientStatus/isFastFailStatus/isFastFailNetworkError/isRedirectRejection`（R0 Produces）；anthropic.ts `readSse`；types.ts `ProviderError/LlmProvider/CompletionRequest/CompletionResult`