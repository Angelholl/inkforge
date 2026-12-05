# 卡 S0-D：HTTP planner 10 处 + summarizer/refiner 2 处按角色解析

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S0-D（本卡为其提取，内容一致）；裁决 `docs/decision-log.md` DEC-2026-1206-02；底账 `docs/design/research-api-redesign-1206.md`。
> 行号基线：git `d6c4e96`（12-06 已核有效）。**前置：S0-A 已合入（resolveRole 在场）**。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 基线以 S0-A/S0-B 合入后实测为准；删除测试用例禁止。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 12-06 亲跑 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。

## 根因

planner 角色路由今天已生效（HTTP 端点经 createRoleProvider），但 10 处预算/输出上限仍按 local 档算——`INKFORGE_ROLE_PLANNER=cloud` 即现实错位；summarizer/refiner 2 处 providerConfig 直传 local。与 S0-C 分卡（routes.ts/refine.ts 与 worker/pipeline 文件集互斥，可并行）。

## 改动文件（封闭清单）

- Modify `apps/server/src/http/routes.ts`（:580,589,653,662,752,754,813,815,883,1704,437,1443）
- Modify `apps/server/src/refine.ts:56`
- Modify `apps/server/test/http/description-suggest.test.ts`、`test/http/blueprint-suggest.test.ts`、`test/http/outline.test.ts`、`test/http/outline-tree.test.ts`、`test/refine.test.ts`（增断言）
- Modify `apps/server/test/http/imitation.test.ts`（用例 6 落点，验收命令含此文件；不新建测试文件）

## 改法（逐点钉死；各端点顶部一次 `const plannerCap = resolveRole(config, 'planner');`）

- `:580` description-suggest `totalBudget = plannerCap.contextWindow - plannerCap.maxOutput - 500`；`:589` `maxOutputTokens: plannerCap.maxOutput`（`:590` timeoutMs 180000 不动）。
- `:653` suggestBlueprintCore `totalBudget` 同式；`:662` `maxOutputTokens: plannerCap.maxOutput`（`:663` timeoutMs 不动）。
- `:752` outline-suggest `estimateOutputBudget(chapterCount*70, sumSlots, plannerCap.provider)`；`:754` `totalBudget = plannerCap.contextWindow - outputBudget - 500`。
- `:813` outline-tree-suggest `estimateOutputBudget(chapterCount*25, …, plannerCap.provider)`；`:815` `totalBudget` 同式。
- `:883` outline-check `maxOutputTokens: plannerCap.maxOutput`（`:884` timeoutMs config.timeouts.summarize 不动）。
- `:1704` fusion tension `maxOutputTokens: plannerCap.maxOutput`（`:1705` timeoutMs 120000 不动）。
- `:437` refine 端点 `{ provider, config, providerConfig: resolveRole(config, 'refiner').provider }`；refine.ts:56 `maxOutputTokens: providerConfig.maxOutput`（deps 已有 providerConfig 字段，签名零改动）。
- `:1443` imitation analyze `providerConfig: resolveRole(config, 'summarizer').provider`。

## 先红后绿回归测试（各 http 测试文件注入 plannerProvider=捕获入参的 mock，断言 complete 收到的预算值；经 `loadConfig` env 设 `INKFORGE_ROLE_PLANNER=cloud + INKFORGE_CLOUD_*` 构造错位场景）

1. description-suggest：`complete 收到 maxOutputTokens===200000 档 maxOutput（8192）且装配上限===200000-8192-500`（现状红：8192/524288 档——注意 maxOutput 两槽同值 8192，错位面在 contextWindow：断言装配上限用槽位合计探针——mock 捕获 user 长度在超长输入下触发 524288 vs 200000 差异；测试钉法=直接断言 routes 内部无 `config.providers.local` 残留 + 超长 worldview 采样装配总字符上限 ≤ 200000-8192-500）。
2. blueprint-suggest：同式断言（suggestBlueprintCore 路径）。
3. outline-suggest / outline-tree-suggest：`estimateOutputBudget 收到 plannerCap.provider`——经输出预算间接断言：`max_tokens===outputBudget` 且 outputBudget 按 200000 clamp。
4. outline-check：`maxOutputTokens===8192` 且 provider=plannerCap（mock 捕获）。
5. refine.test.ts：`refiner=cloud 时 providerConfig.maxOutput===8192 且 contextWindow===200000 分块判定生效`（`providerConfig.contextWindow<80000` 路径）。
6. imitation analyze：`providerConfig` 为 summarizer 解析结果（mock 捕获 deps 断言）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/http/description-suggest.test.ts test/http/blueprint-suggest.test.ts test/http/outline.test.ts test/http/outline-tree.test.ts test/refine.test.ts test/http/imitation.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- `routes.ts:2075/2081/2090`（选段重写）不动；timeoutMs 三处硬编码（590/663/1705）不动（S1-B profile.timeoutMs 收编）；`:884` step 维度 timeout 不动。
- 并行注意：S0-C 同工作树并行中（文件集互斥）。禁触 S0-C 文件：`pipeline/chapter.ts`、`pipeline/summarize.ts`、`quality/l1.ts`、`contract/collect.ts`、`worker/main.ts`、`worker/queue.ts`、`worker/loop.ts`、`test/llm/routing-e2e.test.ts`、`test/contract/collect.test.ts`、`test/quality/l1.test.ts`、`test/pipeline/summarize.test.ts`。全量测试若红点全部落在上述文件=并行卡在飞，等 3 分钟重试一次，仍红则停报。
- git 提交只 add 本卡改动文件（禁 `git add -A` / `git add .`）；index.lock 竞争等 5 秒重试。
- 工作树另有他卡/文档未跟踪文件，均非本卡所有，勿动勿提交。

## 步骤

- [ ] description-suggest.test.ts 写用例 1（planner=cloud 场景），跑确认红
- [ ] routes.ts:580/589 换 plannerCap；跑变绿
- [ ] :653/662、:752/754、:813/815、:883、:1704 逐点替换；各对应测试文件补用例 2/3/4 红→绿
- [ ] refine.ts:56 + routes.ts:437/1443；写用例 5/6 红→绿
- [ ] `grep -n "config.providers.local" apps/server/src/http/routes.ts apps/server/src/refine.ts`——仅剩 :2075/2081/2090 与 :1443 已换（预期剩 3 处豁免点），贴进 commit 正文
- [ ] 全量测试绿；commit（`fix(http): planner/refiner/summarizer HTTP 端点预算与能力按角色解析（bug③ 收尾）`）

## Interfaces

- Consumes：`resolveRole`（S0-A）
- Produces：无（叶子卡）