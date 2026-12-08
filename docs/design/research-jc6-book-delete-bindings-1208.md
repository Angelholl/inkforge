# 调研：JC#6 删书悬空绑定数据模型

日期：2026-12-08。来源：主审兜底亲执（子代理通道 ECONNREFUSED 故障，重派 2 次失败后按兜底纪律接手）。

## 结论

`deleteBook` 在 books.ts:421 **无条件删除**被删书绑定的 worldview_profiles 行（L6-A R6 孤儿清理，owner 追认 DEC-2026-1205-01 ④ OPEN-7）；同一档案绑定多书时删其一书会误删共享档案行，致他书绑定悬空。修法=条件化清理（仅无他书引用才删）——保追认意图、修悬空、最小 diff。不采「彻底移除删除对齐 plot/spectrum」——那会翻 owner 追认的孤儿清理。

## 证据

### 删书逻辑（apps/server/src/db/repositories/books.ts:414-437 deleteBook）

事务内按依赖序显式清空（SQLite 外键无级联）：prompt_snapshots(:418)→contract_versions(:419)→attribution_log(:420)→**worldview_profiles(:421)**→partial_outputs(:422)→run_steps(:423)→runs(:424)→chapter_fts(:425)→chapter_versions(:426)→tombstones(:427)→chapters(:428)→chapter_summaries(:429)→character_states(:430)→characters(:431)→foreshadowings(:432)→book_style_profiles(:433)→outline_nodes(:434)→books(:435)。

:421 现状：
```sql
DELETE FROM worldview_profiles WHERE id IN (SELECT worldview_digest_id FROM books WHERE id = ?)
```
注释：「L6-A R6（DEC-2026-1203-09）：0020 绑定列无 FK，删书清孤儿」。**该语句先于 :435 DELETE FROM books 执行**——删书时被删书行仍在表中。

### 绑定模型

- 表：`apps/server/src/db/migrations/0020_worldview_profiles.sql`——worldview_profiles(id, name, source_hash, digest_text, created_at)；绑定=books.worldview_digest_id 列（**无 FK**，注释明言「防悬挂绑定，0012 同例」）。
- 写入点：books.ts:248 `UPDATE books SET worldview_digest_id = ?`（绑定端点，无唯一性/互斥检查——**多书绑同一档案结构上允许**）。
- 读取点：context/service.ts:50-58 `queryWorldviewDigest`——`if (!book.worldviewDigestId) return undefined; const profile = ...getWorldviewDigestProfile(db, book.worldviewDigestId); if (!profile) return undefined;`——**悬空绑定的后果=静默降级为 undefined**（书的世界观摘要供给悄然丢失，不 crash）；books.ts:54 rowToBook 仍返回悬空的 worldviewDigestId（UI 显示指向不存在档案的绑定）。
- 档案库删除路径（对照）：worldview.ts:40-46 `deleteWorldviewProfile`——先 `UPDATE books SET worldview_digest_id = NULL WHERE worldview_digest_id = ?` 解绑全部引用再删行，注释「无 FK，防悬挂绑定，plot.ts:50-59 同构」。

### plot/spectrum 先例（backlog 所称「档案行存活」）

- deleteBook **不触碰** plot_profiles/spectrum_profiles——档案行随删书存活，绑定列随 books 行删除消失。
- deletePlotProfile（plot.ts:48-59）/deleteSpectrumProfile（spectrum.ts:48-59）：档案库显式删除时先解绑全部引用再删行（同 worldview.ts:40-46 同构）。
- 三表同为「档案库」语义（list 全部、不分书）；差异仅在删书时 worldview 行被清（R6）、plot/spectrum 行存活。

### 裁决链（孤儿清理系 owner 追认）

- DEC-2026-1203-09 ⑤处置④：「OPEN-7 worldview_profiles 孤儿清理并入 L6-A Task-A4（主审代裁可驳回：books.worldview_digest_id 绑定同模式收口）」。
- DEC-2026-1205-01 ④：「OPEN-7 照单追认（worldview_profiles 孤儿清理已并入 L6-A Task-A4 并验收）」。
- **裁量含义**：追认的是「孤儿清理」——被删书独占绑定的档案无人再引用=孤儿，清理正当；共享档案仍被他书引用≠孤儿，现行实现属**超额删除**，条件化=回归裁决本意，非翻案。

### 既有测试（apps/server/test/http/books-delete.test.ts:180-195）

「删书清 worldview_profiles 孤儿档案（他书档案对照保留）」：种 wp-del-a（仅绑定被删书）+wp-del-b（**未绑定任何书**，仅插行对照）→ 删书 → 断言 wp-del-a 被清（n=0）、wp-del-b 存活（n=1）。**未覆盖共享绑定场景**（每档案至多一书引用）。条件化修法下该测试保持绿：wp-del-a 仅被删书引用→仍清；wp-del-b 无引用→不受触及。

## 修法（主审裁量，Option B 条件化）

```sql
DELETE FROM worldview_profiles
WHERE id IN (SELECT worldview_digest_id FROM books WHERE id = ?)
  AND id NOT IN (SELECT worldview_digest_id FROM books WHERE id != ? AND worldview_digest_id IS NOT NULL)
```
两参数均=被删书 id。要点：NOT IN 子查询带 `IS NOT NULL` 过滤（防 NULL 陷阱——NOT IN 遇 NULL 全集不匹配）；`id != ?` 正确排除被删书自身（语句先于 books 行删除执行）；被删书 worldview_digest_id 为 NULL 时 IN(NULL) 不匹配→零删除（正确）。

红绿用例：档案 P 同绑书 A+B → 删 A → P 存活 + B 绑定完好（queryWorldviewDigest(B) 仍返 digest）。现行代码红（P 被误删），修后绿。

## 验收命令

```bash
grep -n "worldview_profiles" apps/server/src/db/repositories/books.ts   # :421 条件化后
grep -n "worldviewDigestId" apps/server/src/context/service.ts          # 消费面零改动核对
pnpm --filter @inkforge/server test -- test/http/books-delete.test.ts   # 定向红→绿
```