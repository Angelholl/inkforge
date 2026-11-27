# 蓝图 JSON 文本化（分栏纯文本 + 后端拆行装配）实现计划

**目标：** 书详情页蓝图编辑区从单个 JSON textarea（`apps/web/src/pages/BookDetailPage.tsx:1320-1325`，保存时前端 `JSON.parse` :528，漏逗号即抛 SyntaxError 原文 :538）改为分字段纯文本表单（目标单行；节拍/必含节拍/禁写话题各一 textarea 每行一条）。前端只收集原始文本，**后端拆行装配**成既有结构化对象再落库；解析失败返回行级人话报错，替代 JSON 语法错原文。owner 判定 JSON 形态对普通用户不友好，本批全库同类点位经盘点仅此一例（含同文件 seed 复用路径 :544-556），其余疑似点均已是纯文本或只读，不在本批。

**架构：** 解析器与反向渲染器做成 shared 纯函数（`packages/shared/src/blueprint-text.ts`，零 zod 依赖、前后端单真值源，往返一致性在 shared 测）；服务端在既有结构化 PUT（`routes.ts:424-443`）旁新增兄弟路由 `PUT .../blueprint/text` 收四栏原始文本→`parseBlueprintFields` 装配→复用**逐字不动**的 mustHaveBeats 合并/落库块；`blueprint-suggest` 增可选 `seedText` 载荷走同一解析器（`requireGoal:false`）喂既有 `mergeSeedIntoBlueprint`。存储列 `blueprint_json`、结构化 `blueprintSchema`（`schemas.ts:38-47`）、PUT 合并逻辑、seed 合并、grade/keywords 全部下游消费点零改动。

**规格：** owner 三拍板（2026-11-27，计划不得推翻）——①范围=全库同类点位仅此一例；②前端只显示/收集纯文字行，后端拆行装配，存储/schema/合并逻辑全部保持不动；③UI=分字段区域 + 必含节拍轻标记 `[H] （家中玄關/臥室門外）正文… | 关键词1，关键词2`（grade 下拉/控件方案已否）。本计划「全局约束」决策钉值 1-9 即规格真值（决策 ID DEC-2026-1127-04，全部已拍板，无待审项）。

## 全局约束

- **决策钉值 1（新请求体与路由）**：新增兄弟路由 `PUT /api/books/:bookId/chapters/:chapterNo/blueprint/text`，请求体 `BlueprintTextPutBody { title, blueprintText: BlueprintTextFields, targetChars? }`，其中 `BlueprintTextFields { goal: string; beats: string; mustHaveBeats: string; bannedTopics: string }`=四栏**原始文本原样透传**（前端不解析）。**旧结构化 PUT `routes.ts:424-443` 请求体与行为零改动**——已实测仓库 14 个测试文件 16 处直调结构化 PUT（api.test.ts:24、e2e/phaseA.mock.e2e.test.ts:29、e2e/phaseB.batch20.e2e.test.ts:24、blueprint-suggest.test.ts:161/:171、books-delete:44、chapters-delete:30、import:118、landing-mandate:120、run-report-versionid:30、run-versions:35、versions-delete:29、pipeline/partial:76、pipeline/summarize-commit.test.ts:243、pipeline/summarize.test.ts:93、style/distill.test.ts:106/:132），改旧路由=大面积测试迁移，本批不做；旧路由继续承担合并逻辑的 HTTP 级覆盖。
- **决策钉值 2（轻标记解析规则，全量钉死）**：行切分=`split('\n')` 逐行 `trim()`，空/纯空白行跳过不报错，**报错行号=原始 textarea 行号（1 起，含被跳过空行计数）**。goal：trim 后空且 `requireGoal`（默认 true）→报错；以 `{` 或 `[` 开头→报「疑似旧版 JSON 粘贴」。beats/bannedTopics：保留行以 `{` 开头→报「疑似旧版 JSON 粘贴」（`[` 开头按普通文本保留——节拍可带「[伏笔] …」类方括号标签）。mustHaveBeats 逐行：①`{` 开头→报 JSON 粘贴；②`^\[([HL])\]\s*` 命中→grade 并剥前缀；③非①②但匹配 `^\[[^\]]*\]`→报「分级标记无法识别（仅支持 [H]/[L]）」并丢弃该行；④余文取**最后一个** `|`（`lastIndexOf`）分隔——正文含 `|` 时正文保真；无 `|`→报「缺少关键词」；左侧 trim 空→报「正文为空」；右侧按 `/[,，]/` 切分（**全角/半角逗号都收**）trim 滤空后为空→报「关键词为空」；合法→`{ text, keywords, grade? }`（无标记=grade 键不写入）。错误跨四栏全量收集不短路（栏序 goal→beats→mustHaveBeats→bannedTopics，栏内按行号升序）。**keywords min(1) 拍板=不放宽存储 schema，无关键词必含节拍行给行级报错**（文案含格式示例引导）。
- **决策钉值 3（错误返回形态）**：解析失败→`400 { error: parsed.errors.join('；') }`（与 `parseBody` :1854-1864 的 `{ error }` 人话化形态同构）；错误文案**只用全角标点、禁 ASCII `': '` 序列**——前端 `apiErrorText`（client.ts:81-89）用 `lastIndexOf(': ')` 切响应体，文案含半角冒号+空格会截断错位。
- **决策钉值 4（反向渲染与回显一致）**：`renderBlueprintText(bp)`：goal=原文；beats/bannedTopics=`join('\n')`；mustHaveBeats 每条 `` `${grade ? `[${grade}] ` : ''}${text} | ${keywords.join('，')}` ``（keywords 由存储 schema 保证 min(1)）；空栏=空串。**语义往返域（钉死）**：beats/banned 条目 trim 非空、mustHave 关键词不含 `,`/`，`/`|`、mustHave text 不以半角 `[` 开头时 `parse(render(bp))` 深等于 bp。已知边界（非回归，写入 T0 测试注释）：`BeatRequirement.source` 不渲染不解析——现结构化 PUT schema（schemas.ts:43）本就不收 source、JSON textarea 往返同样丢弃，文本化无新增丢失；text 以 `[…]` 开头的存量条目保存时会得行级报错，用户可改写。
- **决策钉值 5（seed/「基于已有草稿扩展」新语义）**：该按钮改发 `seedText: BlueprintTextFields`（原始四栏，后端 `parseBlueprintFields(f, { requireGoal: false })` 解析成 seed 走既有 `mergeSeedIntoBlueprint`，`blueprint-merge.ts:7-19` 零改动）；**seed 路径容忍空 goal**（`requireGoal:false`，`mergeSeedIntoBlueprint` 对空 goal 本就跳过覆盖）；draftText 后端 schema 字段**保留不删**（API 兼容）但新 UI 不再发送，散文分支从前端消亡；四栏全空点扩展→前端就地拦「蓝图草稿为空：请先填写蓝图目标或各行内容」（不发请求）；直调 API 传全空 seedText→解析成功=空 seed=合并恒等→200（API 级宽容，前端已拦）。「AI 建议蓝图」默认按钮行为不变（不带 seed/seedText）。
- **消费点不动清单（grade/keywords 不可从数据丢失的证据）**：L0 词表门 `apps/server/src/quality/l0.ts:188-207`（beat_coverage，keywords OR 命中；带 grade 追加 H/L 词表 AND 层）、`apps/server/src/prompts/render.ts:22`、`:107-122`、`apps/server/src/pipeline/chapter.ts:360`、`:367`、`apps/server/src/pipeline/mandate.ts:36-52`（grade 决定节拍策略）。本批三卡均不触碰上述文件。
- **UI 钉值**：四控件 aria-label 逐字=`蓝图目标`（input）、`节拍（每行一条）`、`必含节拍（每行一条）`、`禁写话题（每行一条）`（textarea）；placeholder 见 T2 钉死值；样式类沿页面既有 `textareaBase`/input 惯例自择（GUI 黑盒验收只看 label/placeholder/行为，不查类名）。每行一条切分口径沿前端先例（StyleProfilesSection.tsx:246、DistillProfilesShell.tsx:176 的 trim+filter 空行）。
- **测试基线只增不减**（server/web/shared 分列，现值以仓库实测为准，计划不预设数字）：执行者开卡前实测三处基线（`pnpm --filter @inkforge/server exec vitest run`、`pnpm --filter @inkforge/web exec vitest run`、`pnpm --filter @inkforge/shared exec vitest run` 末尾用例数，仅对照非钉值）；本批只新增（shared +12、server +8、web 既有 6-8 例随迁 +1 新例），禁删例。
- **验证链**：每卡定向 vitest → `pnpm -w typecheck` 零错 → 全量测试 → 冒烟；任一环失败即停。T2 为 GUI 卡：提交前 web-gui-tester 黑盒验证（目验前先调 lessons），提交信息注明「GUI 已验证/未验证」；**owner 真实测试延到批次收口统一做，本计划不安排任何中途手工步骤**。
- **执行者纪律**：卡派给对代码库零上下文的独立执行者——本计划自足，步骤粒度 2-5 分钟；三卡严格串行 T0→T1→T2（T2 黑盒需 T1 服务端真实路由）；改动文件集互斥（shared/server/web 各一卡）；执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果、`Refs: DEC-2026-1127-04`。
- **夹具纪律**：新增测试夹具一律中性内容（玄关/铜锁/门槛/玉佩等），**禁用《少年阿磊》/阿美原文引句**（输出禁引原文惯例；既有夹具如 blueprint-suggest.test.ts:23 不在本批整改范围）。
- H 书内容相关条款不涉（本批纯代码，无任何 prompt/词表/正文变更）。
- 遗留技术债（本批不处理，decision-critic 评议轮挂账）：suggest 端点散文分支（routes.ts:513-526）在 UI 散文模式消亡后仅 API 可达，保留为兼容通道；后续批再裁去留。

## 拆卡表

| 卡 | 任务 | 主改文件集（测试随卡） | 依赖 |
| --- | --- | --- | --- |
| C0 | T0 shared 类型+解析/渲染纯函数 | `packages/shared/src/api.ts`、`packages/shared/src/blueprint-text.ts`(Create)、`packages/shared/src/index.ts`、`packages/shared/test/blueprint-text.test.ts`(Create) | 先行，全卡消费 |
| C1 | T1 服务端 text 路由+seedText | `apps/server/src/http/schemas.ts`、`apps/server/src/http/routes.ts`、`apps/server/test/http/blueprint-text.test.ts`(Create) | T0；独占 routes.ts 写窗 |
| C2 | T2 web 分栏表单+接线+GUI 黑盒 | `apps/web/src/api/client.ts`、`apps/web/src/pages/BookDetailPage.tsx`、`apps/web/src/pages/BookDetailPage.test.tsx`、`apps/web/src/pages/NewBookIdeaPage.tsx`、`apps/web/src/pages/NewBookIdeaPage.test.tsx` | T0+T1（黑盒需 T1） |

---

## 任务 T0：shared 类型 + 解析/渲染纯函数

**文件：** Modify `packages/shared/src/api.ts`（:218-234 BlueprintPutBody/BlueprintSuggestBody 群追加） / Create `packages/shared/src/blueprint-text.ts` / Modify `packages/shared/src/index.ts`（:1-6 追加一行 export） / Test Create `packages/shared/test/blueprint-text.test.ts`
**接口：**
- Consumes：`ChapterBlueprint`（domain.ts:32-37）。
- Produces（T1/T2 消费，签名钉死）：
```ts
// api.ts 追加：
export interface BlueprintTextFields {
  goal: string;          // 目标栏原文（单行）
  beats: string;         // 节拍栏原文（每行一条）
  mustHaveBeats: string; // 必含节拍栏原文（每行一条，轻标记）
  bannedTopics: string;  // 禁写话题栏原文（每行一条）
}
export interface BlueprintTextPutBody {
  title: string;
  blueprintText: BlueprintTextFields;
  targetChars?: number;
}
// BlueprintSuggestBody（:224-234）追加可选字段，seed/draftText 既有键不动：
seedText?: BlueprintTextFields;

// blueprint-text.ts：
import type { ChapterBlueprint } from './domain';
import type { BlueprintTextFields } from './api';
export type BlueprintTextParseResult =
  | { ok: true; blueprint: ChapterBlueprint }
  | { ok: false; errors: string[] };
export function parseBlueprintFields(f: BlueprintTextFields, opts?: { requireGoal?: boolean }): BlueprintTextParseResult;
export function renderBlueprintText(bp: ChapterBlueprint): BlueprintTextFields;
```
`index.ts` 追加 `export * from './blueprint-text';`。
**钉死值：** 解析规则=全局约束决策钉值 2 全文（实现唯一化到无第二种合理写法：行切分/JSON 粘贴判定/标记正则/`lastIndexOf('|')`/`/[,，]/` 切分/错误收集序）；渲染=决策钉值 4；错误文案全部全角标点（决策钉值 3）。行级报错文案逐字（`${no}`=原始行号）：
- `目标不能为空`
- `目标疑似旧版 JSON 粘贴：请改填一句话目标`
- `节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍`
- `禁写话题第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本话题`
- `必含节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本`
- `必含节拍第 ${no} 行分级标记无法识别（仅支持 [H]/[L]）：${原行}`
- `必含节拍第 ${no} 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2`
- `必含节拍第 ${no} 行正文为空`
- `必含节拍第 ${no} 行关键词为空`
**步骤：**
- [ ] 写 12 例测试（import 自 `../src/blueprint-text`，模块尚不存在即红）：①`空行/纯空白行跳过且行号按原行计数`（夹具 mustHaveBeats='第一行\n\n  \n玄关冲突'（无 `|` 在第 4 行）→断言报错含「第 4 行缺少关键词」且 errors 长度 1）；②`无标记无分隔符裸正文行→缺少关键词行级报错`；③`关键词全角/半角逗号混收`（`[H] 玄关对峙 | 铜锁，门槛, 灯影` → keywords 逐字 `['铜锁','门槛','灯影']`）；④`正文本身含 | 取最后一个 | 分割正文保真`（`夜探旧宅|遇袭 | 旧信` → text=`夜探旧宅|遇袭`、keywords=`['旧信']`）；⑤`旧 JSON 整坨粘贴→goal 与节拍栏各报疑似 JSON`；⑥`[H]/[L] 前缀与无标记行`（grade 写入 `'H'`/`'L'`；无标记行结果对象**不含 grade 键**）；⑦`未知标记 [X]→分级标记无法识别且该行丢弃`；⑧`requireGoal:false 容忍空 goal` 与默认空 goal 报「目标不能为空」各一断言；⑨`多错全量收集且按栏序/行号升序`（goal 空节拍两坏行 mustHave 一坏行 → errors[0]=目标错、其后按行号）；⑩`render：grade/无 grade/多关键词行逐字`（断言含 `[H] ` 前缀与 `，` 连接）；⑪`往返：parse(render(bp)) 深等于 bp`（合法域夹具：全字段非空、mustHave 带 grade 与不带 grade 各一）；⑫`render：空 blueprint → 四空串`。跑 `pnpm --filter @inkforge/shared exec vitest run test/blueprint-text.test.ts` 确认红。
- [ ] 实现 api.ts 三类型 + BlueprintSuggestBody.seedText + blueprint-text.ts 两函数 + index.ts export → 12 例绿。
- [ ] `pnpm --filter @inkforge/shared exec vitest run` 全绿（既有 test/text、domain、fusion、style-dims 零改动跑绿=基线只增）；`pnpm -w typecheck` 零错。commit（Refs: DEC-2026-1127-04）。

## 任务 T1：服务端 blueprint/text 路由 + suggest seedText

**文件：** Modify `apps/server/src/http/schemas.ts`（blueprintSchema :38-47 之后追加，不动原块） / Modify `apps/server/src/http/routes.ts`（:23 import 群、:43 shared import 群、:66 blueprintSuggestSchema、:424-443 PUT 路由提取 helper+其后新增 text 路由、:445-453 suggest 路由） / Test Create `apps/server/test/http/blueprint-text.test.ts`
**接口：**
- Consumes：T0 `parseBlueprintFields`、`BlueprintTextPutBody`。
- Produces：`PUT /api/books/:bookId/chapters/:chapterNo/blueprint/text` → 200 `ChapterDto`（与旧 PUT 同响应形状）；解析失败 400 `{ error: string }`（errors.join('；')）。`POST /api/books/:bookId/blueprint-suggest` 新收可选 `seedText`（失败 400 同形态；成功=既有 200 payload 不变）。
**钉死值：**
- schemas.ts 追加（**blueprintSchema :38-47 一字不动**；`blueprintTextFieldsSchema` 单真值源供 PUT 与 suggest 两处复用）：
```ts
// 蓝图文本化（DEC-2026-1127-04）：前端逐字段传原始多行文本，服务端拆行装配；结构化 blueprintSchema 不动（存储口径不变）
export const blueprintTextFieldsSchema = z.object({
  goal: z.string(),
  beats: z.string(),
  mustHaveBeats: z.string(),
  bannedTopics: z.string(),
});
export const blueprintTextPutSchema = z.object({
  title: z.string().min(1),
  blueprintText: blueprintTextFieldsSchema,
  targetChars: z.number().int().positive().optional(),
});
```
- routes.ts：
  1. :23 import 追加 `blueprintTextPutSchema, blueprintTextFieldsSchema`；:43 `@inkforge/shared` import 群追加 `parseBlueprintFields`。
  2. :424-443 旧 PUT：把合并/落库块（:429-441 existingBeats/mergedBeats 去重循环 + upsertBlueprint 调用）**逐字**提取为 `registerRoutes` 内局部函数，语义零变：
```ts
function putBlueprintChapter(bookId: string, chapterNo: number, title: string, blueprint: ChapterBlueprint, targetChars: number | undefined) {
  const existingBeats = chaptersRepo.getChapter(db, bookId, chapterNo)?.blueprint?.mustHaveBeats ?? [];
  const mergedBeats = [...existingBeats];
  for (const m of blueprint.mustHaveBeats) {
    if (!mergedBeats.some((x) => x.text.trim() === m.text.trim())) mergedBeats.push(m); // 去重键=text trim 全等（不含 grade）；卡预填在前（优先存活，grade 随条目保留）
  }
  return chaptersRepo.upsertBlueprint(db, { bookId, chapterNo, title, blueprint: { ...blueprint, mustHaveBeats: mergedBeats }, targetChars });
}
```
     旧路由体改为：404 检查（:426 不动）→ `parseBody(reply, blueprintSchema, req.body)`（:427 不动）→ `return reply.send(putBlueprintChapter(bookId, Number(chapterNo), body.title, body.blueprint, body.targetChars));`
  3. 旧 PUT 路由之后新增：
```ts
// 蓝图文本化（DEC-2026-1127-04）：前端四栏原始文本，服务端拆行装配；行级报错替代 JSON SyntaxError 原文
app.put('/api/books/:bookId/chapters/:chapterNo/blueprint/text', async (req, reply) => {
  const { bookId, chapterNo } = req.params as { bookId: string; chapterNo: string };
  if (!booksRepo.getBook(db, bookId)) return reply.code(404).send({ error: 'not found' });
  const body = parseBody(reply, blueprintTextPutSchema, req.body);
  if (!body) return;
  const parsed = parseBlueprintFields(body.blueprintText);
  if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
  return reply.send(putBlueprintChapter(bookId, Number(chapterNo), body.title, parsed.blueprint, body.targetChars));
});
```
  4. :66 blueprintSuggestSchema 追加一键：`seedText: blueprintTextFieldsSchema.optional()`（seed/draftText 既有键与形状**不动**；draftText 保留不删，UI 不再发、API 兼容）。
  5. :445-453 suggest 路由 parseBody 之后、调 core 之前插入：
```ts
let seed = body.seed;
if (body.seedText) {
  const parsed = parseBlueprintFields(body.seedText, { requireGoal: false });
  if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
  seed = { goal: parsed.blueprint.goal, beats: parsed.blueprint.beats, mustHaveBeats: parsed.blueprint.mustHaveBeats, bannedTopics: parsed.blueprint.bannedTopics };
}
```
     `suggestBlueprintCore(bookId, body.chapterNo, seed, body.draftText)`（core :475 签名与其余逻辑零改动；seed 类型结构相容：mustHaveBeats 条目 `{ text, keywords: string[], grade?: 'H'|'L' }` 可赋给 seed 条目 `{ text, keywords?: string[], grade?: 'H'|'L' }`）。seedText 全空=空 seed=合并恒等→200（决策钉值 5）。
- 新测试文件 harness 仿 `blueprint-suggest.test.ts:33-50`（beforeAll 建临时目录+loadConfig+buildApp+planner mock 注入缝；planner 行协议夹具仿 :13-17 但用中性内容：`GOAL: 主角夜探旧宅` / `BEATS:` / `- 玄关对峙` / `- 借口周旋`；禁引《少年阿磊》/阿美）。8 例：
  1. `PUT text：四栏文本→200 落库结构化`——PUT `{ title:'第一章', blueprintText:{ goal:'夜探旧宅', beats:'玄关对峙\n借口周旋', mustHaveBeats:'[H] 玄关对峙 | 铜锁，门槛\n[L] 玉佩特写 | 玉佩', bannedTopics:'不写鬼怪' }, targetChars:500 }` → 200；GET book 断言该章 blueprint 深等于 `{ goal:'夜探旧宅', beats:['玄关对峙','借口周旋'], mustHaveBeats:[{ text:'玄关对峙', keywords:['铜锁','门槛'], grade:'H' },{ text:'玉佩特写', keywords:['玉佩'], grade:'L' }], bannedTopics:['不写鬼怪'] }`。
  2. `PUT text：mustHaveBeats 合并语义保持（text trim 全等并集、卡条目在前）`——先 `upsertBlueprint`（repo 直调，仿 blueprint-suggest.test.ts:141-145）造既有条目 `{ text:'玉佩归位', keywords:['玉佩'], grade:'L' }`，再 PUT text 带行 `[H] 玉佩归位 | 玉佩` → 断言落库 mustHaveBeats 仅 1 条且 grade 仍 `'L'`（卡条目存活）。
  3. `PUT text：解析失败→400 行级报错分号连接`——beats 粘 JSON 块 + mustHave 裸正文行 → 断言 400、`error` 含 `；`、含「第 1 行疑似旧版 JSON」与「缺少关键词」、**不含** `SyntaxError` 与半角 `:`。
  4. `PUT text：goal 空→400 目标不能为空`。
  5. `PUT text：书不存在→404`。
  6. `suggest seedText：手写内容直保`——POST blueprint-suggest `{ chapterNo:1, seedText:{ goal:'', beats:'手写节拍甲', mustHaveBeats:'[L] 玉佩特写 | 玉佩', bannedTopics:'' } }` → 200；断言 `blueprint.beats[0]==='手写节拍甲'`（seed 置前）且 mustHaveBeats 含 `{ text:'玉佩特写', keywords:['玉佩'], grade:'L' }`。
  7. `suggest seedText：解析失败→400 行级报错`。
  8. `suggest 不带 seedText：seed undefined 行为不变`——POST `{ chapterNo:2 }` → 200 且 blueprint.beats 不含手写内容（回归护栏）。
**步骤：**
- [ ] 建测试文件 harness+8 例（实现未动即红：text 路由 404/不存在、seedText 被 zod strip）→ 定向跑确认红。
- [ ] schemas.ts 追加两 schema → typecheck 过、8 例仍红。
- [ ] routes.ts 五处改动（import/helper 提取/text 路由/suggest schema/suggest 接线）→ 8 例绿。
- [ ] 既有结构化链路回归护栏：`pnpm --filter @inkforge/server exec vitest run test/http/api.test.ts test/http/blueprint-suggest.test.ts test/http/blueprint-merge.test.ts test/http/blueprint-batch.test.ts test/e2e/phaseA.mock.e2e.test.ts` 全绿零改动（旧 PUT :424-443 行为不变的证据）；再跑 `test/http` 全目录全绿。
- [ ] `pnpm --filter @inkforge/server exec vitest run` 全量只增不减；`pnpm -w typecheck` 零错。commit（Refs: DEC-2026-1127-04）。

## 任务 T2：web 分栏表单 + 接线 + GUI 黑盒

**文件：** Modify `apps/web/src/api/client.ts`（:1-40 import 群 :6/:33、:80-89 apiErrorText 仅引用不改、:116-117 putBlueprint、:136-140 suggestBlueprint） / Modify `apps/web/src/pages/BookDetailPage.tsx`（:62-63 import、:432 state、:499-504 预填 effect、:526-540 saveBlueprint、:542-567 suggest、:1316-1319 提示文案、:1320-1325 表单区） / Modify `apps/web/src/pages/BookDetailPage.test.tsx`（:78-115 stub、:680-704、:706-728、:730-747、:956-999、:1001-1034、:1036-1057 六例随迁 +1 新例） / Modify `apps/web/src/pages/NewBookIdeaPage.tsx`（:113 调用点迁移，见钉值块）/ Modify `apps/web/src/pages/NewBookIdeaPage.test.tsx`（:28 stub 正则与 :146-152 断言随迁，见测试随迁项 8） / `client.test.ts` 无 blueprint 例零改动
**接口：**
- Consumes：T0 `BlueprintTextFields`/`BlueprintTextPutBody`/`renderBlueprintText`；T1 新路由与 seedText 400 形态。
- Produces：`api.putBlueprint` 改打 `/blueprint/text`；`api.suggestBlueprint` 返回类型钉 `{ blueprint: ChapterBlueprint; source: 'llm' | 'manual' }`。
**钉死值：**
- client.ts：:116-117 改
```ts
putBlueprint: (bookId: string, chapterNo: number, body: BlueprintTextPutBody) =>
  req<ChapterDto>(`/api/books/${bookId}/chapters/${chapterNo}/blueprint/text`, { method: 'PUT', body: JSON.stringify(body) }),
```
  :136-140 泛型改 `req<{ blueprint: ChapterBlueprint; source: 'llm' | 'manual' }>`；import 群追加 `BlueprintTextPutBody, ChapterBlueprint`，移除 :33 `BlueprintPutBody`（唯一引用点即 :116，防死 import）。
- BookDetailPage.tsx：
  - :432 `const [blueprintText, setBlueprintText] = useState('');` → `const [bpFields, setBpFields] = useState<BlueprintTextFields>({ goal: '', beats: '', mustHaveBeats: '', bannedTopics: '' });`
  - :499-504 预填：空判改 `Object.values(bpFields).every((v) => v.trim() === '')`，命中改 `setBpFields(renderBlueprintText(ch.blueprint))`（deps 随 bpFields）。
  - :526-540 saveBlueprint：删 `JSON.parse`；body 改 `{ title: ch?.title || `第${chapterNo}章`, blueprintText: bpFields, targetChars }`；成功/失败文案 :535/:538 不变（400 时 `apiErrorText` 自动带出行级报错全文）。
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
- NewBookIdeaPage.tsx :113（仓库 web 侧 `putBlueprint` 另一唯一调用点，client.ts 签名改后 typecheck 必断——decision-critic 评议轮裁定补入 C2，防执行者越卡面顺手改）：该调用第二实参改传 `{ title: <原字段不动>, blueprintText: renderBlueprintText(it.blueprint), targetChars: <原字段不动> }`（it.blueprint 为该处实际结构化对象；import 追加 `renderBlueprintText`），页面其余逻辑零改动。
- 测试随迁（BookDetailPage.test.tsx，`/蓝图 JSON/` placeholder 引用全仓 7 处 :691/:717/:726/:741/:982/:1018/:1047 清零；六例 it() 计数不减——改写断言非合并删除）：
  1. stub :108-115：正则改 `/\/api\/books\/b1\/chapters\/(\d+)\/blueprint\/text$/`，body 类型改 `{ title: string; blueprintText: Record<string, string>; targetChars?: number }`，入列 ch 沿用 `blueprint: body.blueprintText`（对象真值即过续写预检 :615）。
  2. :680-704 例改题断言：`基于已有草稿扩展把四栏作 seedText，默认按钮不带 seed`——`getByLabelText('蓝图目标')` 填 `夜探旧宅`、`getByLabelText('节拍（每行一条）')` 填 `手写节拍甲` → 点扩展断言 `body.seedText` 逐字 `{ goal:'夜探旧宅', beats:'手写节拍甲', mustHaveBeats:'', bannedTopics:'' }`；默认按钮断言 `body.seed` 与 `body.seedText` 均 undefined。
  3. :706-728 例改语义（散文分支消亡）：`BR：必含节拍栏带轻标记行点扩展→seedText 原文透传不发 draftText`——mustHaveBeats 栏填 `[H] 玄关冲突 | 铜锁，门槛` → 断言 `body.seedText.mustHaveBeats` 逐字原文、`body.draftText` undefined；回填断言改 `getByLabelText('蓝图目标')` value 含 `建议目标`；消息断言 /已按草稿扩展/。
  4. :730-747 空草稿例：查询改四栏（goal input 置空），断言 /蓝图草稿为空/ 与零请求不变。
  5. :956-999 蓝图编辑区例：回填断言 :981-985 改 `getByLabelText('蓝图目标')` value 含 `建议目标`；PUT 断言 :995-997 改 `bpBody.blueprintText.goal` 含 `建议目标` 且 `bpBody.blueprintText.beats` 逐字 `守卫盘查`（stub suggest 夹具 beats=['守卫盘查'] 渲染成单行）。
  6. :1001-1034 与 :1036-1057 两例：`setInput(bpArea, JSON.stringify(...))` 改为对 `蓝图目标` 填 `入城遇阻` + `节拍（每行一条）` 填 `守卫盘查`（:238 setInput 复用）。
  7. 新增 1 例：`保存失败：400 行级报错原文展示`——本例自建独立 fetch stub（仿 :750-758 模式），`/blueprint/text` 分支返 `jsonResponse({ error: '必含节拍第 1 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2' }, 400)` → 填四栏点保存 → 断言 `screen.getByText(/保存失败：必含节拍第 1 行缺少关键词/)`。
  8. NewBookIdeaPage.test.tsx：:28 stub 路由正则 `/blueprint$` 随迁为匹配 `/blueprint/text`；:146-152 断言从 `put1.blueprint.goal` 系改为 text 体形态（`put1.blueprintText.*`，值=renderBlueprintText 渲染后字符串：goal 原文、beats 每行一条）。
**步骤：**
- [ ] 六例随迁+1 新例先行改写（实现未动即红）→ 定向跑确认红。
- [ ] client.ts 两端点+import 改动 → typecheck 过。
- [ ] BookDetailPage.tsx 七处改动（import/state/预填/save/suggest/提示/表单区）→ 七例绿，其余 45+ 例零改动跑绿。
- [ ] NewBookIdeaPage.tsx :113 调用点改 text 体（钉值块），测试随迁项 8 → typecheck 过、该文件全量测试绿。
- [ ] `pnpm --filter @inkforge/web exec vitest run src/pages/BookDetailPage.test.tsx src/api/client.test.ts` 全绿；`pnpm -w typecheck` 零错；web 全量只增不减。
- [ ] web-gui-tester 黑盒（真实起服务，走查五步：①四栏渲染含 label/placeholder；②「AI 建议蓝图」回填 goal/节拍栏；③含 `[H] … | …` 行保存→列表蓝图落库；④必含节拍栏填裸正文行保存→行级报错原文可见、无 SyntaxError 字样；⑤「基于已有草稿扩展」回填合并结果→「发起续写」预检通过）。提交信息注明「GUI 已验证」。commit（不 push，Refs: DEC-2026-1127-04）。

---

## 自审五查记录

1. **规格覆盖**：owner 决定①（范围仅此一点）→背景/架构钉死，其余疑似点不在本批；②（前端纯文本/后端装配/存储合并不动）→钉值 1-2+T1 不动清单+消费点清单；③（分字段 UI+轻标记）→钉值 2+T2 表单区。计划须拍板五点全落：请求体与文件位置（钉值 1+T0/T1）、解析规则精确值含 keywords min(1) 二选一（钉值 2，拍板=行级报错不放宽 schema）、反向渲染一致性（钉值 4+T0 例⑪）、seed 新语义（钉值 5+T2 例 3）、错误返回形态（钉值 3）。五类咬人输入各配一测：空行/空白→T0 例①；裸正文行→T0 例②+T1 例 3；全角逗号→T0 例③；正文含 `|`→T0 例④；旧 JSON 整坨粘贴→T0 例⑤+T1 例 3+T2 新例（400 展示）。无缺口。
2. **步骤唯一性**：每步一动作一可核对结果；解析器只在 T0、路由只在 T1、UI 只在 T2，三卡文件集互斥且串行无写序冲突；全篇无 TBD——样式类留白是唯一自由度且显式声明不进验收（GUI 黑盒只查 label/placeholder/行为）；函数体仅出现在解析器（规则 1-9+九条文案已唯一化）与 T1 路由体（逐字给出）；旧 PUT 合并块提取逐字钉死防止语义漂移。
3. **类型一致**：`BlueprintTextFields` 四键名（goal/beats/mustHaveBeats/bannedTopics）在 T0 api.ts、T0 解析器、T1 `blueprintTextFieldsSchema`、T1 suggest seed 赋值、T2 state/client body 五处逐一同名；`BlueprintTextParseResult` 判别式 `ok` 在 T1 两处消费一致；seed 类型相容已核（`keywords: string[]`→`keywords?: string[]`、grade 同枚举）；`renderBlueprintText` 输出即 T2 state 形状；suggestBlueprint 返回类型 T2 钉死与既有 stub 夹具 :106 形状一致。
4. **五类咬人输入**：见查 1 映射，全部挂 T0/T1/T2 归属任务；另显式钉三处非回归边界——`source` 丢弃（结构化 PUT schema 本就剥，非新丢失）、text `[` 前缀存量条目保存报错可改写、全空 seedText API 级宽容（前端已拦）。
5. **比例**：三卡均为签名/钉值/步骤串，代码块=接口签名、路由体逐字、解析规则与报错文案表、SQL 无；未抄写既有实现正文（仅引用行号），计划体量约为规格（三拍板+五决策点）的必要展开。

> **评议修订（decision-critic 轮，2026-11-27）**：五决策点全票同意、无 [HIGH_RISK_OBJECTION]；抓出唯一遗漏=NewBookIdeaPage.tsx:113 直调 putBlueprint（client 签名变更必断），已裁定补入 C2 文件集/钉值/步骤/测试随迁项 8；采纳「六例 it() 计数不减」显式标注与散文分支死通道挂账。修订后卡面闭合。

> **裁决回写（Spec 轴评审轮，2026-11-27）**：T2 saveBlueprint 的「文案不变」与新增例 7 逐字断言系计划内部矛盾——原 `(e as Error).message` 形态取不到行级人话报错，断言必败；实现采括注意图改 `apiErrorText(e)`（消息模板「保存失败：」未动），两全其便，本处消歧后以实现为准。

## Refs

- DEC-2026-1127-04（预留）：蓝图 JSON 文本化三拍板与五决策钉值；计划真值=`docs/plans/2026-11-27-json-textify.md`。执行者不得 push；批次收口由主会话统一安排 owner 真实测试与归档。
