# inkforge API 接入层重设计 实现计划（2026-12-06）

> 行号基线：git HEAD `d6c4e96`。规格真值源：`docs/design/research-api-redesign-1206.md` + `docs/decision-log.md` 尾部 **DEC-2026-1206-02**（owner 终决，覆盖 DEC-2026-1206-01 代决：Q1 S4 排核心后、Q3 禁止同运行时多绑；Q2/Q4 与代决一致）。本计划是规格的卡面粒度翻译，**不更改设计本身**。

## 目标

把 API 接入从「两档槽位 local/cloud + 单 Anthropic client + 启动一次性载入 + 角色路由架空」升级为「profile 预设表 + 角色单点解析 + 迁移安全 + 发现/测试 + 热切换」，全程零行为破坏。

## 架构

四层：①Profile 层（预设=代码常量模板，profile 实例落新文件 `providers.json`，角色绑定=默认 profile+每角色可选覆盖）；②Client 层（保留 Anthropic 协议 client，重试/错误分类抽协议无关层，流式失败语义修正）；③角色绑定层（单点解析 `resolveRole(role)`，预算与门控一律按解析结果计算）；④服务层（模型发现、双层连接测试、章边界热切换、run_steps 溯源）。同 baseUrl 绑不同模型被配置层禁止（DEC-2026-1206-02 Q3）。

## 规格

- 设计底账（现状 file:line / SubTrans 参考 / 消费点盘点 / critic 要点）：`docs/design/research-api-redesign-1206.md`
- 裁决：`docs/decision-log.md` DEC-2026-1206-02（owner 终决，覆盖 DEC-2026-1206-01）
- 全仓消费点行级盘点：research 底账第三节（46 处行级 / 语义归并 31 处）

## 全局约束（逐条精确值，每卡卡面继承）

1. 配置读取顺序：文件压过 env（DEC-2026-1112-02）。
2. mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；**不新增 mock 文件开关**。
3. 新配置文件 `providers.json` 落数据根（安装目录 `\data\`，DEC-2026-1123-01；dev 态 `~/.inkforge/`，即 `configFilePath()` 同目录）。
4. 启动期参数（port / dataDir / mock / refactor 开关）永不走热通道。
5. 「堵死一律停」不动：`apps/server/src/worker/queue.ts:26` 停链语义、processRun 两个 catch 的 needs_human/failed 收口（queue.ts:69-75、87-93）零触碰。
6. 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
7. 回归基线只增不减：现终账 server **1077** / web **279** / shared **37**（施工时以实测为准）。改写既有断言允许（卡面逐一注明），删除测试用例禁止。
8. 修 bug 必带回归测试。
9. GUI 变更（S1-D / S3-B）提交前黑盒验证（目验前先调 lessons），提交信息注明 GUI 已验证/未验证。
10. 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线（零新增才放行）；任一环失败即停。
11. 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
12. key 读取面不回传明文（掩码/只写）；新文件权限不低于现 config.json（同目录落盘=继承同 ACL）；备份/导出面不新增明文 key 暴露；被引用 profile 删除返回 409。
13. Q3（DEC-2026-1206-02）：**禁止多角色绑定到同一运行时（同一 baseUrl 归一化后）的不同模型**——配置写路径强制校验，违规返回 400。无 UI 警示文案、无实机实测前置（功能禁止）。
14. S0 红线：`worker/main.ts:27` 注入打通与单章管线 14 处预算门控点（`pipeline/chapter.ts:157,210,311,329,366,424,425,465,681,695` + `pipeline/summarize.ts:72` + `quality/l1.ts:29,41,47` + `contract/collect.ts:49`）**必须同卡改，禁止拆开**；HTTP planner 10 处（`http/routes.ts:580,589,653,662,752,754,813,815,883,1704`）与 summarizer/refiner 2 处（`http/routes.ts:1443`、`refine.ts:56`）另行分卡。
15. 验收命令补全（12-06 主审验收补钉，教训 L-20261113-01「只钉 vitest 曾漏 lint 错入收口门」）：每卡验收命令块含 `pnpm lint`（全仓 eslint）——12-06 主审亲跑基线 exit 0 零错；lint 出现红=停报勿顺手修。每切片收口验收另加 `pnpm audit --prod` 比基线（零新增）+ 冒烟；验证链硬序按第 10 条逐卡执行。

## 挂起/范围外（不立任务）

- **自动 fallback**：维持 owner 2026-12-01「堵死一律停」，零工作（DEC-2026-1206-02 Q2）。
- **key 加密**：批 2 挂账，待 owner 答「装机数据根是否要求可搬迁」（唯一留悬置项，不阻塞 S0-S3）。
- **SubTrans 式批级失败隔离/行级降级**：章节制语义不同，不抄。
- **SSRF 私网拒绝**：墨炉主场景即回环/内网；有效边界=现有 CORS 白名单（`http/routes.ts:134-138`），key 只发往保存时对应地址。
- **保持不动的消费点**：`http/routes.ts:2075/2081/2090`（选段重写）、`pipeline/polish.ts:97/103/132`（批量校对）、`index.ts:28`、`pipeline/backfill-summaries.ts:100`、`style/cli.ts:44`、`scripts/capture-qc-raw.mjs:34`、`scripts/baseline-one-chapter.ts:52,60,80`。

## S4 占位节（本轮零开工，排 S0→S3 之后）

DEC-2026-1206-02 Q1：owner 确认要接 OpenAI 协议提供商（DeepSeek/Ollama/SiliconFlow 等）。范围=`apps/server/src/llm/openai.ts`（OpenAI `/chat/completions` + SSE 解析）+ 对应内置预设 + factory 分支实现；触发条件=owner 细化端点/模型/时间窗后单独排期。本轮交付仅：`protocol: 'anthropic'|'openai'` 枚举槽位 + factory 遇 `openai` 抛显式错误 `OpenAI 协议未实现（S4 挂起）`（S1-B 卡内）。S4 开工前须另写计划，不继承本卡面。

## 依赖图与并行度

```
S0-A ─┬─→ S0-C（红线卡）
      └─→ S0-D          （S0-C ∥ S0-D，文件集互斥）
S0-B（与 S0-A 并行）
S0 → S1-A → S1-B → S1-C → S1-D（S1-D 可与 S1-C 并行：API 契约钉死在 S1-C Interfaces，验收前 S1-C 必须已合入）
S1 → S2-A → S2-B       （均动 routes.ts，串行）
S2 → S3-A → S3-B
```

切片内可并行仅两处：S0-A∥S0-B（文件集互斥）、S1-C∥S1-D（server/web 互斥）。其余串行。

## 关键基点速查（调研实证，卡面引用）

| 基点 | 位置 |
|---|---|
| ProviderConfig / AppConfig / envSchema / roles 写死 | `apps/server/src/config.ts:7-17 / 89-123 / 125-160 / 267-274` |
| pickBudgetProfile 8k 分档 | `apps/server/src/config.ts:237-239`（阈值 8192） |
| timeouts 按 step | `apps/server/src/config.ts:293` |
| configFilePath / 原子写 | `apps/server/src/settings.ts:18-20 / 45-50` |
| LlmProvider / ProviderError kinds | `apps/server/src/llm/types.ts:22-24 / 26-35` |
| 重试常量（现状 {429,500,502,503,504,529}×3 次） | `apps/server/src/llm/anthropic.ts:6-7` |
| fetch 无 redirect 策略 / SSE error 被忽略 | `apps/server/src/llm/anthropic.ts:35-44 / 119-143` |
| factory | `apps/server/src/llm/factory.ts:7-14 / 17-20` |
| worker 单 provider（bug②） | `apps/server/src/worker/main.ts:23-28` |
| QueueDeps / 停链 / pipeline 调用 | `apps/server/src/worker/queue.ts:15-20 / 26,73-75,90-93 / 68,86` |
| RoleProviders 声明/消费 | `apps/server/src/pipeline/chapter.ts:81-90 / 166-168` |
| 首装模板占位值 | `apps/desktop/src-tauri/src/main.rs:25-28`（`http://127.0.0.1:1` / `placeholder` / `mock`） |
| 装机 config 路径注入 | `apps/desktop/src-tauri/src/main.rs:99-100` |
| 启动缺值退出码 1 | `apps/server/src/index.ts:17` |
| settings API / 连接测试 10s | `apps/server/src/http/routes.ts:2127-2138 / 2140-2157 / 2161-2199`（:2186 timeoutMs 10000） |
| resolveRole 形态模板（唯一角色一致范例） | `apps/server/src/http/routes.ts:437` |
| run_steps 表（output_json 承载溯源） | `apps/server/src/db/migrations/0002_runs.sql:11-21` |
| web API 封装 | `apps/web/src/api/client.ts`；设置页 `apps/web/src/pages/SettingsPage.tsx` |

---

# 切片 S0：修存量 bug + 能力按角色解析（零行为变化，先行）

## S0-A 角色⇒能力单点解析 resolveRole（修 bug①）

**根因**：`config.ts:267-274` 六角色 model 全写死 `STRATA_MODEL`，且全仓 20+ 处预算/门控直读 `config.providers.local`——角色路由到 cloud 时能力值与模型名错位。需要一个单点解析函数作为所有消费点的唯一真值源（形态模板=routes.ts:437 唯一角色一致范例）。

**改动文件**
- Create `apps/server/src/llm/resolve.ts`
- Modify `apps/server/src/config.ts:267-274`（roles.model 按 provider 推导）
- Create `apps/server/test/llm/resolve.test.ts`

**改法**（签名钉死）
```ts
// apps/server/src/llm/resolve.ts
import { pickProviderForRole } from './factory';
import type { AppConfig, ProviderConfig, RoleName } from '../config';

export interface RoleResolution {
  provider: ProviderConfig;   // 解析后的槽位（local 或 cloud）
  model: string;              // = provider.model（bug① 修正：不再恒取 local.model）
  contextWindow: number;      // = provider.contextWindow
  maxOutput: number;          // = provider.maxOutput
  label: string;              // S0 = provider.name（'local'|'cloud'）；S1-B 升级 `${profileId}:${model}`
}

/** 角色单点解析：provider/能力/标签一次取齐；预算与门控一律按本结果计算。 */
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution;
```
实现体一行逻辑：`const provider = pickProviderForRole(config, role); return { provider, model: provider.model, contextWindow: provider.contextWindow, maxOutput: provider.maxOutput, label: provider.name };`

`config.ts:267-274` 修正（roles 对象自洽）：
```ts
const roleRoute = (route: 'local' | 'cloud') => ({
  provider: route,
  model: route === 'cloud' && cloud ? cloud.model : e.STRATA_MODEL,
});
const roles = {
  planner: roleRoute(e.INKFORGE_ROLE_PLANNER),
  drafter: roleRoute(e.INKFORGE_ROLE_DRAFTER),
  qc: roleRoute(e.INKFORGE_ROLE_QC),
  rewriter: roleRoute(e.INKFORGE_ROLE_REWRITER),
  summarizer: roleRoute(e.INKFORGE_ROLE_SUMMARIZER),
  refiner: roleRoute(e.INKFORGE_ROLE_REFINER),
} as Record<RoleName, { provider: 'local' | 'cloud'; model: string }>;
```

**先红后绿回归测试**（`test/llm/resolve.test.ts`，沿 routing.test.ts 的 loadConfig env 手法）
1. `全 local 配置：resolveRole 返回值与 config.providers.local 逐字段相等`——`loadConfig({STRATA_BASE_URL:'http://x',STRATA_API_KEY:'k',STRATA_MODEL:'m'})`，六角色逐一断言 `r.model==='m' && r.contextWindow===524288 && r.maxOutput===8192 && r.label==='local'`（零行为变化钉死）。
2. `INKFORGE_ROLE_QC=cloud：qc 解析取 cloud 槽，model==='cloud-model'`（bug① 红→绿；现状此断言在消费点处必失败）。
3. `roles[role].model 自洽：cloud 角色的 config.roles.qc.model==='cloud-model'，local 角色==='m'`（config.ts:267-274 修正钉死）。
4. `cloud 槽能力：contextWindow===200000 && maxOutput===8192`。
5. `角色指 cloud 未配置：resolveRole 抛 /指向 cloud 但未配置/`（沿 pickProviderForRole 语义）。
6. `label 恒 'local'|'cloud' 二值（S0 契约）`。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts test/llm/routing.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：本卡不改任何消费点（消费点 S0-C/S0-D 接线）；全量回归必须绿（零行为变化）。

**步骤**
- [ ] 写 `test/llm/resolve.test.ts` 测试 1/5/6（全 local 等价 + 抛错 + label 二值），跑 `pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts` 确认红（模块不存在）
- [ ] 建 `apps/server/src/llm/resolve.ts` 最小实现变绿；重跑确认绿
- [ ] 写测试 2/3/4（cloud 解析 + roles.model 自洽），跑确认红（config.ts roles.model 恒 STRATA_MODEL）
- [ ] 修 `config.ts:267-274` 为 roleRoute 推导，重跑变绿
- [ ] 跑全量 `pnpm --filter @inkforge/server test` 确认 1077+6 全绿（零行为变化）
- [ ] commit（`fix(llm): 角色单点解析 resolveRole + roles.model 按 provider 推导（bug①）`）

**Interfaces**
- Produces：`resolveRole(config, role): RoleResolution`（S0-C/S0-D/S1-B 消费，签名以本块为准）
- Consumes：`pickProviderForRole`（factory.ts:7，既有）

---

## S0-B 协议无关重试/错误分类层 + 流式失败语义 + redirect 策略

**根因**：重试常量与退避埋在 anthropic.ts（协议专属文件），双协议无法复用；三个流式/安全缺陷——①流中断整次重发（首增量已下发还重试=文本重复）；②SSE error 事件被静默忽略（截断文本可当成功，critic 风险 #8）；③fetch 未设 redirect 策略（x-api-key 跨源重定向泄漏风险）。

**改动文件**
- Create `apps/server/src/llm/retry.ts`
- Modify `apps/server/src/llm/anthropic.ts`（:6-7 删本地常量；:35-44 fetch 加 redirect；:47-72 complete 循环重构；:119-143 consumeStream 处理 error 事件）
- Modify `apps/server/src/llm/types.ts:26-35`（ProviderError kind union 加 `'stream_interrupted'`）
- Modify `apps/server/test/llm/anthropic.test.ts`（新增用例）
- Create `apps/server/test/llm/retry.test.ts`

**改法**（签名钉死）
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

**先红后绿回归测试**（沿 anthropic.test.ts 既有 `startServer` node:http stub 手法；retry.test.ts 用 vi.useFakeTimers 断言纯函数）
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

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/retry.test.ts test/llm/anthropic.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：TRANSIENT_STATUSES 现值 {429,500,502,503,504,529} 逐字沿用（瞬态集变化的扩 408/全 5xx 留 S4 一并做，S0 零行为优先）；mock.ts 不触碰；`ProviderError.kind` 新增 union 成员不破坏既有消费点（消费方均按 message/status 判定，无 switch on kind——typecheck 验证）。

**步骤**
- [ ] 写 `test/llm/retry.test.ts` 测试 5 + withRetry 驱动的计数用例，跑确认红（模块不存在）
- [ ] 建 `apps/server/src/llm/retry.ts` 最小实现，跑变绿
- [ ] 写 anthropic.test.ts 测试 1/2/3/4（fast-fail 与瞬态重试计数），跑确认红（现状连接拒绝重试 3 次）
- [ ] anthropic.ts:6-7 删本地常量、complete 循环接 withRetry + fast-fail 分类，跑变绿
- [ ] 写测试 6/7/8（流式语义），跑确认红
- [ ] consumeStream 加 error 事件分支 + deltaSent 不重试逻辑，跑变绿
- [ ] 写测试 9（redirect），跑确认红；fetch 加 `redirect:'error'`，跑变绿
- [ ] types.ts kind union 加 'stream_interrupted'；`pnpm --filter @inkforge/server typecheck` 过
- [ ] 全量 `pnpm --filter @inkforge/server test` 绿；commit（`refactor(llm): 协议无关重试层 + 流式失败语义修正 + redirect 策略钉死`）

**Interfaces**
- Produces：`withRetry` / `isTransientStatus` / `isFastFailStatus` / `isFastFailNetworkError` / `retryDelayMs`（S4 openai.ts 消费）；ProviderError kind `'stream_interrupted'`
- Consumes：无（自足）

---

## S0-C worker 角色注入打通 + 单章管线 14 处预算门控按角色解析（红线卡，修 bug②③）+ 溯源标签

**根因**：`worker/main.ts:27` 只造单 local provider，`INKFORGE_ROLE_DRAFTER/QC/REWRITER/SUMMARIZER` 在整章管线从未生效（唯一注入缝=测试 routing-e2e.test.ts:59）；14 处预算/门控/模型名直读 `config.providers.local`——一旦注入打通立即全部错位，故**注入与 14 点必须同卡改**（拆开即错位窗口）。溯源 `roleLabel()` 缺省恒 'local'，生产无 labels 注入无信息量。

**改动文件**
- Modify `apps/server/src/pipeline/chapter.ts`（:81-90 export；:157；:166-168；:210；:311,329,366,465,681；:424-425,695；:675 作用域 totalBudget；:714）
- Modify `apps/server/src/pipeline/summarize.ts:72`
- Modify `apps/server/src/quality/l1.ts:29,41,47`
- Modify `apps/server/src/contract/collect.ts:49`
- Modify `apps/server/src/worker/main.ts:23-28`
- Modify `apps/server/src/worker/queue.ts:15-20,68,86`（仅加 providers 透传；停链行 26/73-75/90-93 零触碰）
- Modify `apps/server/src/worker/loop.ts:13`（deps 类型加 providers 可选）
- Modify `apps/server/test/llm/routing-e2e.test.ts`（新增 cloud-role 用例）

**改法**（逐点钉死；`resolveRole` 消费 S0-A Produces）

chapter.ts：
- :81-90 `export type PipelineRole` / `export interface RoleProviders`（加 export 关键字，形状零改动——routing-e2e 注入形状不变）。
- 管线级解析一次（config 章内不变）：`:157` `const model = config.providers.local.model` →
  ```ts
  const drafterCap = resolveRole(config, 'drafter');
  const rewriterCap = resolveRole(config, 'rewriter');
  const model = drafterCap.model;           // draft 版本 model 字段（:456 appendChapterVersion）
  ```
  `:714` revised 版本 `model` 字段改 `rewriterCap.model`。
- `:210` `const totalBudget = config.providers.local.contextWindow - config.providers.local.maxOutput - 500` → `const totalBudget = drafterCap.contextWindow - drafterCap.maxOutput - 500`；`rwAssembled`（:675 `assembleContext(rwSlots, totalBudget)`）改 `assembleContext(rwSlots, rewriterCap.contextWindow - rewriterCap.maxOutput - 500)`。
- `:311,329,366,465` `pickBudgetProfile(config.providers.local.contextWindow)` → `pickBudgetProfile(drafterCap.contextWindow)`。
- `:424,425` `estimateOutputBudget(targetChars, …, config.providers.local)` → `estimateOutputBudget(targetChars, …, drafterCap.provider)`。
- `:681` `pickBudgetProfile(config.providers.local.contextWindow)`（memShadow targeted 分支）→ `pickBudgetProfile(rewriterCap.contextWindow)`。
- `:695` `estimateOutputBudget(targetChars, …, config.providers.local)` → `estimateOutputBudget(targetChars, …, rewriterCap.provider)`。
- `:168` roleLabel 缺省 `'local'` 不变（deps.providers 缺席=既有测试向后兼容）；生产经 labels 注入。

summarize.ts:72：`maxOutputTokens: config.providers.local.maxOutput` → `maxOutputTokens: resolveRole(config, 'summarizer').maxOutput`（generateSummarize 签名不变，routes.ts:1871 调用点零改动）。

quality/l1.ts：`runL1Qc` 顶部 `const qcCap = resolveRole(config, 'qc');`；`:29` `pickBudgetProfile(qcCap.contextWindow)`；`:41` `assembleContext(slots, qcCap.contextWindow - qcCap.maxOutput - 500)`；`:47` `maxOutputTokens: qcCap.maxOutput`。

contract/collect.ts:49：`budgetProfile: pickBudgetProfile(resolveRole(config, 'drafter').contextWindow)`。

worker/main.ts:23-28（注入打通）：
```ts
const { resolveRole } = await import('../llm/resolve');
const config = loadConfig(process.env);
const mk = (role: PipelineRole): LlmProvider =>
  config.mock ? createDefaultMockProvider() : createAnthropicProvider(resolveRole(config, role).provider);
const providers: RoleProviders = {
  drafter: mk('drafter'), qc: mk('qc'), rewriter: mk('rewriter'), summarizer: mk('summarizer'),
  ...(config.mock ? {} : {
    labels: {
      drafter: resolveRole(config, 'drafter').label,
      qc: resolveRole(config, 'qc').label,
      rewriter: resolveRole(config, 'rewriter').label,
      summarizer: resolveRole(config, 'summarizer').label,
    },
  }),
};
await runQueueLoop({ db, provider: providers.drafter, providers, config, emit: () => {} });
```
`PipelineRole`/`RoleProviders` 类型自 `../pipeline/chapter` import（S0-C 起 export）。mock 分支 labels 缺省→roleLabel() 回 'local'（现状一致）。

worker/queue.ts：`QueueDeps` 增 `providers?: RoleProviders`（:15-20）；processRun `:68` polish 调用与 `:86` pipeline 调用的 deps 对象各增 `providers: deps.providers`。**停链逻辑（:26 注释语义、:73-75、:90-93 catch 收口）逐字不动**。

worker/loop.ts:13：deps 类型增 `providers?: RoleProviders`（recovery.test.ts 不注入=零变化；透传经 `runChapterPipeline(deps, …)` 结构化兼容自动生效）。

**先红后绿回归测试**（routing-e2e.test.ts 增用例，沿既有 mock 双 provider 手法）
1. `INKFORGE_ROLE_DRAFTER=cloud + INKFORGE_CLOUD_*：管线 draft 走 cloud mock 且版本 params.provider==='cloud'`——loadConfig env 双槽 + `providers` 由 worker 同式构造（抽 helper `buildRoleProviders(config)` 从 main.ts 导出供测试复用）；断言 draft 版本 `params.provider==='cloud'`（bug② 红→绿：现状生产无法注入，此用例经 helper 钉死注入语义）。
2. `cloud 角色预算取 cloud 档：totalBudget===200000-8192-500`——经 qc 角色断言 l1 装配窗口：qc 绑 cloud 时 `runL1Qc` 的 assembleContext 上限 `200000-8192-500`（用超长 draft 输入触发截断，断言 `slotReport` 总 char 上限；bug③ 红→绿：现状按 524288 档算）。
3. `cloud 角色 pickBudgetProfile 仍 'draft'（200000>8192）；8k 档 profile 场景：contextWindow 8000 的 cloud → pickBudgetProfile==='draft8k'`——构造 `INKFORGE_CLOUD_*` + 手工 ProviderConfig contextWindow 8000 注入 config；断言 draft 槽走 `config.budgets.draft8k`（C2 验收前置于 S1 的形态：能力按角色解析后 8k 分档跟随角色 profile）。
4. `summarizer=cloud：generateSummarize maxOutputTokens===cloud.maxOutput`——capture complete 入参断言（bug③ 红→绿）。
5. `qc=cloud：runL1Qc maxOutputTokens 与 assembleContext 上限取 cloud 档`。
6. `labels 注入：生产路径 draft 版本 params.provider 不再恒 'local'`（用例 1 覆盖）+ `deps.providers 缺席时 params.provider==='local'`（向后兼容钉死，既有 routing-e2e 用例保持绿）。
7. `contract/collect：gateParams.budgetProfile 跟随 drafter 解析`——collect.test.ts 增 8k-cloud 用例断言 `budgetProfile==='draft8k'`。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/routing-e2e.test.ts test/contract/collect.test.ts test/quality/l1.test.ts test/pipeline/summarize.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：本卡禁止拆分——worker 注入与 14 点同一 commit；queue.ts 停链行零触碰（diff 自查 :26/:73-75/:90-93）；`temperature/topP`（:420-421 等）与 `timeoutMs`（:426 等）本卡不动（S1-B 收编）；`routes.ts` / `refine.ts` 零触碰（S0-D 另卡）。

**步骤**
- [ ] routing-e2e 增 helper `buildRoleProviders(config)` 导出（自 worker/main.ts 抽出）+ 用例 1 断言，跑确认红（main.ts 未导出/14 点未接线）
- [ ] chapter.ts :81-90 加 export；:157/:210/:675/:714 换 drafterCap/rewriterCap 解析，跑用例 1 变绿
- [ ] chapter.ts :311,329,366,465,681 pickBudgetProfile + :424,425,695 estimateOutputBudget 换解析值；跑全量 chapter 系测试绿
- [ ] 写用例 3（8k-cloud draft8k 分档）确认红→绿
- [ ] summarize.ts:72 / l1.ts / collect.ts:49 换解析值；写用例 4/5/7 确认红→绿
- [ ] worker/main.ts 接 providers 构造 + queue.ts/loop.ts 透传；diff 自查停链行未动
- [ ] 定向四测试文件绿；`pnpm --filter @inkforge/server typecheck` 过
- [ ] 全量 `pnpm --filter @inkforge/server test` 绿（1077+新增全绿=默认全 local 零行为变化钉死）；commit（`fix(pipeline): worker 角色注入打通 + 单章管线 14 处预算门控按角色解析（bug②③，红线同批）`）

**Interfaces**
- Consumes：`resolveRole`（S0-A）
- Produces：`RoleProviders`/`PipelineRole`（export 后供 main.ts/测试）；`buildRoleProviders(config): RoleProviders`（S3-A 双进程测试复用）

---

## S0-D HTTP planner 10 处 + summarizer/refiner 2 处按角色解析

**根因**：planner 角色路由今天已生效（HTTP 端点经 createRoleProvider），但 10 处预算/输出上限仍按 local 档算——`INKFORGE_ROLE_PLANNER=cloud` 即现实错位；summarizer/refiner 2 处 providerConfig 直传 local。与 S0-C 分卡（routes.ts/refine.ts 与 worker/pipeline 文件集互斥，可并行）。

**改动文件**
- Modify `apps/server/src/http/routes.ts`（:580,589,653,662,752,754,813,815,883,1704,437,1443）
- Modify `apps/server/src/refine.ts:56`
- Modify `apps/server/test/http/description-suggest.test.ts`、`test/http/blueprint-suggest.test.ts`、`test/http/outline.test.ts`、`test/http/outline-tree.test.ts`、`test/refine.test.ts`（增断言）

**改法**（逐点钉死；各端点顶部一次 `const plannerCap = resolveRole(config, 'planner');`）
- `:580` description-suggest `totalBudget = plannerCap.contextWindow - plannerCap.maxOutput - 500`；`:589` `maxOutputTokens: plannerCap.maxOutput`（`:590` timeoutMs 180000 不动）。
- `:653` suggestBlueprintCore `totalBudget` 同式；`:662` `maxOutputTokens: plannerCap.maxOutput`（`:663` timeoutMs 不动）。
- `:752` outline-suggest `estimateOutputBudget(chapterCount*70, sumSlots, plannerCap.provider)`；`:754` `totalBudget = plannerCap.contextWindow - outputBudget - 500`。
- `:813` outline-tree-suggest `estimateOutputBudget(chapterCount*25, …, plannerCap.provider)`；`:815` `totalBudget` 同式。
- `:883` outline-check `maxOutputTokens: plannerCap.maxOutput`（`:884` timeoutMs config.timeouts.summarize 不动）。
- `:1704` fusion tension `maxOutputTokens: plannerCap.maxOutput`（`:1705` timeoutMs 120000 不动）。
- `:437` refine 端点 `{ provider, config, providerConfig: resolveRole(config, 'refiner').provider }`；refine.ts:56 `maxOutputTokens: providerConfig.maxOutput`（deps 已有 providerConfig 字段，签名零改动）。
- `:1443` imitation analyze `providerConfig: resolveRole(config, 'summarizer').provider`。

**先红后绿回归测试**（各 http 测试文件注入 plannerProvider=捕获入参的 mock，断言 complete 收到的预算值；经 `loadConfig` env 设 `INKFORGE_ROLE_PLANNER=cloud + INKFORGE_CLOUD_*` 构造错位场景）
1. description-suggest：`complete 收到 maxOutputTokens===200000 档 maxOutput（8192）且装配上限===200000-8192-500`（现状红：8192/524288 档——注意 maxOutput 两槽同值 8192，错位面在 contextWindow：断言装配上限用槽位合计探针——mock 捕获 user 长度在超长输入下触发 524288 vs 200000 差异；测试钉法=直接断言 routes 内部无 `config.providers.local` 残留 + 超长 worldview 采样装配总字符上限 ≤ 200000-8192-500）。
2. blueprint-suggest：同式断言（suggestBlueprintCore 路径）。
3. outline-suggest / outline-tree-suggest：`estimateOutputBudget 收到 plannerCap.provider`——经输出预算间接断言：`max_tokens===outputBudget` 且 outputBudget 按 200000 clamp。
4. outline-check：`maxOutputTokens===8192` 且 provider=plannerCap（mock 捕获）。
5. refine.test.ts：`refiner=cloud 时 providerConfig.maxOutput===8192 且 contextWindow===200000 分块判定生效`（`providerConfig.contextWindow<80000` 路径）。
6. imitation analyze：`providerConfig` 为 summarizer 解析结果（mock 捕获 deps 断言）。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/http/description-suggest.test.ts test/http/blueprint-suggest.test.ts test/http/outline.test.ts test/http/outline-tree.test.ts test/refine.test.ts test/http/imitation.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：`routes.ts:2075/2081/2090`（选段重写）不动；timeoutMs 三处硬编码（590/663/1705）不动（S1-B profile.timeoutMs 收编）；`:884` step 维度 timeout 不动。

**步骤**
- [ ] description-suggest.test.ts 写用例 1（planner=cloud 场景），跑确认红
- [ ] routes.ts:580/589 换 plannerCap；跑变绿
- [ ] :653/662、:752/754、:813/815、:883、:1704 逐点替换；各对应测试文件补用例 2/3/4 红→绿
- [ ] refine.ts:56 + routes.ts:437/1443；写用例 5/6 红→绿
- [ ] `grep -n "config.providers.local" apps/server/src/http/routes.ts apps/server/src/refine.ts`——仅剩 :2075/2081/2090 与 :1443 已换（预期剩 3 处豁免点），贴进 commit 正文
- [ ] 全量测试绿；commit（`fix(http): planner/refiner/summarizer HTTP 端点预算与能力按角色解析（bug③ 收尾）`）

**Interfaces**
- Consumes：`resolveRole`（S0-A）
- Produces：无（叶子卡）

**S0 切片验收**（C/D 均合入后）：全量测试绿；冒烟=dev 起 server+mock 跑一章 run；`grep -rn "config.providers.local" apps/server/src --include="*.ts"` 剩余点=豁免清单（routes.ts:2075/2081/2090、polish.ts:97/103/132、index.ts:28、backfill-summaries.ts:100、style/cli.ts:44）。

---

# 切片 S1：profile 数据模型 + 迁移 + 设置 API/UI

## S1-A 预设表 + providers.json 读写 + 迁移（四夹具）+ 回滚演练 + 零 profile 可启动

**根因**：现配置仅 6 键 zod schema（settings.ts:7-16），无 profile 概念；STRATA_* 必填缺失时 loadConfig 抛错（config.ts:126-128）→ index.ts:17 退出码 1、worker 崩溃循环；未知键被 zod strip（回滚旧版保存一次即静默洗掉新键，HIGH_RISK 异议机制）——故新格式落**新文件**、旧 config.json 只读不写（回滚安全）、迁移幂等 + 四类边界夹具。

**改动文件**
- Create `apps/server/src/llm/presets.ts`
- Create `apps/server/src/llm/providers-file.ts`
- Modify `apps/server/src/config.ts`（envSchema STRATA_*/CLOUD_* 改 optional；loadConfig 接 providers.json + 派生 providers.local/cloud 兼容桥；AppConfig 增 `llm: ProvidersFile`）
- Modify `apps/server/src/index.ts:17`（注释更新：缺值不再退出）
- Modify `apps/server/test/config.test.ts`（「缺值抛错」断言改写为「缺值→零 profile 可启动」，净增不减）
- Create `apps/server/test/llm/presets.test.ts`
- Create `apps/server/test/llm/providers-file.test.ts`

**改法**（签名钉死）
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
  keyRef: string;             // 本轮=明文密钥值（key 加密批 2 挂账，字段名预留加密引用槽）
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

**先红后绿回归测试**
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

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/presets.test.ts test/llm/providers-file.test.ts test/config.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：`settings.ts` 零改动（configFilePath 复用既有 export）；旧 config.json 全生命周期只读（迁移只读、无任何写路径）；不新增 mock 文件开关；新文件权限=同目录落盘继承同 ACL（测试 12 断言 `path.dirname(providersFilePath())===path.dirname(configFilePath())`）；config.test.ts 改写 1 条既有断言（缺值抛错→可启动）+ 新增 12 条（基线只增不减）。

**步骤**
- [ ] 写 presets.test.ts 三预设断言，红（文件不存在）→ 建 presets.ts 变绿
- [ ] 写 providers-file.test.ts 用例 2/3/8/11（迁移主路径+幂等+回滚演练+校验），红 → 建 providers-file.ts（读写/校验/迁移），逐步变绿
- [ ] 补用例 4/5/6/7 四夹具，各自红→绿
- [ ] config.ts envSchema 改 optional + loadConfig 接线 + deriveLegacyProviders；写用例 9/10/12 红→绿
- [ ] 跑 test/config.test.ts：既有「缺值抛错」断言红 → 按 S1 语义改写（零 profile 可启动），其余全绿
- [ ] index.ts:17 注释更新；全量 `pnpm --filter @inkforge/server test` 绿（routing-e2e/queue 等既有测试零改动通过=兼容桥零破坏钉死）
- [ ] commit（`feat(llm): profile 预设表 + providers.json 迁移（四夹具/幂等/回滚演练）+ 零 profile 可启动`）

**Interfaces**
- Produces：`PROVIDER_PRESETS`/`getPreset`/`LlmProfile`/`ProvidersFile`/`validateProvidersFile`/`readProvidersFile`/`writeProvidersFileAtomic`/`migrateLegacyToProviders`/`deriveLegacyProviders`/`providersFilePath`（S1-B/S1-C/S2/S3 消费）；`AppConfig.llm`
- Consumes：`configFilePath`（settings.ts:18）

---

## S1-B resolveRole 接 profile + 能力覆盖（temperature/topP/timeoutMs 收编）+ openai 槽位显式报错 + LLM 路由 503

**根因**：S0 的 resolveRole 只解析两档槽位；S1 起 profile 体系是真值源，解析必须切到 profiles + 角色绑定，并补齐能力覆盖三字段（temperature/topP 19 调用点、timeoutMs step 维度 → profile 可覆盖）；`protocol:'openai'` 只有槽位无实现（S4），factory 必须显式报错而非静默走 anthropic；零 profile 时 LLM 端点须 503 而非崩溃。

**改动文件**
- Modify `apps/server/src/llm/resolve.ts`（RoleResolution 扩展 + profile 解析 + NoProfileError）
- Modify `apps/server/src/llm/factory.ts:17-20`（createRoleProvider openai 分支）
- Modify `apps/server/src/http/routes.ts`（LLM 端点 503 guard helper——仅加 catch/前置判断，不与 S0-D 冲突，串行在本卡）
- Modify `apps/server/test/llm/resolve.test.ts`、`test/llm/factory` 用例（routing.test.ts 增 openai 分支）
- Modify `apps/server/test/http/api.test.ts`（零 profile 503 用例）

**改法**（签名钉死）
```ts
// resolve.ts 追加
export class NoProfileError extends Error {} // message: '未配置模型接入：请先在设置页添加 profile'
export interface RoleResolution {
  provider: ProviderConfig;
  model: string;
  contextWindow: number;
  maxOutput: number;
  label: string;              // S1 起 = `${profile.id}:${model}`
  protocol: LlmProtocol;      // 新增
  timeoutMs?: number;         // 新增：profile.overrides.timeoutMs（undefined=调用方回落 config.timeouts[step]）
  temperature?: number;       // 新增：profile.overrides.temperature（undefined=调用点现值不动）
  topP?: number;              // 新增
}
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution;
// profiles.length===0 → throw NoProfileError；否则：
//   profileId = roles.overrides?.[role]?.profileId ?? roles.defaultProfileId
//   model     = roles.overrides?.[role]?.model ?? profile.model
//   能力      = profile.overrides ?? 预设默认（getPreset(profile.presetId).defaultContextWindow/defaultMaxOutput）
//   provider  = ProviderConfig 投影 { name: profileId===roles.defaultProfileId?'local':'cloud', baseURL: profile.baseUrl, apiKey: profile.keyRef, model, contextWindow, maxOutput, supportsJsonSchema:false, thinking: config 派生 }
export function requireRole(config: AppConfig, role: RoleName): RoleResolution; // = resolveRole，语义别名供 routes 503 guard 区分
```
```ts
// factory.ts:17-20
export function createRoleProvider(config: AppConfig, role: RoleName): LlmProvider {
  if (config.mock) return createDefaultMockProvider();
  const r = resolveRole(config, role);
  if (r.protocol === 'openai') throw new Error('OpenAI 协议未实现（S4 挂起）');
  return createAnthropicProvider(r.provider);
}
```
routes.ts 503 guard：`registerRoutes` 内新增 helper
```ts
const llmGuard = (reply: FastifyReply, e: unknown): boolean => {
  if (e instanceof NoProfileError) { reply.code(503).send({ error: e.message }); return true; }
  return false;
};
```
S0-D 已接 resolveRole 的端点 + createRoleProvider 调用点（:208,387,434,437,530,583,656,757,818,877,1376,1409,1441,1696,1868）各包 try/catch 或前置判断：零 profile → 503。消费点形式钉死：createRoleProvider 调用点外包 `try { … } catch (e) { if (llmGuard(reply, e)) return; throw e; }`。
temperature/topP 收编：S0-C/S0-D 已接线的调用点，`temperature: resolve结果.temperature ?? 现值`（drafter 0.9/0.9、qc 0.2/0.9、rewriter 0.7/0.9、summarize 系 0.3/0.9、outline-check 0.2/0.9——逐字沿 chapter.ts:420-421/567-568/693-694、routes.ts:587-588/660-661/761-762/822-823/881-882/1702-1703、summarize.ts:70-71、l1.ts:45-46、refine.ts:54-55）；timeoutMs 同式 `resolved.timeoutMs ?? config.timeouts[step]`（routes 590/663/1705 硬编码处同式 `?? 180000`/`?? 600000`/`?? 120000`）。缺省 overrides 时值=现值 → 零行为变化。

**先红后绿回归测试**
1. `profile 解析：单 profile 全 local 等价`——config.llm=单 profile（baseUrl/key/model 同 legacy 值）→ resolveRole 六角色返回与 legacy 两槽逐字段相等、label==='p_x:m'。
2. `角色 override.profileId：qc 绑第二 profile → provider/baseUrl/keyRef 取第二 profile，label 含其 id`。
3. `角色 override.model：drafter {model:'other'} → model==='other' 且 provider.model 不变`。
4. `能力覆盖：overrides {contextWindow:8000} → resolveRole('drafter').contextWindow===8000 且 pickBudgetProfile 萂 'draft8k'`（C2 验收：drafter 绑 8k 档，预算取自该 profile）。
5. `零 profile：resolveRole throw NoProfileError`；`routes GET /api/health 仍 200`、`某 LLM 端点（blueprint-suggest）503 { error:'未配置模型接入…' }`。
6. `openai 槽位：profile.protocol==='openai' → createRoleProvider throw 'OpenAI 协议未实现（S4 挂起）'`（S4 决议钉死）。
7. `temperature 缺省零变化：全 local 无 overrides → chapter draft complete 收到 temperature===0.9/topP===0.9`（chapter.test.ts 增断言）；`overrides.temperature===0.5 → 收到 0.5`。
8. `timeoutMs 覆盖：overrides.timeoutMs===5000 → draft complete 收到 timeoutMs===5000`；缺省 → `config.timeouts.draft===3600000`。
9. `C2 消费点清零：resolveRole 接 profile 后 S0-C 14 点 + S0-D 12 点自动随 profile`——8k 档 profile 绑 drafter → 跑一章 mock 管线断言 draft 槽预算取 draft8k（用例 4 的管线级联动）。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts test/llm/routing.test.ts test/pipeline/chapter.test.ts test/http/api.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：无 overrides 时全值等价 legacy（零行为变化）；`summarize.ts`/`l1.ts`/`collect.ts`/`refine.ts` 的 temperature 现值（0.3/0.2/0.3）收编同式（resolved ?? 现值），卡内 grep 自查 19 调用点收编清单（plot/spectrum/worldview/imitation/style/character-instantiate 等分析器 7 处不在本批消费点清单=不动）。

**步骤**
- [ ] resolve.test.ts 写用例 1/2/3/4/6，红 → resolve.ts 扩展 + factory openai 分支，绿
- [ ] 写用例 5（NoProfileError + 503），红 → llmGuard helper + LLM 端点包 guard，绿
- [ ] temperature/topP/timeoutMs 收编（chapter/summarize/l1/refine/routes 逐点 `resolved ?? 现值`），写用例 7/8 红→绿
- [ ] 用例 9 管线联动红→绿；typecheck 过
- [ ] 全量测试绿；commit（`feat(llm): resolveRole 接 profile + 能力覆盖 + openai 槽位显式报错 + LLM 路由 503`）

**Interfaces**
- Consumes：`readProvidersFile`/`getPreset`（S1-A）、`resolveRole`（S0-A 形状）
- Produces：`RoleResolution`（扩 4 字段）/`NoProfileError`/`requireRole`（S1-C/S2/S3 消费）；LLM 端点 503 契约 `{ error: '未配置模型接入：请先在设置页添加 profile' }`

---

## S1-C 设置 API：profiles CRUD + 角色绑定 + 引用保护 + Q3 同 baseUrl 多模型拦截 + key 安全

**根因**：profile 体系需要写入口（DEC-2026-1206-02 Q3：配置层根除同运行时多模型分流）；key 读取面必须不回明文；被引用 profile 删除须 409；旧 PUT /api/settings 若继续写 config.json 会破坏「旧文件只读不写」，须停用。

**改动文件**
- Modify `apps/server/src/http/routes.ts`（settings 区块 :2126-2199 之后新增 profiles 区块）
- Modify `apps/server/src/http/schemas.ts`（新增 profiles 系 zod schema）
- Modify `apps/server/test/http/settings.test.ts`（PUT 停用断言改写，净增不减）
- Create `apps/server/test/http/profiles.test.ts`

**改法**（端点契约钉死）
```
GET  /api/profiles
  → 200 { profiles: Array<Omit<LlmProfile,'keyRef'> & { hasKey: boolean }>,   // keyRef 永不回传（掩码=hasKey 布尔）
          roles: LlmRoleBindings, configVersion: number, configPath: string }  // configPath=providersFilePath()
POST /api/profiles          body: { presetId?, label, protocol, baseUrl, keyRef?, model, overrides? }
  → 201 LlmProfileView（无 keyRef）；id 服务端生成 'p_'+randomUUID()
  → 400 validateProvidersFile/validateRuntimeUniqueness 失败信息
PUT  /api/profiles/:id      body 同 POST（全量更新）
  → 200；keyRef 字段缺省（undefined）= 不改动既有 key（只写语义）；keyRef:'' = 清除
  → 404 无此 id；400 校验失败
DELETE /api/profiles/:id
  → 409 { error:'该 profile 被角色绑定引用，请先解绑' }（被 roles.defaultProfileId 或任一 override.profileId 引用）
  → 200 { ok:true }（否则）；404
PUT  /api/roles             body: LlmRoleBindings（全量替换）
  → 200 { roles, configVersion }；400 引用不存在 / Q3 违规
PUT  /api/settings          → 409 { error:'配置已迁移至 profile 体系（providers.json），旧设置端点停用' }（旧 config.json 只读不写钉死）
GET  /api/settings          保留只读（回显旧文件+configPath，回滚排障用）
```
所有写路径统一走内部 helper（读改写之间无 await，沿 routes.ts:2143-2155 同步手法）：
```ts
function mutateProvidersFile(mut: (f: ProvidersFile) => ProvidersFile | string): ProvidersFile | string;
// read → validate 现档 → mut → validateProvidersFile + validateRuntimeUniqueness → bump configVersion+1 → writeProvidersFileAtomic；任一校验失败返回错误串（端点回 400）
```
Q3 校验（providers-file.ts 追加）：
```ts
export function normalizeBaseUrl(u: string): string; // trim() + 去尾部 '/'（一处或多）
export function validateRuntimeUniqueness(file: ProvidersFile): string | null;
// 逐角色解析最终 (normalizeBaseUrl(profile.baseUrl), 最终model)；同 baseUrlNorm 下出现 ≥2 个不同 model → 返回违规描述串；否则 null
```
400 响应体 `{ error: <违规描述> }`，描述格式钉死：`同一运行时 ${baseUrlNorm} 绑定了多个模型（${modelA} / ${modelB}）：本项目禁止同一本地运行时多模型分流`。
key 安全：GET profiles / POST/PUT 响应均不含 keyRef；`db/backup.ts` 只备 DB（现状）——测试断言备份目录不含 providers.json 字符串。

**先红后绿回归测试**（profiles.test.ts，沿 http/api.test.ts buildApp+inject 手法；INKFORGE_PROVIDERS_FILE 指向 tmp）
1. `POST 创建 → 201，响应无 keyRef 字段，GET 回 hasKey===true`。
2. `PUT 改 label 不带 keyRef → keyRef 保留（再 GET hasKey 仍 true）；PUT keyRef:'' → hasKey false`。
3. `DELETE 未引用 profile → 200；DELETE 被 defaultProfileId 引用 → 409`；`override.profileId 引用 → 409`；解绑后 DELETE → 200。
4. `PUT /api/roles 引用不存在 profile → 400`。
5. `Q3：两 profile 同 baseUrl（归一化尾斜杠差异）不同 model，PUT /api/roles 将二者分别绑 default 与 qc override → 400 且错误串含两个 model 名与 baseUrl`。
6. `Q3：PUT /api/profiles 改 default profile 的 baseUrl 使其与 override profile 同 baseUrl 不同 model → 400`（写路径全覆盖）。
7. `Q3 同 baseUrl 同 model（不同 label/preset）→ 200 放行`（禁止的是「不同模型」不是「多 profile」）。
8. `写后 configVersion 递增：POST 前 GET configVersion=n → POST 后 n+1`。
9. `PUT /api/settings → 409`；旧 config.json 文件字节不变。
10. `备份/导出面无明文 key`：创建带 key profile → 跑 backupBook 到 tmp → 备份目录树无 keyRef 值字符串。
11. `新文件与 config.json 同目录`：`path.dirname(providersFilePath())===path.dirname(configFilePath())`（权限不低于现 config.json 的等价断言）。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/http/profiles.test.ts test/http/settings.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：所有写路径同步（读改写之间不 await——C3 前置）；keyRef 只写不读；schemas.ts 的 zod schema 与 ProvidersFile 类型逐字段一致；settings.test.ts 改写 PUT 断言 1 条 + 新增 11 条。

**步骤**
- [ ] 写 profiles.test.ts 用例 1/2/3/4/8/10/11，红（路由不存在）→ 建 schemas + 端点骨架（GET/POST/PUT/DELETE/roles），绿
- [ ] providers-file.ts 追加 normalizeBaseUrl + validateRuntimeUniqueness；写用例 5/6/7 红→绿（Q3 拦截）
- [ ] PUT /api/settings 409 + GET 只读保留；settings.test.ts 改写断言 + 用例 9 红→绿
- [ ] typecheck；全量测试绿；commit（`feat(http): profiles CRUD + 角色绑定 + 引用 409 + 同 baseUrl 多模型拦截（Q3）+ key 只写面`）

**Interfaces**
- Consumes：S1-A 全部 Produces、`NoProfileError`（S1-B）
- Produces（S1-D web 卡按此契约并行开发；S2/S3 消费）：
  - `GET /api/profiles` 响应形状（含 configVersion/configPath/hasKey）
  - POST/PUT/DELETE/roles 状态码契约（201/200/400/404/409）
  - `mutateProvidersFile`（S3-A 消费）、`validateRuntimeUniqueness`（S3-A 重校验消费）

---

## S1-D web 设置页：profile 管理界面（CRUD/绑定/掩码/409/503）

**根因**：服务端 profile API 落地后，旧两栏设置表单（SettingsPage.tsx 现状：strata 三键+cloud 三键+测试按钮）与新数据模型脱节，用户无可视管理面；旧页面继续 PUT /api/settings 会撞 409。可与 S1-C 并行（契约钉死），验收前 C 必须已合入。

**改动文件**
- Modify `apps/web/src/api/client.ts`（新增 profiles/roles 类型化方法）
- Modify `apps/web/src/pages/SettingsPage.tsx`（重写为 profiles 管理面，保留底部质量阈值/落地词表/flag 观测区块不动）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（旧表单断言改写 + 新增用例）
- Create `apps/web/src/components/ProfilesPanel.tsx`（列表+编辑表单+绑定区）

**改法**（UI 行为钉死）
- client.ts 追加：`getProfiles(): Promise<ProfilesResponse>`、`createProfile(body)`、`updateProfile(id, body)`、`deleteProfile(id)`、`putRoles(body)`（类型与 S1-C Produces 响应形状逐字段一致）。
- ProfilesPanel 三区：
  1. **Profile 列表**：每行 label/protocol/model/baseUrl/hasKey 徽标；编辑表单含预设下拉（GET 预设清单：前端内置 `PROVIDER_PRESETS` 镜像常量，与 presets.ts 三行逐值一致，含注释「与 apps/server/src/llm/presets.ts 同步」）、protocol 下拉（anthropic/openai，openai 选项置灰+提示「未实现，S4 排期」）、baseUrl、key 输入框（`type="password"`，占位「已保存（留空=不修改）」=只写语义）、model、能力覆盖五字段（留空=预设默认）。
  2. **角色绑定区**：默认 profile 下拉 + 六角色（planner/drafter/qc/rewriter/summarizer/refiner）各一「覆盖 profile」下拉（含「跟随默认」空值）与「覆盖模型」文本框（留空=profile.model）。
  3. **状态区**：configPath 只读展示；保存成功 toast=「已保存（配置版本 v{n}）」；删除 409 → toast 显示服务端 error 原文；保存 400（Q3 违规/校验失败）→ 表单错误行显示服务端 error 原文；LLM 功能页 503 场景提示「未配置模型接入」。
- 旧 PUT /api/settings 调用移除；GET /api/settings 区块删除（服务端 409 契约使旧表单失效）。

**先红后绿回归测试**（SettingsPage.test.tsx，沿既有 testing-library 手法 + httpStubs）
1. `渲染：GET /api/profiles stub 两 profile → 列表两行，key 列显示 hasKey 徽标而非明文`。
2. `新建：填表提交 → POST /api/profiles 请求体含 presetId/model/baseUrl、key 字段名为 keyRef`。
3. `编辑留空 key → PUT 请求体无 keyRef 键（只写语义钉死）`。
4. `删除被引用 → stub 409 → toast 文本含「被角色绑定引用」`。
5. `Q3 违规 400 → 错误行渲染服务端 error 原文（含「禁止同一本地运行时多模型分流」）`。
6. `绑定区：qc 覆盖第二 profile → PUT /api/roles 请求体 overrides.qc.profileId 正确`。
7. `openai 选项置灰且提示「未实现，S4 排期」`。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
pnpm lint
```
GUI 黑盒验证：`pnpm dev`（web+server）→ 设置页实机走查：新建 lm-studio 预设 profile（key 留空）→ 绑定默认 → 刷新持久化 → 删除未引用 profile 成功；QC 槽绑同 baseUrl 不同 model 的第二 profile → 表单错误行出现 Q3 文案。提交信息注明「GUI 已黑盒验证」。

**约束**：不引入新依赖；不改路由结构（/settings 路径不变）；质量阈值/落地词表/flag 区块逐字节不动（diff 自查）。

**步骤**
- [ ] client.ts 追加五个类型化方法（按 S1-C Produces 形状）；typecheck 过
- [ ] 写 SettingsPage.test.tsx 用例 1 红 → ProfilesPanel 列表区实现变绿
- [ ] 用例 2/3（新建/只写 key）红→绿；用例 4（409 toast）红→绿
- [ ] providers-file 校验串联：用例 5/6（Q3/绑定）红→绿；用例 7（openai 置灰）
- [ ] 旧表单/PUT 调用移除，既有 SettingsPage.test.tsx 旧断言改写（净增不减）；`pnpm --filter @inkforge/web test` 全绿
- [ ] `pnpm --filter @inkforge/web build` 过；GUI 黑盒走查留痕；commit（`feat(web): 设置页 profile 管理界面（CRUD/绑定/key 掩码/Q3 拦截呈现）`）

**Interfaces**
- Consumes：S1-C Produces（API 契约）、presets 三行常量镜像
- Produces：`ProfilesPanel`（S3-B 消费扩展「下一章生效」状态区）

---

# 切片 S2：模型发现 + 连接测试升级（按 profile，双层）

## S2-A 模型发现端点 GET /api/profiles/:id/models（Anthropic 路由）

**根因**：全仓 `/v1/models` 零命中，模型名纯手填易错；SubTrans 参考要点 7（在线模型发现）。Strata 端点是否提供 `/v1/models` 需实机探针——不支持则端点回 `supported:false`，UI 回退手填。

**改动文件**
- Create `apps/server/src/llm/discover.ts`
- Modify `apps/server/src/http/routes.ts`（profiles 区块内追加端点）
- Create `apps/server/test/llm/discover.test.ts`
- Modify `apps/server/test/http/profiles.test.ts`（端点用例）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（模型下拉「获取」按钮，回退手填文案）

**改法**（签名钉死）
```ts
// apps/server/src/llm/discover.ts
export interface DiscoveredModels { supported: boolean; models: string[]; }
export async function listModels(
  prof: { baseUrl: string; keyRef: string },
  timeoutMs = 10000,
): Promise<DiscoveredModels>;
// GET `${baseUrl.trim().replace(/\/+$/,'')}/models`，headers { 'x-api-key': keyRef, 'anthropic-version':'2023-06-01' }，AbortSignal.timeout(timeoutMs)，redirect:'error'
// 2xx：解析 { data: Array<{ id: string }> }（Anthropic 形态）或裸 string[]（兼容形态）→ { supported:true, models }
// 2xx 但解析不出 → { supported:true, models: [] }
// 上游 404/405 → { supported:false, models: [] }（端点不存在=回退手填）
// 401/403 → throw ProviderError(kind 'other', status)（key 错≠不支持，透传给端点回 502）
// 超时/网络错误 → throw ProviderError(kind 'network')
```
端点：`GET /api/profiles/:id/models` → 404 无此 profile；上游成功 → 200 DiscoveredModels；ProviderError → 502 `{ error }`。UI：编辑表单 model 字段旁「获取模型列表」按钮 → 成功且有列表 → 换下拉选择；`supported:false` 或空列表 → 行内提示「该端点不支持模型发现，请手动填写」。

**先红后绿回归测试**（node:http stub 手法）
1. `Anthropic 形态 {data:[{id:'m1'},{id:'m2'}]} → { supported:true, models:['m1','m2'] }`。
2. `裸数组形态 ['a','b'] → 同上`。
3. `上游 404 → { supported:false, models:[] }`。
4. `上游 401 → 502 且错误含 'anthropic http 401'`。
5. `上游 5s 不响应 + timeoutMs=200 → ProviderError network（短超时可控）`。
6. `端点：profile 不存在 → 404`；`请求头带 x-api-key 且 redirect:'error'`（captured headers 断言）。
7. `探针记录（施工步骤非自动测试）：对配置的 Strata 实机跑 curl -s -m 10 -H "x-api-key: $STRATA_API_KEY" "$STRATA_BASE_URL/models"`——结果两种皆过：有列表→UI 下拉可用；404→UI 手填提示可用。探针输出贴 commit 正文。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/discover.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/web test
```

**约束**：timeoutMs 缺省 10000（探活语义，真测长超时归 S2-B 分开设）；不发 GET 以外请求；web 变更属 GUI（黑盒验证提交信息注明）。

**步骤**
- [ ] discover.test.ts 用例 1/2/3/4/5，红（模块不存在）→ discover.ts 实现，绿
- [ ] profiles.test.ts 端点用例 6 红→ routes.ts 挂端点，绿
- [ ] ProfilesPanel「获取模型列表」按钮 + 下拉/手填回退；web 测试补一条（stub 404 → 提示文案）
- [ ] Strata 实机探针，输出贴 commit 正文；全量双包测试绿；commit（`feat(llm): 模型发现端点 /api/profiles/:id/models（Anthropic 路由，不支持回退手填）`）

**Interfaces**
- Consumes：S1-C 端点区块与 ProvidersFile；ProviderError（types.ts）
- Produces：`listModels(prof, timeoutMs?)`/`DiscoveredModels`（S2-B 探活层复用）

---

## S2-B 双层连接测试 POST /api/profiles/:id/test

**根因**：现连接测试只有单层真测且 timeoutMs 10000 硬编码（routes.ts:2186）——本地冷启动首请求含模型加载实测 84.9s（DEC-2026-1114-02），20s 探针都曾误判离线；SubTrans 参考要点 6：轻探活（GET models 任意响应=通）+ 真连通测试（极小 chat），两层超时分开设。

**改动文件**
- Create `apps/server/src/llm/probe.ts`
- Modify `apps/server/src/http/routes.ts`（追加端点；旧 `/api/settings/test` 保留冻结不动）
- Create `apps/server/test/llm/probe.test.ts`
- Modify `apps/server/test/http/profiles.test.ts`
- Modify `apps/web/src/components/ProfilesPanel.tsx`（「测试连接」按钮 + 两层结果展示）

**改法**（签名与钉值）
```ts
// apps/server/src/llm/probe.ts
export const PROBE_TIMEOUT_MS = 10000;      // 轻探活短超时（不涉及模型加载）
export const REALTEST_TIMEOUT_MS = 180000;  // 真测长超时（>84.9s 冷启动先例 + 余量；不得沿用 10s）
export interface LayeredTestResult {
  probe:    { ok: boolean; detail: string };            // detail：'GET /models 200（N 个模型）' / '404（不支持发现，不影响连通）' 等
  realTest: { ok: boolean; detail: string; latencyMs: number }; // detail：成功含回包模型名；失败含 cause.code
}
export async function testProfile(prof: LlmProfile): Promise<LayeredTestResult>;
// 层1：listModels(prof, PROBE_TIMEOUT_MS)——任意 HTTP 响应（含 404）= ok:true；超时/网络错误= ok:false 短路，realTest 记 skip
// 层2：createAnthropicProvider(投影 ProviderConfig).complete({ system:'ping', user:'ping', temperature:0, topP:1, maxOutputTokens:1, timeoutMs:REALTEST_TIMEOUT_MS, meta:{ step:'draft' } })
```
端点：`POST /api/profiles/:id/test` → 404 无 profile；200 `LayeredTestResult`（真测失败也 200——测试结果属数据不是服务端错误）；ProviderError（profile 不可解析）→ 502。UI：面板「测试连接」按钮 → 展示两层 ok/详情/延迟。

**先红后绿回归测试**
1. `探活任意响应=通：上游 404 → probe.ok===true 且 realTest 照常执行`。
2. `真测成功：stub 极小 chat 回包 → realTest.ok===true、latencyMs≥0、detail 含回包内容标记`。
3. `真测超时不沿用 10s：断言 complete 收到 timeoutMs===REALTEST_TIMEOUT_MS（180000）`（捕获入参；现状红线钉死）。
4. `探活超时短路：GET 不响应（>PROBE_TIMEOUT_MS）→ probe.ok===false 且 realTest.detail==='skip（探活未通过）'、不发 chat`（请求计数===0）。
5. `真测失败：chat 401 → realTest.ok===false、detail 含 'anthropic http 401'`。
6. `端点：无此 profile → 404`；`真测失败仍 200`。
7. `冷启动慢响应通过：chat 延迟 200ms + timeoutMs 捕获值 180000`（与 3 合并断言）。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/llm/probe.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/web test
```

**约束**：`/api/settings/test`（routes.ts:2161-2199）保留冻结零改动（含其 10s——旧面已停用）；测试不落盘；GUI 黑盒验证注明。

**步骤**
- [ ] probe.test.ts 用例 3/4（超时钉值+短路）红 → probe.ts 骨架，部分绿
- [ ] 用例 1/2/5/7 红 → listModels 接入+真测实现，绿
- [ ] 端点用例 6 红→ routes 挂端点，绿
- [ ] ProfilesPanel「测试连接」+两层展示；web 补一条渲染测试；GUI 黑盒走查
- [ ] 全量双包绿；commit（`feat(llm): 双层连接测试（探活 10s/真测 180s 分开设，冷启动 84.9s 先例对齐）`）

**Interfaces**
- Consumes：`listModels`（S2-A）、S1-C profile 读取
- Produces：`testProfile`/`PROBE_TIMEOUT_MS`/`REALTEST_TIMEOUT_MS`（S4 openai 复用）

---

# 切片 S3：热切换

## S3-A 配置版本快照 + 章边界热生效 + 完整校验 + 单写者 + run_steps 溯源（双进程集成测试）

**根因**：改设置须重启（PUT 回 restartRequired、启动一次性载入）——本地多模型场景切换成本高且 worker/服务两进程配置可能不一致；critic C3 语义：章边界快照、完整校验通过才替换否则保留上一份有效配置并上报、单写者=服务进程 worker 只读、读改写之间不 await、启动期参数永不热通道、对 PUT 和手改文件都生效。

**改动文件**
- Modify `apps/server/src/llm/providers-file.ts`（追加热载函数）
- Modify `apps/server/src/worker/queue.ts`（processRun 章循环每章前热载；停链行零触碰）
- Modify `apps/server/src/pipeline/chapter.ts`（finishStep outputJson 增溯源三键）
- Modify `apps/server/src/http/routes.ts`（写端点响应 effective 字段改 `next_chapter`；新增 GET /api/runtime-config）
- Modify `apps/server/src/worker/main.ts`（worker 启动参数不变；章边界重读经 queue 层）
- Create `apps/server/test/e2e/hot-switch.test.ts`
- Modify `apps/server/test/http/profiles.test.ts`（响应 effective 断言）

**改法**（签名与语义钉死）
```ts
// providers-file.ts 追加
export interface HotReloadOutcome { file: ProvidersFile; changed: boolean; invalid?: string; }
export function loadHotReload(current: ProvidersFile, p?: string): HotReloadOutcome;
// readProvidersFile()===null（缺失/损坏/校验失败）→ { file: current, changed:false, invalid:'读取或校验失败，保留上一份有效配置' }
// 读出 configVersion===current.configVersion → { file: current, changed:false }
// 否则 validateRuntimeUniqueness 失败 → invalid 同式保留旧份；通过 → { file, changed:true }
```
queue.ts processRun（章循环 `:61` for 体内、`runPolishChapter`/`runChapterPipeline` 调用前）：
```ts
if (!config.mock) {
  const hr = loadHotReload(config.llm);
  if (hr.changed) config.llm = hr.file;                       // 章边界整体替换=章内不变
  else if (hr.invalid) emit({ type:'run.notice', runId, code:'config_hot_reload_invalid', message: hr.invalid, ts: now() });
}
```
worker 只读：worker 侧无任何 writeProvidersFileAtomic 调用（写者=服务进程 HTTP handler）。config 对象为 processRun 持有的可变引用（`config.llm` 字段替换），`port/dataDir/mock/refactor` 等 AppConfig 其余字段不在热载面=启动期参数永不走热通道（结构性保证+测试钉死）。章边界 providers 重建：热载 changed 后 `deps.providers = buildRoleProviders(config)`（消费 S0-C Produces）。
溯源（chapter.ts）：draft（:470 finishStep）与 rewrite（:720 finishStep）`outputJson` 追加三键（现有 `provider` 键保留不动）：
```ts
providerProfile: drafterCap.label.split(':')[0],  // profile id（rewrite 处用 rewriterCap）
providerModel:   drafterCap.model,
configVersion:   config.llm.configVersion,
```
polish.ts 不动（范围外清单）。版本 params 的 `model` 字段沿 S0-C 已按角色解析。
routes.ts：POST/PUT/DELETE /api/profiles、PUT /api/roles 成功响应增 `"effective": "next_chapter"`（S1-C 时未实现热载语义为 `restart_required`——本卡统一改 `next_chapter` 并同步 profiles.test 断言）；新增：
```
GET /api/runtime-config → 200 { serviceConfigVersion: config.llm.configVersion, workerConfigVersion: number|null }
// workerConfigVersion=app_meta 键 'worker_config_version'（worker 章边界热载 changed 时写，S3-A 新增键；「单写者」约束指 providers.json 文件，此为 DB 心跳读数）
```

**先红后绿回归测试**（单测 + 双进程集成）
单测（providers-file/queue 层）：
1. `loadHotReload：configVersion 相同 → changed:false`。
2. `手改文件合法新档 → changed:true 且 file为新`（对 PUT 和手改文件都生效）。
3. `文件损坏（非法 JSON）/校验失败（defaultProfileId 悬空）/Q3 违规档 → changed:false + invalid 非空，current 原样`（保留上一份有效配置）。
4. `热载面隔离：loadHotReload 只动 config.llm——config.port/dataDir/mock/refactor 引用相等断言`（启动期参数不入热通道）。
集成（test/e2e/hot-switch.test.ts，spawn 真实双进程：`node --import tsx src/index.ts`，env 指向 tmp dataDir/CONFIG_FILE/PROVIDERS_FILE，`INKFORGE_SUPERVISOR_BACKOFF_MS=100`；起进程内 node:http fixture 冒充 Anthropic 端点 A/B 返回 CANNED 形态）：
5. `run 中改配置：run 章 1 进行中 PUT 改 drafter profile baseUrl→端点 B → 当前章不变（章 1 版本 params.providerModel 旧值、fixture A 收到请求）→ 章 2 生效（fixture B 收到请求、outputJson.configVersion 新值）`。
6. `写入非法配置 → PUT 400 且 worker 进程未重启（worker.pid 不变）→ 下一章按旧配置继续成功`。
7. `两进程对账：PUT 后轮询 GET /api/runtime-config → serviceConfigVersion===workerConfigVersion（章边界后）`。
8. `worker 不写 providers.json：集成全程对文件做只读监控（fs.watchFile 记录 mtime 集），仅 PUT 触发变化`。
9. `溯源：章完成后 listSteps → draft/rewrite outputJson 含 providerProfile/providerModel/configVersion 三键且值正确`。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/server exec vitest run test/e2e/hot-switch.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

**约束**：queue.ts 停链行（:26/:73-75/:90-93）零触碰；读改写之间不 await（mutateProvidersFile 同步，S1-C 已钉）；本章在跑的 completion 不受影响（热载只在章边界）；服务端 state.config 为启动常量（app.ts:38-46）不被 worker 改——热载只发生在 worker 进程内存副本。

**步骤**
- [ ] 单测 1/2/3/4 红 → loadHotReload 实现绿
- [ ] queue.ts 章边界热载接线（含 providers 重建）；单测热载面隔离过
- [ ] chapter.ts 溯源三键 + 集成测试 9 红→绿
- [ ] 双进程集成测试 5/6/7/8（fixture 端点 A/B + spawn index.ts + PUT 脚本），逐条红→绿
- [ ] routes effective:next_chapter 改值 + GET /api/runtime-config；profiles.test 断言同步
- [ ] 全量测试绿；commit（`feat(worker): 章边界热切换（版本快照/完整校验/单写者/两进程对账）+ run_steps 溯源三键`）

**Interfaces**
- Consumes：S1-A `ProvidersFile`、S1-C `mutateProvidersFile`/`validateRuntimeUniqueness`、S0-C `buildRoleProviders`
- Produces：`loadHotReload`/`HotReloadOutcome`、GET /api/runtime-config 契约、app_meta 键 `worker_config_version`（S3-B 消费）

---

## S3-B web 热切换状态面：「下一章生效」+ 两进程配置版本显示

**根因**：热切换语义必须对用户可见——保存后不再「需重启」而是「下一章开始生效」（critic C3）；用户需看到服务/worker 两进程配置版本一致（两进程不一致=配置漂移可观测）。

**改动文件**
- Modify `apps/web/src/api/client.ts`（`getRuntimeConfig()` + profiles 响应 effective 字段类型）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（状态区扩展）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`

**改法**（UI 行为钉死）
- 保存成功（POST/PUT/DELETE/roles 响应 `effective==='next_chapter'`）→ toast 固定文案「已保存，下一章开始生效（配置版本 v{n}）」。
- 状态区新增「运行时配置版本」行：`服务 v{serviceConfigVersion} · worker v{workerConfigVersion}`（GET /api/runtime-config，30s 轮询沿 flag 观测面既有手法）；两值不等时追加黄色徽标「两进程版本不一致，等待下一章边界对齐」。
- 不含任何警示文案（Q3 已改禁止多绑，S1-D 无警示项；本卡同样无）。

**先红后绿回归测试**
1. `保存响应 effective==='next_chapter' → toast 文本含「下一章开始生效」与「v2」`。
2. `GET /api/runtime-config stub {serviceConfigVersion:3, workerConfigVersion:3} → 渲染「服务 v3 · worker v3」无徽标`。
3. `两值不等（3/2）→ 徽标文本「两进程版本不一致，等待下一章边界对齐」`。

**验收命令**
以下命令均在项目根目录执行：
```
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
pnpm lint
```
GUI 黑盒验证：dev 起双进程 → 保存 profile 修改 → toast「下一章开始生效」；制造手改文件（configVersion+1 未过校验的非法档）→ 状态区出现不一致徽标。提交信息注明「GUI 已黑盒验证」。

**约束**：不动 ProfilesPanel 编辑/绑定表单逻辑（S1-D 已验）；轮询间隔复用 30s 常量。

**步骤**
- [ ] client.ts getRuntimeConfig + effective 类型；用例 1 红 → toast 实现，绿
- [ ] 用例 2/3 红 → 状态区版本行+徽标，绿
- [ ] web 全量测试绿 + build 过；GUI 黑盒走查留痕；commit（`feat(web): 热切换状态面（下一章生效提示 + 两进程配置版本对账显示）`）

**Interfaces**
- Consumes：S3-A `GET /api/runtime-config` 与 effective 契约
- Produces：无（终端卡）

---

# 附：基线影响预估（新增测试数，施工时以实测为准）

| 卡 | 新增测试 | 改写既有断言 |
|---|---|---|
| S0-A | resolve.test.ts ×6 | 0 |
| S0-B | retry.test.ts ×5 + anthropic.test.ts ×5 | 0 |
| S0-C | routing-e2e ×4 + collect ×1 + summarize/l1 断言并入 | 0 |
| S0-D | http 五文件 ×6 | 0 |
| S1-A | presets ×1 组 + providers-file ×12 | config.test.ts 1 条（缺值抛错→可启动） |
| S1-B | resolve/factory ×9 | 0 |
| S1-C | profiles.test.ts ×11 | settings.test.ts 1 条（PUT 写盘→409） |
| S1-D | SettingsPage.test.tsx ×7 | 旧表单断言若干（对应区块移除） |
| S2-A | discover ×6 + 端点 ×1 + web ×1 | 0 |
| S2-B | probe ×6 + 端点并入 ×1 + web ×1 | 0 |
| S3-A | 单测 ×4 + 集成 ×5 | profiles.test effective 断言 1 条 |
| S3-B | web ×3 | 0 |

预估净增：server ≈ +52、web ≈ +12（基线 server 1077→约 1129、web 279→约 291）。

# 自审五查记录（落盘前已执行，就地修正完毕）

1. **规格覆盖**：research 底账 §一~§五 → S0-A（bug①）/S0-B（重试/流式/redirect）/S0-C（bug②③+14 点红线+溯源）/S0-D（10+2 处）/S1-A~D（C1 迁移四夹具/回滚演练/零 profile 可启动/key 安全/兼容桥）/S2-A~B（发现/双层测试/超时分设 180s）/S3-A~B（C3 热切换六要点+双进程验收）；DEC-2026-1206-02 修订 → Q3 校验落 S1-C（写路径全覆盖：POST/PUT profiles + PUT roles，测试 5/6/7），S4 占位节独立成节，UI 警示文案与实机实测已删（S1-D/S3-B 无警示项）；约束 14 条逐条落入文档头并被卡面「约束」行继承。无缺口。
2. **步骤扫描**：每步恰好一个动作+一个可核对结果（跑什么命令/看到什么算过），「写失败测试→跑红→最小实现变绿→全绿→commit」逐卡齐备；无复合步骤残留。
3. **类型一致**：`RoleResolution` 五字段（S0）→ 九字段（S1-B 追加 protocol/timeoutMs/temperature/topP）跨卡引用一致；`ProvidersFile.configVersion` 迁移=1、写路径 bump、S3 热载比对同名同型；`LayeredTestResult`/`DiscoveredModels`/`HotReloadOutcome` 各自 Consumes/Produces 指向一致；`buildRoleProviders` 由 S0-C 产出、S3-A 消费；web `ProfilesResponse` 与 S1-C GET 契约逐字段对齐。
4. **规格隐含输入补钉**：mock+零 profile 组合（worker mock 分支不依赖 profile，S1-A 用例 9 兼容桥覆盖）；providers.json 与 env STRATA_* 并存（S1-A 用例 12）；defaultProfileId 悬空档（S1-A 用例 11 + S3-A 用例 3 保留旧份）；overrides 部分覆盖（S1-B 用例 3/4）；openai protocol profile（S1-B 用例 6）；Q3 归一化尾斜杠差异（S1-C 用例 5）；同 baseUrl 同 model 多 profile 放行（S1-C 用例 7）；集成测试假端点 A/B（S3-A 用例 5）。
5. **比例**：本计划为卡面粒度施工文档（签名+断言+命令），未整段抄录规格/research 原文（仅引用节名+钉值内嵌）；长度与 12 卡×四要素+集成测试粒度相称。
