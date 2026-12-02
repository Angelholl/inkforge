# 调研卡 R-W1：worldview 摘要化前置调研（L1 二阶段 #1）

## ① 调研问题与范围

背景：毛颖调研（docs/design/research-maoying-vs-inkforge.md Q4 #1 原文）：「注入配比重排：worldview 20000→按需摘要（蓝图期已精炼过，draft 只给冲突/金手指相关段），省出的预算给 task/blueprint 指导槽扩到 3000+」。落点=config.ts draftSlots + context/assembler.ts。范式可复用件：plot/spectrum 行协议蒸馏（PLOT 档案库+plotReference 注入 planner 先例）。需求方计划：docs/plans/2026-12-03-l1-contract.md（L1 二阶段另起小计划，本调研为其输入）。

调研问题（逐项作答，每项给 path:line 证据；行号以当前工作树为准，旧锚点可能漂移——先 grep 再读）：

1. **worldview 槽现状**：`apps/server/src/config.ts` 中 worldview 预算槽（draft 20000/8K 档值）精确位置与数值；`apps/server/src/context/assembler.ts` worldview 槽装配代码（取数来源=books 表哪列/哪个字段、渲染函数、截断逻辑）；task/blueprint 槽预算与装配（#1 目标=省预算给指导槽，两槽现状读数必须给全）。
2. **数据源与设定集关系**：worldview 槽的取数来源与设定集导入的 description（apps/server/src/settings-import.ts，全文精炼预算 20000，DEC-2026-1121-01）是否同一字段/同一数据——若是，#1 的增量=「在已精炼 description 之上再做面向 draft 的按需摘要」；梳理两层数据流（导入精炼→存储列→draft 槽）。
3. **蒸馏范式盘点**：`apps/server/src/plot.ts`（PLOT 档案库：蒸馏触发/表结构/行协议格式/plotReference 注入 planner 的槽位与条件 path:line）；`apps/server/src/spectrum.ts` 同类；蒸馏 LLM 调用形态（走哪个模块、prompt 构造、预算）——worldview 摘要可直接复用的范式件清单（每件 path:line+一句话职责）。
4. **存储与迁移前瞻**：worldview 摘要产物可存哪——现库有无可用列（books.description 之外）或需新列/新表；plot/spectrum 的存储先例（表名/列名/迁移号）；蒸馏产物与源数据的版本关联（蓝图精炼变更后摘要失效如何检测——有无 hash/版本先例可借）。
5. **触发时机先例**：plot/spectrum 蒸馏的触发路径（导入时自动/手动端点/生成前自动）与 UI 接线（apps/server/src/http/routes.ts 相关端点 path:line）；worldview 摘要三种时机的现状约束。
6. **flag 三位置先例**：INKFORGE_REFACTOR_L1_CONTRACT/_SHADOW 的定义处/读取处/文档处 path:line（L1 二阶段新 flag 照此三位置办）；draft 侧 pickBudgetProfile 未接线 backlog 项的现状（计划文档挂账——若 #1 动预算分配须先知其形态）。

## ② 只读约束

禁止改动工作树任何代码文件。产出报告落盘 `docs/design/research-w1-worldview-digest.md`。读取大于 4KB 的文件用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer，禁止整读全文。

## ③ 报告结构

结论先行+证据（path:line 摘录）+未找到项与已试搜索词。按①六问逐节作答，每节先一句话结论再给证据摘录。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -n "worldview" apps/server/src/config.ts` —— 预算槽位置与数值
- `grep -n "worldview" apps/server/src/context/assembler.ts | head -10` —— 装配点
- `grep -n "plotReference" apps/server/src/plot.ts apps/server/src/http/routes.ts | head -10` —— 范式注入先例
- `grep -rn "INKFORGE_REFACTOR_L1" apps/server/src --include="*.ts" | head -6` —— flag 三位置先例
