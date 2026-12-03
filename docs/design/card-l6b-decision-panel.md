# Card-L6-B 拍板面板 + flag 观测面 + notice 呈现

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L6-B」节（逐字同源，冲突以计划为准；R6 修正见计划尾：OPEN-4 补「评分 400 零污染」归 L6-C；OPEN-2 范围锁=拍板卡不消费 triageOverride）。decisions：DEC-2026-1203-09。

## 根因

蓝图 §⑥（refactor-blueprint-2026-12-02.md:58/:67/:82）「答拍板/读简报」动词落地：遥测→报告→拍板闭环；**参数变更永远人裁决=拍板只记决策零参数写回（:82 不做清单红线，止损线断言）**。L6 记录面无 flag（D-3 已裁：纯新增无切流对象）。

## 改动文件

- 修改 `apps/server/src/pipeline/chapter.ts`（draft outputJson.guidancePending 条件键，与 notice 同条件）
- 修改 `apps/server/src/http/routes.ts`（POST/GET decisions+GET refactor/flags 三端点）、`apps/server/src/http/schemas.ts`（decisionPostSchema）、`packages/shared/src/api.ts`（三 DTO）
- 修改 web 五文件：`api/client.ts`（三方法+getAttribution）、`hooks/useRunEvents.ts`（notices 收集）、`pages/RunPage.tsx`（notice 列表+拍板卡+归因报告折叠区）、`pages/SettingsPage.tsx`（重构开关只读分区）、`components/RunAsideCard.tsx`（notice 行+:71 404 嗅探收拢为 ApiError status）
- 新增 `apps/server/test/http/decisions.test.ts`（4 it）、`apps/server/test/http/refactor-flags.test.ts`（2 it）；web 三测试文件仅追加（4 it）

## 改法

按计划 Task-B1→B4 钉值逐字实现。关键钉值：
- decisions POST：只记决策零参数写回；UNIQUE 冲突 409「该 run 此码已拍板」；未知 run 404；schema 拒 400
- flags 端点 16 布尔键直读 config，只读非控制（零写回端点锚=putQuality/putLandingWords 计数不变）
- guidancePending 键条件=guidanceOutcome compiled+fallback（L2 off 零键，draftTaskText 先例同构）
- web 拍板卡 pending=steps 扫 guidancePending 减已答项；两选项后果文案照计划 D-6；已答只读；复刷不复活
- notice 列表 ⚠ 前缀 warn 色；RunAsideCard dim 色；`includes('→ 404')` 全仓 grep=0（backlog 清账）
- SettingsPage 分区 16 项 Badge 只读（无 input 控件=验收断言）
- 行为零变化宪法：无 flag 面；web 既有用例零改动（仅追加）

## 先红后绿回归测试

先落 server 6 it+web 4 it 证红（端点/组件不存在）→ 实现转绿；「参数零写回」断言（flags 分区无 input+端点计数锚）即止损线回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/http/decisions.test.ts test/http/refactor-flags.test.ts` + `pnpm -C apps/web exec vitest run src/pages/RunPage.test.tsx src/hooks/useRunEvents.test.tsx src/pages/SettingsPage.test.tsx` 全绿（≥11 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿：server ≥ 1063（基线 1059 只增不减）、web ≥ 276；既有用例零改动
5. `pnpm deadcode`：L6-A 登记的两仓储死文件告警本卡应消（消费落地）；oxc-parser 挂账同前
6. **web-gui-tester 黑盒验证（硬条款，目验前先调 lessons）**：四场景照计划钉值（①全 off→分区 16 项全 off 无拍板卡；②L2 on+稀疏 fixture→拍板 pending→点选提交→pending 消失已答只读→复刷不复活（D-6 锚）；③L4_TELEM=on→归因报告折叠区出文本零写回按钮；④RunAsideCard 404 文案不变）。截图存 gui-test-screenshots/，提交信息注明「GUI 已验证」
7. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（**先单独起 server 完成迁移再起全量，规避双进程 migrate 竞态挂账**）

## 约束

- **commit 前 git status 逐一核对写集 staged（memory.ts 先例 af84190）**
- 执行者只 commit 不 push；卡外问题停报勿越界
- 拍板卡不消费 triageOverride（OPEN-2 范围锁死）
- GUI 变更未经 web-gui-tester 黑盒验证不得 commit
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 后果文案/表头/提示行为内容钉值禁改字面
