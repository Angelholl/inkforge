# 调研报告 R-G1：契约对账生产化前置调研

（code-reader 产出，主审代落盘 2026-12-03；报告全文由调研员回报转录）

### 调研结论
prompt_snapshots 写入是独立自动提交语句、与 runs/chapter_versions 不同事务且无幂等锚，崩溃窗口确实产生孤儿行；对账仅有一份每 run 尾计数查询函数（无任何调用方/定时机制/读数落点），定时对账生产化需新建 0019 幂等锚迁移 + worker 外挂周期任务 + 对账读数落表，G1③ 门读数目前为空。

### 涉及文件清单
- `apps/server/src/db/migrations/0018_contract_snapshots.sql:5-14` —— 建表定义
- `apps/server/src/db/repositories/contracts.ts:6-66` —— 幂等插入先例/影子写入/对账查询（定义）
- `apps/server/src/pipeline/chapter.ts:228-236,370,519,552-601` —— 写入闭包/调用点/事务边界/run 尾钩子点
- `apps/server/src/http/routes.ts:877-941` —— ensureContractVersion 调用点 + verify 端点
- `apps/server/src/worker/loop.ts:13-36`、`queue.ts:53`、`supervisor.ts:17-77` —— worker 生命周期
- `docs/design/refactor-charter-layer0.md:10,34-38` —— G1③ 门定义 + §4 对账规则
- `apps/server/test/db/migrate.test.ts:33,92,104,143,170,212,231,262`、`open.test.ts:41,74,81` —— user_version 钉值散布点

## 问 1：prompt_snapshots 现状
**结论：写入为无事务保护的独立 INSERT（appendPromptSnapshot 直插、错误被 try/catch 吞掉），与 chapter_versions/run_steps 写入互不同事务，崩溃窗口产生「快照在、对应 step 未 done」的孤儿行。**

表定义全文（`0018_contract_snapshots.sql:9-13`）：
```sql
CREATE TABLE IF NOT EXISTS prompt_snapshots(
  id TEXT PRIMARY KEY, version_id TEXT, run_id TEXT, book_id TEXT NOT NULL,
  chapter_id TEXT, step TEXT, system_text TEXT, user_text TEXT,
  slot_report_json TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_prompt_snapshots_run ON prompt_snapshots(run_id);
```
- 定义处：`chapter.ts:228`（闭包 `writePromptSnapshot(versionId, step, assembled)`，:229 由 flag `config.refactor.l1ContractShadow` 门控，:149）；底层 `contracts.ts:17` `appendPromptSnapshot`，纯 `INSERT`（:23），无 ON CONFLICT。
- 调用点仅两处：`chapter.ts:370`（draft，紧跟 :358 `appendChapterVersion` 之后、:371 `finishStep` 之前）；`chapter.ts:519`（rewrite，紧跟 :508 `appendChapterVersion`、:520 `finishStep` 之前）。
- 事务边界：chapter.ts 全文无 `db.transaction`（Grep 证据）；better-sqlite3 每条 `.run` 独立自动提交，故 version/snapshot/step 三次写互不原子。
- 孤儿成因链：`appendChapterVersion`（新 version id）成功 → `appendPromptSnapshot` 成功 → 进程在 `finishStep`(markStep done) 前崩溃 → 恢复时走 resume 复用路径（`chapter.ts:294-297`，`resumeFrom && doneCount('draft')>0` 直接取旧 version，不再调 writePromptSnapshot）→ 旧快照的 version_id 指向一个永不再被引用的版本，且无 UNIQUE 锚去重/判定。

## 问 2：幂等锚先例
**结论：先例=contract_versions.hash UNIQUE + INSERT OR IGNORE + 回查取 id，0019 可照抄；迁移文件回滚注释形态已有 0017/0018 双先例。**
- `contracts.ts:6-13`：
```ts
export function ensureContractVersion(db, input): { id: string; created: boolean } {
  const res = db.prepare('INSERT OR IGNORE INTO contract_versions(id, book_id, hash, body_json, created_at) VALUES(?,?,?,?,?)').run(...);
  if (res.changes === 1) return { id, created: true };
  const row = db.prepare('SELECT id FROM contract_versions WHERE hash = ?').get(input.hash);
  return { id: row!.id, created: false };
}
```
- 调用点：`routes.ts:882`（tryCompileContract 内，run 创建路径）。
- 0017 回滚注释先例（`0017_drop_style_weights.sql:4`）：`-- 回滚：ALTER TABLE ... ADD COLUMN ...;（数据不可恢复；user_version 不回退）`；0018 同形态在 `0018_contract_snapshots.sql:4`。

## 问 3：对账现状盘点
**结论：L1 计划 R2 口径（快照数 ≤ 版本数且缺失行=resume 复用路径）有口径定义（decision-log.md:1154）但零代码实现；唯一的对账原语是只读查询 listPromptSnapshotsByRun，生产无调用方。**
- `contracts.ts:55-66` `listPromptSnapshotsByRun`：按 run 列快照（id/versionId/step/slotReport）；调用方仅测试 `apps/server/test/pipeline/contract-shadow.test.ts:124,161,187`。
- verify 端点 `routes.ts:919-941`：按 hash 取行 → 解析 body → `collectContractSources` + `compileContract` 重算 hash → 相等 `{status:'ok'}` 否则 `{status:'drift', recomputedHash}`；编译抛错也 200 drift；纯只读禁写库（:899 注释）。这是单契约重放校验，不是计数对账。
- 差距清单：(a) 无每日/每 run 尾定时触发；(b) 无快照 vs chapter_versions 计数比对实现；(c) 无抽样 hash 比对（verify 只对单条且按需）；(d) 无漂移读数落点（表/日志）；(e) 孤儿行判定与清理无定义。

## 问 4：定时任务挂载点
**结论：无 cron/业务级周期任务；现成 setInterval 均为短命局部定时器，最合适的「每 run 尾」钩子点=chapter.ts finalize（:572-601，run done 发射处）与 :553-568 失败路径，「每日」可挂 worker/loop.ts 主循环。**
- setInterval 盘点：`http/sse.ts:43`（SSE ping）、`pipeline/partial.ts:37`（partial flush）、`singleinstance.ts:82`（心跳）、`worker/loop.ts:23`（步心跳，finally :33 clearInterval）、`worker/queue.ts:53`（轮询 poll）。无 cron 库、无每日定时器。
- worker 生命周期：`worker/loop.ts:13` workerLoop 主循环（claim→心跳→执行，无任务 sleep 500ms）；`worker/supervisor.ts:17` spawnWorkerSupervisor（退避重启，:47 exit 0 视为主动退出，:64 stop() 2s 超时强杀）。
- run 完成/失败落库处：`chapter.ts:599` `emit({type:'run.status', status:'done'})`（finalize 内，:596 setChapterStatus done、:584/587 finalize step markStep done）；失败 `chapter.ts:556` markStep failed + :567 emit failed。每章一 run 语义（:598 注释），finalize 即「每 run 尾」天然钩子点。

## 问 5：0019 迁移前瞻
**结论：加 UNIQUE 锚可选 (run_id, step) 或 version_id UNIQUE；孤儿判定口径未定义、backfill 无先例，需本卡新钉；user_version=18 钉值实际散布 migrate.test 8 处 + open.test 3 处（0018 落地后又增 2 处）。**
- 钉值散布点：`apps/server/test/db/migrate.test.ts:33,92,104,143,170,212,231,262`（:231 在「0018 契约/影子两新表」用例内，:260 `db.pragma('user_version = 17')` 升级用例）；`apps/server/test/db/open.test.ts:41,74,81`。
- 孤儿行判定与 backfill：全库搜索（孤儿/reconcile/对账口径）未找到 prompt_snapshots 孤儿判定或清理定义——未找到项，已试搜索词：`reconcil|对账`、`孤儿`、`R2 快照`、`listPromptSnapshotsByRun`。可行策略（供规划参考）：对账口径 R2 已钉「快照 ≤ 版本且缺失行=resume 复用」（decision-log.md:1154），孤儿=快照 version_id 不在任何 chapter_versions 行/对应 step 非 done；存量 backfill 可按 (run_id, version_id) 去重建 UNIQUE 索引（CREATE UNIQUE INDEX + 先 DELETE 重复），沿用 0018「user_version 不回退」惯例。

## 问 6：门读数需求
**结论：G1③ 门只要求「双写对账零漂移连续 3 天」，§4 只钉了「每日/每 run 尾校验计数与抽样 hash + 漂移>0 即触发失败矩阵」，读数落点（表/日志/文件）章程未定义——需本卡自行钉（未找到项）。**
- G1③ 原文（`refactor-charter-layer0.md:10`）：「③ 双写对账零漂移连续 3 天」。
- §4 原文（:36-37）：「对账（每日/每 run 尾校验计数与抽样 hash）+ 幂等（重跑 run 不产生重复行）」「对账漂移 >0 即触发失败矩阵『迁移错』行：回滚迁移+排查，禁止手工修数」。
- 支撑「连续 3 天」判定最少读数：每次对账的 (时间戳, 对账类型 daily/run_tail, runs 数, 快照数, 版本数, 缺失行数, 抽样 hash 比对结果, 漂移计数)。落点建议：新表（如 reconcile_log）或既有 attribution_log 规划位（:36 提及），章程未钉——已试搜索词：`读数落|reconcile_log|attribution`，attribution_log 仅在章程 :36 出现为未来表名，库中无此表（0018 迁移序列止于 0018）。

### 验收命令核对（卡面④）
四条 grep 均已执行等价检索，结果与上引证据一致（writePromptSnapshot 仅 chapter.ts 3 处；reconcil/对账命中仅注释与 0015/0018 头注；setInterval/cron 无业务定时任务）。
