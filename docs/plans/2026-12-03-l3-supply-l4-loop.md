# 实现计划：L3 供给层 + L4 质量环路最小面（六卡 L3-A/B/C + L4-A/B/C）

**目标：** 落地重构蓝图 §③供给层（refactor-blueprint-2026-12-02.md:60）与 §④质量环路（:62）最小面。③层=ContextService 类型化查询面（返回原文锚点不返回转述）+ 预装收缩三件（契约稳定前缀/任务块/前章尾双锚——prevTail 4000+prev2Tail 500 维持 DEC-2026-1202-03 裁定勿改）+ G1 前压测三项（查询并发/上下文长度/本地小模型工具调用失败率）+ 三级降级机器（缓存→摘要→人工补料）。④层=门拆两类（机制留代码、参数从契约绑定）+ rewrite 作者记忆（原任务+原稿+findings）+ 归因遥测（报警→契约维度标签→版本留痕→人读报告；**参数变更永远人裁决=不做自动调参**）。七枚新 flag `INKFORGE_REFACTOR_L3_SUPPLY`/`_SHADOW`、`INKFORGE_REFACTOR_L4_GATEBIND`/`_SHADOW`、`INKFORGE_REFACTOR_L4_MEM`/`_SHADOW`、`INKFORGE_REFACTOR_L4_TELEM` **缺省均 off=零行为变化**。

**架构：** 六卡纵向切片全串行。L3-A=查询面（新 `src/context/service.ts` 纯读取模块+供给失败率守卫；无 flag 无消费方=纯旁路）。L3-B=预装收缩（新 `src/context/compact.ts` 纯函数+config `draftCompact` 预算档+chapter.ts draft 分支接线+`run.notice` 两 code；主 flag=compact 装配注入面，影子 flag=只算槽集+读数入 outputJson）。L3-C=G1 前压测三项 harness+降级链验证（纯 test+scripts，零 src 触）。L4-A=门参数契约绑定（新 `src/contract/bind.ts`，l0.ts/metrics.ts 参数化+chapter.ts 接线+`run.notice` 两 code；**独立红线四项不进绑定面**）。L4-B=rewrite 作者记忆（新 `src/quality/memory.ts`+RewriteBudgets.memory 槽+chapter.ts 接线）。L4-C=归因遥测（迁移 `0022_attribution_log.sql` **独占跑**+新 `src/quality/attribution.ts`+finalize 对账钩子+人读报告端点）。依赖：L3-B/L4-A 消费已落库契约（依赖序 ①→③/④）；L4-B 独立于契约；L4-C 独立。

**规格（权威源）：**
- 蓝图 §③/§④ 全文+防线清单+权威源边界：`docs/design/refactor-blueprint-2026-12-02.md:53-54`（派生自契约 vs 独立于契约）、`:60`（③层）、`:62`（④层）、`:78-83`（不做清单——不做全自动调参闭环）、`:23-33`（失败矩阵：供给不足→三级降级+记账禁跳锚硬写）；
- 章程：`docs/design/refactor-charter-layer0.md` §2:23（模型上限阈值=单 run 工具失败 ≥3 次或 ≥30%）、§2:25（查询失败率 ≥10% 滚动窗口→降级+记账）、§2:22 与 §8（源级回落白名单边界——本批 compact/bind 取数均系「显式 skip 旧路径」，非源内回落，白名单不适用）、§4:37-39（双写对账/迁移号顺延）、§5:43-45（flag 三位置/影子单独 flag/缺省 off）、§6:49（时间盒）、§7:9（G0 检查单）；
- 独立红线 notation：`apps/server/src/contract/defaults.ts:3-18`（④层禁消费 replayRatio/tailReplayRatio/plagiarismMinChars/echoNgramLen 四项；派生自契约者仅 styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor 四项）、反向钉 `apps/server/test/contract/defaults-pin.test.ts:10-41`（锚形态=源文件字面量互证）；
- 确定收益立项：`docs/design/research-det-gains.md:7`（配比倒挂 30:1）、`:8`（正向缺失矩阵）、`:9`（flag 三位置操作化）；
- 现行锚点（2026-12-03 快照）：draft 装配 `apps/server/src/pipeline/chapter.ts:311-410`（guidanceOutcome :301-309、draftBudgets :335、guidanceBudgets :338、assembleContext :339-360、draft task 内联 :355、minCharsFloor 0.85 :433、shrinkGuardFix 文案 :473）、rewrite 装配 `chapter.ts:462-522`+`apps/server/src/pipeline/rewrite.ts:37-86`、l0 硬编码 `apps/server/src/quality/l0.ts:191`（lengthBand 0.2）/`:230-235`（replay 0.35/tail 0.20 独立红线）/`:297-302`（density ≥6）、`apps/server/src/style/metrics.ts:30-45`（drift band 0.4）、门机制 `apps/server/src/quality/gate.ts:32-101`（decideGate 判定序零触碰）、L2 指导面先例 `apps/server/src/guidance/library.ts:114-157`（resolveChapterGuidance skip 三态形态）、契约面 `apps/server/src/db/repositories/contracts.ts:6-53`（ensureContractVersion/getContractVersionByHash）、影子快照 `chapter.ts:233-242`（writePromptSnapshot 旁路容错先例）、对账钩子 `chapter.ts:636`（runTailReconcile）、迁移先例 `apps/server/src/db/migrations/0018_contract_snapshots.sql`/`0019_reconcile_anchor.sql`/`0021_operator_lib.sql`、run.notice 先例 `packages/shared/src/domain.ts:46-58`（guidance 三 code）、HTTP 端点先例 `apps/server/src/http/routes.ts:919-950`（L1 查询面三端点）+测试先例 `apps/server/test/http/contracts.test.ts`；
- 计划形态先例：`docs/plans/2026-12-03-l2-operators.md`（宪法/卡面/互斥矩阵/偏离申报五查体例）。

## G0 检查单结论（章程 §7，主审留痕 2026-12-03）

- **质量问（分层映射三问指标）：** ③层=指令预算/供给配比可测——compact 档槽合计 9800 字符 vs 现行 draft 档 47100（含 operator），slotReport 行集与 `supplyShadow` 读数可 diff；止损线=A/B 组一（G2 门）盲评不降+复文率（l0 echo 门读数）不劣化，破线即回 flag。④层=重跑收敛次数/风格漂移误报率可测——门参数绑定后 style_drift 带随契约分档（`gate_params_shadow` 差分留痕）、作者记忆注入后 rewrite 轮数收敛读数（rewrite 步数/run 对照）、归因报告支撑人裁调参（禁自动调参为验收红线）。
- **复杂度问：** 零新增用户旋钮（七 flag 为工程开关；`draftCompact` 预算档=config 常量非用户配置面；归因报告=只读端点非控制面）。
- **目标问：** 正文天花板（供给配比矫正×门参数分档×作者记忆）+外部简单度（归因报告=人读，遥测替代人肉翻日志）。
- **改动文件集+回滚点：** 见「排程与文件集互斥」矩阵；回滚点=每卡 revert 其 commit（0022 表保留无害：off 路径无写入）+ 运行时回滚=flag 置 off（off 路径与合入前逐字节同）。
- **时间盒：** L3-A 4h+1h、L3-B 6h+1h（管线接线显式放长）、L3-C 4h+1h、L4-A 5h+1h、L4-B 5h+1h、L4-C 6h+1h（迁移+遥测+端点显式放长）。
- **feature flag 与影子落点：** 七 flag 三位置登记见「全局约束」③文档处；影子读数落点——L3-B=`draft` 步 outputJson `supplyShadow` 键、L4-A=`run.notice(gate_params_shadow)`、L4-B=`rewrite` 步 outputJson `memShadow` 键、L4-C=attribution_log 表（单 flag，见偏离申报 D-2）。
- **不动资产声明：** 不改 run 语义/既有表结构（仅新增 attribution_log）/本地降级路径；不碰 decideGate 判定序与 TRUTHLESS_DIMS 降级机制（gate.ts 零触碰）；不碰 defaults.ts 独立红线四项数值与 notation；rewrite 装配旧路径仅追加 memory 可选槽（L4-B），其余零触碰；polish.ts 零触碰（排除项 3）。

## 设计决策钉值（八项）

### D-1 ContextService=纯读取+原文锚点（禁转述）

查询面返回 `SupplyAnchor{ kind, text, origin, sourceId?, truncated?, fetchedAt }`：text 恒为**原文/机械切片/机械渲染**（books.description 原文、chapter_versions.content tail 机械切片、renderCharacterCards/renderSnapshotText 模板拼接）——**禁 LLM 转述/摘要**；唯一例外=`queryWorldviewDigest`（WDIGEST 摘要，显式 `origin:'worldview_profiles.digest'` 转述标注，仅降级链与既有 wdigest 路径消费）。service 内**零 catch**（DB 错误 throw 显式暴露，禁兜底）；失败计数点=调用方（本批=测试 harness；管线消费=⑤层排除项 1）。降级机器=`SupplyQueryGuard`（滚动窗口 20、失败率阈值 0.10、工具失败阈值 ≥3 次/≥30%——常量钉死自章程 §2，**非用户旋钮**）+`escalate` 纯函数（none→cache→digest→manual 链；manual 终态=调用方必须发 notice+人工补料，**禁跳过锚注入硬写**，蓝图 :30）。

### D-2 compact 三件预装形状（L3-B）

`compactSupplySlots` 槽序钉死：**stable 区**=[hardRules(500), contractPrefix(3200)]，**volatile 区**=[prevTail(tail,4000), prev2Tail(tail,500), (operator?,400), task(1200)]——operator 紧邻 task 前一位（L2 槽位钉死不变式保留）；**prevTail/prev2Tail 预算 4000/500 逐值维持 DEC-2026-1202-03，勿改勿删**。`renderContractPrefix(body)` 行序钉死（内容钉值，执行者禁改字面）：`【契约·声线目标】`四键行（median/p90/dialogue/unique 数值）→`【契约·风格规则】`rulesText →`【契约·维度】`dims 六行 →`【契约·高频词】`freqTerms 行 →`【契约·落地词】`H/L 行；机械拼接禁转述。**worldview/characters/continuity/fewShot 不预装**（蓝图 :44/:60 字面「仅三件」；质量止损=A/B 组一，风险登记见 OPEN-2）。`draftCompact` 预算档算术锚=9800（500+3200+1200+4000+500+400）；现行 draft 档槽合计 47100（同口径含 operator 400）——收缩读数 ~79%。

### D-3 compact 契约依赖与 skip 三态（L3-B）

主 flag on 时：`run.contract_hash` 缺 → skipped('no_contract_hash')；`getContractVersionByHash` undefined → skipped('contract_row_missing')；body 坏形（缺 styleProfile/voice 键或 parse 抛错）→ skipped('contract_body_corrupt')——三态一律**显式 skip 回旧路径 + run.notice('supply_skipped')**（resolveChapterGuidance 先例同构），非源内回落、非白名单事项、禁默认值兜底。shadow 单开=只算槽集+读数不注入（影子≠切流）；主与影子同开=主优先；8k 机（pickBudgetProfile='draft8k'）不激活 compact（守卫同 guidanceActive）；compact 档 `useDigest` 判定不消费（worldview 不预装）；L2 同开时 operator 块照常进 compact operator 槽（methodSlot 收编在 compact 档天然成立——compact 无 methodSlot 槽）。

### D-4 门拆两类：机制留代码、参数从契约绑定（L4-A）

- **机制留代码**：decideGate 判定序/短路与/TRUTHLESS_DIMS 降级（gate.ts 全文件）、l0 检查项清单与 hardFail 名单（l0.ts:327）、cliche 词表/landingWords 词表装载——全部零触碰。
- **参数从契约绑定**：仅 defaults.ts 派生自契约四项 `styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor`——l0.ts input 追加可选 `bound`（四键结构）；**类型层面不设独立红线四键=结构性杜绝共源违宪**（defaults.ts notation 落地）。绑定值缺省回落=现行硬编码字面量（`?? 0.2`/`?? 6`/`?? 0.85`/metrics `band = 0.4`），flag off 时逐字节同现行。
- **独立红线恒赢**：replay 0.35/tail 0.20/plagiarism 15/echo 20 四字面量在 l0.ts **保持硬编码零触碰**（defaults-pin `ratio < 0.35` 等四锚不联动）；新增反共源测试钉死「契约 body.gateParams.replayRatio=0.9 时 l0 仍用 0.35」。
- **不入绑定面**：scoreThreshold/minGain/maxRounds（owner 旋钮=人裁决面，蓝图 :62「参数变更永远人裁决」）；cliche 敏感度/beat_coverage 目标（GateParams 无槽，契约 schemaVersion 变更归 L1 后续卡，排除项 4）。
- skip 三态同 D-3（'gate_params_skipped'）；shadow=契约四值 vs 现行硬编码差分→有差分才发 'gate_params_shadow'（事件降噪）；绑定接线仅 chapter.ts 管线（polish.ts:117 调用点不接线=恒旧参，排除项 3）。

### D-5 rewrite 作者记忆（L4-B）

记忆块三节钉死（`buildAuthorMemory`，预算 800）：`【作者记忆】`表头 → `【首轮任务】`draft task 头 200 字（截 head）→ `【首轮草稿结尾】`首轮 draft 正文尾 400 字（截 tail，保承接）→ `【累计问题】`findings 摘要行 `- [severity]（dimension）quote≤30字`（blocker→major→minor 序；去重键=dimension+quote 精确匹配；上限 6 行；贪心占剩余预算）。全空 → kind:'empty' 不产槽。槽落点=targeted 式 `original` 之后 `findings` 之前，`stable:false, keep:'head'`，预算 `RewriteBudgets.memory=800`（可选键，缺省 0=不产槽同 methodSlot 口径；rewrite 单档预算无 8k 分档故不受 pickBudgetProfile 门控——见 OPEN-3）。**full 式不注 memory**（整章重生成语义，原稿记忆由 original/worldview 承载；draftSlots 不加 memory 键=零触）。原任务持久化=draft `finishStep` outputJson 追加 `draftTaskText` 键（**仅 L4_MEM 主/影任一 on 时写**——off 时 outputJson 形状零变化；同 run 内存直读优先，resume 跨进程回读 priorSteps）。findings 跨轮累计=qc 步 outputJson.l1.findings 按 attempt 序展开+当前轮。shadow=只构建块+`memShadow` 读数入 rewrite outputJson 不注入。

### D-6 归因遥测四段链（L4-C）

**报警→契约维度标签→版本留痕→人读报告**：写入时机=每轮 qc `finishStep` 前（flag on）——l0 失败检查项每项一行（alarm='l0_check'）、l1 findings 每条一行（alarm='l1_finding'）、gate 判定恰一行（alarm='gate'）；label 映射表钉死（§Card-L4-C Task-C3 表：length→gateParams.lengthBand、replay 族→independent.*、文风贴合→styleProfile、节奏→styleProfile.axes.节奏、设定/人物一致→continuity、情节/钩子→blueprint、未知→'n/a'）；版本留痕=行带 run_id/book_id/chapter_id/chapter_no/version_id/contract_hash（契约缺席 contract_hash=NULL，label 照映射不受阻）；人读报告=`renderAttributionReport(rows)` 纯函数→markdown + GET `/api/runs/:runId/attribution`（flag off→`{enabled:false,report:''}`，端点常注册）。写入旁路容错=try/catch→`telemError` 记 finishStep outputJson（writePromptSnapshot :233-242 先例同式——遥测失败禁炸管线，章程 G1③ 只读旁路口径）。**不做自动调参**：报告只出数，无任何参数写回路径（不做清单 :80 第三条）。

### D-7 归因对账口径（章程 §4 落地申报）

operator_lib 先例（无 run 数据双写面→种子计数对账）同构：attribution_log 写点唯一=管线 qc 门点，对账=**gate 行计数守恒**——每 qc done 步恰 1 行 gate；run 尾校验 `COUNT(*) WHERE alarm='gate' AND run_id=?` === 该 run done qc 步数，漂移>0 → console.warn 显式化（禁静默；漂移触发失败矩阵「迁移错」行人工处置）。不写 reconcile_log（0019 列语义=快照对账，复用会伪造列语义——偏离申报 D-3）。幂等锚=`UNIQUE(version_id, alarm, label, anchor_key)` + INSERT OR IGNORE（resume 重跑保旧，0019 保旧同向；anchor_key 钉值见 Task-C3 SQL 注释——critic HIGH_RISK_OBJECTION 修法①：同维度多 findings 以 quote-hash 入锚防静默吞行）。

### D-8 迁移号钉 0022

0021 在案（2026-12-03 树 grep 实证），下一号=0022；发放时复核队首，若他迁移插入以主审卡面为准。迁移测试钉值联动：migrate.test.ts `toBe(21)` 现 **14 处**（:34/:94/:106/:146/:174/:217/:236/:268/:285/:345/:369/:384/:396/:408）→ 全量 `toBe(22)`；open.test.ts 3 处（L2 计划口径 :41/:74/:81）→ `toBe(22)`；0022 新用例另加 2 处 `toBe(22)`。

## 全局约束

- **行为零变更宪法：** 七 flag 缺省 off 时全部既有用例逐字节不变、零改动零删除。**钉值联动豁免文件=三件**：`test/db/migrate.test.ts`、`test/db/open.test.ts`（L4-C 迁移 toBe 22）、`test/contract/defaults-pin.test.ts`（L4-A 派生四项锚形态 `?? <值>` 联动；defaults.ts 断言与互证意图不变）——除此之外禁触任何既有断言；`test/quality/l0.test.ts`、`test/style/style.test.ts`、`test/config.test.ts`、`test/prompts/*` 仅追加零改（config.test budgets 断言系按 profile 各自 toEqual——:32/:48/:66/:86/:229/:252 实证，新增 `draftCompact` 档与顶层 flag 字段不破既有断言）。测试基线只增不减，**B0=server 967 / web 272**（2026-12-03 发放口径；执行者开工前 `pnpm -C apps/server exec vitest run` 复核记录实际值，不符停报）。web 侧零改动（run.notice 非穷举消费事实 `apps/web/src/hooks/useRunEvents.ts` 不变）。
- **flag 三位置留痕（章程 §5，七枚全登记）：** ①定义=config.ts envSchema（L3-B Task-B1/L4-A Task-A1/L4-B Task-B1/L4-C Task-C1）；②读取=chapter.ts 供给/绑定/记忆/遥测分支点（各卡接线 Task）；③文档=本节：`INKFORGE_REFACTOR_L3_SUPPLY`=on 且契约钉版在场时 draft 装配走 compact 三件预装；`INKFORGE_REFACTOR_L3_SUPPLY_SHADOW`=on 时只算 compact 槽集+supplyShadow 读数不注入；`INKFORGE_REFACTOR_L4_GATEBIND`=on 且契约在场时门参数四派生项从契约绑定；`INKFORGE_REFACTOR_L4_GATEBIND_SHADOW`=on 时只算差分+事件留痕；`INKFORGE_REFACTOR_L4_MEM`=on 时 rewrite 注入作者记忆槽并持久化 draftTaskText；`INKFORGE_REFACTOR_L4_MEM_SHADOW`=on 时只构建记忆块+memShadow 读数；`INKFORGE_REFACTOR_L4_TELEM`=on 时写 attribution_log+对账+报告端点出数（无 _SHADOW，偏离申报 D-2）。缺一即 code-review 打回。
- **config 落点=顶层字段**（wdigest/l2Operator 先例）：`l3Supply/l3SupplyShadow/l4GateBind/l4GateBindShadow/l4Mem/l4MemShadow/l4Telem` 七布尔顶层；预算档 `budgets.draftCompact`（draftDigest 先例 :78/:240）。
- **验证链硬序（每卡）：** `pnpm lint` → 定向 vitest → `pnpm -C apps/server exec vitest run` 全量 → `pnpm typecheck` → 冒烟。任一环失败即停。
- **提交：** Conventional 前缀+中文描述；执行者只 commit 不 push（全局红线）；永不 `git add -A`/`--no-verify`。
- **测试命令统一：** `pnpm -C apps/server exec vitest run <相对 apps/server 的 test 路径>`。
- **迁移规则（章程 §4）：** 0022 独占跑禁并行；幂等=CREATE TABLE IF NOT EXISTS+UNIQUE 锚 OR IGNORE；对账口径=D-7；回滚 SQL 注释内置。
- **行号口径：** 全文 `文件:行号` 为 2026-12-03 快照（HEAD 含 L2 全批）；执行时以符号锚点定位为准，行号漂移≠偏离。

## 排程与文件集互斥

```
…→ L2-A → L2-B → L2-C → 【L3-A → L3-B → L3-C → L4-A → L4-B → L4-C】全串行（队尾衔接）
```

- **衔接位置=L2-C 之后队尾**。六卡全串行：L3-B 消费 L3-A 查询面语义（compact 双锚取数同源）；L3-C 消费 L3-A/B 产物做压测；L4-A/B/C 依赖 chapter.ts 既有锚点按串行序叠加接线；L4-C 为迁移卡独占跑（全局硬红线）。六卡与前序队列卡写集交集以发放时各卡卡面为准，本计划仅声明 L3/L4 六卡内部顺序互斥。
- **外部依赖：** L3-B/L4-A 契约钉版在场（L1 CONTRACT flag）——不在场=显式 skip 旧路径（D-3/D-4），不阻断；L4-B/L4-C 无契约依赖。

**文件集互斥矩阵（串行消解交集；chapter.ts/config.ts/config.test.ts/domain.ts 多卡触均由全串行消解）：**

| 卡 | src 文件 | test 文件 | 其他 |
|---|---|---|---|
| L3-A | （新增）`apps/server/src/context/service.ts` | （新增）`apps/server/test/context/service.test.ts` | — |
| L3-B | （新增）`apps/server/src/context/compact.ts`；（修改）`apps/server/src/config.ts`、`apps/server/src/pipeline/chapter.ts`、`packages/shared/src/domain.ts`（+supply 两 code） | （修改）`apps/server/test/config.test.ts`（仅追加）；（新增）`apps/server/test/context/compact.test.ts`、`apps/server/test/pipeline/supply.test.ts` | — |
| L3-C | （新增）`scripts/eval/ctxq-pressure.mjs` | （新增）`apps/server/test/context/pressure.test.ts` | 无 src 触（压测纯 harness） |
| L4-A | （新增）`apps/server/src/contract/bind.ts`；（修改）`apps/server/src/quality/l0.ts`、`apps/server/src/style/metrics.ts`、`apps/server/src/pipeline/chapter.ts`、`packages/shared/src/domain.ts`（+gate_params 两 code） | （修改）`apps/server/test/contract/defaults-pin.test.ts`（钉值联动）、`apps/server/test/quality/l0.test.ts`（仅追加）、`apps/server/test/style/style.test.ts`（仅追加）；（新增）`apps/server/test/contract/bind.test.ts` | gate.ts 零触碰 |
| L4-B | （新增）`apps/server/src/quality/memory.ts`；（修改）`apps/server/src/pipeline/rewrite.ts`、`apps/server/src/config.ts`、`apps/server/src/pipeline/chapter.ts` | （修改）`apps/server/test/config.test.ts`（仅追加）；（新增）`apps/server/test/quality/memory.test.ts`、`apps/server/test/pipeline/memory.test.ts` | — |
| L4-C | （新增）`apps/server/src/db/migrations/0022_attribution_log.sql`、`apps/server/src/quality/attribution.ts`；（修改）`apps/server/src/pipeline/chapter.ts`、`apps/server/src/http/routes.ts`、`apps/server/src/config.ts` | （修改）`apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`（钉值联动）、`apps/server/test/config.test.ts`（仅追加）；（新增）`apps/server/test/quality/attribution.test.ts`、`apps/server/test/http/attribution.test.ts` | 迁移卡独占跑 |

---

## Card-L3-A ContextService 类型化查询面 + 供给失败率守卫

### G0 三问

- **质量问：** 查询面原文保真与守卫阈值正确性——service.test 六用例（原文逐字节/tail 切片标记/守卫三阈值/escalate 链/禁 catch）。止损线=任一原文保真断言红即停（转述=锚点语义破线）。
- **复杂度问：** 零新增用户旋钮（无 flag 无消费方=纯旁路；阈值=章程 §2 常量）。
- **目标问：** ③层供给基座——「其余类型化查询按需取」的可寻址入口；⑤层审校查询工具面的前置件。
- **回滚点：** revert 本卡 commit（纯新增文件，零既有面触）。
- **时间盒：** 4h 执行 + 1h 验收。

### Task-A1 查询面模块

**文件：** 新增 `apps/server/src/context/service.ts`

**接口（签名精确）：**

```ts
import type { Database } from '../db/open';
import type { StyleAxis, StyleDimension, StyleTermDto } from '@inkforge/shared';

export type SupplyKind =
  | 'worldview' | 'worldviewDigest' | 'characters' | 'continuity' | 'blueprint'
  | 'prevTail' | 'prev2Tail' | 'fewshot' | 'styleProfile' | 'landingWords';

/** 原文锚点（D-1）：text 恒为原文/机械切片/机械渲染，禁 LLM 转述；worldviewDigest 为唯一显式转述标注件（仅降级链/wdigest 消费）。 */
export interface SupplyAnchor {
  kind: SupplyKind;
  text: string;
  origin: string;        // 取数来源（如 'books.description' | 'chapter_versions.content#tail' | 'renderCharacterCards'）
  sourceId?: string;     // 行 id / 版本 id
  truncated?: boolean;   // 机械切片发生（tail 截取）
  fetchedAt: string;
}

export interface StyleProfileQuery {
  anchor: SupplyAnchor;  // text=merged.rulesText
  dims?: Record<StyleDimension, string>;
  axes?: Partial<Record<StyleAxis, number>>;
  freqTerms?: StyleTermDto[];
  samples?: Array<{ id: string; text: string }>;
}

// ── 类型化查询（取数语义镜像 chapter.ts 现行装配源，零 catch，错误 throw 显式暴露）──
export function queryWorldview(db: Database, bookId: string): SupplyAnchor;                       // books.description 原文
export function queryWorldviewDigest(db: Database, bookId: string): SupplyAnchor | undefined;     // worldview_profiles digest（book.worldviewDigestId；undefined=未绑定）
export function queryCharacters(db: Database, bookId: string, chapterNo: number): SupplyAnchor;   // listActiveCharacters→renderCharacterCards（机械渲染）
export function queryContinuity(db: Database, bookId: string, chapterNo: number): SupplyAnchor;   // getContinuitySnapshot→renderSnapshotText
export function queryBlueprint(db: Database, bookId: string, chapterNo: number): SupplyAnchor;    // chapter.blueprint JSON 原文（blueprintText 同式）；chapter/蓝图缺 → throw（禁兜底）
export function queryPrevTails(db: Database, bookId: string, chapterNo: number, tailChars = 4000, prev2Chars = 500): { tail: SupplyAnchor | undefined; tail2: SupplyAnchor | undefined }; // 镜像 chapter.ts:165-170 prevTexts 语义（currentVersionId→content），tail=content.slice(-N)
export function queryFewshot(db: Database, bookId: string): SupplyAnchor | undefined;             // loadStyleBundle→merged.samples 原文拼接（styleFewshotOn 门控留调用方，chapter.ts:292 同语义）
export function queryStyleProfile(db: Database, bookId: string, chapterNo: number): StyleProfileQuery | undefined; // loadStyleBundle+mergeStyleProfiles 产物
export function queryLandingWords(): SupplyAnchor;                                                // landing-words 文件原文（resolveLandingWordsPath→fs 读原文，非解析池）

// ── 供给失败率守卫（章程 §2 阈值常量钉死，非旋钮）──
export const SUPPLY_WINDOW = 20;
export const SUPPLY_FAILURE_RATE_THRESHOLD = 0.10; // 查询失败率 ≥10%（滚动窗口）→ 降级
export const TOOL_FAIL_COUNT_THRESHOLD = 3;        // 单 run 工具失败 ≥3 次
export const TOOL_FAIL_RATE_THRESHOLD = 0.30;      // 或失败率 ≥30%
export type DegradeLevel = 'none' | 'cache' | 'digest' | 'manual'; // 缓存→摘要→人工补料

export class SupplyQueryGuard {
  record(ok: boolean): void;          // 滚动窗口计数（窗口 >SUPPLY_WINDOW 弹旧）
  failureRate(): number;
  level(): DegradeLevel;              // failureRate ≥ 0.10 → 'cache'；否则 'none'（digest/manual 由 escalate 链推进）
  noteToolFailure(): void;            // 工具调用失败计数（分母=record 总数）
  toolFailCount(): number;
  toolFailRate(): number;
  toolOverThreshold(): boolean;       // count ≥3 或 rate ≥0.30（章程 §2 模型上限触发式）
}
export function escalate(cur: DegradeLevel): DegradeLevel; // none→cache→digest→manual；manual 后恒 manual（终态=调用方须 notice+人工补料，禁跳锚硬写）
```

实现钉值：各 query 内部仓储调用与现行 chapter.ts 逐点同源（booksRepo.getBook / worldviewRepo.getWorldviewDigestProfile / booksRepo.listActiveCharacters+renderCharacterCards / continuityRepo.getContinuitySnapshot+renderSnapshotText / chaptersRepo.getChapter / loadStyleBundle+mergeStyleProfiles / resolveLandingWordsPath）；`fetchedAt=new Date().toISOString()`；**零 catch、零默认值、零 LLM 调用**。

**步骤：**
- [ ] 落盘 service.ts（类型+九查询+守卫类+escalate）；核对：`grep -c "catch" apps/server/src/context/service.ts` = 0；`pnpm typecheck` 绿。

### Task-A2 查询面测试

**文件：** 新增 `apps/server/test/context/service.test.ts`（夹具：tmpdir+openDb+migrate；books/chapters/characters/continuity 种入，chapter.test.ts 同款风格）

**用例钉值（6 it）：**
1. `'原文保真：queryWorldview.text 与 books.description 逐字节一致；queryBlueprint.text=JSON.stringify(blueprint)'`。
2. `'tail 机械切片：queryPrevTails 对 >4000 字前章返回尾部 4000 字、truncated=true、tail2 取次前章 500；前章缺失 → undefined'`（镜像 prevTexts[0]/[1] 语义）。
3. `'机械渲染在场：queryCharacters 含人物名、queryContinuity 含 snapshot 渲染文本、queryLandingWords 含文件原文行'`。
4. `'守卫阈值：19 成功 1 失败 rate=0.05 → level none；18 成功 2 失败 rate=0.10 → cache；escalate 链 none→cache→digest→manual→manual'`。
5. `'工具失败阈值：3 次 noteToolFailure（分母 10）→ toolOverThreshold=true；2 次（分母 10）→ false；rate 0.30 恰触发'`。
6. `'digest 标注：queryWorldviewDigest origin 含 digest；未绑定书 → undefined'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：`pnpm -C apps/server exec vitest run test/context/service.test.ts` 全绿（≥6 it）；
- [ ] `pnpm typecheck` 绿；
- [ ] 全量 vitest 绿，总数 ≥ B0+6=973，既有用例零改动零删除（`git diff --stat` 核对）；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` → 200（本卡无 HTTP 面无接线，只验零破坏）。

---

## Card-L3-B 预装收缩三件（compact 装配）+ flag 接线

### G0 三问

- **质量问：** 供给配比可测——compact 槽合计 9800 vs 现行 47100（slotReport/supplyShadow 读数）；skip 三态与 off 逐字节由 pipeline supply.test 钉死。止损线=off 路径任一用例红即停（宪法破线）；compact 切流止损=A/B 组一盲评不降（G2 门，非本批）。
- **复杂度问：** 零新增用户旋钮（两 flag=工程开关；draftCompact=config 常量档）。
- **目标问：** 配比倒挂矫正（research-det-gains :7 实证 30:1）落地面——「契约前缀+任务+锚」三件预装。
- **回滚点：** revert 本卡 commit；运行时=flag 置 off（与合入前逐字节同）。
- **时间盒：** 6h 执行 + 1h 验收（管线接线显式放长）。

### Task-B1 config：双 flag + draftCompact 预算档

**文件：** 修改 `apps/server/src/config.ts`

**规格钉值：**
- envSchema（`INKFORGE_REFACTOR_L1_WDIGEST` 行之后）追加：

```ts
INKFORGE_REFACTOR_L3_SUPPLY: z.enum(['on', 'off']).default('off'), // 重构③供给收缩开关：on 且契约在场 → draft 装配走 compact 三件预装（缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）
INKFORGE_REFACTOR_L3_SUPPLY_SHADOW: z.enum(['on', 'off']).default('off'), // 重构③影子开关：只算 compact 槽集+读数，不注入（影子开≠切流）
```

- `AppConfig` 追加**顶层**字段 `l3Supply: boolean; l3SupplyShadow: boolean;`；`loadConfig` 返回对象追加 `l3Supply: e.INKFORGE_REFACTOR_L3_SUPPLY === 'on', l3SupplyShadow: e.INKFORGE_REFACTOR_L3_SUPPLY_SHADOW === 'on',`。
- 新预算档（`CompactBudgets` 接口 + 常量，`BUDGETS_DRAFT_DIGEST` 之后）：

```ts
export interface CompactBudgets {
  hardRules: number;
  contractPrefix: number; // 契约稳定前缀（styleRules 1000+styleDims 1600+freqTerms 600 现行三槽合计=3200）
  task: number;
  prevTail: number;   // DEC-2026-1202-03 维持 4000 勿改
  prev2Tail: number;  // DEC-2026-1202-03 维持 500 勿改
  operator?: number;  // L2 operator 槽联动（guidanceActive 时 400）
}
const BUDGETS_DRAFT_COMPACT: CompactBudgets = {
  hardRules: 500,
  contractPrefix: 3200,
  task: 1200,
  prevTail: 4000,  // DEC-2026-1202-03：维持前章 4000 不回退（勿改）
  prev2Tail: 500,  // DEC-2026-1202-03：次前章尾 500（勿改）
  operator: 400,   // L2 同开时 operator 槽（OPERATOR_SLOT_BUDGET 同值）
};
```

- `AppConfig.budgets` 追加 `draftCompact: CompactBudgets;`（draftDigest 先例；config.test 既有 per-profile toEqual 不破——发放时已核 :32/:48/:66/:86/:229/:252）；`budgets` 返回对象追加 `draftCompact: BUDGETS_DRAFT_COMPACT,`。

**步骤：**
- [ ] 六处落盘；核对：`grep -c "INKFORGE_REFACTOR_L3_SUPPLY" apps/server/src/config.ts` = 4（两 flag×定义+读取）；`pnpm typecheck` 绿。

### Task-B2 compact 纯函数

**文件：** 新增 `apps/server/src/context/compact.ts`

**接口（签名精确）：**

```ts
import type { ContractBody } from '../contract/types';
import type { ContextSlot } from './assembler';
import { assembleContext, type AssembledPrompt } from './assembler';
import type { AppConfig } from '../config';

/** 契约稳定前缀（D-2 行序钉值；机械拼接禁转述；执行者禁改表头字面）。 */
export function renderContractPrefix(body: ContractBody): string;
// 行序：【契约·声线目标】medianSentenceLen=…/p90SentenceLen=…/dialogueRatio=…/uniqueCharRatio=…
//     →【契约·风格规则】\n<rulesText> →【契约·维度】逐维「<dim>：<text>」六行
//     →【契约·高频词】freqTerms 词面顿号连接 →【契约·落地词】H：<h 顿号>；L：<l 顿号>

export interface CompactSupplyInput {
  hardRules: string;
  contractPrefix: string;
  task: string;
  prevTail: string;
  prev2Tail?: string;
  operator?: string;
}

/** compact 槽序（D-2 钉死）：stable=[hardRules, contractPrefix]；volatile=[prevTail(tail), (prev2Tail tail), (operator), task]。 */
export function compactSupplySlots(input: CompactSupplyInput, budgets: AppConfig['budgets']['draftCompact']): ContextSlot[];

/** compact 档输出预算合计（9800；estimateOutputBudget 输入用）。 */
export function compactTotalBudget(budgets: AppConfig['budgets']['draftCompact']): number;

export interface CompactShadowReading { totalChars: number; slots: Array<{ name: string; requestedChars: number; usedChars: number; truncated: boolean }> }
/** 影子读数（只算不注入）：compact 槽集 assembleContext 后出 slotReport 读数。 */
export function computeCompactShadow(input: CompactSupplyInput, budgets: AppConfig['budgets']['draftCompact'], totalBudget: number): CompactShadowReading;
```

实现钉值：`compactSupplySlots` 槽 push 语义复用 assembler ContextSlot（stable/keep 与 draft 槽同款：prevTail/prev2Tail `keep:'tail'`，其余 `'head'`；content 空串槽不产）；`computeCompactShadow` 内部 `assembleContext(compactSupplySlots(...), totalBudget)` 取 slotReport 映射。零 catch 零 LLM。

**步骤：**
- [ ] 落盘 compact.ts 四导出；核对：`pnpm typecheck` 绿；`grep -c "catch" apps/server/src/context/compact.ts` = 0。

### Task-B3 run.notice 两 code + chapter 接线

**文件：** 修改 `packages/shared/src/domain.ts`、`apps/server/src/pipeline/chapter.ts`

**规格钉值：**
- domain.ts run.notice code 枚举追加 `'supply_skipped' | 'supply_shadow'`（附加式，web 非穷举消费零破坏）。
- compact.ts 追加 `resolveCompactSupply(db, config, input: { runRow: { contractHash?: string } | undefined })`（形态=resolveChapterGuidance 先例 `guidance/library.ts:114-157` 逐点同构）：双 flag off → `{kind:'off'}`；shadow 单开 → 契约读取坏形占位 → `{kind:'shadow'}`；主 on → 契约缺席三态 skipped（no_contract_hash/contract_row_missing/contract_body_corrupt）→ 齐备 `{kind:'compiled', body}`。
- chapter.ts draft 分支（:301 guidanceOutcome 之后）追加：

```ts
// ③层供给收缩（flag INKFORGE_REFACTOR_L3_SUPPLY，缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）。
// compact=契约稳定前缀+任务块+前章尾双锚三件预装（prevTail 4000/prev2Tail 500 维持 DEC-2026-1202-03 勿改）；
// worldview/characters/continuity/fewShot 不预装（D-2）；缺席三态显式 skip 回旧路径（禁静默默认）。
const supplyOutcome = resolveCompactSupply(db, config, { runRow });
if (supplyOutcome.kind === 'skipped') {
  emit({ type: 'run.notice', runId: args.runId, code: 'supply_skipped', message: `供给收缩跳过：${supplyOutcome.reason}`, ts: now() });
} else if (supplyOutcome.kind === 'shadow') {
  emit({ type: 'run.notice', runId: args.runId, code: 'supply_shadow', message: '供给收缩影子：compact 槽集已计算（读数入 draft outputJson.supplyShadow）', ts: now() });
}
const compactActive = supplyOutcome.kind === 'compiled' && pickBudgetProfile(config.providers.local.contextWindow) === 'draft';
```

- draft task 文本与 compact 前缀计算（`draftAssembled` 之前）：抽出现行 :355 task 表达式为局部常量 `const draftTask = renderDraft(...) + ... + renderTaskSummaryBlock({...})`（**表达式逐字搬移零改写**——off 路径逐字节锚）；compact 路径 task=独立常量 `compactTask`（renderDraft 同参 + renderTaskSummaryBlock 的 styleRulesText/freqTerms/scaleDimText 取**契约 body**（styleProfile.rulesText/freqTerms/dims['尺度']））——两常量分流，off/compact 未激活时 `compactTask` 不计算（惰性求值守卫）。
- 装配分流：

```ts
const compactAssembled =
  compactActive && supplyOutcome.kind === 'compiled'
    ? assembleContext(
        compactSupplySlots(
          {
            hardRules,
            contractPrefix: renderContractPrefix(supplyOutcome.body),
            task: compactTask,
            prevTail: prevTexts.length > 0 ? prevTexts[0] : '',
            prev2Tail: prevTexts.length > 1 ? prevTexts[1] : '',
            operator: guidanceActive && guidanceOutcome.kind === 'compiled' ? guidanceOutcome.outcome.block : undefined,
          },
          config.budgets.draftCompact,
        ),
        totalBudget,
      )
    : undefined;
const draftAssembled = compactAssembled ?? assembleContext(draftSlots({ ...现行输入逐字不动... }, guidanceBudgets), totalBudget);
```

- `draftComplete` maxOutputTokens 预算分流：`compactAssembled ? estimateOutputBudget(targetChars, compactTotalBudget(config.budgets.draftCompact), config.providers.local) : estimateOutputBudget(targetChars, sumSlotBudget({ ...guidanceBudgets }), config.providers.local)`。
- 影子读数（draft `finishStep` outputJson 处，:403-407 邻位）：

```ts
const supplyShadowJson =
  supplyOutcome.kind === 'shadow' && pickBudgetProfile(config.providers.local.contextWindow) === 'draft'
    ? { supplyShadow: computeCompactShadow({ hardRules, contractPrefix: <契约体可得时 renderContractPrefix，缺席时 ''>, task: draftTask, prevTail: ..., prev2Tail: ..., operator: ... }, config.budgets.draftCompact, totalBudget) }
    : {};
// finishStep outputJson 追加 ...supplyShadowJson（缺席=零键，off 形状零变化）
```

（shadow 且契约缺席：contractPrefix='' 记账，读数仍出——影子读数非条件真值消费，resolveChapterGuidance shadow 占位先例同构。）

**步骤：**
- [ ] domain.ts 两 code + compact.ts resolveCompactSupply + chapter.ts 五处落盘；rewrite 装配段（:462-522）逐字未动（`git diff` 核对）。
- [ ] 核对：`grep -n "resolveCompactSupply" apps/server/src -r` = 2（定义+调用）；`grep -rn "INKFORGE_REFACTOR_L3" apps/server/src` 命中 config.ts + chapter.ts（三位置②留痕）；off 路径 `draftSlots` 输入对象与合入前逐字段同（`git diff` 审 :339-360 仅分流包裹不改字段）。
- [ ] 核对：`pnpm typecheck` 绿。

### Task-B4 config 单元测试

**文件：** 修改 `apps/server/test/config.test.ts`（仅追加）

**用例钉值（3 it）：**
1. `'L3 双 flag 缺省 off（零行为变化）'`——`loadConfig(LEGAL_ENV).l3Supply/.l3SupplyShadow` `toBe(false)`×2，同断言 `.refactor` toEqual 既有字面（锚定未漂移）。
2. `'INKFORGE_REFACTOR_L3_SUPPLY=on/SHADOW=on → true/true'`。
3. `'budgets.draftCompact 钉值+算术锚'`——toEqual 全字面（500/3200/1200/4000/500/400）+ 六键和 `toBe(9800)` + `prevTail`/`prev2Tail` 与 `budgets.draft` 同值断言（DEC-2026-1202-03 维持锚）。

### Task-B5 compact 单元测试

**文件：** 新增 `apps/server/test/context/compact.test.ts`（夹具：手造最小全形 ContractBody——voice 四键 20/34/0.3/0.6、styleProfile.rulesText='短句。'/dims 六键/freqTerms 两词、landingWords {h:['玉佩'],l:['剑']})

**用例钉值（6 it）：**
1. `'renderContractPrefix 行序钉值：五表头依次在场且顺序正确；voice 数值逐字渲染'`。
2. `'compactSupplySlots 槽序：stable=[hardRules,contractPrefix] 前、volatile=[prevTail(tail),prev2Tail(tail),operator,task] 后；operator 紧邻 task 前一位'`。
3. `'空串不产槽：prev2Tail/operator 缺省 → 槽名集不含该行'`。
4. `'预算截断：contractPrefix >3200 → used=3200 truncated=true keep head'`。
5. `'compactTotalBudget=9800；双锚预算钉值 4000/500（DEC-2026-1202-03 锚）'`。
6. `'computeCompactShadow：totalChars=slotReport usedChars 合计、slots 行名集与槽序一致'`。
6b. `'renderContractPrefix 非有限值占位（critic OPEN-4 条件）：voice 键=NaN → 该行渲染占位 —，输出不含 "NaN" 字样'`。

### Task-B6 管线接线测试

**文件：** 新增 `apps/server/test/pipeline/supply.test.ts`（夹具=chapter.test.ts harness 同款：tmpdir+openDb+migrate+capturing() 包装 provider+第 4 章种入+契约 fixture `ensureContractVersion(db,{bookId,hash:'h-fix',bodyJson})`+runs UPDATE contract_hash）

**用例钉值（6 it）：**
1. `'flag on+契约在场（L2 off）：draft 快照 slotReport 行名集=["hardRules","contractPrefix","prevTail","prev2Tail","task"]（无 worldview/characters/continuity/fewShot/methodSlot/operator 行）；draft user 含【契约·声线目标】'`。
2. `'flag on+L2 同开：slotReport 含 operator 行且紧邻 task 前；METHOD_SLOT_TEXT 不出现'`。
3. `'shadow 单开：draft user 与 off 逐字节一致（capturing 记录比对）；draft outputJson.supplyShadow 在场且 totalChars>0'`。
4. `'flag on+无 contract_hash：notice(supply_skipped) message 含 no_contract_hash；draft user 与 off 逐字节一致（旧路径回退）'`。
5. `'flag on+hash 指向不存在行 / body 坏形：skip+notice，旧路径逐字节'`（两断言一 it）。
6. `'flag off：draft user/快照/事件与合入前逐字节一致（零变更锚）'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：config.test + compact.test + supply.test 全绿（≥15 it）；
- [ ] `pnpm typecheck` 全仓绿；
- [ ] 全量 vitest 绿，总数 ≥ 973+15=988，既有用例除钉值联动文件外零改动零删除；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L1_CONTRACT=on INKFORGE_REFACTOR_L3_SUPPLY=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章 → draft 步 outputJson/日志可见 compact 槽集；全 flag off 重启同操作零 notice。

---

## Card-L3-C G1 前压测三项 harness + 降级链验证

### G0 三问

- **质量问：** 压测三项可复现+降级链正确触发（并发 200 全成功/长文本确定性收缩/工具失败阈值触发 escalate 至 manual 且禁跳锚）。止损线=降级链任一断言红即停（失败矩阵「供给不足」行语义破线）。
- **复杂度问：** 零新增用户旋钮（压测=harness+脚本；读数产出=G1 门动作非本批）。
- **目标问：** 章程 G1② 门准入前置件——「本地模型工具失败率+查询并发压测读数在案」的工具就绪。
- **回滚点：** revert 本卡 commit（纯新增 test/scripts）。
- **时间盒：** 4h 执行 + 1h 验收。

### Task-C1 查询并发压测（test + 独立脚本）

**文件：** 新增 `apps/server/test/context/pressure.test.ts`（并发 it）、新增 `scripts/eval/ctxq-pressure.mjs`（真实库读数脚本）

**用例/脚本钉值：**
- test it `'查询并发压测：5 书×20 章 fixture 上 200 路混合查询（queryPrevTails/queryCharacters/queryContinuity/queryBlueprint 轮转）Promise.all 全成功且零 throw'`；耗时 p50/p95 `console.info` 打印（读数格式钉：`[ctxq-pressure] n=200 p50=Xms p95=Yms fail=0`）。
- 脚本 `ctxq-pressure.mjs`：参数 `--db <路径> --n <并发数默认 200>`；只读连接（打开后不写）跑同四查询轮转，输出同格式读数行 + 非零退出码于 fail>0。**G1 门动作（非本批）**：对真库跑 `node scripts/eval/ctxq-pressure.mjs --db <INKFORGE_DATA_DIR>/inkforge.db`，读数入 G1 准入清单（章程 G1②）。

**步骤：**
- [ ] 两文件落盘；核对：`pnpm -C apps/server exec vitest run test/context/pressure.test.ts` 全绿且输出行含 `fail=0`。

### Task-C2 上下文长度压测（确定性收缩）

**文件：** 追加 `apps/server/test/context/pressure.test.ts`

**用例钉值（2 it）：**
1. `'上下文长度：worldview 20000 满载+15000 字 draft 章现行装配，system+user 总长 ≤ totalBudget（524288-8192-500）；超收仅最大 volatile 槽迭代 10%（确定性：两次装配结果逐字节一致）'`。
2. `'compact 档长文本：contractPrefix 满载 3200+前章 tail 4000 装配，槽合计 ≤ compactTotalBudget(9800) 零溢出断言'`。

### Task-C3 工具调用失败率压测 + 降级链

**文件：** 追加 `apps/server/test/context/pressure.test.ts`

**用例钉值（2 it）：**
1. `'工具失败率触发：mock 工具循环 20 调用注入 6 失败（rate 0.30）→ guard.toolOverThreshold()=true 且 escalate 至 digest→manual'`。
2. `'降级链禁跳锚：manual 级查询返回 needsHuman 语义（SupplyQueryGuard.level 链穷尽后调用方义务断言——harness 模拟 ⑤ 调用方：cache 级回 lastGood、digest 级取 queryWorldviewDigest、manual 级发 notice 记账不注入）'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：pressure.test 全绿（≥5 it）；
- [ ] `pnpm typecheck` 绿；
- [ ] 全量 vitest 绿，总数 ≥ 988+5=993；
- [ ] 冒烟：`node scripts/eval/ctxq-pressure.mjs --n 20 --db <临时目录种子库>` 输出读数行退出码 0。

---

## Card-L4-A 门拆两类：契约参数绑定（机制留代码）

### G0 三问

- **质量问：** 绑定正确性与反共源证明——bind.test 五用例（四参数生效/独立红线恒赢/skip 三态/shadow 差分/off 逐字节）。止损线=「契约 replayRatio=0.9 时 l0 仍 0.35」断言红即停（独立红线破线=共源失效）。
- **复杂度问：** 零新增用户旋钮（两 flag=工程开关；scoreThreshold/minGain/maxRounds 不入绑定面=人裁决面维持）。
- **目标问：** 风格漂移误报率——style_drift 带随契约分档（0.4 硬带→契约分档），慢热/快节奏档误报差异化可测（gate_params_shadow 差分留痕）。
- **回滚点：** revert 本卡 commit；运行时=flag 置 off（四参数回落硬编码字面量，逐字节同现行）；defaults-pin 锚联动为唯一测试文件改记。
- **时间盒：** 5h 执行 + 1h 验收。

### Task-A1 config：双 flag

**文件：** 修改 `apps/server/src/config.ts`

**规格钉值：** envSchema 追加 `INKFORGE_REFACTOR_L4_GATEBIND`/`INKFORGE_REFACTOR_L4_GATEBIND_SHADOW`（on/off 缺省 off，注释含本计划路径）；AppConfig 顶层 `l4GateBind/l4GateBindShadow`；loadConfig 读取两行。

**步骤：**
- [ ] 四处落盘；核对：`grep -c "INKFORGE_REFACTOR_L4_GATEBIND" apps/server/src/config.ts` = 4；`pnpm typecheck` 绿。

### Task-A2 绑定解析器

**文件：** 新增 `apps/server/src/contract/bind.ts`

**接口（签名精确）：**

```ts
import type { Database } from '../db/open';
import type { AppConfig } from '../config';
import { L1_GATE_PARAM_DEFAULTS } from './defaults';

/** 派生自契约四项（defaults.ts notation 白名单）；独立红线四项结构性不在场=禁消费的落地形态。 */
export interface BoundGateParams {
  styleDriftBand: number;
  lengthBand: number;
  wordDensityPerKilo: number;
  shrinkGuardFloor: number;
}

export type GateBindOutcome =
  | { kind: 'off' }
  | { kind: 'shadow'; bound: BoundGateParams; diffs: Array<{ key: keyof BoundGateParams; contract: number; current: number }> }
  | { kind: 'skipped'; reason: 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' }
  | { kind: 'bound'; bound: BoundGateParams };

/** 双 flag 消费入口（resolveChapterGuidance 先例同构）：主 on=契约 gateParams 四派生项出件；shadow=与 L1_GATE_PARAM_DEFAULTS 差分；缺席三态显式 skip。 */
export function resolveBoundGateParams(db: Database, config: AppConfig, runRow: { contractHash?: string } | undefined): GateBindOutcome;
```

实现钉值：主 on 时四键直读 `body.gateParams.styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor`；键缺/非有限正数 → skipped('contract_body_corrupt')（**禁默认值替代**，章程 §2 编译错行语义）；shadow diffs=四键逐一与 `L1_GATE_PARAM_DEFAULTS` 对比（!== 才收）；零 catch（parse 抛错转 skipped 先例同构）。

**步骤：**
- [ ] 落盘 bind.ts；核对：`grep -c "catch" apps/server/src/contract/bind.ts` = 0；`grep -n "replayRatio\|tailReplayRatio\|plagiarismMinChars\|echoNgramLen" apps/server/src/contract/bind.ts` = 0（结构杜绝锚）；`pnpm typecheck` 绿。

### Task-A3 l0/metrics/chapter 参数化

**文件：** 修改 `apps/server/src/quality/l0.ts`、`apps/server/src/style/metrics.ts`、`apps/server/src/pipeline/chapter.ts`、`packages/shared/src/domain.ts`

**规格钉值（off 时逐字节等价的回落形态）：**
- metrics.ts：`driftOverBandItems(draft, ref, band = 0.4)` 第三可选参；:38 `> 0.4` → `> band`。
- l0.ts input 追加 `bound?: BoundGateParams`（import type 自 contract/bind）；三处：
  - :191 `const band = input.targetChars * (input.bound?.lengthBand ?? 0.2);`
  - :297-302 `const dPass = density >= (input.bound?.wordDensityPerKilo ?? 6);` 且 details 文案 `≥${(input.bound?.wordDensityPerKilo ?? 6).toFixed(1)}`（off 时输出 `6.0` 逐字节同现行）；
  - style_drift 调用 :322 → `driftOverBandItems(input.draft, input.voiceRefMetrics, input.bound?.styleDriftBand)`（undefined → 默认参 0.4）。
- **独立红线四字面量零触碰**：:231 `ratio < 0.35`、:235 `tailRatio < 0.20`、:140 `minLen = 15`、:85-89 `ngrams(draft, 20)`（defaults-pin 四锚保持）。
- chapter.ts（:301 guidance 邻位追加）：

```ts
// ④层门参数契约绑定（flag INKFORGE_REFACTOR_L4_GATEBIND，缺省 off=零行为变化）：机制留代码、参数从契约绑定（蓝图 :62）。
// 仅派生自契约四项；独立红线四项禁消费（defaults.ts notation）；scoreThreshold/minGain/maxRounds 不入绑定面=人裁决。
const gateBind = resolveBoundGateParams(db, config, runRow);
if (gateBind.kind === 'skipped') {
  emit({ type: 'run.notice', runId: args.runId, code: 'gate_params_skipped', message: `门参数绑定跳过：${gateBind.reason}`, ts: now() });
} else if (gateBind.kind === 'shadow' && gateBind.diffs.length > 0) {
  emit({ type: 'run.notice', runId: args.runId, code: 'gate_params_shadow', message: `门参数影子差分：[${gateBind.diffs.map((d) => `${d.key}: 契约 ${d.contract} ≠ 现行 ${d.current}`).join('；')}]`, ts: now() });
}
const gateBound = gateBind.kind === 'bound' ? gateBind.bound : undefined;
```

- chapter.ts :433 `Math.round(draftCharCount * 0.85)` → `Math.round(draftCharCount * (gateBound?.shrinkGuardFloor ?? 0.85))`；:473 shrinkGuardFix 文案 `的 85%` → `的 ${Math.round((gateBound?.shrinkGuardFloor ?? 0.85) * 100)}%`、下限表达式同式（off 时字面输出 `85%` 逐字节同现行）；runL0Checks input（:424）追加 `bound: gateBound,`（undefined=键不透传形状零变化）。
- domain.ts run.notice code 枚举追加 `'gate_params_skipped' | 'gate_params_shadow'`。

**步骤：**
- [ ] 四文件落盘；gate.ts `git diff` = 空（机制零触碰证明）；polish.ts `git diff` = 空（排除项 3）。
- [ ] 核对：`grep -n "ratio < 0.35\|tailRatio < 0.20\|minLen = 15\|ngrams(draft, 20)" apps/server/src/quality/l0.ts` 四锚全在；`pnpm typecheck` 绿。

### Task-A4 defaults-pin 钉值联动

**文件：** 修改 `apps/server/test/contract/defaults-pin.test.ts`（唯一测试断言改动文件；defaults.ts 断言八行不动）

**规格钉值：** 锚形态联动（互证意图不变——源文件回落字面量仍须等于 defaults.ts 值）：

```ts
expect(metrics).toContain('band = 0.4');                    // styleDriftBand（默认参回落）
expect(l0).toContain('ratio < 0.35');                       // replayRatio 独立红线（不变）
expect(l0).toContain('tailRatio < 0.20');                   // tailReplayRatio 独立红线（不变）
expect(l0).toContain('?.lengthBand ?? 0.2');                // lengthBand（回落字面）
expect(l0).toContain('?.wordDensityPerKilo ?? 6');          // wordDensityPerKilo（回落字面）
expect(l0).toContain('minLen = 15');                        // plagiarismMinChars 独立红线（不变）
expect(l0).toContain('ngrams(draft, 20)');                  // echoNgramLen 独立红线（不变）
expect(chapter).toContain('?.shrinkGuardFloor ?? 0.85');    // shrinkGuardFloor（回落字面）
```

头部注释补一行：`④层绑定回落形态锚（2026-12-03 L4-A 联动；独立红线四锚不联动）。`

**步骤：**
- [ ] 联动落盘；核对：`pnpm -C apps/server exec vitest run test/contract/defaults-pin.test.ts` 绿。

### Task-A5 绑定测试

**文件：** 新增 `apps/server/test/contract/bind.test.ts`（单元：手造 GateBindOutcome 输入）；修改 `test/quality/l0.test.ts`（追加 2 it）、`test/style/style.test.ts`（追加 1 it）

**用例钉值（bind.test 5 it + l0 2 it + style 1 it）：**
1. bind `'bound 出件：契约 gateParams 四键直读透传'`。
2. bind `'skip 三态：no_contract_hash/contract_row_missing/body_corrupt（gateParams 缺键）'`。
3. bind `'shadow 差分：契约 6.0 vs 现行 6.0 无差分不出件；7.0 差分收 [wordDensityPerKilo]'`。
4. bind `'off 与 shadow 单开互斥序：主优先'`。
5. bind `'结构杜绝：BoundGateParams 键集恰四（Object.keys toEqual 四键）'`。
6. l0 `'绑定生效：bound.lengthBand=0.3 → length band=±30%；bound.wordDensityPerKilo=7 → density 阈值 7.0；bound 缺省 → 行为零变化（既有断言即锚）'`。
7. l0 `'独立红线恒赢：bound 四键全设时，replay_ngram 仍按 0.35、tail_replay 仍按 0.20、plagiarism 仍 15、echo 仍 20 判定'`（构造越线 fixture 逐项断言）。
8. style `'driftOverBandItems 第三参：band=0.2 收紧超带项；缺省 0.4 行为不变（既有断言即锚）'`。

（管线级 off 逐字节由 l0.test 既有用例+冒烟覆盖；skip/shadow 的管线 notice 断言以单元面为准，管线面在冒烟步骤人工核对 notice 输出。）

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：bind.test + l0.test + style.test + defaults-pin.test 全绿（≥9 it）；
- [ ] `pnpm typecheck` 全仓绿；
- [ ] 全量 vitest 绿，总数 ≥ 993+8=1001，既有用例除 defaults-pin 联动外零改动零删除；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_GATEBIND_SHADOW=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run → 无差分时零 gate_params 事件；全 flag off 重启零 notice。

---

## Card-L4-B rewrite 作者记忆（原任务+原稿+findings）

### G0 三问

- **质量问：** 记忆块构建确定性与注入正确性——memory.test 五+管线五（三节齐/缺任务/超预算贪心/去重上限/off-shadow 三态逐字节）。止损线=off 路径任一用例红即停。
- **复杂度问：** 零新增用户旋钮（两 flag+RewriteBudgets.memory=config 常量）。
- **目标问：** 重跑收敛次数（rewrite 轮数）——记忆供给后修订轮「知道首轮写了什么、当初任务是什么」；轮数收敛读数=G2 对照。
- **回滚点：** revert 本卡 commit；运行时=flag 置 off（零槽零键）。
- **时间盒：** 5h 执行 + 1h 验收。

### Task-B1 config：双 flag + memory 预算

**文件：** 修改 `apps/server/src/config.ts`

**规格钉值：** envSchema 追加 `INKFORGE_REFACTOR_L4_MEM`/`INKFORGE_REFACTOR_L4_MEM_SHADOW`（缺省 off，注释含本计划路径）；AppConfig 顶层 `l4Mem/l4MemShadow`；loadConfig 两行；`RewriteBudgets` 追加 `memory?: number; // ④层作者记忆槽（L4-MEM）：可选，缺省 0=不产槽（同 methodSlot 口径）`；`BUDGETS_REWRITE` 追加 `memory: 800, // ④层作者记忆（原任务 200+原稿尾 400+累计 findings 贪心）`。

**步骤：**
- [ ] 五处落盘；核对：`grep -c "INKFORGE_REFACTOR_L4_MEM" apps/server/src/config.ts` = 4；`pnpm typecheck` 绿。

### Task-B2 记忆块构建器

**文件：** 新增 `apps/server/src/quality/memory.ts`

**接口（签名精确）：**

```ts
import type { Finding } from '@inkforge/shared';

export interface AuthorMemoryInput {
  originalTask?: string;   // 首轮 draft task（draft outputJson.draftTaskText；缺席=节缺）
  originalDraft?: string;  // 首轮 draft 正文
  findings: Finding[];     // 跨轮累计（qc 步依 attempt 序展开+当前轮）
}
export interface AuthorMemoryBlock {
  kind: 'built' | 'empty';
  block: string;           // ≤800（含表头）
  sections: { task: boolean; draft: boolean; findings: number };
  totalChars: number;
}
/** 作者记忆块（D-5 三节钉值；纯函数禁 LLM）。全空 → {kind:'empty'}。 */
export function buildAuthorMemory(input: AuthorMemoryInput, budget = 800): AuthorMemoryBlock;
```

实现钉值：表头 `【作者记忆】`；节序与截断=【首轮任务】`originalTask.slice(0,200)`（head）→【首轮草稿结尾】`originalDraft.slice(-400)`（tail）→【累计问题】findings 排序 blocker→major→minor（同序内保持入参序）→去重键 `dimension+'\u0000'+quote` → 行文本 `- [${severity}]（${dimension}）${quote.slice(0,30)}` → 上限 6 行贪心（块长+1+行>800 且已收 ≥1 行即停；预算余量允许首行无条件收，全占满则 0 行合法）；任一节有内容即 kind:'built'；三节全空 → empty。零 catch。

**步骤：**
- [ ] 落盘 memory.ts；核对：`pnpm typecheck` 绿；`grep -c "catch" apps/server/src/quality/memory.ts` = 0。

### Task-B3 rewrite 槽 + chapter 接线

**文件：** 修改 `apps/server/src/pipeline/rewrite.ts`、`apps/server/src/pipeline/chapter.ts`

**规格钉值：**
- rewrite.ts：`RewriteSlotsInput` 追加 `memory?: string;`；**仅 targeted 式**在 `original` 槽之后 `findings` 槽之前插入：

```ts
if (input.memory && input.memory.length > 0 && (budgets.memory ?? 0) > 0) {
  slots.push({ name: 'memory', content: input.memory, budgetChars: budgets.memory!, stable: false, keep: 'head' });
}
```

（full 式经 draftSlots 复用无 memory 槽——**full 式 memory 缺席钉死**（D-5）；draftSlots 不加 memory 键=零触。）
- chapter.ts：draft task 常量 `draftTask`（L3-B 已抽）沿用；draft `finishStep` outputJson 追加 `...(config.l4Mem || config.l4MemShadow ? { draftTaskText: draftTask } : {})`；rewrite 步（:464 ensureStep 后）追加：

```ts
// ④层作者记忆（flag INKFORGE_REFACTOR_L4_MEM，缺省 off=零行为变化）：原任务+原稿+findings 三轮续写（蓝图 :62）。
const memOn = config.l4Mem || config.l4MemShadow;
const memOutcome = (() => {
  if (!memOn) return { kind: 'off' as const };
  const draftStep = priorSteps.find((s) => s.step === 'draft' && s.status === 'done');
  const draftTaskText = (draftStep?.outputJson as { draftTaskText?: string } | undefined)?.draftTaskText ?? draftTask;
  const draftContent = chaptersRepo.getVersion(db, draftVersionId)?.content;
  const history = priorSteps
    .filter((s) => s.step === 'qc' && s.status === 'done')
    .flatMap((s) => (s.outputJson as { l1?: { findings?: Finding[] } } | undefined)?.l1?.findings ?? []);
  const built = buildAuthorMemory({ originalTask: draftTaskText, originalDraft: draftContent, findings: [...history, ...l1.findings] }, config.budgets.rewrite.memory ?? 800);
  return built.kind === 'empty' ? { kind: 'empty' as const } : { kind: 'built' as const, block: built.block, reading: { totalChars: built.totalChars, sections: built.sections } };
})();
const memShadowJson = config.l4MemShadow && memOutcome.kind === 'built' ? { memShadow: memOutcome.reading } : {};
```

- targeted 分支 slots input 追加 `memory: config.l4Mem && memOutcome.kind === 'built' ? memOutcome.block : undefined,`（shadow 不注入）；rewrite `finishStep` outputJson 追加 `...memShadowJson`。
- 顶部 import 追加 `buildAuthorMemory`。

**步骤：**
- [ ] 两文件落盘；核对：`grep -n "buildAuthorMemory" apps/server/src -r` = 2（定义+调用）；rewrite.ts full 式分支无 memory 键（`git diff` 审）；`pnpm typecheck` 绿。

### Task-B4 记忆块测试

**文件：** 新增 `apps/server/test/quality/memory.test.ts`

**用例钉值（5 it）：**
1. `'三节齐：表头+【首轮任务】头 200+【首轮草稿结尾】尾 400+【累计问题】行序 blocker→major→minor'`。
2. `'缺任务：originalTask 缺席 → task 节缺，余节照常 built'`。
3. `'预算贪心：长 findings 列表 → 块 ≤800 且至少收 1 行；全占满时 findings=0 行合法且 kind=built'`。
4. `'去重上限：同 dimension+quote 跨轮重复去重；>6 行截 6'`。
5. `'全空 → {kind:"empty"}；sections 计数正确'`。

### Task-B5 管线接线测试

**文件：** 新增 `apps/server/test/pipeline/memory.test.ts`（夹具=chapter.test.ts harness 同款；场景=第 4 章两轮 rewrite 可跑通 fixture）

**用例钉值（5 it）：**
1. `'flag on+第 2 轮 rewrite（targeted）：rewrite 步 user 含【作者记忆】+【首轮草稿结尾】片段+【累计问题】行'`。
2. `'flag off：rewrite user 无【作者记忆】且 draft outputJson 无 draftTaskText（零变更逐字节）'`。
3. `'shadow 单开：rewrite user 无【作者记忆】（不注入）；rewrite outputJson.memShadow 在场；draft outputJson.draftTaskText 在场'`。
4. `'resume（resumeFrom="qc"）：draftTaskText 从 priorSteps outputJson 回读构建成功'`。
5. `'full 式不注入：构造 full 模式场景（hardFail）→ rewrite user 无【作者记忆】'`。
5b. `'8k 档读数（critic OPEN-3 条件）：pickBudgetProfile=8k 场景 flag on → 注入照常，rewrite outputJson 记 memShadow.originalShrink=memory 注入前后 original 槽 usedChars 降幅（观测留痕供 G2 裁 8k 是否禁用 memory；不断言具体值）'`。

**验收（验证链硬序）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：memory.test×2 + config.test 全绿（≥12 it）；
- [ ] `pnpm typecheck` 全仓绿；
- [ ] 全量 vitest 绿，总数 ≥ 1001+10=1011；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_MEM=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 两轮 → rewrite 步 user 含【作者记忆】；flag off 重启零变化。

---

## Card-L4-C 归因遥测（迁移 0022 独占）+ 人读报告

### G0 三问

- **质量问：** 写入集完整性与对账守恒——attribution.test 六用例（行集钉值/幂等/label 映射表/对账/报告渲染）+ http 两用例。止损线=对账漂移用例红即停（失败矩阵「迁移错」行：回滚迁移+排查禁手工修数）。
- **复杂度问：** 零新增用户旋钮（单 flag=工程开关；报告=只读端点）。
- **目标问：** 外部简单度——「报警→契约维度标签→版本留痕→人读报告」四段链替代人肉翻 run_steps 日志；**参数变更永远人裁决=报告只出数无写回（不做自动调参）**。
- **回滚点：** 0022 注释内回滚 SQL（DROP TABLE+DROP INDEX）；user_version 不回退旧代码零影响；代码 revert+flag off 双保险。
- **时间盒：** 6h 执行 + 1h 验收（迁移+遥测+端点显式放长）。

### Task-C1 config：L4_TELEM 单 flag

**文件：** 修改 `apps/server/src/config.ts`

**规格钉值：** envSchema 追加 `INKFORGE_REFACTOR_L4_TELEM: z.enum(['on','off']).default('off'), // 重构④归因遥测开关：on → attribution_log 写入+对账+报告端点出数（无 _SHADOW——遥测无正文交付面无切流语义，见计划偏离申报 D-2）`；AppConfig 顶层 `l4Telem: boolean;`；loadConfig 一行。

**步骤：**
- [ ] 三处落盘；核对：`grep -c "INKFORGE_REFACTOR_L4_TELEM" apps/server/src/config.ts` = 3；`pnpm typecheck` 绿。

### Task-C2 迁移 0022（独占跑）

**文件：** 新增 `apps/server/src/db/migrations/0022_attribution_log.sql`；修改 `apps/server/test/db/migrate.test.ts`、`apps/server/test/db/open.test.ts`（钉值联动）

SQL 全文钉死（规格钉值；样板=0018/0021 同构）：

```sql
-- 0022：重构④质量环路归因遥测（docs/plans/2026-12-03-l3-supply-l4-loop.md；蓝图 :62；章程 §4 新表先例 0021）。
-- attribution_log=归因遥测（报警→契约维度标签→版本留痕→人读报告；禁自动调参——表无任何参数写回消费方）。
-- 幂等锚 UNIQUE(version_id,alarm,label,anchor_key)：resume 重跑同版本重写保旧（INSERT OR IGNORE，0019 保旧同向）。
-- anchor_key=alarm+label 之外的判重键：l1_finding 行=dimension||'#'||quote sha256 前 16 字（防同维度多条不同引文 findings 撞锚静默吞行——critic HIGH_RISK_OBJECTION 修法①，DEC-2026-1203-07）；l0/gate 行=dimension 原值（l0 行 label 已含检查名）。dimension 列恒存原值且 NOT NULL DEFAULT ''（NULL 不参与 UNIQUE 判重，小项 1 同修）。
-- label 映射表钉死见计划 Task-C3（gateParams.*=派生自契约 / independent.*=独立红线（禁契约消费）/ n/a=机制项）。
-- 对账口径=gate 行计数守恒（每 qc done 步恰 1 行 gate；run 尾校验漂移>0 console.warn 显式化，D-7）。
-- 回滚：DROP TABLE attribution_log; DROP INDEX IF EXISTS idx_attribution_log_run;（user_version 不回退，旧代码零影响）
CREATE TABLE IF NOT EXISTS attribution_log(
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  book_id TEXT NOT NULL,
  chapter_id TEXT,
  chapter_no INTEGER,
  version_id TEXT NOT NULL,
  contract_hash TEXT,
  alarm TEXT NOT NULL CHECK(alarm IN ('l0_check','l1_finding','gate')),
  label TEXT NOT NULL,
  dimension TEXT NOT NULL DEFAULT '',
  severity TEXT,
  details_json TEXT,
  created_at TEXT NOT NULL,
  anchor_key TEXT NOT NULL DEFAULT '',
  UNIQUE(version_id, alarm, label, anchor_key));
CREATE INDEX IF NOT EXISTS idx_attribution_log_run ON attribution_log(run_id);
```

**迁移测试钉值联动步骤：**
- [ ] 发放时复核起点：`grep -c "toBe(21)" apps/server/test/db/migrate.test.ts`（2026-12-03 快照=**14 处**）；`grep -c "toBe(21)" apps/server/test/db/open.test.ts`（预期 3 处）。
- [ ] migrate.test.ts 全文件 `toBe(21)` → `toBe(22)`（机械全量替换）。
- [ ] open.test.ts 全文件 `toBe(21)` → `toBe(22)`（:38 标题与表清单 toContain 断言不改；attribution_log 不加清单——0018 先例同口径）。
- [ ] 新增 it（样板=migrate.test.ts「0021」用例结构）：`'0022 attribution_log 归因遥测表：user_version=22 且迁移物在场；v21 旧库升级 runs 数据 intact'`，断言：①migrate 后 user_version=22；②sqlite_master 查 attribution_log 在场、空表 COUNT=0；③模拟旧库 DROP+INSERT books/runs 行+`pragma user_version=21` 回拨；④重迁后 version=22、runs intact、attribution_log 在场且空。
- [ ] 核对：`grep -c "toBe(22)" apps/server/test/db/migrate.test.ts` = 14+2=16；两文件 `grep -c "toBe(21)"` = 0。

### Task-C3 归因模块（写入+映射+对账+报告）

**文件：** 新增 `apps/server/src/quality/attribution.ts`；修改 `apps/server/src/pipeline/chapter.ts`

**接口（签名精确）：**

```ts
import type { Database } from '../db/open';
import type { Finding } from '@inkforge/shared';
import type { L0Report } from './l0';
import type { GateDecision } from './gate';

/** label 映射（D-6 表钉死；执行者禁改键值）：
 *  l0: length→'gateParams.lengthBand'；word_density→'gateParams.wordDensityPerKilo'；style_drift→'gateParams.styleDriftBand'；
 *      shrink_guard→'gateParams.shrinkGuardFloor'；replay_ngram→'independent.replay'；tail_replay→'independent.tailReplay'；
 *      echo_20gram/intra_echo_20gram→'independent.echo'；plagiarism_ngram→'independent.plagiarism'；
 *      cliche/beat_coverage/script_consistency→'n/a'；continuity_facts→'continuity'；未知→'n/a'
 *  l1 七维: 文风贴合→'styleProfile'；节奏→'styleProfile.axes.节奏'；重复度→'independent'；
 *          设定一致/人物一致→'continuity'；情节推进/结尾钩子→'blueprint'；未知→'n/a' */
export function mapL0CheckLabel(name: string): string;
export function mapFindingLabel(dimension: string): string;

/** qc 门点写入（flag on 调用）：l0 失败项+l1 findings+gate 恰 1 行；OR IGNORE 幂等；旁路容错返回 telemError（writePromptSnapshot 先例）。 */
export function appendAttributionRows(
  db: Database,
  input: { runId: string; bookId: string; chapterId: string; chapterNo: number; versionId: string; contractHash?: string; l0: L0Report; l1: { findings: Finding[] }; gate: GateDecision },
): { telemError?: string };

/** run 尾对账（D-7 gate 行计数守恒）：漂移>0 console.warn 显式化（禁静默禁手工修数）；warn 文案须带 `[attribution-reconcile]` 前缀便于 grep（critic 保留意见采纳）。 */
export function runAttributionReconcile(db: Database, runId: string): void;

export interface AttributionRow { alarm: string; label: string; dimension: string; severity: string | null; chapterNo: number | null; createdAt: string }
export function listAttributionByRun(db: Database, runId: string): AttributionRow[];
/** 人读报告（markdown：标题/run 元信息+契约 hash+分组计数表+label TopN+明细行；只读无写回）。 */
export function renderAttributionReport(rows: AttributionRow[], meta: { runId: string; contractHash?: string; generatedAt: string }): string;
```

实现钉值：l0 行 severity=hardFail 名单内?'hard':'soft'（名单字面与 l0.ts:327 同式表）；l1 行 severity=f.severity；gate 行 `label='gate.'+action`、details_json={reasons}；全部行 details_json 尽量带 quote/comment；时间 `created_at=now ISO`；INSERT OR IGNORE（幂等锚 UNIQUE(version_id,alarm,label,anchor_key)）。anchor_key 生成：l1_finding 行=`dimension||'#'||sha256(quote).slice(0,16)`；l0/gate 行=dimension 原值（空串合法）；dimension 列恒写原值（空串兜底，禁 NULL）。

**chapter.ts 接线（qc 循环 finishStep 前，:452 邻位）：**

```ts
// ④层归因遥测（flag INKFORGE_REFACTOR_L4_TELEM，缺省 off=零写入零行为变化；参数变更永远人裁决=报告只出数）。
const telem = config.l4Telem
  ? appendAttributionRows(db, { runId: args.runId, bookId: args.bookId, chapterId: chapter.id, chapterNo: args.chapterNo, versionId: currentVersion.id, contractHash: runRow?.contractHash, l0, l1, gate })
  : {};
```

qc finishStep outputJson 追加 `...telem`；finalize 内 `runTailReconcile(db, config, args.runId);`（:636）之后追加 `if (config.l4Telem) runAttributionReconcile(db, args.runId);`。顶部 import 追加。

**步骤：**
- [ ] attribution.ts 三组函数+chapter.ts 三处落盘；核对：`grep -n "appendAttributionRows\|runAttributionReconcile" apps/server/src -r` 命中各 2（定义+调用）；off 时两调用点均有 flag 守卫（`git diff` 审）；`pnpm typecheck` 绿。

### Task-C4 报告端点

**文件：** 修改 `apps/server/src/http/routes.ts`

**规格钉值：** L1 三端点区（:919-950）之后追加：

```ts
app.get('/api/runs/:runId/attribution', async (req, reply) => {
  // ④层归因人读报告（flag INKFORGE_REFACTOR_L4_TELEM，缺省 off → {enabled:false,report:''}；只读端点无写回=不做自动调参）
  const { runId } = req.params as { runId: string };
  if (!config.l4Telem) return reply.send({ enabled: false, report: '' });
  const rows = listAttributionByRun(db, runId);
  return reply.send({ enabled: true, report: renderAttributionReport(rows, { runId, contractHash: runsRepo.getRun(db, runId)?.contractHash, generatedAt: new Date().toISOString() }) });
});
```

（`config`/`db` 在 routes 作用域的既有名称以现行为准；import 追加 `listAttributionByRun/renderAttributionReport`。）

**步骤：**
- [ ] 路由落盘；核对：`grep -n "attribution" apps/server/src/http/routes.ts` ≥ 2；`pnpm typecheck` 全仓绿。

### Task-C5 归因测试

**文件：** 新增 `apps/server/test/quality/attribution.test.ts`；新增 `apps/server/test/http/attribution.test.ts`；修改 `apps/server/test/config.test.ts`（仅追加 1 it：L4_TELEM 缺省 off+on 翻转）

**用例钉值（attribution.test 6 it）：**
1. `'label 映射表逐键：l0 十二名+l1 七维全断言（含未知→n/a）'`。
2. `'写入行集钉值：l0 两失败项+l1 两 findings+gate 一行 → 恰 5 行、gate 恰 1、version_id/contract_hash 留痕在场'`。
3. `'幂等：同 version 重复写入 → COUNT 不变（OR IGNORE 保旧）'`。
3b. `'同维度多 findings 不吞行（critic HIGH_RISK 修法①回归）：同 version 同 dimension 两条不同 quote findings → 恰 2 行；同 version 同 dimension+同 quote 重复 → 仍 1 行'`。
4. `'对账守恒：gate 行数=done qc 步数零漂移；构造漂移（手工删 gate 行）→ spy console.warn 触发'`。
5. `'旁路容错：注入坏 db（抛错桩）→ 返回 telemError 不 throw'`。
6. `'报告渲染：含「## 归因报告」标题/runId/契约 hash/分组计数/明细行；rows 空 → 含「无归因行」'`。

**http/attribution.test（2 it）：** ①flag off → `{enabled:false,report:''}`；②flag on+种 3 行 → enabled:true 且 report 含 label 字样（harness=contracts.test.ts 先例）。

**验收（验证链硬序，本批收口）：**
- [ ] `pnpm lint` 绿；
- [ ] 定向：attribution.test×2 + config.test + migrate.test + open.test 全绿（≥11 it）；
- [ ] `pnpm typecheck` 全仓绿；
- [ ] 全量 vitest 绿，总数 ≥ 1011+9=1020（server）；web 272 不变（`pnpm -C apps/web exec vitest run` 抽查）；
- [ ] `pnpm deadcode` 无新增死导出告警；
- [ ] 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L4_TELEM=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run 一章 → `curl /api/runs/<id>/attribution` 出 report 含 gate 行；全 flag off 重启 → enabled:false；回滚演练第 4 项抽演：0022 回滚注释 SQL 手工执行+重迁数据 intact。

---

## 观测口径汇总（灰度对照读数，G1/G2 门取证用）

1. **compact 注入读数**：slotReport 行名集=compact 档钉死集（`['hardRules','contractPrefix','prevTail','prev2Tail',('operator'),'task']`）→ `prompt_snapshots.slot_report_json`（灰度 run 需 L1_CONTRACT_SHADOW=on）；配比读数=槽合计 9800 vs 旧路径同 run 对照（supplyShadow.totalChars vs slotReport usedChars 合计）。
2. **supplyShadow**：draft outputJson `supplyShadow={totalChars,slots[]}`（shadow 单开时在场，user 逐字节=旧路径）。
3. **门参数差分**：run.notice `gate_params_shadow` 有差分才发；绑定生效读数=l0 details 阈值数值（如 density 阈值 7.0）。
4. **memShadow**：rewrite outputJson `memShadow={totalChars,sections}`；注入读数=prompt 快照 rewrite user 含 `【作者记忆】`；轮数收敛读数=rewrite 步数/run 对照（G2）。
5. **归因读数**：attribution_log gate 行计数对账+`/api/runs/:id/attribution` 报告；label 分布=契约维度聚类（人裁调参输入，禁自动写回）。
6. **G1 门三项读数产出方式**：并发=Task-C1 脚本真库跑；长度=Task-C2 用例读数留痕；工具失败率=Task-C3 阈值用例+章程 §2 触发式（真模型读数=G1 门动作，harness 本批交付）。
7. **量化三问落点**：指令预算=观测 1/2；重跑收敛=观测 4；风格漂移误报=观测 3（分档带差分）。

## 排除项（本批不做，列明防越界）

1. **⑤层审校/分诊对 ContextService 的消费接线**（审校=只读+查询面工具，蓝图 :65）：本批交付查询面+守卫机器+压测；工具面接线归⑤。
2. **rewrite 装配 compact 化**：L3-B 仅 draft 分支；rewrite 旧装配仅追加 memory 可选槽（L4-B），其余零触碰。
3. **polish.ts 门参数绑定**（polish.ts:117 runL0Checks 调用点不接线=恒旧参）：绑定面仅 chapter 管线，v2 视读数。
4. **cliche 敏感度/beat_coverage 目标契约化**：GateParams 无槽，契约 schemaVersion 变更归 L1 后续卡。
5. **scoreThreshold/minGain/maxRounds 契约绑定**：owner 旋钮=人裁决面（蓝图 :62）；scoreThreshold 仍走 readScoreThreshold 覆盖链零触碰。
6. **自动调参**：不做清单第三条——归因报告到人即止，无任何参数写回路径。
7. **compact 档写手侧按需供给**（worldview/characters/continuity/fewShot 以查询面供写手）：写手零工具面（:65），A/B 组一裁决后再议。
8. **归因管理面/GUI**：报告=只读端点文本；消费面=⑥层后续。
9. **降级链管线内自动接线**（cache/digest/manual 在 run 内自动切换）：机器+harness 本批交付；管线消费=⑤。
10. **prevTail/prev2Tail 预算重议**：DEC-2026-1202-03 维持 4000/500（owner 裁定勿改，双锚语义已裁）。

## 偏离申报（对任务骨架与章程惯例，主审可驳回）

- **D-1 compact 主 flag 接线进 chapter.ts（代码就绪、切流后置）**：任务骨架问「本批是否只到影子」——钉前者（L2-C 先例：注入接线与灰度切流动作分离；G2 门管 flag 翻转，不管代码在场）。
- **D-2 L4_TELEM 单 flag 无 _SHADOW**：章程 §5「影子模式单独 flag」适用于有正文交付面的新路径；遥测无交付面无切流语义（写入即观测），flag off=零行零端点数据。若主审判定仍需 _SHADOW（如对账 dry-run），须加枚举改卡。
- **D-3 归因对账不写 reconcile_log**：0019 列语义=快照对账（runs_count/snapshot_count/version_count），复用会伪造列语义；落「gate 行计数+console.warn 显式化」（operator_lib 种子计数对账同款），章程 §4 口径落地申报非豁免。
- **D-4 defaults-pin.test.ts 锚形态联动**：derived 四项锚改 `?? <值>` 形态、metrics 改 `band = 0.4`；独立红线四锚与 defaults.ts 八断言不动，互证意图保持。该文件系 Standards 评审产物，联动已在本计划 §Task-A4 全文钉死，建议主审过目后放行。
- **D-5 config.test.ts 全程仅追加**：新增 profile/flag 用例，既有 per-profile toEqual 断言零触（:32/:48/:66/:86/:229/:252 实证按 profile 断言，新增 `draftCompact` 键不破）。
- **D-6 L3-A 无 flag**：纯旁路无消费方（L2-A「无 flag 接线=纯旁路」先例同款）；⑤层接线卡再立 flag。
- **D-7 run.notice 四新 code**（supply_skipped/supply_shadow/gate_params_skipped/gate_params_shadow）：L2 三 code 附加式扩展先例同构，web 非穷举消费零破坏。

## 待裁决问题（OPEN，须主审/critic 裁后方可派卡）

- **OPEN-1「三轮续写」语义**：本计划钉「maxRounds 维持 2（config.quality.maxRounds=owner 旋钮）不改；『三轮』=记忆 findings 累计窗口跨全部 rewrite 轮（上限 6 行）」。若 owner 意图=flag on 时轮数上限提至 3（行为变更面扩大），L4-B 须加卡改 maxRounds 传导链（runRow.maxRounds 缺省源 config.quality.maxRounds，runs.ts:118）。
  - **裁决留痕（2026-12-03 主审，owner AskUserQuestion 未应答后按 critic+planner 一致推荐代裁，owner 可驳回）**：维持 planner 钉法（三轮=记忆窗口，maxRounds=2）。critic 立场=括号内是记忆内容清单非轮数指令，提轮数应走 owner 独立裁决（maxRounds 本就是 owner 旋钮）。
- **OPEN-2 compact 三件预装的字面执行**：worldview/characters/continuity/fewShot 全部退出写手预装（蓝图 :44/:60 字面），质量止损完全依赖 A/B 组一+回 flag。若主审判定 continuity（人设真值）必须保留写手侧第四槽，L3-B 卡面加槽重钉预算。
  - **裁决留痕（同上代裁，可驳回）**：按蓝图仅三件，continuity 不保留第四槽。critic 条件=G2 切流前 A/B 组一盲评须显式覆盖「人物一致性」子项读数（已记 G2 取证清单，主模型担责）；破线回滚=flag off 成本零。
- **OPEN-3 memory 槽无 8k 分档**：rewrite 单档预算无 pickBudgetProfile 门控，8k 机 rewrite 亦注入 memory 800——8k 总预算本紧（original 6000+fewShot 5000…），若须 8k 关闭须加档位判定改卡。
  - **裁决留痕（critic 条件采纳，已并入 L4-B 卡）**：维持注入不加档位门；Task-B5 追加 8k profile 断言——memory 注入后 original 槽 usedChars 降幅读数留痕（供 G2 裁「8k 是否禁用 memory」）。
- **OPEN-4 renderContractPrefix 表头文案与 buildAuthorMemory 节头文案**：内容钉值，执行者禁改字面；critic 对文案异议须派卡前定，派卡后改字面=种子同款停报事项。
  - **裁决留痕（critic 无异议；条件已并入 L3-B 卡）**：compact.test it-1 夹具追加 NaN voice 键断言——renderContractPrefix 对非有限数值输出占位 `—`（钉死，禁渲染出 "NaN" 污染 prompt）。

## 修订记录（规划期，主审留痕）

- R2（2026-12-03 critic 评议后主审处置，全条件已并入卡面，评议留痕=会话 critic 报告+DEC-2026-1203-07）：①[HIGH_RISK_OBJECTION] **采纳修法①**——幂等锚 dimension 键改 anchor_key=dimension||'#'||quote sha256 前 16 字（l1_finding 行），防同维度多条 findings 撞锚静默吞行；SQL/AttributionRow/实现钉值/Task-C5 it-3b 断言四处已改。②小项 1 同修并入——dimension 列 NOT NULL DEFAULT ''（NULL 不参与 UNIQUE 判重）。③OPEN-3 条件（8k original 收缩读数断言）并入 Task-B5。④OPEN-4 条件（NaN 占位断言）并入 compact.test。⑤OPEN-1/OPEN-2 主审代裁维持 planner 钉法（owner 未应答，可驳回）。D-2 采纳（单 flag 无 _SHADOW 合目的解释）、D-7 采纳（warn 文案带 `[attribution-reconcile]` 前缀便于 grep）。critic 通用轴：G0 过、写集互斥无洞（chapter.ts 两卡触点提示 code-review 核对 spread 顺序）、回滚/验收可复核、无超范围无漏条款。

## 修订记录（规划期，主审留痕）

- R1（2026-12-03 规划期自审修正，主审留痕）：①l0 density details 文案动态化钉 `≥${(...?? 6).toFixed(1)}`（原拟静态文案会破 off 逐字节）；②shrinkGuardFix 文案「85%」动态化同因；③defaults-pin 联动从「可选」升格为 L4-A 必做 Task-A4（driftOverBandItems 第三参必然破 `> 0.4` 锚）；④config.test 联动判定经实证降格为「仅追加」（budgets 按 profile toEqual 事实 :32-:252）；⑤migrate.test 起点核实为 14 处（L2-A 合入后 12+其新增 2）；⑥compact 档 maxOutputTokens 预算分流补钉（原拟沿用 sumSlotBudget 类型不配 CompactBudgets）；⑦full 式 rewrite 不注 memory 钉死（原拟两式均注——整章重生成语义下原稿记忆冗余）；⑧attribution 对账口径从「拟复用 reconcile_log」改为独立计数+warn（0019 列语义核查后否决，升格偏离申报 D-3）；⑨Task-B6 用例 1 断言文本清理（去除规划草稿残留字样，钉死 L2-off 场景行名集+【契约·声线目标】单断言）。

---

自审五查（writing-plans 口径，2026-12-03）：①每步骤单动作+可核对结果（grep 计数/vitest 文件/断言值/算术锚 9800/47100 齐全）=过；②签名/SQL/槽序/预算/事件 code/label 映射表/文案/断言钉值到执行者无需自行决策=过（skip 三态、主影优先级、8k 不激活、memory 三节预算、幂等锚、对账口径均钉死）；③无死行、代码块仅类型/SQL/签名/规格钉值（prefix/记忆节头=内容钉值非实现代码）=过；④写集互斥矩阵+全串行序及依据（迁移卡独占+查询面先于压测+chapter/config 多卡触由串行消解）已声明，队尾衔接留痕=过；⑤不确定点已查代码定死（migrate.test toBe(21) 14 处 grep 实证、defaults-pin 八锚全文、config.test budgets 按 profile toEqual 实证、polish.ts:117 调用点事实、routes.ts:919-950 端点先例、runs.ts:88 contractHash 映射、useRunEvents 非穷举消费 L2 已证、l0 四红线字面量行号、compact 算术 9800=500+3200+1200+4000+500+400、现行槽合计 47100 逐槽累加）=过；OPEN 四项呈主审/critic，偏离申报七项待裁，规划期自审修正九项见 R1。

## 修订记录（执行期，主审留痕）

- R3（2026-12-03 L3-B 验收期，主审裁三偏离采纳）：①supply.test it-1 断言落点 user→system——stable 槽（hardRules/contractPrefix）按 assembler 分流落 systemText（L2 批教训②同款），计划「draft user 含【契约·声线目标】」与 D-2 stable 钉值内部冲突，以 D-2 为准；②resolveCompactSupply shadow 分支携 `body?`（resolveChapterGuidance shadow 携 outcome 先例同构，免二次容错解析）；③resolveCompactSupply 含 2 处 catch=Task-B3 自身规定形态（坏形占位/显式 skip），非越界。终账 server 989/shared 37/web 272（L3-A 后 973+16 只增）。

## 修订记录（执行期续，主审留痕）

- R4（2026-12-03 L4-A 验收期，主审裁三偏离采纳）：①bind.ts「零 catch」钉值修正为「catch 仅限 JSON.parse 一处」（计划自引 resolveChapterGuidance parse 先例，「零 catch」字面与「抛错转显式 skipped」不可兼得；实测 grep catch=1 于 parse 点）；②Task-A5 用例合计=8 it（bind 5+l0 2+style 1），卡面「≥9」系笔误以计划为准；③shadow 单开+契约缺席=静默占位不出 skipped 事件（guidance 影子先例同构：shadow 读数非条件真值消费；主 on 缺席仍显式 skip 事件）。终账 server 1002（994+8 只增）；defaults-pin 八锚联动+四独立红线锚未动；gate/polish diff 空。

- R5（2026-12-03 L4-B 验收期，主审裁三偏离采纳）：①config.test +1 行 BUDGETS_REWRITE.memory:800 系 Task-B1 钉值联动必改（卡面「零既有测试改动」表述过严，以计划为准）；②it-5b 采 L4_MEM+SHADOW 双开形态（memShadowJson 门控在 l4MemShadow，单开主 flag 无读数键——留痕读数须影子在场）；③pickBudgetProfile 字面='draft8k'（计划文「8k」随现行 API）；draftTask 常量上提 draft/resume 双分支前（表达式逐字搬移，off 锚=管线 it-2 逐字节）。终账 server 1013（1002+11 只增）。
