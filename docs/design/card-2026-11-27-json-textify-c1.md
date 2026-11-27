# card-2026-11-27-json-textify-c1 — 服务端 blueprint/text 路由 + suggest seedText

Refs: DEC-2026-1127-04。本卡自足封闭，按四条执行；计划真值=docs/plans/2026-11-27-json-textify.md 任务 T1（本卡面已全文照搬，无需回读计划）。**前置：C0（card-2026-11-27-json-textify-c0.md）已 commit**——本卡消费其 `parseBlueprintFields`/`BlueprintTextPutBody`。

## 一、背景

前端只收集纯文字行，拆行装配在后端。新增兄弟路由收四栏原始文本→shared 解析器装配→复用逐字不动的 mustHaveBeats 合并/落库块；suggest 增可选 seedText 走同一解析器喂既有 mergeSeedIntoBlueprint。存储列 blueprint_json、结构化 blueprintSchema（schemas.ts:38-47）、旧 PUT 行为全部保持不动（仓库 14 个测试文件 16 处直调结构化 PUT，零改动作护栏）。

## 二、改动文件与改法

- Modify `apps/server/src/http/schemas.ts`：blueprintSchema（:38-47）**一字不动**，其后追加（`blueprintTextFieldsSchema` 单真值源供 PUT 与 suggest 两处复用）：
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
- Modify `apps/server/src/http/routes.ts`，五处：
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
  4. :66 blueprintSuggestSchema 追加一键：`seedText: blueprintTextFieldsSchema.optional()`（seed/draftText 既有键与形状不动；draftText 保留不删，UI 不再发、API 兼容）。
  5. :445-453 suggest 路由 parseBody 之后、调 core 之前插入：
```ts
let seed = body.seed;
if (body.seedText) {
  const parsed = parseBlueprintFields(body.seedText, { requireGoal: false });
  if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
  seed = { goal: parsed.blueprint.goal, beats: parsed.blueprint.beats, mustHaveBeats: parsed.blueprint.mustHaveBeats, bannedTopics: parsed.blueprint.bannedTopics };
}
```
     `suggestBlueprintCore(bookId, body.chapterNo, seed, body.draftText)`（core :475 签名与其余逻辑零改动；seed 类型结构相容：mustHaveBeats 条目 `{ text, keywords: string[], grade?: 'H'|'L' }` 可赋给 seed 条目 `{ text, keywords?: string[], grade?: 'H'|'L' }`）。seedText 全空=空 seed=合并恒等→200（API 级宽容，前端已拦）。错误返回形态：解析失败→`400 { error: errors.join('；') }`，与 parseBody 的 `{ error }` 人话化形态同构。

## 三、先红后绿回归测试（Create `apps/server/test/http/blueprint-text.test.ts`）

harness 仿 `blueprint-suggest.test.ts:33-50`（beforeAll 建临时目录+loadConfig+buildApp+planner mock 注入缝；planner 行协议夹具仿 :13-17 但用中性内容：`GOAL: 主角夜探旧宅` / `BEATS:` / `- 玄关对峙` / `- 借口周旋`；禁引《少年阿磊》/阿美）。8 例：
1. PUT text：四栏文本→200 落库结构化——PUT `{ title:'第一章', blueprintText:{ goal:'夜探旧宅', beats:'玄关对峙\n借口周旋', mustHaveBeats:'[H] 玄关对峙 | 铜锁，门槛\n[L] 玉佩特写 | 玉佩', bannedTopics:'不写鬼怪' }, targetChars:500 }` → 200；GET book 断言该章 blueprint 深等于 `{ goal:'夜探旧宅', beats:['玄关对峙','借口周旋'], mustHaveBeats:[{ text:'玄关对峙', keywords:['铜锁','门槛'], grade:'H' },{ text:'玉佩特写', keywords:['玉佩'], grade:'L' }], bannedTopics:['不写鬼怪'] }`。
2. PUT text：mustHaveBeats 合并语义保持（text trim 全等并集、卡条目在前）——先 `upsertBlueprint`（repo 直调，仿 blueprint-suggest.test.ts:141-145）造既有条目 `{ text:'玉佩归位', keywords:['玉佩'], grade:'L' }`，再 PUT text 带行 `[H] 玉佩归位 | 玉佩` → 断言落库 mustHaveBeats 仅 1 条且 grade 仍 'L'（卡条目存活）。
3. PUT text：解析失败→400 行级报错分号连接——beats 粘 JSON 块 + mustHave 裸正文行 → 断言 400、`error` 含 `；`、含「第 1 行疑似旧版 JSON」与「缺少关键词」、不含 SyntaxError 与半角 `:`。
4. PUT text：goal 空→400 目标不能为空。
5. PUT text：书不存在→404。
6. suggest seedText：手写内容直保——POST blueprint-suggest `{ chapterNo:1, seedText:{ goal:'', beats:'手写节拍甲', mustHaveBeats:'[L] 玉佩特写 | 玉佩', bannedTopics:'' } }` → 200；断言 `blueprint.beats[0]==='手写节拍甲'`（seed 置前）且 mustHaveBeats 含 `{ text:'玉佩特写', keywords:['玉佩'], grade:'L' }`。
7. suggest seedText：解析失败→400 行级报错。
8. suggest 不带 seedText：seed undefined 行为不变——POST `{ chapterNo:2 }` → 200 且 blueprint.beats 不含手写内容（回归护栏）。

## 四、验收命令（以下命令均在项目根目录执行）

- 定向 `pnpm --filter @inkforge/server exec vitest run test/http/blueprint-text.test.ts` → 先红后绿，8/8
- 既有结构化链路回归护栏：`pnpm --filter @inkforge/server exec vitest run test/http/api.test.ts test/http/blueprint-suggest.test.ts test/http/blueprint-merge.test.ts test/http/blueprint-batch.test.ts test/e2e/phaseA.mock.e2e.test.ts` → 全绿零改动（旧 PUT 行为不变的证据）；再跑 `test/http` 全目录全绿
- `pnpm --filter @inkforge/server exec vitest run` → 全量只增不减（开卡前实测基线记入 commit 正文，应≈708，本卡 +8）
- `pnpm -w typecheck` → 零错；lint 按项目工具链配置 → 零错

## 五、约束

- 只 commit 不 push；提交信息=Conventional 前缀＋中文描述，正文含 verify: 验证结果 + Refs: DEC-2026-1127-04。
- 永不 --no-verify；永不 git add -A（显式列卡面文件）。
- 测试库隔离（临时目录），不连主库 apps/server/data/；新增夹具中性内容、禁引《少年阿磊》/阿美原文。
- GUI 未验证（无前端改动，黑盒归 C2）。
- 卡外问题即停待裁决。
