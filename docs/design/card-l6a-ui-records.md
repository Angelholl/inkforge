# Card-L6-A 迁移 0023（独占跑）+ 两仓储 + deleteBook 补清

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L6-A」节（逐字同源，冲突以计划为准）+**R6 追加（DEC-2026-1203-09）**：Task-A4 除 attribution_log 外追加 **worldview_profiles 孤儿清理**（critic 实证 books 表 worldview_digest_id 绑定列 books.ts:44/:71/:248，删书后 profile 行成孤儿——与 attribution_log 同模式收口）。

## 根因

蓝图 §⑥（refactor-blueprint-2026-12-02.md:58/:67/:71-73）「答拍板」记录基座+A/B 组一盲评载体存储。0023 两表（decision_log/blind_eval）独占跑；本卡无端点无 GUI=纯存储旁路。

## 改动文件

- 新增 `apps/server/src/db/migrations/0023_ui_records.sql`
- 修改 `apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`（toBe(22)→toBe(23) 机械联动+新增 0023 it+open.test :38 标题陈旧修正=去数量词）
- 新增 `apps/server/src/db/repositories/decisions.ts`、`apps/server/src/db/repositories/blindEval.ts`
- 修改 `apps/server/src/db/repositories/books.ts`（deleteBook 两行清理）、`apps/server/test/http/books-delete.test.ts`（追加 2 it）

## 改法

按计划 Task-A1→A4 钉值逐字实现+R6 追加。关键钉值：
- SQL 全文照计划（UNIQUE(run_id,code)/blind_eval scores_json NULL 可写已评分服务端 409 守护/回滚注释内置）
- 迁移联动：发放时先 grep 复核 toBe(22) 起点（migrate 16/open 3），机械全量替换；toBe(23) 终点 18 处；两文件 toBe(22)=0
- 仓储签名照计划逐字：RULER_VERSION='blind-r1' 导出；labelMap 创建时 Math.random()<0.5 随机；JSON 直用零 catch；decisions UNIQUE 冲突 throw 显式暴露（禁 INSERT OR）
- deleteBook 事务内 contract_versions 行后追加两行：`DELETE FROM attribution_log WHERE book_id = ?` 与 `DELETE FROM worldview_profiles WHERE id IN (SELECT worldview_digest_id FROM books WHERE id = ?)`（R6 追加；**operator_lib 不清理**——无 book_id 全局种子表，防臆造）；books-delete 测试追加 2 it（attribution 孤儿清理+worldview_profiles 孤儿清理，种他书行对照）
- **迁移卡独占跑禁并行**
- 行为零变化宪法：无 flag 纯存储旁路；既有用例除 migrate/open/books-delete 联动外零改动零删除

## 先红后绿回归测试

迁移 it 与 deleteBook 2 it 先落证红（表不存在）→ 实现转绿。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/http/books-delete.test.ts test/db/migrate.test.ts test/db/open.test.ts` 全绿（≥5 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1060（基线 1056 只增不减）；`git diff --stat` 既有测试仅三联动文件
5. `pnpm deadcode`：仓储消费在 L6-B/C，knip 死导出告警登记即可（L5-B 条款同口径）；oxc-parser 崩溃挂账同前
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（迁移不炸启动；**冒烟前先单独起 server 进程完成迁移再起全量，规避双进程并发 migrate 竞态挂账**）；回滚演练：0023 回滚注释 SQL 手工执行+重迁数据 intact

## 约束

- **commit 前 git status 逐一核对写集 staged（memory.ts 先例 af84190）**
- 执行者只 commit 不 push；卡外问题停报勿越界
- books.ts 只追加两行 DELETE+注释（git diff 审）；测试文件只追加
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
