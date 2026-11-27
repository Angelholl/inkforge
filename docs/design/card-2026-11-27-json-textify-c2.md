# card-2026-11-27-json-textify-c2 — web 分栏表单 + 接线（GUI 黑盒归主审）

Refs: DEC-2026-1127-04。本卡自足封闭，按四条执行；计划真值=docs/plans/2026-11-27-json-textify.md 任务 T2（本卡面已全文照搬，无需回读计划）。**前置：C0、C1 均已 commit**。

## 一、背景

蓝图编辑区从单个 JSON textarea 改为四栏纯文本表单（目标单行 input；节拍/必含节拍/禁写话题各一 textarea 每行一条），前端不解析、原文透传，打 C1 新路由。必含节拍轻标记 `[H] 正文 | 关键词1，关键词2` 的解析在 shared（C0），前端只渲染四栏。「基于已有草稿扩展」改发 seedText；散文模式从 UI 消亡（后端字段保留）。GUI 黑盒五步由主审验收时执行（hy4 通道不适用 GUI 目验），你提交信息注明「GUI 待主审目验」。

## 二、改动文件与改法

- Modify `apps/web/src/api/client.ts`：:116-117 改
```ts
putBlueprint: (bookId: string, chapterNo: number, body: BlueprintTextPutBody) =>
  req<ChapterDto>(`/api/books/${bookId}/chapters/${chapterNo}/blueprint/text`, { method: 'PUT', body: JSON.stringify(body) }),
```
  :136-140 suggestBlueprint 泛型改 `req<{ blueprint: ChapterBlueprint; source: 'llm' | 'manual' }>`；import 群追加 `BlueprintTextPutBody, ChapterBlueprint`，移除 :33 `BlueprintPutBody`（唯一引用点即 :116，防死 import）。
- Modify `apps/web/src/pages/BookDetailPage.tsx`，七处：
  - :432 `const [blueprintText, setBlueprintText] = useState('');` → `const [bpFields, setBpFields] = useState<BlueprintTextFields>({ goal: '', beats: '', mustHaveBeats: '', bannedTopics: '' });`
  - :499-504 预填：空判改 `Object.values(bpFields).every((v) => v.trim() === '')`，命中改 `setBpFields(renderBlueprintText(ch.blueprint))`（deps 随 bpFields）。
  - :526-540 saveBlueprint：删 `JSON.parse`；body 改 `{ title: ch?.title || `第${chapterNo}章`, blueprintText: bpFields, targetChars }`；成功/失败文案 :535/:538 不变（400 时 apiErrorText 自动带出行级报错全文）。
  - :542-567 suggest：删 raw/JSON.parse try-catch/proseMode；空判=四栏全空（trim），拦截文案逐字 `蓝图草稿为空：请先填写蓝图目标或各行内容`；seed 分支 body=`{ chapterNo, seedText: bpFields }`；成功统一 `setBpFields(renderBlueprintText(r.blueprint))`，消息 `opts?.useSeed ? 已按草稿扩展为第 ${chapterNo} 章蓝图，可编辑后点「保存蓝图」 : 已填入第 ${chapterNo} 章蓝图建议，可编辑后点「保存蓝图」`；catch 文案 `AI 建议失败：${apiErrorText(e)}（可在下方分栏直接手填）`。
  - :62-63 import：追加 `renderBlueprintText`，type 群追加 `BlueprintTextFields`；`ChapterBlueprint` 若 :528 删后无其余引用则从 :63 移除（typecheck 定）。
  - :1316-1319 提示文案：`手填 JSON` → `手填各栏`，其余逐字不动。
  - :1320-1325 表单区替换（样式类沿 textareaBase 惯例自择，四控件结构/label/placeholder 逐字钉死）：
```tsx
<div className="mt-2 space-y-2">
  <input aria-label="蓝图目标" placeholder="本章一句话目标" value={bpFields.goal} onChange={(e) => setBpFields({ ...bpFields, goal: e.target.value })} />
  <textarea aria-label="节拍（每行一条）" className={`${textareaBase} h-32 font-mono text-xs`} placeholder="每行一条节拍" value={bpFields.beats} onChange={(e) => setBpFields({ ...bpFields, beats: e.target.value })} />
  <textarea aria-label="必含节拍（每行一条）" className={`${textareaBase} h-32 font-mono text-xs`} placeholder="每行一条：[H] 正文 | 关键词1，关键词2（[H]/[L] 可省略，关键词必填）" value={bpFields.mustHaveBeats} onChange={(e) => setBpFields({ ...bpFields, mustHaveBeats: e.target.value })} />
  <textarea aria-label="禁写话题（每行一条）" className={`${textareaBase} h-20 font-mono text-xs`} placeholder="每行一条禁写话题" value={bpFields.bannedTopics} onChange={(e) => setBpFields({ ...bpFields, bannedTopics: e.target.value })} />
</div>
```
- Modify `apps/web/src/pages/NewBookIdeaPage.tsx` :113（仓库 web 侧 putBlueprint 另一唯一调用点，client.ts 签名改后 typecheck 必断）：该调用第二实参改传 `{ title: <原字段不动>, blueprintText: renderBlueprintText(it.blueprint), targetChars: <原字段不动> }`（it.blueprint 为该处实际结构化对象；import 追加 `renderBlueprintText`），页面其余逻辑零改动。

## 三、先红后绿回归测试（六例随迁 it() 计数不减——改写断言非合并删除）

`apps/web/src/pages/BookDetailPage.test.tsx`（`/蓝图 JSON/` placeholder 引用全仓 7 处 :691/:717/:726/:741/:982/:1018/:1047 清零）：
1. stub :108-115：正则改 `/\/api\/books\/b1\/chapters\/(\d+)\/blueprint\/text$/`，body 类型改 `{ title: string; blueprintText: Record<string, string>; targetChars?: number }`，入列 ch 沿用 `blueprint: body.blueprintText`（对象真值即过续写预检 :615）。
2. :680-704 例改题断言：「基于已有草稿扩展把四栏作 seedText，默认按钮不带 seed」——`getByLabelText('蓝图目标')` 填 `夜探旧宅`、`getByLabelText('节拍（每行一条）')` 填 `手写节拍甲` → 点扩展断言 `body.seedText` 逐字 `{ goal:'夜探旧宅', beats:'手写节拍甲', mustHaveBeats:'', bannedTopics:'' }`；默认按钮断言 `body.seed` 与 `body.seedText` 均 undefined。
3. :706-728 例改语义（散文分支消亡）：「BR：必含节拍栏带轻标记行点扩展→seedText 原文透传不发 draftText」——mustHaveBeats 栏填 `[H] 玄关冲突 | 铜锁，门槛` → 断言 `body.seedText.mustHaveBeats` 逐字原文、`body.draftText` undefined；回填断言改 `getByLabelText('蓝图目标')` value 含 `建议目标`；消息断言 /已按草稿扩展/。
4. :730-747 空草稿例：查询改四栏（goal input 置空），断言 /蓝图草稿为空/ 与零请求不变。
5. :956-999 蓝图编辑区例：回填断言 :981-985 改 `getByLabelText('蓝图目标')` value 含 `建议目标`；PUT 断言 :995-997 改 `bpBody.blueprintText.goal` 含 `建议目标` 且 `bpBody.blueprintText.beats` 逐字 `守卫盘查`（stub suggest 夹具 beats=['守卫盘查'] 渲染成单行）。
6. :1001-1034 与 :1036-1057 两例：`setInput(bpArea, JSON.stringify(...))` 改为对 `蓝图目标` 填 `入城遇阻` + `节拍（每行一条）` 填 `守卫盘查`（:238 setInput 复用）。
7. 新增 1 例：「保存失败：400 行级报错原文展示」——本例自建独立 fetch stub（仿 :750-758 模式），`/blueprint/text` 分支返 `jsonResponse({ error: '必含节拍第 1 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2' }, 400)` → 填四栏点保存 → 断言 `screen.getByText(/保存失败：必含节拍第 1 行缺少关键词/)`。
8. `apps/web/src/pages/NewBookIdeaPage.test.tsx`：:28 stub 路由正则 `/blueprint$` 随迁为匹配 `/blueprint/text`；:146-152 断言从 `put1.blueprint.goal` 系改为 text 体形态（`put1.blueprintText.*`，值=renderBlueprintText 渲染后字符串：goal 原文、beats 每行一条）。

## 四、验收命令（以下命令均在项目根目录执行）

- 定向 `pnpm --filter @inkforge/web exec vitest run src/pages/BookDetailPage.test.tsx src/pages/NewBookIdeaPage.test.tsx src/api/client.test.ts` → 先红后绿全过；`client.test.ts` 无 blueprint 例应零改动跑绿
- `pnpm --filter @inkforge/web exec vitest run` → 全量只增不减（开卡前实测基线记入 commit 正文，应≈230+1）
- `pnpm -w typecheck` → 零错；lint 按项目工具链配置 → 零错

## 五、约束

- 只 commit 不 push；提交信息=Conventional 前缀＋中文描述，正文含 verify: 验证结果 + Refs: DEC-2026-1127-04 + 「GUI 待主审目验」。
- 永不 --no-verify；永不 git add -A（显式列卡面文件）。
- 新增测试夹具中性内容，禁引《少年阿磊》/阿美原文。
- GUI 黑盒五步（四栏渲染/AI 建议回填/轻标记行保存落库/裸正文行保存见行级报错无 SyntaxError 字样/扩展回填后发起续写预检通过）由主审执行，你不跑也不许改工作树去「顺手修」。
- 卡外问题即停待裁决。
