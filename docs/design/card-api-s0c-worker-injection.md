# 卡 S0-C：worker 角色注入打通 + 单章管线 14 处预算门控按角色解析（红线卡，修 bug②③）+ 溯源标签

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S0-C（本卡为其提取，内容一致）；裁决 `docs/decision-log.md` DEC-2026-1206-02；底账 `docs/design/research-api-redesign-1206.md`。
> 行号基线：git `d6c4e96`（12-06 已核有效）。**前置：S0-A 已合入（resolveRole 在场）**。
> **红线：本卡禁止拆分——worker/main.ts 注入打通与单章管线 14 处预算门控必须同卡同 commit。**

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 基线以 S0-A/S0-B 合入后实测为准；删除测试用例禁止。
- 「堵死一律停」不动：`worker/queue.ts:26` 停链语义、processRun 两个 catch 的 needs_human/failed 收口（queue.ts:69-75、87-93）**零触碰**（diff 自查）。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 12-06 亲跑 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。

## 根因

`worker/main.ts:27` 只造单 local provider，`INKFORGE_ROLE_DRAFTER/QC/REWRITER/SUMMARIZER` 在整章管线从未生效（唯一注入缝=测试 routing-e2e.test.ts:59）；14 处预算/门控/模型名直读 `config.providers.local`——一旦注入打通立即全部错位，故**注入与 14 点必须同卡改**（拆开即错位窗口）。溯源 `roleLabel()` 缺省恒 'local'，生产无 labels 注入无信息量。

## 改动文件（封闭清单）

- Modify `apps/server/src/pipeline/chapter.ts`（:81-90 export；:157；:166-168；:210；:311,329,366,465,681；:424-425,695；:675 作用域 totalBudget；:714）
- Modify `apps/server/src/pipeline/summarize.ts:72`
- Modify `apps/server/src/quality/l1.ts:29,41,47`
- Modify `apps/server/src/contract/collect.ts:49`
- Modify `apps/server/src/worker/main.ts:23-28`
- Modify `apps/server/src/worker/queue.ts:15-20,68,86`（仅加 providers 透传；停链行 26/73-75/90-93 零触碰）
- Modify `apps/server/src/worker/loop.ts:13`（deps 类型加 providers 可选）
- Modify `apps/server/test/llm/routing-e2e.test.ts`（新增 cloud-role 用例）
- Modify `apps/server/test/contract/collect.test.ts`（用例 7）
- Modify `apps/server/test/quality/l1.test.ts`、`apps/server/test/pipeline/summarize.test.ts`（用例 4/5 落点，按验收命令四测试文件为限；不新建测试文件）

## 改法（逐点钉死；`resolveRole` 消费 S0-A Produces）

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

## 先红后绿回归测试（routing-e2e.test.ts 增用例，沿既有 mock 双 provider 手法）

1. `INKFORGE_ROLE_DRAFTER=cloud + INKFORGE_CLOUD_*：管线 draft 走 cloud mock 且版本 params.provider==='cloud'`——loadConfig env 双槽 + `providers` 由 worker 同式构造（抽 helper `buildRoleProviders(config)` 从 main.ts 导出供测试复用）；断言 draft 版本 `params.provider==='cloud'`（bug② 红→绿：现状生产无法注入，此用例经 helper 钉死注入语义）。
2. `cloud 角色预算取 cloud 档：totalBudget===200000-8192-500`——经 qc 角色断言 l1 装配窗口：qc 绑 cloud 时 `runL1Qc` 的 assembleContext 上限 `200000-8192-500`（用超长 draft 输入触发截断，断言 `slotReport` 总 char 上限；bug③ 红→绿：现状按 524288 档算）。
3. `cloud 角色 pickBudgetProfile 仍 'draft'（200000>8192）；8k 档 profile 场景：contextWindow 8000 的 cloud → pickBudgetProfile==='draft8k'`——构造 `INKFORGE_CLOUD_*` + 手工 ProviderConfig contextWindow 8000 注入 config；断言 draft 槽走 `config.budgets.draft8k`（C2 验收前置于 S1 的形态：能力按角色解析后 8k 分档跟随角色 profile）。
4. `summarizer=cloud：generateSummarize maxOutputTokens===cloud.maxOutput`——capture complete 入参断言（bug③ 红→绿）。
5. `qc=cloud：runL1Qc maxOutputTokens 与 assembleContext 上限取 cloud 档`。
6. `labels 注入：生产路径 draft 版本 params.provider 不再恒 'local'`（用例 1 覆盖）+ `deps.providers 缺席时 params.provider==='local'`（向后兼容钉死，既有 routing-e2e 用例保持绿）。
7. `contract/collect：gateParams.budgetProfile 跟随 drafter 解析`——collect.test.ts 增 8k-cloud 用例断言 `budgetProfile==='draft8k'`。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/routing-e2e.test.ts test/contract/collect.test.ts test/quality/l1.test.ts test/pipeline/summarize.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- **本卡禁止拆分——worker 注入与 14 点同一 commit**；queue.ts 停链行零触碰（diff 自查 :26/:73-75/:90-93）；`temperature/topP`（:420-421 等）与 `timeoutMs`（:426 等）本卡不动（S1-B 收编）；`routes.ts` / `refine.ts` 零触碰（S0-D 另卡）。
- 并行注意：S0-D 同工作树并行中（文件集互斥）。禁触 S0-D 文件：`http/routes.ts`、`refine.ts`、`test/http/description-suggest.test.ts`、`test/http/blueprint-suggest.test.ts`、`test/http/outline.test.ts`、`test/http/outline-tree.test.ts`、`test/refine.test.ts`、`test/http/imitation.test.ts`。全量测试若红点全部落在上述文件=并行卡在飞，等 3 分钟重试一次，仍红则停报。
- git 提交只 add 本卡改动文件（禁 `git add -A` / `git add .`）；index.lock 竞争等 5 秒重试。
- 工作树另有他卡/文档未跟踪文件，均非本卡所有，勿动勿提交。

## 步骤

- [ ] routing-e2e 增 helper `buildRoleProviders(config)` 导出（自 worker/main.ts 抽出）+ 用例 1 断言，跑确认红（main.ts 未导出/14 点未接线）
- [ ] chapter.ts :81-90 加 export；:157/:210/:675/:714 换 drafterCap/rewriterCap 解析，跑用例 1 变绿
- [ ] chapter.ts :311,329,366,465,681 pickBudgetProfile + :424,425,695 estimateOutputBudget 换解析值；跑全量 chapter 系测试绿
- [ ] 写用例 3（8k-cloud draft8k 分档）确认红→绿
- [ ] summarize.ts:72 / l1.ts / collect.ts:49 换解析值；写用例 4/5/7 确认红→绿
- [ ] worker/main.ts 接 providers 构造 + queue.ts/loop.ts 透传；diff 自查停链行未动
- [ ] 定向四测试文件绿；`pnpm --filter @inkforge/server typecheck` 过
- [ ] 全量 `pnpm --filter @inkforge/server test` 绿（基线+新增全绿=默认全 local 零行为变化钉死）；commit（`fix(pipeline): worker 角色注入打通 + 单章管线 14 处预算门控按角色解析（bug②③，红线同批）`）

## Interfaces

- Consumes：`resolveRole`（S0-A）
- Produces：`RoleProviders`/`PipelineRole`（export 后供 main.ts/测试）；`buildRoleProviders(config): RoleProviders`（S3-A 双进程测试复用）