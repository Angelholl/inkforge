# 卡：cap200-D2 web 测试 setup 集中（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**前置：D1（card-cap200-d1-util-semantics.md）已合入**——本卡断言随其语义更新。**与 D4 可并行**（文件集零交集）。
**本卡 6 文件超「一卡一两文件」常规，理由：setupFiles 与其服务的三个测试文件＋两处受影响的断言属同一重构闭环。**

计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「追加清理批 D1–D4」表；评审依据＝Standards 轴判断题③（polyfill 三处逐字粘贴，应进 vitest setup）。

## 一、根因
jsdom 25 无 `AbortSignal.any`，C3 执行者在三个 web 测试文件各粘一份最小实现。集中到 setup 一次定义；顺带按 D1 新语义更新受影响钉值。

## 二、改动文件与改法
- Modify `apps/web/vite.config.ts`：`test: { environment: 'jsdom' }` 内加一行 `setupFiles: ['./test/setup.dom.ts'],`
- Create `apps/web/test/setup.dom.ts`：把现有那段 polyfill **原样上收一份**（`if (typeof AbortSignal.any !== 'function') Object.assign(AbortSignal, { any(signals){…} })`，含原注释），不加别的副作用
- Modify 三测试文件删各自内联 polyfill 块：`ImitationProfilesSection.test.tsx`、`NewBookIdeaPage.test.tsx`、`OutlineTreeSection.test.tsx`

## 三、断言改动（随 D1 语义，基线只增不减）
- `OutlineTreeSection.test.tsx` 用例③「0 钳到下界」→ 改钉 body `{chapterCount: 12}`（D1 后 ≤0=非法→回退默认），**用例名同步改为「0 视为非法 → 回退默认 12」**
- `ImitationProfilesSection.test.tsx` **新增一条**：清空章数输入（''）→ analyze body `chapterCount === 12`（钉住「空串不再误弹钳制提示、直接走默认」）
- 其余断言零改动；既有默认值钉值（'abc'→12、章节数 8/2）不动

## 四、验收命令
- `pnpm --filter @inkforge/web exec vitest run src/pages/OutlineTreeSection.test.tsx` → 4 用例绿
- `pnpm --filter @inkforge/web test` → 全绿（较 D1 合入后基线只增不减）
- `pnpm --filter @inkforge/web typecheck` → 零错误

## 五、约束
只动上述文件；apps/server/**、packages/shared/** 禁改。GUI 无源码改动（仅测试与配置），提交信息注明「GUI 未验证（纯测试重构）」。执行者只 commit 不 push；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
