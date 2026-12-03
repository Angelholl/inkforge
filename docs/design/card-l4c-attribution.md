# Card-L4-C 归因遥测（迁移 0022 独占跑）+ 人读报告

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L4-C」节（逐字同源，冲突以计划为准；R2-R5 修订已归档计划尾——SQL 全文以计划内含 anchor_key 修法① 版本为准）。

## 根因

蓝图 §④（refactor-blueprint-2026-12-02.md:62）「归因遥测（报警→契约维度标签→版本留痕→人读报告）；参数变更永远人裁决」。本卡落归因面收官：0022 迁移（**独占跑禁并行**）+attribution 模块+只读报告端点；禁自动调参=表无任何参数写回消费方。

## 改动文件

- 修改 `apps/server/src/config.ts`（L4_TELEM 单 flag，无 _SHADOW=D-2 偏离已裁）
- 新增 `apps/server/src/db/migrations/0022_attribution_log.sql`
- 新增 `apps/server/src/quality/attribution.ts`（mapL0CheckLabel/mapFindingLabel/appendAttributionRows/runAttributionReconcile/listAttributionByRun/renderAttributionReport）
- 修改 `apps/server/src/pipeline/chapter.ts`（qc 门点写入+finalize 对账钩子，均 flag 守卫）
- 修改 `apps/server/src/http/routes.ts`（GET /api/runs/:runId/attribution 只读端点）
- 修改 `apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`（toBe(21)→toBe(22) 机械联动+新增 0022 it）
- 修改 `apps/server/test/config.test.ts`（仅追加 1 it）
- 新增 `apps/server/test/quality/attribution.test.ts`（7 it 含 3b）、`apps/server/test/http/attribution.test.ts`（2 it）

## 改法

按计划 Task-C1→C5 钉值逐字实现。关键钉值：
- SQL 全文照计划（含 anchor_key 列+UNIQUE(version_id,alarm,label,anchor_key)+dimension NOT NULL DEFAULT ''；回滚注释内置）
- anchor_key：l1_finding 行=dimension||'#'||sha256(quote).slice(0,16)；l0/gate 行=dimension 原值；dimension 恒写原值禁 NULL
- label 映射表逐键照计划 D-6（执行者禁改键值）；l0 hardFail 名单与 l0.ts:327 同式表
- runAttributionReconcile warn 文案带 `[attribution-reconcile]` 前缀
- 迁移联动：发放时先 grep 复核 toBe(21) 起点（migrate 14/open 3 快照），再机械全量替换；toBe(22) 终点 16 处；两文件 toBe(21)=0
- 行为零变化宪法：单 flag 缺省 off=零写入零事件；既有用例除三钉值联动文件外零改动零删除

## 先红后绿回归测试

先落 attribution.test×2 证红（模块/表不存在）→ 实现转绿；it-3b（同维度多 findings 恰 2 行）即 critic HIGH_RISK 修法①回归锚；it-4 对账漂移 spy console.warn。

## 验收命令（验证链硬序，本批收口）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/quality/attribution.test.ts test/http/attribution.test.ts test/db/migrate.test.ts test/db/open.test.ts test/config.test.ts` 全绿（≥10 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1022（基线 1013 只增不减）；web 272 抽查不变
5. `pnpm deadcode`：oxc-parser 崩溃挂账同前（记录即过；复跑成功则零新增告警）
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_TELEM=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章 → `curl /api/runs/<id>/attribution` 出 report 含 gate 行；全 flag off 重启 → enabled:false；回滚演练第 4 项抽演：0022 回滚注释 SQL 手工执行+重迁数据 intact（端口被占换空闲口）

## 约束

- **迁移卡独占跑禁并行（全局红线）**——本卡串行在队尾天然满足，执行期间不得并行其他写卡
- 执行者只 commit 不 push；卡外问题停报勿越界
- chapter.ts/routes.ts 为热文件，落码前读现行态，行号漂移以字面锚为准
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外红测=车道噪声，先 git log 核对停报
- label 映射表/报告标题为内容钉值禁改字面
