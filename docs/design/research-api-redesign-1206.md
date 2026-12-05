# API 接入层重设计调研底账（2026-12-06）

来源：code-reader 调研卡 ×3（inkforge 现状 / SubTrans 参考 / 消费点盘点）+ decision-critic 评议汇总落盘。作为 S0→S3 施工输入（裁决见 docs/decision-log.md 尾部 DEC-2026-1206-01）。所有行号以 git HEAD d6c4e96 为准。

## 一、inkforge 现状（实证）

### 配置与载入
- 设置真值源=文件非 DB：dev 态 `~/.inkforge/config.json`（settings.ts:18-20，INKFORGE_CONFIG_FILE 可覆盖）；装机态正常在安装目录 `data\`（desktop/src-tauri/src/main.rs:99-100,112，DEC-2026-1123-01），不可写回退 %APPDATA%（main.rs:78）；装机态另有第三通道 `inkforge.env`（main.rs:16-29）。
- zod schema 仅 6 字段：STRATA_BASE_URL/STRATA_API_KEY/STRATA_MODEL + INKFORGE_CLOUD_BASE_URL/API_KEY/MODEL（settings.ts:7-16）。明文 JSON，原子写 tmp+rename（settings.ts:45-50）。未知键被 z.object 丢弃（settings.ts:36）——回滚旧版保存一次即静默洗掉新键（HIGH_RISK 异议机制）。
- 合并序 env < 文件（config.ts:241-243，文件压过 env=DEC-2026-1112-02 owner 拍板）。启动一次性载入；改设置须重启（PUT /api/settings 回 restartRequired，routes.ts:2156）。
- readSettingsFile 读失败/JSON 非法一律返回 {}（settings.ts:24-35）——直接热重读会静默回落 env；STRATA_* 必填缺失时 loadConfig 抛错（config.ts:126-128）→ worker 崩溃循环（supervisor.ts:45-56，退避重启）。
- 硬编码项：contextWindow local 524288 / cloud 200000（config.ts:249,261）、maxOutput 8192（:250,262）、超时表按 step 维度（:293：draft 3600000/qc 900000/rewrite 3600000/summarize 1200000/refine 180000）、temperature/topP 调用点写死（chapter.ts:420-421 等，全仓 19 个调用点）。pickBudgetProfile 8k 分档（config.ts:237-239，阈值 8192）。

### Client 与路由
- 唯一真实 client=Anthropic Messages 协议：createAnthropicProvider（llm/anthropic.ts:16），fetch `${baseURL}/messages`（:35-44），x-api-key 头（:39），未设 redirect 策略（critic 风险 #9：跨源重定向可能带 key）。LlmProvider 接口（llm/types.ts:22-24）；CompletionRequest 无协议专属字段（types.ts:3-14）——双协议接缝便宜。mock 独立（llm/mock.ts；mock 仅认 env=DEC-2026-1117-03）。
- 角色路由：6 角色（config.ts:5：planner/drafter/qc/rewriter/summarizer/refiner）；factory.ts:7-20 pickProviderForRole/createRoleProvider；INKFORGE_ROLE_* 仅 local|cloud 二值（config.ts:135-140）。
- 重试：MAX_RETRIES=2 指数退避+抖动（anthropic.ts:6-7,50-71），可重试=429/500/502/503/504/529；流式中断整次重发（无部分续传）。SSE error 事件被忽略（anthropic.ts:119-143）→ 截断文本可当成功返回（critic 风险 #8）。
- 流式：仅 draft/rewrite 两处（chapter.ts:429,699），SSE 手写（anthropic.ts:98-117 readSse），delta 经 step.delta 事件发前端；其余调用全阻塞。
- 连接测试：POST /api/settings/test（routes.ts:2161-2199）：草稿>config>env 解析、不落盘；真发极小 chat（maxOutputTokens 1、timeout 10s 硬编码 :2186）；只能测 local 形态端点。
- 模型发现：无（全仓 /v1/models 零命中），模型名纯手填。
- key 读取面：回 has_key 布尔（routes.ts:2132,2135），不回显明文——现状正确，保持。
- 溯源：run_steps provider 标签恒 'local'——chapter.ts:168 roleLabel() 缺省 'local'，生产无 labels 注入；记录点 chapter.ts:456,470,716,725。

### 三个存量 bug（实证）
1. **模型名错位**：所有角色 model 写死 STRATA_MODEL（config.ts:267-274）；多数调用点直接取 local.model（chapter.ts:157 等），角色路由到 cloud 时模型名错位。
2. **角色路由架空**：worker 主链路不注入 providers——worker/main.ts:27 只造单 local provider；queue.ts:47,68,86、loop.ts:29 传参均无 providers；唯一注入缝=测试 test/llm/routing-e2e.test.ts:59。INKFORGE_ROLE_DRAFTER/QC/REWRITER/SUMMARIZER 在整章管线从未生效；仅 planner/summarizer/refiner 经 routes.ts HTTP 端点生效。
3. **预算/门控错位**：约 20+ 处「请求走 cloud 角色、预算/模型名按 local 档算」（底账见第三节）。HTTP planner 端点今天已现实错位（INKFORGE_ROLE_PLANNER=cloud 即触发）。

## 二、SubTrans 参考设计（实证；Python 栈，语义不同不照搬）

核心：单一 OpenAI 兼容 client + 三张 provider 预设表 + 按阶段槽位配置 + 错误分类重试 + 双层健康检查 + 在线模型发现 + 云端→本地 fallback。

可借鉴要点：
1. 预设表归一化（显示名/endpoint 默认/模型默认），新 provider=加一行预设，不搞 per-provider 适配器（refine/config.py:101-125）。
2. 单点解析 resolve_endpoint/resolve_api_key/resolve_model（config.py:575-604）；key 解析链 显式→env→密钥库。
3. 按槽位独立配 provider+model+endpoint，多 provider 并存（StageConfig，config.py:282-293）。
4. key 安全：DPAPI 加密落盘+原子写+写锁（refine/secrets.py）；前端只回 has_key 布尔（api.py:2322）。
5. 错误分类驱动重试：瞬态 {408,429,500,502,503,504} 指数退避；401/403/连接拒绝快速失败不重试；环境错（LM Studio 模型卸载）走专用恢复回调（llm_client.py:114-136,465-549）。
6. 双层健康检查：轻探活（GET /v1/models 任意响应=通）+ 真连通测试（极小 chat，api.py:2172-2228）。
7. 在线模型发现：models.list；LM Studio 区分已加载/已下载（api.py:2089-2170）。
8. 细节：回环端点 trust_env=False 绕系统代理；SDK max_retries=0 防双层重试叠加；思考模型 reasoning_content 兜底；空模型名 validate 拦截绝不发请求。

局限（勿抄项）：无流式（全 stream=False）；无 Anthropic 原生协议；配置分层方向是 env 压过文件（与墨炉 DEC-2026-1112-02 相反）；SSRF 拒私网（墨炉主场景就是回环/内网）；批级失败隔离/行级降级（翻译批处理语义，墨炉章节制不同）。

## 三、消费点盘点底账（S0 施工输入，全量 grep）

`config.providers.local/cloud` 行级 46 处（src 生产 36 + 脚本 9 + 注释 1），语义调用点归并约 31；apps/web 零命中。此前「约 25 处」为抽查量级，实际生产语义点多 20-25%。

### 能力错位风险排序（请求角色可 cloud、预算/模型名按 local 档算）
1. **单章管线（worker 路径）14 处**：chapter.ts:157,210,311,329,366,424,425,465,681,695 + summarize.ts:72 + quality/l1.ts:29,41,47 + contract/collect.ts:49。当前因 worker 未注入角色路由而「侥幸一致」（全走 local）；一旦 S0 在 worker/main.ts:27 打通角色路由，这 14 处立即全部错位——**必须同批/同卡改，禁止拆开**。
2. **HTTP planner 端点 10 处**：routes.ts:580,589,653,662,752,754,813,815,883,1704——角色路由今天已生效，最现实的现存错位面。
3. **summarizer/refiner 2 处**：routes.ts:1443（analyzeImitation 传 providerConfig=local，provider 却是 summarizer 角色）、refine.ts:56。
4. **无错位、保持不动**：routes.ts:2075/2081/2090、polish.ts:97/103/132、index.ts:28、backfill-summaries.ts:100、style/cli.ts:44、scripts/*（capture-qc-raw.mjs:34、baseline-one-chapter.ts:52,60,80）。

### 语义分类（file:line）
- 预算计算（contextWindow/maxOutput 减法）8：routes.ts:580,653,754,815,2075；chapter.ts:210；polish.ts:97；l1.ts:41
- 门控/分档 pickBudgetProfile(local.contextWindow) 8：contract/collect.ts:49；chapter.ts:311,329,366,465,681；quality/l1.ts:29；scripts/capture-qc-raw.mjs:34
- estimateOutputBudget 传 local profile 3：routes.ts:752；chapter.ts:424,425,695
- maxOutputTokens 取值 8：routes.ts:589,662,883,1704,2081；polish.ts:103；summarize.ts:72；l1.ts:47；refine.ts:56
- 模型名取值（写版本标签）4：chapter.ts:157；polish.ts:132；routes.ts:2090；scripts/baseline-one-chapter.ts:60,80
- provider 构造点 5：index.ts:28；worker/main.ts:27；backfill-summaries.ts:100；style/cli.ts:44；scripts/baseline-one-chapter.ts:52
- 能力值直读（providerConfig 整体传递）1：routes.ts:1443
- timeouts 消费 10：routes.ts:884(summarize),2082(rewrite)；chapter.ts:426(draft),570(qc),696(rewrite)；polish.ts:104；summarize.ts:73；l1.ts:48；refine.ts:57——按 step 键取值；step 与角色非一一对应（rewrite 一步可能双角色），S0 若把 timeout 并入角色 profile 则顺势一处改，否则保持 step 维度
- temperature/topP 19 调用点：chapter.ts:420-421(0.9/0.9 draft),567-568(0.2 qc),693-694(0.7 rewrite)；routes.ts:587-588,660-661,761-762,822-823,881-882,1702-1703,2079-2080,2183-2184；polish.ts:101-102；summarize.ts:70-71；l1.ts:45-46；refine.ts:54-55；plot.ts:32-33；worldview.ts:34-35；spectrum.ts:66-67；imitation.ts:51-52；style/analysis.ts:50-51；character-instantiate.ts:78-79——S0 可收进角色 profile 逐点替换，也可 S1 再做
- factory 调用点 14（全在 routes.ts）：208,387,434,437,530,583,656,757,818,877,1376,1409,1441,1696,1868；**routes.ts:437（pickProviderForRole(config,'refiner')）是全仓唯一「角色一致」正确范例，S0 resolveRole 形态模板**
- RoleProviders 注入缝：声明 chapter.ts:81(PipelineRole),83-90(interface 含 labels),96(deps.providers?)；消费 chapter.ts:167(roleProvider),168(roleLabel)；生产侧注入=无；测试注入 routing-e2e.test.ts:59

## 四、critic 评议要点（decision-critic，2026-12-06）

总评：有条件支持（C1-C4 四条件）。唯一 [HIGH_RISK_OBJECTION] 迁移不可逆 → **已采纳**：新格式落新文件、旧 config.json 迁移后只读不写、附迁移测试+回滚演练。

- **C1 迁移可回滚**：幂等；覆盖四类边界——env-only 环境（迁移只读文件会得零 profile，需保留一个版本 env 兜底档）/cloud 部分填写/首装模板占位值（main.rs:25-28，不得迁成可用 profile）/迁移目标不可写（写失败不阻断启动，走 configFilePath()）。零 profile 可启动：设置路由可用、LLM 路由 503（现状 STRATA_* 缺值 index.ts:17 直接退出码 1；无 config 只挂 health app.ts:34）。
- **C2 能力按角色解析**：profile 带 contextWindow/maxOutput（至少预设给默认值），预算与门控一律按 resolveRole 结果计算；验收=drafter 绑 8k 档 profile，断言走 draft8k 且预算取自该 profile + `config.providers.local` 消费点清零。
- **C3 热切换语义**：章边界快照（章内不变，与落地词表「进行中 run 不受影响」先例一致 routes.ts:2216）；完整校验（含角色→profile 引用完整性）通过才替换，否则保留上一份有效配置并上报状态；单写者=服务进程，worker 只读；读改写之间不 await（现 handler 同步 routes.ts:2143-2155）；启动期参数（port/dataDir/mock/refactor 开关）永不走热通道；服务端对 PUT 和手改文件都生效（UI 把配置路径回给前端 routes.ts:2136，手改是既有用法；只热载 worker 会两进程不一致——服务端 state.config 是启动常量 app.ts:38-46）；UI 显示「下一章生效」+ 两进程配置版本。退路：章边界 worker 优雅退出重启（supervisor.ts:47-50 退出码 0 不再重启，需新增请求重启信号）。
- **C4** openai.ts 独立切片或 owner 明确需求后排期。
- **结构修正**：预设=代码常量模板非单例（「Strata 本地档」与「Strata API」要能并存）；profile 实例形如 { id, presetId, label, protocol, baseUrl, keyRef, model, 能力覆盖 }；角色绑定=默认 profile+每角色可选覆盖；被引用 profile 禁删（409 或显式解绑）。
- **溯源**：run_steps 应记 profileId+model+配置版本（现状 provider 标签恒 local 无信息量）。
- **超时**：真测超时不能沿用 10s——本地冷启动首请求含模型加载实测 84.9s（DEC-2026-1114-02），20s 探针都曾被误判离线。
- **协议事实**：Strata 端点是 Anthropic Messages 非 OpenAI 兼容（DEC-2026-1111-03 第 1 条，decision-log.md:37）；「统一 OpenAI 兼容 client」旧决定因此被改掉——本设计是 DEC-2026-1111-03 的扩展而非推翻。
- **勿抄项**：配置分层方向（SubTrans env 压文件，墨炉相反）；SSRF 私网拒绝（有效边界=现有 CORS 白名单 routes.ts:134-138，写操作维持 JSON content-type，key 只发往保存时对应地址）；批级失败隔离/行级降级。

## 五、裁决与切片（DEC-2026-1206-02 owner 终决，覆盖 DEC-2026-1206-01 代决；全文见 decision-log.md 尾部）

- 切片：S0 修存量 bug+能力按角色解析（零行为变化可先行）→ S1 profile 模型+迁移+设置 API/UI → S2 模型发现+连接测试 → S3 热切换 → S4 openai.ts（**排期在 S0→S3 之后，owner 确认要接 OpenAI 协议提供商**；本轮零开工，开工前细化端点/模型/时间窗）。四切片各自独立验收。
- Q2 失败策略：维持「堵死一律停」（owner 2026-12-01 拍板 + DEC-2026-1206-02 确认），fallback 零工作，queue.ts 停链逻辑零触碰。
- Q3 同运行时多模型分流：**禁止，且项目不添加此功能**（owner 终决，覆盖代决「允许+警示」）。设计落点：禁止多角色绑定到同一运行时（同一 baseUrl）的不同模型；S1 profile/角色绑定加校验——同 baseUrl 绑不同模型即拦截（400/409）。删除代决的「UI 警示文案」与「LM Studio 实机实测」放行前置（功能禁止，无实测必要）。依据：DEC-2026-1202-07 切档中断风险在配置层根除。
- key 加密=批 2 挂账（owner「装机数据根是否要求可搬迁」留悬置；默认不加密、明文沿现状、数据根策略不变）。
- S1 卡面必含附加条件：key 读取面不得回传明文（掩码/只写）；新配置文件权限不低于现 config.json；备份/导出面不得新增明文 key 暴露；不新增 mock 文件开关；文件压过 env；新文件落数据根（安装目录）。
- 红线：修 bug 必带回归测试、基线只增不减（现终账 server 1077/web 279/shared 37，施工时以实测为准）；设置页属 GUI 变更、提交前黑盒验证；验证链硬序=静态检查→定向测试→全量测试→冒烟→安全深扫比基线（零新增才放行）；执行者只 commit 不 push。
- 留悬置待 owner 三项（不阻塞 S0-S3）：① 是否需要 OpenAI 协议 provider；② 是否维持「堵死一律停」；③ 装机数据根是否要求可搬迁。