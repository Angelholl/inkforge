# API 重设计 S1-C 锚点调研报告（HEAD 5ae5b2c，2026-12-06）

> 只读调研卡产出（code-reader，主审转存）。基线 = HEAD 5ae5b2c（S1-B 合入后）。
> 用途：S1-C 卡面（profiles CRUD + 角色绑定 + 引用保护 + Q3 拦截 + key 安全）行号重锚与补集审计依据。
> 主审抽查注记：§3 settings.test.ts 用例定位与 §7 补集审计（仅 settings.test.ts 打主端点）已采信入卡；§2 settingsPutSchema 死代码判定入卡裁决 D5'。

## 调研结论（逐问一句）

1a. `routes.ts` 中 GET /api/settings 在 :2186-2197（读文件回显六字段+configPath，不回 key 明文）；PUT /api/settings 在 :2199-2216（merge 语义，空串=删键），同步写 `writeSettingsFile(next)` 调用点=**:2214**（计划旧值 :2143-2155 已漂移）。
1b. settings 区块（含子路由）自 :2185 注释起，至 :2299 landing-words PUT 结束；`registerRoutes` 函数体结束于 :2300。settings 路径族子路由共 5 个：distill-template GET :1406 / PUT :1408、test POST :2220、quality GET :2261 / PUT :2266；landing-words 是 `/api/landing-words`（不在 settings 前缀下，:2276/:2283）。
1c. 三个端点均为**精确静态路径**（无 `:param`/通配），Fastify 静态路由精确匹配——PUT /api/settings 改 409 不会误伤 `/api/settings/quality`、`/api/settings/test`、`/api/settings/distill-template`（它们是独立注册的路由，不依赖 PUT /api/settings）。
1d. `llmGuard` 定义于 routes.ts **:136-142**（`registerRoutes` 闭包内 const 箭头函数，消费 `NoProfileError`→503）；`registerRoutes(app: FastifyInstance, state: RouteState): Promise<void>` 签名在 **:132**。
1e. `apps/server/src/db/backup.ts` 导出两个函数：`backupBook(db, bookId, backupDir, retain=5): string`（:41）与 `backupBookPredelete(db, bookId, backupDir, retain=3): string`（:46），返回备份目录/文件路径字符串——用例 10 可对其产物目录树做 keyRef 字符串扫描。
2. `schemas.ts` 共约 484 行，全部为 `export const xxxSchema = z.object({...})` 平铺导出（无 default、无命名空间）；**settings 系 PUT body schema 不在此文件**——`settingsPutSchema` 是 routes.ts 模块级私有（:71-79，六可选字段）。profiles 系 schema 若按惯例应追加到 schemas.ts（末导出 blindScoreSchema :480 之后），或沿 settingsPutSchema 先例留在 routes.ts 模块级。
3. settings.test.ts 全用例见下表；钉 PUT 成功语义（需改写为 409）的是前两个 it；fixture=beforeEach 建 tmpdir、`INKFORGE_CONFIG_FILE` 指向 tmp config.json、`loadConfig({STRATA_*})` + `openDb` + `buildApp({config, provider: createDefaultMockProvider(), db})`（:16-28）。注意该文件**未设 INKFORGE_PROVIDERS_FILE**——S1-C 卡面应提示补设（沿 api.test.ts:174-179 先例）。
4. providers-file.ts 全部 export：`LlmProfile`(:11-20)、`RoleOverride`(:22-25)、`LlmRoleBindings`(:27-30)、`ProvidersFile`(:32-37)、`ProvidersValidationError`(:39)、`providersFilePath`(:71)、`emptyProvidersFile`(:76)、`validateProvidersFile`(:81，已含 defaultProfileId/overrides.profileId 引用完整性)、`readProvidersFile`(:101)、`writeProvidersFileAtomic`(:122，原子写同 settings 手法)、`MigrationOutcome`(:129)、`migrateLegacyToProviders`(:184)、`deriveLegacyProviders`(:220)。normalizeBaseUrl/validateRuntimeUniqueness 追加落点建议 :127 之后（writeProvidersFileAtomic 与 MigrationOutcome 之间）或文件尾 :256 之后；注意 `validateProvidersFile` 现不含 Q3 同 baseUrl 多模型校验（:145 注释明言「Q3 豁免：S1-C API 层拦截」）。
5. api.test.ts：`buildApp` 导入 :7、`buildApp({...inlineQueue: true})` :22、inject 先例 :23-26；S1-B 503 用例 describe 在 **:169-211**（fixture：beforeAll 里保存并覆盖 `INKFORGE_CONFIG_FILE`+`INKFORGE_PROVIDERS_FILE` 到 tmpdir，afterAll 还原，:173-195；断言形态 `expect(r.statusCode).toBe(503); expect(r.json()).toEqual({ error: '未配置模型接入：请先在设置页添加 profile' })` :208-209）。
6. settings.ts：`configFilePath(): string` :18-20（INKFORGE_CONFIG_FILE 或 ~/.inkforge/config.json）；`readSettingsFile(p=configFilePath()): Record<string,string>` :23-42（缺失/坏 JSON 返 {}，zod parse）；`writeSettingsFile(obj, p=configFilePath()): void` :45-50（tmp+rename 原子写，同步）。S1-C 只读不写钉死=只消费 configFilePath/readSettingsFile。
7. 测试目录 grep `api/settings`：打主端点 `/api/settings`（无后缀）的**只有 settings.test.ts**；distill-template.test.ts（:71-129）只打 `/api/settings/distill-template`；settings-import.test.ts 打的是 `/api/settings-import/*`（不同前缀，PUT /api/settings 停用不影响）。无其它补集。
8. presets.ts：`PROVIDER_PRESETS` 常量 :26-30（strata/lm-studio/custom 三预设）；`getPreset(id): ProviderPreset` :33-35（未命中回落 custom）。POST /api/profiles 的 presetId 校验消费面即此。

## 关键代码证据

`apps/server/src/http/routes.ts:2186-2216`（settings GET/PUT 现锚点）：
```ts
app.get('/api/settings', async () => {
  const s = readSettingsFile();
  return { strataBaseUrl: s.STRATA_BASE_URL ?? '', strataModel: s.STRATA_MODEL ?? '',
    hasApiKey: Boolean(s.STRATA_API_KEY), cloudBaseUrl: ..., cloudModel: ...,
    hasCloudApiKey: Boolean(...), configPath: configFilePath() };
});
app.put('/api/settings', async (req, reply) => {
  const body = parseBody(reply, settingsPutSchema, req.body ?? {});
  if (!body) return;
  const next = { ...readSettingsFile() };
  ... setOrDelete 六键（空串=删）...
  writeSettingsFile(next);                       // ← :2214 同步写调用点
  reply.send({ saved: true, restartRequired: true });
});
```

`apps/server/src/http/routes.ts:136-142`（llmGuard，S1-C profiles 区块可复用模式）：
```ts
const llmGuard = (reply: FastifyReply, e: unknown): boolean => {
  if (e instanceof NoProfileError) {
    reply.code(503).send({ error: e.message });
    return true;
  }
  return false;
};
```

`apps/server/src/settings.ts:18-20, :45-50`：
```ts
export function configFilePath(): string {
  return process.env.INKFORGE_CONFIG_FILE ?? path.join(os.homedir(), '.inkforge', 'config.json');
}
export function writeSettingsFile(obj: Record<string, string>, p = configFilePath()): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, p);
}
```

`apps/server/src/db/backup.ts:41,46`：
```ts
export function backupBook(db: Database, bookId: string, backupDir: string, retain = 5): string
export function backupBookPredelete(db: Database, bookId: string, backupDir: string, retain = 3): string
```

`apps/server/test/http/settings.test.ts:37-100`（需改写为 409 的两个用例）：
- :38 `it('PUT 全字段后 GET 返回对应值、hasApiKey=true 且文件含 API Key；mock 开关已删除…')` —— 断言 `put.statusCode).toBe(200)`、`put.json()).toEqual({ saved: true, restartRequired: true }`（:52-53）。
- :80 `it('PUT 空串字段视为删除，GET hasApiKey=false')` —— 断言 `put.statusCode).toBe(200)`（:91）。
- 其余：:102 无文件 GET 全空；:118 loadConfig 文件取值（非 HTTP）；:139 quality 三例（子路由不动）；:164 settings/test 三例（子路由不动）。

`apps/server/src/llm/providers-file.ts:145`（Q3 现状注记）：
```ts
// 本地 profile：STRATA_* 三键齐（占位除外）；Q3 豁免：不做同 baseUrl 多模型校验（S1-C API 层拦截）
```

## settings 路径族子路由清单（钉「保留不动」）

| 行号 | method | path |
|---|---|---|
| routes.ts:1406 | GET | /api/settings/distill-template |
| routes.ts:1408 | PUT | /api/settings/distill-template |
| routes.ts:2220 | POST | /api/settings/test |
| routes.ts:2261 | GET | /api/settings/quality |
| routes.ts:2266 | PUT | /api/settings/quality |
| routes.ts:2276 | GET | /api/landing-words（独立前缀） |
| routes.ts:2283 | PUT | /api/landing-words（独立前缀） |

settings 区块结束（registerRoutes 尾）=:2300；`parseBody` 辅助在模块级 :2302-2312。profiles 新区块可插在 :2299 之后、:2300 之前（settings 区块尾部）。

## 未找到项与已试搜索词

- `settingsPutSchema` 在 schemas.ts：未找到（搜索 `settingsPut`）——它定义于 routes.ts:71-79 模块级，不在 schemas.ts。
- `/api/profiles` 现有实现/测试：全仓 test 目录 grep `api/profiles` 零命中（S1-C 为全新区块，无现存消费方）。
- Fastify 通配/参数路由 under /api/settings：无（`app.get|put('/api/settings` 仅 5 处静态注册，已逐一核对）。

## 建议主审抽查命令

```
grep -n "app.put('/api/settings'" apps/server/src/http/routes.ts
grep -n "writeSettingsFile(next)" apps/server/src/http/routes.ts
grep -rn "url: '/api/settings'" apps/server/test/http/ | grep -v quality | grep -v test | grep -v distill
grep -n "export function\|export interface\|export class" apps/server/src/llm/providers-file.ts
sed -n '169,211p' apps/server/test/http/api.test.ts
```