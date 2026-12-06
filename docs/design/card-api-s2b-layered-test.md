# 卡 S2-B：双层连接测试 POST /api/profiles/:id/test（探活 10s/真测 180s）+ probe.ts + UI 两层展示

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S2-B（:800-856，本卡为其提取；**计划文与卡面冲突处以本卡为准**，裁决见下）；裁决 DEC-2026-1206-02；锚点依据=`docs/design/research-api-s2a-anchors-1206.md`（HEAD dfb3ec2）+ S2-A 合入后现值（commit 1991663）。
> **前置：S2-A 已合入（HEAD 见 git log；基线 server 1175/127、web 293 全绿，主审实测）；listModels/DiscoveredModels 在场（S2-A Produces）。**
> **行号重锚：语义锚点为主、行号为辅；实读发现行号漂移即按锚点（符号名/注释/相邻代码）定位并在报告注明，勿硬套。**

## 计划文不一致与补充裁决（主审，执行者照本卡执行勿回翻计划纠结）

- **D1B**：计划改动文件清单漏 `client.ts`（testProfileConnection 方法唯一消费面）与 `SettingsPage.test.tsx`（web 用例载体——计划步骤 :851「web 补一条渲染测试」无独立文件可落）；本卡钉全封闭清单 **7 文件**。
- **D2B（UI 按钮语义，计划歧义调和）**：计划 :824「面板『测试连接』按钮→展示两层结果」与既有「测试连接」按钮（草稿值语义，owner 12-01 令，走冻结的 /api/settings/test）并存歧义——裁决=**双按钮并存**：既有「测试连接」（草稿值，零改动）保留；**新增「测试 Profile 连接」按钮（仅编辑态 draft.id 非空可用）**→ 两层结果展示。owner 12-01 面零破坏；若 owner 后偏好收敛为单按钮，GUI 实测轮再裁（返工成本低）。
- **D3B（探活 401/403 语义）**：计划 :821「任意 HTTP 响应（含 404）=ok:true」字面涵盖 401/403，但 listModels 对 401/403 throw（S2-A D4''）——钉：probe 层 catch ProviderError 分流：**kind 'network'（超时/网络）→ probe.ok=false 短路**；**kind 'other' 带 status（401/403 等任何 HTTP 响应）→ probe.ok=true**（端点可达=连通成立），detail 记 status（key 问题由真测层暴露——用例 1/5 语义自洽）。
- **D4B（真测总预算语义）**：layer2 走 createAnthropicProvider().complete()（含 withRetry 现状语义，卡不碰 retry）——anthropic.ts signal 构造（:50 AbortSignal.any）在 withRetry 挂点（:57）**之前=单次构造跨尝试共享**→ REALTEST_TIMEOUT_MS=180000 为**总预算**（非 3×180s）；执行者实证确认并在报告注明（用例 3/7 捕获 timeoutMs===180000 红线）。
- **D5B（端点 502 语义收窄）**：testProfile 内部全捕获（层失败=数据非异常，200 LayeredTestResult）——端点 catch 仅兜底意外异常 → 502 { error }（计划「ProviderError（profile 不可解析）→502」收窄为兜底语义；404 无 profile 文案沿「profile 不存在：${id}」前缀族）。
- **D6B（GUI 条款）**：计划 :851「GUI 黑盒走查」——按 11-24 分工令+S2-A 先例裁为：**卡级链必绿+commit 注明「GUI 未验证（按钮面延 S2 切片收口 owner 实测）」**；GUI 实测点位记入批次账（与 S2-A 按钮面合并呈 owner）。
- **D7B（补集审计，L-20261206-01 应用）**：全卡增量式（新端点/新文件/新按钮）；既有「测试连接」按钮与 /api/settings/test 端点**冻结零改动**（计划 :806/:845 钉死）；settings.test.ts 的 settings/test 三例、ProfilesPanel testConnection 相关既有 web 用例零改动保持绿=钉；stubFetchWithProfiles 追加分路勿破既有分路。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server **1175**（127 文件）、web **293**（主审 S2-A 收口实测）；删除测试用例禁止。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序；`pnpm lint` 基线 exit 0；lint 红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息用步骤节钉死条目，正文 `verify:` 实跑读数。
- 卡外问题即停待裁决。
- key 安全（沿 S2-A D4''）：probe/realTest 的 detail 文案零 key 回传；测试不落盘（计划 :845）；日志零 key。
- 隔离纪律（L-20261206-02）：若需起 server 验证，env 先于启动+启动前断言（dataDir≠默认+端口≠8787/8788）+启动-查杀-清理同脚本。

## 根因

现连接测试只有单层真测且 timeoutMs 10000 硬编码——本地冷启动首请求含模型加载实测 84.9s（DEC-2026-1114-02），20s 探针都曾误判离线；SubTrans 参考要点 6：轻探活（GET models 任意响应=通）+ 真连通测试（极小 chat），两层超时分开设。

## 改动文件（封闭清单，7 文件）

- Create `apps/server/src/llm/probe.ts`
- Modify `apps/server/src/http/routes.ts`（profiles 区块追加 POST /api/profiles/:id/test；**/api/settings/test 冻结零改动**）
- Create `apps/server/test/llm/probe.test.ts`（node:http stub 沿 anthropic.test.ts:28-45 先例）
- Modify `apps/server/test/http/profiles.test.ts`（端点用例，沿发现用例 describe/inject 手法）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（「测试 Profile 连接」按钮+两层结果展示，D2B 双按钮）
- Modify `apps/web/src/api/client.ts`（testProfileConnection 方法+LayeredTestResult DTO，getProfileModels 后追加）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（web 渲染用例）

## 改法（签名与钉值，计划 :811-824 原文）

```ts
// apps/server/src/llm/probe.ts
export const PROBE_TIMEOUT_MS = 10000;      // 轻探活短超时（不涉及模型加载）
export const REALTEST_TIMEOUT_MS = 180000;  // 真测长超时（>84.9s 冷启动先例 + 余量；不得沿用 10s）
export interface LayeredTestResult {
  probe:    { ok: boolean; detail: string };            // detail：'GET /models 200（N 个模型）' / '404（不支持发现，不影响连通）' 等
  realTest: { ok: boolean; detail: string; latencyMs: number }; // detail：成功含回包模型名；失败含 cause.code
}
export async function testProfile(prof: LlmProfile): Promise<LayeredTestResult>;
```

testProfile 语义（逐条钉死）：
- **层1 探活**：`listModels(prof, PROBE_TIMEOUT_MS)`（S2-A Produces，零 retry import 沿其语义）——
  - 成功（supported:true）→ `probe={ok:true, detail:'GET /models 200（N 个模型）'}`（N=models.length）；
  - supported:false（404/405）→ `probe={ok:true, detail:'404（不支持发现，不影响连通）'}`；
  - ProviderError kind 'other' 带 status（401/403 等，D3B）→ `probe={ok:true, detail:'GET /models ${status}（可达）'}`；
  - ProviderError kind 'network'（超时/网络）→ `probe={ok:false, detail:<message>}` **短路**：realTest=`{ok:false, detail:'skip（探活未通过）', latencyMs:0}`，不发 chat（用例 4 请求计数===0 钉）。
- **层2 真测**：`createAnthropicProvider(投影).complete({ system:'ping', user:'ping', temperature:0, topP:1, maxOutputTokens:1, timeoutMs:REALTEST_TIMEOUT_MS, meta:{ step:'draft' } })`——
  - 投影 ProviderConfig（沿 resolve.ts provider 投影先例）：`{ name:'local', baseURL:prof.baseUrl, apiKey:prof.keyRef, model:prof.model, contextWindow:prof.overrides?.contextWindow ?? getPreset(prof.presetId).defaultContextWindow, maxOutput:prof.overrides?.maxOutput ?? getPreset(prof.presetId).defaultMaxOutput, supportsJsonSchema:false }`；
  - latencyMs=complete 前后实测（Date.now 差）；
  - 成功 → `{ok:true, detail:含回包文本标记（如 'chat ok：'+text.slice(0,50) 或回包模型名——用例 2 钉 detail 含回包内容标记）}`；
  - 失败（ProviderError 任何 kind）→ `{ok:false, detail:含 cause.code/message（用例 5 钉子串 'anthropic http 401'）}`——**真测失败是数据不是异常，testProfile 不 throw**（D5B）。
- 端点（routes.ts profiles 区块内追加）：`POST /api/profiles/:id/test` → 无此 id 404 `{ error:'profile 不存在：${id}' }`；否则 `testProfile(profile)` → 200 LayeredTestResult（**真测失败也 200**）；catch 兜底意外异常 → 502 { error }（D5B）。只读端点：零写 providers.json、零落盘。
- 最坏时长≈190s（探活 10s+真测总预算 180s，D4B）——本地直连无网关层；UI loading 态须支撑长挂（按钮 loading+aria-busy 惯例）。

UI（D2B 双按钮）：
- client.ts：`testProfileConnection(id): Promise<LayeredTestResult>`（POST /api/profiles/${id}/test，body '{}'——沿 deleteProfile 空体先例防 Fastify 拒）。
- ProfilesPanel：「测试 Profile 连接」按钮（**仅编辑态 draft.id 非空可用**，新建态 disabled+沿「保存 profile 后可编辑」提示族或同等提示）；点击→loading（支撑 ~190s）→两层展示：探活行（ok 徽标+detail）、真测行（ok 徽标+detail+`延迟 ${latencyMs}ms`）；失败行 tone= danger/ok 沿既有 testMsg/testError 惯例。既有「测试连接」（草稿值）按钮与其 testMsg/testError 展示**零改动**。

## 先红后绿回归测试

计划用例 1-7（probe.test.ts node:http stub；端点用例落 profiles.test.ts）：
1. `探活任意响应=通：上游 404 → probe.ok===true 且 realTest 照常执行`（chat 请求计数≥1）。
2. `真测成功：stub 极小 chat 回包 → realTest.ok===true、latencyMs≥0、detail 含回包内容标记`。
3. `真测超时不沿用 10s：断言 complete 收到 timeoutMs===REALTEST_TIMEOUT_MS（180000）`（捕获入参；现状红线钉死；与 7 合并断言——stub chat 延迟 200ms+捕获值 180000=冷启动慢响应通过语义）。
4. `探活超时短路：GET 不响应（>PROBE_TIMEOUT_MS）→ probe.ok===false 且 realTest.detail==='skip（探活未通过）'、不发 chat`（chat 请求计数===0；stub GET 挂起+PROBE_TIMEOUT_MS 测试内调短手法自定——若 listModels timeoutMs 不可注入则 stub 侧挂起>10s 真实等待，报告注明耗时）。
5. `真测失败：chat 401 → realTest.ok===false、detail 含 'anthropic http 401'`。
6. `端点：无此 profile → 404 文案；真测失败仍 200（LayeredTestResult 数据形态）`。
7. （与 3 合并）`冷启动慢响应通过：chat 延迟 200ms + timeoutMs 捕获值 180000`。
8. （主审补）`D3B 401 探活分流：上游 GET /models 401 → probe.ok===true detail 含 '401'，真测照常执行`。
9. （主审补）web 渲染用例：stub 200 两层 → 探活/真测两行 ok 徽标+detail+延迟渲染；真测失败层 → danger tone（SettingsPage.test.tsx，stubFetchWithProfiles 追加分路）。
10. （主审补）新建态：「测试 Profile 连接」按钮 disabled（D2B）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/probe.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
```

（后两条主审补充——静态检查完整性，沿 S2-A 先例。）

## 约束

- `/api/settings/test` 端点与 ProfilesPanel 既有「测试连接」按钮**冻结零改动**（计划 :806/:845；D7B）。
- PROBE_TIMEOUT_MS=10000 / REALTEST_TIMEOUT_MS=180000 钉值不得改动（用例 3 红线）。
- 测试不落盘；probe/realTest detail 文案零 key；retry.ts 零触碰（layer2 继承 createAnthropicProvider 现状重试语义=D4B 总预算）。
- web 卡级链必绿；GUI 未验证注明条款（D6B）。
- 基线 server 1175/127、web 293 只增不减。

## 步骤

- [ ] probe.test.ts 写用例 3/4（超时钉值+短路），红 → probe.ts 骨架（PROBE/REALTEST 常量+LayeredTestResult+testProfile 层1），部分绿
- [ ] 用例 1/2/5/7/8 红 → listModels 接入+层2 真测实现（投影+latencyMs+全捕获），绿
- [ ] profiles.test.ts 端点用例 6 红 → routes.ts 挂端点（profiles 区块内），绿
- [ ] client.ts testProfileConnection + ProfilesPanel「测试 Profile 连接」+两层展示（D2B）；SettingsPage.test.tsx 用例 9/10 红→绿
- [ ] 全量双包绿（server 1175+/web 293+ 只增不减）+typecheck/build/lint；commit（`feat(llm): 双层连接测试（探活 10s/真测 180s 分开设，冷启动 84.9s 先例对齐）`，正文 verify: 读数+「GUI 未验证（按钮面延 S2 切片收口 owner 实测）」）

## Interfaces

- Consumes：`listModels`/`DiscoveredModels`（S2-A）、S1-C profiles 区块与 profile 读取、createAnthropicProvider/getPreset（S0/S1-A）
- Produces：`testProfile`/`PROBE_TIMEOUT_MS`/`REALTEST_TIMEOUT_MS`（**S4 openai 复用**——计划 :856）；`testProfileConnection` client 方法（S3-B/UI 消费）；端点契约 POST /api/profiles/:id/test（200 LayeredTestResult / 404 / 502 兜底）