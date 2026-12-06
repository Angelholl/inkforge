# 卡 S4-F：factory + buildRoleProviders 双路径 openai 分支（S4 批次3）

> DEC-2026-1206-04 | S4 批次3（依赖 S4-O 已落定 1109f8d）| **与 S4-T 并行**（文件集互斥）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-F」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4-O（`createOpenAiProvider` 存在，1109f8d）。与 S4-T 并行（文件集互斥）。

**根因**：`factory.ts:21` 遇 protocol==='openai' 抛 `OpenAI 协议未实现（S4 挂起）`（S1-B 槽位）；且调研勘误③——`worker/main.ts:22` `buildRoleProviders` 硬编码 `createAnthropicProvider(resolveRole(config, role).provider)`，无视 protocol，**生产 worker 进程是唯一真实流量路径**，单改 factory 不改此处则 S4 形同虚设（critic [HIGH_RISK_OBJECTION] 已采纳，DEC-2026-1206-04 裁决 3）。两处同卡改（同一根因的两条构造路径，拆开=错位窗口，沿 S0-C 红线卡纪律）。

**改动文件**
- Modify `apps/server/src/llm/factory.ts:18-23`（抛错改分支）
- Modify `apps/server/src/worker/main.ts:19-23`（mk 分支按 protocol）
- Modify `apps/server/test/llm/routing.test.ts`（分支用例）

**改法**（逐点钉死）
```ts
// factory.ts createRoleProvider（mock 优先语义 :19 零改动）
const r = resolveRole(config, role);
if (r.protocol === 'openai') return createOpenAiProvider(r.provider); // S4：分支落地（原 throw 删除）
return createAnthropicProvider(r.provider);

// worker/main.ts buildRoleProviders mk（create 测试注入缝 :20 零改动）
if (create) return create(role);
if (config.mock) return createDefaultMockProvider();
const rr = resolveRole(config, role);
return rr.protocol === 'openai' ? createOpenAiProvider(rr.provider) : createAnthropicProvider(rr.provider);
```
- provider 投影复用 resolve.ts:57-66（baseURL/apiKey/model 就绪）；`resolveRole` 抛 NoProfileError 语义零改动（零 profile → 503 面，S1-B 钉死）。
- factory.ts 需 import `createOpenAiProvider`（openai.ts）；main.ts 需 import `createOpenAiProvider`（动态 import 沿 buildRoleProviders 既有 `await import` 手法，破 queue↔main 静态环——沿 S3-A 先例）。

**先红后绿回归测试**（routing.test 既有 config.llm 组装手法；fixture 端点）
1. `createRoleProvider：openai profile → 返回的 provider 对 fixture 发 /chat/completions（非 /messages）`——现状红（throw）。
2. `buildRoleProviders：openai profile → drafter 对 fixture 发 /chat/completions`——现状红（走 anthropic 形态打不到 fixture 路由）。
3. `anthropic profile 两路径仍发 /messages`（既有用例保持绿=分支不改旧路由）。
4. `mock 开关优先：mock=1 + openai profile → mock provider`（:19/:21 mock 优先语义钉死）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/routing.test.ts test/llm/routing-e2e.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -rn "OpenAI 协议未实现" apps/   # 本卡须零残留（槽位转正）
grep -n "\.keyRef" apps/server/src   # 约束15：直读点集合不超 5 处
```

**约束**：mock 优先语义零改动；NoProfileError/503 面零改动；**main.ts 本卡只动 mk 函数体（:19-23），:60 emit 桩归接档 E2，零触碰**；`OpenAI 协议未实现（S4 挂起）` 字样全仓清除（grep 验证零残留）；**边界（DEC-2026-1206-04 已裁）：不做「单分派函数+protocol 贯通」大方案，ProviderConfig 不加 protocol 字段，config.ts/deriveLegacyProviders 零触碰**；S4-G 消费本卡 Produces（createRoleProvider openai-aware 后各分派点零新代码继承分支）。

**步骤**
- [ ] routing.test 用例 1/2 红 → factory.ts 分支 → 用例 1 绿
- [ ] main.ts mk 分支 → 用例 2 绿
- [ ] 用例 3/4 绿（含 routing-e2e 既有全绿）；typecheck + lint 绿
- [ ] commit（`feat(llm): factory/worker 双路径 openai 分支落地（S4 槽位转正）`）

**Interfaces**
- Produces：双路径 protocol 分支（HTTP 面 + worker 面闭环）；openai-aware `createRoleProvider`（S4-G 消费）
- Consumes：resolve.ts `resolveRole`；openai.ts `createOpenAiProvider`（O Produces，1109f8d）