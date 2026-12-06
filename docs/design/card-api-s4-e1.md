# 接档卡 S4-E1：config_hot_reload_invalid 事件接线（queue 层）（S4 后接档批次）

> DEC-2026-1206-04（owner 批「run.notice 本轮完成后接档继续」= S3-A R2 提级）| S4 后接档批次·首卡（依赖 S4 核心收口——已满足）| **与 S4-E2 串行**（E2 消费本卡 emit 类型）| 设计源：docs/plans/2026-12-06-s4-openai.md「接档卡 S4-E1」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4 核心收口（触发条件，已满足——七卡 R0/P/D/O/F/T/G 全验收 + 三件套毕）。无其他技术前置。与 E2 串行（E2 消费本卡 `QueueDeps.emit` 类型）。

**根因**：S3-A 挂账 R2——`queue.ts:80-82` 热载 invalid 仅 console.error（注释「留痕不接线事件」）；RunEvent 的 run.notice 变体已在 `packages/shared/src/domain.ts:58`（11 个 code），缺 `config_hot_reload_invalid`；QueueDeps.emit 类型 `(e: never) => void`（:22）无法发射具体事件。旧计划 :889 片段三处不可编译（`now()` 不存在/code 不在 union/emit 不在作用域），本卡修正。

**改动文件**
- Modify `packages/shared/src/domain.ts:58`（run.notice code union 追加 `'config_hot_reload_invalid'`）
- Modify `apps/server/src/worker/queue.ts`（:22 emit 类型；:80-82 接线）
- Modify `apps/server/test/worker/queue.test.ts`（事件捕获用例）

**改法**（逐点钉死）
```ts
// domain.ts:58 run.notice code union 追加（追加到行尾现有 code 序列后）：
| 'config_hot_reload_invalid'   // S4-E1：章边界热载校验失败保留旧份时发射（queue.ts processRun）

// queue.ts:22
emit: (e: RunEvent) => void;   // 原 (e: never) => void；import type { RunEvent } from '@inkforge/shared'

// queue.ts:80-82（else if 分支内，console.error 保留 + 追加 emit）
} else if (hr.invalid) {
  console.error('[queue] 配置热载无效，保留上一份有效配置：' + hr.invalid); // 运维日志留痕保留
  deps.emit({ type: 'run.notice', runId, code: 'config_hot_reload_invalid', message: hr.invalid, ts: new Date().toISOString() }); // S4-E1：R2 挂账接线（修正旧计划 :889 不可编译片段）
}
```
- `queue.ts:89`（polish）与 `:107`（pipeline）的 `emit: () => {}` 桩**零触碰**（管线全量事件接线范围外，需 IPC 洪泛评估单独拍板）；停链行 :93-96/:111-114/:118-120 **零触碰**（「堵死一律停」DEC-2026-1206-02 Q2）。
- 类型影响面已核：main.ts:60 / queue.test.ts:41 / app.ts:52 三处传 `() => {}` 对 `(e: RunEvent) => void` 仍可赋值，零破坏。

**先红后绿回归测试**（沿 queue.test 既有真实 sqlite + tmpdir + runQueueLoop 手法；mock provider，`INKFORGE_PROVIDERS_FILE` 指 tmp 文件）
1. `热载 invalid → 捕获数组收到 {type:'run.notice', code:'config_hot_reload_invalid', runId 匹配, message 非空}`——现状红（emit 桩无事件）。
2. `invalid 时 run 不中断：后续章按旧配置继续完成（run done）`（保留旧份语义不被事件接线破坏）。
3. `mock=true 不热载不发射`（既有 D-S3-2 语义钉死；捕获数组为空）。

**验收命令**
```
pnpm --filter @inkforge/shared exec vitest run test/domain.test.ts
pnpm --filter @inkforge/server exec vitest run test/worker/queue.test.ts
pnpm --filter @inkforge/server typecheck
pnpm --filter @inkforge/shared typecheck
pnpm lint
```

**约束**：仅追加 code 值与两处类型/接线改动；domain.ts 其余 11 个 code 逐字不动（web 非穷举消费零破坏由 useRunEvents.ts:46 结构保证）；**pipeline emit 桩（queue.ts:89/:107）与停链行（:93-96/:111-114/:118-120）零触碰（违者停报）**；console.error 运维留痕保留（非替换）；mock.ts 零触碰。

**步骤**
- [ ] queue.test 用例 1/2 红（事件捕获注入 runQueueLoop）→ domain.ts 追加 code（typecheck 过）→ queue.ts :22/:80-82 接线 → 绿
- [ ] 用例 3 绿；既有 queue.test 全绿（桩/停链零触碰哨兵）
- [ ] shared + server typecheck + lint 绿；commit（`feat(worker): 热载 invalid 接线 run.notice（config_hot_reload_invalid）——S3-A R2 挂账接档`）

**Interfaces**
- Produces：`QueueDeps.emit: (e: RunEvent) => void`（S4-E2 消费）；code `config_hot_reload_invalid`（web 面未来消费）
- Consumes：`@inkforge/shared` RunEvent