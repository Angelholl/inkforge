# 卡：JC#1 契约取数链抽共享原语 resolveContractBody（backlog 清理批/线3-卡2）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；测试基线只增不减（server 1293 起）；commit 正文含 verify: 验证结果 + Refs: backlog JC#1。

## 根因

双 flag 消费入口的取数链（contractHash → getContractVersionByHash → JSON.parse → 形状校验 → 三态判别）在三处逐字重复：
- `guidance/library.ts:113-157` `resolveChapterGuidance`（flag 对 l2Operator/l2OperatorShadow；校验 styleProfile+voice）
- `contract/bind.ts:35-54` `resolveBoundGateParams`（flag 对 l4GateBind/l4GateBindShadow；校验 gateParams 四键；控制流=扁平+逐点三元）
- `context/compact.ts:91-115` `resolveCompactSupply`（flag 对 l3Supply/l3SupplyShadow；校验 styleProfile+voice；shadow 走 readContractBodyLoose）

调研确证重复实为**三处**（backlog「四处」系笔误，第四处全仓搜索未找到——docs/design/research-backlog-refactor-anchors-1208.md §JC#1）。三处仅取数链同构；flag 判定/校验对象/控制流/outcome 分类学各异。**library/compact 的 resolve* 无直接单测**——特征化测试先行是本卡硬前置。

## 改动文件

1. `apps/server/src/contract/body.ts`（**新建**）：共享原语。
   ```ts
   export type ContractBodyResult =
     | { kind: 'no_hash' }      // contractHash 空/缺失
     | { kind: 'row_missing' }  // getContractVersionByHash 未命中
     | { kind: 'corrupt' }      // JSON.parse 失败，或 validate(body) !== true
     | { kind: 'ok'; body: unknown };
   export function resolveContractBody(
     db: Database,
     contractHash: string | null | undefined,
     validate?: (body: unknown) => boolean,
   ): ContractBodyResult;
   ```
2. `apps/server/src/guidance/library.ts`：resolveChapterGuidance 取数段改调 `resolveContractBody(db, runRow.contractHash, (b) => typeof b === 'object' && b !== null && 'styleProfile' in b && 'voice' in b)`——flag 逻辑/ensureOperatorSeeds（:129/:141）/compileGuidance/outcome 分类学（:107-111，skipped 原因三态 no_contract_hash/contract_row_missing/contract_body_corrupt 逐字保留）/empty throw（:137）/shadow 空 axes 占位（:153）**全部就地保留**。
3. `apps/server/src/contract/bind.ts`：resolveBoundGateParams 取数段改调共享原语——validate=gateParams 四键有限正数守卫（extractDerived :20-33 逻辑保留，ok 后调用）；**扁平+三元控制流（:37-50）与 outcome 分类学（:14-18）就地保留，不强统一**。
4. `apps/server/src/context/compact.ts`：resolveCompactSupply 取数段改调共享原语（validate=styleProfile+voice）——readContractBodyLoose shadow 宽容路径（:79-89）/outcome 分类学（:73-77）/shadow 缺席 body 省略（:112）就地保留。
5. `apps/server/test/contract/body.test.ts`（**新建**）：原语单测五分支（no_hash/row_missing/corrupt-parse/corrupt-validate/ok）。
6. **特征化测试（新建，先于重构）**：钉三 resolver 现行行为全 flag 组合（off/shadow/skipped 各原因/compiled/副作用）——library 与 compact 各一文件（放 apps/server/test/ 下对应 guidance/context 子目录，沿现有测试布局）；bind.ts 已有 bind.test.ts 9 用例作网（无需新建，重构后定向跑绿）。

## 改法

只共享取数链；flag 判定/outcome 映射/副作用/编译全部留各 resolver。控制流差异不强行统一——零行为改变优先于形状统一。`contract/reconcile.ts:39` 对账重算不涉 flag，**零改动**。各 resolver 的「输入态→outcome」映射以特征化测试逐钉，重构只换取数实现、映射表逐字不动。

## 先红后绿回归测试

特征化先行：新测试钉现行行为→跑绿（基线）；重构后同套仍全绿。既有网=bind.test.ts 9 用例 + pipeline/operator.test.ts:91 + pipeline/supply.test.ts:145 + http/decisions.test.ts:154。基线 server 1293→只增不减（+原语单测+特征化用例）。

## 验收命令

```bash
pnpm --filter @inkforge/server test -- test/contract/ test/pipeline/ test/http/decisions.test.ts  # 定向
pnpm --filter @inkforge/server test   # 全量只增不减
pnpm typecheck
pnpm lint
grep -rn "getContractVersionByHash" apps/server/src --include=*.ts  # 应收敛到 contract/body.ts 单点 + reconcile.ts 对账例外
```

## 约束

- 零行为改变：outcome 分类学/run.notice 事件（chapter.ts:317-343 消费面）/副作用逐字保留。
- library.ts ensureOperatorSeeds/empty throw 保留；compact.ts readContractBodyLoose 保留；bind.ts 三元语义保留。
- reconcile.ts 零改动。
- 只 commit 不 push。