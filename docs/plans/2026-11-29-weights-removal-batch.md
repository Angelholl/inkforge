# 融合机制减法批次（weights 退役 + L0 脚本一致性与缩水硬门）实现计划

**目标：** 按 DEC-2026-1129-01 落地三项减法/增补：①C1 删除 weights 字段（混合档案恒按绑定档案全集均分，legacy 双分支与 Σ=100 校验整套退役）；②C2 L0 增脚本（繁简）一致性检查；③C3 revised≥draft 60% 观测线升硬门。C4（rulesText/dims 双通道合并）本批仅挂账不动刀。

**架构：** C1 是贯穿 shared 类型 → server schema/routes/repo/fusion/style → web 两组件 → DB 迁移的一条纵向切面；均分语义收敛在 `style/merge.ts` 步骤 3 单点（六轴加权与席位分配代码不动，等权自动退化为平均/均席）。C2/C3 是 `quality/l0.ts` 检查项增补 + `pipeline/chapter.ts` 两处入参接线，互相共享文件故合并一卡。

**规格：** `docs/decision-log.md:928-943`（DEC-2026-1129-01 拍板四条）+ 本计划 C0 实测校准节。

## C0 对照读数（前置已落地）与事实校准

对照 run=378f107b（continue ch7→7，参数逐位复刻 6007f049：skip=1/salvage=1/maxRounds=2），已 done（2026-11-28 18:30–19:06），冻结解除。dump 与统计在会话可视化目录 `G:/zcode/.zcode/v2/visualizations/79146ddc…/`（七章文本+telemetry.json+stats.json+sensitive-handler 对照报告）。

关键读数（严格口径统计，主模型脚本复刻 `style/metrics.ts` 逐位同口径）：

| 维度 | 前六章基线（ch1–ch6） | ch7 对照 run 三版（draft/r1/r2） |
|---|---|---|
| 字数 | 2785/5546/9671/7508/8665/5511 | 4774 → 2395 → 2156（revised/draft=50%→45%，观测线 60% 两轮均挂）|
| gate 轨迹 | — | qc1 rewrite → qc2 rewrite → qc3 needs_human，reasons 全为「L0 硬失败」 |
| L0 唯一硬挂项 | — | length（目标 6000±1200；4774/2395/2156 全部低于 4800 下限） |
| style_drift | — | 三轮恒 2 softMajor：对话比 0.10–0.13 vs base 0.27；去重字符比 0.11–0.19 vs 0.07 |
| 严格拟声词 | 0/2/0/7/4/2 ≈ 近零 | 39/14/11（档案拟声规则被逐条执行，与 DEC 诊断一致） |
| finishReason | — | 三轮全 end_turn（非 length 截断，拼接回路未触发） |

**事实校准（影响 C2 设计方向，owner 拍板原表述与库内实态相反）：** DEC 载「前六章繁体/生成简体」。实测库内全链（前六章正文、style_sources 261KB 原文、绑定三档案 rules/samples、档案库、章摘要）均**简体为主**；真实差异=前六章含零星繁体残留字（後 16–30/章、麼 5–43/章、裡 7–79/章、髮 1–5/章、鬆 1–2/章，占比 0.2%–1.4%），而生成版繁体残留为零（比基线还「干净」）。故 C2 语义定为**「草稿脚本须与参考语料主导脚本一致」**（参考语料自适应判定，不锁死方向；对本书=拦繁体化与混用）。若 owner 实为期望繁体输出，属库内语料层改造另案，不属本检查项。

## 全局约束

- 测试基线 server 721 / web 234 / shared 34，只增不减（退役行为的用例删除须以新钉值用例补足并净增）。
- 验证链硬序：静态检查（三包 typecheck）→ 定向测试 → 全量测试 → 冒烟（server 可起、health 200）→ 安全深扫比基线零新增。
- 执行者只 commit 不 push；push 等 owner 实测点头（且前面压着 seed注入批/文本化批/draftText 裁撤共 12 枚未推提交一并等令）。
- 所有涉《阿美》数据的卡面带「不连主库（apps/server/data/inkforge.db）/ 输出与提交正文禁引原文 / 测试自持夹具」三条款。
- GUI 变更提交注明「GUI 未实测」，owner 批次收口一次测（owner 令）。
- 指纹：`InjectionFace.styleBinding` 去 weights 键后指纹值必变——既有未确认融合门首次 confirm 将 409（陈旧指纹），GET 重取即刷新，预期行为，在测试与提交信息注明。
- 0011 迁移注释已预留回滚路径（DROP COLUMN，SQLite ≥3.35；better-sqlite3 13 自带 ≥3.44 ✓）。
- DEC-2026-1117-05 条款修正以执行留痕补记落 decision-log（主审验收后亲写，不改原条文）——非执行者工作。

## 派卡序与通道

- **任务 1（C1）**：含数据库迁移 → hy4 禁入卡型 → 派 **ZCode Agent（code-Executor）**。
- **任务 2（C2+C3 合并卡）**：无迁移、非核心路由 → 限时窗内派 **opencode/hy4-flash-free**（派前跑 dispatch_guard --check）；与任务 1 串行（两卡都改 `pipeline/chapter.ts`、`quality/l0.ts`，文件集不互斥）。
- 卡面各落 `docs/design/card-weights-removal.md`、`docs/design/card-l0-augment.md`，按 dispatch-discipline 模板四条。

## 任务 1：C1 weights 退役（只保留高级设置每维 dimsSource）

**文件：** Modify `packages/shared/src/fusion.ts`、`packages/shared/src/api.ts`、`apps/server/src/http/schemas.ts`、`apps/server/src/http/routes.ts`、`apps/server/src/fusion/apply.ts`、`apps/server/src/fusion/fingerprint.ts`、`apps/server/src/fusion/tension.ts`、`apps/server/src/db/repositories/books.ts`、`apps/server/src/style/merge.ts`、`apps/server/src/pipeline/chapter.ts`、`apps/web/src/components/FusionGateDialog.tsx`、`apps/web/src/pages/BookDetailPage.tsx`；Create `apps/server/src/db/migrations/0017_drop_style_weights.sql`；测试 Modify/Create 见清单。

**接口：** Produces——`StyleBinding`（books.ts:135-143）失去 `weights` 键；`StyleBundleV2`（merge.ts:42-56）失去 `weights?` 键；`buildStyleBundle` 参数面失去 `weights`；`TensionRow/TensionRowDto.lever` 收窄为 `'dim' | 'none'`；`mergeStyleProfiles` 步骤 3 恒等权。Consumes——无（批内首个任务）。

**改动决策（逐点，行号为 2026-11-29 实测）：**

1. `packages/shared/src/fusion.ts`：:27 lever 联合收窄 `'dim' | 'none'`；:26 注释改为「落点两类：dim=该维改跟随档案 / none=门外无旋钮（占比=类落点随 weights 退役归 none，DEC-2026-1129-01④）」；:30 profileId 注释与字段随 lever='weights' 语义一并删除（`profileId` 字段仅 weights 行使用——删字段）；:68 `FusionGateConfirmBody.styleBinding.weights` 删除；`nudgeWeights`（:96-115）整体删除（含导出）。
2. `packages/shared/src/api.ts`：:342 `StyleBindBody.weights?` 删除（:343 注释随删）；:350 `StyleBindingDto.weights` 删除（:349 注释改「混合档案恒按绑定全集均分（DEC-2026-1129-01④），无比例字段」）。
3. `apps/server/src/http/schemas.ts`：:86 weights 行删；:90 superRefine 触发条件里 `v.weights !== undefined` 移除（其余三键保留）；:128-139 规则 8 整块删除；:395 weights 行删；:414-423 规则块删。zod strip 模式静默剥未知键（draftText 裁撤先例 8b9b9c8 同款兼容），旧客户端带 weights 提交=200 且按均分落库。
4. `apps/server/src/http/routes.ts`：:371 绑定对象去掉 `weights: {}`；:938 注释更新；:943 weights 提取行删；:959 weights 透传删；:1399-1403 张力行 weights 映射块整体删除（`profileName` 不再产生；占比= 行已归 none，`row.lever !== 'weights'` 分支恒真可简化为直接透传 rest）。
5. `apps/server/src/fusion/apply.ts`：:23 `ConfirmDecisions.styleBinding.weights` 删；:62 解构去 weights；:77 `buildStyleBundle` 的 weights 参数删；:79 `setBookStyleBinding` 实参去 weights。
6. `apps/server/src/fusion/fingerprint.ts`：:11 注释改「（含 dimsSource；比例字段已退役 DEC-2026-1129-01④）」。
7. `apps/server/src/fusion/tension.ts`：:23 lever 联合收窄 `'dim' | 'none'`；`profileName` 字段删除；:101-104 `占比=` 分支改 `return { lever: 'none' }`（行本身仍解析保留、冲突照常呈现，仅无把手——owner 建议的「绑定档案全集均分语义」落点：比例恒均分、无单档旋钮可调）。
8. `apps/server/src/db/repositories/books.ts`：:140 `StyleBinding.weights` 字段删（:141 注释改均分语义）；:160 `weightsJson` 行删；:161/:170 两条 INSERT 去掉 weights_json 列与值；:186 SELECT 去 weights_json；:195 返回对象去 weights。
9. `apps/server/src/db/migrations/0017_drop_style_weights.sql`（新建）：`ALTER TABLE book_style_profiles DROP COLUMN weights_json;` 头注释注明 DEC-2026-1129-01④、存量比例语义不可逆退役（owner 已接受）、回滚=重建列（数据不可恢复）。
10. `apps/server/src/style/merge.ts`：:53 `StyleBundleV2.weights?` 删（:51-52 注释改「比例字段已退役，旧快照残留键被 parse 剥弃、合并恒均分」）；`buildStyleBundle`（:84 起）参数与写入面去 weights；步骤 3（:236-252）双分支整段替换为等权赋值：`for (const id of ids) weights.set(id, 1);`——注释「DEC-2026-1129-01④：混合档案恒按绑定档案全集均分；legacy 贡献维数计权与 Σ=100 加权路径整套退役」。步骤 4 六轴加权与步骤 7 席位分配**不动**（等权时自动=平均/均席，余数平手由既有 sort 稳定性保绑定序）。
11. `apps/server/src/pipeline/chapter.ts`：:136 回落绑定对象去 `weights: {}`。
12. `apps/web/src/components/FusionGateDialog.tsx`：:27 `StyleChoice` 收窄 `'keep' | 'dims'`；:59/:62 weights state 删；:66 weightsBefore 删；:68 legacyWeights 判定删；:90-97 weightsDirty 与提交体 weights 删（styleBinding 四键改三键 primary/aux/dimsSource）；配方区比例输入 UI 块整删；:126-153 张力行 weights 分支删（占比= 行按 none 类渲染）；`nudgeWeights` import 删。
13. `apps/web/src/pages/BookDetailPage.tsx`：:139 `normalizeWeights` 导出函数删；:189 绑定类型去 weights；:203-206 rawWeights/weightsTouched state 删；:215 绑定变更重置逻辑删；:269-271 提交体 weights 块删；比例输入区 UI 删。
14. `apps/web/src/api/client.ts`：无直接 weights 引用，随 shared 类型编译过即可，不单独改。

**测试决策（基线只增不减）：**

- 删（退役行为用例）：`test/style/merge.test.ts` 加权/legacy 双分支用例；`test/http/style.test.ts` Σ=100 400 用例；`packages/shared/test/fusion.test.ts` nudgeWeights 用例；web 两组件比例区用例。
- 增（新语义钉值，净增≥删数）：merge.test 三档案等权 → 六轴=round(平均)、席位=SAMPLE_QUOTA 均分余数按绑定序；旧快照带 weights 残留键 → 均分不变（dead key 钉）；repositories.test 迁移后 `PRAGMA table_info(book_style_profiles)` 无 weights_json 且绑定 roundtrip 无 weights 键；style.test PUT 带 weights 键 → 200 剥键均分落库、不带 weights 正常绑；fusion-gate.test confirm 带 weights → 剥键成功、占比= 张力行 lever='none' 无 profileId、指纹变化触发 409 后 GET 刷新可 confirm；tension.test 占比= → {lever:'none'}；fingerprint.test pinned 哈希更新（值必变，属预期）。
- 定向命令（卡面验收区用，仓库根执行）：`pnpm --filter @inkforge/shared test && pnpm --filter server test -- --run style merge tension fingerprint fusion-gate repositories`（按仓库实际 filter 名校正）+ `pnpm --filter web test -- --run FusionGateDialog BookDetailPage`。

**约束：** 不连主库；测试自持夹具（内存库走 migrate 全量）；只 commit 不 push；提交信息注明「GUI 未实测」。

## 任务 2：C2+C3 合并卡——L0 增 script_consistency 与 shrink_guard

**文件：** Create `apps/server/src/quality/scriptCheck.ts`、`apps/server/test/quality/scriptCheck.test.ts`；Modify `apps/server/src/quality/l0.ts`、`apps/server/src/pipeline/chapter.ts`、`apps/server/test/quality/l0.test.ts`、`apps/server/test/quality/gate.test.ts`。

**接口：** Consumes——任务 1 产出（`chapter.ts` 绑定对象已无 weights，L0 输入面在 :300-330 组装区）。Produces——L0 输入新增 `referenceText?: string` 与 `minCharsFloor?: number`；新检查名 `'script_consistency'`、`'shrink_guard'` 入 L0CheckName 联合与硬失败名单（l0.ts:6/:223）。

**C2 改动决策：**

1. `scriptCheck.ts` 新模块，导出三项：
   - `SCRIPT_PAIRS: Array<[string, string]>`——高频繁简配对表（约 120 对起步，含 C0 实测残留族 後/麼/裡/髮/鬆/雲 及 說話學時見開關頭個過還進動聽 對氣經來們讓談錯覺 車馬門風飛龍愛樂實條 等常用族；同形字不入表）。
   - `classifyScript(text: string): 'trad' | 'simp' | 'mixed' | 'insufficient'`——tradHits/simpHits 按 SCRIPT_PAIRS 计数；hits 和 <20 → 'insufficient'；trad>simp×3 → 'trad'；simp>trad×3 → 'simp'；否则 'mixed'。
   - `checkScriptConsistency(draft: string, referenceText: string): { pass: boolean; softMajor: boolean; details: string }`——语义（阈值均由 C0 实测校准，注释注明 DEC-2026-1129-01③ 与实测依据）：reference 非 trad/simp（mixed/insufficient）→ pass「参考语料脚本不明，跳过」；draft 'insufficient' → pass；draft 'mixed' 或 draft 判定 ≠ reference 判定 → 硬失败「脚本不一致：草稿=X 参考语料=Y」；判定相同但相反脚本字符数 > max(15, 草稿字数×3%) → softMajor「残留超阈（基线实测残留上限 1.4%，阈值取 2 倍余量）」；否则 pass。
2. `l0.ts`：输入接口（:133 voiceRefMetrics 旁）增 `referenceText?: string`；:6 name 联合与 :223 硬失败名单增 `'script_consistency'`；检查体插在 style_drift 之前（:216 前）——`referenceText` 缺省/空串则跳过不产检查项（与 voiceRefMetrics 同款守卫）；softMajor 时计入既有 `softMajors` 计数。
3. `chapter.ts`：L0 输入组装区（voiceRefMetrics 传入处 :324 附近）增 `referenceText: runMode === 'continue' && prevTexts.length > 0 ? prevTexts.join('\n') : undefined`（与 voiceRefMetrics 同一三元守卫，零新数据源——prevTexts 已在手）。
4. 重写提示补一行（chapter.ts:359 echoFix 同款模式）：`scriptFix = l0 检查 script_consistency 未过 ? '正文脚本必须与前文完全一致（简体/繁体不得混用），逐字清除相反脚本字符。' : ''`，拼接进既有修订指令串。

**C3 改动决策：**

1. `l0.ts`：输入增 `minCharsFloor?: number`；检查体在 length 检查旁（:140-150 区）——`minCharsFloor` 存在且 `charCount < minCharsFloor` → 检查项 `{ name: 'shrink_guard', pass: false, details: 'revised=X < 下限=Y（原草稿 60% 观测线升硬门，DEC-2026-1129-01③）' }`；不存在则产 pass 项（minCharsFloor 仅修订轮传入，起草轮恒不传=不产该项）。入 :223 硬失败名单。gate.ts **零改动**——hardFail → rewrite（轮未满）否则 needs_human 的既有口径即 DEC 要求的语义。
2. `chapter.ts`：修订轮 L0 输入增 `minCharsFloor: Math.round(draftCharCount * 0.6)`（draftCharCount=本轮管线起草版字数，循环作用域已在手；仅 version.kind==='revised' 时传入）。重写提示补一行（:365-366 既有字数指令串内追加）：`修订不得缩水：本轮正文字数必须 ≥ 原草稿的 60%（原草稿 X 字，下限 Y 字），只许修问题不许整段删减。`

**测试决策：**

- 新 `test/quality/scriptCheck.test.ts`：classifyScript 四态各一例（钉值文本自持，如「他说的话」simp /「他說的話」trad / 混合 / <20 字 insufficient）；checkScriptConsistency：ref=simp+draft=trad → 硬失败；ref=simp+draft=simp+残留 16 字/1000 字（>max(15,30) 否——用 5% 例）→ softMajor；ref=mixed → pass 跳过；残留=基线量级（≤max 阈）→ pass。
- `test/quality/l0.test.ts` 增：script_consistency 硬失败时 l0.hardFail=true；softMajor 时 softMajors+1；referenceText 缺省不产检查项。shrink_guard：revised 2156/4774 例 → 挂；floor 内 → 过；draft 轮不产项。
- `test/quality/gate.test.ts` 增：shrink_guard 硬挂 + 轮未满 → rewrite；轮尽 → needs_human（口径钉值）。
- 定向命令：`pnpm --filter server test -- --run quality/l0 quality/gate quality/scriptCheck`。

**约束：** 不连主库、输出禁引原文、测试自持夹具；只 commit 不 push。

## C4 挂账（本批不动刀）

rulesText/dims 双通道合并＝大手术 → backlog。仅在本计划与 decision-log 补记中登记，不产卡。

## 自审五查

1. **规格覆盖**：拍板①对照组重跑=C0 已落地（本计划 C0 节+sensitive-handler 报告）；②legacy 双分支退役+DEC-1117-05 补记=任务 1 第 10 点+主审补记；③L0 繁简+60% 硬门=任务 2；④weights 删除/均分/Σ=100 退役/张力行重锚/UI 随退=任务 1 第 1-13 点。C4 挂账明确。无缺口。
2. **步骤扫描**：每点给出文件+行号+精确改法；均分实现唯一可写（等权赋值）；阈值与签名钉死。无死行。
3. **类型一致**：`'dim' | 'none'` 在 shared/fusion.ts 与 tension.ts 两处同收窄；StyleBinding 无 weights 后 apply.ts/routes.ts/chapter.ts/fingerprint.ts 消费面同步；L0 输入两新键名统一 `referenceText`/`minCharsFloor`。
4. **输入类**：旧快照残留 weights 键（dead key 钉测试）、旧客户端带 weights 提交（zod 剥键钉测试）、空参考语料/首章无 prevTexts（跳过语义）、占比= 张力行在无绑定时（既有 none 渲染路径）、极短草稿（insufficient 跳过）——均配测试。
5. **比例**：计划以决策点+测试决策表达，未抄函数体；行号盘点来自实测 grep，卡面（docs/design/）将从本计划生成并自带模板四条。
