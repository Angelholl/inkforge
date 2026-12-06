# 卡 S4-T：testProfile 层2 按协议分支（S4 批次3）

> DEC-2026-1206-04 | S4 批次3（依赖 S4-O 1109f8d + S4-D d5fe140）| **与 S4-F 并行**（文件集互斥）| 设计源：docs/plans/2026-12-06-s4-openai.md「卡 S4-T」节
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。

**依赖**：S4-O（`createOpenAiProvider`，1109f8d）+ S4-D（`listModels` 新签名带 protocol 参，d5fe140）。与 S4-F 并行（文件集互斥）。

**根因**：`probe.ts:54` 层2 硬编码 `createAnthropicProvider`——openai profile 的「真测」会向 OpenAI 端点发 Anthropic Messages 形态请求（错误协议 404/400，真测恒假阴）；:26 层1 未传协议（S4-D 缺省 anthropic 头，鉴权端点发现降级）。S2 复用核验结论：**listModels 响应解析与双层骨架全复用，仅需协议分支两处**。

**改动文件**
- Modify `apps/server/src/llm/probe.ts`（:26 传协议；:54 分支）
- Modify `apps/server/test/llm/probe.test.ts`（openai 双层用例）

**改法**（逐点钉死）
```ts
// probe.ts:26（层1 listModels 传协议）
const disc = await listModels(prof, PROBE_TIMEOUT_MS, prof.protocol);
// probe.ts:54（层2 provider 按协议分支）
const provider = prof.protocol === 'openai' ? createOpenAiProvider(cfg) : createAnthropicProvider(cfg);
```
- probe.ts 需 import `createOpenAiProvider`（openai.ts）。
- 其余（D3B 分流 / D4B 超时预算 PROBE 10s·REALTEST 180s / D5B 不 throw / 文案零 key）零改动。

**先红后绿回归测试**（沿 probe.test 既有 fixture 手法）
1. `openai profile 双层全通：层1 /models 收 Bearer、层2 /chat/completions 收 openai 体 → probe/realTest 双 ok`——现状红（层2 发 /messages 打不到 fixture）。
2. `openai profile 真测 401 → realTest ok:false、detail 含 'openai http 401'、不 throw`（D5B 数据形态）。
3. `anthropic profile 双层既有用例保持绿`（缺省分支零漂移哨兵）。

**验收命令**
```
pnpm --filter @inkforge/server exec vitest run test/llm/probe.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
grep -n "\.keyRef" apps/server/src   # 约束15：probe.ts:48 既有直读保留、不新增（集合不超 5 处）
```

**约束**：probe.ts 仅两处改动（:26 传协议、:54 分支）；PROBE/REALTEST 超时钉值（S2-B 卡面）零改动；连接测试端点 routes.ts:2394-2406 零改动（testProfile 签名未变）；key 只进请求头、文案零回传（既有约束）。

**步骤**
- [ ] probe.test 用例 1 红 → probe.ts 两处分支 → 绿
- [ ] 用例 2/3 绿；typecheck + lint 绿
- [ ] commit（`fix(llm): testProfile 按协议分支真测/探活，openai profile 双层连接测试打通`）

**Interfaces**
- Produces：无（行为修正）
- Consumes：openai.ts `createOpenAiProvider`（O Produces）；discover.ts `listModels` 新签名（D Produces）