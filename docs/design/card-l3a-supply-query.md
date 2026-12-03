# Card-L3-A ContextService 类型化查询面 + 供给失败率守卫

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l3-supply-l4-loop.md 之「Card-L3-A」节（本卡与其逐字同源，冲突以计划为准）。

## 根因

重构蓝图 §③（refactor-blueprint-2026-12-02.md:60）「其余类型化查询按需取（返回原文锚点，不返回转述）」目前无可寻址入口；⑤层审校查询工具面亦以此为前置件。本卡为③层基座首卡。

## 改动文件

- 新增 `apps/server/src/context/service.ts`
- 新增 `apps/server/test/context/service.test.ts`

零既有文件触碰（纯旁路：无 flag 无消费方）。迁移号不涉及。

## 改法

按计划 Card-L3-A 节 Task-A1 接口钉值逐字实现：`SupplyKind` 十类/`SupplyAnchor`（原文锚点，禁 LLM 转述）/九个 queryXxx 函数（取数语义镜像 chapter.ts 现行装配源，仓储调用逐点同源）/`SUPPLY_WINDOW=20`、`SUPPLY_FAILURE_RATE_THRESHOLD=0.10`、`TOOL_FAIL_COUNT_THRESHOLD=3`、`TOOL_FAIL_RATE_THRESHOLD=0.30` 四常量/`SupplyQueryGuard` 类/`escalate` 链 none→cache→digest→manual（manual 终态）。

实现红线：**零 catch、零默认值兜底、零 LLM 调用**（queryBlueprint 缺章/缺蓝图 → throw）；`fetchedAt=new Date().toISOString()`；prevTails 镜像 chapter.ts:165-170 prevTexts 语义（tail=content.slice(-4000)，tail2=次前章 500）。

## 先红后绿回归测试

新增 service.test.ts 6 it（用例钉值见计划 Task-A2，逐条照写）：原文保真逐字节/tail 机械切片 truncated 标记/机械渲染在场/守卫三阈值+escalate 链/工具失败阈值/digest 标注。新功能开发走红绿：先写测试证红（模块不存在），实现后转绿。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/context/service.test.ts` 全绿（≥6 it）
3. `pnpm typecheck` 绿（全仓）
4. 全量 vitest 绿，总数 ≥ 973（基线 967 只增不减），既有用例零改动零删除（`git diff --stat` 核对）
5. `pnpm deadcode` 无新增死导出告警
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（本卡无 HTTP 面，只验零破坏）

## 约束

- 行为零变化宪法：本卡无 flag、零既有面触碰；`grep -c "catch" apps/server/src/context/service.ts` = 0
- 契约锚点注释钉值：SupplyAnchororigin 各来源字面照计划 Task-A1 注释
- 执行者只 commit 不 push；卡外问题即停待裁决
- 读取大文件用指针工具（`python C:/Users/57850/.zcode/tools/pointer_tools.py`），禁整读
- 写集外文件若出现红测=车道噪声，先 `git log --oneline -5` 核对，停报勿越界
