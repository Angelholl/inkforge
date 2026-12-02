# 卫生批锚点调研报告（R-HY，2026-12-03）

（code-reader 产出，主审代落盘 2026-12-03；报告全文由调研员回报转录）

## 调研结论
十项全部找到锚点，无未找到项。web 卡（项 1-4+11 判类文案）与 server 卡（项 5-10）文件集聚合乎预期形态；web 侧另发现夹具重复实为 12 文件（非 4），体量均行数级。

## 逐项现状

### ① useRunEvents `void steps` 死代码
- 现状：`apps/web/src/hooks/useRunEvents.ts:37-43` 构造了 `steps` 过滤数组后仅 `void steps;` 丢弃，实际走 39-44 行的 `(step, attempt)` 唯一化路径；第 38 行注释「以 (step, attempt) 唯一化」已描述现行逻辑，37 行过滤残留即死代码+注释漂移。
- 改动面：删 37-38 行过滤与 43 行 `void steps`，约 3 行，注释级。
- 测试建议：docs/注释级豁免；既有 `RunPage.test.tsx` 冒烟即可。

### ② RunPage 回退轮询相对路径无效
- 现状：`apps/web/src/pages/RunPage.tsx:29` 回退轮询 `fetch(\`/api/runs/${runId}\`)` 缺 `API_BASE` 前缀（同文件 useRunEvents.ts:56 用了 `${API_BASE}/api/runs/...`），非 vite 代理环境下请求打到页面自身域名丢响应。
- 改动面：1 行（补 API_BASE import + 模板串）。
- 测试建议：带回归——断言轮询 fetch URL 含 API_BASE（可仿 RunPage.test.tsx fetchMock 捕 url）。

### ③ `→ 404` 错误消息嗅探
- 现状：唯一嗅探点 `RunPage.tsx:23`：`String(fetchError.message).includes('→ 404')`。消息产生源在 `apps/web/src/api/client.ts`（95 行注释给出格式 `"METHOD url → STATUS: 这里"`）。结构化方向：req 抛错改为带 status 属性的 ApiError，RunPage 改判 `err.status === 404`。
- 改动面：client.ts 错误类 + RunPage.tsx:23 判定，约 10-20 行；client.ts:95 注释同步。
- 测试建议：带回归（fetchError 404 路径断言），其余错误路径不受影响冒烟。

### ④ SSE-404 探测分支零测试覆盖
- 现状：探测分支在 `useRunEvents.ts:51-68`（onerror -> GET 探测 -> 404 置 notFound）。现有测试 `RunPage.test.tsx:7-8` 注释明言「本卡不触发 onerror，走 GET 404 路径」，即仅覆盖 useRunEvents.ts:59 之外的查询 404 降级；hooks 目录无任何 test 文件（glob `apps/web/src/hooks/*.test.*` 零命中）。
- 改动面：新建 `apps/web/src/hooks/useRunEvents.test.tsx`，仿 RunPage.test.tsx 的 FakeEventSource（:8）但触发 onerror，约 40-60 行。
- 测试建议：即本项测试本体（新增测试，基线只增）。

### ⑤ deleteBook 缺两新表清理
- 现状：清理清单 `apps/server/src/db/repositories/books.ts:402-415` 共 13 表，无 `contract_versions`/`prompt_snapshots`。两表定义 `apps/server/src/db/migrations/0018_contract_snapshots.sql:5-13`：均无外键（注释 :3 明言 id/FK 用 TEXT 无 FK 约束），按 book_id/run_id 关联，删书必留孤儿。routes.ts:160 调 deleteBook 前已有 activeRun 409 守卫（routes.ts:159），故孤儿仅来自历史 run 已终止的书。
- 改动面：books.ts:415 前插 2 条子查询式 DELETE（仿 402-404 形态），约 2 行。
- 测试建议：带回归——建书跑 run 写契约快照后 deleteBook，断言两表零残留（放 db 仓库测试）。

### ⑥ routes 钉版样板三处收拢
- 现状：`tryCompileContract` 定义 `apps/server/src/http/routes.ts:877`（单行箭头函数，含 error/null union 返回），三调用点 :891、:995、:1027，各处大概率重复「compile 后写 contract_versions/prompt_snapshots/回写 runs.contract_hash」样板（收拢时顺带覆盖项⑤的两表写入即可，一处函数体）。
- 改动面：routes.ts 内提取一个写库辅助函数，三调用点改调用，约 20-30 行净变化。
- 测试建议：既有 routes 测试覆盖（钉版幂等/对账断言已有则够），否则补一条三端点钉版写入断言。

### ⑦ 测试夹具共享化
- 现状：卡面记「四文件」，实测 `function jsonResponse` 复制于 **12 个** web 测试文件（签名完全同形）：components/DistillProfilesShell.test.tsx:11、components/RunAsideCard.test.tsx:27、pages/BookDetailPage.test.tsx:66、pages/DashboardPage.test.tsx:8、pages/DistillPage.test.tsx:7、pages/ForeshadowingsSection.test.tsx:15、pages/ImitationProfilesSection.test.tsx:15、pages/NewBookIdeaPage.test.tsx:12、pages/OutlineTreeSection.test.tsx:6、pages/PlotProfilesSection.test.tsx:15、pages/SettingsPage.test.tsx:13、pages/SpectrumProfilesSection.test.tsx:16。web src 下无任何现成共享 helper 目录（glob test-utils/helper 零命中）。
- 改动面：新建 `apps/web/src/test/httpStubs.ts` 导出 jsonResponse，12 文件改 import、各删 3 行本地定义，约 40 行净删。
- 测试建议：纯测试基建重构，行为零变化，靠全量 web 测试跑绿豁免专项回归。

### ⑧ ContractSourceError source union 收紧
- 现状：`apps/server/src/contract/types.ts:73-81`，`source: string` 宽类型。实际取值集（grep 全量）：'book'、'description'、'style'、'style.rulesText'、'style.dims'、'voice'、'landingWords'（collect.ts:18-47、compile.ts:16-56）。
- 改动面：types.ts 定义 `export type ContractSource = 'book' | 'description' | 'style' | 'style.rulesText' | 'style.dims' | 'voice' | 'landingWords'` 并替换参数类型，约 5 行；两消费文件零改（字面量全兼容）。
- 测试建议：类型级收窄，tsc 编译即验证，豁免专项测试。

### ⑨ open.test.ts 首用例标题陈旧
- 现状：`apps/server/test/db/open.test.ts:38` 标题「迁移后 user_version=13、WAL 开启、18 个核心对象存在、0007/0009 列在场、幂等」。迁移目录现有 18 个 sql（0001-0018），user_version 实为 18——「写 13 实 18」确认；断言体（:40 起）若已改 18 则仅标题漂移（执行时核对 :40 后断言值）。
- 改动面：1 行标题字符串。
- 测试建议：docs/注释级豁免。

### ⑩ draft 侧 pickBudgetProfile 接线挂账锚点
- 现状（仅确认锚点）：`apps/server/src/config.ts:166` 定义 `pickBudgetProfile`；现状接线仅两处——`apps/server/src/contract/collect.ts:49`（gateParams.budgetProfile）与 `apps/server/src/quality/l1.ts:29`；`apps/server/src/contract/types.ts:12` 注释钉「pickBudgetProfile(config.providers.local.contextWindow)（config.ts:163-165）」。draft/上下文组装侧无接线，与「W1 已裁本批不接线」表述一致，锚点即 types.ts:12 + collect.ts:49。测试钉值在 `apps/server/test/config.test.ts:191-195`。
- 改动面：本批零改动（挂账确认项）。

### ⑪ 融合门 409 判类文案正则
- 现状：`apps/web/src/fusionGate.ts:72` 用正则 `/→ 409:/.test(msg)` 判 stale（消息来自 client.ts 同一 `→ STATUS` 格式），命中则整句替换为 `STALE_GATE_MESSAGE`（fusionGate.ts:5 单一来源）；服务端 409 源 `apps/server/src/http/routes.ts:1698`（`reason: 'stale-fingerprint'`）。结构化方向与项③同源：改判 `err.status === 409 && err.body.reason === 'stale-fingerprint'`（client.ts:95 注释已提示可读结构化 body）。
- 改动面：与项③合并做（同一次 client.ts 错误结构化），fusionGate.ts:69-72 约 5 行；覆盖测试 `FusionGateDialog.test.tsx:239-241` 需同步 stub 形态。
- 测试建议：带回归（409 stale 文案整句替换用例保留改写）。

### L0 重复票卡面定位
- `docs/design/card-l0-augment.md`（内容=script_consistency + shrink_guard 两项，对应已存在的 card-shrink-guard-85.md 等后续卡，属重复票）。未删，仅定位；`docs/design/` 下 glob `*augment*` 仅此一份。

## 拆卡建议（第 5 项输入）
- **web 卡一张**：项①②③④⑦⑪（文件集：useRunEvents.ts、RunPage.tsx、api/client.ts、fusionGate.ts、新建 hooks 测试 + test/httpStubs.ts；估 150-250 行含测试）。项③⑪合并为一次 client.ts 错误结构化是本卡唯一有耦合的决策点。
- **server 卡一张**：项⑤⑥⑧⑨（文件集：books.ts、routes.ts、contract/types.ts、open.test.ts；估 40-60 行）。互斥性好，两卡无共同改动文件。
- 回归必带：②⑤⑪（行为变更）；③④为新增测试；①⑦⑨为删改/重命名，跑全量豁免；⑧tsc 即验。

## 未找到项与已试搜索词
无未找到项。备注两处与卡面描述偏差：夹具重复实为 12 文件（卡面记 4，搜索词 `function jsonResponse`）；docs/design 下 L0 augment 重复票仅 1 份文件。
