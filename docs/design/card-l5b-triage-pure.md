# Card-L5-B 分诊纯函数模块（误报/句修/段修/结构四分诊）

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L5-B」节（逐字同源，冲突以计划为准；R6 修订见计划尾）。decisions：DEC-2026-1203-09。

## 根因

蓝图 §⑤（refactor-blueprint-2026-12-02.md:64）「rewrite 前置唯一 LLM 分诊点」——误报识别省 rewrite 轮。本卡落分诊判定纯函数基座（零 flag 零接线=纯旁路，L3-A 先例；消费在 L5-C）。

## 改动文件

- 新增 `apps/server/src/pipeline/triage.ts`（四导出+两常量，签名照计划逐字）
- 修改 `apps/server/src/prompts/render.ts`（追加 renderTriageTask，既有导出零触碰）
- 新增 `apps/server/test/pipeline/triage.test.ts`（7 it）
- 新增 `apps/server/test/prompts/triage-render.test.ts`（2 it）

## 改法

按计划 Task-B1→B3 钉值逐字实现。关键钉值：
- 三行 plainproto 解析 VERDICT/CONFIDENCE/NOTE；kind 非法或置信非 [0,1] 有限数 → undefined；禁 repair 重试（单调用无状态 D-2）
- TRIAGE_CONFIDENCE_FLOOR=0.7 / TRIAGE_ANCHOR_BUDGET=1500（章程 §2 常量口径，非用户旋钮）
- triageAction 映射钉死：sentence/section→targeted、structure→full、false_positive→skip
- renderTriageTask 五表头块序钉死（【分诊任务】→【审校发现】全量含 minor →【机械门未过】→【事实基线】tail 1500 →【输出格式】）；零 LLM 零 catch
- triage.ts `grep -c "await"` = 0（纯函数无 IO）；catch 仅限计划钉值允许处（本卡应为 0）

## 先红后绿回归测试

纯新增测试卡：triage.test 首跑红（模块不存在）→ 实现转绿。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/pipeline/triage.test.ts test/prompts/triage-render.test.ts` 全绿（≥9 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1046（基线 1037 只增不减）；`git diff --stat` 零既有测试改动
5. `pnpm deadcode`：parseTriageVerdict 等在 L5-C 接线前若被标死导出属预期（L5-C 消费），登记即可；oxc-parser 崩溃挂账同前
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（本卡无接线只验零破坏）

## 约束

- **commit 前必查 `git status`：写集文件逐一 staged，禁遗漏源文件**（L4-B memory.ts untracked 漏网先例 af84190）
- 执行者只 commit 不 push；卡外问题停报勿越界
- render.ts 只追加不改既有行（`git diff --stat` 证明）
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 表头/输出格式文案为内容钉值禁改字面
