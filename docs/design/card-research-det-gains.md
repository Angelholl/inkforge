# 调研卡 RD-1202：确定收益落点调研（配比倒挂/正向缺失/flag 缝/影子观测点）

## ① 调研问题与范围（锚点：path+行号+文案多重冗余）

1. **配比倒挂实证**：draft 装配路径的注入块全清单与字符预算分配——正向块（风格块/风格契约摘要/fewshot/正向指导槽/显性度注入）vs 负向块（bannedTopics/红线/负面门文案/护栏）。锚点：`apps/server/src/pipeline/` 下 draft 装配函数；已知相关提交：28575b9（续写回路浓缩风格块）、c2c7530（draft prevTail 1500→4000）、a39ffe6（prev2Tail 500）、e1a8249（显性度注入修复）、8f9be5d（落地接线风格显著性）。给出「步骤×注入块×正/负归属×预算来源」表。
2. **正向缺失矩阵**：管线步骤全清单（draft/审校/rewrite/stitch/摘要/planner/仿写/扩写回路等）×各步骤有无正向指导注入，逐一列缺位步骤。
3. **flag 缝**：`INKFORGE_*` env flag 盘点（含 3edcb45 的 INKFORGE_LLM_THINKING 先例）——每枚 flag 的定义处/读取处/文档处三位置惯例；新路径 feature flag 按此惯例应挂哪几个文件。
4. **影子观测缝隙**：装配产物当前落盘形态——runs/steps 表结构（含 params/journal 列）、prompt 快照是否落库；若加影子产物表（新旧路径并行计算入影子表），迁移目录与最新迁移号（0017 先例）、双写对账先例各在哪。
5. **A/B 对评脚本现状**：dc0b304 归档的 A/B 对评脚本（docs/ 下）读其口径——组一同交互比生成的评测维度与执行方式，供确定收益卡复用。

## ② 只读约束

禁止改动工作树任何代码文件。执行者无落盘工具：报告以 markdown 全文在最终回报输出，由主审代落盘 `docs/design/research-det-gains.md`。

## ③ 报告结构

结论先行（五问各一段结论）+ 证据（path:line 摘录）+ 未找到项与已试搜索词。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -rn "INKFORGE_" apps/server/src --include="*.ts" -l`：命中文件集应与报告第 3 节清单一致；
- `grep -n "prev2Tail" apps/server/src/pipeline/*.ts`：应命中 a39ffe6 落地点，与报告第 1 节锚点互证；
- 报告含五节标题且每节有 path:line 证据。
