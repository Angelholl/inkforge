# 卡 C3：查询面——列表/直出/重放校验三端点（重构①契约层串行链末环）

**根因/背景：** 计划 docs/plans/2026-12-03-l1-contract.md Card-C3。C0 已交付 contract_versions/prompt_snapshots 表，C2 已交付 contracts.ts 仓储三写函数与钉版接线。本卡交付契约的只读查询面：按书列表、按 hash 直出（可重导出）、verify 重放校验（drift 显式化——「源已漂移时明确报 drift 而非 silently 不等」）。纯只读，零数据写入。

**改动文件集（互斥声明；在 C2 已合入的 contracts.ts 上追加，不动 C2 已有函数）：**
- 修改 `apps/server/src/db/repositories/contracts.ts`（追加两读函数）
- 修改 `apps/server/src/http/routes.ts`（追加三端点）
- 新增 `apps/server/test/http/contracts.test.ts`

**改法（先红后绿：先落测试跑红再落实现转绿）：**

## 1. 仓储读函数（Task-3A）

```ts
export function listContractVersionsByBook(db: Database, bookId: string): Array<{ id: string; hash: string; createdAt: string }>;
// SELECT id, hash, created_at FROM contract_versions WHERE book_id=? ORDER BY created_at DESC, rowid DESC

export function getContractVersionByHash(db: Database, hash: string): { id: string; bookId: string; hash: string; bodyJson: string; createdAt: string } | undefined;
// SELECT ... WHERE hash=?
```

## 2. 三端点（Task-3B，books 路由区追加，形态沿既有风格）

1. `GET /api/books/:bookId/contracts`——book 不存在→`404 { error: 'not found' }`；否则 `200 { contracts: contractsRepo.listContractVersionsByBook(db, bookId) }`。
2. `GET /api/contracts/:hash`——row 不存在→`404 { error: 'not found' }`；`JSON.parse(bodyJson)` 抛→`500 { error: 'corrupt contract body' }`；否则 `200 { id, hash, bookId, createdAt, body: <parsed> }`（body_json 解析后原样透传，不 reshape）。
3. `GET /api/contracts/:hash/verify`——row 不存在→404；body 解析失败→500 corrupt；否则取 `body.sources.compileChapterNo` 重走 `collectContractSources(db, row.bookId, config, compileChapterNo)` + `compileContract`：
   - hash 相等→`200 { hash, status: 'ok' }`；
   - hash 不等→`200 { hash, status: 'drift', recomputedHash }`（**drift 是查询结果不是错误态，恒 200**）；
   - collect/compile 抛（源缺失/漂移到非法形态）→`200 { hash, status: 'drift', reason: (e as Error).message }`。
   - **禁止在 verify 内写库（只读面）**。

## 3. 查询面测试（Task-3C，6 it）

**contracts.test.ts**（夹具：临时库 + 六源样书（同 contract-pin.test.ts 夹具构造）+ 直接经 `collectContractSources`/`compileContract`/`ensureContractVersion` 种入一行契约；buildApp 起 app；flag 无关——查询面不读 flag）：
1. `'GET /api/books/:id/contracts：列表+hash+createdAt'`——`contracts` 数组长度 1、`hash` 匹配 64hex、`createdAt` 非空串。
2. `'未知书 404'`。
3. `'GET /api/contracts/:hash：body 直出'`——响应 `body` 与编译产物 `compiled.body` `toEqual`（deep）；`hash`/`bookId`/`createdAt` 在场。
4. `'未知 hash 404'`。
5. `'verify：源未漂 → status ok'`——`toEqual({ hash, status: 'ok' })`（多余键即红——响应形状钉死）。
6. `'verify：description 漂移 → status drift + recomputedHash'`——`UPDATE books SET description=?` 置新文本后 verify → `status` `toBe('drift')`、`recomputedHash` 匹配 64hex 且 `not.toBe(hash)`；追加解绑风格档案（`setBookStyleProfile(db, bookId, null)`）再 verify → `status` `toBe('drift')` 且 `reason` `toContain('style')`。

**回归测试：** 基线 server 891 只增不减（本卡预期 +6）。

**验收命令（以下命令均在项目根目录执行）：**
- `pnpm lint`（零错）
- `pnpm -C apps/server exec vitest run test/http/contracts.test.ts`（全绿 ≥6 it）
- `pnpm typecheck`（零错）
- `pnpm -C apps/server exec vitest run`（全绿，总数 ≥897）
- `pnpm deadcode`（knip）无新增死导出告警（两读函数被端点消费；脚本名以 package.json scripts 实态为准）
- 冒烟：临时数据目录起 dev 实例（flag off 即可）→ `curl -s http://127.0.0.1:8787/api/books` 200 → 有契约数据的书走 `curl -s http://127.0.0.1:8787/api/books/<bookId>/contracts` 返回 `{"contracts":[...]}`（无数据书返回空数组亦算过——端点活着即可，GUI 零改动）。

**约束：** 时间盒 4h 执行+1h 验收，超盒停报；不碰改动文件集之外任何文件；verify 端点禁写库；响应形状逐字照卡面，代码事实冲突即停报；卡面行号为快照，漂移以符号锚点定位；只 commit 不 push（显式 add 三路径，永不 `git add -A`）；提交信息 Conventional 前缀+中文描述+verify: 行+注明「GUI 未验证（无 GUI 变更面）」。
