# 卡 C1：契约编译器——六源聚合+纯函数编译+canonical 钉版（重构①契约层串行链第二环）

**根因/背景：** 重构蓝图 §① 要求六源（description/八维/词表/fewshot/voiceRefMetrics/styleRules）编译为版本化、可重导出、hash 钉版契约（docs/plans/2026-12-03-l1-contract.md Card-C1）。本卡纯新增模块零接线：`compileContract` 纯函数（canonical 键序+sha256）、`collectContractSources` 六源聚合（复刻现行管线读取链）、门参数默认值镜像。**行为零变更**：无任何既有代码消费本模块，缺源即抛错是宪法（失败矩阵「契约编译错」行操作化：禁默认值兜底，catch-fallback=违宪）。

**改动文件集（互斥声明：全新增，与既有文件零交集；C0 已交付 0018 表但本卡不读不写库表）：**
- 新增 `apps/server/src/contract/types.ts`、`apps/server/src/contract/defaults.ts`、`apps/server/src/contract/compile.ts`、`apps/server/src/contract/collect.ts`
- 新增 `apps/server/test/contract/compile.test.ts`、`apps/server/test/contract/collect.test.ts`、`apps/server/test/contract/defaults-pin.test.ts`

**改法（先红后绿：先落全部测试跑红，再落实现转绿）：**

## 1. types.ts + defaults.ts（接口与镜像，签名逐字）

```ts
// types.ts
import type { StyleAxis, StyleDimension, StyleTermDto } from '@inkforge/shared';

export interface GateParams {
  styleDriftBand: number;      // 现行字面 0.4（style/metrics.ts:38）
  replayRatio: number;         // 0.35（quality/l0.ts:231）
  tailReplayRatio: number;     // 0.20（quality/l0.ts:235）
  wordDensityPerKilo: number;  // 6.0（quality/l0.ts:297-302）
  shrinkGuardFloor: number;    // 0.85（pipeline/chapter.ts:384/:423、l0 shrink_guard）
  lengthBand: number;          // 0.2（quality/l0.ts:191）
  plagiarismMinChars: number;  // 15（quality/l0.ts:140）
  echoNgramLen: number;        // 20（quality/l0.ts:85-89）
  budgetProfile: 'draft' | 'draft8k'; // pickBudgetProfile(config.providers.local.contextWindow)（config.ts:163-165）
}

export interface ContractSources {
  bookId: string;
  compileChapterNo: number;    // run 级编译取 chapterScope.from；重放按此同值重采
  description: string;         // books.description
  style: {                     // loadStyleBundle → mergeStyleProfiles(bundle, compileChapterNo) 产物（style/merge.ts:168/:178）
    primaryProfileId: string;
    auxProfileIds: string[];
    dimsSource: Record<string, string>;
    bundleBoundAt: string | null;
    rulesText: string;
    dims: Record<StyleDimension, string>;
    axes: Partial<Record<StyleAxis, number>>;
    metricsJson: string;       // merged.primaryMetricsJson 原文（voice 解析输入 + provenance hash）
    terms: StyleTermDto[];
    freqTerms: StyleTermDto[];
    sampleIds: string[];       // merged.samples 的 id 列表（样本文本不入契约；档案行 version+1 不可变、新蒸馏新 id，漂移必经 id 传导）
  };
  landingWords: { h: string[]; l: string[] }; // ParsedLandingWords 池快照（quality/landing-words.ts:7-11，sections 不入）
  styleFewshotOn: boolean;     // books.style_fewshot_on
  gateParams: GateParams;
}

export interface ContractBody {
  schemaVersion: 1;
  sources: {
    bookId: string;
    compileChapterNo: number;
    descriptionSha256: string;
    style: { primaryProfileId: string; auxProfileIds: string[]; dimsSource: Record<string, string>; bundleBoundAt: string | null; sampleIds: string[]; metricsSha256: string };
    landingWordsSha256: string;
  };
  styleProfile: { rulesText: string; dims: Record<StyleDimension, string>; axes: Partial<Record<StyleAxis, number>>; terms: StyleTermDto[]; freqTerms: StyleTermDto[] };
  voice: { medianSentenceLen: number; p90SentenceLen: number; dialogueRatio: number; uniqueCharRatio: number }; // StyleMetrics 目标向量（style/metrics.ts:1-6 四键序）
  fewshot: { enabled: boolean };
  landingWords: { h: string[]; l: string[] };
  gateParams: GateParams;
  priority: { derived: string[]; independent: string[] };
  operatorInput: Record<string, never>; // ②层预留空槽，本批恒 {}
}

export interface ContractCompilation { hash: string; bodyJson: string; body: ContractBody }

export class ContractSourceError extends Error { constructor(public readonly source: string, message?: string) }
```

```ts
// defaults.ts
import type { GateParams } from './types';

/** 门参数默认值镜像：与现行硬编码字面量逐值核对（④层消费时改单一真值源接线，本批 L1 只携带不消费）。
 *  【改动本值须同步④层接线卡】反向钉值测试 test/contract/defaults-pin.test.ts 会对源文件字面量互证，单边漂移即红。 */
export const L1_GATE_PARAM_DEFAULTS: Omit<GateParams, 'budgetProfile'> = {
  styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6.0,
  shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20,
};
```

落盘后执行者须逐条打开 metrics.ts:38、l0.ts:140/:191/:231/:235/:297-302、chapter.ts:384 复核九值字面量——发现与镜像不一致即停报，不得擅自改值。

## 2. compile.ts（纯编译函数）

```ts
export function compileContract(sources: ContractSources): ContractCompilation;
// hash = createHash('sha256').update(bodyJson).digest('hex')（fusion/fingerprint.ts:21-23 同式）
// bodyJson = JSON.stringify(body)，body 以单一对象字面量按下列键序构造（键序即 canonical 序，增删或改序=hash 变）：
//   schemaVersion → sources → styleProfile → voice → fewshot → landingWords → gateParams → priority → operatorInput
```

- **缺源校验（禁兜底）——逐项抛 `ContractSourceError`，`source` 字段钉死**：`description`（空串）、`style`（防御 `!sources.style`）、`style.rulesText`（trim 空串）、`style.dims`（任一键 trim 空串）、`voice`（metricsJson `JSON.parse` 非 object 或四键任一非有限正数，source 名 `voice`）、`landingWords`（h+l 合计 0 条）。**允许空清单（显式，不抛）**：`axes`（Partial 本性）、`terms`/`freqTerms`/`sampleIds`（空数组=管线条件槽缺席语义，chapter.ts:272-275 同口径）、`styleFewshotOn`（boolean 恒有效）。
- `body.sources.descriptionSha256`=sha256(sources.description)；`metricsSha256`=sha256(sources.style.metricsJson)；`landingWordsSha256`=sha256(JSON.stringify({h,l}))（同 canonical 手法）。
- `priority` 钉值清单（blueprint §① 权威源边界逐字操作化，不改写措辞）：`derived` = `['正向指导槽', 'QC正向核对项', 'style_drift阈值', 'cliche敏感度', 'beat_coverage目标', '字数带']`；`independent` = `['echo/replay/plagiarism 绝对红线', 'L1 外部量规', '人工盲评']`。
- hash 计算禁引入 salt/前缀；禁任何 `?? 默认值` 于源字段访问路径；`grep -n "catch" compile.ts` 仅允许 voice 解析 try 一处（parse 后必须 rethrow 为 ContractSourceError，不得回落默认向量）。

## 3. collect.ts（六源聚合器）

```ts
export function collectContractSources(db: Database, bookId: string, config: AppConfig, chapterNo: number): ContractSources;
// 读取链（逐条复刻现行管线行为，chapter.ts:136-185 同源同序；任一环缺失即抛 ContractSourceError，禁兜底）：
// 1. booksRepo.getBook(db, bookId) → undefined 抛 'book'；description='' 抛 'description'
// 2. booksRepo.getBookStyleBinding(db, bookId) ?? (book.styleProfileId ? { primaryProfileId: book.styleProfileId, auxProfileIds: [], dimsSource: {} } : null)（chapter.ts:164-165 同式）
// 3. loadStyleBundle(db, { styleProfileId, styleSnapshotJson })（merge.ts:168）→ undefined 抛 'style'
// 4. mergeStyleProfiles(bundle, chapterNo)（merge.ts:178）
// 5. voice 源=merged.primaryMetricsJson，空串回落 getLatestProfile(db, merged.primaryProfileId).metrics_json（chapter.ts:169-183 generate 链同式）；两步皆不可解析为四键有限正数 → 抛 'voice'
// 6. loadLandingWords(resolveLandingWordsPath())（l0.ts:61、landing-words.ts:101）→ h+l 合计 0 抛 'landingWords'
// 7. gateParams = { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: pickBudgetProfile(config.providers.local.contextWindow) }
```

step5 回落链末端必须以 throw 收口（与 chapter.ts 的 `?? undefined` 容错差异=本卡宪法要求，注释写明）。样本席位旋转依赖 chapterNo：merged.samples 须映射出 id 列表（`sampleIds`），文本不入。

## 4. 测试（先红）

**compile.test.ts（4 it）：**
1. `'同输入同 hash：两次编译 hash 与 bodyJson 逐字相等'`——最小合法 sources 夹具（dims 用 `Object.fromEntries(STYLE_DIMENSIONS.map(d=>[d,'x']))` 补满；voice 四键有限正数；landingWords h/l 各 ≥1 条），编译两次 `toBe` 相等；`hash` 匹配 `/^[0-9a-f]{64}$/`。
2. `'任一源变 hash 变：16 项扰动表'`——单 it 内循环扰动清单，逐项断言 hash ≠ 基线：`description`、`compileChapterNo`、`style.rulesText`、`style.dims` 任一键、`style.axes` 任一键、`style.metricsJson`、`style.terms`、`style.freqTerms`、`style.sampleIds`、`style.dimsSource`、`style.auxProfileIds`、`style.primaryProfileId`、`landingWords.h`、`landingWords.l`、`styleFewshotOn`、`gateParams.styleDriftBand`（其余 8 个门参数字段任抽 1 复验）。
3. `'缺源抛错：ContractSourceError.source 逐项钉值'`——description 空串→`'description'`；rulesText 空串→`'style.rulesText'`；dims 一键空→`'style.dims'`；metricsJson `'{}'`→`'voice'`；landingWords 双空池→`'landingWords'`；断言 `e instanceof ContractSourceError` 且 `e.source` toBe 钉值。
4. `'canonical 键序钉死'`——`Object.keys(compiled.body)` `toEqual(['schemaVersion','sources','styleProfile','voice','fewshot','landingWords','gateParams','priority','operatorInput'])`；`body.priority.derived/independent` toEqual 第 2 节钉值清单；`body.operatorInput` `toEqual({})`。

**collect.test.ts（5 it）**（临时库夹具：`openDb(tmp)+migrate`，样书经 `booksRepo.createBook`（description 非空）+ `style_profiles` 行（rules_json 含 rulesText/dims/axes、metrics_json 四键）+ `setBookStyleProfile` 快照绑定，手法沿 test/style/merge.test.ts 既有夹具）：
1. `'六源齐备：返回全字段且 gateParams.budgetProfile 钉值'`——`loadConfig` 最小 env（contextWindow=524288）→ `budgetProfile` `toBe('draft')`；九门参数与 `L1_GATE_PARAM_DEFAULTS` 逐值相等。
2. `'contextWindow ≤8192 → budgetProfile=draft8k'`（直接以 `{ providers: { local: { contextWindow: 8192 } } } as AppConfig` 窄对象断言 pickBudgetProfile 映射）。
3. `'description 空 → 抛 source=description'`。
4. `'无风格绑定 → 抛 source=style'`。
5. `'metrics_json 坏 JSON 且档案行也坏 → 抛 source=voice（两步回落链后必须 throw，禁 undefined 兜底）'`。

**defaults-pin.test.ts（1 it，修订 R3 反向钉值）：** `'门参数镜像反向钉：九默认值与源文件字面量互证（任一单边漂移即红）'`——`readFileSync` 读源文本，逐对断言 `toContain`：`style/metrics.ts` 含 `'0.4'`；`quality/l0.ts` 含 `'0.35'`/`'0.2'`/`'6'`（wordDensity 实际形态先 grep 实证）/`'15'`/`'20'`；`pipeline/chapter.ts` 含 `'0.85'`；`contract/defaults.ts` 含九值全部形态。**写断言前先 grep 各字面量在源文件的实际书写形态**；若某值在源文件无独立字面（来自常量），停报不得硬凑。

**回归测试：** 基线 server 872 只增不减（本卡预期 +10）。

**验收命令（以下命令均在项目根目录执行）：**
- `pnpm lint`（零错）
- `pnpm -C apps/server exec vitest run test/contract/compile.test.ts test/contract/collect.test.ts test/contract/defaults-pin.test.ts`（全绿 ≥10 it）
- `pnpm typecheck`（零错）
- `pnpm -C apps/server exec vitest run`（全绿，总数 ≥882）
- 冒烟=全量绿即认（本卡无独立运行面）

**约束：** 时间盒 4h 执行+1h 验收，超盒停报；不碰改动文件集之外任何文件；签名/钉值/键序逐字照卡面，代码事实冲突即停报；卡面行号为 2026-12-03 快照，漂移以符号锚点定位；只 commit 不 push（显式 add 七文件路径，永不 `git add -A`）；提交信息 Conventional 前缀+中文描述+verify: 行。
