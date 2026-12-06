# 卡 S4-R0：retry 层挂账并入——isRedirectRejection 下沉 + 瞬态集扩容（S4 批次1）

> DEC-2026-1206-04 | S4 批次1（与 S4-P/S4-D 并行，文件集互斥）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-R0」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：无（批次 1，与 P/D 并行）。

**根因**：①`isRedirectRejection` 是 `apps/server/src/llm/anthropic.ts:11-14` 私有函数，openai.ts（S4-O）无法复用——协议无关的 fetch 安全语义埋在协议专属文件，与 S0-B 建 retry 层的动机同源；②瞬态集 `{429,500,502,503,504,529}`（retry.ts:3 TRANSIENT_STATUSES）漏 408 与其余 5xx（505/507/520 级网关错被当永久失败立抛），旧计划 :221 明写「瞬态集变化的扩 408/全 5xx 留 S4 一并做」。undici 匹配复查**已结案**：decision-critic 于 Node v24.21.0 实测 `redirect:'error'` 抛 `TypeError('fetch failed')`、`cause.message==='unexpected redirect'`、无 cause.code——anthropic.ts:12-14 现匹配有效，本卡只做下沉 + 哨兵单测钉死契约。

**改动文件**
- Modify `apps/server/src/llm/retry.ts`（isRedirectRejection 迁入导出；isTransientStatus 区间化；删 TRANSIENT_STATUSES 常量）
- Modify `apps/server/src/llm/anthropic.ts`（删私有 isRedirectRejection :11-14，改 import；:81 消费点零改动）
- Modify `apps/server/test/llm/retry.test.ts`（isRedirectRejection 单测 + 瞬态扩容用例；既有引用 TRANSIENT_STATUSES 常量断言改写，逐处注明）
- Modify `apps/server/test/llm/anthropic.test.ts`（新增 408/505 重试用例）

**改法**（签名钉死）
```ts
// apps/server/src/llm/retry.ts
/** redirect:'error' 的 undici 拒绝跟随错误（Node v24.21.0 实测：TypeError('fetch failed')，
 *  cause.message='unexpected redirect'，无 cause.code——DEC-2026-1206-04 结案）→ 快速失败。
 *  形态以 anthropic.test 既有 redirect 用例 + 本卡 retry.test 单测钉死；Node 升级若改 undici 错误形态，单测即哨兵。 */
export function isRedirectRejection(e: unknown): boolean {
  return (e as { cause?: { message?: unknown } } | null | undefined)?.cause?.message === 'unexpected redirect';
}

/** 瞬态判定（S4-R0 扩容，沿旧计划 :221 挂账）：408 超时 + 429 限流 + 全 5xx（500-599）。 */
export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}
```
- 删除 `retry.ts:3` 的 `TRANSIENT_STATUSES` 常量（区间化后集合常量无法表达「全 5xx」，留之即漂移源；消费方仅 isTransientStatus 自身与 retry.test——grep 已核，anthropic.ts 只 import isTransientStatus）。
- `anthropic.ts:11-14` 私有函数删除，:2 import 行追加 `isRedirectRejection`；:81 消费点零改动。
- FAST_FAIL_STATUSES / MAX_RETRIES / withRetry / retryDelayMs / isFastFailNetworkError 零改动。

**先红后绿回归测试**
1. `retry：408 → 重试至 3 次后抛`（计数===3）——现状红（408 不在集合，一次即抛）。
2. `retry：505/507/520 → 各重试至 3 次`（参数化；现状红）。
3. `retry：409/425 → 不重试一次即抛`（4xx 非 408/429 永久语义钉死；现状绿保持）。
4. `retry：429/500/502/503/504/529 各 → 重试 3 次`（既有用例保持绿=扩容不改旧值行为）。
5. `isRedirectRejection 单测`：`{cause:{message:'unexpected redirect'}}`→true；无 cause→false；`{cause:{code:'ERR'}}`→false；`{cause:{message:'other'}}`→false。
6. `anthropic：302 redirect 拒绝跟随一次即抛`（既有用例迁移保持绿=isRedirectRejection 下沉后行为不变哨兵）。
7. `anthropic：408 → 重试 3 次`（协议路径扩容生效）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/retry.test.ts test/llm/anthropic.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：直读点集合不超 5 处（resolve.ts:60/providers-file.ts:284/probe.ts:48/discover.ts:23/routes.ts:2386）
```

**约束**：改写既有断言仅限 retry.test 中引用 TRANSIENT_STATUSES 常量的用例（逐处注明）；mock.ts 零触碰；行为变化仅「更多状态被判瞬态」，无既有瞬态转永久；anthropic.ts 除 import/删私有函数外零改动。

**步骤**
- [ ] retry.test 写用例 1/2/5，跑确认红（408 一次即抛；函数不存在）
- [ ] retry.ts：isRedirectRejection 迁入 + isTransientStatus 区间化 + 删 TRANSIENT_STATUSES，跑变绿
- [ ] retry.test 同步改写常量引用用例（用例 3/4），跑绿
- [ ] anthropic.test 写用例 7，跑确认红；anthropic.ts 删私有函数改 import，跑变绿
- [ ] 定向+typecheck+lint 绿；commit（`refactor(llm): retry 层 isRedirectRejection 下沉 + 瞬态集扩容 408/全5xx（S0-B 挂账并入 S4）`）

**Interfaces**
- Produces：`isRedirectRejection`（retry.ts 导出，S4-O 消费）；区间化 `isTransientStatus`
- Consumes：无（自足）