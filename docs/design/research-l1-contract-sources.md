# L1 前置调研报告：契约层六源与钉版面盘点（2026-12-02）

> 主审代落盘（code-reader 无落盘工具，L-20261127-01 教训沿用）。执行卡=card-l1-contract-sources.md；主审已跑卡面四条验收命令，全部互证通过。前置报告=docs/design/research-det-gains.md（RD-1202）。

## 调研结论（R1-R5 各一段）

**R1 六源存储与加载**：description 存 `books.description`（设定集导入精炼产物，预算 20000），draft 走 worldview 独立槽；八维/词表/样本经 `style_profiles`（rules_json/samples_json/metrics_json）+ `book_style_profiles` 绑定表（dims_json 存 dimsSource）→ `loadStyleBundle`/`mergeStyleProfiles` 合并 → assembler 槽；词表是文件非库表（env > dataDir > ~/.inkforge 迁移 > 仓库默认）；fewShot 源为 `style_profiles.samples_json`，受 `books.style_fewshot_on` 逐书开关（绑定置 1 先例在 books.ts:122）；voiceRefMetrics 非存储术语，是管线内运行时变量（continue=前文 metrics、generate=主档案 metrics_json）；styleRules 源为 `style_profiles.rules_json`，蒸馏管线产出。

**R2 门参数面**：style_drift 相对偏差阈值 0.4、replay 0.35、tail_replay 0.20、density 6.0/千字、shrinkGuard 85%、字数带 ±20% 全部硬编码在 l0.ts/metrics.ts/chapter.ts；gate 判定阈值 scoreThreshold/minGain/maxRounds 来自 config（scoreThreshold 可被 app_meta 每书覆盖）；字数带分档表是 config.ts:111-161 三组预算常量，`pickBudgetProfile` 已接线（唯一调用点 l1.ts:29，Qc 侧），draft 侧**未接线**（chapter.ts:310 直接硬取 `config.budgets.draft`）。

**R3 run 钉版面**：runs/run_steps/chapter_versions 列清单齐备；contract hash 最佳挂点是 `chapter_versions.prompt_hash`（chapter.ts:349/:497 两处写点，sha256(system+\0+user)），runs 表无 hash 列；gen_gate 指纹=InjectionFace 七键固定键序 JSON 的 sha256，存 `books.gen_gate_json`，GET fusion-gate 时比对、confirm 时陈旧即 409。

**R4 worldview 摘要化素材**：worldview 链=设定集导入 `refineForDescription`（纯文本压行精炼）→ `createBook`/`updateBookMeta` 落 `books.description` → chapter.ts:298 worldview 槽；既有摘要基建可复用者：refine.ts 的 LLM map-reduce 精炼（refineDescriptionWithLlm）、renderDescriptionSuggestTask 的世界观归纳任务（routes.ts:525，1500 字简介直出）、plot/spectrum 档案的「行协议蒸馏→structure_json」范式。

**R5 迁移与测试惯例**：迁移=纯 SQL 文件、文件名前缀=user_version、单事务顺序执行、无 down 脚本（回滚写注释手工执行）、幂等靠 `CREATE TABLE IF NOT EXISTS`/`IF NOT EXISTS` 或注释声明「vN 不回退旧代码零影响」；测试钉值惯例=`expect(user_version).toBe(17)`+旧库回拨重迁；最近建表先例=0015 gen_gate（ADD COLUMN 一行式）或 0012 plot_profiles（建表+绑列），0017 为 DROP COLUMN 最简样板。

## 分节证据

### R1-1 description
- `apps/server/src/db/migrations/0001_core.sql:2` — `books(id, title, description TEXT NOT NULL DEFAULT '', ...)`；另有 0005 加 `outline` 列。
- 写入方 1：`apps/server/src/http/routes.ts:289` — `booksRepo.createBook(db, { title, description: d.description, outline: d.outline, characters })`（settings-import/apply）。
- 写入方 2：`apps/server/src/db/repositories/books.ts:296` — `UPDATE books SET title=?, description=?, outline=?...`（updateBookMeta，PUT /api/books/:id/meta）。
- 精炼：`apps/server/src/settings-import.ts:12` — `const DESCRIPTION_BUDGET = 20000;`；`:861` `const description = refineForDescription(raw);`；`apps/server/src/refine.ts:53` `refineDescriptionWithLlm`（LLM map-reduce，超预算分块）。
- 读取注入：`apps/server/src/pipeline/chapter.ts:298` — `worldview: book.description`（draft worldview 槽，独立槽非挤入 task）；planner 侧 `routes.ts:620/:725/:785` worldview 独立槽。
- 数据形态：纯文本字符串，assembler head 截断（`assembler.ts:85` budgetChars=budgets.worldview=20000，config.ts:114）。

### R1-2 八维（styleDims）
- 存储：`0001_core.sql:40-44` `style_profiles(... rules_json, samples_json, metrics_json)`；`0010_book_style_profiles.sql:4-11` `book_style_profiles(book_id, profile_id, is_primary, dims_json)` — dims_json 即 dimsSource 真值源；`0011` weights_json 已被 `0017` 删除。
- 绑定写入：`apps/server/src/http/routes.ts:1069` — `setBookStyleBinding(db, bookId, { primaryProfileId, auxProfileIds, dimsSource }, JSON.stringify(bundle))`；zod 校验 `apps/server/src/http/schemas.ts:119-123`（dimsSource 键 ∈ 六维、值 ∈ 主∪辅∪哨兵）。
- 合并链：`apps/server/src/style/merge.ts:168` `loadStyleBundle` → `:178` `mergeStyleProfiles(bundle, chapterNo)` → chapter.ts:263-266 取 merged.dims/axes → `chapter.ts:270` `renderStyleDimsBlock(...)` → `assembler.ts:90-92` styleDims 槽（stable，1600）。渲染函数：`apps/server/src/style/inject.ts:65` `renderStyleDimsBlock`（六轴 <40/>60 才注入 AXIS_GUIDES 语义句）。
- 蒸馏生产方：`apps/server/src/http/routes.ts:1192` `POST /api/style-profiles/distill`（distill_jobs 异步）→ `style/distill.ts` 产 rules_json（含 dims/axes/terms/freqTerms）/samples_json/metrics_json。

### R1-3 词表（landing words）
- 加载器：`apps/server/src/quality/landing-words.ts:19` `landingWordsUserPath`（env `INKFORGE_LANDING_WORDS_USER_PATH` 优先，兜底 `dataDir/landing-words.txt`；`:32` 旧 `~/.inkforge` 只拷不删迁移）；`:101` `resolveLandingWordsPath` 三级：用户文件 > `INKFORGE_LANDING_WORDS_PATH` env > 仓库默认 `config/quality/landing-words.default.txt`。注：`%APPDATA%` 非本仓代码，由「装机壳注入 env」实现（landing-words.ts:16 注释）。
- 解析产物：`landing-words.ts:7-11` — `ParsedLandingWords { h: string[]; l: string[]; sections: string[] }`；`[X]` 节头切换，仅 `[H]`/`[L]` 入池，未知节（如 [调情]）识别但不入池。
- 条数：默认词表 `apps/server/config/quality/landing-words.default.txt` 共 9 个非空行（含节头行，正文零摘录）；套话表 cliches.default.txt 9 行。
- 注入消费：`chapter.ts:141` `loadLandingWords` → `render.ts:208` `renderTaskSummaryBlock` 的【显性词参考】池（`render.ts:202` `LANDING_POOL_BUDGET_CHARS = 300`，H∪L/L 选池贪心）+ L0 侧 `l0.ts:259-303`（beat_coverage AND 层 wordHit、word_density ≥6.0/千字）。改动经 PUT 用户词表文件后下一 run 生效（landing-words.ts:99 注释）。

### R1-4 fewShot
- 数据源：`style_profiles.samples_json`（0001:43）经 merged.samples（merge.ts:14 席位配额 SAMPLE_QUOTA(3) 最大余数法）。
- 注入：`chapter.ts:272-275` — `book.styleFewshotOn && styleSamples.length > 0 ? renderStyleBlock('', styleSamples, budgets.fewShot, styleTerms)` → fewShot 槽（volatile，5000，config.ts:124 注释「席位 3→6×窗口 800」）。
- 「绑定数置 1」先例：`apps/server/src/db/repositories/books.ts:122/:146` — `DEC-2026-1122-03③：绑定/重绑置 1、解绑置 0（列 DEFAULT 0 不动，默认开由绑定路径写入）`，即 `books.style_fewshot_on`（0007 迁移）。
- FEWSHOT_GUARD_TEXT：`chapter.ts:98` 模块级常量（「不得复用其中连续 15 字以上原文」），draft 侧 task 尾拼接（:308）、rewrite 侧 fewShotGuard（:425），与 l0 plagiarism ≥15 字闸门（l0.ts:140）配套。

### R1-5 voiceRefMetrics
- 非存储术语（词法上仅管线内变量）。生产：`chapter.ts:185` — `const voiceRefMetrics = runMode === 'continue' && prevTexts.length > 0 ? computeStyleMetrics(prevTexts.join('\n')) : boundProfileMetrics;`；boundProfileMetrics 来自 `merged.primaryMetricsJson` 或 `style_profiles.metrics_json`（:170-183）。polish.ts:34-60 同款逻辑第二实现。
- 消费：`chapter.ts:381` 传入 `runL0Checks` → `l0.ts:321-325` style_drift 检查（`driftOverBandItems`，metrics.ts:38 相对偏差 >0.4 计超带项，softMajor 计数非硬门）。
- 载体即 `StyleMetrics`（l0.ts:13-18：medianSentenceLen/p90SentenceLen/dialogueRatio/uniqueCharRatio）持久化于 `style_profiles.metrics_json`。

### R1-6 styleRules
- 来源表：`style_profiles.rules_json`（0001:43），distill 管线产出（routes.ts:1192/:1243）。
- 合并：merge.ts:11-13（主原样全量、辅逐行判重，RULES_TOTAL_BUDGET=800）→ merged.rulesText → `chapter.ts:259` styleRulesText → `assembler.ts:93-95` styleRules 槽（stable，1000）。
- 条目形态：rules_json 内 `{ rulesText, dims, axes, terms, freqTerms }`（merge.ts:115-122 contentFromProfileRow）。增删改入口：`POST /api/style-profiles`（routes.ts:1243）、`POST /api/style-profiles/:id/redistill`（:1226，原文留存于 `style_sources` 表 0008）、绑定 `PUT /api/books/:id/style-binding`（:1049）。

### R2 门参数面
- 档位表：`config.ts:111-126` BUDGETS_DRAFT、`:128-142` BUDGETS_DRAFT_8K、`:144-161` qc/rewrite/planner/outline。`config.ts:163-165` — `pickBudgetProfile(contextWindow) => contextWindow <= 8192 ? 'draft8k' : 'draft'`。
- pickBudgetProfile 接线定谳：全仓仅 `quality/l1.ts:29` 调用（QC 槽预算）；draft 侧 `chapter.ts:310/:449` 直接 `config.budgets.draft` / `config.budgets.rewrite`，**未走 pickBudgetProfile**（疑点成立：draft/rewrite 档位实际不随 contextWindow 切换）。
- 硬编码门参数逐一：
  - style_drift 阈值 0.4：`style/metrics.ts:38`。
  - cliche 敏感度：正则表文件 `cliches.default.txt`（9 行，`!` 前缀=建议级，l0.ts:44-45），无数值敏感度参数。
  - beat_coverage：关键词逐一在场 AND（l0.ts:269-279）；mandate 无关键词最小牙=≥1 H 词或 ≥2 L 词（l0.ts:273）。
  - 字数带：length ±20%（l0.ts:191-192）；rewrite 文案 0.9-1.1/上限 1.2（chapter.ts:428）；draft 低带扩写 80%（chapter.ts:335）；finalize 带内 ±20%（chapter.ts:512）。
  - shrinkGuard 85%：`chapter.ts:384`（minCharsFloor=draftCharCount*0.85）与 `:423`（文案同值）。
  - replay 0.35 / tail_replay 0.20 / echo n=20 零容忍 / intra_echo / plagiarism 15 字 / density 6.0：l0.ts:231/:235/:241/:249/:140/:300。
  - gate 判定：`quality/gate.ts:32-80` — scoreThreshold/minGain/maxRounds 由 cfg 传入（chapter.ts:401：scoreThreshold 可经 `readScoreThreshold(db)` 每书覆盖（app_meta，chapter.ts:147），minGain/maxRounds 来自 config.ts:216）。

### R3 run 钉版面
- 列清单：`0002_runs.sql:1-10` runs（id/book_id/mode/status/chapter_scope_json/skip_failures/salvage_partial/max_rounds/时间戳/error）；`:11-21` run_steps（run_id/chapter_id/step/attempt/status/lease/output_version_id/output_json）；`0001_core.sql:16-24` chapter_versions（kind/content/word_count/run_id/**prompt_hash**/model/params_json/style_sample_ids_json）。
- 链路：routes.ts:913 `POST /api/runs` → runsRepo.createRun → worker 队列（worker/loop.ts）→ `chapter.ts:125` runChapterPipeline → `chapter.ts:344-353`/`:492-501` appendChapterVersion 写 promptHash。
- prompt_hash 写点：`chapter.ts:349` — `promptHash: hashPrompt(draftAssembled.system, draftAssembled.user)`；`:497` 同式（rewrite）。定义：`llm/hash.ts:4-6` sha256(system+\0+user)。
- contract hash 候选点位：a) prompt_hash 已天然涵盖全部注入面（六源变动即变 hash），但按版本粒度、不可 book 级预查；b) runs 表加列（类比 0005 runs.kind ADD COLUMN 先例）；c) 沿 gen_gate_json 先例在 books 加 contract_hash 列。
- gen_gate 指纹：`0015_gen_gate.sql:1` — `ALTER TABLE books ADD COLUMN gen_gate_json TEXT;`（存 `{fingerprint, suppressed, updatedAt}`）。算法：`fusion/fingerprint.ts:21-23` — `sha256(JSON.stringify(face))`，face 七键（description/styleBinding/styleFewshotOn/styleSnapshotJson/plot/spectrum/imitationProfileId；mandate 与词表明确不入指纹，:7）。校验时机：`routes.ts:1546-1551` GET fusion-gate 指纹相等即 pass 直通；`routes.ts:1625-1627` confirm 时 clientFingerprint !== 当前重算值 → `409 stale-fingerprint`。

### R4 worldview 摘要化素材
- 注入链：设定集导入（routes.ts:270 apply → settings-import.ts:861 refineForDescription → createBook）→ 手工改 `updateBookMeta`（books.ts:282）→ AI 归纳 `POST /api/books/:id/description-suggest`（routes.ts:525-578，normalizeDescriptionDraft 落库走 PUT meta）→ draft worldview 槽（chapter.ts:298）。
- 可复用机制：
  - LLM map-reduce 精炼：`refine.ts:53` refineDescriptionWithLlm（超预算/小窗自动分块）。
  - 世界观归纳任务协议：`render.ts:79-85` renderDescriptionSuggestTask（素材分段注入+1500 字上限任务行）。
  - 行协议蒸馏范式：plot_profiles/spectrum_profiles（0012/0013，`structure_json string[]` 5-10 条/3-8 条）——「长文 → 蒸馏为条目数组落档案表 + 书级绑定列」的完整先例，含 `PUT .../save` 确认入库、bind/unbind、fusion gate 指纹联动（face 含 plot/spectrum/imitation 三键）。
  - 剧情档案蒸馏：`plot.ts`/`db/repositories/plot.ts`；人物光谱：`spectrum.ts`。

### R5 迁移与测试惯例
- 迁移执行器：`db/migrate.ts:11-27` — readdir 排序、`version > user_version` 才执行、单事务 exec+`pragma user_version = N`。无 down 文件机制。
- 0017 全文结构（6 行）：头注释（决策依据+回滚 SQL 写在注释里「user_version 不回退」）+ 单条 `ALTER TABLE book_style_profiles DROP COLUMN weights_json;`。
- 幂等手法两派：建表派 `CREATE TABLE IF NOT EXISTS`（0001/0002/0008/0010/0012/0013）+ `INSERT OR IGNORE` 回填（0010:15-16）；改列派无 SQL 级幂等、靠「vN 旧库升级」测试覆盖（migrate.test.ts:49 注释明言）。
- 迁移测试：`apps/server/test/db/migrate.test.ts`，钉值惯例 `expect(db.pragma('user_version',{simple:true})).toBe(17)`（:33/:91/:103/:141/:167/:208）；旧库模拟=迁移后 DROP 增量物+造数据+`pragma user_version = N` 回拨+重迁+数据 intact 断言（:48-93 v2、:150-185 v9 绑定回填、:187-221 0011+0017 串联）。跑法：vitest（仓内 `npx vitest run apps/server/test/db/migrate.test.ts`）。
- 可抄最小样板：新建表+书级绑定列=0012_plot_profiles.sql（9 行：CREATE TABLE IF NOT EXISTS + ALTER TABLE books ADD COLUMN + 注释回滚路径）；纯加列=0015（1 行 SQL+注释）；删列=0017。

## 未找到项与已试搜索词

- `nudgeWeights`：全仓零命中（仅 splits 作为 mapLegacyDimSource 内部概念在 books.ts:140 注释提及）。已试：`nudgeWeights|dimsSource|splits`。
- `%APPDATA%` 词表位置：仓内代码无此字符串，装机壳注入 env（INKFORGE_LANDING_WORDS_USER_PATH）实现，desktop 壳代码未查（超卡范围）。已试：`APPDATA`（词表相关文件内）。
- 词表精确条数（H/L 各池条目数）：受只读约束仅统计非空行数（9 行含节头），未逐条数词。已试：grep 计数 `^\S`。
- 独立的「styleRules 每书增删 API」：规则条目只能经蒸馏/重蒸馏流程改（redistill），无逐条 CRUD 端点。

## 验收命令复核指引（主审已跑，全部互证）

- `grep -rniE "voiceRefMetrics|voice_ref" apps/server/src apps/web/src --include="*.ts" -l`：应命中 chapter.ts/polish.ts/l0.ts（web 侧预计无命中，与报告 R1-5 一致）。
- `grep -rn "pickBudgetProfile" apps/server/src --include="*.ts"`：应仅命中 config.ts:163 与 l1.ts:3/:29，佐证 R2「draft 侧未接线」定谳。
- `ls apps/server/src/db/migrations/`：最新号 0017_drop_style_weights.sql，与 R5 一致；迁移测试钉值 17。
- `grep -n "prompt_hash" apps/server/src/pipeline/chapter.ts`：应命中 :349/:497 两个写点（promptHash 键名形式）。
