# 卡 S3-B：web 热切换状态面——「下一章生效」toast + 运行时配置版本行 + 两进程徽标

> 执行通道：ZCode Agent。项目根目录 `I:\inkforge`（pnpm monorepo），以下命令均在项目根目录执行。
> 真值源：`docs/plans/2026-12-06-api-redesign.md` §S3-B（:944-966，本卡为其提取；**计划文与卡面冲突处以本卡为准**）；裁决 DEC-2026-1206-02；契约真值=S3-A Produces（commit b180252：effective 字段四写端点 + GET /api/runtime-config + app_meta worker_config_version）。
> **前置：S3-A 已合入（HEAD b180252；基线 web 296、server 1192/129 全绿，主审实测）。**
> **串行派发（计划 :60 并行白名单：S3-A→S3-B）。**
> **行号重锚：语义锚点为主、行号为辅；漂移即按锚点定位并报告注明。**
> **env 名真值=INKFORGE_***（勿写 INKFORKE 拼写）。

## 补充裁决（主审，执行者照本卡执行）

- **D-S3B-1（toast 文案同步改写）**：既有 toast「已保存（配置版本 v{n}）」被 S1-D/S2-A web 用例正则 `/已保存（配置版本 v/` 钉死——计划 :954 固定文案「**已保存，下一章开始生效（配置版本 v{n}）**」落地后旧正则失配，既有用例同步改写（SettingsPage.test.tsx 内，净增不减）。
- **D-S3B-2（effective 消费+防御回落）**：client.ts profiles/roles DTO 组增 `effective?: 'next_chapter'`（可选——响应形状演进兼容）；toast 判定 `effective==='next_chapter'` → 新文案；缺失/异值（理论不发生）→ 旧文案兜底。configVersion 来源沿既有（create/update 后 reload() GET 取；roles 用响应自带）。
- **D-S3B-3（workerConfigVersion=null 语义）**：null（worker 未热载过，app_meta 无键）→ 显示「worker v—」，**不加徽标**（徽标=两值均非 null 且不等；null 是「暂无数据」非「确认不一致」，避免常亮黄噪）。计划用例只钉 3/3 无徽标与 3/2 徽标，null 面为本卡补充钉死。
- **D-S3B-4（补集审计，L-20261206-01 应用）**：受冲击既有断言=toast 文案正则（D-S3B-1 同步）+ profiles/roles 响应形状断言（若全形状 toEqual——effective 新增字段冲击，同步改写）；stubFetchWithProfiles 追加分路勿破既有分路；S2-A/S2-B 用例面（获取模型列表/测试 Profile 连接）零冲击（本卡只动 toast+状态区）。

## 继承全局约束

- 基线只增不减：web **296**（主审 S3-A 收口记录）；删除测试用例禁止；改写仅限 D-S3B-1/4 面。
- 验证链硬序；`pnpm lint` 基线 exit 0；lint 红=停报勿顺手修。
- 执行者只 commit 不 push；提交信息用步骤节钉死条目，正文 `verify:` 读数+「GUI 未验证（状态面延批收口 owner 实测）」。
- 卡外问题即停待裁决；**server 零触碰**；不引入新依赖；Q3 警示文案零新增（计划 :956）。
- GUI 条款：卡级链（web test/typecheck/build）必绿；GUI 实测点位记批次账（批收口 owner 实测，11-24 分工令）。

## 根因

热切换语义必须对用户可见——保存后不再「需重启」而是「下一章开始生效」（critic C3）；用户需看到服务/worker 两进程配置版本一致（两进程不一致=配置漂移可观测）。

## 改动文件（封闭清单，3 文件）

- Modify `apps/web/src/api/client.ts`（getRuntimeConfig() + DTO effective 字段）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（状态区扩展：运行时配置版本行+徽标；toast 文案）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（3 新用例+null 面用例+既有用例同步改写）

## 改法（UI 行为钉死，计划 :953-956 原文）

- **client.ts**：`getRuntimeConfig(): Promise<{ serviceConfigVersion: number; workerConfigVersion: number | null }>`（GET /api/runtime-config）；ProfilesResponse/roles 响应 DTO 组增 `effective?: 'next_chapter'`。
- **toast**：保存成功（effective==='next_chapter'）→「已保存，下一章开始生效（配置版本 v{n}）」（D-S3B-1/2）。
- **状态区新增「运行时配置版本」行**：`服务 v{serviceConfigVersion} · worker v{workerConfigVersion}`（null→「worker v—」D-S3B-3）；**30s 轮询沿 flag 观测面既有手法**（语义锚点：SettingsPage/ProfilesPanel 内既有轮询 setInterval 手法——grep 定位复用；组件卸载/面板关闭停轮询=清理纪律）；两值均非 null 且不等 → 黄色徽标「两进程版本不一致，等待下一章边界对齐」（计划 :955 文案逐字）。
- 不含任何警示文案（计划 :956；Q3 已禁多绑，无警示项）。

## 先红后绿回归测试（SettingsPage.test.tsx，stubFetchWithProfiles 追加分路）

1. `保存响应 effective==='next_chapter' → toast 文本含「下一章开始生效」与「v2」`（计划用例 1）。
2. `GET /api/runtime-config stub {serviceConfigVersion:3, workerConfigVersion:3} → 渲染「服务 v3 · worker v3」无徽标`（计划用例 2）。
3. `两值不等（3/2）→ 徽标文本「两进程版本不一致，等待下一章边界对齐」`（计划用例 3）。
4. （主审补）`workerConfigVersion:null → 「worker v—」渲染且无徽标`（D-S3B-3）。
5. （主审补）既有 toast/响应形状用例同步改写全绿（D-S3B-1/4，净增不减：web 296+）。

## 验收命令

以下命令均在项目根目录执行：

```
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/web build
pnpm lint
```

## 步骤

- [ ] client.ts getRuntimeConfig+DTO effective 字段；typecheck 过
- [ ] 用例 1 红 → toast 文案+effective 消费，绿
- [ ] 用例 2/3/4 红 → 状态区版本行+轮询+徽标，绿
- [ ] 既有断言同步改写（D-S3B-1/4）；全量 web test 绿（基线 296 只增不减）+ typecheck/build/lint
- [ ] commit（`feat(web): 热切换状态面——下一章生效 toast + 两进程配置版本对账徽标`）

## Interfaces

- Consumes：S3-A Produces（effective 字段、GET /api/runtime-config 契约、worker_config_version 语义）
- Produces：无下游卡（S3-B=切片末卡；批收口后 S4 挂起面消费）