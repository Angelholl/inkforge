import type {
  BookDto,
  BlindEvalDto,
  BlindEvalListDto,
  DecisionDto,
  DecisionsDto,
  RefactorFlagsDto,
  ReportDto,
  ChapterDto,
  CreateBookBody,
  BlueprintSuggestBody,
  OutlineSuggestBody,
  OutlineSuggestResult,
  OutlineTreeDto,
  OutlineTreeSuggestBody,
  OutlineTreeSuggestResult,
  OutlineTreeGetResult,
  OutlineCheckResult,
  ImitationAnalyzeBody,
  ImitationDraftDto,
  ImitationProfileDto,
  PlotDraftDto,
  PlotProfileDto,
  SpectrumDraftDto,
  SpectrumProfileDto,
  ForeshadowingDto,
  ForeshadowingCreateBody,
  ForeshadowingUpdateBody,
  ExportFormat,
  CreateRunBody,
  ImportOriginalBody,
  ImportOriginalResult,
  HealthDto,
  RunDto,
  RunWithStepsDto,
  VersionDto,
  VersionListDto,
  BlueprintTextPutBody,
  ChapterBlueprint,
  StyleProfileDetailDto,
  StyleProfileDto,
  StyleBindBody,
  DistillJobDto,
  DistillStyleBody,
  StyleProfileCreateBody,
  BookMetaPutBody,
  CharacterDto,
  CharacterInstantiateDraftDto,
  CreateCharacterBody,
  UpdateCharacterBody,
  SettingsQualityDto,
  LandingWordsDto,
  LandingWordsPutResult,
  VersionQcDto,
  RunVersionsDto,
  SettingsImportPreviewBody,
  SettingsImportDraftDto,
  SettingsImportApplyBody,
  SettingsImportApplyResult,
  FusionGateReportDto,
  FusionTensionDto,
  FusionGateConfirmBody,
  FusionGateConfirmResult,
  SummaryGenerateResultDto,
  SummaryCommitBody,
  SettingsImportRefineBody,
  SettingsImportRefineResult,
} from '@inkforge/shared';

/** LLM profile 管理面 DTO（S1-D，API 契约=S1-C Produces 钉死）：keyRef 永不出现在任何响应类型里（只写语义，web 面零回显）。 */
export type LlmProtocol = 'anthropic' | 'openai';

/** 能力覆盖五字段：留空/缺省=预设默认 */
export interface LlmProfileOverrides {
  contextWindow?: number;
  maxOutput?: number;
  timeoutMs?: number;
  temperature?: number;
  topP?: number;
}

/** LlmProfile 去掉 keyRef 后附加 hasKey 徽标（GET /api/profiles 行形状） */
export interface LlmProfileView {
  id: string;
  presetId?: string;
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  model: string;
  overrides?: LlmProfileOverrides;
  /** 思考模式三态（2026-12-10 owner 拍板①）：'on'/'off'=显式注入；缺省=跟随端点默认 */
  thinking?: 'on' | 'off';
  hasKey: boolean;
  /** key 不可解（换机/换用户/DPAPI 不可达，D-5 降级；仅 GET /api/profiles 行在解密失败时附带，B2-03） */
  keyUnavailable?: boolean;
  /** R8 分类用户文案（固定常量，零 key 子串；缺省时 web 侧用兜底文案） */
  keyUnavailableReason?: string;
  /** 仅 POST/PUT /api/profiles 响应附带（S3-A R1 章边界热生效语义；可选兼容，D-S3B-2） */
  effective?: 'next_chapter';
}

export interface LlmProfileCreateBody {
  presetId?: string;
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  keyRef?: string;
  model: string;
  overrides?: LlmProfileOverrides;
  /** 思考模式三态（2026-12-10 owner 拍板①）：'on'/'off'=显式注入；undefined=不挂载；null=清除回落「跟随端点默认」（仅 PUT 生效，POST 忽略） */
  thinking?: 'on' | 'off' | null;
}

/** PUT /api/profiles/:id：keyRef undefined=不改 / ''=清除（契约钉死）；thinking undefined=不改 / null=清除（契约钉死） */
export type LlmProfileUpdateBody = LlmProfileCreateBody;

export type LlmRoleName = 'planner' | 'drafter' | 'qc' | 'rewriter' | 'summarizer' | 'refiner';

export interface LlmRoleOverride {
  profileId?: string;
  model?: string;
}

/** PUT /api/roles 全量替换体 */
export interface LlmRoleBindings {
  defaultProfileId: string;
  overrides?: Partial<Record<LlmRoleName, LlmRoleOverride>>;
}

export interface ProfilesResponse {
  profiles: LlmProfileView[];
  roles: LlmRoleBindings;
  configVersion: number;
  configPath: string;
}

export interface RolesPutResult {
  roles: LlmRoleBindings;
  configVersion: number;
  /** S3-A R1：章边界热生效语义（可选——响应形状演进兼容；缺失/异值走旧文案兜底，D-S3B-2） */
  effective?: 'next_chapter';
}

/** S3-B：两进程配置版本对账（GET /api/runtime-config，契约=S3-A Produces）；workerConfigVersion=null=worker 未热载过（app_meta 无键） */
export interface RuntimeConfigDto {
  serviceConfigVersion: number;
  workerConfigVersion: number | null;
}

/** GET /api/profiles/:id/models：模型发现（S2-A）；supported=false=端点不支持，UI 回退手填 */
export interface DiscoveredModels {
  supported: boolean;
  models: string[];
}

/** POST /api/profiles/:id/test：双层连接测试（S2-B）；真测失败也是 200 数据形态（非异常），契约=server LayeredTestResult */
export interface LayeredTestResult {
  probe: { ok: boolean; detail: string };
  realTest: { ok: boolean; detail: string; latencyMs: number };
}

/** 章节摘要展示面行（T3-UI）：GET /api/books/:bookId/summaries 三字段，行形状沿 server continuity.listSummaries */
export interface ChapterSummaryDto {
  chapterNo: number;
  summary: string;
  beats: string[];
  openThreads: string[];
}

export function resolveApiBase(isDev: boolean): string {
  // 生产=桌面壳 sidecar 服务独占 8788（与 dev 8787 隔离，防误连开发版数据）
  return isDev ? '' : 'http://127.0.0.1:8788';
}

export const API_BASE = resolveApiBase(import.meta.env.DEV);

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`${API_BASE}${url}`, {
    headers: { 'content-type': 'application/json' },
    ...init,
  });
  if (!r.ok) throw new ApiError(init?.method ?? 'GET', url, r.status, await r.text());
  return r.json() as Promise<T>;
}

/** 结构化 HTTP 错误（HY-WEB 项③）：message 保持 "METHOD url → STATUS: body" 格式（apiErrorText/apiErrorBody 仍解析该格式），新增 status/body 字段供消费点做结构化判定（如 RunPage 404、fusionGate 409 stale），取代消息嗅探。 */
export class ApiError extends Error {
  status: number;
  body: string;
  constructor(method: string, url: string, status: number, body: string) {
    super(`${method} ${url} → ${status}: ${body}`);
    this.status = status;
    this.body = body;
  }
}

/** 把 req 抛出的 "METHOD url → STATUS: 响应体" 还原成服务端 error 文案；响应体非 JSON 或无 error 字段则原样返回。 */
export function apiErrorText(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const i = msg.lastIndexOf(': ');
  const body = i >= 0 ? msg.slice(i + 2) : msg;
  try {
    const j = JSON.parse(body) as { error?: unknown };
    if (typeof j.error === 'string' && j.error.length > 0) return j.error;
  } catch {
    /* 非 JSON 响应体 */
  }
  return msg;
}

/** 取 req 抛错里的响应体原文（"METHOD url → STATUS: 这里" 的「这里」）；需要读结构化错误字段（如 409 的 books 列表）时用。 */
export function apiErrorBody(e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e);
  const i = msg.lastIndexOf(': ');
  return i >= 0 ? msg.slice(i + 2) : msg;
}

// DEC-2026-1130-02：前端侧只做「最坏串行总和之上」的安全网（服务端先掐，取消钮才是用户控制）；signal=页面级取消
const SUGGEST_TIMEOUT_MS = 4_800_000; // 2×2,400s：suggest 单请求最坏两次串行调用（首调+修复重试）
const ANALYZE_TIMEOUT_MS = 9_600_000; // 4×2,400s：仿写 analyze 最坏四次串行调用
function withTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export const api = {
  health: () => req<HealthDto>('/api/health'),
  listBooks: () => req<BookDto[]>('/api/books'),
  getBook: (bookId: string) => req<BookDto & { chapters: ChapterDto[]; runs: RunDto[] }>(`/api/books/${bookId}`),
  createBook: (body: CreateBookBody) => req<BookDto>('/api/books', { method: 'POST', body: JSON.stringify(body) }),
  deleteBook: (bookId: string) => req<{ ok: boolean }>(`/api/books/${bookId}`, { method: 'DELETE', body: '{}' }),
  putBookMeta: (bookId: string, body: BookMetaPutBody) =>
    req<BookDto>(`/api/books/${bookId}/meta`, { method: 'PUT', body: JSON.stringify(body) }),
  listCharacters: (bookId: string) => req<CharacterDto[]>(`/api/books/${bookId}/characters`),
  createCharacter: (bookId: string, body: CreateCharacterBody) =>
    req<CharacterDto>(`/api/books/${bookId}/characters`, { method: 'POST', body: JSON.stringify(body) }),
  updateCharacter: (bookId: string, characterId: string, body: UpdateCharacterBody) =>
    req<CharacterDto>(`/api/books/${bookId}/characters/${characterId}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteCharacter: (bookId: string, characterId: string) =>
    req<{ ok: boolean }>(`/api/books/${bookId}/characters/${characterId}`, { method: 'DELETE', body: '{}' }),
  putBlueprint: (bookId: string, chapterNo: number, body: BlueprintTextPutBody) =>
    req<ChapterDto>(`/api/books/${bookId}/chapters/${chapterNo}/blueprint/text`, { method: 'PUT', body: JSON.stringify(body) }),
  generateChapter: (bookId: string, chapterNo: number, maxRounds?: number) =>
    req<{ runId: string }>(`/api/books/${bookId}/chapters/${chapterNo}/generate`, {
      method: 'POST',
      body: JSON.stringify({ maxRounds }),
    }),
  generateAll: (bookId: string, maxRounds?: number) =>
    req<{ runId: string }>(`/api/books/${bookId}/generate-all`, { method: 'POST', body: JSON.stringify({ maxRounds }) }),
  polishBook: (bookId: string, chapterFrom: number, chapterTo: number) =>
    req<{ runId: string }>(`/api/books/${bookId}/polish`, {
      method: 'POST',
      body: JSON.stringify({ chapterFrom, chapterTo }),
    }),
  importOriginal: (bookId: string, body: ImportOriginalBody) =>
    req<ImportOriginalResult>(`/api/books/${bookId}/import-original`, { method: 'POST', body: JSON.stringify(body) }),
  importSettingsPreview: (body: SettingsImportPreviewBody) =>
    req<SettingsImportDraftDto>('/api/settings-import/preview', { method: 'POST', body: JSON.stringify(body) }),
  importSettingsApply: (body: SettingsImportApplyBody) =>
    req<SettingsImportApplyResult>('/api/settings-import/apply', { method: 'POST', body: JSON.stringify(body) }),
  suggestBlueprint: (bookId: string, body: BlueprintSuggestBody) =>
    req<{ blueprint: ChapterBlueprint; source: 'llm' | 'manual'; warnings?: string[] }>(`/api/books/${bookId}/blueprint-suggest`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  // DEC-2026-1130-01 C 卡：AI 归纳世界观——只回草稿供预览，落库仍走 putBookMeta。
  descriptionSuggest: (bookId: string) =>
    req<{ description: string }>(`/api/books/${bookId}/description-suggest`, {
      method: 'POST',
      body: JSON.stringify({}),
    }),
  // FB-F5-2（DEC-2026-1125-03）：批量蓝图建议——逐章串行、只落蓝图不跑正文
  batchBlueprintSuggest: (bookId: string) =>
    req<{ generated: number; failed: number; items: Array<{ chapterNo: number; ok: boolean; error?: string }> }>(`/api/books/${bookId}/blueprint-suggest/batch`, { method: 'POST' }),
  // FB-F2-3（DEC-2026-1125-03）：光谱实例化人物卡——返回草稿供审阅，保存仍走 createCharacter
  instantiateCharacters: (bookId: string) => req<CharacterInstantiateDraftDto>(`/api/books/${bookId}/characters/instantiate`, { method: 'POST', body: JSON.stringify({}) }),
  suggestOutline: (bookId: string, body: OutlineSuggestBody, signal?: AbortSignal) =>
    req<OutlineSuggestResult>(`/api/books/${bookId}/outline-suggest`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: withTimeout(signal, SUGGEST_TIMEOUT_MS),
    }),
  suggestOutlineTree: (bookId: string, body: OutlineTreeSuggestBody, signal?: AbortSignal) =>
    req<OutlineTreeSuggestResult>(`/api/books/${bookId}/outline-tree-suggest`, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: withTimeout(signal, SUGGEST_TIMEOUT_MS),
    }),
  getOutlineTree: (bookId: string) =>
    req<OutlineTreeGetResult>(`/api/books/${bookId}/outline-tree`),
  putOutlineTree: (bookId: string, tree: OutlineTreeDto) =>
    req<OutlineTreeGetResult>(`/api/books/${bookId}/outline-tree`, {
      method: 'PUT',
      body: JSON.stringify({ tree }),
    }),
  checkOutline: (bookId: string, upToChapter?: number) =>
    req<OutlineCheckResult>(`/api/books/${bookId}/outline-check`, {
      method: 'POST',
      body: JSON.stringify(upToChapter ? { upToChapter } : {}),
    }),
  analyzeImitation: (body: ImitationAnalyzeBody, signal?: AbortSignal) =>
    req<{ draft: ImitationDraftDto }>('/api/imitation-profiles/analyze', {
      method: 'POST',
      body: JSON.stringify(body),
      signal: withTimeout(signal, ANALYZE_TIMEOUT_MS),
    }),
  saveImitationProfile: (draft: ImitationDraftDto) =>
    req<{ id: string; version: number }>('/api/imitation-profiles', { method: 'POST', body: JSON.stringify({ draft }) }),
  listImitationProfiles: () => req<ImitationProfileDto[]>('/api/imitation-profiles'),
  deleteImitationProfile: (id: string) =>
    req<{ ok: boolean }>(`/api/imitation-profiles/${id}`, { method: 'DELETE', body: '{}' }), // 空体会被 Fastify 拒（沿 deleteBook 先例）
  bindImitation: (bookId: string, profileId: string | null) =>
    req<{ ok: boolean; imitationProfileId: string | null }>(`/api/books/${bookId}/imitation`, {
      method: 'PUT',
      body: JSON.stringify({ profileId }),
    }),
  // 剧情蒸馏（DEC-2026-1120-03）：五方法沿仿写同构
  analyzePlot: (body: { name: string; text: string }) =>
    req<{ draft: PlotDraftDto }>('/api/plot-profiles/analyze', { method: 'POST', body: JSON.stringify(body) }),
  savePlotProfile: (draft: PlotDraftDto) =>
    req<{ id: string }>('/api/plot-profiles', { method: 'POST', body: JSON.stringify({ draft }) }),
  listPlotProfiles: () => req<PlotProfileDto[]>('/api/plot-profiles'),
  deletePlotProfile: (id: string) =>
    req<{ ok: boolean }>(`/api/plot-profiles/${id}`, { method: 'DELETE', body: '{}' }), // 空体会被 Fastify 拒（沿 deleteBook 先例）
  bindPlot: (bookId: string, profileId: string | null) =>
    req<{ ok: boolean; plotProfileId: string | null }>(`/api/books/${bookId}/plot`, {
      method: 'PUT',
      body: JSON.stringify({ profileId }),
    }),
  // 人物光谱蒸馏（DEC-2026-1120-09）：五方法沿剧情同构
  analyzeSpectrum: (body: { name: string; text: string }) =>
    req<{ draft: SpectrumDraftDto }>('/api/spectrum-profiles/analyze', { method: 'POST', body: JSON.stringify(body) }),
  saveSpectrumProfile: (draft: SpectrumDraftDto) =>
    req<{ id: string }>('/api/spectrum-profiles', { method: 'POST', body: JSON.stringify({ draft }) }),
  listSpectrumProfiles: () => req<SpectrumProfileDto[]>('/api/spectrum-profiles'),
  deleteSpectrumProfile: (id: string) =>
    req<{ ok: boolean }>(`/api/spectrum-profiles/${id}`, { method: 'DELETE', body: '{}' }), // 空体会被 Fastify 拒（沿 deleteBook 先例）
  bindSpectrum: (bookId: string, profileId: string | null) =>
    req<{ ok: boolean; spectrumProfileId: string | null }>(`/api/books/${bookId}/spectrum`, {
      method: 'PUT',
      body: JSON.stringify({ profileId }),
    }),
  createRun: (body: CreateRunBody) => req<{ runId: string }>('/api/runs', { method: 'POST', body: JSON.stringify(body) }),
  // 生成前融合确认门（Task-05）：GET 直通判定 / analyze 张力对照 / confirm 200 后前端才发 run
  getFusionGate: (bookId: string) => req<FusionGateReportDto>(`/api/books/${bookId}/fusion-gate`),
  analyzeFusionGate: (bookId: string) =>
    req<FusionTensionDto>(`/api/books/${bookId}/fusion-gate/analyze`, { method: 'POST', body: '{}' }),
  confirmFusionGate: (bookId: string, body: FusionGateConfirmBody) =>
    req<FusionGateConfirmResult>(`/api/books/${bookId}/fusion-gate/confirm`, { method: 'POST', body: JSON.stringify(body) }),
  getRun: (runId: string) => req<RunWithStepsDto>(`/api/runs/${runId}`),
  getRunVersions: (runId: string) => req<RunVersionsDto>(`/api/runs/${runId}/versions`),
  cancelRun: (runId: string) => req<{ ok: boolean }>(`/api/runs/${runId}/cancel`, { method: 'POST', body: '{}' }),
  pauseRun: (runId: string) => req<{ ok: boolean }>(`/api/runs/${runId}/pause`, { method: 'POST', body: '{}' }),
  resumeRun: (runId: string) => req<{ ok: boolean }>(`/api/runs/${runId}/resume`, { method: 'POST', body: '{}' }),
  rerunChapter: (runId: string, chapterNo: number) =>
    req<{ runId: string }>(`/api/runs/${runId}/chapters/${chapterNo}/rerun`, { method: 'POST', body: '{}' }),
  listVersions: (bookId: string, chapterNo: number) =>
    req<VersionListDto>(`/api/books/${bookId}/chapters/${chapterNo}/versions`),
  getVersion: (versionId: string) => req<VersionDto>(`/api/versions/${versionId}`),
  deleteVersion: (versionId: string) =>
    // body '{}' 必需：Fastify 对「已设 content-type 且空体」直接 400 FST_ERR_CTP_EMPTY_JSON_BODY
    req<{ ok: boolean }>(`/api/versions/${versionId}`, { method: 'DELETE', body: '{}' }),
  /** 删章（DEC-2026-1120-02）：按依赖序清理该章版本/运行步/摘要/人物状态，runs 头保留；活动 run 覆盖 → 409 */
  deleteChapter: (bookId: string, chapterNo: number) =>
    req<{ ok: boolean }>(`/api/books/${bookId}/chapters/${chapterNo}`, { method: 'DELETE', body: '{}' }),
  rollback: (versionId: string) =>
    req<{ ok: boolean; currentVersionId: string }>(`/api/versions/${versionId}/rollback`, { method: 'POST', body: '{}' }),
  // outDir=服务端落盘目录绝对路径（D3 澄清：保存到本机 data/exports/，不自动下载）
  exportBook: (bookId: string, format?: ExportFormat) =>
    req<{ files: string[]; outDir: string }>(`/api/books/${bookId}/export${format ? `?format=${format}` : ''}`, { method: 'POST', body: '{}' }),
  listForeshadowings: (bookId: string) => req<ForeshadowingDto[]>(`/api/books/${bookId}/foreshadowings`),
  // 章节摘要只读展示面（T3-UI）：升序全量三字段
  listSummaries: (bookId: string) => req<ChapterSummaryDto[]>(`/api/books/${bookId}/summaries`),
  createForeshadowing: (bookId: string, body: ForeshadowingCreateBody) =>
    req<ForeshadowingDto>(`/api/books/${bookId}/foreshadowings`, { method: 'POST', body: JSON.stringify(body) }),
  updateForeshadowing: (bookId: string, foreshadowingId: string, body: ForeshadowingUpdateBody) =>
    req<ForeshadowingDto>(`/api/books/${bookId}/foreshadowings/${foreshadowingId}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteForeshadowing: (bookId: string, foreshadowingId: string) =>
    req<{ ok: boolean }>(`/api/books/${bookId}/foreshadowings/${foreshadowingId}`, { method: 'DELETE', body: '{}' }),
  adoptPartial: (runId: string, chapterNo: number) =>
    req<VersionDto>(`/api/runs/${runId}/chapters/${chapterNo}/partial/adopt`, { method: 'POST', body: '{}' }),
  getReport: (runId: string) => req<ReportDto>(`/api/runs/${runId}/report`),
  // LLM profile 管理面（S1-D）：五枚类型化方法，契约=S1-C Produces；keyRef 只写（POST 带 / PUT undefined=不改 ''=清除）
  getProfiles: () => req<ProfilesResponse>('/api/profiles'),
  createProfile: (body: LlmProfileCreateBody) =>
    req<LlmProfileView>('/api/profiles', { method: 'POST', body: JSON.stringify(body) }),
  updateProfile: (id: string, body: LlmProfileUpdateBody) =>
    req<LlmProfileView>(`/api/profiles/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteProfile: (id: string) =>
    req<{ ok: true }>(`/api/profiles/${id}`, { method: 'DELETE', body: '{}' }), // 空体会被 Fastify 拒（沿 deleteBook 先例）
  putRoles: (body: LlmRoleBindings) =>
    req<RolesPutResult>('/api/roles', { method: 'PUT', body: JSON.stringify(body) }),
  // 模型发现（S2-A）：编辑态 profile 在线拉取模型列表
  getProfileModels: (id: string) => req<DiscoveredModels>(`/api/profiles/${id}/models`),
  // 双层连接测试（S2-B）：探活 10s + 真测 180s，最坏 ~190s；body '{}' 必需（沿 deleteProfile 空体先例防 Fastify 拒）
  testProfileConnection: (id: string) =>
    req<LayeredTestResult>(`/api/profiles/${id}/test`, { method: 'POST', body: '{}' }),
  getQuality: () => req<SettingsQualityDto>('/api/settings/quality'),
  // 连接测试（owner 12-01 令）：草稿值直接测真连接，不改配置
  testSettingsConnection: (body: { strataBaseUrl?: string; strataApiKey?: string; strataModel?: string }) =>
    req<{ ok: boolean; model: string }>('/api/settings/test', { method: 'POST', body: JSON.stringify(body) }),
  putQuality: (scoreThreshold: number) =>
    req<{ saved: boolean; restartRequired: boolean }>('/api/settings/quality', {
      method: 'PUT',
      body: JSON.stringify({ scoreThreshold }),
    }),
  getLandingWords: () => req<LandingWordsDto>('/api/landing-words'),
  putLandingWords: (text: string) =>
    req<LandingWordsPutResult>('/api/landing-words', { method: 'PUT', body: JSON.stringify({ text }) }),
  versionQc: (versionId: string) => req<VersionQcDto>(`/api/versions/${versionId}/qc`),
  listStyleProfiles: () => req<StyleProfileDto[]>('/api/style-profiles'),
  // 档案详情（DEC-2026-1120-08）：查看面板懒加载，只读展示分析细节
  getStyleProfile: (id: string) => req<StyleProfileDetailDto>(`/api/style-profiles/${id}`),
  listStyleProfileVersions: (id: string) =>
    req<Array<{ id: string; name: string; version: number; createdAt: string; selfScore?: number }>>(`/api/style-profiles/${id}/versions`),
  distillStyle: (body: DistillStyleBody) =>
    req<{ jobId: string }>('/api/style-profiles/distill', { method: 'POST', body: JSON.stringify(body) }),
  // 蒸馏已后台化（B5）：POST 只领 jobId，进度靠 GET job 轮询；done 时 result 是完整草稿（含 sourceText 回灌确认入库）
  getDistillJob: (jobId: string) => req<DistillJobDto>(`/api/style-profiles/jobs/${jobId}`),
  redistillStyle: (id: string) =>
    // body '{}' 必需：Fastify 对「已设 content-type 且空体」直接 400（沿 deleteBook 先例）
    req<{ jobId: string }>(`/api/style-profiles/${id}/redistill`, { method: 'POST', body: '{}' }),
  createStyleProfile: (body: StyleProfileCreateBody) =>
    req<{ profileId: string; version: number }>('/api/style-profiles', { method: 'POST', body: JSON.stringify(body) }),
  deleteStyleProfile: (id: string) =>
    // body '{}' 必需：Fastify 对「已设 content-type 且空体」直接 400（沿 deleteBook/deleteVersion 先例）
    req<{ ok: boolean }>(`/api/style-profiles/${id}`, { method: 'DELETE', body: '{}' }),
  setBookFewshot: (bookId: string, on: boolean) =>
    req<{ ok: boolean; styleFewshotOn: boolean }>(`/api/books/${bookId}/style-fewshot`, { method: 'PUT', body: JSON.stringify({ on }) }),
  summarizeGenerate: (bookId: string, chapterNo: number, signal?: AbortSignal) =>
    req<SummaryGenerateResultDto>(`/api/books/${bookId}/chapters/${chapterNo}/summarize`, { method: 'POST', body: '{}', signal }),
  summarizeCommit: (bookId: string, chapterNo: number, body: SummaryCommitBody) =>
    req<{ ok: true }>(`/api/books/${bookId}/chapters/${chapterNo}/summarize/commit`, { method: 'POST', body: JSON.stringify(body) }),
  refineDescription: (body: SettingsImportRefineBody, signal?: AbortSignal) =>
    req<SettingsImportRefineResult>('/api/settings-import/refine', { method: 'POST', body: JSON.stringify(body), signal }),
  // body 支持多选形态（primaryProfileId/auxProfileIds/dimsSource）与 legacy {profileId}；服务端对保存的绑定归零 fewshot 开关
  bindStyle: (bookId: string, body: StyleBindBody) =>
    req<{ ok: boolean; styleProfileId: string }>(`/api/books/${bookId}/style`, { method: 'PUT', body: JSON.stringify(body) }),
  rewriteSelection: (versionId: string, selection: string, instruction: string) =>
    req<VersionDto>(`/api/versions/${versionId}/rewrite-selection`, {
      method: 'POST',
      body: JSON.stringify({ selection, instruction }),
    }),
  /** 全文改写（DEC-2026-1120-01）：body 无 selection 键 = 指令作用于该版本整章正文（服务端 8000 字硬门） */
  rewriteFull: (versionId: string, instruction: string) =>
    req<VersionDto>(`/api/versions/${versionId}/rewrite-selection`, {
      method: 'POST',
      body: JSON.stringify({ instruction }),
    }),
  // L6-B 拍板记录（蓝图 :67 答拍板）：只记决策零参数写回
  postDecision: (runId: string, body: { code: 'guidance_minimal_safe'; choice: 'keep_minimal' | 'switch_profile'; note?: string }) =>
    req<DecisionDto>(`/api/runs/${runId}/decisions`, { method: 'POST', body: JSON.stringify(body) }),
  listDecisions: (runId: string) => req<DecisionsDto>(`/api/runs/${runId}/decisions`),
  // L6-B flag 观测面（只读非控制）
  getRefactorFlags: () => req<RefactorFlagsDto>('/api/refactor/flags'),
  // L4-C 归因报告（端点已存在，client 此前无消费方法）
  getAttribution: (runId: string) => req<{ enabled: boolean; report: string }>(`/api/runs/${runId}/attribution`),
  // S3-B：两进程配置版本对账（GET /api/runtime-config；30s 轮询消费）
  getRuntimeConfig: () => req<RuntimeConfigDto>('/api/runtime-config'),
  // L6-C A/B 组一盲评载体：创建/列表（未评分行服务端 redactBlind 无 labelMap 键）/评分一次定稿（已评分 409）
  createBlindEval: (bookId: string, body: { runAId: string; runBId: string; chapterNo: number }) =>
    req<BlindEvalDto>(`/api/books/${bookId}/blind-evals`, { method: 'POST', body: JSON.stringify(body) }),
  listBlindEvals: (bookId: string) => req<BlindEvalListDto>(`/api/books/${bookId}/blind-evals`),
  postBlindScores: (id: string, body: { 甲: { overall: number; note?: string }; 乙: { overall: number; note?: string } }) =>
    req<BlindEvalDto>(`/api/blind-evals/${id}/scores`, { method: 'POST', body: JSON.stringify(body) }),
};

export function runEventsUrl(runId: string): string {
  return `${API_BASE}/api/runs/${runId}/events`;
}
