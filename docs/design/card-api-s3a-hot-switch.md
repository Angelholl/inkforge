# 卡 S3-A：配置版本快照 + 章边界热生效 + 完整校验 + 单写者 + run_steps 溯源三键（双进程集成）

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S3-A（:862-940，本卡为其提取；**计划文与卡面冲突处以本卡为准**，裁决见下）；裁决 DEC-2026-1206-02；锚点调研 `docs/design/research-api-s3a-anchors-1206.md`（HEAD c5cec3a，主审抽查毕）。
> **前置：S0-S2 全部合入（HEAD c5cec3a；基线 server 1182/128 全绿，主审实测；web 296 本卡零触碰仅记档）。**
> **核心路由重构类=禁入并行（单卡串行；计划 :60 并行白名单仅 S0-A∥S0-B 与 S1-C∥S1-D 两处）。**
> **行号重锚：语义锚点为主、行号为辅；实读发现行号漂移即按锚点定位并在报告注明，勿硬套。**
> **env 名真值=INKFORGE_***（INKFORGE_DATA_DIR/INKFORGE_CONFIG_FILE/INKFORGE_PROVIDERS_FILE/INKFORGE_PORT/INKFORGE_MOCK——代码 grep 实证 126 处，无 INKFORKE 拼写）。

## 计划-实态调和与补充裁决（主审，执行者照本卡执行勿回翻计划纠结）

- **R1（effective 系新增非改值）**：计划 :900 称「S1-C 时未实现热载语义为 restart_required——本卡统一改」——调研实证写端点响应**从无** effective/restart_required 字段（PUT roles={roles,configVersion}:2413；POST=profileView:2336；唯一 restartRequired 在 settings/quality:2256=卡外面）→ 本卡在 POST/PUT/DELETE /api/profiles + PUT /api/roles 四写端点成功响应**新增** `"effective":"next_chapter"`；既有断言全形状 toEqual 受冲击者同步改写（profiles.test 在封闭清单，净增不减）。
- **R2（invalid 留痕=console.error，不接线事件）**：计划 :889 片段 `emit({type:'run.notice',code:'config_hot_reload_invalid',…})`——调研实证 queue 层 emit=no-op 桩 `() => {}`（:70/:88，类型 `(e: never) => void`，片段不可编译）；接线真事件=超封闭清单（须 shared/domain.ts:58 联合类型追加+emit 通路改造）→ 裁决：**invalid 留痕=console.error（worker stderr→supervisor 日志链可观测）**；run.notice 事件接线挂 backlog（owner 后可提级）。
- **R3（serviceConfigVersion 活读，计划 :902 意图调和）**：计划片段 `serviceConfigVersion: config.llm.configVersion`——config.llm 为服务进程启动快照，PUT 写文件后**即陈旧**，用例 7「serviceConfigVersion===workerConfigVersion」永假、S3-B「两进程版本不一致」徽标语义失效 → 裁决：**serviceConfigVersion = readProvidersFile()?.configVersion ?? config.llm.configVersion（启动兜底）**（活读文件真值=S1-A「providers.json=解析真值」语义一致；state.config 本体仍零触碰）。
- **D-S3-1（停链行红线现值）**：计划旧值 :26/:73-75/:90-93 已漂移 → 现值：polish 路径 :74-77、pipeline 路径 :92-95、纵深兜底 :98-102、owner 拍板注释 :28（「堵死一律停…owner 2026-12-01 拍板」）——**这些行零触碰**（红线；执行者 diff 自查并在报告注明）。
- **D-S3-2（热载门控）**：`if (!config.mock)` 依计划片段——mock 不热载（S1-B D4 占位语义不变；inline 测试路径 mock 门天然跳过）。
- **D-S3-3（providers 重建）**：热载 changed 后——`deps.providers` 存在（worker 注入缝路径）→ `deps.providers = buildRoleProviders(config)` 重建（S0-C Produces）；inline 路径未传 providers（app.ts:49-53 实证）→ 保持单 provider 回落不重建（结构差异报告注明）。
- **D-S3-4（worker_config_version 写）**：app_meta 无 repository（调研实证）→ queue.ts 热载 changed 分支复制 settings.ts:53-69 upsert 手法（`ON CONFLICT(key) DO UPDATE`）写 db（worker 有 handle：main.ts:48-49）；键名钉死 `'worker_config_version'`；routes 侧 runtime-config 同键读。
- **D-S3-5（双进程 e2e 基建）**：先例=supervisor.test.ts（spawnWorkerSupervisor+INKFORGE_SUPERVISOR_BACKOFF_MS='100' 注入，config.ts:148）+migrate.test/singleinstance spawn 先例；hot-switch.test.ts=spawn `node --import tsx src/index.ts`（服务进程含 supervisor→worker）+进程内 node:http fixture 端点 A/B（CANNED 形态；端点路径形态=anthropic.ts:36 POST `${baseUrl}/messages`、discover.ts:23 GET `${baseUrl}/models`）；用例 6「worker.pid 不变」断言面=main.ts:52 写入点。
- **D-S3-6（补集审计，L-20261206-01 应用）**：worker_config_version/runtime-config/next_chapter/HotReload 全仓 grep 零命中（全新面）；**effective 新增影响面**=profiles.test 既有响应形状断言（R1 同步改写）+web 侧（S3-B 辖，本卡不动）；溯源三键=outputJson 增量键（listSteps 消费面 GUI=S3-B，server 侧增量不破坏）；emit 桩现状零触碰；shared 包零触碰（R2）；polish.ts 零触碰；**用例 8 监控起点=双进程 ready 后**（启动期迁移写 providers.json 属 S1-A 设计行为，监控窗内仅 PUT 触发变化=钉死语义）。
- **D-S3-7（main.ts 预期零改动）**：计划列 main.ts（「worker 启动参数不变；章边界重读经 queue 层」）——热载全落 queue.ts（config 引用透传:49+db handle 既有）→ main.ts **预期零改动**；若确认无需改，报告注明（不算多触不算少触）。

## 继承全局约束（逐条精确值）

- 回归基线只增不减：server **1182**（128 文件，主审 S2-B 收口实测）；删除测试用例禁止；改写既有断言仅限 profiles.test.ts 响应形状断言（R1）。
- 发版门不触碰，最终验收放行归 owner（DEC-2026-1203-06）。
- 验证链硬序；`pnpm lint` 基线 exit 0；lint 红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息用步骤节钉死条目，正文 `verify:` 实跑读数。
- 卡外问题即停待裁决。
- key 安全：runtime-config/effective/溯源三键响应零 key；console.error 留痕零 key。
- **隔离纪律（L-20261206-02 硬令）**：e2e/验证若 spawn 进程，env 先于启动+启动前断言（dataDir≠apps/server/data+端口≠8787/8788+config/providers 指 temp，断言不过拒启动）+启动-查杀-清理同脚本；严禁裸启动指向 owner 主库。

## 根因

改设置须重启（启动一次性载入）——本地多模型场景切换成本高且 worker/服务两进程配置可能不一致；critic C3 语义：章边界快照、完整校验通过才替换否则保留上一份有效配置并上报、单写者=服务进程 worker 只读、读改写之间不 await、启动期参数永不热通道、对 PUT 和手改文件都生效。

## 改动文件（封闭清单，7 文件）

- Modify `apps/server/src/llm/providers-file.ts`（loadHotReload+HotReloadOutcome 追加；落点锚点=read:101/write:122 成对结构区、validateRuntimeUniqueness:139 复用）
- Modify `apps/server/src/worker/queue.ts`（章边界热载接线：for 体 :63-105 顶部、runPolishChapter/runChapterPipeline 两调用前；changed→config.llm 替换+providers 重建 D-S3-3+worker_config_version upsert D-S3-4；invalid→console.error R2；**停链行 :74-77/:92-95/:98-102/:28 注释零触碰 D-S3-1**）
- Modify `apps/server/src/pipeline/chapter.ts`（draft finishStep :473-475 / rewrite :726-735 outputJson 增溯源三键）
- Modify `apps/server/src/http/routes.ts`（四写端点 effective 新增 R1 + GET /api/runtime-config 新增）
- Modify `apps/server/src/worker/main.ts`（断言面预期零改动 D-S3-7）
- Create `apps/server/test/e2e/hot-switch.test.ts`（集成用例 5-9）
- Modify `apps/server/test/http/profiles.test.ts`（effective 断言同步 R1 + 端点用例）

## 改法（签名与语义钉死）

```ts
// providers-file.ts 追加（计划 :877-882 原文）
export interface HotReloadOutcome { file: ProvidersFile; changed: boolean; invalid?: string; }
export function loadHotReload(current: ProvidersFile, p?: string): HotReloadOutcome;
// readProvidersFile(p)===null（缺失/损坏/校验失败）→ { file: current, changed:false, invalid:'读取或校验失败，保留上一份有效配置' }
// 读出 configVersion===current.configVersion → { file: current, changed:false }
// 否则 validateRuntimeUniqueness 失败 → invalid 同式保留旧份；通过 → { file, changed:true }
```

queue.ts 章边界接线（for 体顶部、abort 检查后、kind 分支前——R2 适配）：
```ts
if (!config.mock) {
  const hr = loadHotReload(config.llm);
  if (hr.changed) {
    config.llm = hr.file;                                        // 章边界整体替换=章内不变
    if (deps.providers) deps.providers = buildRoleProviders(config); // D-S3-3
    db upsert app_meta 'worker_config_version' = hr.file.configVersion; // D-S3-4（settings.ts upsert 手法复制）
  } else if (hr.invalid) {
    console.error('[queue] 配置热载无效，保留上一份有效配置：' + hr.invalid); // R2
  }
}
```

溯源三键（chapter.ts，计划 :893-898 原文+现锚点）：draft outputJson（:473-475）与 rewrite outputJson（:726-735）追加——现有 `provider` 键（roleLabel）保留不动：
```ts
providerProfile: drafterCap.label.split(':')[0],  // profile id；rewrite 处用 rewriterCap（:160-161 现值）
providerModel:   drafterCap.model,
configVersion:   config.llm.configVersion,        // worker 内存副本当前版本（章内快照语义）
```
polish.ts 不动；版本 params 的 model 字段沿 S0-C 已按角色解析（零触碰）。

routes.ts：
- **R1**：POST /api/profiles 201 响应=`{ ...profileView(created), effective:'next_chapter' }`；PUT /api/profiles/:id 200 同式；DELETE 200 响应=`{ ok:true, effective:'next_chapter' }`；PUT /api/roles 200 响应=`{ roles, configVersion, effective:'next_chapter' }`。
- **R3**：`GET /api/runtime-config → 200 { serviceConfigVersion: readProvidersFile()?.configVersion ?? config.llm.configVersion, workerConfigVersion: number|null }`——workerConfigVersion 读 app_meta 'worker_config_version'（无值→null）；只读端点零写。

**单写者约束（结构保证）**：worker 侧代码路径零 writeProvidersFileAtomic 调用（写者=服务进程 HTTP handler/mutateProvidersFile）；用例 8 fs.watchFile mtime 监控钉死（监控起点=双进程 ready 后，D-S3-6）。

## 先红后绿回归测试

计划用例 1-9（原文钉值）+ 主审补充 10/11：
1. `loadHotReload：configVersion 相同 → changed:false`。
2. `手改文件合法新档 → changed:true 且 file 为新`（对 PUT 和手改文件都生效）。
3. `文件损坏（非法 JSON）/校验失败（defaultProfileId 悬空）/Q3 违规档 → changed:false + invalid 非空，current 原样`。
4. `热载面隔离：loadHotReload 只动 config.llm——config.port/dataDir/mock 引用相等断言`（启动期参数不入热通道）。
5. `run 中改配置：章 1 进行中 PUT 改 drafter profile baseUrl→端点 B → 当前章不变（章 1 版本 params 旧值、fixture A 收到请求）→ 章 2 生效（fixture B 收到请求、outputJson.configVersion 新值）`（双进程 spawn+fixture A/B，D-S3-5）。
6. `写入非法配置 → PUT 400 且 worker 进程未重启（worker.pid 不变）→ 下一章按旧配置继续成功`。
7. `两进程对账：PUT 后轮询 GET /api/runtime-config → serviceConfigVersion===workerConfigVersion（章边界后）`（R3 活读语义：PUT 后 worker 追平前=两值不等，追平后相等）。
8. `worker 不写 providers.json：集成全程 fs.watchFile 记录 mtime 集，仅 PUT 触发变化`（监控起点=ready 后，D-S3-6）。
9. `溯源：章完成后 listSteps → draft/rewrite outputJson 含 providerProfile/providerModel/configVersion 三键且值正确`。
10. （主审补）`effective 字段四端点断言：POST 201/PUT 200/DELETE 200/roles 200 各含 effective:'next_chapter'`+既有响应形状用例同步（R1，净增不减）。
11. （主审补）`runtime-config 无值面：app_meta 无 worker_config_version 键（worker 未热载过）→ workerConfigVersion===null`。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/server exec vitest run test/e2e/hot-switch.test.ts test/http/profiles.test.ts
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test
```

## 约束

- 停链行红线现值（D-S3-1）零触碰；读改写之间不 await（mutateProvidersFile 同步，S1-C 已钉）。
- 本章在跑的 completion 不受影响（热载只在章边界）；state.config 本体零触碰（R3 活读不落 config；worker 不改服务进程配置）。
- emit 桩现状零触碰（R2）；shared 包零触碰（R2）；polish.ts 零触碰；web 零触碰（S3-B 辖）。
- PROBE/REALTEST 等 S2-B 钉值零触碰；基线 server 1182 只增不减。
- e2e 隔离纪律（L-20261206-02）：spawn env 先于启动+启动前断言+启动-查杀-清理同脚本；用例毕确认无残留进程/temp。

## 步骤

- [ ] 单测 1/2/3/4 红 → loadHotReload 实现绿
- [ ] queue.ts 章边界热载接线（D-S3-3 重建+D-S3-4 upsert+R2 console.error）；单测热载面隔离过
- [ ] chapter.ts 溯源三键 + 集成测试 9 红→绿
- [ ] 双进程集成测试 5/6/7/8（fixture A/B + spawn index.ts + PUT 脚本，D-S3-5），逐条红→绿
- [ ] routes effective:next_chapter 新增（R1）+ GET /api/runtime-config（R3）；profiles.test 断言同步+用例 10/11 红→绿
- [ ] 停链行 diff 自查（D-S3-1 现值零触碰）；全量测试绿（基线 1182 只增不减）；commit（`feat(worker): 章边界热切换（版本快照/完整校验/单写者/两进程对账）+ run_steps 溯源三键`）

## Interfaces

- Consumes：S1-A `ProvidersFile`/readProvidersFile、S1-C `mutateProvidersFile`/`validateRuntimeUniqueness`、S0-C `buildRoleProviders`
- Produces：`loadHotReload`/`HotReloadOutcome`、GET /api/runtime-config 契约（**S3-B 消费**）、app_meta 键 `worker_config_version`（S3-B 消费）、`effective:'next_chapter'` 响应字段（**S3-B toast 语义消费**）