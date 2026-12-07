# 卡 B2-03：keyUnavailable 露出（API + web 徽标）——跨机降级 UX

> 批 2 | DEC-2026-1207-01/02 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §5/§9+§10 Task-03（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：Task-02a（`readProvidersFileWithKeyState` 已落地）。可与 02b/05 并行（文件集无交集；并行闸 {02b ∥ 03}、{05 ∥ 03}）。

**根因**：解密失败（换机/换用户/DPAPI 不可达）须用户可见并给出重输路径（D-5+§9）；现状 `hasKey`（`apps/server/src/http/routes.ts:2288-2290` profileView 剥 keyRef→布尔）无法区分「没输过」与「不可解」。重输路径=既有 PUT /api/profiles/:id 三态（routes.ts:2353，undefined=不改/值=替换/''=清除）零新增 API。

**改动文件**：
- Modify `apps/server/src/http/routes.ts`（profileView + GET /api/profiles，:2288-2316 段）
- Modify `apps/web/src/api/client.ts`（`LlmProfileView` :83-94 加可选 `keyUnavailable?: boolean` + `keyUnavailableReason?: string`；`hasKey` :91 零改动）
- Modify `apps/web/src/components/ProfilesPanel.tsx`（Badge 三态）
- Modify `apps/server/test/http/profiles.test.ts`（只增）
- Modify `apps/web/src/pages/SettingsPage.test.tsx`（只增）

**改法（先红后绿）**：
1. 红：profiles.test 新例——假 FFI 注入解密失败 → GET /api/profiles 该 profile `keyUnavailable:true`+reason（R8 文案）、`hasKey:false`（与内存 '' 一致）、响应零明文零 blob。红。
2. routes：GET /api/profiles 改用 `readProvidersFileWithKeyState`；profileView 可选接收 keyErrors（POST/PUT 响应路径维持现形状+effective 语义零漂移）。步骤 1 转绿。
3. web：client.ts `LlmProfileView` 加两可选字段 + ProfilesPanel Badge 三态（key 已保存/未保存/**key 需重输**——keyUnavailable 优先，warn 徽标，文案=reason 首选或兜底「换机或换用户后加密密钥不可解，请重新输入」）。web 单测红转绿。
4. web 钉测：徽标渲染+只写语义（SettingsPage.test.tsx 既有例不动只增）。绿。

**先红后绿回归测试**：上述例；GET /api/settings 掩码面零漂移（`apps/server/test/http/settings.test.ts` 既有例全绿，:71-78 仅钉无文件例）；web 全量。

**验收命令**（验证链硬序；全量读数三段式，L-20261206-03）：
```
pnpm --filter @inkforge/server typecheck
pnpm --filter @inkforge/web typecheck
pnpm lint
pnpm --filter @inkforge/server test -- test/http/profiles.test.ts
pnpm --filter @inkforge/web test
grep -n "\.keyRef" apps/server/src   # 集合不超计划 §1.6 八处（routes.ts:2328/:2353/:2386 为既有写点/直读点，禁新增）
```

**GUI 变更验证**：本卡改 web 前端——提交前黑盒验证关键路径（profiles 面板三态徽标）；**目验前先调 lessons skill**；无论跑成与否，提交信息注明「GUI 已验证」或「GUI 未验证」；若 web-gui-tester 通道在本执行环境不可用→提交信息注明「GUI 未验证」并停手报主审补验，不得静默跳过。

**约束**：响应面零明文零 blob（S1 读取面条款）；keyUnavailable 仅布尔+人话 reason；shared 包零改动（DTO 全在 web，计划 §1.1 核值 18：shared 零 keyRef）；routes.ts 其余段落零触碰（PUT /api/settings 409 :2199-2202 只读端点语义不变、POST /api/settings/test :2206-2244 零触碰）；禁新增 providers.json 导出通道；测试不指主库 `apps/server/data`、不用默认端口 8787/8788（L-20261206-02）；debris 勿动；commit 前查 branch=master；index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`。

**提交**：`feat(server,web): key 需重输态露出（keyUnavailable 跨机降级 UX，GUI 已验证/未验证按实际）`，正文 `verify:` + `Refs: DEC-2026-1207-01/02`

**停手条件**：验收不可满足 / 文件集被迫越界 / 计划外缺陷 → 停卡上报主审，不临场改设计。