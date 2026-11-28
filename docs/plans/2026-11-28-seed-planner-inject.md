# 蓝图 seedText 注入 planner 独立槽（F1）+ bannedTopics 确定性合并（F2）实现计划

**目标：** 修复「基于已有草稿扩展」未按手写剧情扩写（AI 自编全新场景）的已实证根因。通道=`POST /api/books/:bookId/blueprint-suggest`，`body.seedText`=前端四栏纯文本表单原文（`apps/web/src/pages/BookDetailPage.tsx:541-558` suggest、`:1285-1287` 按钮；shared 解析 `packages/shared/src/blueprint-text.ts:28-105` parseBlueprintFields）。owner 实测把整段散文贴进蓝图目标(goal)栏后 planner 全编新场景。根因链（全部已核证）：
- **F1（主根因）**：`apps/server/src/http/routes.ts:530-541` planner 注入槽清单无 seed 槽——seedText 路径用户内容零进 planner prompt，planner 空任务全编新 beats；对照 draftText 散文通道 `routes.ts:526-528` 有注入槽（预算 3000、head 截断、超限 warning :564）。
- **F2（确定 bug）**：`apps/server/src/http/blueprint-merge.ts:7-19` mergeSeedIntoBlueprint 不消费 `seed.bannedTopics`（:6 注释明说保持 model 侧），`routes.ts:461` 解析出来传入后静默丢失。
- 结构性放大器（本批不动、只记账）：drafter blueprint 槽预算 1000（`apps/server/src/config.ts:114`）、task 槽 800（`:118`）、assembler 单槽 head 截断静默（`apps/server/src/context/assembler.ts:17-26`）；goal 前端单行 input 剥换行（F3=owner 2026-11-28 改口纳入本批，任务 T2）。

**架构：** F1=复用既有 slots 装配机制加一个条件槽：路由 handler 在 seedText 解析成功后，用新增局部函数 `renderSeedBrief`（消费 shared `renderBlueprintText`，`blueprint-text.ts:108-117`）把解析后四栏回写成「围栏包裹的用户原文+软化指令」文本，经 `suggestBlueprintCore` 新增可选末参 `seedBrief` 进入 slots（槽名 `seedText`、预算 3000、volatile、keep:'head'，插在 draftText 槽 :539 之后 task 槽 :540 之前——手写要点贴近指令尾部）；超 3000 沿 :564 先例 push warning。F2=`mergeSeedIntoBlueprint` 增 bannedTopics 并集分支（seed∪model，trim 全等去重，seed 置前）。两改均为加法：shared 类型、前端、draftText 通道、批量路由、PUT/text 路由零改动。

**规格：** 已拍板范围（decision-critic 评议通过，决策 ID DEC-2026-1128-01，计划不得推翻）：① F1 注入槽**独立新建**，不复用 draftText 槽；预算对齐 draftText=3000，head 截断+超限 warning 先例沿用；硬指令措辞**软化钉死**为「覆盖用户场景要点，可合并相近场景；新增节拍仅限衔接」，不得写死逐条对应（防模型输出超 `apps/server/src/llm/plainproto.ts:144` MAX_BLUEPRINT_BEATS=6 被截断报错→502 换姿势惹恼 owner）；注入用户原文加「用户原文开始/结束」围栏（防 plainproto.ts:161-196 按 GOAL:/HOOK:/LANDING:/BEATS: 行首前缀切分、:195 `/^[A-Z]+\s*[:：]/` 终止 inBeats 的协议字符回环污染）。② F2 补 bannedTopics 合并（seed∪model 去重）；parseBlueprint 模型侧恒产 `bannedTopics:[]`（plainproto.ts:209），并集语义实际=seed 覆盖——单测用 mock 注入非空 model 侧覆盖真并集分支。③ F3 goal 栏粘贴防呆**纳入本批**（owner 2026-11-28 AskUserQuestion 重新呈报改口，修正条目已归档 DEC-2026-1128-01）：仅前端非阻断提示，不改后端解析/合并语义、不动 C0 计划决策钉值 2（goal 仍单行 input）；全局槽预算不动；merge 保留确定性兜底（宁重复不丢失）。④ critic 建议级可选项「合并后 beats 显著膨胀 push warning」**不采纳**（理由=决策钉值 6）。

## 全局约束

- **决策钉值 1（F1 槽形态，实现唯一化）**：`routes.ts` 五处改动，位置与内容——
  1. `:42` `@inkforge/shared` type import 群在 `ChapterBlueprint` 后追加 `BlueprintTextFields`；`:43` value import 群在 `parseLandingMandate` 后追加 `renderBlueprintText`。
  2. 在 `:450`（blueprint/text 路由收尾）与 `:452`（blueprint-suggest 路由）之间插入局部函数（逐字）：
```ts
// F1（DEC-2026-1128-01）：seedText 进 planner 独立槽——围栏防用户原文协议回环；指令软化防 BEATS 上限（plainproto MAX_BLUEPRINT_BEATS=6）截断→502
function renderSeedBrief(fields: BlueprintTextFields): string {
  const hasContent = fields.goal.trim() !== '' || fields.beats.trim() !== '' || fields.mustHaveBeats.trim() !== '' || fields.bannedTopics.trim() !== '';
  if (!hasContent) return '';
  const lines = [
    '【用户蓝图草稿】以下围栏内为用户手写的本章场景要点（参考资料，不是输出格式要求，输出仍按 GOAL/BEATS/HOOK/LANDING 协议）：',
    '扩写时覆盖用户场景要点，可合并相近场景；新增节拍仅限衔接；禁写话题一律不得写入。',
    '—— 用户原文开始 ——',
  ];
  if (fields.goal.trim() !== '') lines.push(`目标：${fields.goal}`);
  if (fields.beats.trim() !== '') lines.push(`场景要点：\n${fields.beats}`);
  if (fields.mustHaveBeats.trim() !== '') lines.push(`必含节拍：\n${fields.mustHaveBeats}`);
  if (fields.bannedTopics.trim() !== '') lines.push(`禁写话题：\n${fields.bannedTopics}`);
  lines.push('—— 用户原文结束 ——');
  return lines.join('\n');
}
```
  3. `:457-465` suggest 路由体替换（逐字；`const body`/`if (!body)` 两行 :455-456 不动）：
```ts
    let seed = body.seed;
    let seedBrief: string | undefined;
    if (body.seedText) {
      const parsed = parseBlueprintFields(body.seedText, { requireGoal: false });
      if (!parsed.ok) return reply.code(400).send({ error: parsed.errors.join('；') });
      seed = { goal: parsed.blueprint.goal, beats: parsed.blueprint.beats, mustHaveBeats: parsed.blueprint.mustHaveBeats, bannedTopics: parsed.blueprint.bannedTopics };
      // F1（DEC-2026-1128-01）：解析后四栏回写文本+围栏/软化指令 → planner 独立槽（空草稿 renderSeedBrief 返 ''）
      seedBrief = renderSeedBrief(renderBlueprintText(parsed.blueprint)) || undefined;
    }
    const r = await suggestBlueprintCore(bookId, body.chapterNo, seed, body.draftText, seedBrief);
```
     （:463 FB-F5-1 注释行原样保留在 `const r` 之前。）
  4. `:488` core 签名追加可选末参：`async function suggestBlueprintCore(bookId: string, chapterNo: number, seed?: z.infer<typeof blueprintSuggestSchema>['seed'], draftText?: string, seedBrief?: string): Promise<{ code: number; payload: Record<string, unknown> }> {`（批量端点 :478 两参调用零改动，typecheck 天然兼容）。
  5. `:539` draftText 槽行之后、`:540` task 槽行之前插入槽（逐字）：`...(seedBrief ? [{ name: 'seedText', content: seedBrief, budgetChars: 3000, stable: false, keep: 'head' as const }] : []),`；`:564` warning 行之后追加（逐字）：`if ((seedBrief?.length ?? 0) > 3000) warnings.push('蓝图草稿超 3000 字，planner seed 槽已按 head 截断');`（文案与散文草稿 warning :564 逐字区分、不冲突）。
- **决策钉值 2（围栏与指令文案逐字）**：围栏=`—— 用户原文开始 ——` / `—— 用户原文结束 ——`；软化指令三短语=`覆盖用户场景要点`、`可合并相近场景`、`新增节拍仅限衔接`（均在钉值 1 第 2 条文案内，测试逐字断言）；「不是输出格式要求，输出仍按 GOAL/BEATS/HOOK/LANDING 协议」一句防模型把用户原文当格式样板。
- **决策钉值 3（F2 合并语义，全量钉死）**：`blueprint-merge.ts:17`（mustHaveBeats 块结束）与 `:18`（`return clone;`）之间插入（逐字）：
```ts
  // F2（DEC-2026-1128-01）：bannedTopics 并集——seed 条目置前原样保留、model 侧按 trim 全等去重追加（模型侧 parseBlueprint 恒产 []，并集≈seed 覆盖；非空 model 侧作双保险）
  const seedBanned = seed.bannedTopics ?? [];
  if (seedBanned.length > 0) {
    clone.bannedTopics = [...seedBanned, ...clone.bannedTopics.filter((t) => !seedBanned.some((s) => s.trim() === t.trim()))];
  }
```
  同时把头注释 `:6` 的 `bannedTopics 不在合并范围保持 model 侧。` 改为 `bannedTopics=seed 条目原样置前 + model 侧按 trim 全等去重追加并集（F2，DEC-2026-1128-01）；seed 侧空/缺省保持 model 侧。`（双轴评审裁决回写：实现措辞语义等价且更全，以此为准；:3-5 其余注释零改动）。seed 空 bannedTopics/键缺省 → model 侧保持（`if` 卫语句），undefined seed 恒等分支 :9 不受影响。
- **决策钉值 4（不动清单=回归护栏）**：draftText 槽 :526-528/:539/:564 一字不动（死通道去留见挂账②）；`blueprintTextFieldsSchema`（routes.ts:66 blueprintSuggestSchema）零改动；`packages/shared` 全目录零改动（F2 不改类型——seed.bannedTopics 已在 `BlueprintSuggestBody` api.ts:244）；前端 `apps/web` 仅任务 T2 两文件（BookDetailPage.tsx/.test.tsx）改动、其余全目录零改动；批量路由 blueprint-batch.ts、assembler.ts、config.ts、plainproto.ts 零改动。
- **决策钉值 5（测试基线与红线）**：红线=修 bug 必带回归测试、基线只增不减（**改写不算减**）。开卡第一步实测三处基线并记入卡面：`pnpm --filter @inkforge/server exec vitest run`、`pnpm --filter @inkforge/web exec vitest run`、`pnpm --filter @inkforge/shared exec vitest run` 输出末尾用例数；owner 实测预期 server≈716 / web≈231 / shared≈34（本计划静态核对：server 713 个 it(/test( 声明 / 86 文件、web 225 / 27 文件、shared 34 / 5 文件，量级吻合；**以执行者实测值为准**）。本批 server 预期 **+6**（T0 改写 1 例净零 + 新增 1 例；T1 新增 4 例 F1 + 1 例 F2 集成；双轴评审算术修正：原误写 +5）、web +3（T2 三例）、shared ±0。
- **决策钉值 6（膨胀 warning 不采纳理由）**：planner 遵循软化指令后，响应 beats=seed 置前+模型去重追加是确定性合并的既定语义（宁重复不丢失，拍板③），「显著膨胀」无拍板阈值、贸然 warning 会把正常路径变告警噪音；真超限场景由 F1 预算 warning（钉值 1 第 5 条）与 L0/质量门兜底。critic 建议记录在案、本批不做。
- **验证链**：每卡定向 vitest → `pnpm -w typecheck` 零错 → `pnpm --filter @inkforge/server exec vitest run` 全量只增不减 → 冒烟（server 可起、`POST /blueprint-suggest` 带 seedText 200）；任一环失败即停。T2 为 GUI 变更：执行者提交信息注明「GUI 未验证（主审收口黑盒）」，主审收口时跑 web-gui-tester 黑盒（目验前先调 lessons）；T0/T1 提交信息注明「GUI 未涉及」。
- **执行者纪律**：卡派给对代码库零上下文的独立执行者——本计划自足、步骤 2-5 分钟粒度、执行者零决策；两卡严格串行 T0→T1（文件集互斥：blueprint-merge.ts+blueprint-merge.test.ts 归 T0，routes.ts+blueprint-suggest.test.ts+blueprint-text.test.ts 归 T1）；执行者只 commit 不 push；提交信息 Conventional 前缀+中文描述，正文 `verify:` 验证结果 + `Refs: DEC-2026-1128-01`。
- **夹具纪律**：新增测试夹具一律中性自造字符串（夜探旧宅/玄关对峙/铜锁/门槛/玉佩等），**禁引任何 H 书正文原文**（含《少年阿磊》/阿美；既有夹具 blueprint-suggest.test.ts:13-17 不在本批整改范围）。

## 拆卡表

| 卡 | 任务 | 主改文件集（测试随卡） | 依赖 |
| --- | --- | --- | --- |
| C0 | T0 F2：mergeSeedIntoBlueprint 补 bannedTopics 并集 | `apps/server/src/http/blueprint-merge.ts`、`apps/server/test/http/blueprint-merge.test.ts` | 先行，全卡无代码依赖 |
| C1 | T1 F1：seedText 注入 planner 独立槽 + F2 路由级集成测试 | `apps/server/src/http/routes.ts`、`apps/server/test/http/blueprint-suggest.test.ts`、`apps/server/test/http/blueprint-text.test.ts` | T0 完成后串行（文件集互斥） |
| C2 | T2 F3：goal 栏粘贴防呆提示 | `apps/web/src/pages/BookDetailPage.tsx`、`apps/web/src/pages/BookDetailPage.test.tsx` | 与 T0/T1 文件集互斥，可并行 |

---

## 任务 T0：mergeSeedIntoBlueprint 补 bannedTopics 并集（F2）

**文件：** Modify `apps/server/src/http/blueprint-merge.ts`（:6 注释一行、:17-18 间插分支） / Modify `apps/server/test/http/blueprint-merge.test.ts`（:14-18 seed 夹具、:29-30 断言改写、文末新增 1 例）
**接口：**
- Consumes：`BlueprintSuggestBody['seed']`（shared api.ts:238-250，`bannedTopics?: string[]` 已存在）、`ChapterBlueprint`（domain.ts）。
- Produces（签名不变）：`mergeSeedIntoBlueprint(seed, model): ChapterBlueprint`——新增语义：seed.bannedTopics 非空时 `clone.bannedTopics = seed 条目原样置前 + model 侧 trim 全等去重追加`；seed 侧空/缺省 → model 侧保持；undefined/空 seed 恒等分支不变。
**钉死值：** 分支代码与注释改动=全局约束决策钉值 3 逐字。
**步骤：**
- [ ] 实测三基线记入卡面（钉值 5 三命令输出末尾用例数）。
- [ ] 改写 `blueprint-merge.test.ts` 测试 1：`:14-18` seed 夹具追加一行 `bannedTopics: ['手写禁题'],`；`:29-30` 注释改 `// bannedTopics：seed∪model 并集，seed 置前（F2，DEC-2026-1128-01）`、断言改 `expect(merged.bannedTopics).toEqual(['手写禁题', '禁题1']);`。it 总数不变（改写非删）。跑 `pnpm --filter @inkforge/server exec vitest run test/http/blueprint-merge.test.ts` → 恰 1 例红（旧实现丢 seed 侧）。
- [ ] 同文件 describe 内文末追加 1 例（逐字规格，中性夹具）：
```ts
  it('bannedTopics：seed∪model trim 全等去重、seed 缺省保持 model 侧（F2，DEC-2026-1128-01）', () => {
    const merged = mergeSeedIntoBlueprint({ bannedTopics: [' 禁题1 ', '新禁题'] }, MODEL);
    // seed 条目原样置前；模型 '禁题1' 与 ' 禁题1 ' trim 全等被去重 → 不重不丢
    expect(merged.bannedTopics).toEqual([' 禁题1 ', '新禁题']);
    // seed 无 bannedTopics 键 → model 侧保持（回归护栏）
    expect(mergeSeedIntoBlueprint({ goal: 'g' }, MODEL).bannedTopics).toEqual(['禁题1']);
  });
```
  跑定向 → 2 例红（新例两断言在旧实现下第一条得 `['禁题1']`、第二条侥幸绿，以第一条红为准）。
- [ ] 实现 `blueprint-merge.ts` 两处改动（钉值 3 逐字）→ 定向跑 3 例全绿（既有「seed 缺省恒等」「keywords 缺省」两例零改动绿）。
- [ ] `pnpm --filter @inkforge/server exec vitest run` 全量只增不减（基线+1）；`pnpm -w typecheck` 零错。commit：`fix(server): 蓝图 seed 合并补 bannedTopics 并集防静默丢失`，正文 `verify: server 全量 <实测基线+1> 例全绿，typecheck 零错` + `Refs: DEC-2026-1128-01`（不 push）。

## 任务 T1：seedText 注入 planner 独立槽（F1）+ bannedTopics 路由级集成测试

**文件：** Modify `apps/server/src/http/routes.ts`（:42/:43 import、:450-452 间插 renderSeedBrief、:457-465 路由体、:488 core 签名、:539-540 间插槽、:564 后插 warning） / Modify `apps/server/test/http/blueprint-suggest.test.ts`（文末新增 1 describe 4 例，仿 :190-218 LANDING describe 的 makeHarness 惯例） / Modify `apps/server/test/http/blueprint-text.test.ts`（describe 内新增 1 例）
**接口：**
- Consumes：T0 合并语义（响应 bannedTopics=seed∪model）；shared `renderBlueprintText`（blueprint-text.ts:108-117）、`BlueprintTextFields`（api.ts）；既有 slots 装配（assembler.ts）与 warning 先例（routes.ts:561-564）。
- Produces：`POST /blueprint-suggest` 行为变更（仅 seedText 非空草稿时）——planner user prompt 新增 `seedText` 槽（含围栏+软化指令），响应新增可观测 warning（仅超 3000 时）；`suggestBlueprintCore(bookId, chapterNo, seed?, draftText?, seedBrief?: string)` 签名扩展；其余请求（无 seedText/空草稿/批量端点）prompt 与响应零变化。
**钉死值：** 路由五处改动=决策钉值 1 逐字；文案=钉值 2 逐字。
**测试规格（5 例，夹具全中性）：**
- blueprint-suggest.test.ts 文末新增（makeHarness 仿 :200-218：临时目录+loadConfig+buildApp(plannerProvider 注入缝)+建书；planner 夹具用带合法 LANDING 的中性协议文本，使任意 chapterNo 单次调用成功、无 warnings 干扰）：
```ts
const NEUTRAL_BP = `GOAL: 主角夜探旧宅
BEATS:
- 玄关对峙
- 借口周旋
HOOK: 门内传来响动
LANDING: H（玄关场：铜锁，门槛）`;
```
  describe 名 `seedText 注入 planner 独立槽（F1，DEC-2026-1128-01）`，用例统一 `chapterNo: 9`（无卡命中、无 mustHave 叠加干扰）：
  1. `seedText 四栏→planner user 含围栏包裹原文+软化指令；不复用 draftText 槽`——POST `{ chapterNo: 9, seedText: { goal: '主角夜探旧宅', beats: '玄关对峙\n铜锁拨动', mustHaveBeats: '[H] 玄关对峙 | 铜锁', bannedTopics: '不写鬼怪' } }` → 断言：statusCode 200；`plannerCalls.length === 1`；末次 `req.user` 含 `—— 用户原文开始 ——`、`—— 用户原文结束 ——`、`【用户蓝图草稿】`、`目标：主角夜探旧宅`、`场景要点：`、`玄关对峙`、`铜锁拨动`、`必含节拍：`、`[H] 玄关对峙 | 铜锁`、`禁写话题：`、`不写鬼怪`、`覆盖用户场景要点`、`可合并相近场景`、`新增节拍仅限衔接`；且 `req.user` **不含** `【散文草稿】`（独立槽证据）；响应 `bp.goal === '主角夜探旧宅'`（合并 seed 覆盖）。
  2. `8 条场景长 seed→200、seed 节拍置前、无超限 warning`——beats 填 `'场景要点一\n场景要点二\n场景要点三\n场景要点四\n场景要点五\n场景要点六\n场景要点七\n场景要点八'`，其余栏空 → 断言：200（不触发 502/BEATS 超限路径）；`plannerCalls.length === 1`；`bp.beats.slice(0, 8)` 逐字等于八条 seed 节拍（确定性合并置前证据）；响应无 warnings 键；`req.user` 含 `场景要点一`。
  3. `owner 原景复现：整段散文贴 goal 栏→散文原文进注入槽`——goal 填 `主角深夜潜入旧宅阁楼，发现一只上锁的木匣；匣中是一封未寄出的信，落款是早已搬走的邻居；她决定按信中地址寻访，却在门口被拦下。`，其余栏空 → 断言：200；`req.user` 含该散文全文逐字与 `用户原文开始` 围栏；`bp.goal === 该散文`。
  4. `seed 超 3000→head 截断可观测+warning`——beats 填 `'头部存活标' + '甲'.repeat(3100) + '尾部牺牲标'`（单行 3116 字，槽内容=前缀+3116>3000）→ 断言：200；`warnings` 含逐字 `蓝图草稿超 3000 字，planner seed 槽已按 head 截断`；`req.user` 含 `头部存活标`（预算内存活）、不含 `尾部牺牲标`（截断线外）。
- blueprint-text.test.ts describe 内新增 1 例（复用既有 harness，:13-17 夹具无 LANDING 会多一次重试，不妨碍断言）：
  5. `suggest seedText：bannedTopics 直保进响应不再静默丢失（F2 路由级）`——POST `{ chapterNo: 8, seedText: { goal: '', beats: '', mustHaveBeats: '', bannedTopics: '不写鬼怪\n不写重生' } }` → 断言：200；`bp.bannedTopics` 逐字 `['不写鬼怪', '不写重生']`。
**步骤：**
- [ ] blueprint-suggest.test.ts 新 describe+makeHarness+4 例先行落盘（实现未动即红：末次 req.user 无围栏标记/无 seed 槽文案）→ 定向跑该文件确认恰 4 例红、既有 13 例绿。
- [ ] blueprint-text.test.ts 追加例 5 → 定向确认红（旧实现 `bp.bannedTopics` 为 `[]`）。
- [ ] routes.ts 改动 1-2（import 群+renderSeedBrief 函数）→ `pnpm -w typecheck` 零错、测试仍红。
- [ ] routes.ts 改动 3-5（路由体 seedBrief 接线+core 签名+槽+warning 逐字落位）→ blueprint-suggest.test.ts 4 例绿。
- [ ] 确认 T0 已合入（blueprint-merge.test.ts 3 例绿）→ blueprint-text.test.ts 例 5 绿、该文件既有 8 例零改动绿。
- [ ] 回归护栏定向跑：`pnpm --filter @inkforge/server exec vitest run test/http/blueprint-suggest.test.ts test/http/blueprint-text.test.ts test/http/blueprint-merge.test.ts test/http/blueprint-batch.test.ts test/http/api.test.ts test/e2e/phaseA.mock.e2e.test.ts` 全绿零改动（draftText 通道/批量/无 seedText 路径不变证据）。
- [ ] server 全量只增不减（基线+5）；`pnpm -w typecheck` 零错；冒烟：`pnpm dev:server` 起服务，`POST /api/books/:id/blueprint-suggest` 带 seedText（goal 填一句散文）得 200 且 blueprint.goal=该散文。commit：`fix(server): blueprint-suggest seedText 注入 planner 独立槽（围栏+软化指令+3000 预算 warning）`，正文 `verify: server 全量 <实测基线+5> 例全绿，typecheck 零错，冒烟通过；GUI 未涉及` + `Refs: DEC-2026-1128-01`（不 push）。

## 任务 T2：goal 栏粘贴防呆提示（F3，owner 改口纳入本批）

**文件：** Modify `apps/web/src/pages/BookDetailPage.tsx`（蓝图四栏 goal 栏控件区）/ Modify `apps/web/src/pages/BookDetailPage.test.tsx`（新增 describe 3 例）
**接口：**
- Consumes：既有四栏表单结构（蓝图编辑区 goal input，label「蓝图目标」）。
- Produces：goal 粘贴防呆提示行为（非阻断、不影响粘贴本身）；后端/shared 零改动（C0 计划决策钉值 2 不动：goal 仍单行 input）。
**钉死值：**
- 触发：goal input `paste` 事件，`e.clipboardData.getData('text')` 结果**含 `\n` 或 length ≥ 200**。
- 提示文案（逐字）：`检测到多行或超长粘贴：将合并为单行。场景序列请逐行填入下方「节拍」栏，本栏建议只留一句话目标。`
- 消失时机：goal input `blur` 或其值发生 `input` 变更即收。
- 渲染：条件提示行挂在 goal 栏下方，`data-testid="goal-paste-hint"`；实现形态=组件内 state+onPaste handler，无新依赖。
**测试（3 例，fireEvent.paste 注入 clipboardData）：**
1. `goal 粘贴含换行文本→防呆提示出现`——getData 返 `'第一行\n第二行'` → `getByTestId('goal-paste-hint')` 在场且文案逐字。
2. `goal 粘贴超 200 字单行→提示出现`——getData 返 `'甲'.repeat(200)` → hint 在场。
3. `goal 粘贴短单行→无提示`——getData 返 `'一句话目标'` → `queryByTestId('goal-paste-hint')` 为 null。
**步骤：**
- [ ] 实测 web 基线记入卡面（`pnpm --filter @inkforge/web exec vitest run` 末尾用例数）。
- [ ] 3 例测试先行落盘（实现未动即红：queryByTestId 为 null）→ `pnpm --filter @inkforge/web exec vitest run src/pages/BookDetailPage.test.tsx` 确认恰 3 红、既有例零改动绿。
- [ ] 实现 state+onPaste+提示行（钉死值逐字）→ 3 例绿、既有例零改动绿。
- [ ] web 全量只增不减（基线+3）；`pnpm -w typecheck` 零错；`npx eslint apps/web/src/pages/BookDetailPage.tsx apps/web/src/pages/BookDetailPage.test.tsx` 零告警。commit：`fix(web): 蓝图 goal 栏粘贴防呆提示（多行/超长引导节拍栏）`，正文 `verify: web 全量 <实测基线+3> 例全绿，typecheck 零错；GUI 未验证（主审收口黑盒）` + `Refs: DEC-2026-1128-01`（不 push）。

---

## 挂账/下一批（本批不做，逐条记账）

1. **draftText 死通道去留裁决（C0 批 json-textify 挂账顺延）**：UI 散文模式消亡后 `draftText` 仅 API 可达（routes.ts:526-528/:539/:564），本批 F1 新槽与其语义重叠（同为「用户手写内容→planner 槽」），后续批须统一口径：或删通道、或明确双通道分工并改注释。
2. **beats 膨胀 warning（critic 建议级）**：本批不采纳，理由=决策钉值 6；若后续 owner 反馈合并节拍过多，再议阈值与文案。

## 自审五查记录

1. **规格覆盖**：拍板①（独立槽/3000 预算/head+warning/软化措辞/围栏）→钉值 1-2+T1 逐字代码与例 1、例 4；拍板②（F2 并集+model 侧恒 [] 的测试口径）→钉值 3+T0 例（mock 非空 MODEL 侧 blueprint-merge.test.ts:9 `bannedTopics: ['禁题1']`）+T1 例 5 路由级；拍板③（F3 不做/预算不动/merge 兜底）→钉值 4+挂账 1；拍板④（膨胀 warning 裁取舍）→钉值 6+挂账 3。owner 测试要求三例全落：①围栏+软化断言=T1 例 1；②8+ 场景=T1 例 2；③owner 原景=T1 例 3，且另加超预算 warning 例与 F2 集成例（只增）。测试坑预控：plannerProvider 注入缝沿 blueprint-suggest.test.ts:200-218 既有 makeHarness 惯例。无缺口。
2. **步骤唯一性**：每步一动作一可核对结果（红/绿/计数/typecheck 零错）；两卡文件集互斥、串行 T0→T1；routes.ts 六处改动位置行号+逐字代码唯一化，无「执行者自选」留白；测试五例 payload/断言逐字钉死。无 TBD。
3. **类型一致**：`seedBrief: string | undefined` 在路由体、core 签名（可选末参）、槽卫语句三处同名同型；`BlueprintTextFields` 从 `renderBlueprintText` 返回值流入 `renderSeedBrief` 形参（shared api.ts:238 群既有类型，shared 零改动）；`seed.bannedTopics?: string[]` 与合并分支 `seed.bannedTopics ?? []` 相容；槽对象形状（name/content/budgetChars/stable/keep）与 slots 数组既有成员同构（:539 同款）；批量端点 :478 两参调用对可选参数天然兼容。
4. **五类咬人输入**：协议前缀行（GOAL:/BEATS:/`- `/全大写行）混入用户原文→围栏隔离+钉值 2 防 Format 同化，例 1 断言围栏存在；超长内容→例 4 截断+warning；空 seedText（四栏全空）→renderSeedBrief 返 ''→`|| undefined` 不入槽、合并恒等（既有行为，例 5 与护栏例覆盖空栏组合）；structured seed（非 seedText）→seedBrief undefined 不入槽（范围=拍板①钉死 seedText 路径，护栏=批量/无 seedText 例）；mock planner 输出超 6 beats 风险→软化指令不写死逐条对应+例 2 断言 200 单次调用。挂账三条显式留痕。
5. **比例**：两卡均为签名/钉值/步骤串与逐字代码块，未抄写既有实现正文（仅行号引用）；计划体量约为规格（两拍板+一否决+一建议级取舍）的必要展开，与 docs/plans 既有同批文档同型。
6. **T2 增补留痕（主审 2026-11-28）**：原 planner 的 F3 纳入增补消息未落盘（完成终态仍为两任务版），按 L-20261116-01 纪律由主审依已归档 owner 改口事实直接补写任务 T2 与六处联动修订（规格③/钉值4/钉值5/验证链/拆卡表/挂账节）；T2 设计边界=仅前端非阻断提示，不改后端、不动 C0 钉值 2（F1 注入槽已覆盖四栏，贴 goal 内容 planner 可见）。

## Refs

- DEC-2026-1128-01：seedText 注入 planner 独立槽（F1）与 bannedTopics 合并（F2）拍板（decision-critic 评议通过；F3/预算/膨胀 warning 裁决在内）；计划真值=`docs/plans/2026-11-28-seed-planner-inject.md`。执行者不得 push；批次收口由主会话统一安排 owner 真实测试与归档。
