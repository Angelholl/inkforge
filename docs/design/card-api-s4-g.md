# 卡 S4-G：分派收敛补全——rewrite-selection 泄漏修复 + CLI 对齐（S4 批次4，核心第7卡）

> DEC-2026-1206-04 | S4 批次4（依赖 S4-F 已落定 b2ced57，createRoleProvider 现 openai-aware）| **独占批次4**（单卡）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-G」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4-F（`createRoleProvider` 须先 openai-aware，b2ced57 已落定——各分派点零新代码继承分支）。独占批次 4（单卡，无并行）。**行区间避撞：本卡触 routes.ts:2135 一带，S4-D 触 :2386 一带，异批次无并行冲突。**

**根因**：state.provider（index.ts:28 `createAnthropicProvider(config.providers.local)`）经 deriveLegacyProviders（providers-file.ts:298）→ projectProvider（:279-291 无条件拷贝 baseUrl/keyRef/model/能力值）在 default profile 为 openai 时**携 openai 地址/密钥但协议信息丢失**（ProviderConfig config.ts:9-19 无 protocol 字段）→ rewrite-selection（routes.ts:2135）静默发错协议——**唯一用户可达的 anthropic 硬编码泄漏（中严重度）**。同型旁路：backfill-summaries.ts:100、style/cli.ts:44 直连 config.providers.local。

**改动文件**
- Modify `apps/server/src/http/routes.ts`（:2135 一行；:2106-2159 端点体其余零改动）
- Modify `apps/server/src/pipeline/backfill-summaries.ts:100`
- Modify `apps/server/src/style/cli.ts:44`
- Modify `apps/server/test/http/rewrite-fulltext.test.ts`（双协议分派用例）

**改法**（设计边界已裁，勿扩大——DEC-2026-1206-04）
- **角色映射钉死 `'rewriter'`**（核定：routes.ts:2135 与管线 rewriter 路径 chapter.ts:161/:696-702 参数逐项同形——timeoutMs=config.timeouts.rewrite、temperature 0.7、topP 0.9、meta.step='rewrite'、RewriteBudgets 形预算槽；'refiner' 属 refine 步骤 180s 独立语义）。
- routes.ts:2135：`const res = await provider.complete({...})` → `const res = await createRoleProvider(config, 'rewriter').complete({...})`（routes.ts 已有 createRoleProvider import 与消费先例 :1431/:1464 蒸馏端点——确认 import 在位，缺则补；`state.provider` 变量本身不删，残余见已知限制）。
- backfill-summaries.ts:100：`config.mock ? createMockProvider({}) : createAnthropicProvider(config.providers.local)` → `config.mock ? createMockProvider({}) : createRoleProvider(config, 'summarizer')`（**mock 专用桩保留**——createRoleProvider 的 mock 分支=默认桩会丢 CLI 现 CANNED 行为，仅非 mock 分支改分派）。
- style/cli.ts:44：同型 `config.mock ? createMockProvider({ summarize: { text: MOCK_ANALYSIS } }) : createRoleProvider(config, 'summarizer')`（MOCK_ANALYSIS 罐头形态保留）。
- **不动项（边界）**：①ProviderConfig 不加 protocol 字段、config.ts/deriveLegacyProviders 零触碰；②S4-F 保持双路径分支，本卡只让各点改走既有 createRoleProvider；③routes.ts:2134/:2140/:2149 的 config.providers.local 能力/模型读数不动（经 projectProvider 已携 default profile 能力值，分派修后与协议一致）；④不加新守卫（NoProfileError 暴露面沿蒸馏端点 :1431 先例——零 profile → fastify 兜底 500）。

**先红后绿回归测试**（rewrite-fulltext.test 既有 app.inject 手法 + 双路由 fixture：/messages 与 /chat/completions 分别计数）
1. `rewrite-selection：default profile=openai → 请求落 fixture /chat/completions（Bearer 头），/messages 零请求`——现状红（发 /messages）。
2. `rewrite-selection：default profile=anthropic → 仍 /messages`（既有用例保持绿=零漂移哨兵）。
3. `rewrite-selection：openai 返回文本 → 201 新版本 kind 'revised'、usage 入 params`（沿既有断言形态）。
4. `CLI 对齐哨兵：grep -n "createAnthropicProvider(config.providers.local)" apps/server/src 仅剩 index.ts:28 一处`（本卡修后全仓唯一残余=已知限制登记项）。
5. `mock 分支行为既有：style/backfill 既有 mock 测试保持绿`（专用桩保留钉死）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/http/rewrite-fulltext.test.ts test/llm/routing.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：本卡零新增直读（集合不超 5 处）
grep -rn "createAnthropicProvider(config.providers.local)" apps/server/src   # 仅剩 index.ts:28 一处
grep -rn "OpenAI 协议未实现" apps/   # 零残留（S4-F 已清，本卡哨兵复核）
```

**约束**：keyRef 纪律（约束15）本卡零新增直读（key 经 resolve 投影进 provider）；routes.ts 仅动 :2135 一行（端点体其余零改动）；backfill/style-cli 仅非 mock 分支改分派（mock 专用桩保留）；**双 grep 哨兵过**（createAnthropicProvider(config.providers.local) 仅剩 index.ts:28 + OpenAI 协议未实现 零残留）。**收口三件套（server 全量复跑/冒烟/audit/豁免）= 主审步骤，本卡验收后由主审做，执行者不做冒烟。**

**步骤**
- [ ] rewrite-fulltext.test 用例 1 红 → routes.ts:2135 改 `createRoleProvider(config,'rewriter')` → 绿
- [ ] 用例 2/3 绿（既有断言零漂移）
- [ ] backfill-summaries.ts:100 / style/cli.ts:44 同型替换（mock 桩保留）；用例 4/5 哨兵过
- [ ] 定向 + typecheck + lint + 双 grep 哨兵绿；commit（`fix(routes): rewrite-selection 分派收敛 createRoleProvider（openai 泄漏修复）+ CLI 对齐`）

**Interfaces**
- Produces：无新面（泄漏修复 + 已知限制登记）
- Consumes：factory.ts `createRoleProvider`（F Produces，openai-aware，b2ced57）

**已知限制登记（DEC-2026-1206-04，随卡归档）**
- index.ts:28 `state.provider` 残余：rewrite-selection 修后无用户可达路径，生产仅 inlineQueue 测试态消费（app.ts:52）；不重构（改动面最小化裁决）。
- settings/test（routes.ts:2225）：端点文案已明示「填 Anthropic 兼容地址」属显式约定——零改动。
- Q3 既存限制（云端误伤/localhost 绕过）：不在 S4 修（Q3 重设计范围外），登记已知。