# 调研：backlog 三项重构锚点（JC#1/JC#2/JC#3）

日期：2026-12-08。来源：code-reader 调研卡（重派后回报）+ 主审抽查复核。落盘为 backlog 清理批卡面依据。

## JC#1 双 flag 消费入口（抽共享 resolveContractBody）

**结论**：重复实为**三处**（backlog「四处」系笔误——第四处经全仓搜索未找到）；三处取数链逐字同构，但 flag 对/校验对象/控制流各异，仅取数链可共享。

- flag 定义真值源：`apps/server/src/config.ts:114-119`——三对「主开关+影子开关」：`l2Operator/l2OperatorShadow`、`l3Supply/l3SupplyShadow`、`l4GateBind/l4GateBindShadow`（env 解析 :327-332，`=== 'on'`）。l4Mem/l5QcReal/l5Triage 等对（:120-126）不消费契约 body，无关。
- 三处入口：
  1. `guidance/library.ts:113-157` `resolveChapterGuidance`——校验 `'styleProfile' in body && 'voice' in body`（:126）；副作用 `ensureOperatorSeeds`（:129/:141）+ outcome.kind==='empty' throw（:137）；shadow 缺席=空 axes 占位 body（:153）。outcome：off/shadow/skipped{no_contract_hash|contract_row_missing|contract_body_corrupt}/compiled（:107-111）。
  2. `contract/bind.ts:35-54` `resolveBoundGateParams`——校验对象= `extractDerived(body.gateParams)` 四键（styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor，:20-33）；控制流不同：先 `if (!l4GateBind && !l4GateBindShadow) return off`（:37），逐点三元 `config.l4GateBind ? skipped : shadowAbsent()`（:40/:42/:47/:50）。outcome：off/shadow{bound,diffs}/skipped/bound（:14-18）。
  3. `context/compact.ts:91-115` `resolveCompactSupply`——校验同入口一（styleProfile+voice）；shadow 走独立辅助 `readContractBodyLoose`（:79-89，坏形=undefined 占位）；shadow 缺席=body 省略（:112）。outcome：off/shadow{body?}/skipped/compiled{body}（:73-77）。
- 消费面：唯一管线消费点 `pipeline/chapter.ts:315/328/338`（skipped/shadow 均发 run.notice，chapter.ts:317-343）。
- 测试面：直接单测仅 `test/contract/bind.test.ts`（9 用例，:42 起）；library/compact 的 resolve* **无直接单测**——重构回归只能靠管线测试（`test/pipeline/operator.test.ts:91`、`test/pipeline/supply.test.ts:145`、`test/http/decisions.test.ts:154`）兜底 → 卡面要求先补特征化测试。
- 第四处排查：已试搜索词 `getContractVersionByHash`/`contract_body_corrupt`/`styleProfile' in`/`l2Operator|l3Supply|l4GateBind`——全仓消费契约 body 仅三文件；routes.ts:987/1000 为只读端点（坏形返 500，语义不同）；contract/reconcile.ts:39 为对账重算（不涉 flag）。
- 落点建议：`apps/server/src/contract/` 新文件（body.ts），契约读取原语；bind.ts 就地留 gateParams 派生逻辑。

## JC#2 PRESETS 镜像迁 shared

**结论**：两侧当前**逐字段零差异**（含顺序）；shared 为 workspace 源码直用（无构建步骤），迁移即生效。

- server 真值源：`apps/server/src/llm/presets.ts`——`LlmProtocol`（:5，'anthropic'|'openai'）、`ProfileCapabilityOverride`（:8-14）、`ProviderPreset`（:16-24：id/label/protocol/defaultBaseUrl/defaultModel/defaultContextWindow/defaultMaxOutput）、`PROVIDER_PRESETS`（:26-34，7 条：strata, lm-studio, custom, deepseek, ollama, siliconflow, openai-compatible）、`getPreset(id)`（:37-39，未命中回落 custom）。消费点：llm/resolve.ts:1-2,54；llm/probe.ts:4,45；llm/providers-file.ts:7-8,461；llm/discover.ts:1（仅 LlmProtocol 类型）。
- web 镜像：`apps/web/src/components/ProfilesPanel.tsx:19-27` `const PRESETS`（7 条，:18 注释自认「改动须双侧同步」）；消费点 :235（label 兜底）、:448-455（选预设回填）、:458（下拉渲染）。无关项：SelectionRewrite.tsx:14 `SELECTION_PRESETS` 属改写预设另一域，不动。
- shared 现状：`packages/shared/src/{domain,text,api,mandate,fusion,blueprint-text}.ts`；index.ts 6 行 `export * from`；两端均 `workspace:*`（server package.json:16、web :14），exports `"." : "./src/index.ts"` **源码直用无构建**。
- shared 中无 LLM 类型（`LlmProfile|LlmProtocol` 零命中）；`LlmProfile` 在 `apps/server/src/llm/providers-file.ts:12-21`（依赖 dpapi/zod——**不迁**，只搬纯类型+常量）。

## JC#3 llmGuard 收敛 setErrorHandler

**结论**：llmGuard 12 调用点确证；全仓无 setErrorHandler；**5 处 catch 的非 guard 兜底行为不一致**——迁移须逐点保行为，其中全局 handler 的默认分支须实证复刻 Fastify v5 默认形态（不可凭记忆）。

- 定义：`apps/server/src/http/routes.ts:136-142`——`if (e instanceof NoProfileError) { reply.code(503).send({ error: e.message }); return true; } return false;`
- 12 调用点（格式 `if (llmGuard(reply, e)) return;`）：:222（POST characters/instantiate）、:423（settings-import/apply 内层风格档案 try）、:458（settings-import/refine）、:539（blueprint-suggest）、:565（blueprint-suggest/batch）、:626（description-suggest）、:821（outline-suggest）、:885（outline-tree-suggest）、:940（outline-check）、:1501（imitation-profiles/analyze）、:1780（fusion-gate/analyze）、:1941（chapters/:n/summarize）。
- NoProfileError：`apps/server/src/llm/resolve.ts:6` `export class NoProfileError extends Error {}`——无 code 字段，message 固定（:51「未配置模型接入：请先在设置页添加 profile」）；唯一抛出点 resolveRole（:51）。
- setErrorHandler：全仓零命中；app.ts:33-58 buildApp 仅 `Fastify({ logger: false })`，**app.ts 是唯一实例化点**。
- catch 兜底差异（迁移风险清单）：
  - `throw e`（落默认 500）：:223、:540、:566、:627、:822、:886、:941（7 处）
  - `502 {error,reason}`：:459（refine failed）、:1942（摘要生成失败）
  - `502 {error}`：:1502（imitation analyze）
  - `200 degraded`：:1781（fusion-gate `{rows:[],degraded:true,degradeReason}`）
  - warnings 降级继续 201：:423（settings-import/apply 吞错进 warnings 数组）
- 迁移语义注记：:423 与 :1781 若改「NoProfileError re-throw → 全局 handler」，行为等价可行（NoProfileError→503、其他错误→各自降级路径保留）；其余 7 处纯 throw e 站点的 llmGuard 行可直接删除（throw e 保留 → NoProfileError 冒泡至全局 handler）。
- 测试面：唯一断言 llmGuard 行为= `test/http/api.test.ts:170-211`（零 profile 503，响应体 `{ error: '未配置模型接入：请先在设置页添加 profile' }`，:202-210）；resolve.test.ts:89/171（throw 行为，与 handler 无关）；retry 测试中 503 系上游状态码矩阵，无关。
- 响应体形状契约：`{ error: string }`，503——全局 handler 须保持同形。

## 主审复核记录

- 重派卡回报后主审抽查：:423/:1781/:457-460 站点代码亲读核实（与报告一致）；llmGuard 定义/12 点/NoProfileError/无 setErrorHandler 与报告一致。
- 报告自带验收命令已收录卡面（grep 相对命令）。