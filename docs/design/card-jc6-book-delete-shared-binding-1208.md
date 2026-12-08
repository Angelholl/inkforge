# 卡：JC#6 删书共享档案绑定悬空修复（backlog 清理批/线2）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；测试基线只增不减（server 1293 起）；commit 正文含 verify: 验证结果 + Refs: DEC-2026-1205-01（OPEN-7 追认本意精化）。

## 根因

`deleteBook`（`apps/server/src/db/repositories/books.ts:414-437`，事务内按依赖序显式清空）在 :421 **无条件删除**被删书绑定的 worldview_profiles 行：
```sql
DELETE FROM worldview_profiles WHERE id IN (SELECT worldview_digest_id FROM books WHERE id = ?)
```
（L6-A R6 孤儿清理，owner 追认 DEC-2026-1205-01④ OPEN-7）。绑定=books.worldview_digest_id 列（0020 迁移，无 FK，多书绑同一档案结构上允许——绑定端点 books.ts:248 无互斥检查）。同一档案绑定多书时，删其一书会误删共享档案行，致他书绑定悬空：books.worldview_digest_id 指向已删 id，`queryWorldviewDigest`（context/service.ts:50-58）静默降级 undefined=世界观摘要供给丢失，UI 绑定显示不一致。plot/spectrum 档案行删书时存活（先例：deleteBook 不触碰 plot_profiles/spectrum_profiles）。

**主审裁量（Option B 条件化）**：追认的是「孤儿清理」——孤儿=无人再引用的档案；共享档案仍被他书引用≠孤儿，现行实现属超额删除。条件化=回归裁决本意，非翻案。不采「彻底移除删除对齐 plot/spectrum」——那会翻 owner 追认案。

## 改动文件

1. `apps/server/src/db/repositories/books.ts:421`：条件化清理——
   ```sql
   DELETE FROM worldview_profiles
   WHERE id IN (SELECT worldview_digest_id FROM books WHERE id = ?)
     AND id NOT IN (SELECT worldview_digest_id FROM books WHERE id != ? AND worldview_digest_id IS NOT NULL)
   ```
   两参数均=被删书 id。要点：该语句先于 :435 `DELETE FROM books` 执行，`id != ?` 正确排除被删书自身；NOT IN 子查询带 `IS NOT NULL` 过滤防 NULL 陷阱；被删书绑定为 NULL 时 IN(NULL) 不匹配→零删除（正确）。注释更新为：「条件化孤儿清理：仅无他书引用才删（JC#6 修复；OPEN-7 追认 DEC-2026-1205-01④ 本意=孤儿清理，共享档案非孤儿）」。
2. `apps/server/test/http/books-delete.test.ts`：追加红绿用例「共享档案绑定随删书存活（他书绑定完好）」——种档案 P（含 digest_text）+书 A、B 均 `UPDATE books SET worldview_digest_id = P` → 删 A → 断言：P 存活（COUNT=1）+ B 的绑定完好（B.worldviewDigestId 仍=P 且档案行存在；如测试环境可及，加 queryWorldviewDigest(B) 仍返 digest 断言）。**既有 :180 用例（孤儿清理对照）必须保持绿**（wp-del-a 仅被删书引用→仍清；wp-del-b 未绑定→不受触及）。

## 改法

单条 SQL 条件化 + 测试增补。deleteBook 其余删除语句/事务结构零改动；queryWorldviewDigest 消费面零改动。

## 先红后绿回归测试

新用例先红（现行代码误删共享档案→P COUNT=0 断言失败），修复后绿；既有 :180 用例保持绿；基线 server 1293→只增不减。

## 验收命令

```bash
pnpm --filter @inkforge/server test -- test/http/books-delete.test.ts   # 定向红→绿
pnpm --filter @inkforge/server test   # 全量只增不减
pnpm typecheck
pnpm lint
grep -n "worldview_profiles" apps/server/src/db/repositories/books.ts   # :421 已条件化
```

## 约束

- deleteBook 其余删除语句零改动；事务结构不动。
- 只 commit 不 push。