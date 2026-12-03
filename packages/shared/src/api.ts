import type { ChapterBlueprint, ChapterKind, ChapterStatus, RunStatus, StepName, StepStatus } from './domain';
import type { LandingMandate } from './mandate';

export interface CharacterInput {
  name: string;
  baseSetting?: string;
}

export interface BookDto {
  id: string;
  title: string;
  description: string;
  outline: string;
  styleProfileId?: string;
  /** 0010 风格多选绑定（关联表引用真相）：主辅档案+七维映射 */
  styleBinding?: StyleBindingDto | null;
  styleSnapshotJson?: string | null;
  imitationProfileId?: string | null;
  /** 光谱档案绑定（FB-F2-3 web 类型补齐：服务端 toBook 早已回传，此前 web 面缺失） */
  spectrumProfileId?: string | null;
  /** 剧情档案绑定（web 类型补齐：服务端 toBook 早已回传，此前 web 面缺失） */
  plotProfileId?: string | null;
  /** 文风示例注入开关（B4 裁决④）：仅控注入 */
  styleFewshotOn: boolean;
  /** 书级落地策略（DEC-2026-1122-01）：GET 由服务端 parseLandingMandate 解析，不外泄原始 JSON 串 */
  landingMandate?: LandingMandate | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChapterDto {
  id: string;
  bookId: string;
  chapterNo: number;
  title: string;
  isOriginal: boolean;
  blueprint: ChapterBlueprint | null;
  targetChars: number;
  status: ChapterStatus;
  currentVersionId?: string;
  createdAt: string;
}

export interface VersionDto {
  id: string;
  chapterId: string;
  parentVersionId?: string;
  kind: ChapterKind;
  content: string;
  wordCount: number;
  runId?: string;
  promptHash?: string;
  model?: string;
  params: object;
  styleSampleIds: string[];
  createdAt: string;
}

/** 版本列表项：B2 裁决① 后列表不带正文，正文走单取端点。 */
export type VersionListItemDto = Omit<VersionDto, 'content'>;

export interface VersionListDto {
  currentVersionId: string | null;
  versions: VersionListItemDto[];
}

/** 入库分阈值（B3）：isDefault=true 表示 DB 无有效覆盖、正用 config 默认。 */
export interface SettingsQualityDto {
  scoreThreshold: number;
  isDefault: boolean;
}

/** 落地分级词表（DEC-2026-1122-02 用户数据层）：GET 展示「实际生效」词表（resolve 解析序=用户文件>env>仓库默认）；
 *  sections=识别到的节头大写列表（含 H/L 与自定义节如「调情」，自定义节不入判定池）。 */
export interface LandingWordsDto {
  text: string;
  counts: { h: number; l: number };
  sections: string[];
  path: string;
}

export interface LandingWordsPutResult {
  saved: boolean;
  counts: { h: number; l: number };
  sections: string[];
}

/** 一个版本的某轮质检明细（来自 run_steps.qc.outputJson）。 */
export interface VersionQcAttemptDto {
  attempt: number;
  l0: object;
  l1: object;
  gate: { action: string; reasons: string[] };
}

export interface VersionQcDto {
  attempts: VersionQcAttemptDto[];
}

export interface RunDto {
  id: string;
  bookId: string;
  mode: 'generate' | 'continue';
  /** run 种类：pipeline=生成管线；polish=批量校对 */
  kind?: 'pipeline' | 'polish';
  status: RunStatus;
  chapterScope: { from: number; to: number };
  skipFailures: boolean;
  salvagePartial: boolean;
  maxRounds: number;
  createdAt: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
}

export interface RunWithStepsDto extends RunDto {
  steps: RunStepDto[];
}

export interface RunStepDto {
  id: string;
  runId: string;
  chapterId: string;
  step: StepName;
  attempt: number;
  status: StepStatus;
  leaseOwner?: string;
  heartbeatAt?: string;
  startedAt?: string;
  endedAt?: string;
  error?: string;
  outputVersionId?: string;
  outputJson?: object;
}

/** run 产物版本项（C 方案③）：run_id 反查 chapter_versions，正文内联（区别于 VersionListItemDto 不带正文）；isCurrent=该章 current 指针指向此版本。 */
export interface RunVersionItemDto {
  versionId: string;
  chapterId: string;
  chapterNo: number;
  kind: ChapterKind;
  wordCount: number;
  content: string;
  isCurrent: boolean;
  createdAt: string;
}

export interface RunVersionsDto {
  runId: string;
  versions: RunVersionItemDto[];
}

export interface HealthDto {
  ok: true;
  version: string;
}

export interface ReportStepDto {
  step: StepName;
  attempt: number;
  ms: number;
  usage: { promptTokens: number; completionTokens: number };
  /** 该步产物版本已被硬删（报表仍按 outputJson 记账） */
  versionDeleted?: boolean;
  /** 产物版本 id（版本被硬删后仍保留原 id 供墓碑对照；前端配合 /api/runs/:runId/versions 做正文展开） */
  versionId?: string;
}

export interface ReportChapterDto {
  chapterNo: number;
  steps: ReportStepDto[];
}

export interface ReportDto {
  chapters: ReportChapterDto[];
  totals: { ms: number; promptTokens: number; completionTokens: number };
}

export interface CreateBookBody {
  title: string;
  description?: string;
  outline?: string;
  characters?: CharacterInput[];
}

export interface CharacterDto {
  id: string;
  name: string;
  baseSetting: string;
  /** null=在场；N=第 N 章（含）起下线（0009） */
  offlineFromChapter?: number | null;
  // CharacterDto 追加（可选=旧夹具零改动；0016 起服务端恒回）：
  /** per-book 别名（0016，JSON 数组）；匹配顺序=精确同名→aliases→未匹配裁决 */
  aliases?: string[];
}

export interface CreateCharacterBody {
  name: string;
  baseSetting?: string;
}

export interface UpdateCharacterBody {
  name?: string;
  baseSetting?: string;
  /** null=恢复在场；数字=第 N 章起下线；缺省=不动（0009 下线控件） */
  offlineFromChapter?: number | null;
}

export interface BookMetaPutBody {
  title?: string;
  description?: string;
  outline?: string;
  /** 三态（DEC-2026-1122-01）：undefined=不动；null=清空（off）；对象=写入 */
  landingMandate?: LandingMandate | null;
}

export interface BlueprintPutBody {
  title: string;
  blueprint: ChapterBlueprint;
  targetChars?: number;
}

/** 蓝图分字段纯文本（DEC-2026-1127-04）：前端只收集纯文字行，后端拆行装配 */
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

export interface BlueprintSuggestBody {
  chapterNo: number;
  seed?: {
    goal?: string;
    beats?: string[];
    mustHaveBeats?: Array<{ text: string; keywords?: string[]; grade?: 'H' | 'L' }>;
    bannedTopics?: string[];
  };
  /** DEC-2026-1127-04：分字段纯文本种子（与 seed 平级可选） */
  seedText?: BlueprintTextFields;
}

export interface OutlineSuggestBody {
  chapterCount: number;
}

export interface OutlineItemDto {
  chapterNo: number;
  blueprint: ChapterBlueprint;
}

export interface OutlineSuggestResult {
  outline: OutlineItemDto[];
  source: 'llm';
}

// ── 三级大纲树（卷→阶段→滚动执行卡）──
export interface OutlineCardDto {
  title: string;
  body: string;
  seq: number;
  chapterFrom: number | null;
  chapterTo: number | null;
}

export interface OutlineStageDto {
  title: string;
  body: string;
  seq: number;
  cards: OutlineCardDto[];
}

export interface OutlineVolumeDto {
  title: string;
  body: string;
  seq: number;
  stages: OutlineStageDto[];
}

export interface OutlineTreeDto {
  volumes: OutlineVolumeDto[];
}

export interface OutlineTreeSuggestBody {
  chapterCount: number;
}

export interface OutlineTreeSuggestResult {
  tree: OutlineTreeDto;
  source: 'llm';
}

export interface OutlineTreeGetResult {
  tree: OutlineTreeDto | null;
}

export interface OutlineCheckBody {
  upToChapter?: number;
}

export interface OutlineCheckResult {
  report: string;
}

export interface GenerateChapterBody {
  maxRounds?: number;
}

export interface CreateRunBody {
  bookId: string;
  fromChapter: number;
  toChapter: number;
  maxRounds?: number;
  mode?: 'generate' | 'continue';
}

export interface ImportOriginalBody {
  chapters: Array<{ title: string; content: string }>;
}

export interface ImportOriginalResult {
  imported: number;
  firstChapterNo: number;
  lastChapterNo: number;
}

export interface StyleBindBody {
  /** legacy：null=解绑；字符串=等价 {primaryProfileId} 六维全主（旧客户端兼容） */
  profileId?: string | null;
  primaryProfileId?: string;
  auxProfileIds?: string[];
  /** 六维→贡献档案 id；缺省维归主；值=DIM_SOURCE_COEXIST（'__coexist__'）→ 该维各档案文本共存拼接 */
  dimsSource?: Record<string, string>;
}

export interface StyleBindingDto {
  primaryProfileId: string;
  auxProfileIds: string[];
  dimsSource: Record<string, string>;
  /** 混合档案恒按绑定全集均分（DEC-2026-1129-01④），无比例字段 */
  /** 读时别名诊断：mapLegacyDimSource 的 splits（仅非空时由服务端携带）；不入库 */
  legacySplits?: Record<string, string>;
}

export interface RewriteSelectionBody {
  selection: string;
  instruction: string;
}

export interface StyleProfileDto {
  id: string;
  name: string;
  version: number;
  createdAt: string;
  metrics: Record<string, number | string>;
  sourcePath: string;
  boundBooks?: Array<{ id: string; title: string }>;
}

export interface DistillStyleBody {
  name: string;
  text: string;
  temperature?: number;
  maxSegments?: number;
}

export interface SelfEvalItemDto {
  score: number;
  reason: string;
}

/** 档案详情（DEC-2026-1120-08）：list dto + 只读查看面板所需的分析细节与自评 */
export interface StyleProfileDetailDto extends StyleProfileDto {
  analysis: StyleAnalysisDto;
  /** 自评未整表落库，由 metrics 的 selfScore/selfReason 还原为单项数组；无自评则缺省 */
  evaluation?: SelfEvalItemDto[];
}

// ── 伏笔 CRUD（三小件 C2）──
export interface ForeshadowingDto {
  id: string;
  bookId: string;
  description: string;
  plantedCh: number;
  advancedJson: string;
  resolvedCh?: number;
  status: 'open' | 'advanced' | 'resolved';
}

export interface ForeshadowingCreateBody {
  description: string;
  plantedCh: number;
}

export interface ForeshadowingUpdateBody {
  description?: string;
  plantedCh?: number;
  status?: 'open' | 'advanced' | 'resolved';
  resolvedCh?: number;
}

export type ExportFormat = 'chapters-md' | 'combined-md' | 'txt';

/** 蒸馏分析 draft（不入库；确认门后经 StyleProfileCreateBody 入库）。 */
export interface DistillStyleDraftDto {
  analysis: StyleAnalysisDto;
  samples: string[];
  evaluation: SelfEvalItemDto[];
  /** 后台 job 才带：整篇原文一并留档，重蒸后的草稿才能走同一条「确认入库」（前端手里没有整篇原文） */
  sourceText?: string;
  /** DF-4：重试后仍不达 70 字下限的单维告警，仅草稿层透传给前端提示，不入库 */
  warnings?: string[];
}

export interface StyleProfileCreateBody {
  name: string;
  text: string;
  analysis: StyleAnalysisDto;
  samples: string[];
  evaluation?: SelfEvalItemDto[];
}

// ── 蒸馏结构化档案（六维文本 + 六轴量化，MirrorNovel 对标；RULES 行保留为文本补充）──
export const STYLE_DIMENSIONS = ['语言与描写', '特色词汇', '结构与节奏', '情感基调', '尺度', '叙述方式'] as const; // 六维，八并六 owner 2026-11-24 拍板（最保守档）+读时别名（语言与描写=对话+描写、结构与节奏=节奏+章节结构、叙述方式=写作特点并吸收 视角/人称/POV/心理距离）；尺度=直白度/性描写尺度（DEC-2026-1122-03④）
export const STYLE_AXES = ['叙述温度', '语言密度', '叙述者姿态', '节奏', '幽默', '情绪表达'] as const;

/** 维度来源「共存」哨兵（DEC-2026-1118-03）：dimsSource[dim]=该值 → 该维文本按绑定序（主→辅）拼接各勾选档案的非空文本（全等段去重，'；' 连接）。双下划线包边，不会与真实档案 id 冲突。 */
export const DIM_SOURCE_COEXIST = '__coexist__';

/** 维度来源「不采用」哨兵（DEC-2026-1124-04）：dimsSource[dim]=该值 → 该维不采用任何档案风格、
 *  按正文与设定走；merge 产出该维空文本、不记贡献（不参与六轴加权与样本席位之外的回落）。
 *  双下划线包边，不会与真实档案 id 冲突。 */
export const DIM_SOURCE_NONE = '__none__';

/** 退役八维名 → 新六维名（恒等项写全；按旧表序）。新键优先，旧名仅在读时别名折算使用。 */
export const LEGACY_DIM_ALIAS: Record<string, string> = {
  节奏: '结构与节奏',
  对话: '语言与描写',
  描写: '语言与描写',
  情感基调: '情感基调',
  尺度: '尺度',
  写作特点: '叙述方式',
  特色词汇: '特色词汇',
  章节结构: '结构与节奏',
};

/** 新维 → 该组退役旧维名（按旧表序）；存量档案/快照的组内文本按此序拼接去重。 */
export const LEGACY_DIM_GROUPS: Record<StyleDimension, readonly string[]> = {
  语言与描写: ['对话', '描写'],
  特色词汇: ['特色词汇'],
  结构与节奏: ['节奏', '章节结构'],
  情感基调: ['情感基调'],
  尺度: ['尺度'],
  叙述方式: ['写作特点'],
};

export interface DimsSourceMapping {
  dimsSource: Record<string, string>;
  splits: Record<string, string>;
}

/** 读时别名：把旧八维 dims 文本归一为新六维；新键原样优先，旧键按旧表序拼接去重、空段丢弃，未知键忽略。 */
export function mergeLegacyDimTexts(structure: Record<string, string>): Record<string, string> {
  const src = structure ?? {};
  const out: Record<string, string> = {};
  for (const dim of STYLE_DIMENSIONS) {
    const direct = src[dim];
    const directText = typeof direct === 'string' ? direct.trim() : '';
    if (directText !== '') {
      out[dim] = directText;
      continue;
    }
    const segments: string[] = [];
    for (const old of LEGACY_DIM_GROUPS[dim]) {
      const raw = src[old];
      const text = typeof raw === 'string' ? raw.trim() : '';
      if (text !== '' && !segments.includes(text)) segments.push(text);
    }
    out[dim] = segments.join('；');
  }
  return out;
}

/** 读时别名：把旧八维 dimsSource 折算为新六维；哨兵优先，异值折主并记 splits 诊断（不入库）。 */
export function mapLegacyDimSource(dimsSource: Record<string, string>, primaryProfileId: string): DimsSourceMapping {
  const src = dimsSource ?? {};
  const out: Record<string, string> = {};
  const splits: Record<string, string> = {};
  for (const dim of STYLE_DIMENSIONS) {
    const direct = src[dim];
    if (typeof direct === 'string') out[dim] = direct; // 新键原样带走，旧组不再并入
  }
  const groups = new Map<string, Array<{ old: string; value: string }>>();
  for (const [oldDim, newDim] of Object.entries(LEGACY_DIM_ALIAS)) {
    if (Object.prototype.hasOwnProperty.call(out, newDim)) continue;
    const raw = src[oldDim];
    if (typeof raw !== 'string' || raw.trim() === '') continue;
    const group = groups.get(newDim) ?? [];
    group.push({ old: oldDim, value: raw.trim() });
    groups.set(newDim, group);
  }
  for (const [newDim, group] of groups) {
    const values = group.map((g) => g.value);
    if (group.length === 1 || values.every((v) => v === values[0])) {
      out[newDim] = values[0]!;
      continue;
    }
    // 多键异值：哨兵表达显式意图（共存/不采用），不记 splits；否则折主并记钉死诊断文案
    const sentinel = values.includes(DIM_SOURCE_COEXIST)
      ? DIM_SOURCE_COEXIST
      : values.includes(DIM_SOURCE_NONE)
        ? DIM_SOURCE_NONE
        : undefined;
    out[newDim] = sentinel ?? primaryProfileId;
    if (sentinel === undefined) {
      splits[newDim] = `旧结构里这一组原本分开跟随档案（${group.map((g) => g.old).join('/')}），重蒸该档案后可再分开`;
    }
  }
  return { dimsSource: out, splits };
}

/** 全文改写长度硬门（DEC-2026-1120-01）：countChars 口径（去空白）。依据 maxOutput=8192 tokens 的汉字规模留余量，超出后单轮改写会输出截断/静默丢文，须改走选段重写（分段）或批量校对。 */
export const FULL_TEXT_REWRITE_MAX_CHARS = 8000;

export type StyleDimension = (typeof STYLE_DIMENSIONS)[number];
export type StyleAxis = (typeof STYLE_AXES)[number];

export interface StyleTermDto {
  term: string;
  note: string;
}

export interface StyleAnalysisDto {
  dims: Record<StyleDimension, string>;
  axes: Record<StyleAxis, number>;
  rules: string[];
  /** 术语表（人名/地名/专有词与用法偏好；TERMS 行缺省为 []） */
  terms?: StyleTermDto[];
  /** 高频词总结（DEC-2026-1120-06；FREQTERMS 行缺省为 []；仅展示编辑，不注入草稿/润色管线） */
  freqTerms?: StyleTermDto[];
}

// ── 拆解仿写（Pagekin 式）──
export interface ImitationAnalyzeBody {
  name: string;
  text: string;
  chapterCount: number;
}

/** 分析 draft（不入库）；style 为 B1 七维六轴的接口对齐点（当前 rulesText 形态）。 */
export interface ImitationDraftDto {
  name: string;
  sourcePath: string;
  sourceHash: string;
  structure: string[];
  style: { rulesText: string };
  blueprint: OutlineItemDto[];
  metrics: Record<string, number | string>;
}

export interface ImitationSaveBody {
  draft: ImitationDraftDto;
}

export interface ImitationProfileDto {
  id: string;
  name: string;
  version: number;
  sourcePath: string;
  createdAt: string;
  boundBooks?: Array<{ id: string; title: string }>;
}

export interface ImitationBindBody {
  profileId: string | null;
}

/** 剧情蒸馏草稿（DEC-2026-1120-03）：PLOT 行协议结构拆解，draft 不入库，确认才落档案。 */
export interface PlotDraftDto {
  name: string;
  sourcePath: string;
  sourceHash: string;
  structure: string[];
}

export interface PlotProfileDto {
  id: string;
  name: string;
  sourcePath: string;
  structure: string[];
  createdAt: string;
  boundBooks?: Array<{ id: string; title: string }>;
}

export interface PlotSaveBody {
  draft: PlotDraftDto;
}

export interface PlotBindBody {
  profileId: string | null;
}

/** 人物光谱蒸馏草稿（DEC-2026-1120-09）：ROLE 行协议匿名化人物原型拆解，draft 不入库，确认才落档案。 */
export interface SpectrumDraftDto {
  name: string;
  sourcePath: string;
  sourceHash: string;
  structure: string[];
}

/** 人物光谱档案（DEC-2026-1120-09）：沿 server SpectrumProfileDetail 实际形状（无 version，每条蒸馏=独立档案）。 */
export interface SpectrumProfileDto {
  id: string;
  name: string;
  sourcePath: string;
  sourceHash: string;
  structure: string[];
  createdAt: string;
  boundBooks?: Array<{ id: string; title: string }>;
}

/** 实例化人物卡草稿（FB-F2-1，DEC-2026-1125-03）：行协议产物 {name, baseSetting}，baseSetting=JSON 对象字符串；重名/截断 warning 在草稿层标注不落库。 */
export interface CharacterInstantiateDraftDto {
  cards: Array<{ name: string; baseSetting: string }>;
  warnings: string[];
}

export interface SpectrumSaveBody {
  draft: SpectrumDraftDto;
}

export interface SpectrumBindBody {
  profileId: string | null;
}

/** 蒸馏后台 job（B5）：status=done 时 result 非空；failed 时 error 是给人看的文案。 */
export interface DistillJobDto {
  id: string;
  status: 'queued' | 'running' | 'done' | 'failed';
  progress: number;
  stage: string;
  error: string | null;
  result: DistillStyleDraftDto | null;
}

// ── 设定集导入（DEC-2026-1120-04：新书/续写双入口，preview 出草稿→确认 apply 建书）──
export interface SettingsImportCharacterDraft {
  name: string;
  /** 沿人物卡约定 {"设定": text} JSON 包裹；空设定='{}' */
  baseSetting: string;
}

export interface SettingsImportForeshadowingDraft {
  description: string;
  /** 设定集无章号 → 解析默认 1，预览可改 */
  plantedCh: number;
}

export interface SettingsImportDraftDto {
  title: string;
  /** 定位一句话+世界观节+规则体系节 聚合（拍板①扩槽后全量承载） */
  description: string;
  /** 总大纲卷级梗概聚合 */
  outline: string;
  characters: SettingsImportCharacterDraft[];
  outlineTree: OutlineTreeDto;
  foreshadowings: SettingsImportForeshadowingDraft[];
  /** 章→蓝图预填（goal=梗概，beats 空），新书入口审阅步用 */
  outlineItems: OutlineItemDto[];
  /** 章号→章题（审阅步 titles 预填；JSON 键为字符串） */
  chapterTitles: Record<string, string>;
  /** 文风与语言规范节原文（未识别=空串；拍板②） */
  styleSection: string;
  /** 文风节导入风格档案并绑定（预览开关，默认 true） */
  importStyle: boolean;
  /** 消费节清单（规格 §2 v2.2：解析器消费过的节 heading 原文；可选——旧 apply 体经 zod 剥键不受影响） */
  consumedSections?: string[];
  warnings: string[];
}

export interface SettingsImportPreviewBody {
  content: string;
}

export interface SettingsImportApplyBody {
  content: string;
  draft: SettingsImportDraftDto;
  /** 导入勾选（DEC-2026-1122-01）：enabled=true 时 apply 事务内写 cadence mandate（Task-04 消费） */
  landingMandate?: { enabled: boolean; heavyEveryN?: number };
}

export interface SettingsImportApplyResult {
  bookId: string;
  /** 整篇 MD 归档路径（data/imports/<bookId>-settings.md）；归档失败=null（warnings 说明） */
  sourcePath: string | null;
  /** 拍板②：文风节成功导入=档案 id；跳过/失败=null（warnings 说明） */
  styleProfileId: string | null;
  /** apply 期警示（文风步跳过/失败等） */
  warnings: string[];
  counts: {
    characters: number;
    volumes: number;
    stages: number;
    cards: number;
    foreshadowings: number;
  };
}

export interface SummaryThreadChoice { text: string; include: boolean }
export interface SummaryStateChoice { name: string; stateJson: string; include: boolean }
export interface SummaryGenerateResultDto {
  baseVersionId: string; summary: string; beats: string[];
  openThreads: string[]; characterDeltas: Array<{ name: string; stateJson: string }>;
}
export interface SummaryUnmatchedThreadChoice { text: string; action: 'write' | 'ignore' }
export interface SummaryUnmatchedCharacterChoice {
  name: string;
  action: 'link' | 'create' | 'ignore';
  /** action='link' 必填：目标人物卡 id（zod 层 refine 把关） */
  characterId?: string;
}
export interface SummaryCommitBody {
  baseVersionId: string; summary: string; beats: string[];
  threads: SummaryThreadChoice[]; states: SummaryStateChoice[];
  // SummaryCommitBody 追加两个可选字段（可选=既有测试夹具与管道路径零改动）：
  unmatchedThreads?: SummaryUnmatchedThreadChoice[];
  unmatchedCharacters?: SummaryUnmatchedCharacterChoice[];
}
export interface SettingsImportRefineBody { content: string }
export interface SettingsImportRefineResult { description: string; truncated: boolean }

// L6-B 拍板记录 + flag 观测面 DTO（字段与仓储行/端点返回逐键同）
export interface DecisionDto {
  id: string;
  runId: string;
  code: string;
  choice: 'keep_minimal' | 'switch_profile';
  note?: string;
  createdAt: string;
}
export interface DecisionsDto {
  decisions: DecisionDto[];
}
export interface RefactorFlagsDto {
  flags: {
    l1Contract: boolean;
    l1ContractShadow: boolean;
    wdigest: boolean;
    l2Operator: boolean;
    l2OperatorShadow: boolean;
    l3Supply: boolean;
    l3SupplyShadow: boolean;
    l4GateBind: boolean;
    l4GateBindShadow: boolean;
    l4Mem: boolean;
    l4MemShadow: boolean;
    l4Telem: boolean;
    l5QcReal: boolean;
    l5QcRealShadow: boolean;
    l5Triage: boolean;
    l5TriageShadow: boolean;
  };
}

// L6-C 盲评载体 DTO（字段与仓储行/端点返回逐键同；labelMap? 可选=未评分读面字段级剔除缺键，D-7）
export interface BlindScoreSideDto {
  overall: number;
  note?: string;
}
export interface BlindScoresDto {
  甲: BlindScoreSideDto;
  乙: BlindScoreSideDto;
  rulerVersion: string;
}
export interface BlindEvalDto {
  id: string;
  bookId: string;
  chapterNo: number;
  runAId: string;
  runBId: string;
  labelMap?: { 甲: 'a' | 'b' };
  scores?: BlindScoresDto;
  createdAt: string;
  scoredAt?: string;
}
export interface BlindEvalListDto {
  evals: BlindEvalDto[];
}
