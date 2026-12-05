# 卡 S0-B：协议无关重试/错误分类层 + 流式失败语义 + redirect 策略

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S0-B（本卡为其提取，内容一致）；裁决 `docs/decision-log.md` DEC-2026-1206-02；底账 `docs/design/research-api-redesign-1206.md`。
> 行号基线：git `d6c4e96`（12-06 已核有效：d6c4e96..HEAD 仅 docs 提交，零代码漂移）。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 现终账 1077（以实测为准）；改写既有断言允许（本卡无），删除测试用例禁止。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关；`llm/mock.ts` 不触碰。
- 「堵死一律停」不动：queue.ts 停链语义零触碰（本卡本就不碰）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 12-06 亲跑 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。

## 根因

重试常量与退避埋在 anthropic.ts（协议专属文件），双协议无法复用；三个流式/安全缺陷——①流中断整次重发（首增量已下发还重试=文本重复）；②SSE error 事件被静默忽略（截断文本可当成功，critic 风险 #8）；③fetch 未设 redirect 策略（x-api-key 跨源重定向泄漏风险）。

## 改动文件

- Create `apps/server/src/llm/retry.ts`
- Modify `apps/server/src/llm/anthropic.ts`（:6-7 删本地常量；:35-44 fetch 加 redirect；:47-72 complete 循环重构；:119-143 consumeStream 处理 error 事件）
- Modify `apps/server/src/llm/types.ts:26-35`（ProviderError kind union 加 `'stream_interrupted'`）
- Modify `apps/server/test/llm/anthropic.test.ts`（新增用例）
- Create `apps/server/test/llm/retry.test.ts`

## 改法（签名钉死）

```ts
// apps/server/src/llm/retry.ts
export const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504, 529]); // 现值沿用=零行为变化
export const FAST_FAIL_STATUSES: ReadonlySet<number> = new Set([401, 403]);
export const MAX_RETRIES = 2;
export function isTransientStatus(status: number): boolean;
export function isFastFailStatus(status: number): boolean;
/** fetch 网络层错误且 cause.code ∈ {ECONNREFUSED, ECONNRESET, ENOTFOUND, ETIMEDOUT} → 连接拒绝类，快速失败 */
export function isFastFailNetworkError(e: unknown): boolean;
export function retryDelayMs(attempt: number): number; // 500 * 2**attempt + floor(random()*250)（现 anthropic.ts:68 逐字搬移）
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  isRetryable: (e: unknown) => boolean,
): Promise<T>; // attempt 0..MAX_RETRIES 共 3 次；!isRetryable(e) 直接抛；间隔 retryDelayMs(attempt)；耗尽抛最后错误
```

`anthropic.ts` 接线：

- `complete()` 循环改调 `withRetry`；`isRetryable` 回调 = `(e) => !(e instanceof ProviderError && isFastFailStatus(e.status!)) && !isFastFailNetworkError(e) && !(e instanceof ProviderError && e.kind === 'stream_interrupted')`。非 retryable 的 HTTP 状态（含 401/403）沿现状抛 `ProviderError(kind 'other', status)`（anthropic.ts:57-60 逻辑保留）。
- `rawRequest` fetch opts 增 `redirect: 'error'`（钉死：拒绝跟随，key 不跨源重放）。
- 流式首增量跟踪：`complete` 内 `let deltaSent = false`，onDelta 包装器置位；catch 中若 `deltaSent` 且非 AbortError/TimeoutError → throw `new ProviderError('流式首增量后失败，不自动重试', 'stream_interrupted')`。
- `consumeStream` 增分支：`evt.event === 'error'` → `throw new ProviderError('SSE error 事件：' + evt.data.slice(0, 200), 'stream_interrupted')`（现状被忽略=显式失败修正）。
- 超时语义不动：`AbortSignal.any([req.signal ?? AbortSignal.timeout(2**30), AbortSignal.timeout(req.timeoutMs)])`（anthropic.ts:48 逐字保留）。

## 先红后绿回归测试（沿 anthropic.test.ts 既有 `startServer` node:http stub 手法；retry.test.ts 用 vi.useFakeTimers 断言纯函数）

1. `retry：401 → 不重试，一次请求即抛`——server 计数 1 次 401，`expect(count).toBe(1)`，rejects ProviderError status 401。
2. `retry：403 → 不重试`（同式）。
3. `retry：连接拒绝（server 未启动端口）→ 不重试，ProviderError kind 'network'`——现状红（连接拒绝被重试 3 次）。
4. `retry：429/500/502/503/504/529 各 → 重试至 3 次后抛`——参数化断言 `count===3`。
5. `retryDelayMs：attempt0∈[500,750]、attempt1∈[1000,1250]`（fake timers + 区间断言）。
6. `流式：首个 delta 下发后连接中断 → 不重试，ProviderError kind 'stream_interrupted'`——server 发 1 个 delta 后 `res.destroy()`；断言请求计数 `===1`（现状红：整次重发 count===3）。
7. `流式：SSE error 事件 → 显式失败 kind 'stream_interrupted'`——events 注入 `event: error\ndata: {"type":"error","error":{"message":"overloaded"}}`；断言 reject 且 message 含 `overloaded`（现状红：静默吞掉返回空文本）。
8. `流式：首增量前失败（无 delta）→ 沿旧语义整次重试`——server 第 1 次连接即 destroy、第 2 次正常 SSE；断言成功且 count===2（重试保留性钉死）。
9. `非流式请求带 redirect:302 → fetch 拒绝跟随`——server 首响应 302 Location 指向自身；断言 reject 且请求计数===1。
10. `非流式 500×1→200：重试成功（既有用例 78-94 保持绿）`。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/retry.test.ts test/llm/anthropic.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- TRANSIENT_STATUSES 现值 {429,500,502,503,504,529} 逐字沿用（瞬态集变化的扩 408/全 5xx 留 S4 一并做，S0 零行为优先）。
- `llm/mock.ts` 不触碰；`ProviderError.kind` 新增 union 成员不破坏既有消费点（消费方均按 message/status 判定，无 switch on kind——typecheck 验证）。
- 改动文件清单封闭：只许动上节「改动文件」五文件。
- 并行注意：S0-A 同工作树并行中（文件集互斥）。禁触 S0-A 文件：`llm/resolve.ts`、`config.ts`、`test/llm/resolve.test.ts`。全量测试若红点全部落在上述 S0-A 文件=并行卡在飞，等 3 分钟重试一次，仍红则停报。
- git 提交只 add 本卡文件（禁 `git add -A`）；index.lock 竞争（并行卡同仓）等 5 秒重试。

## 步骤

- [ ] 写 `test/llm/retry.test.ts` 测试 5 + withRetry 驱动的计数用例，跑确认红（模块不存在）
- [ ] 建 `apps/server/src/llm/retry.ts` 最小实现，跑变绿
- [ ] 写 anthropic.test.ts 测试 1/2/3/4（fast-fail 与瞬态重试计数），跑确认红（现状连接拒绝重试 3 次）
- [ ] anthropic.ts:6-7 删本地常量、complete 循环接 withRetry + fast-fail 分类，跑变绿
- [ ] 写测试 6/7/8（流式语义），跑确认红
- [ ] consumeStream 加 error 事件分支 + deltaSent 不重试逻辑，跑变绿
- [ ] 写测试 9（redirect），跑确认红；fetch 加 `redirect:'error'`，跑变绿
- [ ] types.ts kind union 加 'stream_interrupted'；`pnpm --filter @inkforge/server typecheck` 过
- [ ] 全量 `pnpm --filter @inkforge/server test` 绿（1077+新增全绿，只增不减，以实测为准）；commit（`refactor(llm): 协议无关重试层 + 流式失败语义修正 + redirect 策略钉死`）

## Interfaces

- Produces：`withRetry` / `isTransientStatus` / `isFastFailStatus` / `isFastFailNetworkError` / `retryDelayMs`（S4 openai.ts 消费）；ProviderError kind `'stream_interrupted'`
- Consumes：无（自足）