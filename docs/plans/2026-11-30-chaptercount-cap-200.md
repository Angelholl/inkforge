# chapterCount 上限 200 与长请求加固 实现计划

**日期：** 2026-11-30
**目标：** owner 章数 ≥120 的书此前被 `POST /outline-tree-suggest` 400 拒（后端 max(50)、前端无 JS 钳制）。本批把 chapterCount 上限提至 200 并三处对齐，三个 LLM 调用点接 `estimateOutputBudget` 动态输出预算，超时给足（600s×2、仿写 900s 保持），三入口补取消能力＋前端超时对齐，前端钳制抽公共 util。
**架构：** 不改管线拓扑。server 侧三个既有端点（outline-suggest / outline-tree-suggest / imitation analyze）原位改参数面：schema 上限、`estimateOutputBudget`（DEC-2026-1126-06 既有 helper）算 `maxOutputTokens` 与 prompt 预算、`timeoutMs`、`abortOnDisconnect→provider signal` 贯通。web 侧 client 三方法收 `signal` 并叠加 `AbortSignal.timeout`；三输入提交时经 shared 新 util `clampChapterCount` 钳制。共享常量 `CHAPTER_COUNT_CAP=200` 为唯一真值源（server zod 与前端钳制同源）。
**规格：** docs/plans/2026-11-30-chaptercount-cap-200.md（本文件即计划真值，无独立规格）

## 现状核验（2026-11-30 实测，行号以此为准）

| 事实点 | 实测位置 | 备注 |
|---|---|---|
| 大纲树 schema | apps/server/src/http/schemas.ts:166 | `outlineTreeSuggestSchema` chapterCount `.max(50)` |
| 全书蓝图 schema | apps/server/src/http/routes.ts:68 | `outlineSuggestSchema` chapterCount `.max(50)` |
| 仿写 schema | apps/server/src/http/schemas.ts:207 | `imitationAnalyzeSchema` chapterCount `.max(50)` |
| estimateOutputBudget | apps/server/src/pipeline/budget.ts:19-32 | `(targetChars, promptTokensEstimate, provider: ProviderConfig)→number`；TOKENS_PER_CHAR=4.0、MARGIN=2048、FLOOR=1024、CEILING=512000 |
| helper 现有消费者 | apps/server/src/pipeline/chapter.ts:279/:422 | promptTokensEstimate 传槽位预算合计（sumSlotBudget）——本批沿此口径 |
| outline-suggest 路由 | routes.ts:690-733 | baseReq :711-719（maxOutputTokens=local.maxOutput :716、timeoutMs 180000 :717）；totalBudget :707 `contextWindow-maxOutput-500`；一次修复重试 :723-730 |
| outline-tree-suggest 路由 | routes.ts:736-782 | baseReq :763-771（同上三行 :768/:769）；totalBudget :759；`parseOutlineTree` 不校条数（plainproto.ts:273） |
| parseOutline 条数校验 | apps/server/src/llm/plainproto.ts:253-257 | expectedCount 给定时缺块→errors→修复重试仍缺→502（两条 suggest 路由各有一次修复重试，最坏两次调用串一 HTTP 请求） |
| 仿写管线 | apps/server/src/imitation.ts:35-102 | baseReq :45-53（maxOutputTokens 4096 在 :50、timeoutMs 900000 在 :51）；被 ①结构 :57、②文风 :69、③蓝图 :81/:85 三次共用；deps 仅 `{db, provider}` |
| 仿写路由 | routes.ts:1221-1234 | `analyzeImitation({db, provider}, body)` :1229 |
| 服务端断连中止先例 | apps/server/src/http/close-abort.ts:8-12 + routes.ts:1606-1607/:1617 | `abortOnDisconnect(reply, ac)` 挂 reply.raw close；provider 请求已支持 `signal?: AbortSignal`（llm/types.ts:11） |
| local provider 钉值 | apps/server/src/config.ts:166-167 | contextWindow=524288、maxOutput=8192；cloud 200000/8192（:177-178） |
| assembleContext 单位 | apps/server/src/context/assembler.ts:32 | totalBudgetChars 按字符钳全槽合计；outline 两路由槽位合计 ≤45,700 字符 << 旧口径 515,596 |
| outline 槽位预算 | apps/server/src/config.ts:152 | `{hardRules:300, worldview:20000, characters:8000, outline:8000, task:600}` |
| 前端 req() | apps/web/src/api/client.ts:72-79 | `init?: RequestInit` 透传（signal 可走 init）；signal 收参先例 summarizeGenerate :280、refineDescription :284 |
| 三端点前端方法 | client.ts:153/:158/:175 | suggestOutline / suggestOutlineTree / analyzeImitation 均不收 signal、无前端超时 |
| 页面级取消先例 | apps/web/src/pages/BookDetailPage.tsx:715-735 | AbortController + `abort.signal.aborted` 时静默 return（:725） |
| 前端三输入 | OutlineTreeSection.tsx:104-112（max=50，onChange 无钳）；NewBookIdeaPage.tsx:233-241（max=50 在 :238）；ImitationProfilesSection.tsx:166-174（max=50 在 :169） | 默认值 12/8/12：OutlineTreeSection.tsx:23、NewBookIdeaPage.tsx:25、ImitationProfilesSection.tsx:18 |
| 前端反向封顶 | ImitationProfilesSection.tsx:39 | `Math.min(50, Math.max(1, Math.round(Number(chapterCount)) || 12))` |
| shared 纯函数惯例 | packages/shared/src/text.ts（countChars），index.ts:2 re-export | web 无 utils/lib 目录；**clampChapterCount 落 text.ts** |
| 上游无冲突 | packages/shared/src/api.ts:251/:292/:554 | OutlineSuggestBody / OutlineTreeSuggestBody / ImitationAnalyzeBody 的 chapterCount 均裸 number；outlineRepo 无校验；importOriginalSchema max(500) 不受影响 |
| 单卡展开上限 | routes.ts:290 | `chapterFrom+49` 单卡 50 章——**不动**（DEC 拍板 5：≥4 张滚动卡覆盖，输入形态约束） |
| Fastify 超时 | apps/server/src/app.ts:31 | 仅 `Fastify({logger:false})`；Fastify v5 `requestTimeout` 默认 0（停用 Node 300s 默认）→ 600s/900s 长请求不会被服务端掐断 |
| AbortSignal.any/timeout 支持面 | apps/desktop：Tauri 2（WebView2=Chromium 116+）；根 package.json engines node ≥22.11 | 三运行面（桌面壳/开发浏览器/vitest）均支持 |
| mock 基建 | apps/server/src/llm/mock.ts `createMockProvider`（sequence 先例 test/http/imitation.test.ts:38-40）；程序化块文本先例 test/http/imitation.test.ts:20-22 `blueprintText(chapters)` | 测试不跑真 LLM |
| 回归基线 | outline-tree.test.ts:119-120 与 outline.test.ts:79-80 仅断言 0→400；NewBookIdeaPage.test.tsx:83（chapterCount:2）、:275（默认 8）；ImitationProfilesSection.test.tsx:125（'abc'→12） | 无 50 上界依赖 → 上限放宽不破基线，按「只增不减」追加用例 |
| 决策日志 | docs/decision-log.md:963 已有 DEC-2026-1130-01；**DEC-2026-1130-02 空闲**；:502 旧口径「单卡 50 章/全局 300 章上限」 | 200 < 300 无冲突 |
| 提示词无 50 硬编码 | grep `50 章` 仅 routes.ts:290 | 无 prompt 文案改动 |
| ProviderConfig 字段 | apps/server/src/config.ts:7-15 | `{name:'local'|'cloud', baseURL, apiKey, model, contextWindow, maxOutput, supportsJsonSchema}`（测试夹具用） |

**与派单行号的校正（派单为准处已遵从，此处透明列出）：** ① imitation.ts 实际路径 `apps/server/src/imitation.ts`（非 pipeline/），`timeoutMs: 900000` 在 :51（派单写 :52）；② 前端三文件均在 `apps/web/src/pages/`（非 components/）；③ 全书蓝图 totalBudget 在 routes.ts:707（:688 是 blueprint-suggest 路由 return 行，blueprint-suggest 的同形 totalBudget 在 :558 附近，**不在本批拍板范围**，不动）；④ baseReq 的 timeoutMs 实际在 :717/:769（:716/:768 是 maxOutputTokens 行，一并改）。

## 全局约束

1. **owner 拍板四条为真值**：cap 200 三处对齐；三调用点接 `estimateOutputBudget`；超时「统一给足」——大纲树抬 **600s（owner 原话点名的一条，实测已证自洽）**、仿写保持 900s **不降级**；AbortController/取消并批。

   **1a. 实测校准追加条款（DEC-2026-1130-02 一并归档；真值=docs/design/research-2026-11-30-planner-tokens-per-sec.md）**：本地端到端实测 **27.3 / 36.1 / 41.4 tok/s**（iq3_s，n=3，含 prefill），故固定 600s 实际只能支撑约 1.6–2.4 万输出 token。据此分档——
   - **大纲树：维持 600s＋UI 甜区 ≤150**（实测一条 22,306 token / 539s 真实件正好在 600s 内跑完，N=200 属零余量通过，N≤150 约 490s 舒适）。
   - **蓝图 suggest 改动态超时**（owner 2026-11-30 点头）：`timeoutMs = clamp(ceil(outputBudget / 30) * 1000 * 1.2, 600_000, 2_400_000)`；N=51 → **654,000**、N=120 → ≈1,432,000、N=200 → **2,322,000**。理由：不动态则这条的 cap 200 是空壳——把「秒拒的 400」换成「半小时后的超时」，而 owner 这本书 ≥120 章正落在够不着的区间。
   - **仿写蓝图反推段同式，下限钉它现有的 900s**（不降级＝既有生产基线）：`clamp(…, 900_000, 2_400_000)`；N=3 → 落回 **900,000**（测试钉值不变）、N=200 → 2,322,000。
   - **仿写其余两调（结构/文风）保持 900s**：输出量级小（5–8 行 / RULES），动态化只给蓝图反推段。
   - **前端超时墙抬到最坏串行总和之上**（owner 点头，只做安全网、不抢跑；取消钮才是用户控制）：`SUGGEST_TIMEOUT_MS = 4_800_000`（2 调 × 单次上限 2,400s）、`ANALYZE_TIMEOUT_MS = 9_600_000`（4 调 × 2,400s）。
2. **默认值 12/8/12 一律不动**（测试基线依赖 NewBookIdeaPage.test.tsx:83/:275、ImitationProfilesSection.test.tsx:125）。
3. **回归基线只增不减**：不删测试不删断言。计划内基线变更仅一处：imitation.test.ts 既有 3 处 `analyzeImitation` 调用补 `providerConfig` 字段（deps 签名扩展所致，断言零改动）。
4. **并行互斥**：任务 1 → (任务 2 ∥ 任务 3) → 任务 4。三卡改动文件集零交集（shared / server / web 各自独占）；routes.ts、imitation.ts 只属任务 2，client.ts 与三页面只属任务 3。
5. 不引入新依赖；测试一律 mock provider，不跑真 LLM；不连主库（临时目录夹具库，禁碰 apps/server/data）。
6. **预算钉值**（estimateOutputBudget 系数，钉实测区间上沿）：大纲树 `chapterCount*25`（N=200→5,000 字目标 ≥ 实测上沿 4,500）；蓝图 suggest 与仿写蓝图反推 `chapterCount*70`（N=200→14,000 字 ≥ 实测上沿；×4 tok/字+2048 余量 = **58048 tokens**）。promptTokensEstimate=该次 slots 的 budgetChars 合计（沿 chapter.ts:279 口径，纯上限估计，524288 窗口下 min() 不触绑，测试期望值确定）。`parseOutline` 按章数校验条数 → 截断即修复重试 → 502，故系数钉上沿不钉均值。
7. **totalBudget 口径结论（评议问询，答复=对齐）**：routes.ts:707/:759 的 `contextWindow - maxOutput - 500` 改用本次动态 `outputBudget` 反推。理由：输出预算升至 58048 后若沿用写死 8192，prompt 预算虚高 5 万；现槽位合计 ≤45,700 字符远低于两种口径、行为零变化，但换云 provider（窗口 200000）时不变式 `prompt+output ≤ contextWindow` 才仍成立。改动各一行。
8. **执行者只 commit 不 push**；提交 Conventional 前缀+中文描述，正文 `verify:` 结果 + `Refs: DEC-2026-1130-02`；GUI 卡提交注明「GUI 已验证/未验证」。
9. 验证链硬序＝静态检查→定向测试→全量测试→冒烟→安全深扫比基线；工具链（实测 package.json）：`pnpm lint`（eslint .）、`pnpm --filter @inkforge/{shared,server,web} typecheck`（tsc --noEmit）、`pnpm --filter @inkforge/{shared,server,web} test`（vitest run）、`pnpm build:web`、`pnpm audit --prod`、冒烟 dev 8787 `/api/health` 200。

---

## 任务 1：shared 钳制 util（packages/shared）

**文件：**
- Modify `packages/shared/src/text.ts`（追加 2 常量 + 1 函数）
- Modify `packages/shared/test/text.test.ts`（追加 describe）

**卡外禁改：** apps/**、其余 shared 文件（index.ts 已 `export * from './text'`，无需动）。

**接口 Produces：**
```ts
export const CHAPTER_COUNT_CAP = 200;
// 大纲树：超时固定 600s，故甜区须标出（实测 N≤150 约 490s 舒适通过、N=200 零余量）
export const CHAPTER_COUNT_HINT_TREE = '上限 200 · 600s 内甜区 ≤150 章';
// 蓝图/仿写：走动态超时，大 N 跑得完但要等，取消钮是唯一逃生口
export const CHAPTER_COUNT_HINT_BIG = '上限 200 · N=200 本地约 40 分钟，可中途取消';
export function clampChapterCount(raw: number, fallback: number): number;
```
实现钉死：`const n = Math.round(Number(raw)); if (!Number.isFinite(n)) return fallback; return Math.min(CHAPTER_COUNT_CAP, Math.max(1, n));`（NaN/±Infinity→fallback；四舍五入后钳 [1,200]——ImitationProfilesSection.tsx:39 旧 `|| 12` 链路语义等价迁移）。

**Consumes：** 无（纯函数）。**下游：** 任务 2（server schema 引 CHAPTER_COUNT_CAP）、任务 3（三页面引 clampChapterCount/CHAPTER_COUNT_HINT）。

**步骤：**
- [ ] 1.1 Modify `packages/shared/test/text.test.ts` 追加 describe「chapterCount 钳制（DEC-2026-1130-02）」两用例（先红）：
  - `it('clampChapterCount 边界钉值')`：`clampChapterCount(200,12)===200`；`clampChapterCount(201,12)===200`；`clampChapterCount(51,12)===51`；`clampChapterCount(0,12)===1`；`clampChapterCount(-3,12)===1`；`clampChapterCount(Number.NaN,12)===12`；`clampChapterCount(Number.POSITIVE_INFINITY,12)===12`；`clampChapterCount(12.4,12)===12`；`clampChapterCount(12.5,12)===13`。
  - `it('常量钉值')`：`CHAPTER_COUNT_CAP===200`；`CHAPTER_COUNT_HINT_TREE==='上限 200 · 600s 内甜区 ≤150 章'`；`CHAPTER_COUNT_HINT_BIG==='上限 200 · N=200 本地约 40 分钟，可中途取消'`。
  - 核对：`pnpm --filter @inkforge/shared test` → 新 describe 红（函数不存在），既有用例全绿。
- [ ] 1.2 Modify `packages/shared/src/text.ts` 文件尾按 Produces 追加（含 DEC-2026-1130-02 注释）。核对：上一步 12 断言全绿。
- [ ] 1.3 `pnpm --filter @inkforge/shared typecheck` 零错误；`pnpm --filter @inkforge/shared test` 全绿。核对：卡出口。

---

## 任务 2：server 端 cap / 动态预算 / 超时 / 取消（apps/server）

**文件：**
- Modify `apps/server/src/http/schemas.ts`（:2 import、:166、:207）
- Modify `apps/server/src/http/routes.ts`（:44 import、新增 budget import、:68、:690-733、:736-782、:1221-1234）
- Modify `apps/server/src/imitation.ts`（:1-9 import、:35-38 deps、:45-53 baseReq、:79-88 蓝图段）
- Modify `apps/server/test/http/outline.test.ts`（追加 describe）
- Modify `apps/server/test/http/outline-tree.test.ts`（追加 describe）
- Modify `apps/server/test/imitation.test.ts`（既有 3 调用点补 providerConfig + 追加 describe）
- Modify `apps/server/test/http/imitation.test.ts`（追加用例）

**卡外禁改：** packages/shared/**（只 import）、apps/web/**、routes.ts 其他端点（尤其 :290 单卡展开上限、blueprint-suggest :508-687）、config.ts、pipeline/**（budget.ts 只 import 不改）。

**接口 Consumes / Produces：**
- Consumes：`estimateOutputBudget(targetChars, promptTokensEstimate, provider: ProviderConfig)`（budget.ts:19）、`abortOnDisconnect(reply, ac)`（close-abort.ts:8，routes.ts:26 已 import）、`CHAPTER_COUNT_CAP`（任务 1）。
- Produces：
  - schemas 三处 `.max(CHAPTER_COUNT_CAP)`（数值行为 = max(200)）。
  - `analyzeImitation` deps 扩展：`{ db: Database; provider: LlmProvider; providerConfig: ProviderConfig; signal?: AbortSignal }`；①②调用保持 `maxOutputTokens: 4096`、`timeoutMs: 900000`，③蓝图 `maxOutputTokens = estimateOutputBudget(input.chapterCount * 70, BLUEPRINT_INSTRUCTION(input.chapterCount).length, deps.providerConfig)`、`timeoutMs = clampDynamicImitationTimeout(该预算)`（=clamp(ceil(budget/30)*1000*1.2, 900_000, 2_400_000)）；三次调用均带 `signal: deps.signal`。
  - **outline-tree-suggest**：`const outputBudget = estimateOutputBudget(chapterCount * 25, slots.reduce((sum, s) => sum + s.budgetChars, 0), config.providers.local);`；`totalBudget = contextWindow - outputBudget - 500`；baseReq 改 `maxOutputTokens: outputBudget`、**`timeoutMs: 600000`（owner 点名钉死，不动态）**＋`signal: ac.signal`。
  - **outline-suggest**：同上但系数 70，且 **`timeoutMs = clampDynamicSuggestTimeout(该预算)`**（=clamp(ceil(budget/30)*1000*1.2, 600_000, 2_400_000)；helper 落 routes.ts 模块级，两行动态值共用一个即可、注明 DEC-2026-1130-02）。

**钉值：** outline-suggest 200 章输出预算 = `ceil(14000×4.0)+2048 = 58048`、超时 **2,322,000**；outline-tree 200 章 = `ceil(5000×4.0)+2048 = 22048`、超时 **600,000（固定，owner 点名）**；仿写 3 章 = `ceil(210×4.0)+2048 = 2888`→落回下限 **900,000**、仿写 200 章预算 58048→超时 **2,322,000**；outline-suggest 51 章预算 `ceil(3570×4)+2048=16328`→超时 **654,000**（N≤200 任意值下槽位合计 ≤45,700 远不触 `provider.contextWindow - prompt - 4096` 项，期望值确定）；三端点 cancel 链 = `abortOnDisconnect(reply, ac)` + provider `signal: ac.signal`（inject 测不出真断连，测试只断言 signal 实例接线）。

**步骤：**
- [ ] 2.1 Modify `apps/server/test/http/outline.test.ts` 追加 describe「DEC-2026-1130-02：上限 200 与预算/超时接线」（先红）。文件内新增两件：①模块级 `const blueprintText = (chapters: number): string => Array.from({ length: chapters }, (_, i) => \`# ${i + 1}\nGOAL: 第${i + 1}章目标\nBEATS:\n- 节拍一\n- 节拍二\nHOOK: 钩子${i + 1}\`).join('\n');`（沿 test/http/imitation.test.ts:20-22 先例）；②harness 工厂 `async function buildCapturingApp(blocks: number)`（独立 tmpdir 同 beforeAll 模式；模块级 `const calls: CompletionRequest[] = []`（`import type { CompletionRequest } from '../../src/llm/types'`）；plannerProvider 捕获式 inline provider：`calls.push(req)` 后返回 `{ text: blueprintText(blocks), usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' }`；返回 app，用例末 `await app.close()`）：
  - 用例① `it('chapterCount=201 → 400（放宽后仍守越界侧）')`：用既有 `app`（mock 返回 OUTLINE_TEXT 2 块即可，201 被 schema 挡不触 LLM）`POST /outline-suggest {chapterCount: 201}` → `expect(r.statusCode).toBe(400)`。
  - 用例② `it('chapterCount=51 放行（旧 400 回归）→ 200 且 51 块，动态超时钉 654000')`：`buildCapturingApp(51)` → POST `{chapterCount: 51}` → 200、`(r.json() as {outline: unknown[]}).outline` 恰 51 条；`calls.at(-1)` 断言 `req.maxOutputTokens === 16328`、`req.timeoutMs === 654000`。
  - 用例③ `it('chapterCount=200 → 200 且预算/超时/signal 钉值')`：`buildCapturingApp(200)` → POST `{chapterCount: 200}` → 200、outline 恰 200 条；`calls.at(-1)` 断言 `req.maxOutputTokens === 58048`、`req.timeoutMs === 2322000`、`req.signal instanceof AbortSignal`、`req.meta.step === 'summarize'`。
  - 核对：`pnpm --filter @inkforge/server exec vitest run test/http/outline.test.ts` → 用例②③红（现 max(50) 把 51/200 拒 400，到不了预算断言），用例①改前改后均绿（守卫），既有 3 用例绿。
- [ ] 2.2 Modify `apps/server/test/http/outline-tree.test.ts` 追加 describe「DEC-2026-1130-02」（先红），同 2.1 模式建独立 harness（plannerProvider 捕获式，返回 TREE_TEXT——`parseOutlineTree` 不校条数，章数无关）：
  - 用例① `it('chapterCount=201 → 400')`：POST `{chapterCount: 201}` → 400。
  - 用例② `it('chapterCount=200 → 200 树正常 + maxOutputTokens 22048 / timeoutMs 600000 / signal 接线')`：POST `{chapterCount: 200}` → 200、`tree.volumes` 长度 2（TREE_TEXT 夹具）；`calls.at(-1)` 断言 `maxOutputTokens === 22048`、`timeoutMs === 600000`、`signal instanceof AbortSignal`。
  - 核对：定向 vitest → 用例②红，既有 3 用例绿（用例①守卫恒绿）。
- [ ] 2.3 Modify `apps/server/test/imitation.test.ts`：文件头新增 `const LOCAL_PROVIDER = { name: 'local' as const, baseURL: 'http://x', apiKey: 'k', model: 'm', contextWindow: 524288, maxOutput: 8192, supportsJsonSchema: false };`；既有 3 处 `analyzeImitation({ db, provider }, ...)`（:78/:112/:118）改为 `analyzeImitation({ db, provider, providerConfig: LOCAL_PROVIDER }, ...)`（**断言零改动**）。核对：`pnpm --filter @inkforge/server exec vitest run test/imitation.test.ts` 既有 2 用例绿。
- [ ] 2.4 同文件追加 describe「DEC-2026-1130-02：预算分档与超时钉值」（先红）。文件内新增捕获式 provider 工厂：`function makeCapturing(texts: string[])` 返回 `{ provider, calls }`，其中 `calls: Array<{ maxOutputTokens: number; timeoutMs: number; signal?: AbortSignal }>`，每次 `complete` push `{ maxOutputTokens: req.maxOutputTokens, timeoutMs: req.timeoutMs, signal: req.signal }` 并按调用序返回 `texts[i]`：
  - 用例① `it('三调用预算分档：结构/文风 4096、蓝图 2888（3 章）；timeoutMs 恒 900000；signal 同一实例贯通')`：`const ac = new AbortController(); const { provider, calls } = makeCapturing([STRUCTURE_TEXT, RULES_TEXT, BLUEPRINT_TEXT]);` → `analyzeImitation({ db, provider, providerConfig: LOCAL_PROVIDER, signal: ac.signal }, { name: '预算分档', text: SAMPLE, chapterCount: 3 })` → `calls[0].maxOutputTokens===4096`、`calls[1].maxOutputTokens===4096`、`calls[2].maxOutputTokens===2888`、`calls.every((c) => c.timeoutMs===900000)` 为 true、`calls.every((c) => c.signal===ac.signal)` 为 true。
  - 用例② `it('chapterCount=200 → 蓝图 maxOutputTokens 58048，结构/文风仍 4096')`：独立实例 `const { provider: provider2, calls: calls2 } = makeCapturing([STRUCTURE_TEXT, RULES_TEXT, blueprintText200()])`（`blueprintText200` = 本文件内程序化生成 200 块，同 2.1 的 blueprintText；BLUEPRINT_TEXT 3 块过不了 parseOutline 的 200 块校验）→ chapterCount 200 → `calls2[2].maxOutputTokens===58048`、`calls2[0]/calls2[1]` 仍 4096、draft.blueprint 恰 200 条。
  - 核对：定向 vitest → 红。
- [ ] 2.5 Modify `apps/server/test/http/imitation.test.ts` 追加两用例（沿既有 harness）：
  - 用例① `it('chapterCount=201 → 400')`：POST `/api/imitation-profiles/analyze {name:'越界', text: SAMPLE, chapterCount: 201}` → 400（守卫用例：旧 max(50) 与新 max(200) 下均 400，防放宽时误改成放行）。
  - 用例② `it('chapterCount=200 全链路 → 200 且 draft.blueprint 200 块')`：新 app（summarizerProvider `sequence: [{text: STRUCTURE_TEXT}, {text: RULES_TEXT}, {text: blueprintText(200)}]`）→ POST `{name:'两百章', text: SAMPLE, chapterCount: 200}` → 200、draft.blueprint 恰 200 条。
  - 核对：定向 vitest → 用例②红（现 max(50) 对 200 拒 400）；用例①改前改后均绿。
- [ ] 2.6 Modify `apps/server/src/http/schemas.ts`：:2 import 并入 `CHAPTER_COUNT_CAP`；:166 与 :207 `.max(50)` → `.max(CHAPTER_COUNT_CAP)`。核对：2.5② 转绿（schema 放行即全链路通，mock sequence 已给足 200 块）；2.1②③ 仍红（maxOutputTokens/timeoutMs/signal 断言未满足，待 2.8）；2.1①、2.5①、既有 0→400 守卫仍绿。
- [ ] 2.7 Modify `apps/server/src/http/routes.ts`：:44 import 并入 `CHAPTER_COUNT_CAP`；新增 `import { estimateOutputBudget } from '../pipeline/budget';`；:68 `.max(50)` → `.max(CHAPTER_COUNT_CAP)`。
- [ ] 2.8 同文件 outline-suggest 路由（:690-733）：:695 `if (!body) return;` 之后插 `const ac = new AbortController();\nabortOnDisconnect(reply, ac);`；:706（slots 定义完）与 :707 之间插 `const outputBudget = estimateOutputBudget(chapterCount * 70, slots.reduce((sum, s) => sum + s.budgetChars, 0), config.providers.local);`（带 DEC-2026-1130-02 注释）；:707 改 `const totalBudget = config.providers.local.contextWindow - outputBudget - 500;`；模块级加 `const dynamicSuggestTimeout = (budget: number): number => Math.min(2_400_000, Math.max(600_000, Math.ceil(budget / 30) * 1200));`（注释标 DEC-2026-1130-02＋实测 30 tok/s 下限×1.2）；baseReq（:711-719）`maxOutputTokens: config.providers.local.maxOutput,` → `maxOutputTokens: outputBudget,`、`timeoutMs: 180000,` → `timeoutMs: dynamicSuggestTimeout(outputBudget),`、新增一行 `signal: ac.signal,`。核对：2.1②③ 绿（654000 / 2322000）。
- [ ] 2.9 同文件 outline-tree-suggest 路由（:736-782）：:742 后插 ac 两行（同 2.8）；:759 前插 `const outputBudget = estimateOutputBudget(chapterCount * 25, slots.reduce((sum, s) => sum + s.budgetChars, 0), config.providers.local);`；:759 改 `contextWindow - outputBudget - 500`；baseReq（:763-771）同 2.8 三处（maxOutputTokens= outputBudget、timeoutMs 600000、signal）。核对：2.2 两用例绿。
- [ ] 2.10 Modify `apps/server/src/imitation.ts`：import 区加 `import type { ProviderConfig } from './config';` 与 `import { estimateOutputBudget } from './pipeline/budget';`；:36 deps 类型扩为 `{ db: Database; provider: LlmProvider; providerConfig: ProviderConfig; signal?: AbortSignal }`；:45 baseReq 改 `(user: string, maxOutputTokens = 4096, timeoutMs = 900000) => ({ ..., maxOutputTokens, timeoutMs, signal: deps.signal, meta: ... })`（①②调用点不传第 2/3 参 → 仍 4096 / 900000）；:80 之后、:81 之前插两行（带注释「仅蓝图反推放大，结构/文风不动；DEC-2026-1130-02 实测 30 tok/s 下限×1.2」）：`const bpBudget = estimateOutputBudget(input.chapterCount * 70, BLUEPRINT_INSTRUCTION(input.chapterCount).length, deps.providerConfig);` 与 `const bpTimeout = Math.min(2_400_000, Math.max(900_000, Math.ceil(bpBudget / 30) * 1200));`；:81 `baseReq(bpUser)` → `baseReq(bpUser, bpBudget, bpTimeout)`、:85 修复重调同改。核对：2.4 两用例绿（N=3 时 bpTimeout 落回下限 900000，故「恒 900000」断言不破）、2.3 既有用例绿。
- [ ] 2.11 Modify routes.ts:1221-1234 仿写路由：:1226 `if (body.text...)` 块之后插 ac 两行；:1229 改 `const draft = await analyzeImitation({ db, provider, providerConfig: config.providers.local, signal: ac.signal }, body);`。核对：2.5①② 绿。
- [ ] 2.12 卡出口：`pnpm --filter @inkforge/server test` 全绿（重点无涟漪：blueprint-suggest.test.ts、blueprint-batch.test.ts、config.test.ts）；`pnpm --filter @inkforge/server typecheck` 零错误。预期外基线红 → 停下回报，不得擅自改断言。

---

## 任务 3：web 端钳制 / 取消 / 超时对齐（apps/web）

**文件：**
- Modify `apps/web/src/api/client.ts`（:100 附近常量+helper、:153/:158/:175 三方法）
- Modify `apps/web/src/pages/OutlineTreeSection.tsx`（:1 import、:23 后 abortRef、:30-44 suggest、:107 max、:112 附近 hint、:116 后取消按钮）
- Modify `apps/web/src/pages/NewBookIdeaPage.tsx`（:1 import、:25 后 abortRef、:58/:88 两调用点、:238 max、:231 附近 hint、:249 后取消按钮）
- Modify `apps/web/src/pages/ImitationProfilesSection.tsx`（:1/:8 import、:17 注释、:25 后 abortRef、:39-40、:169 max、:174 后 hint、:178 后取消按钮）
- Create `apps/web/src/pages/OutlineTreeSection.test.tsx`
- Modify `apps/web/src/pages/NewBookIdeaPage.test.tsx`（追加 describe）
- Modify `apps/web/src/pages/ImitationProfilesSection.test.tsx`（追加用例）

**卡外禁改：** apps/server/**、packages/shared/**（只 import 任务 1 产物）、client.ts 其他方法、三页面其余逻辑（保存/列表/导入流程本体）、既有测试断言。

**接口 Consumes / Produces：**
- Consumes：`clampChapterCount(raw: number, fallback: number): number`、`CHAPTER_COUNT_HINT`（任务 1，`@inkforge/shared` 导入）。
- Produces（client.ts 模块级，api 对象定义之前）：
```ts
// DEC-2026-1130-02：前端侧只做「最坏串行总和之上」的安全网（服务端先掐，取消钮才是用户控制）；signal=页面级取消
const SUGGEST_TIMEOUT_MS = 4_800_000; // 2×2,400s：suggest 单请求最坏两次串行调用（首调+修复重试），须恒大于服务端动态上限
const ANALYZE_TIMEOUT_MS = 9_600_000; // 4×2,400s：仿写 analyze 最坏四次串行调用（结构/文风/蓝图/修复）
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
```
- 三方法新签名（可选参数，向后兼容，不破坏既有调用）：
```ts
suggestOutline: (bookId: string, body: OutlineSuggestBody, signal?: AbortSignal) => ...   // init 加 signal: withTimeout(signal, SUGGEST_TIMEOUT_MS)
suggestOutlineTree: (bookId: string, body: OutlineTreeSuggestBody, signal?: AbortSignal) => ...
analyzeImitation: (body: ImitationAnalyzeBody, signal?: AbortSignal) => ...               // init 加 signal: withTimeout(signal, ANALYZE_TIMEOUT_MS)
```

**钉值：** 超限提示文案模板统一 `章数已按 ${count} 章处理（${HINT}）`，其中 **HINT 按入口取**：大纲树用 `CHAPTER_COUNT_HINT_TREE`、新书蓝图与仿写反推用 `CHAPTER_COUNT_HINT_BIG`（两常量已在任务 1 定值，本卡只 import 不重定义）；取消按钮文案「取消生成」（variant="secondary"）；页面级取消静默——catch 分支 `if (ac.signal.aborted) return;`（沿 BookDetailPage.tsx:725 先例，busy 由 finally 复位）；输入 HTML max 200 与 shared cap 同源一致；甜区提示 span `<span className="text-xs text-muted">{HINT}</span>`。

**步骤：**
- [ ] 3.1 Modify `apps/web/src/api/client.ts`：api 对象前插 Produces 常量+helper；`suggestOutline`/`suggestOutlineTree`/`analyzeImitation` 按新签名改（init 加 signal）。核对：`pnpm --filter @inkforge/web typecheck` 零错误（可选参数不破坏既有调用点）。
- [ ] 3.2 Create `apps/web/src/pages/OutlineTreeSection.test.tsx`（先红）：harness 沿 ImitationProfilesSection.test.tsx 模式（`renderSection` 包 QueryClientProvider、`jsonResponse`、`calls: Array<{url, init}>`、fetch stub：`GET /api/books/<id>/outline-tree → { tree: null }`、`POST /outline-tree-suggest → { tree: { volumes: [] }, source: 'llm' }`）：
  - 用例① `it('超上限钳制：输入 201 → 提交 body {chapterCount: 200}')`：`fireEvent.change(screen.getByLabelText('大纲总章数'), { target: { value: '201' } })` → 点「AI 生成大纲树」→ `await waitFor` 后取 POST call，`JSON.parse(String(init.body))` `toEqual({ chapterCount: 200 })`。
  - 用例② `it('51 放行（旧 HTML max=50 反向封顶解除）→ body {chapterCount: 51}')`：同法输入 '51' → body `toEqual({ chapterCount: 51 })`。
  - 用例③ `it('0 钳到下界 → body {chapterCount: 1}')`：输入 '0' → body `toEqual({ chapterCount: 1 })`。
  - 用例④ `it('signal 接线 + busy 中「取消生成」按钮')`：fetch stub 对 POST 返回 `new Promise(() => {})`（pending）→ 点生成 → POST call 的 `init.signal instanceof AbortSignal` 为 true → `expect(screen.getByRole('button', { name: '取消生成' })).toBeTruthy()`。
  - 核对：`pnpm --filter @inkforge/web exec vitest run src/pages/OutlineTreeSection.test.tsx` → 全红（组件未接 clamp/取消）。
- [ ] 3.3 Modify `apps/web/src/pages/OutlineTreeSection.tsx`：`import { useRef, useState } from 'react';`、`import { CHAPTER_COUNT_HINT_TREE, clampChapterCount } from '@inkforge/shared';`（本卡三处文案/ span 用该常量）；:23 后加 `const abortRef = useRef<AbortController | null>(null);`；suggest() 重写为：置 busy 后 `const ac = new AbortController(); abortRef.current = ac;` → `const count = clampChapterCount(chapterCount, 12); if (count !== chapterCount) setMsg(\`章数已按 ${count} 章处理（${CHAPTER_COUNT_HINT}）\`);` → `api.suggestOutlineTree(bookId, { chapterCount: count }, ac.signal)`；catch 分支首行加 `if (ac.signal.aborted) return;`；:107 `max={50}` → `max={200}`；:112 `/>` 后（label 内）插 hint span；:116（AI 生成大纲树 Button 之后）插 `{busy && <Button variant="secondary" size="sm" onClick={() => abortRef.current?.abort()}>取消生成</Button>}`。核对：3.2 四用例绿。
- [ ] 3.4 Modify `apps/web/src/pages/NewBookIdeaPage.tsx`：`import { useMemo, useRef, useState } from 'react';`、shared import 并入 `CHAPTER_COUNT_HINT_BIG, clampChapterCount`（:7 renderBlueprintText 同行）；:25 后加 abortRef；`start()`（:69-97）：置 busy 后建 ac 赋 abortRef，:88 改 `api.suggestOutline(book.id, { chapterCount: clampChapterCount(chapterCount, 8) }, ac.signal)`，catch（:92）首行加 aborted 分支；`onImportApplied`（:46-67）：同构建 ac 赋 abortRef，:58 改 `api.suggestOutline(result.bookId, { chapterCount: clampChapterCount(chapterCount, 8) }, ac.signal)`，catch（:62）首行加 aborted 分支；:238 `max={50}` → `max={200}`；:241 `/>` 后插 hint span；:249（建书并生成蓝图 Button 之后、busy 提示 p 之前）插取消按钮（无 size prop，同卡片主按钮形）。核对：typecheck 过。
- [ ] 3.5 Modify `apps/web/src/pages/NewBookIdeaPage.test.tsx` 追加 describe「章数上限 200（DEC-2026-1130-02）」（沿 :60-84 用例模式）：
  - 用例① `it('输入 201 → outline-suggest body {chapterCount: 200}')`：填书名 + 章节数 '201' → 点「建书并生成蓝图」→ `calls.find((c) => c.url.endsWith('/outline-suggest'))` body `toEqual({ chapterCount: 200 })`。
  - 用例② `it('busy 中「取消生成」按钮渲染')`：outline-suggest stub 返回 pending promise → 点建书 → `getByRole('button', { name: '取消生成' })` 存在。
  - 核对：定向 vitest → 两用例红 → 3.4 后绿；既有用例（:83 body {chapterCount: 2}、:275 默认 8）不受扰。
- [ ] 3.6 Modify `apps/web/src/pages/ImitationProfilesSection.tsx`：:8 shared import 并入 `CHAPTER_COUNT_HINT_BIG, clampChapterCount`；`import { useRef, useState } from 'react';`；:17 注释改为「输入过程不干预，提交时钳 [1,200]、非法回退 12（DEC-2026-1130-02）」；:18 后加 abortRef；analyze()（:25-48）：置 busy 后建 ac 赋 abortRef，:39-40 替换为 `const raw = Math.round(Number(chapterCount)); const count = clampChapterCount(Number(chapterCount), 12); if (Number.isFinite(raw) && raw !== count) setMsg(\`章数已按 ${count} 章处理（${CHAPTER_COUNT_HINT}）\`);` 与 `const r = await api.analyzeImitation({ name: name.trim(), text, chapterCount: count }, ac.signal);`；catch（:43）首行加 aborted 分支；:169 `max={50}` → `max={200}`；:174 `/>` 后插 hint span；:178（拆解分析 Button 之后）插取消按钮。核对：typecheck 过。
- [ ] 3.7 Modify `apps/web/src/pages/ImitationProfilesSection.test.tsx` 追加两用例（沿 :102-127 模式）：
  - 用例① `it('章数 201 → body.chapterCount 200（旧 Math.min(50) 反向封顶解除回归）')`：填名+样本+章数 '201' → 点拆解 → analyze call body `expect(body.chapterCount).toBe(200)`。
  - 用例② `it('章数 51 → body.chapterCount 51')`：同法 → `toBe(51)`。
  - 核对：`pnpm --filter @inkforge/web test` 全绿——新增两用例绿、既有 4 用例（含 :125 'abc'→12）原样绿。
- [ ] 3.8 卡出口：`pnpm --filter @inkforge/web test` 全绿；`pnpm --filter @inkforge/web typecheck` 零错误。预期外基线红 → 停下回报。

---

## 任务 4：DEC 归档与批次收口（docs）

**文件：**
- Modify `docs/decision-log.md`（:963 DEC-2026-1130-01 条目之后追加；已核当日仅 1130-01 占用，**DEC-2026-1130-02 空闲**）

**卡外禁改：** 一切源码与测试（收口验证只读执行）。

**步骤（依赖任务 2、3 均合入）：**
- [ ] 4.1 Modify `docs/decision-log.md` 追加条目 `## DEC-2026-1130-02 [OWNER] chapterCount 上限 50→200 与长请求加固（2026-11-30）`，正文必含：①cap 200 三处对齐＋shared `CHAPTER_COUNT_CAP=200` 单一真值源；②三调用点接 estimateOutputBudget（树系数 25、蓝图/仿写反推系数 70，钉实测上沿；`totalBudget` 反推式改用动态 outputBudget 的口径对齐结论=行为零变化、防小窗口 provider 触底）；③超时 suggest 180s→600s、仿写 900s 保持不降级（主模型裁量理由：4 次串行×900s 最坏、量级最大、既有基线，降级即回归）；④三端点 abortOnDisconnect→signal 贯通＋前端 withTimeout（1200s/3600s）＋三输入 clampChapterCount（移除 Math.min(50) 反向封顶）＋默认值 12/8/12 不动；⑤单卡 50 章/全局 300 章上限（decision-log:502）不改代码——200 章书 ≥4 张滚动卡覆盖属输入形态约束，UI 甜区提示已含；关联 Refs：DEC-2026-1126-06（helper 来源）、DEC-2026-1130-01（当日前行号基线）、计划真值本文件路径。
- [ ] 4.2 批次验证链（硬序，主模型或收口执行者）：`pnpm lint` → `pnpm --filter @inkforge/shared test && pnpm --filter @inkforge/server test && pnpm --filter @inkforge/web test` → `pnpm typecheck` → `pnpm build:web` → 冒烟（dev 8787 `GET /api/health` 200）→ `pnpm audit --prod` 比基线零新增。任一环失败即停。
- [ ] 4.3 GUI 黑盒（web-gui-tester，目验前先调 lessons；隔离测试书）：三入口验证——①OutlineTreeSection 输 201 → 提示「章数已按 200 章处理」+ 甜区 span「上限 200 · 600s 内甜区 ≤150 章」可见；②NewBookIdeaPage 生成中「取消生成」按钮可点且界面复位（span 显「上限 200 · N=200 本地约 40 分钟，可中途取消」）；③ImitationProfilesSection 输 300 → 拆解按 200 章发起；提交信息注明「GUI 已验证」。
- [ ] 4.4 code-review（≥3 文件触发）→ 修正 → 提交五步（执行者仍只 commit 不 push，push 由 owner 流程收口）。

---

## 派发表

| 卡 | 改动文件集 | 前置 | 关键交付物 |
|---|---|---|---|
| 任务 1 shared util | packages/shared/src/text.ts、packages/shared/test/text.test.ts | 无（先派） | 12 断言全绿：clamp 边界 + 常量钉值 |
| 任务 2 server | schemas.ts、routes.ts、imitation.ts ＋ outline.test.ts / outline-tree.test.ts / imitation.test.ts / http/imitation.test.ts | 任务 1 合入 | 201→400、51/200→200、58048/22048/2888 预算钉值、树固定 600000／蓝图动态 654000·2322000／仿写恒 900000（N=3）、signal 接线 |
| 任务 3 web | client.ts、OutlineTreeSection.tsx、NewBookIdeaPage.tsx、ImitationProfilesSection.tsx ＋ OutlineTreeSection.test.tsx(Create) / NewBookIdeaPage.test.tsx / ImitationProfilesSection.test.tsx | 任务 1 合入（与任务 2 并行） | 前端钳制三用例、取消按钮、withTimeout 接线、旧反向封顶解除回归 |
| 任务 4 收口 | docs/decision-log.md | 任务 2、3 均合入 | DEC-2026-1130-02 归档 + 验证链硬序全过 + GUI 黑盒 |

**并行互斥性结论：** 任务 2（仅 apps/server/**）与任务 3（仅 apps/web/**）文件集零交集，可同工作树并行；二者共同依赖任务 1（packages/shared，先行合入）；任务 4 独占 docs/。无任何文件被两张并行卡同时触碰。

---

## 追加清理批 D1–D4（2026-11-30 owner 裁决：语义在 util 层统一＋复制粘贴连测试侧一起收，push 等实测点头）

双轴评审落点：Standards 六条判断题（零硬违规）、Spec 一条实质不一致（仿写 `|| 12` 造成入口分叉）。owner 裁：**≤0 视为非法输入 → 回退各入口默认值**，三入口语义统一。

| 卡 | 改动文件集 | 前置 | 关键钉值 |
|---|---|---|---|
| **D1** shared util 语义（card-cap200-d1-util-semantics.md） | packages/shared/src/text.ts、packages/shared/test/text.test.ts | 无（与 D3 并行首发） | `clampChapterCount`：Number(raw) 非有限或 **≤0 → fallback**；否则 round 后钳 [1,200]。断言改钉 `(0,12)===12`、`(-3,12)===12`，新增 `(0.4,12)===1` |
| **D3** server 超时公式收拢（card-cap200-d3-timeout-helper.md） | apps/server/src/pipeline/budget.ts、routes.ts、imitation.ts | 无（与 D1 并行首发） | budget.ts 加 `estimateRequestTimeoutMs(outputBudgetTokens, floorMs)`；routes 传 floor 600_000、imitation 传 900_000。**测试钉值零改动**（654000/2322000/900000） |
| **D2** web setup 集中（card-cap200-d2-web-setup.md） | apps/web/vite.config.ts、apps/web/test/setup.dom.ts(新建)、三测试文件删内联 polyfill、OutlineTreeSection.test.tsx 用例③改钉 12、仿写补空串→12 用例 | **D1 合入后** | setupFiles 指向新文件；polyfill 一份；基线只增不减 |
| **D4** server 测试夹具收拢（card-cap200-d4-server-fixtures.md） | apps/server/test/fixtures/plannerHarness.ts(新建)＋outline/outline-tree/http-imitation/imitation 四测试文件改 import | 无（与 D2 并行；纯重构，断言零改动） | blueprintText(n)、makeCapturing(texts)、harness 工厂上收；用例数不减 |

执行通道＝hy4 限时窗（至 12-02，闸门绿）；观察窗已过、并行度 2 → 首发 D1∥D3，落地验收后发 D2∥D4。本批五枚＋D1–D4 全部只 commit 不 push，push 等 owner 实测点头。
