# API 重设计 S3-A 锚点调研报告（HEAD c5cec3a，2026-12-06）

> 只读调研卡产出（code-reader，主审转存）。基线 = HEAD c5cec3a（S2-B 合入后）。
> 用途：S3-A 卡面（热切换：loadHotReload+章边界+溯源三键+runtime-config+双进程 e2e）行号重锚与计划-实态核对依据。
> 主审抽查注记：§1 queue.ts emit 空桩发现触发卡面裁决 R2（invalid 留痕改 console.error）；§5 确认 effective 字段实态=新增非改值（裁决 R1）。

## 调研结论（每问一句）

1. **queue.ts**：processRun 章循环 for 体在 `queue.ts:63-105`；停链语义现为 :74-77（polish 路径）与 :92-95（pipeline 路径），双路径均为「needs_human + run failed + return」；S0-C polish 注入点在 :70；`deps.providers` 消费在 :70/:88；config 经 `deps.config` 解构引用透传（:49）；emit 是 `emit: () => {}` 空函数（queue 不发事件，类型 `(e: never) => void`）。
2. **chapter.ts**：draft finishStep 现值 :473-475，rewrite finishStep 现值 :726-735；`outputJson.provider` 键在 :475/:731（`roleLabel(...)`）；drafterCap/rewriterCap 在 :160-161；finishStep 签名 :239。
3. **app.ts**：state.config = `opts.config`（:40），构造于 :38-47，属启动期注入常量；RouteState 形状 :119-130。
4. **app_meta**：无独立 repository——settings.ts 读写 `quality_score_threshold`（:53-69），routes.ts 内联读写 `distill_template`（:1402-1411）；worker 进程有 db handle（worker/main.ts:48 openDb+49 migrate），`worker_config_version` 新键写入路径可行。
5. **routes.ts**：PUT /api/roles 成功响应 = `{ roles, configVersion }`（:2413），POST /api/profiles = `profileView(created)`（:2336）——**确认无 effective/restart_required 字段**（唯一 restartRequired 出现在 PUT /api/settings/quality 的 `restartRequired: false`，:2256）。
6. **测试基建**：`apps/server/test/e2e/` 存在（2 个文件）；spawn 子进程测试先例 3 处；`INKFORGE_SUPERVISOR_BACKOFF_MS` 存在（config.ts:148、supervisor.ts:22）；worker.pid 写入在 worker/main.ts:52。
7. **providers-file.ts**：validateRuntimeUniqueness :139、mutateProvidersFile :170、readProvidersFile :101。
8. **全新面确认**：`worker_config_version`/`runtime-config`/`next_chapter`/`HotReload` 在 src+test+shared **零命中**（唯一近似命中为 `configVersion` 字段，已有）。

## 涉及文件清单与关键证据

### 1. `apps/server/src/worker/queue.ts`
- **deps 类型**（:15-22）：`providers?: RoleProviders`；`emit: (e: never) => void`
- **章循环 for 体**：:63-105。每章顺序：abort 检查(:64) → getChapter(:65) → kind==='polish' 分支 runPolishChapter(:67-82) → resumePoint(:83) → ensureMandateBeat(:85) → runChapterPipeline(:88) → needs_human 兜底(:98-102) → paused/cancelled break(:104)
- **S0-C polish 注入点（计划旧 :68 → 现值 :70）**：
  ```ts
  await runPolishChapter({ db, provider, config, emit: () => {}, ...(deps.providers ? { providers: deps.providers } : {}) }, ...)
  ```
- **pipeline 调用点（:88）**：`outcome = await runChapterPipeline({ db, provider, providers: deps.providers, config, emit: () => {} }, ...)`
- **停链语义行（计划旧 :26/:73-75/:90-93 → 现值）**：
  - 注释 :28：「章失败（provider 重试耗尽）→ 章 needs_human → run failed，停止续跑后续章（E 防护，owner 2026-12-01 拍板：堵死一律停，skipFailures 不再消费）」
  - polish 路径 :74-77：`setChapterStatus(db, chapter.id, 'needs_human'); updateRunStatus(db, runId, 'failed', {...}); return;`
  - pipeline 路径 :92-95：同构（:93-95）
  - 纵深兜底 :98-102：outcome/chRow needs_human → run failed + return
- **config 持有形态**：:49 `const { db, provider, config } = deps;` —— 纯参数引用，透传给 runPolishChapter/runChapterPipeline，processRun 内不可变假定
- **emit**：调用链 emit 全为 `() => {}`（:70/:88），queue 层不发事件

### 2. `apps/server/src/pipeline/chapter.ts`
- **finishStep 签名（:239-246）**：
  ```ts
  const finishStep = (step: StepName, attempt: number, patch: { outputVersionId?: string; outputJson?: object }) => { ... }
  ```
- **drafterCap/rewriterCap**：:160-161（`resolveRole(config, 'drafter'|'rewriter')`），消费点 :215/:316/:334/:425-431（draft）/:681-702（rewrite）
- **draft finishStep（计划旧 :470 → 现值 :473-475）**：`finishStep('draft', 1, { outputVersionId..., outputJson: { usage, provider: roleLabel('drafter'), finishReason, ...draftStitchJson, ...expandJson, ...rosterWarnJson, ...snap, ...supplyShadowJson, ... } })`
- **rewrite finishStep（计划旧 :720 → 现值 :726-735）**：outputJson 含 `usage: rwFirst.usage, round: rounds, provider: roleLabel('rewriter'), finishReason, ...rwStitchJson, ...snap, ...memShadowJson`
- 其他 finishStep：qc :546、summarize :762

### 3. `apps/server/src/app.ts`
- **state.config（:38-47）**：`const state: RouteState = { db, config: opts.config, provider: opts.provider, plannerProvider..., bus: new EventEmitter(), runAborts: new Map() }` —— config 即启动期注入的 opts.config，启动常量
- **RouteState（routes.ts:119-130）**：`{ db: Database; config: AppConfig; provider: LlmProvider; plannerProvider?; summarizerProvider?; refinerProvider?; bus: EventEmitter; runAborts: Map<string, AbortController> }`
- inlineQueue 启动（:49-53）：`runQueueLoop({ db, provider, config, emit: () => {} }, ...)` —— 注意 inline 路径**未传 providers**

### 4. app_meta
- 表定义：`apps/server/src/db/migrations/0001_core.sql:45`（key/value KV）
- **无 repository 层**；现有键与读写点：
  - `distill_template`：routes.ts:1402-1411（GET 读 / PUT 内联 upsert `ON CONFLICT(key) DO UPDATE`）
  - `quality_score_threshold`：settings.ts:53-69（readScoreThreshold/writeScoreThreshold）
- **worker db handle**：worker/main.ts:48-49 `openDb(path.join(dataDir,'inkforge.db'))` + `migrate(db)` —— worker_config_version 写入路径可行（settings.ts 的 upsert 手法可复制）

### 5. `apps/server/src/http/routes.ts` profiles/roles 响应
- GET /api/profiles（:2308-2316）：`{ profiles, roles, configVersion, configPath }`
- POST /api/profiles（:2318-2337）：`reply.code(201).send(profileView(created))`
- PUT /api/profiles/:id（:2339 起，mutateProvidersFile）
- **PUT /api/roles（:2408-2414）**：成功 `reply.send({ roles: result.roles, configVersion: result.configVersion })` —— **无 effective/restart_required 字段，实态与计划核对通过**

### 6. 测试基建
- `apps/server/test/e2e/` 存在：`phaseA.mock.e2e.test.ts`、`phaseB.batch20.e2e.test.ts`
- spawn 子进程先例：
  - `apps/server/test/db/migrate.test.ts:4,43`（spawn process.execPath + tsix fixture，并发锁测试）
  - `apps/server/test/singleinstance.test.ts:4,23`
  - `apps/server/test/worker/supervisor.test.ts:5,26`（spawnWorkerSupervisor 高层封装，env 注入 INKFORGE_SUPERVISOR_BACKOFF_MS='100'）
- `INKFORGE_SUPERVISOR_BACKOFF_MS` 存在：config.ts:148（zod env schema）、supervisor.ts:15,22（base 覆盖）、.env:30、crash-test.mjs:144
- **worker.pid 写入**：worker/main.ts:52 `fs.writeFileSync(path.join(dataDir, 'worker.pid'), String(process.pid))`

### 7. `apps/server/src/llm/providers-file.ts`
- `providersFilePath()` :71、`emptyProvidersFile()` :76、`validateProvidersFile()` :81、`readProvidersFile()` :101、`writeProvidersFileAtomic()` :122、`validateRuntimeUniqueness()` :139、`mutateProvidersFile()` :170（loadHotReload 追加落点参考：read:101 / write:122 成对结构）

### 8. 全新面 grep（零命中确认）
搜索词：`worker_config_version`、`runtime-config`、`next_chapter`、`HotReload`，范围 apps/server/src + test + packages/shared —— **全部零命中**（同 pattern 仅 SUPERVISOR_BACKOFF 系列命中）。注意 `configVersion`（驼峰）已存在于 ProvidersFile 与 API 响应，写卡时勿混淆。

## 补充：shared 事件 type
- `packages/shared/src/domain.ts:47`（run.status）、`:58`（**run.notice 已存在**，code 联合类型现值：guidance_minimal_safe/guidance_skipped/guidance_shadow/supply_skipped/supply_shadow/gate_params_skipped/gate_params_shadow/supply_manual/triage_skipped/triage_false_positive/triage_shadow）——S3-A 若新增 code 须在此联合类型追加
- 全部事件类型清单见 domain.ts:47-58 一带（RunEvent 联合）

## 未找到项
- app_meta 专用 repository 模块：未找到（无 app-meta.ts 之类的文件；读写散在 settings.ts 与 routes.ts 内联）——已试 `app_meta`、`getMeta`、`setMeta`。
- `worker.pid` 读取/监控方（除 supervisor 外）：未展开深查，仅确认写入点 main.ts:52。

## 主审抽查命令建议
1. `grep -n "堵死一律停" apps/server/src/worker/queue.ts`（核停链语义 :75/:92）
2. `grep -n "finishStep('draft'\|finishStep('rewrite'" apps/server/src/pipeline/chapter.ts`（核 :473/:726）
3. `sed -n '2408,2414p' apps/server/src/http/routes.ts`（核 PUT /api/roles 响应形状）
4. `grep -rn "worker_config_version\|next_chapter\|HotReload" apps packages`（核零命中）
5. `sed -n '48,53p' apps/server/src/worker/main.ts`（核 worker db handle 与 worker.pid 写入）