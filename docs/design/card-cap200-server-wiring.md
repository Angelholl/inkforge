# 卡：cap200-C2 server 上限/动态预算/超时/取消（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**前置：C1 已合入**（本卡 import `@inkforge/shared` 的 `CHAPTER_COUNT_CAP=200`）。
**本卡 7 文件超「一卡一两文件」常规，理由：schema＋路由接线＋各自回归测试同属一个红绿循环，拆开则拆出的卡过不了自己的测试。**

计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「任务 2」（步骤 2.1→2.12 逐步照做）；实测依据：docs/design/research-2026-11-30-planner-tokens-per-sec.md。

## 一、根因
`outlineTreeSuggestSchema` 钉 max(50) → 用户手输 >50 吃 400（这是 owner 报的那条）。三处上限对齐到 200 后，**输出预算与超时必须同步接线**，否则只是把秒拒的 400 换成慢速超时：实测本地端到端 27.3/36.1/41.4 tok/s（含 prefill），固定 600s 只够约 1.6–2.4 万输出 token。

## 二、改动文件与改法
- `apps/server/src/http/schemas.ts`：:2 import 并入 `CHAPTER_COUNT_CAP`；:166、:207 `.max(50)` → `.max(CHAPTER_COUNT_CAP)`
- `apps/server/src/http/routes.ts`：import 同上＋`estimateOutputBudget`（pipeline/budget，只 import 不改）；:68 schema 改 cap；模块级加 `const dynamicSuggestTimeout = (budget: number): number => Math.min(2_400_000, Math.max(600_000, Math.ceil(budget / 30) * 1200));`（注释标 DEC-2026-1130-02＋实测下限）
  - **outline-suggest**（:690-733）：body 校验后插 `const ac = new AbortController(); abortOnDisconnect(reply, ac);`；slots 之后插 `outputBudget = estimateOutputBudget(chapterCount * 70, slots.reduce((s,x)=>s+x.budgetChars,0), config.providers.local)`；:707 totalBudget 改用 `- outputBudget - 500`；baseReq → `maxOutputTokens: outputBudget`、`timeoutMs: dynamicSuggestTimeout(outputBudget)`、新增 `signal: ac.signal`
  - **outline-tree-suggest**（:736-782）：同上插 ac；系数 **25**；:759 totalBudget 同改；baseReq → `maxOutputTokens: outputBudget`、**`timeoutMs: 600000`（owner 点名固定，不动态）**、新增 signal
  - **仿写路由**（:1221-1234）：插 ac；调用改 `analyzeImitation({ db, provider, providerConfig: config.providers.local, signal: ac.signal }, body)`
  - **不动**：:290 单卡展开上限、blueprint-suggest 路由（含其 :558 totalBudget）、config.ts、pipeline/**
- `apps/server/src/imitation.ts`：import 加 `ProviderConfig`(type) 与 `estimateOutputBudget`；deps 扩为 `{ db; provider; providerConfig: ProviderConfig; signal?: AbortSignal }`；baseReq 改 `(user, maxOutputTokens = 4096, timeoutMs = 900000)`（①结构②文风不传参→原值不变）；蓝图段调用前插 `bpBudget = estimateOutputBudget(input.chapterCount * 70, BLUEPRINT_INSTRUCTION(input.chapterCount).length, deps.providerConfig)` 与 `bpTimeout = Math.min(2_400_000, Math.max(900_000, Math.ceil(bpBudget / 30) * 1200))`；蓝图首调与修复重调都传 `(bpUser, bpBudget, bpTimeout)`；三次调用均带 `signal: deps.signal`

## 三、先红后绿回归测试（钉值照抄）
- `apps/server/test/http/outline.test.ts`：201→400（守卫，改前改后皆绿）｜51 放行→200 且 51 块、`maxOutputTokens===16328`、`timeoutMs===654000`｜200→200 且 200 条、`maxOutputTokens===58048`、`timeoutMs===2322000`、signal instanceof AbortSignal
- `apps/server/test/http/outline-tree.test.ts`：201→400（守卫）｜200→200 树 volumes 长 2、`maxOutputTokens===22048`、`timeoutMs===600000`、signal 接线
- `apps/server/test/imitation.test.ts`：既有 3 调用点补 `providerConfig: LOCAL_PROVIDER`（断言零改动）；新增分档用例＝结构/文风 **4096**、蓝图(N=3) **2888→超时落回下限 900000**、三调 timeoutMs 恒 900000、signal 同一实例
- `apps/server/test/http/imitation.test.ts`：201→400（守卫）｜200 全链路→200 且 draft.blueprint 恰 200 块
测试一律 mock provider，不跑真 LLM；夹具库用临时目录，**禁碰 apps/server/data**。

## 四、验收命令
- `pnpm --filter @inkforge/server exec vitest run test/http/outline.test.ts test/http/outline-tree.test.ts test/imitation.test.ts test/http/imitation.test.ts` → 全绿
- `pnpm --filter @inkforge/server typecheck` → 零错误
- `pnpm --filter @inkforge/server test` → 全绿（重点无涟漪：blueprint-suggest / blueprint-batch / config）

## 五、约束
只动上述文件；packages/shared/** 只 import。执行者**只 commit 不 push**；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。预期外基线红 → 停下回报，不得擅自改断言。
