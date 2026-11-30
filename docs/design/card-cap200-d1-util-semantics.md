# 卡：cap200-D1 shared util ≤0 语义统一（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**本卡 2 文件，合规。** 计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「追加清理批 D1–D4」表；评审依据＝Spec 轴 (c)1（`ImitationProfilesSection.tsx:38-39` 的 `|| 12` 与计划钉码分叉）。

## 一、要裁定的语义（owner 已裁，照此执行）
**章数 ≤0 视为非法输入 → 回退各入口默认值**（树/新书=12/8、仿写=12），三入口统一；正数仍四舍五入后钳 [1,200]。

## 二、改动文件与改法
- Modify `packages/shared/src/text.ts`：`clampChapterCount` 唯一写法——
```ts
export function clampChapterCount(raw: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback; // ≤0=非法输入，回退调用方默认值（owner 2026-11-30 裁决）
  return Math.min(CHAPTER_COUNT_CAP, Math.max(1, Math.round(n)));
}
```
  （注意：round 移到守卫**之后**，故 12.5→13 不变；`CHAPTER_COUNT_CAP`/两枚 HINT 不动。）

## 三、测试（先红后绿）
Modify `packages/shared/test/text.test.ts` 内本批新增的 describe「chapterCount 钳制（DEC-2026-1130-02）」：
- **改钉两条**：`clampChapterCount(0,12)===12`、`clampChapterCount(-3,12)===12`（原钉 ===1，随语义改；此两断言系本批 79d2e8d 新增，允许就地改）
- **新增一条**：`clampChapterCount(0.4,12)===1`（微正数四舍五入落下界，锁住「round 在守卫之后」）
- 其余七条＋常量钉值三条**零改动**

## 四、验收命令
- `pnpm --filter @inkforge/shared typecheck` → 零错误
- `pnpm --filter @inkforge/shared test` → 全绿（用例数只增不减：本卡后 shared 应为 37 用例/**13 断言**口径）

## 五、约束
只动上述两文件；apps/** 禁改。**下游影响自行核对但不得越界修**：web 侧 `OutlineTreeSection.test.tsx` 有一条「输入 0 → body chapterCount:1」旧钉值属 D2 卡范围，本卡不碰。测试不连主库。执行者只 commit 不 push；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
