# 卡：cap200-C1 shared 钳制 util（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**本卡 2 文件，合规。** 计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「任务 1」；步骤粒度照该节 checkbox 串执行（1.1→1.2→1.3）。

## 一、根因
chapterCount 上限从 50 提到 200，需要 server zod 与前端钳制**同源**的单一真值；且三入口都要有各自的甜区文案。本卡只做纯函数＋常量，不接线（接线在 C2/C3）。

## 二、改动文件与改法
- Modify `packages/shared/src/text.ts`（文件尾追加，含 DEC-2026-1130-02 注释）
- Test `packages/shared/test/text.test.ts`（追加 describe「chapterCount 钳制（DEC-2026-1130-02）」）

钉值（照抄，勿改字）：
```ts
export const CHAPTER_COUNT_CAP = 200;
export const CHAPTER_COUNT_HINT_TREE = '上限 200 · 600s 内甜区 ≤150 章';
export const CHAPTER_COUNT_HINT_BIG = '上限 200 · N=200 本地约 40 分钟，可中途取消';
export function clampChapterCount(raw: number, fallback: number): number;
```
实现唯一写法：`const n = Math.round(Number(raw)); if (!Number.isFinite(n)) return fallback; return Math.min(CHAPTER_COUNT_CAP, Math.max(1, n));`（NaN/±Infinity→fallback；四舍五入后钳 [1,200]——这是 ImitationProfilesSection.tsx:39 旧 `Math.min(50,...) || 12` 链路的等价迁移，C3 会删掉那处旧钳）。
index.ts 已 `export * from './text'`，无需动。

## 三、先红后绿回归测试（12 断言）
- `clampChapterCount(200,12)===200`；`(201,12)===200`；`(51,12)===51`；`(0,12)===1`；`(-3,12)===1`；`(NaN,12)===12`；`(POSITIVE_INFINITY,12)===12`；`(12.4,12)===12`；`(12.5,12)===13`
- `CHAPTER_COUNT_CAP===200`；两枚 HINT 字符串逐字符相等（见上钉值）

先红：新 describe 因函数/常量不存在而红，既有用例全绿 → 实现后转绿。既有断言零删改（基线只增不减）。

## 四、验收命令
- `pnpm --filter @inkforge/shared typecheck` → 零错误
- `pnpm --filter @inkforge/shared test` → 全绿，且新增数=12 断言/2 用例

## 五、约束
只动上述两文件；禁改 apps/**、其余 shared 文件。测试不连主库（shared 无 DB）。执行者**只 commit 不 push**；提交用 Conventional 前缀＋中文描述，正文写 `verify:` 结果 + `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
