# 卡 C2：管线接线——flag×3 位置+run 钉版+影子旁路（重构①契约层串行链第三环）

**根因/背景：** 计划 docs/plans/2026-12-03-l1-contract.md Card-C2。C0 已交付 0018 表（contract_versions/prompt_snapshots/runs.contract_hash），C1 已交付 contract 模块（compileContract/collectContractSources/L1_GATE_PARAM_DEFAULTS）。本卡接线：两枚工程 flag（缺省 off=零编译零快照零行为变化），run 创建时编译钉版（`INKFORGE_REFACTOR_L1_CONTRACT`），chapter_versions 落库点旁路写影子快照（`INKFORGE_REFACTOR_L1_CONTRACT_SHADOW`，两 flag 独立，影子开≠切流）。

**改动文件集（互斥声明；C3 后续卡将追加 routes.ts 端点与 contracts.ts 读函数，本卡之后 C3 才动）：**
- 修改 `apps/server/src/config.ts`、`apps/server/src/http/routes.ts`、`apps/server/src/pipeline/chapter.ts`、`apps/server/src/db/repositories/runs.ts`
- 新增 `apps/server/src/db/repositories/contracts.ts`
- 修改 `apps/server/test/config.test.ts`
- 新增 `apps/server/test/http/contract-pin.test.ts`、`apps/server/test/pipeline/contract-shadow.test.ts`

**改法（先红后绿：先落测试跑红——缺模块/缺字段的编译期红即有效红证据——再落实现转绿）：**

## 1. config.ts flag 定义处（Task-2A）

- envSchema（`INKFORGE_LLM_THINKING` enum 手法附近）追加两行：

```ts
INKFORGE_REFACTOR_L1_CONTRACT: z.enum(['on', 'off']).default('off'), // 重构①契约层钉版开关（缺省 off=零编译零行为变化）
INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: z.enum(['on', 'off']).default('off'), // 重构①影子快照开关（独立于钉版；影子开≠切流）
```

- `AppConfig` 接口追加 `refactor: { l1Contract: boolean; l1ContractShadow: boolean }`；`loadConfig` 返回对象追加 `refactor: { l1Contract: e.INKFORGE_REFACTOR_L1_CONTRACT === 'on', l1ContractShadow: e.INKFORGE_REFACTOR_L1_CONTRACT_SHADOW === 'on' }`。
- config.test.ts 新增 2 it：①`'重构 L1 flag 缺省双 off（零行为变化）'`——既有最小 env 夹具下 `loadConfig(...).refactor` `toEqual({ l1Contract: false, l1ContractShadow: false })`；②`'INKFORGE_REFACTOR_L1_CONTRACT=on/SHADOW=on 解析 true/true'`——env 注入两枚后 `toEqual({ l1Contract: true, l1ContractShadow: true })`。

## 2. 仓储（Task-2B）

新增 `apps/server/src/db/repositories/contracts.ts`（三函数；C3 将追加读函数，本卡不写）：

```ts
export function ensureContractVersion(db: Database, input: { bookId: string; hash: string; bodyJson: string }): { id: string; created: boolean };
// 实现=randomUUID + INSERT OR IGNORE INTO contract_versions(id, book_id, hash, body_json, created_at)；ignored（changes===0）时 SELECT id BY hash 回读；created=changes===1（幂等锚：同 hash 重跑 run 不产生重复行，章程 §4）

export function appendPromptSnapshot(db: Database, input: { runId: string; bookId: string; chapterId: string; versionId: string; step: 'draft' | 'rewrite'; systemText: string; userText: string; slotReport: AssembledPrompt['slotReport'] }): void;
// 实现=randomUUID + INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at)；slot_report_json=JSON.stringify(slotReport)

export function listPromptSnapshotsByRun(db: Database, runId: string): Array<{ id: string; versionId: string | null; step: string; slotReport: AssembledPrompt['slotReport'] | null }>;
// 对账查询（章程 §4 每 run 尾计数）；slotReport 解析 JSON，NULL 原样
```

- `AssembledPrompt` 类型从 `../../context/assembler` import。
- 修改 `runs.ts`：`Run` 接口追加 `contractHash?: string`；`RunRow` 追加 `contract_hash: string | null`；`toRun` 追加映射；`createRun` input 追加可选 `contractHash?: string`，INSERT 列清单追加 `contract_hash`（`input.contractHash ?? null`）。
- 核对：`grep -n "INSERT OR IGNORE" apps/server/src/db/repositories/contracts.ts` 恰 1 处（幂等宪法）。

## 3. routes run 创建钉版（Task-2C）

- import `collectContractSources`/`compileContract` 与 `* as contractsRepo`。
- registerRoutes 内（startRun 定义之前）新增私有助手（形态钉死）：

```ts
/** 重构①L1（flag INKFORGE_REFACTOR_L1_CONTRACT，缺省 off）：run 创建时编译契约并返回钉版 hash。
 *  编译失败=失败矩阵「契约编译错」行：不兜底默认值，返回 { error }，由调用方记账后走旧路径。 */
const tryCompileContract = (bookId: string, chapterNo: number): { hash: string } | { error: string } | null => {
  if (!config.refactor.l1Contract) return null;
  try {
    const sources = collectContractSources(db, bookId, config, chapterNo);
    const { hash, bodyJson } = compileContract(sources);
    contractsRepo.ensureContractVersion(db, { bookId, hash, bodyJson });
    return { hash };
  } catch (e) {
    return { error: (e as Error).message };
  }
};
```

- 三处 createRun 调用点同构改造（startRun、POST /api/runs（`chapterNo` 取 `body.fromChapter`）、rerun（取 `no`））：先 `const contract = tryCompileContract(bookId, scope.from)` → `createRun(db, { ..., contractHash: contract && 'hash' in contract ? contract.hash : undefined })` → `if (contract && 'error' in contract) runsRepo.updateRunStatus(db, run.id, 'queued', { error: `contract compile failed: ${contract.error}` })`。**记账机制钉定**：run 级记账走既有 `runs.error` 列（updateRunStatus patch，status 保持 queued 不变；worker claim 只看 status，不拦执行）。**runs.error done 态残留为既定语义**（queue 失败路径会覆盖 :72/:90，done 路径不清理 :103-105——多写入方共道，注释一行写明）。响应 202 形态零变化。
- polish run 创建点（:885-891 区段）**不接**——polish 无 draft/rewrite 装配面（勘误留痕：polish.ts:127 确产 kind='revised' 版本，但其渲染不属本卡快照钩子面，对账口径排除 polish run）。
- 核对：`grep -n "tryCompileContract" apps/server/src/http/routes.ts` 恰 4 处（1 定义 + 3 调用）。

## 4. chapter 影子旁路（Task-2D）

- import `appendPromptSnapshot`（contracts 仓储）与 `type AssembledPrompt`（assembler）。
- runRow 读取后新增 `const promptSnapshotOn = config.refactor.l1ContractShadow;`（**只看 SHADOW 单 flag**——两 flag 独立，SHADOW 单开时 run.contract_hash 为 NULL 亦落快照）。
- 管线体内新增私有助手（形态钉死）：

```ts
/** 影子快照=只读旁路（章程 G1③）：失败不炸主路径，错误记账进 finishStep outputJson；禁在此兜底重试。 */
const writePromptSnapshot = (versionId: string, step: 'draft' | 'rewrite', assembled: AssembledPrompt): { snapshotError?: string } => {
  if (!promptSnapshotOn) return {};
  try {
    appendPromptSnapshot(db, { runId: args.runId, bookId: args.bookId, chapterId: chapter.id, versionId, step, systemText: assembled.system, userText: assembled.user, slotReport: assembled.slotReport });
    return {};
  } catch (e) {
    return { snapshotError: (e as Error).message };
  }
};
```

- draft 落库点：`appendChapterVersion`（promptHash 写点处）成功后 `const snap = writePromptSnapshot(draftVersion.id, 'draft', draftAssembled);`，`finishStep('draft', 1, { ..., ...snap })`（outputJson 追加 `snapshotError` 可选键，仅失败时在场）。快照记**首调装配面**（与 promptHash 同源 `draftAssembled`；stitch/expand 后续调用不在快照范围，注释写明）。
- rewrite 落库点：`appendChapterVersion`（rewrite promptHash 写点处）成功后 `const snap = writePromptSnapshot(revised.id, 'rewrite', rwAssembled);`，`finishStep('rewrite', rwAttempt, { ..., ...snap })`（与 rewrite promptHash 同源）。
- slotReport 形状事实钉：`AssembledPrompt.slotReport = Array<{ name: string; requestedChars: number; usedChars: number; truncated: boolean }>`（assembler.ts:15 快照，原样透传不 reshape）。
- 核对：`grep -n "writePromptSnapshot" apps/server/src/pipeline/chapter.ts` 恰 3 处（1 定义 + 2 调用）；`grep -rn "INKFORGE_REFACTOR" apps/server/src --include="*.ts" -l` 命中 config.ts + routes.ts + chapter.ts 三文件（三位置惯例②）。

## 5. 接线测试（先红）

**contract-pin.test.ts（3 it）**（buildApp + loadConfig 注入 flag env，夹具手法沿 test/http/fusion-gate.test.ts 开区段；六源夹具同 C1 collect.test.ts 构造）：
1. `'flag 缺省 off：run 不编译不钉版（零行为变化）'`——默认 env POST `/api/runs`（样书需带章+blueprint 前验 fixture）→ `GET /api/runs/:id` `contractHash` `toBeUndefined()`；`contract_versions` 计数 `toBe(0)`。
2. `'flag on + 缺源书：202 照常 + runs.error 记账 + 不钉版'`——样书 description 置空串（`db.prepare("UPDATE books SET description='' WHERE id=?")`）+ `INKFORGE_REFACTOR_L1_CONTRACT=on` → POST 202（状态码零变化）→ `GET /api/runs/:id` `error` `toContain('contract compile failed')`、`contractHash` `toBeUndefined()`、`status` `toBe('queued')`。
3. `'flag on + 六源齐备书：钉 64hex hash + contract_versions 幂等'`——六源夹具 → POST → `contractHash` 匹配 `/^[0-9a-f]{64}$/`；同书第二次 POST → `contract_versions` 计数仍 `toBe(1)`（INSERT OR IGNORE）。

**contract-shadow.test.ts（4 it）**（runChapterPipeline harness 沿 test/pipeline/chapter.test.ts 既有 mock provider 夹具 + 六源夹具书）：
1. `'双 flag 开：影子行数==版本行数（对账等式）+ 形状钉'`——CONTRACT+SHADOW 双开跑单章管线（mock 使 gate 走一轮 rewrite）→ `listPromptSnapshotsByRun(runId).length` `toBe(该 run chapter_versions 行数)`；每行 `step` ∈ {'draft','rewrite'}、`versionId` 对应该 run 版本 id 集、`slotReport` 非空数组且首元素四键 `toEqual({ name: expect.any(String), requestedChars: expect.any(Number), usedChars: expect.any(Number), truncated: expect.any(Boolean) })`、`systemText`/`userText` 非空串。
2. `'仅 CONTRACT 开（SHADOW off）：钉版生效但影子零行'`——`prompt_snapshots` 计数 `toBe(0)`，run `contractHash` 64hex。
3. `'仅 SHADOW 开（CONTRACT off）：快照落库且 run.contractHash 为 NULL'`——快照行数 == 版本行数、`contractHash` `toBeUndefined()`（两 flag 独立性钉）。
4. `'resume 复用分支：快照 ≤ 版本且缺失行=复用版本（对账口径防假漂移，修订 R2）'`——harness 沿 chapter.test.ts 既有 resume 先例：跑单章至 draft done 后以 resumeFrom 复用重入管线，断言快照行数 ≤ 版本行数，且「无快照的版本 id 集」== 复用路径版本 id 集（被复用的 draft 版本）、快照行 versionId 均属新建版本——真实续跑不假漂移误触停报线。

**回归测试：** 基线 server 882 只增不减（本卡预期 +9）；**既有管线/e2e 用例零改动零删除**（flag 缺省 off=行为零变更的机械证明）。

**验收命令（以下命令均在项目根目录执行）：**
- `pnpm lint`（零错）
- `pnpm -C apps/server exec vitest run test/config.test.ts test/http/contract-pin.test.ts test/pipeline/contract-shadow.test.ts`（全绿）
- `pnpm typecheck`（零错）
- `pnpm -C apps/server exec vitest run`（全绿，总数 ≥891）
- `pnpm deadcode`（knip）无新增死导出告警（contracts.ts 三函数均有消费方；若脚本名不同以 package.json scripts 实态为准）
- 冒烟（口径勘误：POST /api/runs 有 blueprint 前验 routes.ts:920-923，空库 API 造 run 到不了钉版点，钉版行为证明=上列两测试文件即真实 HTTP/管线层）：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起实例 → `curl -s http://127.0.0.1:8787/api/books` 返回 200 JSON；再以 env 加 `INKFORGE_REFACTOR_L1_CONTRACT=on INKFORGE_REFACTOR_L1_CONTRACT_SHADOW=on` 重启 → `curl -s http://127.0.0.1:8787/api/books` 仍 200（flag 管道装载证明）。**用临时数据目录，不连主库。**

**约束：** 时间盒 6h 执行+1h 验收（接线面大，显式放长），超盒停报；不碰改动文件集之外任何文件；签名/形态逐字照卡面，代码事实冲突即停报；卡面行号为 2026-12-03 快照，漂移以符号锚点定位；只 commit 不 push（显式 add 八路径，永不 `git add -A`）；GUI 零改动，提交信息注明「GUI 未验证（无 GUI 变更面）」+Conventional 前缀+中文描述+verify: 行。
