# Card-L6-C A/B 组一盲评载体界面（收官卡）

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L6-C」节（逐字同源，冲突以计划为准）+**R6 修正（DEC-2026-1203-09）**：①用例 1 名整句清理为「创建：同书同章两 done run → 201；响应无 labelMap 键（经 redactBlind）」；②追加断言「评分 schema 拒 400 后该行 scores_json IS NULL 保持零污染」（并入用例 5）。

## 根因

蓝图 §⑥/:71-73「A/B 组一盲评载体（同章同设定两路径产出匿名对照盲评，量『喂什么』差距）」——G2 门②准入材料。泄盲防护（D-7）：label_map 服务端随机、未评分读面字段级剔除非置 null、评分一次定稿 409 守护、尺子版本 blind-r1 钉死。

## 改动文件

- 修改 `apps/server/src/http/routes.ts`（三端点+redactBlind 局部纯函数）、`apps/server/src/http/schemas.ts`（两 schema）、`packages/shared/src/api.ts`（三 DTO）
- 新增 `apps/web/src/components/BlindEvalSection.tsx`
- 修改 `apps/web/src/api/client.ts`（三方法）、`apps/web/src/pages/BookDetailPage.tsx`（尾部挂载；rail/App.tsx 零触碰）
- 新增 `apps/server/test/http/blind-eval.test.ts`（5 it 含 R6 零污染断言）、`apps/web/src/components/BlindEvalSection.test.tsx`（2 it）；`apps/web/src/pages/BookDetailPage.test.tsx` 仅追加 1 it

## 改法

按计划 Task-C1→C3 钉值逐字实现。关键钉值：
- 创建校验链：book 404→schema 400→run 不属书/未 done/章越界 400→同 run 400→201 回 redactBlind 行
- redactBlind：未评分剔除 labelMap 键（`'labelMap' in row` 为 false），已评分保留揭示；评分响应回 labelMap+scores 含 rulerVersion 'blind-r1'
- 评分定稿：recordBlindScores 已评分 throw→409「该盲评已评分」；schema overall 1-10 整数拒 0/11/小数
- web 分区：折叠 Card「盲评（A/B 组一）」，新建区 run 下拉仅 done 态，已评分行展示分数+甲乙↔run 揭示+尺子版本；提示行照计划字面；rail 零新增（App.tsx RailLink 计数不变=锚）
- 行为零变化宪法：web 既有用例零改动（仅追加）；polish.ts git diff 恒空（排除项 7 验收锚）

## 先红后绿回归测试

先落 blind-eval.test 5 it 证红（端点不存在）→ 实现转绿；用例 3 泄盲断言+用例 5 零污染断言即止损线回归锚。

## 验收命令（验证链硬序，本批收口）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/http/blind-eval.test.ts` + `pnpm -C apps/web exec vitest run src/components/BlindEvalSection.test.tsx src/pages/BookDetailPage.test.tsx` 全绿（≥8 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿：server ≥ 1071（基线 1066 只增不减）、web ≥ 279；既有用例零改动
5. `pnpm deadcode`：blindEval.ts 死文件告警本卡应消；polish.ts diff 空证明
6. 冒烟：mock 两 run（flag off/on 同章各一）→ UI 创建盲评→评分→揭示正确；curl 断言未评分 GET 无 labelMap 键（先单独起 server 完成迁移，规避双进程 migrate 竞态挂账）
7. **web-gui-tester 黑盒验证（硬条款，目验前先调 lessons）**：四场景照计划钉值（①未评分数行无甲乙对应信息；②评分提交揭示+尺子版本；③重复评分 409 文案；④折叠态不占版面）。截图存 gui-test-screenshots/，提交信息注明「GUI 已验证」

## 约束

- **commit 前 git status 逐一核对写集 staged（memory.ts 先例 af84190）**
- 执行者只 commit 不 push；卡外问题停报勿越界
- GUI 变更未经黑盒四场景不得 commit
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 提示行/表头文案为内容钉值禁改字面
