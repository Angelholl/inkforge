# 实现计划：续写质量修复批（D 续写风格锚 + C 门锚治理 + E 止损 + 供给面回填 + 双模型对评）

**目标：** 治理取证报告三大根因中的门与锚错位（T3）与声线供给过薄（T2），并补齐 T1 的量化档实测证据——① stitch/expand 裸回灌回路补浓缩风格块（D）；② beat_coverage 落点级逐词核验、quote 幻觉归一化核验、人物真值源缺失降级（C）；③ rewrite 轮尽不达线降档入库打标记 + 堵死章不续跑后续章（E）；④ 存量 ch1-6 摘要/状态回填（恢复 continuity 槽与真值源数据面）；⑤ draft prevTail 1500→4000 对齐 planner；⑥ 同章 A/B 双量化档对评产出五维读数+QC+tok/s（不改默认，呈报 owner）。执行模型保持 iq3_s 不换（owner 2026-12-01 拍板）。

**架构：** 代码批沿既有章管线三层落地——quality 层（l0/l1/gate）、prompt 装配层（render）、管线收口层（chapter/queue）。新检查语义全部走既有 L0Report.checks / L1Report / GateDecision 形态扩容；降档标记走版本 params_json（chaptersRepo.setVersionParams 既有 merge-patch，chapters.ts:238-241），零 schema 迁移。回填走 summarize.ts 既有 generateSummarize+commitSummarize 组合壳（零改动复用）。对评为纯 runbook+测量脚本，零 src 改动。

**规格：** 本计划自含（锚点+数值齐全）。输入材料：`docs/design/research-continuation-quality-samples.md`（取证：五维读数/QC 三轮链/人物卡空壳/prevTail 1500 现状）、`docs/design/research-continuation-pipeline.md`（装配链+旋钮清单，关键断言已经 decision-critic 抽查复核）。

## 全局约束

- **测试基线只增不减：** 开工前跑 `pnpm -C apps/server exec vitest run` 记录用例总数 B0；每卡合入后总数 ≥ B0 + 该卡新增用例数。既有断言改动仅限本计划列明的钉值迁移（E 语义迁移面/beat 关键词 AND/降级/config 钉值），不得删除用例。web/shared 零改动。
- **DEC-2026-1201-01 在飞窗口：** 该裁决执行通道条款「Task-01/10 run 在飞期间禁改 apps/server/src」。本批全部 src 卡（Card-01..04）开工前必须核验无在飞 run：`curl -s http://127.0.0.1:8787/api/runs` 无 `status:"running"`；在飞 → 停手等待。Card-05 本身在飞 run，与代码卡时间互斥（代码卡全部合入收工后才开跑）。
- **提交：** Conventional 前缀 + 中文描述；执行者只 commit 不 push。
- **敏感纪律：《阿美》为 H 书**：本计划、卡面、测试夹具、提交信息、对评报告一律只写数字与锚点，禁引正文句子；测试正文沿用 `apps/server/test/quality/fixtures.ts` 的 `pseudoDraft(len, tag)` 中性夹具；对评报告全篇骨架化（同取证报告口径）。
- **测试命令统一** `pnpm -C apps/server exec vitest run <相对 test 的路径>`；全量 `pnpm -C apps/server exec vitest run`。
- **行号口径：** 全文 `文件:行号` 为 2026-12-01 调研快照（HEAD 未含本批改动）；执行时以锚点符号（函数名/常量名/断言文本）定位为准，行号漂移 ≠ 偏离。
- **并行互斥：** 同工作树并行卡改动文件集（含测试文件）必须互斥。本批依赖图已按文件串行化（见下）；Card-01 与 Card-02 有共享的管线测试迁移面（chapter.test.ts / e2e / termination），故**合入窗口强制串行 Card-01 → Card-02**（Card-02 合入前 rebase + 扫雷一次到位）；Card-03/Card-04 文件集完全独立可并行。

## 任务依赖图

```
Card-01（D+E：render.ts / chapter.ts / queue.ts）──→ Card-02（C：quality/*.ts，rebase 扫雷）──→ Card-05（EV 对评 runbook）
Card-03（CFG：config.ts + config.test.ts）────────┘ 文件互斥，随时并行（建议随 Card-01 同期）
Card-04（BF：新增 backfill-summaries.ts + 测试）──┘ 开发随时；真实回填执行排在 Card-01..03 全部合入后、Card-05 开跑前
（Card-01..03 合入 + Card-04 真实回填完成）→ Card-05 开跑（对评要吃 D 风格锚 + 回填后 continuity 槽的产物）
```

**文件集互斥矩阵：**

| 卡 | src 文件 | test 文件 | 其他 |
|---|---|---|---|
| Card-01 | prompts/render.ts、pipeline/chapter.ts、worker/queue.ts | test/prompts/contract.test.ts、test/pipeline/chapter.test.ts、test/pipeline/continue.test.ts、test/phaseB/termination.test.ts、test/e2e/phaseA.mock.e2e.test.ts、test/e2e/phaseB.batch20.e2e.test.ts、test/pipeline/summarize-commit.test.ts、test/worker/queue.test.ts | — |
| Card-02 | quality/l0.ts、quality/l1.ts、quality/gate.ts | test/quality/l0.test.ts、test/quality/l1.test.ts、test/quality/gate.test.ts（+合入期管线测试扫雷迁移，须在 Card-01 合入后） | — |
| Card-03 | config.ts | test/config.test.ts | — |
| Card-04 | （新增）pipeline/backfill-summaries.ts | （新增）test/pipeline/backfill-summaries.test.ts | scripts 无 |
| Card-05 | 无 | 无 | 新增 scripts/eval/continuation-ab.mjs + docs/design 报告 |

---

## Card-01 [D+E] 续写回路风格锚 + 门收口止损（第一批主卡）

### Task-1A [D] stitch/expand 注入浓缩风格块

**文件：**
- Modify `apps/server/src/prompts/render.ts:122-140`（renderStitchContinuation / renderExpandContinuation 增可选参）、`:140` 后（新增 renderContinuationStyleBlock）
- Modify `apps/server/src/pipeline/chapter.ts:15`（import 列表）、`:249` 后（块构建）、`:302`、`:310`、`:456`（三处调用点）
- Test Modify `apps/server/test/prompts/contract.test.ts`（新 describe）、`apps/server/test/pipeline/chapter.test.ts:197` 场景扩展

**接口（签名精确）：**
```ts
/** 续写段浓缩风格块（续写质量批 D）：只带规则/词表行——禁带 fewShot 样本、七维画像文本、任何原文片段
 *  （plagiarism 15 字闸门防误触，取证样本口径）。块形钉死：
 *  【文风锚定】\n<rulesText 前 3 非空行原样整行>\n· 尺度：<scaleDimText>（非空才产）\n【高频词提醒】\n· <term>：<note>（前 5 条，300 字贪心，同 renderTaskSummaryBlock :182-189 手法）
 *  输入全空 → ''（调用方不拼块，零污染）。 */
export function renderContinuationStyleBlock(input: { styleRulesText?: string; freqTerms?: StyleTermDto[]; scaleDimText?: string }): string;

export function renderStitchContinuation(writtenSoFar: string, styleBlock?: string): string;
export function renderExpandContinuation(writtenSoFar: string, deficitChars: number, styleBlock?: string): string;
```
- styleBlock 非空串时插入位置钉死：**首行指令之后、【已写正文】行之前**（保 contract.test.ts:300-308 既有钉：`split('\n')[0]` 首行、两标记相对次序均不动）。
- styleBlock 为 `undefined` 或 `''` 时输出与现签名**逐字节一致**（向后兼容钉）。
- 调用点三处全部传入同一 `contStyleBlock`（draft stitch :302、draft expand :310、rewrite stitch :456——runStitchLoop 对 draft/rewrite 双链共用，报告 §2.6）。generate 模式同样生效（块内容来自绑定档案，与模式无关，无条件注入）。

**步骤：**
- [ ] render.ts :140（renderExpandContinuation 结束）后新增 `renderContinuationStyleBlock`，切行/贪心手法逐字复用 renderTaskSummaryBlock 内部逻辑（:159 ironRules 前 3 非空行、:160 尺度行、:181-189 高频词前 5 条 + LANDING_POOL_BUDGET_CHARS 贪心），不重构既有函数（其形态被 contract 钉死，零风险面）。核对：`grep -n "renderContinuationStyleBlock" apps/server/src/prompts/render.ts` 恰 1 处定义。
- [ ] render.ts :123-130 renderStitchContinuation 加第二可选参，行数组变 `[ '从断点直接续写正文，禁止重复已写内容、禁止总结。', ...(styleBlock ? [styleBlock] : []), '【已写正文】', writtenSoFar, '【从断点继续】' ]`；:133-140 renderExpandContinuation 同构（styleBlock 插首行后）。核对：`vitest run test/prompts/contract.test.ts` 既有用例全绿（1 参调用零变化）。
- [ ] contract.test.ts 新 describe `'renderContinuationStyleBlock + 续写风格锚（续写质量批 D）'` 五用例：① `renderStitchContinuation('甲乙')`、`renderExpandContinuation('甲乙', 900)` 输出与既有钉逐字节一致（回归钉：可选参缺省=行为不变）；② 带 block 调用：块整体位于首行之后、`indexOf('【已写正文】')` 之前；③ 块形齐备：3 规则行原样在场 + 尺度行 + `【高频词提醒】` + 2 条词行；④ 三输入全空 → `''` 且 stitch 输出不含 `【文风锚定】`；⑤ 块内不含 `'范例'` 字样（无样本入口守卫——签名只收 rules/freqTerms/scale 三输入，类型层面杜绝原文片段）。核对：`vitest run test/prompts/contract.test.ts` 全绿且用例数增加。
- [ ] chapter.ts :15 import 追加 `renderContinuationStyleBlock`；styleVars 装载段（:232-249 区域）末尾加 `const contStyleBlock = renderContinuationStyleBlock({ styleRulesText, freqTerms: styleFreqTerms, scaleDimText: styleDims?.['尺度'] });`。
- [ ] chapter.ts 三处调用点：:302 `(written) => draftComplete(renderStitchContinuation(written, contStyleBlock))`；:310 `draftComplete(renderExpandContinuation(draftText, targetChars - countChars(draftText), contStyleBlock))`；:456 `(written) => rewriteComplete(renderStitchContinuation(written, contStyleBlock))`。
- [ ] chapter.test.ts :197 既有 stitch 场景（mock `draft.sequence=[{finishReason:'length'},{end_turn}]`）扩展：draft provider 用捕获 wrapper（照 l1.test.ts:58-60 手法）收集每次调用 `req.user`，断言第二次调用 user 含 `'【文风锚定】'` 且含 `'从断点直接续写'`。核对：`vitest run test/pipeline/chapter.test.ts` 全绿。
- [ ] 定向回归：`vitest run test/pipeline/continue.test.ts test/pipeline/stitch.test.ts test/prompts/contract.test.ts` 全绿。
- [ ] 全量：`vitest run` 绿且总数 ≥ B0 + 6。

### Task-1B [E] 降档入库止损 + 堵死不续跑防护

**文件：**
- Modify `apps/server/src/pipeline/chapter.ts:34-38`（RunOutcome）、`:340-341`（finalOutcome → degraded）、`:377-381`（gate 收口）、`:494-498`（summarize 容错语义迁移）、`:499`（finalize 调用）、`:519-546`（finalize 定义）
- Modify `apps/server/src/worker/queue.ts:59-99`（章循环堵死防护）
- Test Modify `apps/server/test/pipeline/chapter.test.ts`、`test/phaseB/termination.test.ts`、`test/e2e/phaseA.mock.e2e.test.ts`、`test/e2e/phaseB.batch20.e2e.test.ts`、`test/pipeline/summarize-commit.test.ts`、`test/worker/queue.test.ts`（迁移清单见步骤 6）

**接口（语义精确）：**
- gate 收口（chapter.ts :378-381 现状 `gate.action === 'needs_human' → finalOutcome='needs_human'`）改为：`degraded = { reason: 'gate_needs_human', reasons: gate.reasons, overall: l1.overall, roundsUsed: rounds, ts: now() }; break;`——**轮尽与无改善即停（gate.ts:50-56 ⑤'）两条路都汇入此处，一律降档**，不再产生 needs_human 章状态。
- finalize（:519-546）：删 `outcome` 参数；章状态恒 `'done'`（:540）；`setCurrentVersion` 之后 `if (degraded) chaptersRepo.setVersionParams(db, best.id, { degraded });`（params merge-patch，与 :374 overall 写入同函数族，零 schema 迁移）。RunOutcome 增可选字段：
```ts
export interface RunOutcome {
  status: 'done' | 'needs_human' | 'failed';
  finalVersionId?: string;
  rounds: number;
  /** E 止损降档标记：gate 收口 needs_human 时非空（章照常入库，状态 done，标记在入库版 params.degraded） */
  degraded?: { reason: string; reasons: string[]; overall: number | null; roundsUsed: number; ts: string };
}
```
- summarize 容错保持 D3 语义（termination.test:73「needs_human 终态也必须落 summarize 与摘要」的人口平移到降档章）：:494-498 `if (finalOutcome === 'done') throw e;` → `if (!degraded) throw e;`（降档章 summarize 失败仍吞掉、照常 finalize）。
- queue.ts 堵死防护（owner 拍板「堵死时不续跑后续章」）：
  - :85 改 `const outcome = await runChapterPipeline(...)`；成功返回后（:97 paused 检查之前）插入：
    ```ts
    const chRow = getChapter(db, run.bookId, no)!;
    if (outcome.status === 'needs_human' || chRow.status === 'needs_human') {
      updateRunStatus(db, runId, 'failed', { endedAt: new Date().toISOString(), error: `章 ${no} 堵死（needs_human），停止续跑后续章` });
      return;
    }
    ```
    （E 后管线不再产 needs_human，此判为纵深防御；真实堵死路径=catch。）
  - :89-95 catch 路径：`skipFailures` continue 分支**删除**，改为 `setChapterStatus(needs_human)` 后恒 `updateRunStatus(failed, error: \`章 ${no} 异常堵死：${msg}\`) + return`。`run.skipFailures` 字段保留不删（DB/GUI 兼容），注释注明「E 防护：堵死一律停，skipFailures 不再消费（owner 2026-12-01 拍板）」。
  - :63-79 polish 分支 catch 同构处理（:70 setChapterStatus 后同样恒 failed+return）。

**步骤：**
- [ ] chapter.ts :34-38 RunOutcome 加 `degraded?` 字段（如上类型，逐字段）。
- [ ] chapter.ts :340-341 `let finalOutcome: 'done' | 'needs_human' = 'done';` 删除，替换为 `let degraded: RunOutcome['degraded'] = null;`；:378-381 gate 分支改 degraded 赋值 + break（reasons 透传 gate.reasons 原文）；:494-498 容错判改 `if (!degraded) throw e;`；:499 `return finalize(db, chapter.id, best, args, emit, degraded);`。
- [ ] chapter.ts :519-546 finalize：签名改 `(db, chapterId, best, args, emit, degraded?: RunOutcome['degraded'])`；:528-535 finalize 步幂等逻辑不动；:537 setCurrentVersion 后加 `if (degraded) chaptersRepo.setVersionParams(db, best.id, { degraded });`；:540 恒 `chaptersRepo.setChapterStatus(db, chapterId, 'done');`；:542-545 返回 `{ status: 'done', finalVersionId: best.id, rounds, ...(degraded ? { degraded } : {}) }`。核对：`vitest run test/pipeline/chapter.test.ts`——此时既有 needs_human 断言批量红，属预期，进入步骤 4。
- [ ] 迁移清单（每处断言按新语义迁移并注明 `E 止损语义迁移`，不得删用例）：
  - `test/pipeline/chapter.test.ts:137`（场景三）`:153` `:155` `:157`：outcome `done`、章状态 `done`、版本 `params.degraded.reasons` 非空、步骤序不变（`['draft','qc','rewrite','qc','summarize','finalize']`）、summarize 步仍 done（D3 平移）；
  - `:388` `:688` `:706` `:721`（gain -28.6% 无改善停）`:736` `:743`（幂等重入）`:821`：同上口径；
  - `test/phaseB/termination.test.ts:55-117`（never-pass / never-pass2 / D3）：outcome done + `params.degraded` + summarize/finalize 指针断言保留；
  - `test/e2e/phaseA.mock.e2e.test.ts:82-94`：章状态 `done` + `params.degraded`；
  - `test/e2e/phaseB.batch20.e2e.test.ts:88`：同上；
  - `test/pipeline/summarize-commit.test.ts:210` `:282`（needs_human 吞掉照常 finalize）：入参路径改为降档章（构造恒 blocker mock），断言语义不变（吞 summarize 失败 + finalize 指针在）。
  - `test/quality/gate.test.ts` 零改动（E 改管线收口，decideGate 本体不动，:21/:55/:71 应保持绿）。
- [ ] queue.test.ts：`:93` 场景二迁移——ch2 draft 注入 http_500、`skipFailures=1` → 断言改 **run `failed`、ch2 状态 needs_human、ch3 无 step 行**（堵死防护生效，注释注明 owner 拍板语义变化）；新增用例①恒 blocker 章（mock qc 恒 blocker）：ch2 `done` + `params.degraded` 非空 + **ch3 照常 done**（降档不堵后续章）；新增用例②ch2 draft 异常 + `skipFailures=0`：run failed、ch3 无 step（与旧行为一致，回归钉）。核对：`vitest run test/worker/queue.test.ts` 全绿。
- [ ] queue.ts 实装（步骤接口原文）；核对 `grep -n skipFailures apps/server/src/worker/queue.ts` 仅余解构与注释，无 continue 消费点。
- [ ] 定向回归：`vitest run test/pipeline/chapter.test.ts test/phaseB/termination.test.ts test/worker/queue.test.ts test/pipeline/summarize-commit.test.ts test/e2e/phaseA.mock.e2e.test.ts test/e2e/phaseB.batch20.e2e.test.ts` 全绿。
- [ ] 全量：`vitest run` 绿且总数 ≥ B0 + 8（Task-1A+1B 合计新增）。

---

## Card-02 [C] 门锚治理三件套（l0 / l1 / gate）

**依赖：** Card-01 合入后开工（共享管线测试迁移面，rebase 后扫雷一次到位）。开发起草可提前，仅合入排队。

### Task-2A [C-quote] 引用幻觉归一化核验

**文件：**
- Modify `apps/server/src/quality/l1.ts:64-71`（校验循环）、文件尾（新导出）
- Modify `apps/server/src/quality/gate.ts:4-10`（L1Report 增字段）
- Test Modify `apps/server/test/quality/l1.test.ts`（新 4 用例）、`apps/server/test/quality/gate.test.ts`（l1() helper 补字段）

**接口：**
```ts
/** 引用核验（续写质量批 C）：双侧去空白（\s 全剥，与 ngram clean 同式）后 includes——
 *  容忍换行/空格差异的合法摘录（取证 invalidQuotes 每轮 2-5 条的主要假阳源），纯幻觉仍拦。
 *  该函数是「quote 嵌入 rewrite 指令前已对正文核验」契约的唯一守卫点：runL1Qc 产出的 findings
 *  全部经此核验，renderRewrite（render.ts:110-120）只消费 l1.findings，故下游嵌入必然已核验。 */
export function verifyQuote(sourceText: string, quote: string): boolean;
```
- L1Report 增必需字段 `warnings: string[]`；runL1Qc 返回 `warnings: invalidQuotes > 0 ? [`引用幻觉丢弃 ${invalidQuotes} 条（去空白核验后仍不匹配，已剔除）`] : []`。chapter.ts 将 l1 整体序列化进 qc 步 outputJson（:373），warning 落库零管线改动。

**步骤：**
- [ ] gate.ts L1Report 接口加 `warnings: string[]`（置于 repaired 之后）；gate.test.ts l1() helper（各用例共用构造）补 `warnings: []`。核对：`vitest run test/quality/gate.test.ts` 全绿。
- [ ] l1.ts 校验循环（:64-71）改 `if (verifyQuote(input.draft, f.quote)) findings.push(f); else invalidQuotes++;`；返回值加 warnings 字段（如上）；文件尾新增 verifyQuote 导出（空 quote / 空 sourceText → false）。
- [ ] l1.test.ts 新 4 用例：① quote 含换行差异（`'他推开\n门'` 对 DRAFT `'他推开门'`）→ findings 保留、`invalidQuotes===0`（假阳修复，取证口径）；② 既有 :49 纯幻觉用例原样保持绿（真幻觉仍丢）；③ verifyQuote 单元：空 quote→false、sourceText 空→false、空白差异→true、精确子串→true；④ `invalidQuotes>0` 时 `warnings.length===1` 且含 `'1 条'`。核对：`vitest run test/quality/l1.test.ts` 全绿。

### Task-2B [C-beat] beat_coverage 落点级逐词核验

**文件：**
- Modify `apps/server/src/quality/l0.ts:255-274`（beat_coverage 块重构）
- Test Modify `apps/server/test/quality/l0.test.ts`（新 describe 4 用例）

**接口（判定语义）：**
- `mustHaveBeats` 逐条审计：卡源/带关键词条目从「任一关键词命中即过」（OR，转述级）收紧为「**每个关键词逐一在场**」（AND，落点级）——与 renderDraft 申报口径「须出现关键词：A、B、C」对齐（门检查它申报的东西）。grade 词表 AND 层（wordHit）语义不动；mandate 无关键词条目（:265-270 最小牙）语义不动；词表缺失 fail-open 不动。
- details 升级为落点级读数：未过条目列出 `（缺关键词：词1、词2）` 与 `（落地词未达）`；全过时 `必含节拍全覆盖（落点级逐词核验）`。
- `mustHaveBeats` 空且 `beats` 非空时：pass 仍 true（常规节拍为自由文本无关键词可机械核验，升门需蓝图侧供词——超出本批 owner 拍板范围），details 追加 `；mustHaveBeats 空，N 条常规节拍未做机械核验`（观测面，让「0-2/4 命中」类读数可由系统自产）。

**步骤：**
- [ ] l0.ts :264-273 filter 重构为 map+filter 审计（结构示意，实现时保持 mandate 分支逐字迁移）：
  ```ts
  const beatAudit = input.blueprint.mustHaveBeats.map((m) => {
    if (m.source === 'mandate' && m.keywords.length === 0) {
      if (wordsEmpty) return { m, missedKw: [] as string[], gradeMiss: false, open: true };
      const lHits = lw!.l.filter((w) => input.draft.includes(w));
      const gradeMiss = m.grade === 'H' ? !(lw!.h.some((w) => input.draft.includes(w)) || lHits.length >= 2) : lHits.length === 0;
      return { m, missedKw: [] as string[], gradeMiss, open: false };
    }
    const missedKw = m.keywords.filter((k) => !input.draft.includes(k));
    const gradeMiss = m.grade !== undefined && !wordHit(m.grade);
    return { m, missedKw, gradeMiss, open: false };
  });
  const missed = beatAudit.filter((a) => !a.open && (a.missedKw.length > 0 || a.gradeMiss));
  ```
  details 拼装按上述接口；hardFail 名单（:306）不动（beat_coverage 本在其中）。
- [ ] l0.test.ts 新 describe `'L0 beat_coverage 落点级（续写质量批 C）'` 4 用例：① 单 beat keywords `['密信','更鼓']`、draft 仅含 `密信` → `pass===false`、details 含 `'缺关键词：更鼓'`；② 两词全含 → `pass===true`、details 含 `'落点级'`；③ `mustHaveBeats:[]` + `beats:['夜探','取信']` → `pass===true`、details 含 `'2 条常规节拍未做机械核验'`；④ grade H 条目关键词全含但词表零命中 → `pass===false`（grade 牙保持）。核对：`vitest run test/quality/l0.test.ts` 全绿。

### Task-2C [C-truth] 人物真值源缺失降级

**文件：**
- Modify `apps/server/src/quality/l0.ts:20-27`（L0Report 增字段）、`:307`（return 增计算）
- Modify `apps/server/src/quality/gate.ts:12-15`（GateDecision 增字段）、`:26-62`（decideGate 降级）
- Test Modify `apps/server/test/quality/l0.test.ts`（2 用例）、`apps/server/test/quality/gate.test.ts`（3 用例）

**接口（语义精确）：**
- l0.ts return 增字段：`characterTruthPresent: input.continuity.characters.some((c) => c.state != null && Object.keys(c.state as object).length > 0)`。真值源判定依据：L1 的 QC prompt 只见 continuity 槽（l1.ts:14-21 qcSlots 无 characters 槽），人物状态为空（character_states 无行/全 `{}`）即「人物一致/设定一致」无真值源可比（取证 §三.4：B-6c 零状态、B-M 3/4 空壳）。chapter.ts :351 已传 `continuity: { characters: snapshot.characters }`，**调用点零改动**。
- gate.ts 降级：模块级 `const TRUTHLESS_DIMS: readonly string[] = ['人物一致', '设定一致'];`；decideGate 内：
  ```ts
  const truthAbsent = input.l0.characterTruthPresent === false; // undefined（手工构造旧报告）→ 不降级，零新增放行
  const effFindings = truthAbsent
    ? input.l1.findings.map((f) => (TRUTHLESS_DIMS.includes(f.dimension) && f.severity !== 'minor' ? { ...f, severity: 'minor' as const } : f))
    : input.l1.findings;
  ```
  ② majors 计数与 ③ blockers 计数（:40-49）改用 `effFindings`；demoted 数 = truthAbsent 时原 findings 中两维度非 minor 条数，>0 时 `reasons.push(\`人物真值源缺失，人物一致/设定一致降级 ${n} 条\`)`。GateDecision 增 `demotedFindings?: number`。④⑤'⑥ 判定不动。l1.findings 本体不篡改（rewriter 仍见原始 severity，降级只作用于门计数）。
**步骤：**
- [ ] l0.ts L0Report 接口加 `characterTruthPresent: boolean`；return 处按上述一行计算。
- [ ] gate.ts 实装（如上）；GateDecision 加 `demotedFindings?: number`（demoted>0 时回填）。
- [ ] l0.test.ts 2 用例：① `continuity.characters` 空数组 → 报告 `characterTruthPresent===false`；② 一条 `{ name:'甲', state:{ 伤:'臂' } }` → `true`。
- [ ] gate.test.ts 3 用例：① `l0.characterTruthPresent===false` + l1 仅 1 条 blocker `人物一致` + overall 9 → `action==='pass'`、`reasons` 含 `'降级'`、`demotedFindings===1`；② 同输入 `characterTruthPresent===true` → blocker 生效（rewrite/needs_human）；③ 字段缺省（undefined，旧式手工报告）→ 行为同 ②（零新增放行回归钉）。
- [ ] 管线扫雷（Card-01 合入后 rebase 执行）：全量 `vitest run`，凡因「①关键词 AND 收紧 ②真值源降级」翻转的管线/e2e 断言逐一按新语义迁移，注明 `C 门锚语义迁移（关键词AND/真值源降级）`；重点预判：e2e/phaseA 恒 blocker 场景（blocker 维度若为 设定一致 将被降级）、mandate/landing 系测试的多关键词蓝图夹具。允许面照风格批 Task-03 先例写宽，但每处迁移必须注明触发源（①或②）。
- [ ] 全量：`vitest run` 绿且总数 ≥ B0 + 12（三 Task 合计）。

---

## Card-03 [CFG] draft prevTail 1500→4000 对齐 planner

**文件：**
- Modify `apps/server/src/config.ts:116`（BUDGETS_DRAFT.prevTail）
- Test Modify `apps/server/test/config.test.ts:41`（钉值迁移）、新增对齐断言

**依赖：** 无（文件集独立，可与 Card-01 并行）。

**步骤：**
- [ ] config.ts :116 `prevTail: 1500,` → `prevTail: 4000, // 续写质量批（owner 2026-12-01 拍板）：对齐 planner :150 prevTail 4000 tail——取证 T2：ch6 全文 5947 字仅 ~1/4 入窗，声线/承接供给过薄`。算术自检：draft 槽合计 500+20000+8000+1000+1600+600+1000+2500+4000+5000+1200=45400 ≪ 总预算 515596（contextWindow 524288 − maxOutput 8192 − 500，chapter.ts:165），assembler 收缩（assembler.ts:40 10% 步）不触发；**draft8k :130 prevTail 800 不动**（8K 窗约束）；rewrite full 模式 prevTail 经 chapter.ts:434 `draftBudgets: config.budgets.draft` 引用同步吃到 4000（对齐语义自然覆盖修订链）。
- [ ] config.test.ts :41 `prevTail: 1500` → `prevTail: 4000`（钉值迁移，注明依据）；新增用例 `'draft prevTail 对齐 planner（续写质量批）'`：`expect(c.budgets.draft.prevTail).toBe(c.budgets.planner.prevTail)`。核对：`vitest run test/config.test.ts` 全绿。
- [ ] 全量绿；用例数 ≥ B0 + 1。

---

## Card-04 [BF] 存量章摘要回填 CLI（ch1-6 数据面）

**文件：**
- 新增 `apps/server/src/pipeline/backfill-summaries.ts`（CLI，启动范式镜像 style/cli.ts:41-44）
- 新增 `apps/server/test/pipeline/backfill-summaries.test.ts`

**依赖：** 开发随时（新文件零冲突）；**真实回填执行**排在 Card-01..03 全部合入后、Card-05 开跑前（回填产出 character_states → C 真值源判定翻 true，后续 run 读数才干净）。

**接口（CLI 契约）：**
```
用法：pnpm --filter @inkforge/server exec tsx src/pipeline/backfill-summaries.ts --book <bookId> --from 1 --to 6 [--force]
```
- 逐章**升序**遍历 from..to（状态链式合并依赖前章 STATE，summarize.ts:104-105 prevStates 取快照）：
  1. `getChapter` 缺章/缺 blueprint/缺 `currentVersionId` → 跳过记 `ch<n>: skip(no-version)`；
  2. `getVersion(db, chapter.currentVersionId).content` 空串 → 跳过；
  3. `listSummaries(db, bookId)`（continuity.ts:52-62）已含该章且无 `--force` → 跳过记 `ch<n>: skip(has-summary)`（幂等）；
  4. `runSummarizeStep({ db, provider, config, emit: () => {} }, { runId: '', chapterId, chapterNo: n, bookId, finalContent: content })`——runSummarizeStep 形参 runId 仅类型面未消费（summarize.ts:183-199），传 `''` 安全；内部 collectSummarizeContext+generateSummarize+commitSummarize 三段全复用，**summarize.ts 零改动**；
  5. 输出 `ch<n>: ok(summary=<len>chars, beats=<k>, threads=<m>, states=<j>)`——**仅计数，禁打印摘要/状态正文**（敏感纪律）。
- 收尾打印范围内摘要行数清单（章号+长度）。异常章（SummarizeParseError/provider 失败）打印 `ch<n>: fail(<msg 首行>)` 继续下一章，退出码 1。

**步骤：**
- [ ] 新增 CLI 文件（如上契约；boot 三行照抄 style/cli.ts:41-44，provider 分支 `config.mock ? createMockProvider({}) : createAnthropicProvider(config.providers.local)`）。
- [ ] 新增测试（DB 夹具手法照 test/pipeline/summarize.test.ts；mock summarize 文样照其既有协议样张；正文夹具用 `pseudoDraft`）：① 三章书（各 1 个 currentVersion）回填 `--from 1 --to 3` → `chapter_summaries` 3 行、`character_states` 产出行数 >0、ch2 的 getContinuitySnapshot 含 ch1 状态（链式合并断言）；② 幂等：同命令重跑 → provider 调用计数 0、全部 `skip(has-summary)`；③ 缺 currentVersionId 的章跳过不炸、其余章照常；④ 已有摘要 + `--force` → 覆盖重写（provider 调用 1 次）。核对：`vitest run test/pipeline/backfill-summaries.test.ts` 全绿。
- [ ] 全量绿；用例数 ≥ B0 + 4。
- [ ] **真实执行 runbook**（《阿美》主库，敏感通道）：① VACUUM INTO 快照备份到 `%TEMP%`；② 核对 bookId（`/api/books` title 命中恰 1）；③ 跑 CLI `--from 1 --to 6`（无 `--force`）；④ 复核：node:sqlite 只读查 `chapter_summaries` 该书 1-6 全有、`character_states` 行数 >0；⑤ 完成通知仅报计数表。任一章 `fail` → 停报附该章错误首行。

---

## Card-05 [EV] 双模型 A/B 对评（不改默认，owner 呈报件）

**文件：**
- 新增 `scripts/eval/continuation-ab.mjs`（测量脚本，node:sqlite DatabaseSync 只读，照风格批 Task-01 手法）
- 产物 `docs/design/eval-continuation-ab-<日期>.md`（骨架化报告）

**依赖：** Card-01..03 全部合入 + Card-04 真实回填完成；本身是在飞 run，与一切代码卡时间互斥；全程 run 在飞窗口内**无任何 src 改动**。

**执行参数（owner 未钉，执行时定并记入报告）：**
- `[INFO_GAP]` B 档量化名未钉：A = 当前档（隔离 config.json 读到的 STRATA_MODEL，取证口径 iq3_s）、B = 升档档（执行时从本地可用清单选定，建议 q4_k_xl 档；报告记录全名）。取证提示：q4_k_xl 在另一书（B-6c）同呈塌缩，故 B 档改善非必然，读数说话。
- `[INFO_GAP]` 场景转场词表未入库（取证脚本产物）：SCENE_MARKERS 内置固定表（报告声明口径），若取证通道原表可得则用原表。A/B 同表，横向对比有效性不受词表选择影响。

**测量脚本契约：**
```
用法：node scripts/eval/continuation-ab.mjs --db <隔离库路径> --chapter <N> --label <A|B>
输出（stdout markdown 表，全骨架化禁原文）：
  句长：均值/中位/σ/≤10字%/≥50字%；叙述层人称：我/千字、他+她/千字；对话占比(段数%)/均段长；
  场景线索密度/千（SCENE_MARKERS 命中计数）；标点每百字：。！？…；
  QC 链：各轮 overall + gate reasons（run_steps.output_json）；入库：word_count、params.finishReason/stitchSegments/expandSegments/degraded；
  吞吐：逐步 (ended_at−started_at) 与 usage.completionTokens → tok/s 表。
```

**runbook 步骤：**
- [ ] 空窗核验：代码卡全部合入、dev 8787 `/api/runs` 无 running。
- [ ] 隔离库×2：主库 `VACUUM INTO '<%TEMP%>/ab-a/inkforge.db'` 与 `ab-b/` 各一份（同数据同蓝图同锚点章）。
- [ ] 各写 `config.json`（仅 `{"STRATA_MODEL":"<档名>"}`）置对应目录。**切档必须走 INKFORGE_CONFIG_FILE**：config.ts:159 merge 序 `{ ...env, ...readSettingsFile() }` 为文件覆盖 env，env 直设 STRATA_MODEL 会被 `~/.inkforge/config.json` 压住。
- [ ] 起隔离实例 A：`INKFORGE_DATA_DIR=<dir-a> INKFORGE_CONFIG_FILE=<dir-a>/config.json INKFORGE_PORT=8791` 启动（入口与启动脚本名执行时以 apps/server/package.json scripts 为准；单实例锁按 dataDir 独立（singleinstance.ts:34-44），可与主实例共存；端口避开 8787）。
- [ ] **单章计时先行**：同章 `POST /api/books/$BID/chapters/$CH/generate` body `{"maxRounds":2}` → 轮询 `/api/runs/$RUN` 至 `done|failed`（A、B 各一）；先跑单章记录耗时/tok/s，估算批成本后再决定是否扩多章。
- [ ] 读数采集：两库各跑 harness（`--label A` / `--label B`），另取原文章节 3 样本同脚本读数作基线列。
- [ ] 报告落 `docs/design/eval-continuation-ab-<日期>.md`：五维×（原文基线, A, B）三列表 + QC 链 + tok/s + 步耗时；骨架化纪律同取证报告（自检节声明无原文引用）。
- [ ] 收尾：两隔离实例关闭；结论=是否建议切默认 B 档——**呈 owner 决策（AskUserQuestion 选项形式），本卡不改任何默认值**（config.ts 默认模型零改动）。

---

## 验收总口径（批次收口）

1. 全量 `pnpm -C apps/server exec vitest run` 绿，总数 ≥ B0 + 21（Card-01:+14、Card-02:+12 中 quality 单元 9 + 扫雷新增以实跑为准、Card-03:+1、Card-04:+4；执行时按实加数核对，只增不减）。
2. 行为对拍（取 mock 管线一次通过即可）：① stitch 续写调用 user 含 `【文风锚定】`；② 恒 blocker 章 → `done` + `params.degraded` 且后续章不受阻；③ draft 异常章 → run `failed` 且后续章无 step；④ 空状态书的 设定一致/人物一致 blocker 不再单独推动 rewrite；⑤ `budgets.draft.prevTail === 4000`。
3. 真实链路：回填 CLI 计数表 + A/B 对评报告落盘 docs/design/，均骨架化。
4. 提交：每 Task 一 commit（feat/fix + 中文描述，正文注明回归验证命令与结果），只 commit 不 push。
