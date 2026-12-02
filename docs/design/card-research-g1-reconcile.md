# 调研卡 R-G1：契约对账生产化前置调研（G1 门硬前置）

## ① 调研问题与范围

背景：重构①契约层已收口（commit 454635d，DEC-2026-1203-01，真值 docs/decision-log.md）：迁移 `apps/server/src/db/migrations/0018_contract_snapshots.sql` 建 contract_versions（hash UNIQUE 幂等锚）/prompt_snapshots（影子表）/runs.contract_hash；编译器在 `apps/server/src/contract/`（collect.ts/compile.ts/defaults.ts/types.ts）；查询面三端点已落。评审遗留两项缺口：(a) prompt_snapshots 无幂等锚——写入点与 run 创建之间的崩溃窗口可产生孤儿行；(b) 章程 §4 双写对账（每日/每 run 尾校验计数与抽样 hash）无生产接线，G1③「零漂移连续 3 天」门将空读数。

调研问题（逐项作答，每项给 path:line 证据）：

1. **prompt_snapshots 现状**：0018 迁移文件全文摘录（建表语句逐列）；写入函数 writePromptSnapshot（`apps/server/src/pipeline/chapter.ts`）定义处+全部调用点+事务边界（与 runs/contract_versions 写入是否同事务）；崩溃窗口孤儿行的具体成因链。
2. **幂等锚先例**：contract_versions.hash UNIQUE 的插入代码消费方式（ON CONFLICT/INSERT OR IGNORE/先查后插），path:line；0017 迁移的回滚注释先例形态。
3. **对账现状盘点**：grep 对账/reconcile/verify 相关——L1 计划 R2 口径（快照≤版本且缺失行=resume 复用路径）目前有无代码实现；查询面 verify 端点（contracts/:hash/verify）做了什么；与「定时对账生产化」的差距清单。
4. **定时任务挂载点**：apps/server 有无现成定时机制（grep setInterval/cron/schedule/timeout 周期任务）；`apps/server/src/worker/` 生命周期（启动/心跳/退出钩子 path:line）；「每 run 尾」钩子点在哪（run 完成/失败落库处）。
5. **0019 迁移前瞻**：若给 prompt_snapshots 加 UNIQUE 锚——孤儿行判定与清理策略（对账口径是否已定义孤儿行；存量数据迁移时如何 backfill）；迁移测试钉值散布点清单（先例：0018 时 user_version 钉值散布 migrate.test 6 处+open.test 3 处）。
6. **门读数需求**：G1③ 门定义原文（docs/design/refactor-charter-layer0.md G 门节）+章程 §4 对账规则——定时对账须产出哪些读数/记录才能支撑「零漂移连续 3 天」判定（读数落哪：表/日志/文件）。

## ② 只读约束

禁止改动工作树任何代码文件。产出报告落盘 `docs/design/research-g1-reconcile.md`。读取大于 4KB 的文件用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer，禁止整读全文。

## ③ 报告结构

结论先行+证据（path:line 摘录）+未找到项与已试搜索词。按①六问逐节作答，每节先一句话结论再给证据摘录。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -n "prompt_snapshots" apps/server/src/db/migrations/0018_contract_snapshots.sql` —— 表定义在场
- `grep -rn "writePromptSnapshot" apps/server/src --include="*.ts"` —— 写入点与调用链
- `grep -rn "reconcil\|对账" apps/server/src --include="*.ts" | head -20` —— 对账实现盘点
- `grep -rn "setInterval\|cron" apps/server/src --include="*.ts" | head -10` —— 定时机制盘点
