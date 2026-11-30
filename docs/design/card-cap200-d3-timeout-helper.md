# 卡：cap200-D3 server 动态超时公式收拢（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**本卡 3 文件超「一卡一两文件」常规，理由：helper 与其两个既有调用点必须同卡才能跑通验证链。** 计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「追加清理批 D1–D4」表；评审依据＝Standards 轴判断题①（公式两文件手写、三个魔数散落）。

## 一、根因
`Math.min(2_400_000, Math.max(floor, Math.ceil(budget / 30) * 1200))` 在 routes.ts:22（floor 600_000）与 imitation.ts:52（floor 900_000）各写一遍，实测口径三常数重复。收拢到预算模块一处定义。

## 二、改动文件与改法
- Modify `apps/server/src/pipeline/budget.ts`：追加命名常量＋导出函数（钉死签名）——
```ts
export const TOKPS_FLOOR = 30;          // 实测本地端到端下限（docs/design/research-2026-11-30-planner-tokens-per-sec.md）
export const SAFETY_MS_PER_S = 1200;    // ×1.2 安全系数
export const TIMEOUT_CEILING_MS = 2_400_000;
/** 按输出预算 token 估算单次 completion 超时（ms），夹在 [floorMs, TIMEOUT_CEILING_MS]。DEC-2026-1130-02 */
export function estimateRequestTimeoutMs(outputBudgetTokens: number, floorMs: number): number {
  return Math.min(TIMEOUT_CEILING_MS, Math.max(floorMs, Math.ceil(outputBudgetTokens / TOKPS_FLOOR) * SAFETY_MS_PER_S));
}
```
- Modify `apps/server/src/http/routes.ts`：删掉模块级 `dynamicSuggestTimeout`，调用点改 `estimateRequestTimeoutMs(outputBudget, 600_000)`（import 并入 budget）；**大纲树路由的 `timeoutMs: 600000` 保持字面量不动**（owner 点名固定值，不走 helper）
- Modify `apps/server/src/imitation.ts`:52：`bpTimeout` 改 `estimateRequestTimeoutMs(bpBudget, 900_000)`

## 三、测试（纯重构＝无红态）
**测试钉值零改动**：654000 / 2322000 / 900000 / 600000 四组既有断言必须原样绿。本卡不新增用例、不改任何断言。

## 四、验收命令
- `pnpm --filter @inkforge/server exec vitest run test/http/outline.test.ts test/http/outline-tree.test.ts test/imitation.test.ts test/http/imitation.test.ts` → 22/22 全绿（钉值未动即证等价）
- `pnpm --filter @inkforge/server typecheck` → 零错误；`pnpm lint` → exit0

## 五、约束
只动上述三文件；packages/shared、apps/web、测试文件禁改（D1/D2/D4 各有归属）。测试不连主库。执行者只 commit 不 push；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
