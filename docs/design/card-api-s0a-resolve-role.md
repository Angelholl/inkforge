# 卡 S0-A：角色⇒能力单点解析 resolveRole（修 bug①）

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S0-A（本卡为其提取，内容一致）；裁决 `docs/decision-log.md` DEC-2026-1206-02；底账 `docs/design/research-api-redesign-1206.md`。
> 行号基线：git `d6c4e96`（12-06 已核有效：d6c4e96..HEAD 仅 docs 提交，零代码漂移）。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 现终账 1077（计划步骤中「1077+6」为预估，以实测为准）；改写既有断言允许（本卡无），删除测试用例禁止。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关。
- 配置读取顺序：文件压过 env（DEC-2026-1112-02）。
- 「堵死一律停」不动：queue.ts 停链语义零触碰（本卡本就不碰）。
- 修 bug 必带回归测试（本卡即 bug① 修复）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 12-06 亲跑 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。

## 根因

`config.ts:267-274` 六角色 model 全写死 `STRATA_MODEL`，且全仓 20+ 处预算/门控直读 `config.providers.local`——角色路由到 cloud 时能力值与模型名错位。需要一个单点解析函数作为所有消费点的唯一真值源（形态模板=routes.ts:437 唯一角色一致范例）。

## 改动文件

- Create `apps/server/src/llm/resolve.ts`
- Modify `apps/server/src/config.ts:267-274`（roles.model 按 provider 推导）
- Create `apps/server/test/llm/resolve.test.ts`

## 改法（签名钉死）

```ts
// apps/server/src/llm/resolve.ts
import { pickProviderForRole } from './factory';
import type { AppConfig, ProviderConfig, RoleName } from '../config';

export interface RoleResolution {
  provider: ProviderConfig;   // 解析后的槽位（local 或 cloud）
  model: string;              // = provider.model（bug① 修正：不再恒取 local.model）
  contextWindow: number;      // = provider.contextWindow
  maxOutput: number;          // = provider.maxOutput
  label: string;              // S0 = provider.name（'local'|'cloud'）；S1-B 升级 `${profileId}:${model}`
}

/** 角色单点解析：provider/能力/标签一次取齐；预算与门控一律按本结果计算。 */
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution;
```

实现体一行逻辑：`const provider = pickProviderForRole(config, role); return { provider, model: provider.model, contextWindow: provider.contextWindow, maxOutput: provider.maxOutput, label: provider.name };`

`config.ts:267-274` 修正（roles 对象自洽）：

```ts
const roleRoute = (route: 'local' | 'cloud') => ({
  provider: route,
  model: route === 'cloud' && cloud ? cloud.model : e.STRATA_MODEL,
});
const roles = {
  planner: roleRoute(e.INKFORGE_ROLE_PLANNER),
  drafter: roleRoute(e.INKFORGE_ROLE_DRAFTER),
  qc: roleRoute(e.INKFORGE_ROLE_QC),
  rewriter: roleRoute(e.INKFORGE_ROLE_REWRITER),
  summarizer: roleRoute(e.INKFORGE_ROLE_SUMMARIZER),
  refiner: roleRoute(e.INKFORGE_ROLE_REFINER),
} as Record<RoleName, { provider: 'local' | 'cloud'; model: string }>;
```

## 先红后绿回归测试（`test/llm/resolve.test.ts`，沿 routing.test.ts 的 loadConfig env 手法）

1. `全 local 配置：resolveRole 返回值与 config.providers.local 逐字段相等`——`loadConfig({STRATA_BASE_URL:'http://x',STRATA_API_KEY:'k',STRATA_MODEL:'m'})`，六角色逐一断言 `r.model==='m' && r.contextWindow===524288 && r.maxOutput===8192 && r.label==='local'`（零行为变化钉死）。
2. `INKFORGE_ROLE_QC=cloud：qc 解析取 cloud 槽，model==='cloud-model'`（bug① 红→绿；现状此断言在消费点处必失败）。
3. `roles[role].model 自洽：cloud 角色的 config.roles.qc.model==='cloud-model'，local 角色==='m'`（config.ts:267-274 修正钉死）。
4. `cloud 槽能力：contextWindow===200000 && maxOutput===8192`。
5. `角色指 cloud 未配置：resolveRole 抛 /指向 cloud 但未配置/`（沿 pickProviderForRole 语义）。
6. `label 恒 'local'|'cloud' 二值（S0 契约）`。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts test/llm/routing.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- 本卡不改任何消费点（消费点 S0-C/S0-D 接线）；全量回归必须绿（零行为变化）。
- 改动文件清单封闭：只许动 `apps/server/src/llm/resolve.ts`、`apps/server/src/config.ts`（仅 :267-274 roles 区块）、`apps/server/test/llm/resolve.test.ts` 三文件。
- 并行注意：S0-B 同工作树并行中（文件集互斥）。禁触 S0-B 文件：`llm/retry.ts`、`llm/anthropic.ts`、`llm/types.ts`、`test/llm/retry.test.ts`、`test/llm/anthropic.test.ts`。全量测试若红点全部落在上述 S0-B 文件=并行卡在飞，等 3 分钟重试一次，仍红则停报。
- git 提交只 add 本卡文件（禁 `git add -A`）；index.lock 竞争（并行卡同仓）等 5 秒重试。

## 步骤

- [ ] 写 `test/llm/resolve.test.ts` 测试 1/5/6（全 local 等价 + 抛错 + label 二值），跑 `pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts` 确认红（模块不存在）
- [ ] 建 `apps/server/src/llm/resolve.ts` 最小实现变绿；重跑确认绿
- [ ] 写测试 2/3/4（cloud 解析 + roles.model 自洽），跑确认红（config.ts roles.model 恒 STRATA_MODEL）
- [ ] 修 `config.ts:267-274` 为 roleRoute 推导，重跑变绿
- [ ] 跑全量 `pnpm --filter @inkforge/server test` 确认 1077+6 全绿（零行为变化；1077 为预估，以实测为准，只增不减）
- [ ] commit（`fix(llm): 角色单点解析 resolveRole + roles.model 按 provider 推导（bug①）`）

## Interfaces

- Produces：`resolveRole(config, role): RoleResolution`（S0-C/S0-D/S1-B 消费，签名以本块为准）
- Consumes：`pickProviderForRole`（factory.ts:7，既有）