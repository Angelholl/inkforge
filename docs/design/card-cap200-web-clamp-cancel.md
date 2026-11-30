# 卡：cap200-C3 web 钳制/取消/超时安全网（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**前置：C1 已合入**（本卡 import `clampChapterCount` / `CHAPTER_COUNT_HINT_TREE` / `CHAPTER_COUNT_HINT_BIG`）。与 C2 可并行（文件集零交集）。
**本卡 7 文件超「一卡一两文件」常规，理由：client signal 接线＋三入口钳制/取消共用同一条红绿链，拆开则拆出的卡过不了自己的测试。**

计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「任务 3」（步骤 3.1→3.8）。

## 一、根因
前端输入框只有 HTML `max={50}`、无 JS 钳制，手输值原样发出才吃到后端 400；`ImitationProfilesSection.tsx:39` 现存的 `Math.min(50,...)` 在 cap 抬到 200 后会反向封顶。另：三入口的 LLM 长请求前端侧既无取消也无超时墙，最坏静默等二十分钟以上（实测见 docs/design/research-2026-11-30-planner-tokens-per-sec.md）。

## 二、改动文件与改法
- `apps/web/src/api/client.ts`：api 对象前插模块级常量＋helper（照抄）
```ts
// DEC-2026-1130-02：前端侧只做「最坏串行总和之上」的安全网（服务端先掐，取消钮才是用户控制）；signal=页面级取消
const SUGGEST_TIMEOUT_MS = 4_800_000; // 2×2,400s：suggest 单请求最坏两次串行调用（首调+修复重试）
const ANALYZE_TIMEOUT_MS = 9_600_000; // 4×2,400s：仿写 analyze 最坏四次串行调用
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
```
  `suggestOutline` / `suggestOutlineTree` 加可选第 3 参 `signal?: AbortSignal`、`analyzeImitation` 加可选第 2 参，init 传 `withTimeout(signal, …)`（均为可选参数，既有调用点不破）
- `apps/web/src/pages/OutlineTreeSection.tsx`：import `useRef`＋`CHAPTER_COUNT_HINT_TREE, clampChapterCount`；suggest() 内建 ac 存 abortRef → `const count = clampChapterCount(chapterCount, 12)`，被钳过时 `setMsg(\`章数已按 ${count} 章处理（${CHAPTER_COUNT_HINT_TREE}）\`)` → 请求带 `ac.signal`；catch 首行 `if (ac.signal.aborted) return;`；HTML max 50→200；label 内插 hint span；busy 时插「取消生成」按钮（variant="secondary" size="sm"，onClick abort）
- `apps/web/src/pages/NewBookIdeaPage.tsx`：同上但 HINT 用 `CHAPTER_COUNT_HINT_BIG`、fallback **8**；两个调用点（:58 / :88）都接 signal；默认值 8 不动
- `apps/web/src/pages/ImitationProfilesSection.tsx`：:39 旧 `Math.min(50,...)` 换成 `clampChapterCount(Number(chapterCount), 12)`（**反向封顶解除**），HINT 用 `CHAPTER_COUNT_HINT_BIG`；接 signal＋取消钮；HTML max→200

## 三、先红后绿回归测试
- Create `apps/web/src/pages/OutlineTreeSection.test.tsx`（harness 沿 ImitationProfilesSection.test.tsx 模式）：①输 201 → body `{chapterCount: 200}`；②输 51 → body `{chapterCount: 51}`（旧反向封顶解除）；③输 0 → body `{chapterCount: 1}`；④pending fetch 下 `init.signal instanceof AbortSignal` 为真且「取消生成」按钮渲染
- `NewBookIdeaPage.test.tsx` 追加：输入 201 → outline-suggest body `{chapterCount: 200}`；busy 中「取消生成」存在
- `ImitationProfilesSection.test.tsx` 追加：输 201 → `body.chapterCount === 200`；输 51 → `=== 51`
- **默认值断言不许动**（NewBookIdeaPage.test.tsx:83 期望 2、:275 期望 8；ImitationProfilesSection.test.tsx:125 'abc'→12）

## 四、验收命令
- `pnpm --filter @inkforge/web exec vitest run src/pages/OutlineTreeSection.test.tsx` → 4 用例绿
- `pnpm --filter @inkforge/web test` → 全绿（含既有断言原样绿）
- `pnpm --filter @inkforge/web typecheck` → 零错误

## 五、约束
只动上述文件；apps/server/**、packages/shared/** 禁改（只 import）。GUI 变更：提交信息注明「GUI 已验证/未验证」（黑盒在 C4 收口做，本卡跑不到就写未验证）。执行者**只 commit 不 push**；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
