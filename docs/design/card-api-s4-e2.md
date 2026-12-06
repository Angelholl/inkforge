# 接档卡 S4-E2：worker→service IPC 事件桥——run.notice 全链路达 web（S4 后接档批次·收口卡）

> DEC-2026-1206-04（owner 批 run.notice 接档）| S4 后接档批次·第二卡（**接档收口卡**）| 依赖 S4-E1（`7ceb3b9` 已落定 QueueDeps.emit 类型 + code）| 设计源：docs/plans/2026-12-06-s4-openai.md「接档卡 S4-E2」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4-E1（`QueueDeps.emit: (e: RunEvent) => void` 类型 + `config_hot_reload_invalid` code，7ceb3b9）。接档批次串行，本卡在 E1 后。

**根因**：supervisor.ts:39 已留 ipc stdio、:42-44 已留 onMessage 钩子，但两端未接线：worker/main.ts emit 桩不发送；index.ts:27 未传 onMessage；app.ts:45 bus 在 buildApp 内创建 index 不可达；全仓零 `bus.emit` 发布方（SSE 总线只订不发）。E1 后事件已入 deps.emit，缺跨进程桥即死代码。

**⚠️ 行号现值校准（S4-F 已动 main.ts mk，写卡时现值为准）**：main.ts 的 emit 桩原计划记 :60，但 S4-F（b2ced57）改了 mk 函数体（:19-23），**emit 桩行号可能移位——按 `emit: () => {}` 内容定位，勿盲信 :60**。supervisor.ts/index.ts:27/app.ts:45/:52 未被 S4 触及，行号现值有效（仍按内容锚定）。

**改动文件**
- Modify `apps/server/src/worker/main.ts`（emit 桩 → `process.send`，按 `emit: () => {}` 定位）
- Modify `apps/server/src/worker/supervisor.ts`（追加 `isRunEvent` 守卫导出）
- Modify `apps/server/src/index.ts`（spawn 传 onMessage → bus）
- Modify `apps/server/src/app.ts`（BuildAppOptions 增 `bus?` 可注入）
- Create `apps/server/test/e2e/run-notice.test.ts`

**改法**（签名钉死）
```ts
// supervisor.ts 追加（模块级导出，index.ts 消费；不放 index.ts 因其 import 即 main() 自启不可测）
export function isRunEvent(m: unknown): m is RunEvent {
  if (!m || typeof m !== 'object') return false;
  const t = (m as { type?: unknown }).type;
  const runId = (m as { runId?: unknown }).runId;
  return typeof runId === 'string'
    && ['run.status', 'step.status', 'step.delta', 'run.notice'].includes(t as string);
}

// worker/main.ts emit 桩（按内容定位）
emit: (e) => { if (typeof process.send === 'function') process.send(e); },  // IPC 上行（S4-E2）

// app.ts：BuildAppOptions 增 bus?: EventEmitter（import type from 'node:events'）
bus: opts.bus ?? new (await import('node:events')).EventEmitter(),   // state.bus 创建处改可注入

// index.ts spawn（EventEmitter import；isRunEvent 已收窄，RunEvent 不需显式 import）
const bus = new EventEmitter();
supervisor = spawnWorkerSupervisor({
  entryPath: WORKER_ENTRY,
  env: process.env,
  onMessage: (m) => { if (isRunEvent(m)) bus.emit(m.runId, m); },   // 跨进程事件桥
});
// 后续 buildApp({ config, provider, bus })  // bus 注入
```
- supervisor `opts.onMessage` 钩子零改动（本卡只补 index.ts 侧实参）；sse.ts / routes.ts bus 订阅面零改动（`bus.emit(runId, e)` 与既有 `bus.on(runId, l)` 对齐）。
- inlineQueue 路径（app.ts emit 桩）零触碰（测试单进程面，不属生产链）。

**先红后绿回归测试**
1. `isRunEvent 单测：四种合法事件形状 → true；缺 runId/未知 type/非对象 → false`（并入本卡 e2e 文件顶部 describe）——现状红（函数不存在）。
2. `buildApp bus 注入：opts.bus 与 state.bus 同引用（SSE 订阅收到 onMessage 发射的事件）`——进程内半链路（红→绿）。
3. `e2e 双进程（沿 hot-switch.test.ts spawn 手法：node --import tsx 起 index.ts + fixture 端点；INKFORGE_PROVIDERS_FILE 指 tmp）：run 进行中手改 providers.json 为 Q3 违规档且 bump configVersion → 下一章边界 worker 发 run.notice(config_hot_reload_invalid) → SSE 客户端（EventSource 或 raw http 流）收到 event: run.notice 且 code 匹配；run 按旧配置继续完成`——现状红（全链路任一环缺失）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/e2e/run-notice.test.ts test/worker/queue.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test   # 接档收口卡：server 全量
```

**约束**：supervisor.ts 退避/重启逻辑零触碰；worker/main.ts 仅动 emit 桩一行（按内容定位）；**事件仅上行不回写**（worker 不订阅任何下行消息）；step.delta 类高频事件虽经守卫放行但当前生产无人发射（queue 桩未拆），IPC 洪泛风险结构上不存在；**接档收口卡——本卡验收含 server 全量测试；冒烟 + 安全深扫比基线由主审收口步骤做（执行者不做冒烟）**。

**步骤**
- [ ] isRunEvent + 单测用例 1 红→绿
- [ ] app.ts bus 注入 + index.ts onMessage 桥；用例 2 红→绿
- [ ] e2e 用例 3（fixture 端点 + spawn + 手改 providers.json + SSE 断言）红→绿
- [ ] 定向 + typecheck + lint + server 全量绿；commit（`feat(worker): worker→service IPC 事件桥（run.notice 全链路达 web SSE）——S3-A 挂账接档收口`）

**Interfaces**
- Produces：`isRunEvent`（守卫）；BuildAppOptions.bus 注入缝（测试可复用）
- Consumes：S4-E1 `QueueDeps.emit` 类型；supervisor onMessage 钩子（既有）；routes/sse 既有订阅面

**范围外（不立任务）**：管线全量事件接线（queue.ts polish/pipeline emit 桩拆除，step.delta/run.status 达 web）需 IPC 洪泛与节流评估，属独立拍板项（决策草拟点 D3）；接档批次仅接线 queue 层自产的 config_hot_reload_invalid。