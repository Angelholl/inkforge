# 卡 S1-B：resolveRole 接 profile + 能力覆盖收编（temperature/topP/timeoutMs）+ openai 槽位显式报错 + LLM 路由 503

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S1-B（:514-598，本卡为其提取；**计划文与锚点表冲突处以本卡为准**，冲突清单见下）；裁决 DEC-2026-1206-02/03；锚点调研 `docs/design/research-api-s1b-anchors-1206.md`（HEAD e038107，主审 grep 抽查复核毕）。
> **前置：S0 四卡 + S1-A 已合入（HEAD e038107；config.llm ProvidersFile 真值源 + deriveLegacyProviders 兼容桥在场）；基线全量 1140/125 全绿（主审实测）。**
> **行号重锚：语义锚点为主、行号为辅；实读发现行号漂移即按锚点（符号名/注释/相邻代码）定位并在报告注明，勿硬套。**

## 计划文不一致裁决（主审，执行者照本卡执行勿回翻计划纠结）

- **D1**：计划 §S1-B 改动文件清单漏 4 个 src 文件（chapter/summarize/l1/refine）——计划收编改法自身点名其点位；本卡按收编改法钉全封闭清单（13 文件）。
- **D2**：计划约束句「collect.ts temperature 现值收编」经 grep 证伪（`contract/collect.ts` 无 temperature 点位）——不据此扩写集。
- **D3**：计划 timeoutMs 兜底值「?? 600000」对应现值 :830（outline-tree-suggest）；计划行号 :663 已漂移（现 :666=180000）——:830 按现值收编。
- **D4（mock 豁免，调和两钉）**：S1-A 夹具③钉「首装占位 + INKFORGE_MOCK=1 仍可 mock 演示」，S1-B 钉「零 profile throw NoProfileError」——二者冲突调和为：`config.mock===true` 且零 profile 时 resolveRole **不抛**，返回与 S1-A 桥零 profile 占位同形的投影（见改法）；503 仅在非 mock 生效。用例 5 的 503 测试 config 必须非 mock。
- **D5（label 升级波及）**：label 改 `${profile.id}:${model}` 后，worker/main.ts:32 `as 'local'|'cloud'` cast 与 chapter.ts:90/:173 labels 类型同步放宽 string（main.ts:29 S0 注释已预注「S1-B 升级后 RoleProviders.labels 同步放宽」）；版本记录 provider 字段随新形态（展示面=S1-D 辖，本卡不动 web）。
- **D6**：根因句「temperature/topP 19 调用点」=12 消费点+7 分析器点；本卡收编 12 消费点（分析器 7 处不动）。
- **D7**：requireRole=纯别名 export（本卡不新增消费点，S1-C/S2/S3 消费）。
- **D8（补计划未钉边）**：defaultProfileId='' 且 profiles 非空（手写文件）→ profileId 解析落空 → throw NoProfileError（语义=无可用 profile 绑定）；用例 10 钉。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 现基线 **1140**（125 文件，S1-A 收口主审实测）；删除测试用例禁止；改写既有断言仅限 resolve.test.ts 六用例按 profile 语义对齐（本卡用例 11 给逐条去向）。
- 配置读取顺序：文件压过 env（DEC-2026-1112-02）——config.llm=解析真值（S1-A 在场，**本卡 config.ts 解析面零触碰**）。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关。
- 「堵死一律停」不动：queue.ts 停链语义零触碰（本卡不碰 queue.ts）。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。
- key 安全：503/错误消息与日志不含 keyRef 明文；不新增明文暴露面（DEC-2026-1206-01④）。

## 根因

S0 的 resolveRole 只解析两档槽位；S1 起 profile 体系是真值源，解析必须切到 profiles + 角色绑定，并补齐能力覆盖三字段（temperature/topP 收编、timeoutMs step 维度 → profile 可覆盖）；`protocol:'openai'` 只有槽位无实现（S4），factory 必须显式报错而非静默走 anthropic；零 profile 时 LLM 端点须 503 而非崩溃。

## 改动文件（封闭清单，13 文件）

- Modify `apps/server/src/llm/resolve.ts`（RoleResolution 扩展 + profile 解析 + NoProfileError + requireRole）
- Modify `apps/server/src/llm/factory.ts`（createRoleProvider openai 分支；pickProviderForRole 零触碰）
- Modify `apps/server/src/http/routes.ts`（llmGuard helper + LLM 端点 503 guard + 6 点 temperature/topP + 5 点 timeoutMs 收编）
- Modify `apps/server/src/pipeline/chapter.ts`（draft/triage/rewrite 三点收编；triage 点新增 qc resolve；:90/:173 labels 类型放宽）
- Modify `apps/server/src/pipeline/summarize.ts`（summarizer resolve 提变量 + 收编）
- Modify `apps/server/src/quality/l1.ts`（qcCap 收编）
- Modify `apps/server/src/refine.ts`（deps.providerConfig → RoleResolution + baseRequest 收编）
- Modify `apps/server/src/worker/main.ts`（:29-38 labels cast 移除+注释更新，D5）
- Modify `apps/server/test/llm/resolve.test.ts`（六用例对齐 + 新用例）
- Modify `apps/server/test/llm/routing.test.ts`（openai 分支用例；pickProviderForRole 既有 4 用例零改动保持绿=钉）
- Modify `apps/server/test/http/api.test.ts`（零 profile 503 用例，非 mock config）
- Modify `apps/server/test/pipeline/chapter.test.ts`（capturing 包装器扩展捕获 temperature/topP/timeoutMs + 用例 7/8/9）
- Modify `apps/server/test/refine.test.ts`（deps/makeProviderConfig 辅助函数体适配 RoleResolution——仅辅助函数体改，25 处调用点不动）

## 改法（签名钉死）

```ts
// resolve.ts——NoProfileError + RoleResolution 扩展 + requireRole
export class NoProfileError extends Error {} // message 钉死：'未配置模型接入：请先在设置页添加 profile'
export interface RoleResolution {
  provider: ProviderConfig;
  model: string;
  contextWindow: number;
  maxOutput: number;
  label: string;              // S1-B 起 = `${profile.id}:${model}`
  protocol: LlmProtocol;      // 新增（import type from './presets'）
  timeoutMs?: number;         // 新增：profile.overrides.timeoutMs（undefined=调用方回落 config.timeouts[step] 或现硬编码值）
  temperature?: number;       // 新增：profile.overrides.temperature（undefined=调用点现值不动）
  topP?: number;              // 新增
}
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution;
export function requireRole(config: AppConfig, role: RoleName): RoleResolution; // D7 纯别名
```

resolveRole 解析语义（钉死）：

1. `config.llm.profiles.length === 0`：
   - `config.mock === true` →（D4 豁免）返回零 profile 占位投影，与 S1-A 桥同形：`{ provider: { name:'local', baseURL:'', apiKey:'', model:'', contextWindow:524288, maxOutput:8192, supportsJsonSchema:false, ...(config.providers.local?.thinking ? { thinking: config.providers.local.thinking } : {}) }, model:'', contextWindow:524288, maxOutput:8192, label:'local', protocol:'anthropic' }`（temperature/topP/timeoutMs undefined）；
   - 否则 → throw NoProfileError。
2. profileId = `config.llm.roles.overrides?.[role]?.profileId ?? config.llm.roles.defaultProfileId`；model = `config.llm.roles.overrides?.[role]?.model ?? profile.model`。
3. profileId 解析落空（含 defaultProfileId='' 且 profiles 非空，D8）→ throw NoProfileError（message 同）。
4. 能力：contextWindow = `profile.overrides?.contextWindow ?? getPreset(profile.presetId).defaultContextWindow`；maxOutput 同式取 defaultMaxOutput。
5. timeoutMs/temperature/topP = `profile.overrides?.timeoutMs/temperature/topP`（undefined 透传，调用点回落）。
6. provider 投影 = `{ name: profileId === config.llm.roles.defaultProfileId ? 'local' : 'cloud', baseURL: profile.baseUrl, apiKey: profile.keyRef, model（解析值）, contextWindow（解析值）, maxOutput（解析值）, supportsJsonSchema: false, ...(thinking ? { thinking } : {}) }`；thinking 承载 = `config.providers.local?.thinking`（S1-A 桥承载 INKFORGE_LLM_THINKING，Card-07 机制不动）。supportsJsonSchema 钉 false（主审全仓 grep 证该字段零消费方，仅 routes.ts:2184 写点——无行为影响，勿为 S1-A 桥 cloud=true 扩写集）。
7. **resolveRole 不再经 pickProviderForRole/config.roles 旧路由**——INKFORGE_ROLE_* env 不再参与 resolveRole 解析（config.llm=真值；config.roles 桥与 pickProviderForRole 函数体/export 保留零触碰，删除=卡外）。resolve.ts 移除 pickProviderForRole import；factory.ts 引入 resolveRole import（resolve→factory 单向，factory 不再被 resolve 引用，无环）。

```ts
// factory.ts createRoleProvider（计划原文照钉；mock 分支仍在最前）
export function createRoleProvider(config: AppConfig, role: RoleName): LlmProvider {
  if (config.mock) return createDefaultMockProvider();
  const r = resolveRole(config, role);
  if (r.protocol === 'openai') throw new Error('OpenAI 协议未实现（S4 挂起）');
  return createAnthropicProvider(r.provider);
}
```

routes.ts：

- llmGuard helper（计划原文，插 registerRoutes :132 解构行 :133 之后）：
```ts
const llmGuard = (reply: FastifyReply, e: unknown): boolean => {
  if (e instanceof NoProfileError) { reply.code(503).send({ error: e.message }); return true; }
  return false;
};
```
- **guard 覆盖面（现值，主审 grep 实证）**：resolveRole 8 点（:438,581,655,752,814,882,1449,1702）+ createRoleProvider 14 调用点（:209,388,435,531,585,659,761,823,883,1382,1415,1447,1703,1875；:123/:126 注释行勿动）。调用点全部为 `state.<role>Provider ?? createRoleProvider(...)` 注入缝形态——guard 包所在语句 try/catch，catch 首行 `if (llmGuard(reply, e)) return;` 再既有处理或 rethrow。
- **既有 try/catch 五点**（refine :436-444 catch502、imitation :1448-1453 catch502、summarize :1876-1891 catch502、fusion-gate :1704-1731 catch degraded、settings-import/apply :387-410 catch push warnings）：**llmGuard 插既有 catch 首行**（503 优先于 502/degraded/warnings——零 profile=配置缺失非业务降级）。
- resolveRole 调用点在既有 try 外者（如 fusion-gate :1702）：扩 try 范围覆盖（既有 catch 逻辑不变，仅插 llmGuard 首行）。
- 无 reply 的 async job 点（:1382/:1415 若在 async void job 体内）：NoProfileError 走该 job 既有错误通道（job 状态/日志），勿造 reply；报告说明处理方式。
- 前置判断备选（计划「try/catch 或前置判断」）：handler 入口 `config.llm.profiles.length === 0 && !config.mock` → 503 同契约——执行者逐点自选，消息串引用 NoProfileError.message 勿字面量漂移。

**temperature/topP/timeoutMs 收编清单（现值；式 `resolved.<字段> ?? 现值`，缺省 overrides 时零行为变化；resolved=该点角色解析结果）**：

- routes 6 点 temperature/topP：:589-590（description-suggest，planner，0.3/0.9）、:663-664（suggestBlueprintCore，planner，0.3/0.9——一收编覆盖 blueprint-suggest :504 与 batch :523 两端点）、:765-766（outline-suggest，planner，0.3/0.9）、:827-828（outline-tree-suggest，planner，0.3/0.9）、:887-888（outline-check，planner，0.2/0.9）、:1709-1710（fusion-gate，planner，0.3/0.9）。
- routes 5 点 timeoutMs：:592（`?? 180000`）、:666（`?? 180000`）、:830（`?? 600000`，D3）、:890（`?? config.timeouts.summarize`）、:1712（`?? 120000`）。
- chapter.ts 3 点：draft（:425-426+431，drafterCap，0.9/0.9，`?? config.timeouts.draft`）、triage（:572-573+575——**该点新增 `resolveRole(config,'qc')`（既有 try 内、complete 前）**，0.2/0.9，`?? config.timeouts.qc`；NoProfileError 沿既有 catch 回退规则门（L5_TRIAGE flag 缺省 off=零行为变化）；mock 零 profile 沿 D4 占位投影不抛）、rewrite（:698-699+701，rewriterCap，0.7/0.9，`?? config.timeouts.rewrite`）。
- summarize.ts：:71-74——resolveRole(config,'summarizer') 提变量（现 :73 inline 调用），temperature/topP/maxOutputTokens/timeoutMs（`?? config.timeouts.summarize`）同取该变量。
- quality/l1.ts：:47-50——qcCap（:30 既有）收编，`?? config.timeouts.qc`。
- refine.ts：:54-57——deps.providerConfig 类型 ProviderConfig→RoleResolution（唯一调用方 routes.ts:438 改传 `resolveRole(config,'refiner')` 全解析，不再 `.provider`）；baseRequest 收编（`?? 0.3`/`?? 0.9`/`?? config.timeouts.refine`）；maxOutputTokens=providerConfig.maxOutput 与分块逻辑 providerConfig.contextWindow 字段名不变（RoleResolution 同名承载）；refine.test.ts deps/makeProviderConfig 辅助函数体适配。

**不动清单（钉死，碰=卡外）**：

- routes :1384 body.temperature 透传（用户值）、:2190-2193 settings/test 连接测试（0/1+10000 独立语义）、:2082-2097 rewrite-selection（S0 豁免点直读 config.providers.local）、:768 estimateRequestTimeoutMs 估算式（非固定 timeout）。
- 分析器 7 点：plot.ts:32-35、spectrum.ts:66-69、worldview.ts:34-37、imitation.ts:48-54、style/analysis.ts:50-53、style/distill-job.ts:98、http/character-instantiate.ts:78-81。
- polish.ts:101（temperature 0.5——非 resolveRole 接线点，S0 卡外点；backlog 登记见报告，本卡不收编）。
- 类型/协议面：llm/types.ts、llm/presets.ts、llm/providers-file.ts、http/schemas.ts、llm/anthropic.ts 透传面。
- config.ts 解析面（S1-A 在场零触碰）、settings.ts、queue.ts。
- retry.ts：零触碰——**503 guard 是本地合成响应不经 provider 层**；provider 对上游 503 的 3 次重试语义（TRANSIENT_STATUSES 含 503，retry.ts:3）保持不动（S0-B 面，勿混）。

## 先红后绿回归测试

计划用例 1-9（原文钉值）+ 主审补充 10/11：

1. `profile 解析：单 profile 全 local 等价`——config.llm=单 profile（baseUrl/key/model 同 legacy 值）→ resolveRole 六角色返回与 legacy 两槽逐字段相等、label===`${profile.id}:${model}`。
2. `角色 override.profileId：qc 绑第二 profile → provider/baseUrl/keyRef 取第二 profile，label 含其 id`。
3. `角色 override.model：drafter {model:'other'} → model==='other' 且 provider.model 不变`。
4. `能力覆盖：overrides {contextWindow:8000} → resolveRole('drafter').contextWindow===8000 且 pickBudgetProfile 落 'draft8k'`。
5. `零 profile：resolveRole throw NoProfileError`；`routes GET /api/health（app.ts:32）仍 200`、`blueprint-suggest 503 { error:'未配置模型接入：请先在设置页添加 profile' }`——**config 必须非 mock（D4）**。
6. `openai 槽位：profile.protocol==='openai' → createRoleProvider throw 'OpenAI 协议未实现（S4 挂起）'`（routing.test.ts）。
7. `temperature 缺省零变化：全 local 无 overrides → chapter draft complete 收到 temperature===0.9/topP===0.9`（chapter.test.ts capturing 包装器扩展捕获 temperature/topP/timeoutMs 字段）；`overrides.temperature===0.5 → 收到 0.5`。
8. `timeoutMs 覆盖：overrides.timeoutMs===5000 → draft complete 收到 timeoutMs===5000`；缺省 → `config.timeouts.draft===3600000`。
9. `C2 消费点清零：8k 档 profile 绑 drafter → 跑一章 mock 管线断言 draft 槽预算取 draft8k`（用例 4 管线级联动；l1.ts:31-32 先例仿；注意 collect.ts:51-52 roles 缺省回落分支——测试 config 走 loadConfig 生产路径恒有 roles）。
10. （主审补）`defaultProfileId='' 且 profiles 非空 → resolveRole throw NoProfileError`（D8）。
11. （主审补）既有 resolve.test.ts 六用例逐条去向：①单 profile 等价（label 新形态）②→零 profile NoProfileError ③label 新形态 ④qc 绑第二 profile ⑤角色 override.model ⑥第二 profile（custom 预设）能力覆盖——净数只增不减。
12. （主审补）`mock 豁免（D4）：config.mock=true 且零 profile → resolveRole 不抛、返回占位投影（contextWindow 524288）；createRoleProvider 返回 mock provider`。

测试夹具手法（S1-A 先例）：tmp 目录 + INKFORGE_PROVIDERS_FILE/INKFORGE_CONFIG_FILE 指 tmp（setup.env.ts blocker 缺省隔离）；`loadConfig({STRATA_*})` env 迁移内存态产单 profile；overrides 场景自写 providers 文件（writeProvidersFileAtomic）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/llm/resolve.test.ts test/llm/routing.test.ts test/pipeline/chapter.test.ts test/http/api.test.ts test/refine.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- 无 overrides 时全值等价 legacy（零行为变化）——收编式 `resolved ?? 现值` 逐字。
- 卡内 grep 自查：全仓 temperature/topP 消费点收编清单对照本卡面逐点核对（分析器 7 点/polish/透传/settings-test 不动）；label 消费面（worker/main.ts、chapter.ts:90/:173）放宽后全量 typecheck 过。
- pickProviderForRole 函数体与 export 零触碰；config.ts/settings.ts/queue.ts/retry.ts 零触碰。
- 单卡串行（S1-C 亦触 routes.ts settings 区块，在本卡后串行=纪律）。
- Windows 注意：夹具不可写构造沿 S1-A 先例（父路径是普通文件）。

## 步骤

- [ ] resolve.test.ts 写用例 1/2/3/4/6/10/12，红 → resolve.ts 扩展（RoleResolution+NoProfileError+requireRole+profile 解析+mock 豁免），绿
- [ ] factory.ts openai 分支 + routing.test.ts 用例 6，红 → 绿
- [ ] 写用例 5（NoProfileError+health 200+503），红 → llmGuard + LLM 端点 guard 包裹，绿
- [ ] temperature/topP/timeoutMs 收编（routes 6+5 点、chapter 3 点、summarize、l1、refine+routes:438 传参、main.ts labels 放宽），写用例 7/8 红→绿
- [ ] 用例 9 管线联动红→绿；用例 11 既有用例对齐；typecheck 过
- [ ] 全量测试绿（基线 1140 只增不减）；commit（`feat(llm): resolveRole 接 profile + 能力覆盖收编 + openai 槽位显式报错 + LLM 路由 503`）

## Interfaces

- Consumes：S1-A 全部 Produces（config.llm/getPreset/LlmProtocol/ProfileCapabilityOverride）、resolveRole（S0-A 形状→本卡扩展）
- Produces：`RoleResolution`（扩 4 字段）/`NoProfileError`/`requireRole`（S1-C/S2/S3 消费）；LLM 端点 503 契约 `{ error: '未配置模型接入：请先在设置页添加 profile' }`（S1-D web 消费）；refineDescriptionWithLlm deps.providerConfig=RoleResolution（内部形状）