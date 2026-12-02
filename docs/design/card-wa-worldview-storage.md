# 执行卡 W-A：0020 worldview_profiles + 蒸馏函数 + 五端点（L1 二阶段 #1 存储面）

## 根因

毛颖调研改法候选 #1（worldview 20000→按需摘要，省预算给 task/blueprint 指导槽）缺数据基座：无摘要档案表、无蒸馏函数、无端点。前置=G1-A/G1-B 已合入（串行排程）。真值链：docs/plans/2026-12-03-l1-wdigest.md Card-W-A 节（本卡权威规格）← research-w1-worldview-digest.md ← research-maoying-vs-inkforge.md Q4 #1。

## 改动文件

- 新增 `apps/server/src/db/migrations/0020_worldview_profiles.sql`（Task-WA-1 SQL 逐字钉值）；
- 修改 `apps/server/test/db/migrate.test.ts` + `apps/server/test/db/open.test.ts`（Task-WA-2：钉值→20 全量联动+新用例 1；**起点以卡面发放时树值为准**——G1-A 已落 0019 则基 19）；
- 新增 `apps/server/src/worldview.ts`（Task-WA-3：analyzeWorldviewDigest，签名/prompt 骨架/守卫/禁兜底逐字按计划）；
- 新增 `apps/server/src/db/repositories/worldview.ts`（Task-WA-4：四仓储函数）；
- 修改 `apps/server/src/db/repositories/books.ts`（Task-WA-5：Book/BookRow/toBook/createBook+setBookWorldviewDigest+listBooksBoundToProfile kind 扩 'worldview'）；
- 修改 `apps/server/src/http/schemas.ts`（Task-WA-6：三 zod schema）；
- 修改 `apps/server/src/http/routes.ts`（Task-WA-7：五端点，:1416 后追加+三 import）；
- 新增 `apps/server/test/worldview.test.ts`（Task-WA-8：8 it）。
- **写集红线：上述八文件之外零改动**（禁触 config.ts/assembler.ts/chapter.ts——W-B 卡材料）。

## 改法

照计划 Task-WA-1→8 步骤串执行。关键钉值勿重开：表列=id/name/source_hash/digest_text/created_at（较 0012 去 source_path，D3）；prose 摘要 ≤2000 字五段刚需 prompt（Task-WA-3 逐字）；全文直喂不抽样；空输出抛错禁兜底（`grep -n "catch" src/worldview.ts`=0）；bind born-fresh 409 校验（sha256(description)≠sourceHash→409，D5）；hash 单真值源在档案行（D4）。

## 先红后绿回归测试

- Task-WA-8 八用例（蒸馏 3+repo 1+HTTP 4）+Task-WA-2 迁移新用例——先落测试跑红后实现转绿；
- 既有用例零改动零删除，钉值联动两文件为唯一例外；基线（G1-B 后=910）→910+9=919 只增不减（以发放时实数为准记录）。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/worldview.test.ts test/db/migrate.test.ts test/db/open.test.ts` 全绿 ≥基数+9；
3. `pnpm typecheck` 零错；
4. `pnpm -C apps/server exec vitest run` 全绿总数≥919（按发放时基线记录实数）；
5. `pnpm deadcode` 零新增死导出；
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server`→`curl -s http://127.0.0.1:8787/api/worldview-digests` 返回 `[]` 200（不连主库）；
7. `grep -n "catch" apps/server/src/worldview.ts` = 0；`grep -c "INSERT OR IGNORE" apps/server/src/db/repositories/contracts.ts` = 2（G1-A 面未被回退）；`grep -c "worldview_digest_id" apps/server/src/db/repositories/books.ts` ≥ 4；
8. `git diff --stat` 恰八文件；提交（Conventional+中文描述+verify 行；只 commit 不 push）。

## 约束

- 时间盒 6h 执行+1h 验收（9 文件显式放长）；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools（pointerize/read_pointer/read_diff_only），禁整读；
- 行号以符号锚点定位为准（计划 :29 行号口径）；迁移禁并行（本卡独占跑）；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
