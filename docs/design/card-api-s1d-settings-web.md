# 卡 S1-D：web 设置页 profile 管理界面（CRUD/绑定/掩码/409/503 呈现）

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S1-D（:684-733，本卡为其提取）；API 契约=S1-C Produces（计划 :613-630/:677-680 钉死，本卡「API 契约」节原文转录）；裁决 DEC-2026-1206-02/03。
> **前置：S1-B 已合入（HEAD 5ae5b2c）；web 基线 279 全绿（主审实测）。S1-C（server）同批并行——本卡写集仅 apps/web，server 零触碰（文件集互斥纪律）。**
> **开发模式：契约+stub**——按本卡 API 契约开发、测试全走 fetch stub（沿 SettingsPage.test.tsx 既有 vi.stubGlobal 手法）；**验收前 S1-C 必须已合入（计划 :686 原文）**；GUI 黑盒走查延后到 S1-C 合入后由主审协调（本卡 commit 注明「GUI 未验证（黑盒走查待 S1-C 合入）」）。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：web 现基线 **279**（主审实测 exit 0）；删除测试用例禁止；旧表单断言改写映射见「补集审计」节。
- **不引入新依赖**（计划 :721 钉死）。
- **不改路由结构**（/settings 路径不变）。
- **质量阈值/落地词表/flag 观测区块逐字节不动**（计划 :721；SettingsPage 底部区块——diff 自查）。
- 验证链硬序：静态检查→定向测试→全量测试；任一环失败即停。
- `pnpm lint` 基线 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果+「GUI 未验证（黑盒走查待 S1-C 合入）」。
- 卡外问题即停待裁决，不顺手修卡外任何东西；server 侧任何文件零触碰。
- key 安全 web 面：key 输入框 `type="password"`；界面任何位置不回显已存 key 明文（hasKey 徽标语义）；日志/console 不打印 keyRef。

## 根因

服务端 profile API 落地后，旧两栏设置表单（SettingsPage.tsx 现状：strata 三键+cloud 三键+测试按钮）与新数据模型脱节，用户无可视管理面；旧页面继续 PUT /api/settings 会撞 409（S1-C 停用契约）。

## 改动文件（封闭清单，4 文件）

- Modify `apps/web/src/api/client.ts`（新增 profiles/roles 类型化方法五枚）
- Modify `apps/web/src/pages/SettingsPage.tsx`（重写为 profiles 管理面；底部质量阈值/落地词表/flag 观测区块保留不动）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（旧表单断言改写 + 新增用例）
- Create `apps/web/src/components/ProfilesPanel.tsx`（列表+编辑表单+绑定区）

## 现值锚点（主审审计，语义锚点为主、行号为辅）

- `SettingsPage.tsx`：:56 `fetch(${API_BASE}/api/settings)` GET（读旧档）；**:120 PUT /api/settings（撞 409 面——移除）**；:145 `api.testSettingsConnection`（保留）；:166 `api.putQuality`（保留）；:177 `api.putLandingWords`（保留）。
- `client.ts`：:291-297 子资源方法先例（getQuality/testSettingsConnection/putQuality 的 req() 形状）；:166-168 settings-import 系；主 settings GET/PUT 不经 client.ts（SettingsPage 裸 fetch——本卡统一收编到 client.ts 类型化方法）。
- `SettingsPage.test.tsx`：:17-29 fetch stub 手法（vi.stubGlobal('fetch')）；用例清单与改写映射见「补集审计」节。

## API 契约（S1-C Produces 钉死，照此开发；契约漂移即停报勿自行改）

```
GET  /api/profiles → 200 { profiles: Array<Omit<LlmProfile,'keyRef'> & { hasKey: boolean }>,
                            roles: LlmRoleBindings, configVersion: number, configPath: string }
POST /api/profiles   body { presetId?, label, protocol, baseUrl, keyRef?, model, overrides? } → 201（无 keyRef）；400 { error }
PUT  /api/profiles/:id  body 同上 → 200；keyRef undefined=不改 / ''=清除；404；400 { error }
DELETE /api/profiles/:id → 200 { ok:true }；409 { error:'该 profile 被角色绑定引用，请先解绑' }；404
PUT  /api/roles     body LlmRoleBindings（全量替换）→ 200 { roles, configVersion }；400 { error }（含 Q3 违规文案）
LlmProfile 形状：{ id, presetId?, label, protocol: 'anthropic'|'openai', baseUrl, model, overrides? }（keyRef 永不在响应）
LlmRoleBindings 形状：{ defaultProfileId: string, overrides?: Partial<Record<'planner'|'drafter'|'qc'|'rewriter'|'summarizer'|'refiner', { profileId?, model? }>> }
```

## 改法（UI 行为钉死，计划 :694-700 原文）

- **client.ts 追加五枚**：`getProfiles(): Promise<ProfilesResponse>`、`createProfile(body)`、`updateProfile(id, body)`、`deleteProfile(id)`、`putRoles(body)`——类型与上述契约逐字段一致（ProfilesResponse/LlmProfileView/LlmRoleBindings DTO 类型同文件定义，沿 client.ts 既有 DTO 惯例）。
- **ProfilesPanel 三区**：
  1. **Profile 列表**：每行 label/protocol/model/baseUrl/hasKey 徽标；编辑表单含预设下拉、protocol 下拉（anthropic/openai，**openai 选项置灰+提示「未实现，S4 排期」**）、baseUrl、key 输入框（`type="password"`，占位「已保存（留空=不修改）」=只写语义）、model、能力覆盖五字段（contextWindow/maxOutput/timeoutMs/temperature/topP，留空=预设默认）。
  2. **角色绑定区**：默认 profile 下拉 + 六角色（planner/drafter/qc/rewriter/summarizer/refiner）各一「覆盖 profile」下拉（含「跟随默认」空值）与「覆盖模型」文本框（留空=profile.model）。
  3. **状态区**：configPath 只读展示；保存成功 toast=「已保存（配置版本 v{n}）」；删除 409 → toast 显示服务端 error 原文；保存 400（Q3 违规/校验失败）→ 表单错误行显示服务端 error 原文；LLM 功能页 503 场景提示「未配置模型接入」。
- **预设镜像常量**（前端内置，与 apps/server/src/llm/presets.ts 三行逐值一致，含注释「与 apps/server/src/llm/presets.ts 同步」）：
  ```ts
  // 钉值（S1-A presets.ts 实读转录）：
  { id: 'strata',    label: 'Strata',    protocol: 'anthropic', defaultBaseUrl: '',                              defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 }
  { id: 'lm-studio', label: 'LM Studio', protocol: 'anthropic', defaultBaseUrl: 'http://127.0.0.1:1234/api/v0', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 }
  { id: 'custom',    label: '自定义',     protocol: 'anthropic', defaultBaseUrl: '',                              defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 }
  ```
- **旧调用移除**：PUT /api/settings 调用移除（:120 面）；GET /api/settings 区块删除（服务端 409 契约使旧表单失效——计划 :700）；testSettingsConnection/putQuality/putLandingWords 三保留调用零改动。
- **裁决勘误（12-06，GUI 走查①d FAIL 实证）**：上方字段清单漏 **label 输入项**（计划 :697 原文未列，本卡沿袭）——走查实证：表单无 label 字段→POST body label:''→列表行 label 列恒空。裁决=**web 侧修复（server 零改动**，S1-C label:z.string() 契约不动）：编辑表单补 label 输入，**预设切换→label 输入置为新预设 label（用户可再改，手动修改后不自动覆盖）**，提交用输入当前值（trim）；测试补 3 用例（预填/修改反映/列表非空，基线 web 285 只增不减）。修复 commit=`fix(web): 设置页 profile 表单补 label 输入（预设联动预填）——GUI 走查①d 修复`，正文注「GUI 已验证（定向回归步骤①）」。**主审直修追加（09d389c）**：提交 label trim 空→回落当前预设 label（杜绝「未触预设未填名称」空 label 路径——裁决原文未含回落的执行残留边；用例 4 钉死，web 288→289；GUI 未验证路径如实注明=组件级测试钉死）。修复 commit=20a23fb+09d389c。

## 补集审计（L-20261206-01 应用——旧断言改写映射，主审钉死）

SettingsPage.test.tsx 既有旧表单用例改写去向（净增不减，断言意图随新 UI 保留）：
- :48「渲染三个输入框；mock 开关已彻底删除」→ 新 UI=profile 列表渲染（用例 1 形态）；「mock 开关已删除」断言意图保留（新页面亦无 mock 开关）。
- :61-78「填写并提交后以 PUT 调用 /api/settings 且出现成功提示」→ 改写为 POST/PUT profiles 请求体+成功 toast 断言（用例 2/3 形态）；:78 `expect(putCall?.[0]).toBe('/api/settings')` 随旧调用移除而废止（新断言=请求打 /api/profiles）。
- :86「设置页不再含蒸馏分区与风格档案表单」→ 结构断言保留（新设计仍无蒸馏分区/风格档案表单——若新 UI 引入则停报）。
- :98「saving 期间保存钮 aria-busy/disabled」→ 保存忙碌语义保留（新表单保存钮同型断言，若交互形态变则按新形态钉等价断言）。
- quality/landing-words PUT stub 用例（:19/:22 mock 分支）→ 子资源保留不动，用例零改动保持绿。
- **其余 web 面自查令**：全仓 grep `api/settings` 在 apps/web/src 的消费点逐条核对（App.test.tsx/NewBookIdeaPage.test.tsx 等 settings 字样=导航/mock 级——typecheck+全量 test 绿即证无破坏；发现真实 PUT/GET 主端点消费=停报）。

## 先红后绿回归测试（SettingsPage.test.tsx，计划 7 用例原文）

1. `渲染：GET /api/profiles stub 两 profile → 列表两行，key 列显示 hasKey 徽标而非明文`。
2. `新建：填表提交 → POST /api/profiles 请求体含 presetId/model/baseUrl、key 字段名为 keyRef`。
3. `编辑留空 key → PUT 请求体无 keyRef 键（只写语义钉死）`。
4. `删除被引用 → stub 409 → toast 文本含「被角色绑定引用」`。
5. `Q3 违规 400 → 错误行渲染服务端 error 原文（含「禁止同一本地运行时多模型分流」）`。
6. `绑定区：qc 覆盖第二 profile → PUT /api/roles 请求体 overrides.qc.profileId 正确`。
7. `openai 选项置灰且提示「未实现，S4 排期」`。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
pnpm lint
```

**GUI 黑盒走查（延后环节，非本卡执行面）**：计划 :719 五步走查（新建 lm-studio 预设 profile key 留空→绑定默认→刷新持久化→删除未引用成功；QC 槽绑同 baseUrl 不同 model 第二 profile→Q3 文案错误行）依赖真 server（S1-C 合入后）——主审在 S1-C 验收合入后协调执行（恢复本卡执行者或另派），留痕入批次账；本卡 commit 注明「GUI 未验证（黑盒走查待 S1-C 合入）」，完成通知追加同句。

## 约束

- 不引入新依赖；不改路由结构（/settings 路径不变）；质量阈值/落地词表/flag 区块逐字节不动（diff 自查）。
- server 侧零触碰；S1-C 契约以本卡「API 契约」节为准——若 S1-C 合入后契约与本节漂移（形状/状态码/文案），停报主审裁决，勿自行适配。
- 基线 web 279 只增不减。

## 步骤

- [ ] client.ts 追加五枚类型化方法+DTO 类型（按 API 契约节）；typecheck 过
- [ ] 写 SettingsPage.test.tsx 用例 1 红 → ProfilesPanel 列表区实现变绿
- [ ] 用例 2/3（新建/只写 key）红→绿；用例 4（409 toast）红→绿
- [ ] 用例 5/6（Q3/绑定）红→绿；用例 7（openai 置灰）红→绿
- [ ] 旧表单/PUT 调用移除，旧断言按「补集审计」映射改写（净增不减）；`pnpm --filter @inkforge/web test` 全绿（基线 279 只增不减）
- [ ] `pnpm --filter @inkforge/web build` 过 + `pnpm lint` 零错；commit（`feat(web): 设置页 profile 管理界面（CRUD/绑定/key 掩码/Q3 拦截呈现）`，正文 verify: 读数+「GUI 未验证（黑盒走查待 S1-C 合入）」）

## Interfaces

- Consumes：S1-C Produces（API 契约节钉死）、presets 三行常量镜像（本卡钉值节）
- Produces：`ProfilesPanel`（S3-B 消费扩展「下一章生效」状态区）；client.ts 五枚类型化方法（S2/S3 web 面消费）