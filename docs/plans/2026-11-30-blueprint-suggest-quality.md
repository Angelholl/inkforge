# AI 续写蓝图质量修复批 实现计划（注入面扩容 + 蓝图校验门 + AI 归纳世界观）

**日期：** 2026-11-30
**定稿：** 主模型直写（2026-11-30 owner 分工令：计划由主模型直写，code-planner/code-reader 停派）。本稿在复核初稿基础上修正两处实质缺陷（校验①候选提取算法、B2.2 mock 协议完整性+伏笔夹具 LCS 阈值），行号经主模型逐一亲验。
**目标：** 修复 owner 实测的 AI 建议蓝图三症状——①与前文剧情脱节 ②与人物光谱脱节 ③把未回收伏笔全部融合进一章。三卡全做：A 注入面扩容（server）、B 蓝图校验门（server+web）、C AI 归纳世界观（server+web）。

**架构：** 不改管线拓扑。卡 A 只动 planner（suggestBlueprintCore）注入面：槽位预算/方向扩容 + 新增人物槽 + task 软指令；正文管线（chapter.ts draft/QC/rewrite）零改动。卡 B 在 suggestBlueprintCore 解析成功后追加确定性校验纯函数（quality/blueprintGate.ts），产 warnings 非阻断；前端仅展示。卡 C 新增独立端点 description-suggest（章节采样+摘要+人物名单→planner→可编辑预览），保存仍走既有 meta 端点，不新增写库路径。

**规格（真值源）：**
- 拍板：DEC-2026-1130-01（docs/decision-log.md 末尾）
- 关联基线：DEC-2026-1128-01（seedText 槽，本批不动其合并逻辑）、DEC-2026-1125-03（worldview 独立槽，本批不动其预算 2000）
- 本批不含：摘要加厚（一句话摘要问题未拍板）、伏笔硬过滤/协议行、planner 指云端、数据侧填书简介（owner 自做）

**现状核验（主模型亲验 2026-11-30，行号以此为准）：**

| 事实点 | 实测位置 | 备注 |
|---|---|---|
| suggestBlueprintCore | apps/server/src/http/routes.ts:508-616 | |
| planner 槽位表 | routes.ts:546-557 | hardRules :547 / continuity :548 / imitationStructure :549 / plotReference :550 / spectrumReference :551 / outlineCard :552 / worldview :553 / prevTail :554（keep:'head'）/ seedText :555 / task :556 |
| PLANNER_HARD_RULES | routes.ts:82-83 | 单行，本批不动 |
| warnings 既有机制 | routes.ts:577-597（截断/LANDING 告警），:615 条件式返回 | **payload 已有条件式 warnings 键**；B 卡 push 进同一数组 |
| baseReq 参数面 | routes.ts:562-570 | temperature 0.3 / topP 0.9 / timeoutMs 180000 / meta { step:'summarize', chapterNo } |
| expectsLanding | routes.ts:572-574 | 仅当该章无确定性落地卡（或卡 keywords 空）才要求模型 LANDING |
| seed 合并 | routes.ts:613-614 | DEC-2026-1128-01 成果，本批不动 |
| renderBlueprintTask | apps/server/src/prompts/render.ts:189-210 | 协议行 :200-206；摘录 :207-208（30 字）；tailExcerpt :185-187 |
| BUDGETS_PLANNER | apps/server/src/config.ts:148 | `{ hardRules: 300, continuity: 1500, prevTail: 1500, task: 800 }` |
| getRecentSummaries | apps/server/src/db/repositories/continuity.ts:39-49 | limit=3 默认参数 |
| getContinuitySnapshot | continuity.ts:137-165 | summaries :163（默认 3）；openForeshadowings :156-158（status != 'resolved'） |
| renderSnapshotText | continuity.ts:168-188 | 行序 summaries→characters→offlined→foreshadowings；摘要行前缀 `[第N章摘要] ` |
| 快照消费者 | pipeline/chapter.ts:123（QC/rewrite 同源）、pipeline/summarize.ts:104、routes.ts:514 | 改签名必须向后兼容（可选参数默认值=旧行为） |
| 人物数据 | books.ts：CharacterCard :308-314（**name/baseSetting/offlineFromChapter/aliases** 四字段）；listActiveCharacters :339-345（`offline_from_chapter > chapterNo` 保留=在场）；listCharacters :107-112（全量含离场） | 0016 迁移加 aliases（JSON 数组串）；0009 加 offline_from_chapter |
| 人物卡现状 | 只进 drafter（chapter.ts:248-253）；renderCharacterCards 在 render.ts:33-53 | planner 无人物槽 |
| assembler | apps/server/src/context/assembler.ts:18-26 单槽截断（head/tail）、:32-62 迭代收缩 | draft 槽 prevTail 先例=keep 'tail'（assembler.ts:103） |
| CompletionRequest.meta | apps/server/src/llm/types.ts | `{ step: StepName; chapterNo?: number; round?: number }` |
| ChapterBlueprint | packages/shared/src/domain.ts:32-37 | goal/beats/mustHaveBeats/bannedTopics，无 hook 字段 |
| renderBlueprintText | packages/shared/src/blueprint-text.ts:108 | 返回 BlueprintTextFields（goal/beats/mustHaveBeats/bannedTopics 四字段文本） |
| 蓝图夹具常量 | apps/server/test/http/blueprint-suggest.test.ts:13-18（BLUEPRINT_TEXT）、:256-262（NEUTRAL_BP） | **「阿美」经大纲卡落地格文本 `H（撞见场：房东×阿美）`（:21）进 mustHaveBeats → 进 gate 文本**；两常量中无其他「姓表首字+边界」词（主/门/铜/玄/借均不在姓表）→ B2.1 补建 阿美+房东 两人物即可静默 |
| 前端 suggest() | apps/web/src/pages/BookDetailPage.tsx:459-476 | 建议填可编辑编辑区，保存才落库 |
| 世界观面板 | BookDetailPage.tsx:868-899（worldText textarea；保存设定按钮 :893-897）；saveMeta :587-590（putBookMeta {description, outline}）；worldText 首次同步 :396-402、轮询不覆盖编辑态 :393 | Card C 落点 |
| api client | apps/web/src/api/client.ts：putBookMeta :108、suggestBlueprint :137 | |
| 空 body schema 先例 | apps/server/src/http/schemas.ts:364 `fusionGateAnalyzeSchema = z.object({}).optional()` | Card C 沿用 |
| mock 接缝 | apps/server/src/llm/mock.ts `MockScript = Partial<Record<StepName, MockStepBehavior>>`；测试注入 `buildApp({ plannerProvider })` | test/http/blueprint-suggest.test.ts:39-46 先例（createMockProvider({ summarize })+plannerCalls 手动包裹） |
| refine.ts 导出面 | apps/server/src/refine.ts:21/26/53 estimateRefineTokens、splitRefineSegments、refineDescriptionWithLlm | 无既有 normalize* 函数；C1.2 新增不冲突；refine 端点 :395 |
| 章节仓库 | apps/server/src/db/repositories/chapters.ts：listChapters :151、getVersion :266 | |
| 基线敏感断言 | test/http/blueprint-suggest.test.ts:248、:354（无 warning 时响应**无 warnings 键**）；test/config.test.ts:78-80（budgets.planner 钉值 toEqual） | B 卡必须沿用条件式键；A 卡必须同步 config 钉值 |
| 测试文件 | test/db/repositories.test.ts、test/prompts/contract.test.ts 均存在 | A 卡落点 |

---

## 全局约束（三卡通用）

1. **串行派发 A→B→C**：三卡都改 routes.ts；B/C 的 routes.ts 相关步骤必须等前卡合入后再派。
2. **回归基线只增不减**：不删测试、不删断言。允许两类基线更新（均为设计内行为变更，计划已点名）：a) test/config.test.ts:80 planner 钉值随 A 卡更新；b) blueprint-suggest.test.ts 各夹具书**补建人物卡**（阿美/房东）以防 B 卡校验门误伤既有 warnings 断言（断言本身不改）。除此之外既有用例必须原样绿。
3. **不引入新依赖**；TypeScript 严格模式 `tsc --noEmit` 过；不改正文管线（chapter.ts / summarize.ts 的 draft、QC、rewrite、summarize 逻辑与快照默认行为不动）。
4. **伏笔节奏=软指令**：只进 task 文案，不硬过滤、不加协议行。planner 维持本地模型（`INKFORGE_ROLE_PLANNER` 默认 local 不动）。
5. **摘要加厚不在本批**：getRecentSummaries 的 limit=3 默认参数不改（QC/summarize 不受影响），只在 planner 调用点放宽。
6. 执行卡走 hy4 限时窗（至 2026-12-02，超窗回 ZCode）；执行者只 commit 不 push；卡面自足；**所有卡带「不连主库（测试一律用临时目录夹具库，禁碰 apps/server/data）/输出禁引任何书籍原文」双禁条款**。
7. 验收命令（相对仓库根 I:\inkforge，以各 package.json scripts 为准）：
   - `pnpm --filter @inkforge/server test`（vitest run）
   - `pnpm --filter @inkforge/server typecheck`（tsc --noEmit）
   - `pnpm --filter @inkforge/web test`、`pnpm --filter @inkforge/web typecheck`
8. 提交：Conventional 前缀+中文描述，正文 `verify:` 验证结果 + `Refs: DEC-2026-1130-01`。

---

## 卡 A：注入面扩容（apps/server）

**改动文件集：**
- Modify `apps/server/src/config.ts`（:148 一行）
- Modify `apps/server/src/db/repositories/continuity.ts`（getContinuitySnapshot 加可选参数 + 新函数）
- Modify `apps/server/src/prompts/render.ts`（提取 helper + 新渲染函数 + renderBlueprintTask 三行）
- Modify `apps/server/src/http/routes.ts`（:514 快照调用、:546-557 槽位）
- Modify `apps/server/test/config.test.ts`（:80 钉值）
- Modify `apps/server/test/prompts/contract.test.ts`（追加 describe）
- Modify `apps/server/test/http/blueprint-suggest.test.ts`（追加 describe）
- Modify `apps/server/test/db/repositories.test.ts`（追加用例）

**卡外禁改：** pipeline/**、assembler.ts、summarize.ts、draftSlots、renderCharacterCards 对外行为、BUDGETS_DRAFT/OUTLINE/QC/REWRITE、PLANNER_HARD_RULES、plainproto 解析、前端全部文件。

**接口 Consumes/Produces：**
- Produces（continuity.ts）：
  ```ts
  // getContinuitySnapshot 追加第 4 个可选参数（默认 3 = 现行为，QC/summarize 零改动）
  export function getContinuitySnapshot(db: Database, bookId: string, chapterNo: number, summaryLimit = 3): { ...同现返回... }
  export function getActiveCharacterBriefs(db: Database, bookId: string, chapterNo: number): Array<{ name: string; baseSetting: string; state: object | null }>
  ```
- Produces（render.ts）：
  ```ts
  export function renderPlannerCharacterBrief(cards: Array<{ name: string; baseSetting: string; state: object | null }>): string
  // renderBlueprintTask 签名不变（args 仍为 { chapterNo, bookTitle, prevTail, continuityText }），仅返回文本追加三行
  ```
- Consumes：books.listActiveCharacters（已有，校验门 B 也会用）、config.budgets.planner。

**摘要窗口方案钉死：** 选 **getContinuitySnapshot 加可选参数 `summaryLimit = 3`**，而非 planner 路径单独取摘要再拼。理由：① snapshot 是 renderSnapshotText 的唯一入参，绕开单独拼会出现两份摘要来源，行为漂移面更大；② TS 可选参数向后兼容，三个现有调用点（chapter.ts:123、summarize.ts:104、routes.ts:514）零改动零行为变化；③ 单点可测。QC 影响评估：QC/rewrite/summarize 不传第 4 参 → 默认 3 → 与现行为逐字节一致，QC 零影响。

**钉值：**
- `BUDGETS_PLANNER = { hardRules: 300, continuity: 3000, prevTail: 4000, task: 800 }`（config.ts:148）
- prevTail 槽 `keep: 'tail'`（routes.ts:554，与 draft 槽 assembler.ts:103 先例一致——续写要的是章尾承接）
- 摘要窗口 planner=6（routes.ts:514 传参）
- 人物槽 `plannerCharacters`：budgetChars 1500、stable false、keep 'head'；位置=worldview 槽之后、prevTail 槽之前（:553 与 :554 之间）；空内容不出槽（沿 :549-555 条件展开先例）
- 人物槽截断策略：渲染期每人一行（行内 identity 切 60 字、state JSON 切 80 字）+ 槽级 keep 'head'（按 created_at 序，超预算先建角色存活）+ assembler 迭代收缩兜底
- renderBlueprintTask 追加三行（插在负约束行 render.ts:206 之后、摘录行 :207 之前，逐字钉死）：
  ```
  【剧情承接】本章蓝图必须承接上一章末尾钩子与悬念推进剧情，不得与前文脱节。
  【人物一致】人物言行动机必须符合其最新角色状态与设定，不得让已下线人物登场。
  【伏笔节奏】未回收伏笔为可选素材，本章至多推进或回收 1-2 条，选与本章目标最相关者，其余不要融入本章。
  ```
  （task 槽预算 800 不动：现内容约 210 字 + 三行约 130 字 + 摘录 60 字，远在预算内）
- renderPlannerCharacterBrief 输出格式（逐字钉死）：
  - 空数组 → 返回 ''
  - 首行 `【在册人物】`
  - 每人一行：`【人物】${name}` +（identity 非空 → `｜${identity}`）+（state 非空 → `｜状态 ${stateStr}`）
  - identity = `settingSummary(baseSetting)` 的前 60 字；stateStr = `JSON.stringify(state)` 的前 80 字；行间 '\n'
  - `settingSummary(raw: string): string`（render.ts 内部提取）：renderCharacterCards :35-50 的 JSON 展平逻辑原样抽为模块级函数（JSON.parse 成 object → `k: v` 用 '；' join；解析失败或非 object → 原文 trim；空/`'{}'` → ''），renderCharacterCards 改为调用它，**对外输出逐字节不变**

### Task A1（先红）：测试先行
- [ ] A1.1 Modify `apps/server/test/config.test.ts:80`：`expect(c.budgets.planner).toEqual({ hardRules: 300, continuity: 3000, prevTail: 4000, task: 800 })`。核对：该用例单跑红（config 未改）。
- [ ] A1.2 Modify `apps/server/test/prompts/contract.test.ts` 追加两块单测：
  - renderBlueprintTask 三行在场断言：返回文本 `toContain('【剧情承接】')`、`toContain('【人物一致】')`、`toContain('【伏笔节奏】')`，且三行位于 `【上一章末尾摘录】` 行之前（`indexOf('【伏笔节奏】') < indexOf('【上一章末尾摘录】')`）。
  - renderPlannerCharacterBrief 格式钉值断言：输入 `[{ name: '阿美', baseSetting: '{"身份":"房东侄女"}', state: { 位置: '阁楼' } }, { name: '路人甲', baseSetting: '', state: null }]` → 输出恰为 `'【在册人物】\n【人物】阿美｜身份: 房东侄女｜状态 {"位置":"阁楼"}\n【人物】路人甲'`；空数组 → ''；identity 61 字输入 → 输出该段恰 60 字；state 序列化 81 字输入 → 状态段恰 80 字。核对：类型错误红（函数不存在）。
- [ ] A1.3 Modify `apps/server/test/http/blueprint-suggest.test.ts` 追加 describe「planner 注入面扩容（DEC-2026-1130-01 A 卡）」，沿文件既有 makeHarness 模式（tmpdir + loadConfig + createMockProvider({ summarize: { text: BLUEPRINT_TEXT } }) + plannerCalls 手动包裹 + buildApp({ plannerProvider, db, inlineQueue: true })）：
  - 夹具：建书后经 `POST /api/books/:id/characters` 建 3 人——阿美（baseSetting `{"身份":"主角"}`）、房东（`{"身份":"房东"}`）、过客甲；再经 `PUT /api/books/:id/characters/:characterId`（updateCharacter，routes.ts:188-190）把过客甲 `offlineFromChapter` 设为 2；经 continuityRepo.upsertChapterSummary 直写第 1..8 章摘要（第 n 章摘要文本含独占标记 `摘N标`）；建第 1 章正文（头部含 `头部存活标`、中部 3000 字填充、尾部含 `尾部存活标`，总长 >4000；沿文件既有 importOriginalChapters 或 upsertBlueprint+appendChapterVersion 先例）。
  - 用例①「prevTail tail 方向 + 4000 预算」：`POST /blueprint-suggest { chapterNo: 2 }` → 取 plannerCalls 最后一条 `user`，`toContain('尾部存活标')`、`not.toContain('头部存活标')`。
  - 用例②「人物槽在场+离场排除」：同请求 user `toContain('【在册人物】')`、`toContain('【人物】阿美')`、`not.toContain('过客甲')`。
  - 用例③「槽序钉死」：`user.indexOf('【在册人物】') < user.indexOf('尾部存活标')`（人物槽在 prevTail 前）。
  - 用例④「摘要窗口 6」：同请求 user `toContain('摘3标')`（窗口 3..8 含）、`not.toContain('摘2标')`（窗口外，8 条摘要取最近 6 = 第 3..8 章）。
  - 用例⑤「task 三行指令在场」：user `toContain('【剧情承接】')`、`toContain('【人物一致】')`、`toContain('【伏笔节奏】')`。
  - 核对：`pnpm --filter @inkforge/server test` → 本 describe 全红（预算/方向/槽未实现），既有用例全绿。

### Task A2：config 钉值
- [ ] A2.1 Modify `apps/server/src/config.ts:148`：`const BUDGETS_PLANNER: PlannerBudgets = { hardRules: 300, continuity: 3000, prevTail: 4000, task: 800 };`（行尾注释保留并追加 `// DEC-2026-1130-01 A 卡：continuity 3000（摘要窗口 6）、prevTail 4000 keep tail（章尾承接）`）。核对：config.test.ts planner 钉值用例转绿。

### Task A3：continuity 仓库
- [ ] A3.1 Modify `apps/server/src/db/repositories/continuity.ts:137`：getContinuitySnapshot 签名加第 4 参 `summaryLimit = 3`，:163 改为 `summaries: getRecentSummaries(db, bookId, chapterNo, summaryLimit)`。核对：`pnpm --filter @inkforge/server test test/db/repositories.test.ts` 全绿（默认值=旧行为）。
- [ ] A3.2 Modify 同文件（getContinuitySnapshot 之后）追加 getActiveCharacterBriefs，SQL 逐字钉死：
  ```sql
  SELECT c.name, c.base_setting, cs.state_json
  FROM characters c
  LEFT JOIN character_states cs ON cs.character_id = c.id
    AND cs.chapter_no = (SELECT MAX(cs2.chapter_no) FROM character_states cs2
                         WHERE cs2.character_id = c.id AND cs2.chapter_no < ?)
  WHERE c.book_id = ? AND (c.offline_from_chapter IS NULL OR c.offline_from_chapter > ?)
  ORDER BY c.created_at
  ```
  参数序 `(chapterNo, bookId, chapterNo)`；返回 `Array<{ name: string; baseSetting: string; state: object | null }>`（state_json 为 null → state: null，否则 JSON.parse）。核对：typecheck 过。
- [ ] A3.3 Modify `apps/server/test/db/repositories.test.ts` 追加用例（钉 A3 语义）：建书 3 人（1 人 offline_from_chapter=5），1 人写第 3 章状态；`getActiveCharacterBriefs(db, bookId, 7)` → 恰 2 条、离场者不在、有状态者 state 非 null、无状态者 state null；`getContinuitySnapshot(db, bookId, 7)` 不传第 4 参 → summaries.length === 3（默认窗口不变）、传 6 → 最多 6 条。核对：红（A3.2 未实现时）→ 实现后绿。

### Task A4：render 渲染层
- [ ] A4.1 Modify `apps/server/src/prompts/render.ts`：把 renderCharacterCards :35-50 的展平逻辑抽为模块级 `function settingSummary(raw: string): string`（规则见钉值），renderCharacterCards 改为调用。核对：既有 contract/render 相关测试全绿（输出不变）。
- [ ] A4.2 同文件 renderCharacterCards 之后追加 `export function renderPlannerCharacterBrief(...)`（签名与格式按钉值）。核对：A1.2 单测转绿。
- [ ] A4.3 同文件 renderBlueprintTask（:199-209 的 return 数组）在负约束行之后插入三行（逐字按钉值）。核对：A1.2 renderBlueprintTask 用例转绿。

### Task A5：routes 接线
- [ ] A5.1 Modify `apps/server/src/http/routes.ts:514`：拆两行——
  ```ts
  const snapshot = continuityRepo.getContinuitySnapshot(db, bookId, chapterNo, 6); // DEC-2026-1130-01：planner 专用摘要窗口
  const continuityText = continuityRepo.renderSnapshotText(snapshot);
  ```
- [ ] A5.2 同文件 import 行（:50）补 `renderPlannerCharacterBrief`；在 :533（outlineCard 组装）之后、:538 之前追加：
  ```ts
  // DEC-2026-1130-01 A 卡：planner 人物槽——在册人物（写第 N 章时未下线）名单+设定摘要+最新状态
  const plannerCharactersBrief = renderPlannerCharacterBrief(continuityRepo.getActiveCharacterBriefs(db, bookId, chapterNo));
  ```
- [ ] A5.3 Modify :553 与 :554 之间插入：
  ```ts
  ...(plannerCharactersBrief ? [{ name: 'plannerCharacters', content: plannerCharactersBrief, budgetChars: 1500, stable: false, keep: 'head' as const }] : []),
  ```
  Modify :554 prevTail 槽：`keep: 'head' as const` → `keep: 'tail' as const`（预算 `b.prevTail` 引用不变，值已变 4000；continuity 槽 :548 引用 `b.continuity` 值已变 3000，代码不动）。核对：typecheck 过。

### Task A6：验收（卡 A 出口）
- [ ] A6.1 `pnpm --filter @inkforge/server test` → A1.3 describe 全绿；既有用例全绿（重点：blueprint-suggest.test.ts、blueprint-batch.test.ts、pipeline/chapter.test.ts、pipeline/summarize.test.ts 无涟漪红）。
- [ ] A6.2 `pnpm --filter @inkforge/server typecheck` 零错误。
- [ ] A6.3 若既有用例出现红（预期外涟漪）：停下回报主模型，不得擅自改断言（计划外基线变更须回卡）。

---

## 卡 B：蓝图校验门（apps/server + apps/web）

**改动文件集：**
- Create `apps/server/src/quality/blueprintGate.ts`
- Create `apps/server/test/quality/blueprint-gate.test.ts`
- Modify `apps/server/src/http/routes.ts`（import + suggestBlueprintCore 尾部接线；**A 卡合入后行号基线 = A 卡完成后的文件**）
- Modify `apps/server/test/http/blueprint-suggest.test.ts`（夹具补人物 + 追加 describe）
- Modify `apps/web/src/api/client.ts`（:137-141 返回类型加 warnings）
- Modify `apps/web/src/pages/BookDetailPage.tsx`（suggest() :459-476 消息拼接）
- Modify `apps/web/src/pages/BookDetailPage.test.tsx`（追加用例）

**卡外禁改：** quality/ 既有文件（l0/l1/landing-words/regression）、parseBlueprint/repairPrompt、blueprint-batch、正文管线、路由其他端点。

**接口 Consumes/Produces：**
- Produces（blueprintGate.ts，全部纯函数、无 IO、无依赖新增）：
  ```ts
  export function findUnknownNames(blueprintText: string, knownNames: string[]): string[]
  export function longestCommonSubstringLength(a: string, b: string): number
  export function countForeshadowingHits(blueprintText: string, descriptions: string[]): number
  export function runBlueprintGate(args: {
    blueprintText: string;
    roster: Array<{ name: string; aliases: string[] }>;
    foreshadowingDescriptions: string[];
  }): string[]
  ```
- Consumes：shared.renderBlueprintText（routes 已 import）、books.listActiveCharacters、A 卡 :514 拆出的 snapshot 变量（openForeshadowings）。

**算法钉死（校验①为初稿缺陷修正后的重钉版本）：**
- 校验①（未知人名）：`normalizeText = (s) => s.replace(/\s+/g, '')`（去空白、**保留标点**——标点即边界）。候选提取=**左边界 2 字滑窗**：正则 `/(?<![\u4e00-\u9fff])[\u4e00-\u9fff]{2}(?=[\u4e00-\u9fff]{0,})/g` 不可行处直接手写扫描——对文本中每个「非 CJK 字符（含行首/字符串头）之后的位置」，取其后**恰好 2 个** CJK 字符为候选（不足 2 个跳过）。判定：候选首字 ∈ `KNOWN_SURNAMES` 才视为姓名候选；候选被 knownNames 吸收（存在 `k === 候选` 或 `k.includes(候选)`）则排除；返回按首现顺序去重的未知名数组。**只产 2 字候选**（3 字名不支持，advisory gap 可接受；初稿的左右双边界 {2,3} 正则在连续中文里提不出任何名字——如「：张三调查旧宅」中 张三 后面是 CJK，lookahead 必失败——此为重钉理由）。
- `KNOWN_SURNAMES` 常量（逐字钉死）：`'王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗高郑梁谢宋唐许韩冯邓曹彭曾肖田董潘袁蔡蒋余杜叶程苏魏吕丁任卢姚沈钟姜崔谭陆范汪廖石金韦贾夏付方邹熊白孟秦邱侯江尹薛闫段雷龙黎史陶贺顾毛郝龚邵万钱严覃武戴莫孔向汤'` 拆成单字数组，另加 `'阿'`。（房/主/门/铜/玄/借/翻 均不在表内 → 既有夹具天然静默）
- 校验②（伏笔节奏）：`normalizeText`（去空白**及标点** `[\s，。；、！？：""''（）,.:;!?()\[\]【】—…·「」『』<>《》]`）后，某条 description 与 blueprintText 的 `longestCommonSubstringLength >= 4` 记为命中该条；命中条数 `>= 3` 触发 warning。理由：中文 ≥2 字词功能词层面必然碰撞，≥4 字连续重叠才是实体短语级复用信号（planner 从 continuity 槽原样搬运伏笔描述时必然触发）。
- warning 文案（逐字钉死）：未知名每名一条 `蓝图提及 ${name} 不在人物卡名单`；伏笔一条 `蓝图疑似回收 ${hits} 条伏笔，超单章 1-2 条节奏`。
- `runBlueprintGate` 输出顺序：先未知名 warnings（roster 展开为 `[...names, ...aliasesFlat]` 传 findUnknownNames），后伏笔 warning（不超阈值不出）。
- **warnings 键保持条件式**：gate 结果 push 进 routes.ts 既有 `warnings` 数组（:577 声明处），返回仍走 :615 条件展开——**不得**改为恒返回空数组（blueprint-suggest.test.ts:248/:354 断言无键，基线保护）。

### Task B1（先红后绿）：校验门纯函数
- [ ] B1.1 Create `apps/server/test/quality/blueprint-gate.test.ts`，用例（至少，全部红）：
  - findUnknownNames 命中：`findUnknownNames('GOAL: 张三调查旧宅\n- 玄关对峙', ['阿美', '房东'])` → `['张三']`（冒号+空格归一后 '：张三…' 左边界提出 '张三'，张 在姓表；玄关对峙系 '-' 后 '玄关'，玄 不在姓表 → 不产候选）。
  - findUnknownNames 不命中：文本仅提及 roster 名或非姓表词 → `[]`；候选是 knownName 子串：`findUnknownNames('GOAL: 房东大婶发现异常', ['房东大婶'])` → `[]`（候选 '房东' 被 '房东大婶'.includes 吸收）。
  - longestCommonSubstringLength 边界：`('上锁的木匣', '她抱紧上锁的木匣')` → 5；`('铜锁', '铜锁已换')` → 2（<4）；两串无公共 → 0。
  - countForeshadowingHits：3 条 description 各含 ≥4 字与蓝图重叠 → 3；同 3 条但蓝图全改写（各 LCS <4）→ 0。
  - runBlueprintGate 阈值边界：2 条命中 → 无伏笔 warning；3 条命中 → 恰 1 条伏笔 warning 且文案逐字匹配钉值。
  - 离场人物提及：roster 只传在场名单（模拟调用方已过滤），蓝图含「孙二」（孙 在姓表）→ 产出 `蓝图提及 孙二 不在人物卡名单`。
  - 输入类覆盖：空 blueprintText / 空 roster / 空 descriptions → `[]`，不抛错。
- [ ] B1.2 Create `apps/server/src/quality/blueprintGate.ts` 按钉值实现。核对：B1.1 全绿；typecheck 过。

### Task B2：server 接线（A 合入后派）
- [ ] B2.1 Modify `apps/server/test/http/blueprint-suggest.test.ts` 既有夹具（基线保护，断言零改动）：主 describe（:28-29 起）与 LANDING describe、seedText describe（:256 起）各建书后补 `POST /api/books/${bookId}/characters` 建「阿美」「房东」两人物。核对：既有全部用例仍绿（BLUEPRINT_TEXT 大纲卡落地格 `H（撞见场：房东×阿美）` 中的 阿美 经 mustHaveBeats 进 gate 文本，被名单吸收不产 warning；:248/:354 无键断言不动）。
- [ ] B2.2 同文件追加 describe「蓝图校验门（DEC-2026-1130-01 B 卡）」（独立 harness，书**不建人物**、无大纲卡 → expectsLanding=true，planner mock 返回**完整行协议**——只回 GOAL 一行会 parse 失败 502 走不到 gate）：
  ```
  GOAL: 张三沿铜锁线索潜入阁楼，翻出上锁的木匣与阁楼信件
  BEATS:
  - 张三撬开铜锁潜入阁楼
  - 翻出上锁的木匣与阁楼信件
  HOOK: 木匣夹层掉出半张泛黄照片
  LANDING: H（阁楼场：张三×木匣）
  ```
  - 夹具：continuityRepo.upsertForeshadowing 建伏笔三条：`她在阁楼发现一只上锁的木匣`（plantedCh 1）、`阁楼信件藏着旧宅秘密`（2）、`铜锁线索指向旧宅暗门`（3）——三条各有 ≥4 字子串（上锁的木匣/阁楼信件/铜锁线索）在蓝图文本中。
  - 用例①：suggest → 200 且 `warnings` 包含 `蓝图提及 张三 不在人物卡名单`。
  - 用例②：同请求 `warnings` 包含 `蓝图疑似回收 3 条伏笔，超单章 1-2 条节奏`。
  - 用例③（软门不阻断）：`blueprint.goal` 正常返回、`blueprint.mustHaveBeats` 形态不变——证明 gate 不改蓝图只产 warnings。
- [ ] B2.3 Modify `apps/server/src/http/routes.ts`：
  - import 行补 `import { runBlueprintGate } from '../quality/blueprintGate';`
  - suggestBlueprintCore 内、seed 合并（`report.blueprint = mergeSeedIntoBlueprint(...)` 行）之后、`return` 之前插入：
    ```ts
    // DEC-2026-1130-01 B 卡：确定性校验门——纯函数，不阻断不落库，warnings 降级呈现
    const gateText = (() => { const t = renderBlueprintText(report.blueprint); return [t.goal, t.beats, t.mustHaveBeats, t.bannedTopics].filter((s) => s.trim() !== '').join('\n'); })();
    warnings.push(...runBlueprintGate({
      blueprintText: gateText,
      roster: booksRepo.listActiveCharacters(db, bookId, chapterNo),
      foreshadowingDescriptions: snapshot.openForeshadowings.map((f) => f.description),
    }));
    ```
  核对：B2.2 全绿；既有用例（含 :248/:354 无键断言）仍全绿。

### Task B3：前端展示
- [ ] B3.1 Modify `apps/web/src/api/client.ts:137-141`：suggestBlueprint 返回类型加 `warnings?: string[]`。
- [ ] B3.2 Modify `apps/web/src/pages/BookDetailPage.tsx:468-470`：成功分支改为——
  ```ts
  const baseMsg = opts?.useSeed ? `已按草稿扩展为第 ${chapterNo} 章蓝图，可编辑后点「保存蓝图」` : `已填入第 ${chapterNo} 章蓝图建议，可编辑后点「保存蓝图」`;
  setMsg(r.warnings?.length ? `${baseMsg}；校验提示：${r.warnings.join('；')}` : baseMsg);
  ```
  （不阻断、不改落库行为：仍 `setBpFields(renderBlueprintText(r.blueprint))`，保存仍走既有保存端点。）
- [ ] B3.3 Modify `apps/web/src/pages/BookDetailPage.test.tsx` 追加用例（沿本文件 fetch mock 先例）：
  - mock `'/blueprint-suggest'` 返回 `{ blueprint: <合法四栏>, source: 'llm', warnings: ['蓝图提及 张三 不在人物卡名单'] }` → 点「AI 建议蓝图」后 `await screen.findByText(/蓝图提及 张三 不在人物卡名单/)` 可见。
  - 对照用例：无 warnings 键 → 消息恰为基础文案、不含「校验提示」。核对：`pnpm --filter @inkforge/web test` 两用例绿、既有用例绿。

### Task B4：验收（卡 B 出口）
- [ ] B4.1 `pnpm --filter @inkforge/server test` + `pnpm --filter @inkforge/web test` 全绿；双 workspace typecheck 零错误。
- [ ] B4.2 预期外基线红 → 停下回报，不得擅自改断言。

---

## 卡 C：AI 归纳世界观（apps/server + apps/web）

**改动文件集：**
- Modify `apps/server/src/db/repositories/continuity.ts`（追加 listSummaries）
- Modify `apps/server/src/refine.ts`（追加 normalizeDescriptionDraft）
- Modify `apps/server/src/prompts/render.ts`（追加 renderDescriptionSuggestTask）
- Modify `apps/server/src/http/schemas.ts`（追加 descriptionSuggestSchema）
- Modify `apps/server/src/http/routes.ts`（新端点；**B 合入后派**）
- Create `apps/server/test/http/description-suggest.test.ts`
- Modify `apps/server/test/refine.test.ts`（normalize 单测）
- Modify `apps/web/src/api/client.ts`（descriptionSuggest）
- Modify `apps/web/src/pages/BookDetailPage.tsx`（AI 归纳按钮 + 覆盖确认）
- Modify `apps/web/src/pages/BookDetailPage.test.tsx`（追加用例）

**卡外禁改：** settings-import 相关端点与解析器、refine.ts 既有三函数（estimateRefineTokens/splitRefineSegments/refineDescriptionWithLlm）、blueprint-suggest 全链路（A/B 已定稿）、正文管线、books 表结构。

**接口 Consumes/Produces：**
- Produces（server）：
  ```ts
  // continuity.ts
  export function listSummaries(db: Database, bookId: string): Summary[]   // ORDER BY chapter_no ASC，全量
  // refine.ts
  export function normalizeDescriptionDraft(raw: string): string           // 纯函数
  // render.ts
  export function renderDescriptionSuggestTask(args: { bookTitle: string }): string
  // schemas.ts
  export const descriptionSuggestSchema: z.ZodTypeAny                      // = z.object({}).optional()
  // routes.ts 新端点
  POST /api/books/:bookId/description-suggest  →  200 { description: string } | 404 | 502 { error }
  ```
- Produces（web）：`api.descriptionSuggest: (bookId: string) => req<{ description: string }>(`/api/books/${bookId}/description-suggest`, { method: 'POST', body: JSON.stringify({}) })`
- Consumes：chaptersRepo.listChapters（:151，chapter_no ASC）+ getVersion（:266）、booksRepo.listCharacters（:107）、mock 接缝 `meta: { step: 'summarize' }`（chapterNo 可选，types.ts 实测含 round?: number 不碍）、baseReq 参数面（routes.ts:562-570：temperature 0.3 / topP 0.9 / timeoutMs 180000 / maxOutputTokens=local.maxOutput，chapterNo 省略）。

**钉值：**
- 采样：每章 `head = content.slice(0, 800)`；`content.length > 800` 时再拼 `'……' + content.slice(-800)`；行格式 `【第${ch.chapterNo}章采样】${head}${tailPart}`；章节按 chapter_no 升序；累计样本长度（含行前缀）达 **24000** 即停止后续章（早章优先：设定/世界观密集区通常在前；最新进展由摘要槽 keep tail 保障）。跳过无 currentVersionId 或空 content 的章。
- slots（全部 volatile，按序 join）：`samples`（24000, keep 'head'）→ `summaries`（4000, **keep 'tail'**——升序列表尾部=最新章）→ `characters`（1500, keep 'head'）→ `task`（800, keep 'head'）；空内容槽剔除；totalBudget = `config.providers.local.contextWindow - config.providers.local.maxOutput - 500`（与 blueprint-suggest :558 同式）；assembleContext 装配，system 为空串（无 stable 槽）。
- summaries 槽内容格式（逐字钉死）：`summaries.map((s) => `[第${s.chapterNo}章摘要] ${s.summary}`).join('\n')`（与 renderSnapshotText 同前缀）。
- 人物名单：`renderPlannerCharacterBrief(booksRepo.listCharacters(db, bookId).map((c) => ({ name: c.name, baseSetting: c.baseSetting, state: null })))`——统一短行格式控预算（listCharacters 全量含离场：归纳世界观是全书视角，离场人物仍在设定内）。
- renderDescriptionSuggestTask 返回（逐字钉死，三行 join '\n'）：
  ```
  【任务】为《${args.bookTitle}》归纳世界观与剧情简介（后续 AI 续写将以此为背景参考）。
  【素材】见上文分段：章节首尾采样 / 逐章摘要 / 在册人物名单。
  【要求】用不超过 1500 字的简体中文纯文本，覆盖世界观设定、主要人物及其关系、截至最新章的主线进展与未决悬念；只输出简介正文本身，不要输出任何标题、编号、markdown、代码块或解释。
  ```
- LLM 调用：`state.plannerProvider ?? createRoleProvider(config, 'planner')`；请求参数面按 baseReq（:562-570），`meta: { step: 'summarize' as const }`（无 chapterNo）。
- normalizeDescriptionDraft（逐字钉死）：`raw.trim()` → 去首尾代码围栏（`/^```[a-zA-Z]*\s*/` 与 `/```\s*$/`）→ `trim()` → `slice(0, 1500)`。
- 端点语义：404 书不存在（沿 :147 先例）；parseBody 400；产物归一后为空串 → `502 { error: 'description suggest failed: empty output' }`（沿 refine 端点 502 外部契约先例）；成功 `200 { description }`；**任何路径不写库**（books.description 只能经 PUT /meta 落库）；响应不回传章节原文。
- 前端覆盖确认（方案钉死=window.confirm）：dirty 定义 `worldText.trim() !== '' && worldText !== (book?.description ?? '')`；dirty 时 `window.confirm('世界观编辑区已有未保存内容，AI 归纳将覆盖当前文本，确定继续？')` 为 false 直接 return。返回后 `setWorldText(r.description)`（可编辑预览=既有 worldText textarea），**不自动调 putBookMeta**，setMsg 引导用户点「保存设定」。

### Task C1（先红后绿）：server 数据面四小件
- [ ] C1.1 Modify `apps/server/test/refine.test.ts` 追加 normalizeDescriptionDraft 用例（先红）：纯文本透传；`'```text\n简介正文\n```'` → `'简介正文'`；前后空白剥离；1501 字输入 → 输出恰 1500 字；`'   \n```'` 类残围栏 → `''`；空串 → `''`。
- [ ] C1.2 Modify `apps/server/src/refine.ts` 追加 `export function normalizeDescriptionDraft(raw: string): string`（按钉值）。核对：C1.1 绿。
- [ ] C1.3 Modify `apps/server/src/db/repositories/continuity.ts` 追加 `export function listSummaries(db, bookId): Summary[]`：`SELECT * FROM chapter_summaries WHERE book_id = ? ORDER BY chapter_no ASC`，行映射复用 getRecentSummaries :43-48 同构。Modify `apps/server/test/db/repositories.test.ts` 追加用例（先红）：乱序 upsert 3 章摘要 → listSummaries 返回升序全量。核对：绿。
- [ ] C1.4 Modify `apps/server/src/prompts/render.ts`（renderPlannerCharacterBrief 之后）追加 renderDescriptionSuggestTask（按钉值三行）。Modify `apps/server/test/prompts/contract.test.ts` 追加用例（先红）：返回含 `【任务】为《测书》归纳世界观`、含 `不超过 1500 字`、不含 'GOAL:'。核对：绿。
- [ ] C1.5 Modify `apps/server/src/http/schemas.ts`（fusionGateAnalyzeSchema :364 之后）追加 `export const descriptionSuggestSchema = z.object({}).optional();`。核对：typecheck 过。

### Task C2：端点 + HTTP 测试
- [ ] C2.1 Create `apps/server/test/http/description-suggest.test.ts`（先红，沿 blueprint-suggest.test.ts harness 模式，plannerProvider = createMockProvider({ summarize: { text: '归纳出的简介正文' } })）：
  - 用例① 404：不存在书 id → 404。
  - 用例② 装配钉值：建书+导入 1 章原文（content 长度 2000，头部含 `采样头标`、中部 400 字填充、尾部含 `采样尾标`）+ upsert 1 章摘要（`归纳摘要标`）+ 建 1 人物（baseSetting `{"身份":"主角"}`）→ POST（body `{}`）→ 200 `{ description: '归纳出的简介正文' }`；plannerCalls[0].user `toContain('【第1章采样】')`、`toContain('采样头标')`、`toContain('采样尾标')`、`not.toContain(中部填充串)`、`toContain('[第1章摘要] 归纳摘要标')`、`toContain('【人物】')`、`toContain('【任务】为《')`；`meta.step === 'summarize'` 且无 chapterNo 键。
  - 用例③ 采样上限：建 40 章各 2000 字原文 → plannerCalls[0].user 长度 < 40000（24000 样本 + 摘要/任务余量），且样本含第 1 章采样行（升序早章优先）。
  - 用例④ 围栏剥离 + 1500 cap：mock text `'```markdown\n' + '简'.repeat(1600) + '\n```'` → description 长度恰 1500。
  - 用例⑤ 502：mock text `'   '` → 502 且 `error` 字段存在。
  - 用例⑥ 不写库：用例②请求后 `GET /api/books/:id` → description 仍为建书时值。
  - 用例⑦ 空 body 容忍：POST 不带 body → 200（schema optional）。
- [ ] C2.2 Modify `apps/server/src/http/routes.ts`：import 行补 `descriptionSuggestSchema`；`/blueprint-suggest/batch` 路由闭合之后插入新端点（实现按钉值：采样循环 + slots + assembleContext + complete + normalizeDescriptionDraft + 502/200）。核对：C2.1 全绿；既有 blueprint-suggest/blueprint-batch 用例无涟漪红。

### Task C3：前端按钮 + 确认门
- [ ] C3.1 Modify `apps/web/src/api/client.ts`（suggestBlueprint 定义之后）追加 descriptionSuggest（签名按 Produces）。
- [ ] C3.2 Modify `apps/web/src/pages/BookDetailPage.tsx`：
  - :370 附近追加 `const [describing, setDescribing] = useState(false);`
  - saveMeta 之前追加 suggestDescription（按钉值：dirty→confirm→api.descriptionSuggest→setWorldText(r.description)→setMsg('AI 归纳完成：已填入编辑区，请检查后点「保存设定」落库')；失败 `setMsg(\`AI 归纳失败：${apiErrorText(e)}\`)`；finally setDescribing(false)；全程不调 putBookMeta）。
  - 世界观面板保存设定按钮（:893-897）旁追加：`<Button variant="secondary" disabled={describing} onClick={() => void suggestDescription()}>AI 归纳</Button>`（同一 flex 容器内，保存设定在左）。
- [ ] C3.3 Modify `apps/web/src/pages/BookDetailPage.test.tsx` 追加用例（沿本文件 fetch mock + fireEvent 先例；worldview 门等 `screen.getByLabelText('世界观')`）：
  - 用例①：mock `'/description-suggest'` 返回 `{ description: '归纳文本甲' }`（初始 worldText 同步为 book.description，dirty=false）→ 点「AI 归纳」→ textarea value 变 `'归纳文本甲'`、消息含「保存设定」、**未发出** `/meta` PUT 请求。
  - 用例② dirty 确认放行：先 setInput 世界观 textarea 为 `'手写内容'`，`vi.spyOn(window, 'confirm').mockReturnValue(true)` → 点「AI 归纳」→ confirm 被调 1 次 → textarea 变 `'归纳文本甲'`。
  - 用例③ dirty 确认拦截：confirm mockReturnValue(false) → textarea 仍 `'手写内容'`、未发出 suggest 请求。核对：`pnpm --filter @inkforge/web test` 三用例绿、既有用例绿。

### Task C4：验收（卡 C 出口）
- [ ] C4.1 `pnpm --filter @inkforge/server test` + `pnpm --filter @inkforge/web test` 全绿；双 workspace typecheck 零错误。
- [ ] C4.2 预期外基线红 → 停下回报，不得擅自改断言。

---

## 派发表（串行 A→B→C，routes.ts 互斥自控）

| 卡 | 改动文件集（server / web / test） | 前置 | 限时窗 | 关键验收 |
|---|---|---|---|---|
| A 注入面扩容 | config.ts / continuity.ts / render.ts / routes.ts ＋ config.test.ts / contract.test.ts / blueprint-suggest.test.ts / repositories.test.ts | 无（先派） | hy4 至 2026-12-02 | A6 全绿：预算/方向/窗口/人物槽/task 三行 |
| B 蓝图校验门 | quality/blueprintGate.ts(Create) / routes.ts ＋ client.ts / BookDetailPage.tsx ＋ blueprint-gate.test.ts(Create) / blueprint-suggest.test.ts / BookDetailPage.test.tsx | **A 合入后再派** | hy4 至 2026-12-02 | B4 全绿：命中/不命中/阈值边界/离场提及/前端消息 |
| C AI 归纳世界观 | continuity.ts / refine.ts / render.ts / schemas.ts / routes.ts ＋ client.ts / BookDetailPage.tsx ＋ description-suggest.test.ts(Create) / refine.test.ts / repositories.test.ts / contract.test.ts / BookDetailPage.test.tsx | **B 合入后再派**（routes.ts 行号基线依赖 B 后状态） | hy4 至 2026-12-02 | C4 全绿：采样/预算/提示词/502/不写库/前端确认门 |

跨卡公共约束重申：回归基线只增不减（A2 config 钉值与 B2.1 夹具补人物是仅有的两处计划内基线更新）；无新依赖；不改正文管线；执行者只 commit 不 push；三卡均带「不连主库/输出禁引原文」双禁条款。

---

## 批次收口（主模型亲执，非卡）

1. **批次验收链**（三卡合入后，硬序）：lint（根 `pnpm lint`）→ typecheck 全 workspace → 全量测试（server/web/shared，基线只增不减）→ `pnpm build:web` → `pnpm audit --prod` 比对基线（零新增）→ 冒烟（dev 8787 health 200）→ secret 扫描净。
2. **GUI 黑盒**（web-gui-tester，目验前调 lessons；隔离测试书，**禁用《阿美》**）：B 的 warnings 消息展示点位 + C 的 AI 归纳按钮三态（干净直填/dirty 确认放行/取消不动）；提交信息注明「GUI 已验证」。
3. **code-review**（三提交合并基线，双轴 Standards/Spec）→ 修正 → 提交五步。
4. **发版**（owner 令 2026-11-30「任务完成后发版」）：push 积压提交（push 前远程核对 → push 后 ls-remote 复核）→ tag `v0.2.5` → push tag 触发 CI → run 全绿 → 安装包 digest 三方对拍 → Release 页 latest 确认 → 存证 `docs/release/0.2.5-release.md`。NSIS 模板快照检查：本批无新迁移/无新依赖，预期无同步项，仍须逐项过（migrations/依赖/dist 产物）。
5. owner 真实测试（批次收口一次做，11-24 令）：蓝图建议读数（第 7 章：剧情承接/人物对号/伏笔 ≤1-2 条）、AI 归纳世界观实测（dirty 确认+保存落库）、warnings 展示。

## 与初稿的差异清单（主模型复核修正，全部已实证）

1. **校验①算法重钉**：初稿左右双边界 `{2,3}` 正则在连续中文里提不出任何名字（「：张三调查旧宅」中 张三 后是 CJK，lookahead 必失败，B1.1 用例按其自家算法必挂）→ 改左边界 2 字滑窗；3 字名明确不支持（advisory gap）。
2. **B2.2 mock 补完整协议**：初稿只回 GOAL 一行 → parse 失败 502 走不到 gate；补 BEATS/HOOK/LANDING（expectsLanding=true 于无大纲卡书）。
3. **B2 伏笔夹具修正**：初稿第三条 `铜锁钥匙下落不明` 与蓝图文本 LCS=2（铜锁）<4 不命中 → 改 `铜锁线索指向旧宅暗门`（铜锁线索=4 命中）。
4. **B1.1 离场用例改名**：过客甲 → 孙二（过 不在姓表，孙 在）。
5. **行号校准**：无键断言 :353→:354；CharacterCard 含 aliases（0016 迁移）；refine.ts 无既有 normalize*（新增无冲突）；baseReq/expectsLanding 实测钉值补入。
6. **采纳初稿九条偏离**（伏笔 LCS≥4、条件式 warnings 键、getActiveCharacterBriefs 自包含 SQL、roster=在场名单、C 卡复用 renderPlannerCharacterBrief、采样封顶 24000、空产物 502、settingSummary 提取、PLANNER_HARD_RULES 不动）——复核全部认可，理由见初稿残留于 git 历史（本稿钉值自含，不依赖初稿）。
