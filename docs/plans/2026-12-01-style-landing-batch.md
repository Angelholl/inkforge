# 实现计划：风格落地强化批（尺度维数据面 + 显著性/字数/章内重复/盲区代码批）

**目标：** 让《阿美》ch7 在「数据面 + 代码批」双轨下产出可归因的改善读数——目标词密度自基线 4.6/千字上移、章内自重复（n=12 口径基线 14 簇）被 L0 硬门拦截、入库字数落 [5600,8400] 带、style_drift 四指标（补 p90）可见。执行模型保持 iq3_s 不换（owner 2026-12-01 拍板）。

**架构：** 数据面走既有「蒸馏 job → 确认入库（POST /api/style-profiles）→ 绑定刷快照（PUT /api/books/:id/style）」两步链，零代码变更；代码批沿 generate 管线三层落地——L0 检查项扩容（l0.ts）、prompt 注入扩容（merge/sample/config/render）、finalize 选择与 draft 扩写回路（chapter.ts）。新检查项沿用 L0Report.checks 形态，gate.ts 零改动。

**规格：** 本计划自含（锚点+数值齐全）。取证基线：`docs/design/research-run-f8989d94.md`（run f8989d94 DB 实据：字数对账/重复剖面/文风剖面/执行账）；代码链路：`docs/design/research-length-dedup-chain.md`（字数链路/防重复覆盖面/few-shot 污染面/测试缺口）。

## 全局约束
- 测试基线只增不减：server ≥794、web ≥255、shared ≥37。既有断言改动仅限本计划列明的钉值迁移（config/merge/style 测试），不得删除用例。
- 提交：Conventional 前缀 + 中文描述；执行者只 commit 不 push。
- 同工作树并行卡改动文件集互斥：依赖图已按文件串行化——l0.ts 链 Task-02→03→05、chapter.ts 链 Task-04→07→08→09、config.ts Task-06 先于 Task-07。派卡按依赖图执行。
- 《阿美》为 H 书：本计划、卡面、测试夹具、提交信息一律只写数字与锚点，禁止引用其正文句子；词表/样本类测试数据一律用中性合成夹具（「甲乙丙丁」「城灯夜河山雪风」等）。
- 测试正文夹具禁入周期性 repeat 文本（偏移差 p 处 n-gram 窗口恒等）；进 runL0Checks 的长正文一律用 fixtures.ts 的 `pseudoDraft(len, tag)`（Task-03 首建、后续任务复用；**必须取 LCG 高位** `ab[Math.floor(x/131072)%16]`——低位轨道周期恰为 16，取低位的版本=周期文本自毁；同 tag 短长度是长长度的前缀，拼接场景必用不同 tag，Task-09 拼段两槽传不同 tag；规格详见 Task-03）。
- 测试命令统一 `pnpm -C apps/server exec vitest run <相对 test 的路径>`；全量 `pnpm -C apps/server exec vitest run`。

## 任务依赖图
```
Task-01  数据面 runbook（必须先于 Task-02..09 任一合入前执行，保纯数据面归因）
Task-02 → Task-03 → Task-05                      （l0.ts / metrics.ts 串行）
Task-04（chapter.ts 链头）
Task-06（merge.ts / sample.ts / config.ts）
(Task-04 + Task-06) → Task-07 → Task-08 → Task-09（chapter.ts / config.ts 串行）
(Task-01 + Task-05 + Task-09) → Task-10          （收口 rerun 三点对拍）
```

---

### Task-01 [T-数据] 采纳蒸馏 job a856c71e → 阿美 v2 → 重绑定 → ch7 重跑归因（runbook，零代码变更）

**文件：** 无源码改动。操作对象=dev(8787) HTTP API 与 `apps/server/data/inkforge.db`（只读查询）。
**接口：** Consumes `GET /api/style-profiles/jobs/:jobId`（routes.ts:1210，返回 `{id,status,progress,stage,error,result}`，result=DistillStyleDraftDto 含 analysis/samples/evaluation/sourceText）；Produces 阿美 v2 档案行（source_hash 同 v1 → version=2）+ 重绑定快照 + run 读数表。
**依赖：** 无。**必须在 Task-02..09 合入前执行**（晚于代码批则纯数据面归因被污染）。

**步骤：**
- [x] 环境自检：`curl -s http://127.0.0.1:8787/api/books` 返回 200 且数组非空；否则 dev 实例未起，停报。
- [x] 定位书：同一响应按 title 含「阿美」取 id 记 `$BID`（命中 ≠1 → 停报）。`curl -s http://127.0.0.1:8787/api/books/$BID` 校验：第 7 章 `targetChars===7000`、`styleFewshotOn===true`（false → `curl -s -X PUT http://127.0.0.1:8787/api/books/$BID/style-fewshot -H "Content-Type: application/json" -d '{"on":true}'` 后复核）。
- [x] 取 job 全 id：`node -e "const{DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('apps/server/data/inkforge.db',{readOnly:true});console.log(db.prepare(\"SELECT id,status FROM distill_jobs WHERE id LIKE 'a856c71e%'\").all())"` → 恰 1 行且 `status==='done'`，记 `$JOB`；无行或非 done → 停报 [INFO_GAP]。
- [x] 拉结果：`curl -s http://127.0.0.1:8787/api/style-profiles/jobs/$JOB` 存 `%TEMP%\a856-result.json`。断言四条（DEC-2026-1201-01 执行期勘正：原第③条 freqTerms≥1 系取证卡误报，实测 job 与 v1 双侧均=0，且该字段按既有裁决展示-only 不注入，删除）：`result !== null`；`(result.analysis.dims['尺度'] ?? '').length > 0`（实测 436 ✓）；`result.samples.length >= 3` 且条目为实字符串非空壳（实测 12×~400字 ✓）；`result.sourceText.length > 0`。任一不满足 → 停报（尺度维为空 = owner 拍板前提不成立）。已知代价照单：v2 terms=1 对 v1 terms=3，换尺度维回填。
- [x] 采纳入库：由该 JSON 组体 `{name:'阿美', text:result.sourceText, analysis:result.analysis, samples:result.samples, evaluation:result.evaluation}` POST `http://127.0.0.1:8787/api/style-profiles` → 201 `{profileId, version}`。断言 `version===2`（sourceText 同 v1 → 同 hash → MAX(version)+1）；≠2 → 读数记实际值并停报说明。
- [x] 档案核验：`curl -s http://127.0.0.1:8787/api/style-profiles/$PID` → `analysis.dims['尺度']` 非空、`analysis.freqTerms.length>=1`、`metrics.p90SentenceLen` 与 v1 相等（同源同 computeStyleMetrics；v1 对拍值=p90 72、对话比 0.223、去重字符比 0.045，见取证报告 §4）。
- [x] 重绑定刷快照：`curl -s -X PUT http://127.0.0.1:8787/api/books/$BID/style -H "Content-Type: application/json" -d '{"profileId":"'$PID'"}'` → 200 `{ok:true, styleProfileId:$PID}`（legacy 单主形态，dimsSource={} → 合并逐维回落主= v2 尺度维生效）。
- [x] 快照核验：`curl -s http://127.0.0.1:8787/api/books/$BID` → `styleProfileId===$PID`；`JSON.parse(styleSnapshotJson).primaryProfileId===$PID`；`profiles[$PID].dims['尺度']` 非空且 `profiles[$PID].freqTerms.length>=1`；`boundAt` 晚于上步时刻。
- [x] 重跑 ch7：`curl -s -X POST http://127.0.0.1:8787/api/books/$BID/chapters/7/generate -H "Content-Type: application/json" -d '{"maxRounds":2}'` → 202 `{runId}`，记 `$RUN`（202 即收工此步）。
- [x] 轮询至终态（等待为主，基线耗时 37min21s）：`curl -s http://127.0.0.1:8787/api/runs/$RUN` 的 status 变 `done|failed`；failed → 停报并附该端点全文。
- [x] 读数采集（复制 `apps/server/data/inkforge.db`+wal+shm 三件套到 `%TEMP%` 只读打开，照取证报告附录；词表文件= `resolveLandingWordsPath()` 返回路径，apps/server/src/quality/landing-words.ts）：
  - a. 每轮字数 + params.finishReason/stitchSegments（chapter_versions 全行；基线 4104/5909/3604，全 end_turn、零拼接）。
  - b. 入库版目标词密度总值与 9 段窗口 hits（词表=该文件 H∪L 池，去空白文本逐词出现次数总和 ÷ 去空白字数 ×1000；基线总 4.6/千字，窗口口径=取证报告 §4 按 9 段窗）。
  - c. 每轮 qc style_drift 超带项明细（基线 r1 两项：对话比 cur=0.09/base=0.223、去重字符比 cur=0.13/base=0.045）；并以 computeStyleMetrics 同式复算入库版 p90（基线 28 vs base 72；当前代码 style_drift 不检 p90，此值由复算得出）。
  - d. 章内自重复 n≥12 滑窗重复簇数与最长串（基线入库版 14 簇；取证副本 analyze.cjs 同式）；**另测 n=20 门口径簇数**（OD-4 条件①，与代码门口径对齐）。
  - e. L1 overall 序列与 finalize 选择（基线 7→4→5 选 r1=4104；app_meta.quality_score_threshold=9）。
  - f. 入库版对话比/去重字符比 cur（基线 0.089/0.131）。
- [x] 完成通知回报 a-f 六项读数表（v1 基线 vs 本次值两列），禁引原文。

---

### Task-02 [T-style_drift] style_drift 升四指标（补句长 p90）

**文件：**
- Modify `apps/server/src/style/metrics.ts:28-41`（driftOverBandItems 返回形态）
- Modify `apps/server/src/quality/l0.ts:241-246`（改调）、`:252-274`（删 checkStyleDrift 与 charCountOf）
- Test Modify `apps/server/test/style/style.test.ts:73-76`；Test Modify `apps/server/test/style/distill.test.ts:162-175`（四指标后 median+p90 双超带会 softMajors=2 撞死断言 toBe(1)——重设夹具保持「恰 1 项超带」语义，不得删用例）

**接口：** Produces `driftOverBandItems(draft: string, ref: StyleMetrics): { overBandItems: number; items: string[]; details: string }`（apps/server/src/style/metrics.ts）。Consumes `StyleMetrics`（metrics.ts:1-6，四键含 p90SentenceLen）。l0.ts 的 checks 项 `style_drift` 名与 pass 语义（超带项数 0）不变。

**步骤：**
- [ ] metrics.ts：driftOverBandItems 返回 `{ overBandItems, items, details }`；逐项串 `${name}(cur=${c.toFixed(2)}, base=${b.toFixed(2)})`，四项名序钉死=`句长中位数`→`句长p90`→`对话比`→`去重字符比`；details=items 空 → `'风格带内'`，否则 `` `超带: ${items.join('; ')}（每项记 1 softMajor）` ``；±0.4 带值不动。
- [ ] 高危输入守卫（同函数内）：base 非有限正数跳过——check 判定改 `if (typeof b !== 'number' || !Number.isFinite(b) || b === 0) return;`（旧档案 metrics_json 缺 p90SentenceLen 键时 undefined 不产生 NaN 恒超带）。
- [ ] l0.ts：文件头加 `import { driftOverBandItems } from '../style/metrics'`；:243 改 `const drift = driftOverBandItems(input.draft, input.voiceRefMetrics)`；:245 `details: drift.details`；:252-274 整体删除 checkStyleDrift 与 charCountOf。核对：`grep -n charCountOf apps/server/src/quality/l0.ts` 零命中。
- [ ] style.test.ts:73-76 既有用例迁移：`expect(driftOverBandItems(draft, ref).overBandItems).toBe(2)` 且 `.items.join(';')` 含 `'句长p90'` 与 `'句长中位数'`。
- [ ] style.test.ts 新增用例（p90 单项 + 缺键守卫）：① ref=`{medianSentenceLen:10, p90SentenceLen:60, dialogueRatio:0, uniqueCharRatio:0}`、draft=`'甲乙丙丁戊己庚辛壬癸。'.repeat(20)`（20 句每句 10 字）→ `overBandItems===1`、`items[0].startsWith('句长p90')`、details 含 `'超带'`。② ref 缺 p90 键（对象字面量仅三键，`as StyleMetrics`）同 draft → items 不含 `'句长p90'`、overBandItems===0。核对：`vitest run test/style/style.test.ts` 全绿。
- [ ] 定向回归：`vitest run test/quality/l0.test.ts test/pipeline/chapter.test.ts test/pipeline/continue.test.ts test/style/distill.test.ts test/pipeline/generate-drift.test.ts` 全绿（style_drift pass 语义未变，仅 details 形态扩容；后两文件含 voiceRefMetrics 带 p90 的既有夹具）。
- [ ] 全量：`vitest run` 绿且用例总数 >794。

---

### Task-03 [T-style_drift] 词表密度门 word_density（出现与否 → 密度）

**文件：**
- Modify `apps/server/src/quality/l0.ts:7`（L0Check name union 追加 `'word_density'`）、`:125` 后（新私有函数）、`:224` 后（检查块）
- Test Modify `apps/server/test/quality/fixtures.ts`（新增 pseudoDraft 基建 + 3 夹具）、`apps/server/test/quality/l0.test.ts`（新 describe）

**接口：** Consumes `input.landingWords?: LandingWords`（l0.ts:140，现有入参）与 beat_coverage 同源 `wordsEmpty` 判定（l0.ts:208）。Produces checks 项 `{ name:'word_density', pass, details }`；fail 时 `softMajors += 1`；**不入 hardFail 名单**（l0.ts:248 不动）。gate.ts 零改动（softMajor 经既有 ② 门生效）。

**步骤：**
- [ ] l0.ts:7 union 追加 `'word_density'`。
- [ ] l0.ts hasLongCopy（:116-125）后新增两个私有函数：`countOccurrences(hay: string, needle: string): number`（indexOf 非重叠循环计数）；`landingWordDensity(draft: string, lw: LandingWords): number`（clean=去空白；词池=[...lw.h, ...lw.l] 原序拼接，与 l0.ts:211 wordHit 同池语义；返回 hits/clean.length×1000；clean 空 → 0）。
- [ ] l0.ts beat_coverage 块（:224）后插入：`if (!wordsEmpty) { const density = landingWordDensity(input.draft, lw!); const dPass = density >= 6; if (!dPass) softMajors += 1; checks.push({ name: 'word_density', pass: dPass, details: \`density=${density.toFixed(1)}/千字（阈值 ≥6.0，词 ${lw!.h.length + lw!.l.length} 个）\` }); }`。阈值依据：入库版 4.6、原文对照 6.4-10.3（取证报告 §4），6.0 取原文低档。
- [ ] fixtures.ts 新增（中性合成夹具）：共用基建 `pseudoDraft(len, tag='s')` = LCG `x=(x*1103515245+12345)%2147483648`，初值=tag 确定性种子（默认 42），**取高位** `ab[Math.floor(x/131072)%16]` 选字，字母表 `'城灯夜河山雪风春江潮水连海平明月共'`（16 字、不含词表词）——低位轨道周期恰为 16 故必取高位；同 tag 下短长度是长长度的前缀，拼接场景必须不同 tag；`WORD_DENSITY_LW = { h: ['甲乙'], l: ['丙丁'] }`；`WORD_DENSITY_PASS_DRAFT = Array.from({length:50},(_,i)=>'甲乙'+pseudoDraft(4,String(i))).join('')`（300 字 50 命中 → density=166.7；**逐单元不同 tag**——同 tag 版=周期 6 文本违反自设红线且 `.repeat(` 扫雷抓不到，DEC-2026-1201-01）；`WORD_DENSITY_FAIL_DRAFT = pseudoDraft(2000)+'甲乙'`（2002 字 1 命中 → 0.5）。夹具禁入周期性（n-gram 窗口在偏移差 p 处恒等），Task-05/08/09 复用。测试环境词表路径显式注入/隔离：本机 ~/.inkforge 真实表系 gitignore、干净检出下 word_density 不产项，断言不得依赖本机状态。
- [ ] l0.test.ts 新 describe `'L0 word_density'` 三用例：① PASS_DRAFT+LW → `pass===true`、`softMajors===0`、details 含 `'density=166.7'`；② FAIL_DRAFT+LW → `pass===false`、`softMajors===1`、`hardFail===false`、details 含 `'density=0.5'`；③ `landingWords:{h:[],l:[]}` → `checks.find(c=>c.name==='word_density')===undefined`（空表不产项，fail-open 同 beat_coverage）。核对：`vitest run test/quality/l0.test.ts` 全绿。
- [ ] 定向回归：`vitest run test/pipeline/chapter.test.ts test/pipeline/continue.test.ts test/quality/gate.test.ts` 全绿；lw 夹具书（chapter.test.ts:761 lwBook 系）正文无词表词 → 密度 0 → 新 +1 softMajor，若有用例因 `softMajors+major≥2` 翻转 gate，核对语义后更新断言并注明 `word_density softMajor 影响`。**迁移许可面写宽**：开发机 ~/.inkforge 真实词表（18 词）非空，全部管线测试（continue/queue/recovery/http 等）mock 文本零命中 → word_density 全线 +1 softMajor，任何已有 1 个 softMajor/major 的用例都会被推过 gate② 翻转——此类断言迁移全库允许。
- [ ] 全量绿且总数 >794。

---

### Task-04 [T-style_drift] draft 侧 fewShotGuard 对称化（现仅 rewrite 有）

**文件：**
- Modify `apps/server/src/pipeline/chapter.ts:59` 后（常量提取）、`:267`（draft task 拼接）、`:372`（改用常量）
- Test Modify `apps/server/test/pipeline/chapter.test.ts`（新增 2 用例）

**接口：** Produces 常量 `FEWSHOT_GUARD_TEXT`（chapter.ts 模块级）；draft 槽 task 内容在 fewShotBlock 在场时追加该常量全文，位置=renderDraft/continue 后缀之后、renderTaskSummaryBlock 之前。rewrite 侧行为逐字节不变。

**步骤：**
- [ ] chapter.ts :59（makeAbort 函数）后新增模块级常量 `const FEWSHOT_GUARD_TEXT = '范例片段仅供腔调与尺度参照，不得复用其中连续 15 字以上的原文（去空白比对，plagiarism 闸门硬拦）。';`；:372 改为引用该常量（原字符串逐字节迁移）。核对：`vitest run test/pipeline/chapter.test.ts` 全绿。
- [ ] :267 draft task 行：在 `renderDraft(...) + (runMode === 'continue' ? ... : '')` 之后、`renderTaskSummaryBlock(...)` 之前插入 `+ (fewShotBlock ? FEWSHOT_GUARD_TEXT : '')`。
- [ ] chapter.test.ts 新用例①：仿 :760-776 手法建档案书（samples_json 1 段 ≥200 字中性样本、`UPDATE books SET style_profile_id`、`style_fewshot_on=1`）→ run 后 `cap.calls.find(c=>c.step==='draft')!.user` 含 `'不得复用其中连续 15 字以上'`。
- [ ] 用例②：同书 `booksRepo.setBookFewshot(db, bid, false)` 重跑 → draft user **不含**该串（guard 随 fewShotBlock 开关，不单飞）。核对：两用例绿。
- [ ] 全量绿且总数 >794。

---

### Task-05 [T-章内自重复] L0 章内 20-gram 自复检 intra_echo_20gram

**文件：**
- Modify `apps/server/src/quality/l0.ts:7`（union 追加）、`:90` 后（新私有函数）、`:199` 后（检查块）、`:248`（hardFail 名单追加）
- Modify `apps/server/src/llm/mock.ts:76-80`：chapterTail 现为 `unit.repeat(8)`（12 字周期 ×8 纯重复），intra 检查一落地全部默认 mock 管线用例必挂（`generate-drift.test.ts:137` 明文 makeMockDraft 设计为过全长 L0）。改法=计数器破周期：i=1..8 每单元 `夜${chapterNo}灯灭${i}，更${chapterNo}鼓歇${i}。`（章号出现间距 ≤6 字、任意 8 字窗口含章号的保证不变；8 单元仍 96 字，`mock.test.ts:89-91` 的 500 字/章间不同钉值不受影响，无 tail 字面钉值）
- Test Modify `apps/server/test/quality/fixtures.ts`、`apps/server/test/quality/l0.test.ts`、`apps/server/test/llm/mock.test.ts`；Modify 受 `.repeat` 夹具影响的管线测试（扫雷步骤定清单）

**接口：** Consumes `input.draft`（现有）。Produces checks 项 `{ name:'intra_echo_20gram', pass, details }`，**默认列入 hardFail 名单**（l0.ts:248；OD-3/OD-4 留取舍）。与跨章 echo_20gram（l0.ts:194-199）互补：echo 比前 3 章、本项比本章自身；stitch 接缝 >40 字重叠（stitch.ts:8-17「宁留重复」约定）产生的回环从此在 L0 层可见。

**步骤：**
- [ ] l0.ts:7 union 追加 `'intra_echo_20gram'`。
- [ ] echo20gram（:82-90）后新增 `intraEcho20gram(draft: string): { selfHits: number; firstGram: string; firstOffset: number; cleanLen: number }`：clean=去空白；Map 计数每个 20-gram 出现次数（步进 1）；selfHits=计数 ≥2 的**去重** gram 数（Map 插入序遍历，首个重复 gram 取 clean.indexOf 定位；无重复 firstOffset=-1、firstGram=''）。
- [ ] :199 echo_20gram 块后插入检查（步首补声明 `const echo2 = intraEcho20gram(input.draft);`）：`pass = echo2.selfHits === 0`；`details = \`selfHits=${echo2.selfHits} (n=20 章内重复); 首个重复片段 offset=${echo2.firstOffset}${echo2.selfHits > 0 ? \`（示例「${echo2.firstGram}」）\` : ''}\``。
- [ ] :248 hardFail 名单数组追加 `'intra_echo_20gram'`。
- [ ] fixtures.ts 新增：`INTRA_FREE_DRAFT = pseudoDraft(497)`（非周期，复用 Task-03 基建）；`INTRA_HIT_DRAFT = S + S`，`S = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥子丑寅'`（25 字）→ clean 50 字，重复 gram 恰 25-20+1=**6** 个（起点 0..5 两段重合、6..24 跨界唯一）。
- [ ] l0.test.ts 新 describe 两用例：① FREE → `pass===true` 且 `hardFail===false`；② HIT → `pass===false`、`hardFail===true`、details 含 `'selfHits=6'` 与 `'offset=0'`。核对：`vitest run test/quality/l0.test.ts` 全绿。
- [ ] 夹具扫雷（高危输入类：周期性 repeat 文本在偏移差 p 处 n-gram 窗口恒等，一律误触硬门）：`grep -n "\\.repeat(" apps/server/test` 逐个核对，凡进入 runL0Checks 的周期夹具（已知 chapter.test.ts:119 `'线'.repeat(480)`、l0.test.ts:347 script_consistency 周期夹具 n=20 selfHits≈44 断言 hardFail===false 必炸、l0.test.ts:374 `'字'.repeat(2864)` 同理、test/quality/regression/corpus.ts :52-55 fitChars base.repeat 带边语料 n=20 selfHits≈25——后三处断言迁移卡面预声明，属「只增不减」豁免面）统一改 `pseudoDraft(同字数)` 等长替换；字数变化影响 length 断言的按新字数同步调 target。新增 mock.test 用例：`runL0Checks({draft: makeMockDraft(1), targetChars: 500, prevTexts: [], blueprint: BP_EMPTY, continuity: {characters: []}})` → `intra_echo_20gram` pass===true。核对：`vitest run test/pipeline test/quality` 全绿。
- [ ] 全量绿且总数 >794。完成通知注明局限：语义级/节拍级复述（句式模板化堆砌，取证报告 §3「无法判定」层）不在本检查覆盖面，仍由 L1 重复度维度软性兜底。

---

### Task-06 [T-显著性] few-shot 席位/预算/窗口扩容

**文件：**
- Modify `apps/server/src/style/merge.ts:28`（SAMPLE_QUOTA 3→6）
- Modify `apps/server/src/style/sample.ts:22`、`:50`（maxChars 默认 400→800，两处）
- Modify `apps/server/src/config.ts:117`（draft fewShot 2500→5000）、`:142`（rewrite fewShot 2500→5000）；`:131` draft8k fewShot=1000 **不动**
- Test Modify `apps/server/test/style/merge.test.ts:154,192,388,418,451`（席位钉值迁移）、`apps/server/test/config.test.ts:42,65`；Test Create `apps/server/test/style/sample.test.ts`

**接口：** Produces：合并席位 6（merge.ts:291-337 最大余数法按 6 重算）；新蒸馏窗口 ≤800 字（存量档案样本只读不受影响，含阿美 v2 采纳的 a856c71e 400 字样本）；预算算术自检：6×(5+800)+术语表 ≤66 ≈ 4896 < 5000 无截断（DEC-2026-1201-01 勘误）；400 字样本 6×405+66 ≈ 2496 < 5000 无截断。

**步骤：**
- [ ] merge.ts:28 `SAMPLE_QUOTA = 6`。核对：merge.test 预期红（步骤 4 迁移）。
- [ ] sample.ts:22 与 :50 `maxChars = opts?.maxChars ?? 800`（minChars=200、步进=minChars 不动）。
- [ ] config.ts:117 `fewShot: 5000`、:142 `fewShot: 5000`；:131 `fewShot: 1000` 保持原值（低配档 DEC-2026-1125-03 关闭族不动）。
- [ ] merge.test.ts 席位断言迁移（余数法随 6 重算）：:154 2 档案 → 3/3；:192 顺延补满 6；:388 → 3/3；:418 三档案 → 各 2；:451 → 单主 6。新增两用例：单档案池 8 样本 → `merged.samples.length===6` 且 id 命名空间前缀形态不变；池 4 样本 → `length===4`（顺延取尽不重复）。核对：`vitest run test/style/merge.test.ts` 全绿。
- [ ] config.test.ts:42→`fewShot: 5000`、:65→`fewShot: 5000`；:55 draft8k `fewShot: 1000` 断言保持；:43/:69 `task: 800` 本任务不动（Task-07 改 1200）。核对：`vitest run test/config.test.ts` 绿。
- [ ] sample.test.ts 两用例：text=`'甲乙丙丁戊己庚辛'.repeat(250)`（2000 字）→ `pickFewShotAndHeldOut(text, { count: 4 }).fewShot` 每段长度 ≤800 且 ≥200；`pickFewShotSamples(text, { count: 3 })` 每段 ≤800。核对：新文件 2 用例绿。
- [ ] 全量绿且总数 >794。

---

### Task-07 [T-显著性] 尺度维 + 高频词表落 task 级文风铁则

**文件：**
- Modify `apps/server/src/prompts/render.ts:135-170`（renderTaskSummaryBlock 输入与块）
- Modify `apps/server/src/config.ts:118`（draft task 800→1200）、`:146`（rewrite task 800→1200）；planner task=800（:150）**不动**
- Modify `apps/server/src/pipeline/chapter.ts:216-230`（styleFreqTerms 数组）、`:267`、`:377`（两调用点传参）
- Test Modify `apps/server/test/prompts/contract.test.ts:215-271`、`apps/server/test/pipeline/chapter.test.ts`、`apps/server/test/config.test.ts:43,69`

**接口：** Consumes Task-01 数据面（merged.freqTerms / dims['尺度'] 有值）与 Task-06 预算面。Produces `renderTaskSummaryBlock(input: { mustHaveBeats; styleRulesText?; landingWords?; freqTerms?: StyleTermDto[]; scaleDimText?: string }): string`（可选字段向后兼容，render.ts:138 签名扩展）。块序钉死：`【本章硬要求】→【文风铁则】（含尺度行第 4 行）→【显性词参考】→【高频词提醒】（恒末位）`。

**步骤：**
- [ ] render.ts:138 input 增 `freqTerms?: StyleTermDto[]`、`scaleDimText?: string`（`import type { StyleTermDto }` 自 '@inkforge/shared'，补进 :1 既有 type 导入）。铁则段：三行规则（:148 slice(0,3) 不变）后追加尺度行 `(input.scaleDimText ?? '').trim() !== ''` 时 push `'· 尺度：' + input.scaleDimText!.trim()`（【文风铁则】块内第 4 行）。
- [ ] render.ts 块尾（显性词参考之后）新增【高频词提醒】：`input.freqTerms` 非空才产；取前 5 条逐条 `'· ' + t.term + '：' + t.note`，贪心预算 300 字（复用 `LANDING_POOL_BUDGET_CHARS`，已收 ≥1 条后超预算即停，同 :157-162 手法）。
- [ ] config.ts:118 `task: 1200`、:146 `task: 1200`（算术：硬要求 ~200 + 铁则 3×40+尺度 ~70 + 词池 302 + 高频词 5×~38 ≈ 882 < 1200，无截断；DEC-2026-1201-01 勘误）。
- [ ] chapter.ts：:216 区新增 `let styleFreqTerms: StyleTermDto[] = [];`，:224 旁赋值 `styleFreqTerms = merged.freqTerms;`；:267 与 :377 两处 `renderTaskSummaryBlock({...})` 各增 `freqTerms: styleFreqTerms, scaleDimText: styleDims?.['尺度']`。
- [ ] config.test.ts:43→`task: 1200`、:69→`task: 1200`；:80 planner `task: 800` 保持。
- [ ] contract.test.ts 新增四用例：⑦ `scaleDimText:'直白浓墨，露骨直写。'` → 输出含 `'· 尺度：直白浓墨，露骨直写。'` 且 `indexOf('【文风铁则】') < indexOf('· 尺度：')`；⑧ freqTerms 6 条 → 含 `'【高频词提醒】'`、块内恰 5 行 `'· '` 前缀、第 6 条 term 不出现；⑨ 次序钉 `indexOf('【高频词提醒】') > indexOf('【显性词参考】')`；⑩ 两参缺省 → 无 `'尺度：'`、无 `'【高频词提醒】'`（零污染回归）；既有 ⑥（:268-270）不动。核对：`vitest run test/prompts/contract.test.ts` 全绿。
- [ ] chapter.test.ts：:760 lw-profile 夹具 rules_json 增 `dims:{'尺度':'直白浓墨，露骨直写。'}` 与 `freqTerms:[{term:'甲乙',note:'打斗动作高频用语。'}]` → draft user 含 `'· 尺度：直白浓墨，露骨直写。'` 与 `'【高频词提醒】'`。既有 :760 截尾用例断言（铁则不被挤出）在 task 1200 后仍真。核对：新用例绿。
- [ ] 全量绿且总数 >794。

---

### Task-08 [T-字数收敛] finalize best-selection 带内偏向

**文件：**
- Modify `apps/server/src/pipeline/chapter.ts:199`（类型）、`:202-206`（resume 回填）、`:352`（push）、`:453-454`（选择式）
- Test Modify `apps/server/test/pipeline/chapter.test.ts`（新增 2 用例）

**接口：** Consumes `roundVersions`（chapter.ts:199）与 `targetChars`（:110）。Produces 带内优先选择：带定义与 L0 length（l0.ts:147-148）逐字同式 `Math.abs(charCount - targetChars) <= targetChars * 0.2`；**带内池=带内且该轮 L0 hardFail===false**（凡带外必 length 硬挂，故带内偏向只在「L0 全过」的轮次间生效——f8989d94 复刻里 r2 虽带内但被 echo 硬挂即排除）；池非空 → 仅在池内取 overall 最大（reduce `>=` 平手取追加序后者语义不变）；池空 → 旧行为逐字节。finalize/summarize 签名不变（:493-520 零改动）。

**步骤：**
- [ ] :199 类型改 `Array<{ id: string; overall: number; charCount: number; hardFail: boolean }>`；:205 resume push 增 `charCount: countChars(v.content)`，hardFail 取该版本已落盘 qc 记录、取不到置 false（只影响偏向池归属不影响回退）；:352 push 改 `{ id: currentVersion.id, overall: l1.overall ?? -1, charCount: countChars(currentVersion.content), hardFail }`（l0 对象此点在手边直接透传）。
- [ ] :453-454 替换为：`const inBand = roundVersions.filter((v) => !v.hardFail && Math.abs(v.charCount - targetChars) <= targetChars * 0.2);` `const pool = inBand.length > 0 ? inBand : roundVersions;` `const best = pool.reduce((b, v) => (v.overall >= b.overall ? v : b), pool[0]);`
- [ ] 新用例①（f8989d94 复刻——钉死「带内偏向不得压过 L0 硬门」）：建 target_chars=7000 章；mock= draft 一次 `pseudoDraft(4104)`、qc sequence overall 7→4→5（照 chapter.test.ts:111-121 场景二 OVERALL 行形态，r2 保留 echo_20gram hardFail）、rewrite sequence 两版 `pseudoDraft(5909)` 与 `pseudoDraft(3604)`；max_rounds=2 → needs_human → 断言 `outcome.status==='needs_human'` 且 `getCurrentVersion(db, ch.id)!.wordCount===4104`（r2 带内但 hardFail 被排除→池空回退旧行为选 r1，与基线同结果）。mock 若不支持 rewrite/draft sequence 槽，用闭包计数器 textFn 轮转实现。
- [ ] 用例②（全带外回退）：versions 4104/3604/3000 字 overall 7/5/4 → finalize 取 `wordCount===4104`（无带内 → 旧行为）。
- [ ] 用例③（带内偏向正路）：draft `pseudoDraft(4104)` overall 7 hardFail=true；rewrite `pseudoDraft(6800)` L0 全过 overall 5 → finalize 取 6800 版（带内干净稿压过高分硬挂稿）。
- [ ] 既有用例回归：场景一/二 target 500、draft/revised 均带内 → 选择不变；`vitest run test/pipeline/chapter.test.ts` 全绿。
- [ ] 卡面钉死（DEC-2026-1201-01）：本任务用例①②③中 mock 的**扩写调用返回空串**（或等价手段）——Task-09 回路同期在场时 4104<5600 必触发扩写、字数前提被推翻；stitch(['X',''])=长度不变，断言保持。
- [ ] 全量绿且总数 >794。

---

### Task-09 [T-字数收敛] draft 低带扩写回路

**文件：**
- Modify `apps/server/src/prompts/render.ts:130` 后（新增 renderExpandContinuation）
- Modify `apps/server/src/pipeline/chapter.ts:289-308`（draftStitched 后插扩写回路；版本 content/params 同步）
- Test Modify `apps/server/test/prompts/contract.test.ts`（新函数形态钉）、`apps/server/test/pipeline/chapter.test.ts`（新增 3 用例）

**接口：** Consumes `draftComplete(user)` 闭包（chapter.ts:273-288）与 `stitchSegments`（:24 import）。Produces：版本 params 可选键 `expandSegments: number`（>0 才写）；`renderExpandContinuation(writtenSoFar: string, deficitChars: number): string` 文案钉死四行 join('\n')：`【扩写任务】正文尚未达到目标字数，还差约 ${deficitChars} 字。从断点直接续写正文补足，禁止重复已写内容、禁止总结、禁止提前收尾。` / `【已写正文】` / writtenSoFar / `【从断点继续】`。仅作用 draft 轮（rewrite 轮既有 band 文案 + 缩水门行为不变）；上限 2 段；触发条件 `countChars(draftText) < Math.round(targetChars * 0.8)`（严格小于，恰 5600 不触发且 length 带 [5600,8400] 通过）。

**步骤：**
- [ ] render.ts renderStitchContinuation（:123-130）后新增 renderExpandContinuation（上述钉死文案）；contract.test 新增：`renderExpandContinuation('已写文本', 1900)` 首行含 `'还差约 1900 字'`、`indexOf('【已写正文】') < indexOf('【从断点继续】')`。核对：contract 绿。
- [ ] chapter.ts :290（draftStitched 赋值）后插入：`const lowerBand = Math.round(targetChars * 0.8);` `let draftText = draftStitched.text;` `let expandSegments = 0;` `while (countChars(draftText) < lowerBand && expandSegments < 2) { const more = await draftComplete(renderExpandContinuation(draftText, targetChars - countChars(draftText))); draftText = stitchSegments([draftText, more.text]); expandSegments++; }`；:292-301 版本 append 的 `content: draftText`；draftStitchJson 增 `...(expandSegments > 0 ? { expandSegments } : {})`；:303-306 finishStep outputJson 同步。:313 draftCharCount 自动取扩写后正文（缩水门地板随之上抬，有意强化，卡面注明）。
- [ ] 用例①（触发一次收敛）：target 7000 章，draft sequence=[`pseudoDraft(3000,'a')`, `pseudoDraft(4500,'b')`] → 终版 `countChars(content)===7500`、draft 调用数===2、版本 `params.expandSegments===1`、qc OVERALL 9 一次过 → outcome done（此断言以 pseudoDraft 非周期为前提——同 tag 短段是长段前缀，stitch「宁留重复」会原样保留 ~2960 字重叠撞 intra 硬门；DEC-2026-1201-01：拼段两槽必用不同 tag）。mock draft 不支持 sequence 时用闭包计数器 textFn。
- [ ] 用例②（带内不触发）：draft sequence=[7500 字] → draft 调用数===1、params 无 expandSegments 键。
- [ ] 用例③（两段上限）：draft sequence=[`pseudoDraft(3000,'a')`, `pseudoDraft(2000,'b')`, `pseudoDraft(2000,'c')`] → 7000 带内收敛、draft 调用数===3、expandSegments===2；再备一变体：三段后仍 <5600（第三段 `pseudoDraft(500,'d')`）→ 调用数仍 3（上限停）、expandSegments===2、流程继续进 qc。
- [ ] 落地后**回归 Task-08 三用例**（mock 槽位冲突时以两组断言同时为真为准）。
- [ ] 全量绿且总数 >794。完成通知注明：扩写每段为一次完整生成调用（实测吞吐 ~47 tok/s，单段分钟级成本），上限 2 段封顶。

---

### Task-10 [T-数据/收口] 代码批全落地后 ch7 重跑 + 三点对拍（runbook，零代码变更）

**文件：** 无源码改动。操作对象同 Task-01。
**接口：** Consumes Task-01..09 全部交付（数据面 v2 快照 + 代码批）；Produces 三点对拍表。
**依赖：** Task-01、Task-05、Task-09。

**步骤：**
- [ ] 前置自检：`curl -s http://127.0.0.1:8787/api/books/$BID` → 快照 `profiles[$PID].dims['尺度']` 非空、`freqTerms.length>=1`（Task-01 已绑，若中途解绑按 Task-01 步骤 7-8 重绑）。
- [ ] 重跑 ch7：同 Task-01 步骤 9 命令 → 202 `{runId}`，轮询至 done（扩写回路在位，耗时上限较基线上浮 ≥2 次生成调用；若 intra 硬门挂稿进 rewrite 轮再 +9min/轮——原预估偏乐观已核）。
- [ ] 读数采集：Task-01 步骤 11 同口径 a-f 六项，另加：g. 每轮 qc l0 各 checks 逐项 pass 表（重点 `intra_echo_20gram`、`word_density`、`style_drift` 含 p90 项）；h. 版本 params 的 `expandSegments`。
- [ ] 断言四条（不满足即逐项回滚排查对应 Task）：① 入库版 word_count ∈ [5600, 8400]；② 入库版 qc `intra_echo_20gram` pass===true；③ `word_density` 密度 ≥6.0/千字（fail → +1 softMajor 记录，转 OD-5）；④ computeStyleMetrics 复算入库版 p90 并与 base 对拍记录双读数；**仅当其超带时**才要求 details 含「句长p90」项名（带内时 details=『风格带内』，原断言在改善成功时反而必红——DEC-2026-1201-01 修正）。
- [ ] 三点对拍表（完成通知回报，禁引原文）：v1 基线（f8989d94：4104 入库、密度 4.6、intra 14 簇、对话比 0.089、p90 28）vs Task-01（纯数据面）vs Task-10（数据面+代码批）逐项对照；每项标注撬动层（数据面/显著性/盲区门）；无改善项列「归因候选」交主模型。

---

## 开放决策（留主模型走 decision-critic + owner；本计划各任务已按默认项钉死实现）
- **OD-1 finalize 带内偏向形态（Task-08）**：默认=硬过滤且**带内池加 L0-clean 条件**（critic 修正已采纳——纯带内硬过滤会把被 echo 硬拦的照抄稿 r2 供进书里）；备选=软降权（overall − (|charCount−target|/target)×2 再排序）。影响：f8989d94 复刻结果不变（仍选 r1），收益经 Task-09 扩写回路把 draft 推进带内且干净后兑现。
- **OD-2 draft 低带处置（Task-09）**：默认=扩写回路（≤2 段拼接）；备选=拒收（draft <0.8×target 直接 needs_human 不进 qc）。影响：扩写每段多一次分钟级调用；拒收省时但弃 3000+ 字已生成内容且无自愈机会。
- **OD-3 intra_echo_20gram 门级（Task-05）**：默认=hardFail 硬门；备选=降 softMajor。影响：硬门一票送 rewrite/needs_human（r2 级 723 簇爆发只有硬门拦得住）；softMajor 温和但可能放走爆发。
- **OD-4 章内重复阈值（Task-05）**：默认=n=20 零容忍；备选=selfHits≥K 才 fail。影响：零容忍可能误伤恰满 20 字的合法复现（口头禅/名物回环通常 <20 字触不到）；K 阈值宽容但放走小规模回环。**已钉条件（critic）**：Task-01 读数 d 增采 n=20 口径；Task-10 若出现「其他指标全好、仅 intra 挂 1–2 簇」的稿子，允许按实证放宽为 selfHits≤K（K≤2）并记决策日志。
- **OD-5 word_density 阈值与门级（Task-03）**：默认=≥6.0/千字 + softMajor；备选=升硬门或按绑定样本池密度动态定阈。影响：硬门可直送 rewrite，风险是逼出词面堆砌（L1 已有「堆砌单句」反向 finding）；动态阈更贴样本但引入逐书对拍复杂度。
- **OD-6 few-shot 扩容量（Task-06）**：默认=6 席 × ≤800 字窗口、预算 5000；备选=4 席/3500。影响：few-shot 占 prompt 比重自 46% 再上抬，iq3_s 服从性应更强，但 KV 前缀与时延同步上涨。
- **OD-7 best-selection 波及面（Task-08）**：:454 为 generate/continue **共用单点**（runMode 只影响 voiceRef :156 与 referenceText :331，不影响选版），Task-08 改动天然覆盖 continue；refine.ts 系 map-reduce 单输出、无选版概念。残余动作仅一句：确认 continue 章节同样走蓝图 targetChars 使带定义成立（计划按「成立」钉，验收时核）。
