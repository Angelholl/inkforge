# 卡 S1-C：profiles CRUD + 角色绑定 + 引用保护 + Q3 同 baseUrl 多模型拦截 + key 只写面

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S1-C（:602-680，本卡为其提取；**计划文与卡面冲突处以本卡为准**，裁决见下）；裁决 DEC-2026-1206-02（Q3 禁止同 baseUrl 绑多模型）/03；锚点调研 `docs/design/research-api-s1c-anchors-1206.md`（HEAD 5ae5b2c，主审抽查毕）。
> **前置：S0 四卡 + S1-A + S1-B 已合入（HEAD 5ae5b2c；config.llm 真值源 + NoProfileError/llmGuard 在场）；基线全量 server 1153/125 全绿（主审实测）。**
> **并行声明：S1-D（web 设置页）同批并行——本卡写集仅 apps/server，web 零触碰（文件集互斥纪律）。**
> **行号重锚：语义锚点为主、行号为辅；实读发现行号漂移即按锚点（符号名/注释/相邻代码）定位并在报告注明，勿硬套。**

## 计划文不一致与补充裁决（主审，执行者照本卡执行勿回翻计划纠结）

- **D1'**：计划改动文件清单漏 `providers-file.ts`——计划改法自身明写「Q3 校验（providers-file.ts 追加）」；本卡钉全封闭清单 5 文件。
- **D2'**：计划约束句「settings.test.ts 改写 PUT 断言 1 条」——调研实证钉 PUT 200 语义的是 **2 条**（:38 全字段 PUT、:80 空串删除 PUT）；钉 2 条改写（同 S1-A config.test「1 vs 2」先例，语义族内）。
- **D3'**：`mutateProvidersFile` 落点——计划置于改法 routes.ts 节但 Interfaces 明言「S3-A 消费」；钉落 **providers-file.ts export**（S3-A 热切换须从非 HTTP 模块导入；routes.ts profiles 区块消费之）。
- **D4'**：profiles 系 zod schema 落点=**schemas.ts 末尾追加**（计划明写；沿该文件平铺导出惯例，末导出 blindScoreSchema :480 之后）。
- **D5'**：`settingsPutSchema`（routes.ts:71-79 模块级私有）随 PUT 停用变死代码——**删除**；若 grep 发现其它引用则保留并停报。
- **D6'（补集审计，L-20261206-01 应用）**：全仓 test grep 实证打主端点 `/api/settings` 的只有 settings.test.ts；distill-template.test.ts 只打子路由；settings-import.test.ts 不同前缀——**无其它补集**。web 侧 SettingsPage.tsx:120 PUT 撞 409=已知暂态（S1-D 同批修，计划 :686 明认），本卡不碰 web、勿因 web 现状停报。
- **D7'（执行期追认，12-06）**：`/api/settings/test`（routes.ts 原 :2221）原引用 settingsPutSchema——D5' 删除时的既有耦合未覆盖；等形替换为 `settingsTestSchema`（零行为变化零测试改），主审核准。
- **D8'（执行期勘误，12-06，主审实证后撤回）**：原「settings.test.ts 同步补设 INKFORGE_PROVIDERS_FILE」条款**撤回**——blocker 缺省即 S1-A 设计好的封闭路径（setup.env.ts 注释明言：读恒 null、写恒失败、迁移无状态、零落盘零污染；「需要真实读写的测试自行指向独立 tmp」）。settings.test 无真实 providers 写路径，补设反使 beforeEach 迁移落盘、:118「loadConfig 文件取值」用例第二次 loadConfig 走 presence-check 读既有文件（S1-A 文件压过 env 真值语义），file-only 断言恒红（执行者对照实验实证：去补设一行→10/10 绿）。**settings.test.ts 不补设、:118 零改动**；profiles.test.ts 补设保留（有真实写路径，api.test.ts:173-195 先例适用）。调研 3 警示系保守建议，主审过度外推，勘误为证。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server 现基线 **1153**（125 文件，S1-B 收口主审实测）；删除测试用例禁止；改写既有断言仅限 settings.test.ts 两条 PUT 用例（D2'）。
- 配置读取顺序：文件压过 env（DEC-2026-1112-02）；providers.json=profile 真值（S1-A 在场）。
- 旧 config.json 全生命周期只读不写（S1-A 钉死延续）：本卡 GET /api/settings 只读回显；PUT 停用 409。
- mock 仅认环境变量 `INKFORGE_MOCK`（DEC-2026-1117-03）；不新增 mock 文件开关。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停。
- `pnpm lint` 基线 exit 0 零错；lint 出现红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果。
- 卡外问题即停待裁决，不顺手修卡外任何东西。
- key 安全（DEC-2026-1206-01④/DEC-2026-1206-03 批 2 前置面）：keyRef 只写不读回——GET/POST/PUT/DELETE 响应永不回传 keyRef 明文（掩码=hasKey 布尔）；日志/错误消息不含 key 值；新文件权限=同目录落盘继承同 ACL（S1-A 已钉，本卡延续）。

## 根因

profile 体系需要写入口（DEC-2026-1206-02 Q3：配置层根除同运行时多模型分流）；key 读取面必须不回明文；被引用 profile 删除须 409；旧 PUT /api/settings 若继续写 config.json 会破坏「旧文件只读不写」，须停用。

## 改动文件（封闭清单，5 文件）

- Modify `apps/server/src/http/routes.ts`（settings 区块 PUT→409；settings 区块尾 :2299 后新增 profiles 区块：GET/POST/PUT/DELETE /api/profiles + PUT /api/roles；settingsPutSchema :71-79 删除 D5'）
- Modify `apps/server/src/http/schemas.ts`（profiles 系 zod schema 末尾追加：profilesPostSchema/profilesPutSchema/rolesPutSchema）
- Modify `apps/server/src/llm/providers-file.ts`（normalizeBaseUrl + validateRuntimeUniqueness + mutateProvidersFile 追加；落点 :127 后或文件尾，语义锚点=writeProvidersFileAtomic 之后）
- Modify `apps/server/test/http/settings.test.ts`（2 条 PUT 用例改写 409 语义 D2'；fixture 补设 INKFORGE_PROVIDERS_FILE，沿 api.test.ts:173-195 先例）
- Create `apps/server/test/http/profiles.test.ts`（11 用例，buildApp+inject 手法沿 api.test.ts）

## 改法（端点契约钉死，计划 :613-630 原文）

```
GET  /api/profiles
  → 200 { profiles: Array<Omit<LlmProfile,'keyRef'> & { hasKey: boolean }>,   // keyRef 永不回传（掩码=hasKey 布尔）
          roles: LlmRoleBindings, configVersion: number, configPath: string }  // configPath=providersFilePath()
POST /api/profiles          body: { presetId?, label, protocol, baseUrl, keyRef?, model, overrides? }
  → 201 LlmProfileView（无 keyRef）；id 服务端生成 'p_'+randomUUID()；keyRef 缺省→''（hasKey=false 合法）
  → 400 validateProvidersFile/validateRuntimeUniqueness 失败信息
PUT  /api/profiles/:id      body 同 POST（全量更新）
  → 200；keyRef 字段缺省（undefined）= 不改动既有 key（只写语义）；keyRef:'' = 清除
  → 404 无此 id；400 校验失败
DELETE /api/profiles/:id
  → 409 { error:'该 profile 被角色绑定引用，请先解绑' }（被 roles.defaultProfileId 或任一 override.profileId 引用）
  → 200 { ok:true }（否则）；404
PUT  /api/roles             body: LlmRoleBindings（全量替换）
  → 200 { roles, configVersion }；400 引用不存在 / Q3 违规
PUT  /api/settings          → 409 { error:'配置已迁移至 profile 体系（providers.json），旧设置端点停用' }（旧 config.json 只读不写钉死）
GET  /api/settings          保留只读（回显旧文件+configPath，回滚排障用）——现 handler :2186-2197 零改动
```

**内部 helper（providers-file.ts export，D3'）**：
```ts
export function normalizeBaseUrl(u: string): string; // trim() + 去尾部 '/'（一处或多）
export function validateRuntimeUniqueness(file: ProvidersFile): string | null;
// 逐角色解析最终 (normalizeBaseUrl(profile.baseUrl), 最终model=overrides[role].model ?? profile.model)；
// 同 baseUrlNorm 下出现 ≥2 个不同 model → 返回违规描述串；否则 null
export function mutateProvidersFile(mut: (f: ProvidersFile) => ProvidersFile | string): ProvidersFile | string;
// read → validate 现档 → mut → validateProvidersFile + validateRuntimeUniqueness → bump configVersion+1 → writeProvidersFileAtomic；
// 任一校验失败返回错误串（端点回 400）；同步无 await（读改写之间不 await——沿 settings PUT :2199-2216 同步手法）
```

**Q3 违规描述格式钉死**：`同一运行时 ${baseUrlNorm} 绑定了多个模型（${modelA} / ${modelB}）：本项目禁止同一本地运行时多模型分流`

**400 响应体**：`{ error: <违规描述或校验失败信息> }`。

**zod schema（schemas.ts 追加，与 ProvidersFile 类型逐字段一致）**：profile body 形状=presetId 可选 string / label string / protocol enum('anthropic','openai') / baseUrl string / keyRef 可选 string / model string / overrides 可选（contextWindow/maxOutput/timeoutMs 正整数、temperature/topP number，全可选——与 presets.ts ProfileCapabilityOverride 及 providers-file.ts overrideSchema 同形）；rolesPutSchema=LlmRoleBindings 形状（defaultProfileId string + overrides 可选 record）。presetId 语义：未知 id 不拒（getPreset 回落 custom，S1-A 钉）；protocol 'openai' 允许创建（factory S4 前显式报错是运行面，写入口不拦——计划 :47 槽位语义）。

**子资源保留不动清单（钉死，碰=卡外）**：/api/settings/distill-template GET :1406 / PUT :1408、/api/settings/test POST :2220、/api/settings/quality GET :2261 / PUT :2266、/api/landing-words :2276/:2283——全部静态精确路径，PUT /api/settings 409 不误伤（调研 1c 实证 Fastify 精确匹配）；distill-template.test.ts / settings.test.ts quality+test 用例零改动保持绿=钉。

## 先红后绿回归测试（profiles.test.ts，计划 11 用例原文 + 主审补注）

1. `POST 创建 → 201，响应无 keyRef 字段，GET 回 hasKey===true`。
2. `PUT 改 label 不带 keyRef → keyRef 保留（再 GET hasKey 仍 true）；PUT keyRef:'' → hasKey false`。
3. `DELETE 未引用 profile → 200；DELETE 被 defaultProfileId 引用 → 409`；`override.profileId 引用 → 409`；解绑后 DELETE → 200。
4. `PUT /api/roles 引用不存在 profile → 400`。
5. `Q3：两 profile 同 baseUrl（归一化尾斜杠差异）不同 model，PUT /api/roles 将二者分别绑 default 与 qc override → 400 且错误串含两个 model 名与 baseUrl`。
6. `Q3：PUT /api/profiles 改 default profile 的 baseUrl 使其与 override profile 同 baseUrl 不同 model → 400`（写路径全覆盖）。
7. `Q3 同 baseUrl 同 model（不同 label/preset）→ 200 放行`（禁止的是「不同模型」不是「多 profile」）。
8. `写后 configVersion 递增：POST 前 GET configVersion=n → POST 后 n+1`。
9. `PUT /api/settings → 409 { error:'配置已迁移至 profile 体系（providers.json），旧设置端点停用' }`；旧 config.json 文件字节不变。
10. `备份/导出面无明文 key`：创建带 key profile → 跑 backupBook（签名 `backupBook(db, bookId, backupDir, retain=5): string`，backup.ts:41）到 tmp → 备份目录树无 keyRef 值字符串（backup 只备 DB 现状钉死；需 seed 书——fixture 手法自定，断言目标不变）。
11. `新文件与 config.json 同目录`：`path.dirname(providersFilePath())===path.dirname(configFilePath())`（S1-A 用例 13 同断言的 HTTP 层视角复钉）。

**fixture 手法（钉）**：沿 api.test.ts:173-195 先例——beforeAll 保存并覆盖 `INKFORGE_CONFIG_FILE`+`INKFORKE_PROVIDERS_FILE` 到独立 tmpdir，afterAll 还原；`buildApp({ config, provider: createDefaultMockProvider(), db })`+inject。**settings.test.ts 同步补设 INKFORGE_PROVIDERS_FILE**（现未设——调研 3 警示；补设后迁移落盘隔离到 tmp，与 blocker 缺省语义一致）。

**settings.test.ts 改写去向（D2'）**：:38「PUT 全字段后 GET 返回对应值…」→「PUT 全字段 → 409 钉死文案 + config.json 字节不变」；:80「PUT 空串字段视为删除…」→「PUT 空串 → 409（停用无条件）」；其余用例（:102 无文件 GET 全空、:118 loadConfig 文件取值、:139 quality 三例、:164 settings/test 三例）零改动=只读面+子路由保留钉死。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/http/profiles.test.ts test/http/settings.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- 所有写路径同步（读改写之间不 await——C3 前置；沿 settings PUT 同步手法）。
- keyRef 只写不读回（响应/日志/错误消息三面零明文）。
- schemas.ts 的 zod schema 与 ProvidersFile 类型逐字段一致。
- settings.test.ts 改写 2 条（D2'）+ profiles.test.ts 新增 11 条；基线 1153 只增不减。
- 子资源保留清单零触碰；GET /api/settings 现 handler 零改动；web 零触碰（S1-D 辖）；queue.ts/retry.ts/config.ts 解析面零触碰。
- Windows 注意：tmp 夹具手法沿 S1-A/S1-B 先例（mkdtempSync+还原）。

## 步骤

- [ ] schemas.ts 追加三 schema；profiles.test.ts 写用例 1/2/3/4/8/9/11，红（路由不存在）→ 建 profiles 区块端点骨架 + mutateProvidersFile（providers-file.ts），绿
- [ ] providers-file.ts 追加 normalizeBaseUrl + validateRuntimeUniqueness；写用例 5/6/7 红→绿（Q3 拦截）
- [ ] settings.test.ts 2 条改写 + fixture 补设；用例 9 红→绿；settingsPutSchema 删除（D5'，lint 自查无引用）
- [ ] 用例 10（backup 面无明文 key）红→绿；typecheck；全量测试绿（基线 1153 只增不减）；commit（`feat(http): profiles CRUD + 角色绑定 + 引用 409 + 同 baseUrl 多模型拦截（Q3）+ key 只写面`）

## Interfaces

- Consumes：S1-A 全部 Produces（ProvidersFile/LlmProfile/LlmRoleBindings/validateProvidersFile/readProvidersFile/writeProvidersFileAtomic/providersFilePath/getPreset）、S1-B `NoProfileError`（llmGuard 模式参考）
- Produces（**S1-D web 卡按此契约并行开发；S2/S3 消费**）：
  - `GET /api/profiles` 响应形状（含 configVersion/configPath/hasKey）
  - POST/PUT/DELETE/roles 状态码契约（201/200/400/404/409）与 409/400 错误文案（本卡钉死原文）
  - `mutateProvidersFile`（S3-A 消费）、`validateRuntimeUniqueness`/`normalizeBaseUrl`（S3-A 重校验消费）