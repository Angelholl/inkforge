# Card-L3-C G1 前压测三项 harness + 降级链验证

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L3-C」节（逐字同源，冲突以计划为准；执行期修订 R3 已归档计划尾）。

## 根因

章程 G1② 门准入须「查询并发/上下文长度/本地小模型工具调用失败率」三项压测读数在案（蓝图 §③ :60 G1 前压测+降级路径=缓存→摘要→人工补料）。本卡落 harness+脚本工具面（读数产出本身=G1 门动作非本批）。

## 改动文件

- 新增 `apps/server/test/context/pressure.test.ts`（5 it：并发/长度 2/工具失败 2）
- 新增 `scripts/eval/ctxq-pressure.mjs`（真实库只读压测脚本）

零 src 触碰、零既有文件改动（纯 test/scripts）。

## 改法

按计划 Task-C1→C3 钉值逐字实现：
- 并发 it：5 书×20 章 fixture 上 200 路 Promise.all 混合查询（queryPrevTails/queryCharacters/queryContinuity/queryBlueprint 轮转，消费 L3-A service.ts）全成功零 throw；读数行格式钉 `[ctxq-pressure] n=200 p50=Xms p95=Yms fail=0`
- 脚本：`--db <路径> --n <默认 200>`，只读连接，同四查询轮转，fail>0 非零退出码
- 长度 it①：worldview 20000 满载+15000 字 draft 章现行装配，system+user 总长 ≤ totalBudget；确定性=两次装配逐字节一致（超收仅最大 volatile 槽迭代 10%）
- 长度 it②：compact 档 contractPrefix 3200 满载+tail 4000，槽合计 ≤ compactTotalBudget(9800) 零溢出
- 工具失败 it①：20 调用注入 6 失败（rate 0.30）→ toolOverThreshold()=true 且 escalate 至 digest→manual
- 降级链 it②：manual 级 needsHuman 语义，禁跳锚硬写（harness 模拟 ⑤ 调用方：cache 回 lastGood/digest 取 queryWorldviewDigest/manual 发 notice 记账不注入）

## 先红后绿回归测试

纯新增测试卡：pressure.test 首跑即红（若消费面缺失）→ 实现夹具后转绿；落点全为已落地 L3-A/L3-B 面的消费性测试。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/context/pressure.test.ts` 全绿（≥5 it）且输出行含 fail=0
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 993（基线 989 只增不减），`git diff --stat` 零既有文件改动
5. `pnpm deadcode`：knip oxc-parser 环境崩溃已知挂账（基线同崩），记录输出即视为通过，勿改环境
6. 冒烟：`node scripts/eval/ctxq-pressure.mjs --n 20 --db <临时目录种子库>` 输出读数行退出码 0

## 约束

- 执行者只 commit 不 push；卡外问题停报勿越界
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外红测=车道噪声，先 git log 核对停报
