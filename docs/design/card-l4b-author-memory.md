# Card-L4-B rewrite 作者记忆（原任务+原稿+findings）

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L4-B」节（逐字同源，冲突以计划为准；R4 已归档计划尾——「零 catch」钉值语义已全局修正为「catch 仅限 JSON.parse 一处」，本卡 memory.ts 无 parse 面=仍须 grep catch=0）。

## 根因

蓝图 §④（refactor-blueprint-2026-12-02.md:62）「rewrite 带作者记忆（原任务+原稿+findings 三轮续写）」——现行 rewrite 修订轮不知首轮任务与原稿。本卡落作者记忆槽（owner 已裁：三轮=记忆累计窗口，maxRounds 维持 2 不改；full 式不注入）。

## 改动文件

- 修改 `apps/server/src/config.ts`（双 flag L4_MEM/_SHADOW+RewriteBudgets.memory=800）
- 新增 `apps/server/src/quality/memory.ts`（buildAuthorMemory 纯函数）
- 修改 `apps/server/src/pipeline/rewrite.ts`（RewriteSlotsInput.memory?；仅 targeted 式 original 后 findings 前插槽）
- 修改 `apps/server/src/pipeline/chapter.ts`（draft outputJson.draftTaskText+memOutcome 构建+targeted 注入+memShadow 读数）
- 新增 `apps/server/test/quality/memory.test.ts`（5 it）
- 新增 `apps/server/test/pipeline/memory.test.ts`（6 it 含 5b）

## 改法

按计划 Task-B1→B5 钉值逐字实现。关键钉值：
- 记忆块三节钉死：`【作者记忆】`表头→【首轮任务】originalTask.slice(0,200)（head）→【首轮草稿结尾】originalDraft.slice(-400)（tail）→【累计问题】findings blocker→major→minor 排序（同序保入参序）、去重键 dimension+'\u0000'+quote、行文本 `- [${severity}]（${dimension}）${quote.slice(0,30)}`、上限 6 行贪心（块长+1+行>800 且已收≥1 行即停；首行预算余量无条件收；全占满 0 行合法）；三节全空→{kind:'empty'}
- 槽位：targeted 式 original 之后 findings 之前，stable:false keep:'head'，budgets.memory=800（缺省 0=不产槽）；**full 式/draftSlots 不加 memory 键=零触**
- draftTaskText 仅 l4Mem||l4MemShadow 时写 outputJson（off 零键形状零变化）；resume 从 priorSteps 回读，缺步回落现行 draftTask
- shadow 只构建+memShadow 读数不注入；8k 照常注入（Task-B5 it-5b 记 memShadow.originalShrink 读数留痕，不断言具体值）
- 行为零变化宪法：两 flag 缺省 off；off 路径 rewrite user/outputJson 逐字节同合入前

## 先红后绿回归测试

先落 memory.test×2 证红（模块/接线不存在）→ 实现转绿；off 逐字节断言（管线 it-2）即回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/quality/memory.test.ts test/pipeline/memory.test.ts test/config.test.ts` 全绿（≥11 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1013（基线 1002 只增不减）；`git diff --stat` 零既有测试文件改动
5. `pnpm deadcode`：oxc-parser 环境崩溃已知挂账（基线同崩），记录输出即视为通过；若复跑成功则须零新增告警
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_MEM=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 两轮 → rewrite 步 user 含【作者记忆】；flag off 重启零变化（端口被占换空闲口）

## 约束

- 执行者只 commit 不 push；卡外问题停报勿越界
- chapter.ts 为 L3-B/L4-A 已改热文件——落码前先读现行态，计划所引行号漂移以字面锚（draftTask 常量/gateBind 分支）为准，大漂移停报
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- 写集外红测=车道噪声，先 git log 核对停报
- 节头/行文本格式为内容钉值禁改字面
