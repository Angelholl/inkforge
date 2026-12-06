import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { countChars, type ChapterBlueprint, type Finding, type RunEvent, type StepName, type StyleAxis, type StyleDimension, type StyleTermDto } from '@inkforge/shared';
import type { Database } from '../db/open';
import * as booksRepo from '../db/repositories/books';
import * as chaptersRepo from '../db/repositories/chapters';
import * as continuityRepo from '../db/repositories/continuity';
import * as ftsRepo from '../db/repositories/fts';
import * as runsRepo from '../db/repositories/runs';
import * as worldviewRepo from '../db/repositories/worldview';
import { resolveChapterGuidance } from '../guidance/library';
import { OPERATOR_SLOT_BUDGET } from '../guidance/seeds';
import type { RunStep } from '../db/repositories/runs';
import { assembleContext, draftSlots } from '../context/assembler';
import { queryBlueprint, queryContinuity } from '../context/service';
import type { AssembledPrompt } from '../context/assembler';
import { compactSupplySlots, compactTotalBudget, computeCompactShadow, renderContractPrefix, resolveCompactSupply } from '../context/compact';
import { appendPromptSnapshot } from '../db/repositories/contracts';
import { runTailReconcile } from '../contract/reconcile';
import { resolveBoundGateParams } from '../contract/bind';
import type { AppConfig } from '../config';
import { pickBudgetProfile } from '../config';
import type { CompletionResult, LlmProvider } from '../llm/types';
import { hashPrompt } from '../llm/hash';
import { OUTPUT_ANCHOR, POSITIVE_FIX_KINDS, renderCharacterCards, renderContinuationStyleBlock, renderDraft, renderExpandContinuation, renderHardRules, renderPositiveFixHint, renderRewrite, renderStitchContinuation, renderTaskSummaryBlock, renderTriageTask, type PositiveFixKind } from '../prompts/render';
import { loadCliches, loadLandingWords, runL0Checks } from '../quality/l0';
import { resolveLandingWordsPath } from '../quality/landing-words';
import { runL1Qc } from '../quality/l1';
import { buildAuthorMemory } from '../quality/memory';
import { decideGate, type L1Report } from '../quality/gate';
import { appendAttributionRows, runAttributionReconcile } from '../quality/attribution';
import { readScoreThreshold } from '../settings';
import { buildRewriteSlots, chooseRewriteMode } from './rewrite';
import { parseTriageVerdict, resolveTriageOutcome, triageAction, triageFallbackFromError, type TriageOutcome, type TriageVerdictKind } from './triage';
import { createPartialFlusher } from './partial';
import { estimateOutputBudget, sumSlotBudget } from './budget';
import { resolveRole } from '../llm/resolve';
import { stitchSegments } from './stitch';
import { PipelineSupplyGuard } from './qcsupply';
import { filterRosterForChapter } from './roster';
import { getLatestProfile, type StyleSample } from '../style/distill';
import { renderFreqTermsBlock, renderStyleBlock, renderStyleDimsBlock } from '../style/inject';
import { loadStyleBundle, mergeStyleProfiles, type MergedStyleProfile } from '../style/merge';
import { computeStyleMetrics, type StyleMetrics } from '../style/metrics';
import { runSummarizeStep } from './summarize';

const CLIQUES_PATH = process.env.INKFORGE_CLIQUES_PATH ?? path.join(path.dirname(fileURLToPath(import.meta.url)), '../../config/quality/cliches.default.txt');

/**
 * rewrite taskInstruction 正向修法追加（DEC-2026-1202-01 卡 DG1；code-review 收口裁决）：
 * 语义=「实质问题在场 + L0 机械命中问题域」时给改写方向——五禁令源自 L0 机械命中（套话/复文/脚本/缩水/防抄），
 * 毛颖调研 #6 在墨炉侧的正当落地形态：Finding 无 kind 字段、QC 七维与写法级方向句不同构，
 * 硬按 finding/dimension 映射会稀疏退化，故按 POSITIVE_FIX_KINDS 取首个在场禁令的域，方向句与禁令成对出现。
 * 条件：存在 major finding（rewrite 本身 findings 驱动，major=实质问题）+ 首个在场禁令。
 * 追加位置=「直接输出」锚前（禁令区之后）；无锚时尾部追加（方向句仍保证在场）；
 * 无 major、无在场禁令或映射空串 → 原文原样返回（零污染回归）。
 */
export function appendPositiveFixHint(
  taskInstruction: string,
  findings: readonly Finding[],
  guards: Record<PositiveFixKind, string>,
): string {
  if (!findings.some((f) => f.severity === 'major')) return taskInstruction;
  const kind = POSITIVE_FIX_KINDS.find((k) => guards[k] !== '');
  if (!kind) return taskInstruction;
  const hint = renderPositiveFixHint(kind);
  if (!hint) return taskInstruction;
  const anchor = taskInstruction.indexOf(OUTPUT_ANCHOR);
  if (anchor < 0) return `${taskInstruction}改写方向：${hint}`;
  return `${taskInstruction.slice(0, anchor)}改写方向：${hint}${taskInstruction.slice(anchor)}`;
}

export interface RunOutcome {
  status: 'done' | 'needs_human' | 'failed';
  finalVersionId?: string;
  rounds: number;
  /** E 止损降档标记：gate 收口 needs_human 时非空（章照常入库，状态 done，标记在入库版 params.degraded） */
  degraded?: { reason: string; reasons: string[]; overall: number | null; roundsUsed: number; ts: string };
}

export type PipelineRole = 'drafter' | 'qc' | 'rewriter' | 'summarizer';

export interface RoleProviders {
  drafter: LlmProvider;
  qc: LlmProvider;
  rewriter: LlmProvider;
  summarizer: LlmProvider;
  /** 分账标签：S1-B 起=`${profileId}:${model}`（worker/main.ts 同步放宽），写入 step output_json 与版本 params */
  labels?: Partial<Record<PipelineRole, string>>;
}

export interface PipelineDeps {
  db: Database;
  provider: LlmProvider;
  /** T31 角色路由装配；缺省时全角色用 provider（向后兼容） */
  providers?: RoleProviders;
  config: AppConfig;
  emit: (e: RunEvent) => void;
  onPartial?: (text: string) => void;
}

function now(): string {
  return new Date().toISOString();
}

function makeAbort(): Error {
  const e = new Error('This operation was aborted');
  e.name = 'AbortError';
  return e;
}

// D-A（DEC-2026-1122-03①）防抄护栏句：Task-04（DEC-2026-1201-01）起 draft/rewrite 双侧共用同一常量
const FEWSHOT_GUARD_TEXT = '范例片段仅供腔调与尺度参照，不得复用其中连续 15 字以上的原文（去空白比对，plagiarism 闸门硬拦）。';

function blueprintText(bp: ChapterBlueprint): string {
  return JSON.stringify(bp);
}

/** 顶格续写回路（DEC-2026-1126-07）：首调 finishReason==='length' 时，以已写全文＋续写指令追加调用，
 * 最多追加 3 段；自然收尾即停。finishReason 记首调值（触发判定的那一次），段数记实际拼接段数。 */
async function runStitchLoop(
  first: CompletionResult,
  continueWith: (writtenSoFar: string) => Promise<CompletionResult>,
  maxExtraSegments = 3,
): Promise<{ text: string; finishReason: string; segments: number }> {
  let result = first;
  let text = first.text;
  let segments = 1;
  const finishReason = first.finishReason;
  while (result.finishReason === 'length' && segments <= maxExtraSegments) {
    result = await continueWith(text);
    text = stitchSegments([text, result.text]);
    segments++;
  }
  return { text, finishReason, segments };
}

/** 单章管线：draft → qc → (rewrite → qc)×n → finalize（summarize 由 T20 插入）。
 * resumeFrom：该步之前已 done 的步直接跳过，draft 已有版本则复用不重生成（T17）。 */
export async function runChapterPipeline(
  deps: PipelineDeps,
  args: { runId: string; bookId: string; chapterNo: number; signal?: AbortSignal; resumeFrom?: StepName },
): Promise<RunOutcome> {
  const { db, config, emit } = deps;
  const signal = args.signal;
  const throwIfAborted = () => {
    if (signal?.aborted) throw makeAbort();
  };
  const chapter = chaptersRepo.getChapter(db, args.bookId, args.chapterNo);
  if (!chapter || !chapter.blueprint) throw new Error(`chapter ${args.chapterNo} missing blueprint`);
  const book = booksRepo.getBook(db, args.bookId);
  if (!book) throw new Error('book not found');
  const blueprint = chapter.blueprint;
  const targetChars = chapter.targetChars;
  const cliches = loadCliches(CLIQUES_PATH);
  const landingWords = loadLandingWords(resolveLandingWordsPath());
  // S0-C（bug②③）：管线级按角色解析一次（config 章内不变）——预算/门控/模型名一律按 resolveRole 结果，
  // 默认全 local 配置下与旧 config.providers.local 直读逐值等价（零行为变化）
  const drafterCap = resolveRole(config, 'drafter');
  const rewriterCap = resolveRole(config, 'rewriter');
  const model = drafterCap.model;
  const runRow = runsRepo.getRun(db, args.runId);
  const runMode = runRow?.mode ?? 'generate';
  const maxRounds = runRow?.maxRounds ?? config.quality.maxRounds;
  // 重构①L1 影子快照开关 INKFORGE_REFACTOR_L1_CONTRACT_SHADOW（只看 SHADOW 单 flag——两 flag 独立，SHADOW 单开时 run.contract_hash 为 NULL 亦落快照）
  const promptSnapshotOn = config.refactor.l1ContractShadow;
  // B3：入库分阈值可入库覆盖；每章管线开始读一次 → run 内逐章生效、单章中途不变（改值无需重启）
  const scoreThreshold = readScoreThreshold(db) ?? config.quality.scoreThreshold;

  const fallback = deps.provider;
  const roleProvider = (role: PipelineRole): LlmProvider => deps.providers?.[role] ?? fallback;
  const roleLabel = (role: PipelineRole): string => deps.providers?.labels?.[role] ?? 'local';
  const snapshot = continuityRepo.getContinuitySnapshot(db, args.bookId, args.chapterNo);
  const continuityText = continuityRepo.renderSnapshotText(snapshot);
  // ⑤层供给降级链调用方实例（单章管线作用域，D-3；docs/plans/2026-12-03-l5-l6-plan.md）
  const supplyGuard = new PipelineSupplyGuard();
  const prevTexts: string[] = [];
  for (let n = args.chapterNo - 1; n >= Math.max(1, args.chapterNo - 3); n--) {
    const prevChapter = chaptersRepo.getChapter(db, args.bookId, n);
    if (!prevChapter) continue;
    const cur = prevChapter.currentVersionId ? chaptersRepo.getVersion(db, prevChapter.currentVersionId) : undefined;
    if (cur) prevTexts.push(cur.content);
  }
  // continue 续写：以锚点前文为声线基准启用 style_drift（经既有 softMajor 门控，零新增放行）
  // DEC-2026-1117-04 裁决②③：素材统一走 loadStyleBundle + mergeStyleProfiles（continue 亦注入；
  // 快照优先/回落 live 行逻辑整体收编进 loadStyleBundle；binding 缺关联表时按主镜像合成）
  const binding = booksRepo.getBookStyleBinding(db, args.bookId)
    ?? (book.styleProfileId ? { primaryProfileId: book.styleProfileId, auxProfileIds: [], dimsSource: {} } : null);
  const bundle = binding ? loadStyleBundle(db, { styleProfileId: book.styleProfileId, styleSnapshotJson: book.styleSnapshotJson }) : undefined;
  const merged: MergedStyleProfile | undefined = bundle ? mergeStyleProfiles(bundle, args.chapterNo) : undefined;
  // generate+绑定档案：voice-match 基准取混合档案主 metrics 快照（空串/坏 JSON 回落主档案现行 metrics_json 再容错 → undefined，B6）
  let boundProfileMetrics: StyleMetrics | undefined;
  if (merged && runMode === 'generate') {
    try {
      boundProfileMetrics = JSON.parse(merged.primaryMetricsJson) as StyleMetrics;
    } catch {
      boundProfileMetrics = undefined;
    }
    if (!boundProfileMetrics) {
      const profile = getLatestProfile(db, merged.primaryProfileId);
      try {
        boundProfileMetrics = profile ? (JSON.parse(profile.metrics_json) as StyleMetrics) : undefined;
      } catch {
        boundProfileMetrics = undefined;
      }
    }
  }
  const voiceRefMetrics = runMode === 'continue' && prevTexts.length > 0 ? computeStyleMetrics(prevTexts.join('\n')) : boundProfileMetrics;
  const hardRules = renderHardRules(targetChars);

  emit({ type: 'run.status', runId: args.runId, status: 'running', ts: now() });
  chaptersRepo.setChapterStatus(db, chapter.id, 'drafting');

  const totalBudget = drafterCap.contextWindow - drafterCap.maxOutput - 500;
  const priorSteps = runsRepo.listSteps(db, args.runId).filter((s) => s.chapterId === chapter.id);
  const resumeFrom = args.resumeFrom ?? null;
  const doneCount = (step: StepName) => priorSteps.filter((s) => s.step === step && s.status === 'done').length;
  const inflightRef: { current: { id: string; step: StepName; attempt: number } | null } = { current: null };

  /** 取 queued 行复用（崩溃续跑）或按 attempt 规则新建，置 inflight。 */
  const ensureStep = (step: StepName, preferredAttempt: number): RunStep => {
    const rows = runsRepo.listSteps(db, args.runId).filter((s) => s.chapterId === chapter.id && s.step === step);
    const active = rows.find((r) => r.status === 'queued' || r.status === 'inflight');
    if (active) {
      emit({ type: 'step.status', runId: args.runId, chapterNo: args.chapterNo, step, attempt: active.attempt, status: 'inflight', ts: now() });
      runsRepo.markStep(db, active.id, { status: 'inflight', startedAt: now() });
      inflightRef.current = { id: active.id, step, attempt: active.attempt };
      return active;
    }
    const maxAttempt = rows.reduce((m, r) => Math.max(m, r.attempt), 0);
    const attempt = Math.max(maxAttempt + 1, preferredAttempt);
    const row = runsRepo.appendStep(db, { runId: args.runId, chapterId: chapter.id, step, attempt });
    emit({ type: 'step.status', runId: args.runId, chapterNo: args.chapterNo, step, attempt, status: 'inflight', ts: now() });
    runsRepo.markStep(db, row.id, { status: 'inflight', startedAt: now() });
    inflightRef.current = { id: row.id, step, attempt };
    return row;
  };
  const finishStep = (step: StepName, attempt: number, patch: { outputVersionId?: string; outputJson?: object }) => {
    const row = inflightRef.current;
    if (row && row.step === step) {
      runsRepo.markStep(db, row.id, { status: 'done', endedAt: now(), ...patch });
      emit({ type: 'step.status', runId: args.runId, chapterNo: args.chapterNo, step, attempt: row.attempt, status: 'done', ts: now() });
      inflightRef.current = null;
    }
  };
  /** 影子快照=只读旁路（章程 G1③）：失败不炸主路径，错误记账进 finishStep outputJson；禁在此兜底重试。 */
  const writePromptSnapshot = (versionId: string, step: 'draft' | 'rewrite', assembled: AssembledPrompt): { snapshotError?: string } => {
    if (!promptSnapshotOn) return {};
    try {
      appendPromptSnapshot(db, { runId: args.runId, bookId: args.bookId, chapterId: chapter.id, versionId, step, systemText: assembled.system, userText: assembled.user, slotReport: assembled.slotReport });
      return {};
    } catch (e) {
      return { snapshotError: (e as Error).message };
    }
  };

  let rounds = doneCount('rewrite');
  const lastQcDone = priorSteps.filter((s) => s.step === 'qc' && s.status === 'done').at(-1);
  let prevOverall: number | null | undefined =
    lastQcDone && resumeFrom ? ((lastQcDone.outputJson as { l1?: { overall?: number } } | undefined)?.l1?.overall ?? undefined) : undefined;
  // Task-08（DEC-2026-1201-01）：带内偏向需要 charCount/hardFail 两列；hardFail 取该版本已落盘 qc 记录，取不到置 false（只影响池归属不影响回退）
  const roundVersions: Array<{ id: string; overall: number; charCount: number; hardFail: boolean }> = [];
  // 恢复时把既往轮次的 overall 计入最佳版本比较
  if (resumeFrom) {
    const qcHardFailByVer = new Map<string, boolean>();
    for (const s of priorSteps) {
      if (s.step === 'qc' && s.status === 'done' && s.outputVersionId) {
        qcHardFailByVer.set(s.outputVersionId, (s.outputJson as { l0?: { hardFail?: boolean } } | undefined)?.l0?.hardFail ?? false);
      }
    }
    for (const r of priorSteps.filter((s) => s.status === 'done' && s.outputVersionId && ['draft', 'rewrite'].includes(s.step))) {
      const v = chaptersRepo.getVersion(db, r.outputVersionId!);
      const overall = (v?.params as { overall?: number } | undefined)?.overall;
      if (v && overall != null) roundVersions.push({ id: v.id, overall, charCount: countChars(v.content), hardFail: qcHardFailByVer.get(r.outputVersionId!) ?? false });
    }
  }
  let currentVersion!: { id: string; content: string };

  try {
    // ── 风格注入素材（book 绑定档案时；0.1 挂机路径恒无档案 → 跳过）──
    // DEC-2026-1117-04 裁决③：删除 `runMode !== 'continue'` 注入门——续写亦注入混合风格；
    // dims/axes/rules/terms/samples 全部走合并形态（与现单档案同形流入既有槽）
    let styleRulesText = '';
    let styleTerms: StyleTermDto[] = [];
    let styleFreqTermsText = ''; // DEC-2026-1125-03①：高频词常注槽文本（不受 fewShot 开关门控）
    let styleFreqTerms: StyleTermDto[] = []; // Task-07（DEC-2026-1201-01）：词表进 task 级铁则块【高频词提醒】（恒末位），常注槽文本不变
    let styleDims: Record<StyleDimension, string> | undefined;
    let styleAxes: Record<StyleAxis, number> | undefined;
    let styleSamples: StyleSample[] = [];
    let styleSampleIds: string[] = [];
    if (merged) {
      styleRulesText = merged.rulesText;
      styleTerms = merged.terms;
      styleFreqTermsText = renderFreqTermsBlock(merged.freqTerms, config.budgets.draft.freqTerms);
      styleFreqTerms = merged.freqTerms; // Task-07：同一份词表双路呈现（system 常注槽 + task 铁则块），互不挤占
      styleDims = merged.dims;
      // merged.axes 为 Partial 形态（merge 第 4 步 P 空不写入）；renderStyleDimsBlock 内部逐轴 typeof 守卫，Partial 安全
      styleAxes = merged.axes as Record<StyleAxis, number>;
      styleSamples = merged.samples;
      styleSampleIds = styleSamples.map((x) => x.id);
    }
    // B1：七维六轴画像文本与 fewShot 块提前装配（draft 与 full 重写共用同一块；targeted 补 styleRules+styleDims+fewShot 精简槽，DEC-2026-1122-03①）
    const styleDimsText = styleDims && styleAxes ? renderStyleDimsBlock(styleDims, styleAxes, config.budgets.draft.styleDims) : '';
    // B4 裁决④：fewShot 块受逐书开关控制（默认关）；styleSamples 采集、styleSampleIds 记录、抄用检测（:289 referenceTexts）一概不看开关；绑定默认开由 DEC-2026-1122-03③ 落地
    const fewShotBlock =
      book.styleFewshotOn && styleSamples.length > 0
        ? renderStyleBlock('', styleSamples, config.budgets.draft.fewShot, styleTerms)
        : undefined;
    // 续写质量批 D：续写回路浓缩风格块（只带规则/词表行，禁带样本防 plagiarism 误触）；generate 模式同样无条件注入
    const contStyleBlock = renderContinuationStyleBlock({ styleRulesText, freqTerms: styleFreqTerms, scaleDimText: styleDims?.['尺度'] });

    // ②层指导编译器（flag INKFORGE_REFACTOR_L2_OPERATOR，缺省 off=零行为变化；docs/plans/2026-12-03-l2-operators.md）。
    // 消费已落库契约钉版（依赖序 ①→②）：run.contract_hash → contract_versions.body_json；缺席三态显式 skip + notice（禁静默默认）。
    const guidanceOutcome = resolveChapterGuidance(db, config, { runRow, chapterNo: args.chapterNo });
    const guidanceActive = guidanceOutcome.kind === 'compiled' && pickBudgetProfile(drafterCap.contextWindow) === 'draft';
    if (guidanceOutcome.kind === 'skipped') {
      emit({ type: 'run.notice', runId: args.runId, code: 'guidance_skipped', message: `指导编译器跳过：${guidanceOutcome.reason}`, ts: now() });
    } else if (guidanceOutcome.kind === 'compiled' && guidanceOutcome.outcome.kind === 'fallback') {
      emit({ type: 'run.notice', runId: args.runId, code: 'guidance_minimal_safe', message: '本档未命中风格算子，已回退通用最小安全集——是否补充风格档案后重编译契约？', ts: now() });
    } else if (guidanceOutcome.kind === 'shadow' && guidanceOutcome.outcome.kind !== 'empty') {
      emit({ type: 'run.notice', runId: args.runId, code: 'guidance_shadow', message: `指导影子选配：[${guidanceOutcome.outcome.operatorIds.join(',')}]`, ts: now() });
    }

    // ③层供给收缩（flag INKFORGE_REFACTOR_L3_SUPPLY，缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）。
    // compact=契约稳定前缀+任务块+前章尾双锚三件预装（prevTail 4000/prev2Tail 500 维持 DEC-2026-1202-03 勿改）；
    // worldview/characters/continuity/fewShot 不预装（D-2）；缺席三态显式 skip 回旧路径（禁静默默认）。
    const supplyOutcome = resolveCompactSupply(db, config, { runRow });
    if (supplyOutcome.kind === 'skipped') {
      emit({ type: 'run.notice', runId: args.runId, code: 'supply_skipped', message: `供给收缩跳过：${supplyOutcome.reason}`, ts: now() });
    } else if (supplyOutcome.kind === 'shadow') {
      emit({ type: 'run.notice', runId: args.runId, code: 'supply_shadow', message: '供给收缩影子：compact 槽集已计算（读数入 draft outputJson.supplyShadow）', ts: now() });
    }
    const compactActive = supplyOutcome.kind === 'compiled' && pickBudgetProfile(drafterCap.contextWindow) === 'draft';

    // ④层门参数契约绑定（flag INKFORGE_REFACTOR_L4_GATEBIND，缺省 off=零行为变化）：机制留代码、参数从契约绑定（蓝图 :62）。
    // 仅派生自契约四项；独立红线四项禁消费（defaults.ts notation）；scoreThreshold/minGain/maxRounds 不入绑定面=人裁决。
    const gateBind = resolveBoundGateParams(db, config, runRow);
    if (gateBind.kind === 'skipped') {
      emit({ type: 'run.notice', runId: args.runId, code: 'gate_params_skipped', message: `门参数绑定跳过：${gateBind.reason}`, ts: now() });
    } else if (gateBind.kind === 'shadow' && gateBind.diffs.length > 0) {
      emit({ type: 'run.notice', runId: args.runId, code: 'gate_params_shadow', message: `门参数影子差分：[${gateBind.diffs.map((d) => `${d.key}: 契约 ${d.contract} ≠ 现行 ${d.current}`).join('；')}]`, ts: now() });
    }
    const gateBound = gateBind.kind === 'bound' ? gateBind.bound : undefined;

    // ── draft（复用或新建）──
    // ④层作者记忆（L4-MEM）：draftTask 提升至 draft/resume 双分支共用作用域（表达式逐字搬移零改写，off 路径逐字节锚）；
    // resume 时 draft 步复用不重生成 → rewrite 步 memOutcome 回落现行 draftTask（计划 Task-B3 钉值「缺步回落现行 draftTask」）。
    const draftTask = renderDraft({ chapterNo: args.chapterNo, targetChars, worldview: '', blueprint }) + (runMode === 'continue' ? '\n前文腔调优先，文风档案作质感参照。' : '') + (fewShotBlock ? FEWSHOT_GUARD_TEXT : '') + renderTaskSummaryBlock({ mustHaveBeats: blueprint.mustHaveBeats, styleRulesText: styleRulesText, landingWords, freqTerms: styleFreqTerms, scaleDimText: styleDims?.['尺度'] });
    if (resumeFrom && resumeFrom !== 'draft' && doneCount('draft') > 0) {
      const draftRow = priorSteps.find((s) => s.step === 'draft' && s.status === 'done')!;
      const v = chaptersRepo.getVersion(db, draftRow.outputVersionId!)!;
      currentVersion = { id: v.id, content: v.content };
    } else {
      ensureStep('draft', 1);
      throwIfAborted();
      const draftFlusher = createPartialFlusher(db, inflightRef.current!.id);
      const roster = filterRosterForChapter(
        // 0009 下线：写第 X 章时已下线（第N章起下线，X>=N）的角色不进人物卡槽，防写手让其再登场
        booksRepo.listActiveCharacters(db, args.bookId, args.chapterNo),
        blueprintText(blueprint),
      );
      const charactersText = renderCharacterCards(roster.cards);
      // L1 二阶段 #1（flag INKFORGE_REFACTOR_L1_WDIGEST，缺省 off=零行为变化）：worldview 槽改注入蒸馏摘要（docs/plans/2026-12-03-l1-wdigest.md）。
      // 失效检测=读时比对 sha256(book.description) 与档案 source_hash；未绑定/失效/draft8k 机 → 回落 description（flag on 新路径内的源级回落，语义显式钉死）。
      const digestProfile = book.worldviewDigestId ? worldviewRepo.getWorldviewDigestProfile(db, book.worldviewDigestId) : undefined;
      const useDigest =
        config.wdigest &&
        digestProfile !== undefined &&
        digestProfile.sourceHash === createHash('sha256').update(book.description).digest('hex') &&
        pickBudgetProfile(drafterCap.contextWindow) === 'draft';
      const worldviewText = useDigest ? digestProfile!.digest : book.description;
      const draftBudgets = useDigest ? config.budgets.draftDigest : config.budgets.draft; // 摘要档重排：worldview 3000 / task 3000 / blueprint 3000（首轮灰度候选值）
      // R2 修正（critic MATERIAL_CONFLICT 级）：预算覆写基座=现行 draftBudgets（W-B/WDIGEST 产出，可能为 digest 档），禁 config.budgets.draft——
      // 收编=methodSlot 预算抑制（assembler 守卫复用）；off/shadow/skipped/8k 四态 methodSlot 照旧；guidanceActive 与 useDigest 正交。
      const guidanceBudgets = guidanceActive ? { ...draftBudgets, methodSlot: 0, operator: OPERATOR_SLOT_BUDGET } : draftBudgets;
      // ③层供给收缩分流（flag INKFORGE_REFACTOR_L3_SUPPLY）：draftTask=现行表达式逐字搬移零改写（off 路径逐字节锚）；
      // compactTask=renderDraft 同参 + renderTaskSummaryBlock 的 styleRulesText/freqTerms/scaleDimText 取契约 body——惰性求值（compact 未激活不计算）。
      const compactTask = compactActive && supplyOutcome.kind === 'compiled'
        ? renderDraft({ chapterNo: args.chapterNo, targetChars, worldview: '', blueprint }) + (runMode === 'continue' ? '\n前文腔调优先，文风档案作质感参照。' : '') + (fewShotBlock ? FEWSHOT_GUARD_TEXT : '') + renderTaskSummaryBlock({ mustHaveBeats: blueprint.mustHaveBeats, styleRulesText: supplyOutcome.body.styleProfile.rulesText, landingWords, freqTerms: supplyOutcome.body.styleProfile.freqTerms, scaleDimText: supplyOutcome.body.styleProfile.dims['尺度'] })
        : '';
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
      const draftAssembled = compactAssembled ?? assembleContext(
        draftSlots(
          {
            hardRules,
            worldview: worldviewText,
            worldviewSource: config.wdigest ? (useDigest ? 'digest' as const : 'description' as const) : undefined, // flag off 时 undefined=键不透传，槽形状零变化
            operator: guidanceActive && guidanceOutcome.kind === 'compiled' ? guidanceOutcome.outcome.block : undefined,
            characters: charactersText || undefined,
            styleDims: styleDimsText || undefined,
            styleRules: styleRulesText || undefined,
            freqTerms: styleFreqTermsText || undefined,
            blueprint: blueprintText(blueprint),
            continuity: continuityText,
            prevTail: prevTexts.length > 0 ? prevTexts[0] : '',
            prev2Tail: prevTexts.length > 1 ? prevTexts[1] : '',
            fewShot: fewShotBlock,
            task: draftTask,
          },
          guidanceBudgets,
        ),
        totalBudget,
      );
      const draftComplete = (user: string) =>
        roleProvider('drafter').complete({
          system: draftAssembled.system,
          user,
          temperature: drafterCap.temperature ?? 0.9, // S1-B 收编：profile.overrides.temperature
          topP: drafterCap.topP ?? 0.9, // S1-B 收编
          // ③层供给收缩：compact 档输出预算分流（compactTotalBudget=9800；off/未激活=sumSlotBudget 旧路径逐字节不变）
          maxOutputTokens: compactAssembled
            ? estimateOutputBudget(targetChars, compactTotalBudget(config.budgets.draftCompact), drafterCap.provider)
            : estimateOutputBudget(targetChars, sumSlotBudget({ ...guidanceBudgets }), drafterCap.provider),
          timeoutMs: drafterCap.timeoutMs ?? config.timeouts.draft, // S1-B 收编
          meta: { step: 'draft', chapterNo: args.chapterNo },
          signal,
          onDelta: (t) => {
            emit({ type: 'step.delta', runId: args.runId, chapterNo: args.chapterNo, step: 'draft', text: t, ts: now() });
            deps.onPartial?.(t);
            draftFlusher.push(t);
          },
        }).finally(() => draftFlusher.flush());
      const draftFirst = await draftComplete(draftAssembled.user);
      const draftStitched = await runStitchLoop(draftFirst, (written) => draftComplete(renderStitchContinuation(written, contStyleBlock)));
      const draftStitchJson = draftStitched.segments > 1 ? { stitchSegments: draftStitched.segments } : {};
      // Task-09（DEC-2026-1201-01）：低带扩写回路——起草版低于字数带下限（80% 严格小于，恰带内不触发）时定向续写补足，上限 2 段；
      //   每段=一次完整生成调用（实测吞吐 ~47 tok/s，单段分钟级成本）。仅作用 draft 轮，rewrite 轮既有 band 文案+缩水门不变。
      const lowerBand = Math.round(targetChars * 0.8);
      let draftText = draftStitched.text;
      let expandSegments = 0;
      while (countChars(draftText) < lowerBand && expandSegments < 2) {
        const more = await draftComplete(renderExpandContinuation(draftText, targetChars - countChars(draftText), contStyleBlock));
        draftText = stitchSegments([draftText, more.text]);
        expandSegments++;
      }
      const expandJson = expandSegments > 0 ? { expandSegments } : {};
      const draftVersion = chaptersRepo.appendChapterVersion(db, {
        chapterId: chapter.id,
        kind: 'draft',
        content: draftText,
        runId: args.runId,
        promptHash: hashPrompt(draftAssembled.system, draftAssembled.user),
        model,
        params: { usage: draftFirst.usage, provider: roleLabel('drafter'), finishReason: draftStitched.finishReason, ...draftStitchJson, ...expandJson },
        styleSampleIds,
      });
      const rosterWarnJson = roster.warning ? { warnings: [roster.warning] } : {};
      // 影子快照记首调装配面（与 promptHash 同源 draftAssembled；stitch/expand 后续调用不在快照范围）
      const snap = writePromptSnapshot(draftVersion.id, 'draft', draftAssembled);
      // ③层供给影子读数（flag INKFORGE_REFACTOR_L3_SUPPLY_SHADOW，只算不注入）：缺席=零键，off 形状零变化。
      // shadow 且契约缺席：contractPrefix='' 记账，读数仍出（影子读数非条件真值消费，resolveChapterGuidance shadow 占位先例同构）。
      const supplyShadowJson =
        supplyOutcome.kind === 'shadow' && pickBudgetProfile(drafterCap.contextWindow) === 'draft'
          ? { supplyShadow: computeCompactShadow({ hardRules, contractPrefix: supplyOutcome.body ? renderContractPrefix(supplyOutcome.body) : '', task: draftTask, prevTail: prevTexts.length > 0 ? prevTexts[0] : '', prev2Tail: prevTexts.length > 1 ? prevTexts[1] : '', operator: guidanceActive && guidanceOutcome.kind === 'compiled' ? guidanceOutcome.outcome.block : undefined }, config.budgets.draftCompact, totalBudget) }
          : {};
      finishStep('draft', 1, {
        outputVersionId: draftVersion.id,
        outputJson: { usage: draftFirst.usage, provider: roleLabel('drafter'), providerProfile: drafterCap.label.split(':')[0], providerModel: drafterCap.model, configVersion: config.llm.configVersion, finishReason: draftStitched.finishReason, ...draftStitchJson, ...expandJson, ...rosterWarnJson, ...snap, ...supplyShadowJson, ...(config.l4Mem || config.l4MemShadow ? { draftTaskText: draftTask } : {}), ...(guidanceOutcome.kind === 'compiled' && guidanceOutcome.outcome.kind === 'fallback' ? { guidancePending: { code: 'guidance_minimal_safe', ts: now() } } : {}) },
      });
      draftFlusher.discard();
      currentVersion = { id: draftVersion.id, content: draftVersion.content };
    }

    // C3（DEC-2026-1129-01③）：起草版字数钉值（本管线轮次内恒定），供修订轮缩水硬门与提示复用；
    // draftVersionId 用于区分当前受检版本是 draft 还是 revised（与 version.kind 同义）。
    const draftCharCount = countChars(currentVersion.content);
    const draftVersionId = currentVersion.id;

    // ── qc / rewrite 循环 ──
    let degraded: RunOutcome['degraded'] = undefined;
    for (;;) {
      chaptersRepo.setChapterStatus(db, chapter.id, 'in_qc');
      const qcStep = ensureStep('qc', rounds + 1);
      const qcAttempt = qcStep.attempt;
      throwIfAborted();
      const l0 = runL0Checks({
        draft: currentVersion.content,
        targetChars,
        prevTexts,
        blueprint,
        continuity: { characters: snapshot.characters },
        voiceRefMetrics,
        // C2/C3（DEC-2026-1129-01③）：续写以锚点前文为脚本基准；缩水门仅 revised 版本传入
        referenceText: runMode === 'continue' && prevTexts.length > 0 ? prevTexts.join('\n') : undefined,
        minCharsFloor: currentVersion.id !== draftVersionId ? Math.round(draftCharCount * (gateBound?.shrinkGuardFloor ?? 0.85)) : undefined, // DEC-2026-1202-09①：60%→85%
        bound: gateBound,
        // 抄用检测接线（B6）：generate 模式以本次注入的 few-shot 样本为参考文本
        referenceTexts: runMode === 'generate' && styleSamples.length > 0 ? styleSamples.map((s) => s.text) : undefined,
        cliches,
        landingWords,
      });
      // ⑤层审校实时查询（flag INKFORGE_REFACTOR_L5_QCREAL，缺省 off=零行为变化；docs/plans/2026-12-03-l5-l6-plan.md）。
      // 同源取数（D-1）：on 且零降级时与 off 逐字节一致；manual 级=notice+槽空+记账（禁跳锚硬写——审校只读面语义声明见 D-1）。
      const qcReal = config.l5QcReal || config.l5QcRealShadow;
      const qcBp = qcReal ? supplyGuard.fetch('blueprint', () => queryBlueprint(db, args.bookId, args.chapterNo)) : undefined;
      const qcCont = qcReal ? supplyGuard.fetch('continuity', () => queryContinuity(db, args.bookId, args.chapterNo)) : undefined;
      if (config.l5QcReal && qcBp?.anchor === undefined && supplyGuard.manualNoticed()) {
        emit({ type: 'run.notice', runId: args.runId, code: 'supply_manual', message: `供给降级至人工补料：审校基准缺失（blueprint 档），请补料后重跑该章`, ts: now() });
        supplyGuard.consumeManual('blueprint');
      }
      // continuity 同式（文案 continuity 档；两 kind 独立 notice）
      if (config.l5QcReal && qcCont?.anchor === undefined && supplyGuard.manualNoticed()) {
        emit({ type: 'run.notice', runId: args.runId, code: 'supply_manual', message: `供给降级至人工补料：审校基准缺失（continuity 档），请补料后重跑该章`, ts: now() });
        supplyGuard.consumeManual('continuity');
      }
      const qcBlueprintText = config.l5QcReal ? (qcBp?.anchor?.text ?? '') : blueprintText(blueprint);
      const qcContinuityText = config.l5QcReal ? (qcCont?.anchor?.text ?? '') : continuityText;
      const l1: L1Report = await runL1Qc(
        { provider: roleProvider('qc'), config, hardRules },
        {
          draft: currentVersion.content,
          blueprintText: qcBlueprintText,
          continuityText: qcContinuityText,
          round: rounds,
          chapterNo: args.chapterNo,
          signal,
          positiveItems: guidanceActive && guidanceOutcome.kind === 'compiled' && guidanceOutcome.outcome.kind === 'selected' ? guidanceOutcome.outcome.qcItems : undefined,
        },
      );
      const gate = decideGate({ l0, l1, roundsUsed: rounds, prevOverall }, { scoreThreshold, minGain: config.quality.minGain, maxRounds });
      // ④层归因遥测（flag INKFORGE_REFACTOR_L4_TELEM，缺省 off=零写入零行为变化；参数变更永远人裁决=报告只出数）。
      const telem = config.l4Telem
        ? appendAttributionRows(db, { runId: args.runId, bookId: args.bookId, chapterId: chapter.id, chapterNo: args.chapterNo, versionId: currentVersion.id, contractHash: runRow?.contractHash, l0, l1, gate })
        : {};
      // ⑤层影子读数（flag INKFORGE_REFACTOR_L5_QCREAL_SHADOW，缺省 off=零键；影单开只加 fetch+读数键不改输入源）
      const qcShadowJson = config.l5QcRealShadow
        ? { qcSupplyShadow: { queries: [qcBp, qcCont].filter(Boolean).map((r) => ({ kind: r!.anchor?.kind ?? 'blueprint', origin: r!.anchor?.origin ?? '', truncated: r!.anchor?.truncated ?? false, lastGoodUsed: r!.lastGoodUsed, level: r!.level })), ...supplyGuard.snapshot() } }
        : {};
      finishStep('qc', qcAttempt, { outputVersionId: currentVersion.id, outputJson: { l0, l1, gate, usageProvider: roleLabel('qc'), ...telem, ...qcShadowJson } });
      chaptersRepo.setVersionParams(db, currentVersion.id, { overall: l1.overall });
      if (!roundVersions.some((rv) => rv.id === currentVersion.id)) roundVersions.push({ id: currentVersion.id, overall: l1.overall ?? -1, charCount: countChars(currentVersion.content), hardFail: l0.hardFail }); // Task-08：l0 此点在手边直接透传

      if (gate.action === 'pass') break;
      if (gate.action === 'needs_human') {
        // E 止损（owner 2026-12-01 拍板）：轮尽/无改善即停一律降档入库 + 标记，不再产 needs_human 章状态
        degraded = { reason: 'gate_needs_human', reasons: gate.reasons, overall: l1.overall, roundsUsed: rounds, ts: now() };
        break;
      }
      // gate.action === 'rewrite' → 轮数已由 decideGate 保证未满
      // ⑤层唯一 LLM 分诊点（flag INKFORGE_REFACTOR_L5_TRIAGE，缺省 off=零行为变化；docs/plans/2026-12-03-l5-l6-plan.md）。
      // 四分诊（误报/句修/段修/结构）单调用无状态（蓝图 :64-65）：低置信/超时/解析失败回退规则门现行判定（chooseRewriteMode 零触碰），
      // 分诊失败不计入 rewrite 轮次（回退路径 rounds 语义与 off 逐字节同，D-2）。
      const resolveChapterTriage = async (): Promise<{ kind: 'off' } | TriageOutcome> => {
        if (!config.l5Triage && !config.l5TriageShadow) return { kind: 'off' }; // off 哨兵：零调用零消费，mode 恒走规则门现行
        try {
          const anchor = supplyGuard.fetch('continuity', () => queryContinuity(db, args.bookId, args.chapterNo)).anchor?.text;
          const task = renderTriageTask({
            findings: l1.findings,
            l0FailedNames: l0.checks.filter((c) => !c.pass).map((c) => c.name),
            continuityAnchor: anchor,
          });
          const qcCap = resolveRole(config, 'qc'); // S1-B：triage 点新增 qc 解析（既有 try 内、complete 前；零 profile 走 D4 占位/沿 catch 回规则门）
          const res = await roleProvider('qc').complete({
            system: renderHardRules(targetChars),
            user: task,
            temperature: qcCap.temperature ?? 0.2, // S1-B 收编
            topP: qcCap.topP ?? 0.9, // S1-B 收编
            maxOutputTokens: 512,
            timeoutMs: qcCap.timeoutMs ?? config.timeouts.qc, // S1-B 收编
            meta: { step: 'qc', chapterNo: args.chapterNo, round: rounds },
            signal,
          });
          return resolveTriageOutcome(parseTriageVerdict(res.text));
        } catch (e) {
          return { kind: 'fallback', reason: triageFallbackFromError(e) };
        }
      };
      const triageOutcome = await resolveChapterTriage();
      if (triageOutcome.kind === 'fallback') {
        emit({ type: 'run.notice', runId: args.runId, code: 'triage_skipped', message: `分诊回退规则门：${triageOutcome.reason}`, ts: now() });
      } else if (triageOutcome.kind === 'parsed' && triageAction(triageOutcome.verdict).action === 'skip') {
        emit({ type: 'run.notice', runId: args.runId, code: 'triage_false_positive', message: `分诊判误报：${triageOutcome.verdict.note}（本轮跳过修订，记账入版本 params.triageOverride）`, ts: now() });
      } else if (triageOutcome.kind === 'parsed' && config.l5TriageShadow && !config.l5Triage) {
        const observedKind: TriageVerdictKind = triageOutcome.verdict.kind; // 影读数 kind 钉型（TriageVerdictKind 管线消费面）
        emit({ type: 'run.notice', runId: args.runId, code: 'triage_shadow', message: `分诊影子：${observedKind}（读数入步 outputJson.triageShadow）`, ts: now() });
      }
      if (config.l5Triage && triageOutcome.kind === 'parsed' && triageAction(triageOutcome.verdict).action === 'skip') {
        // 误报 skip：本轮不修订（run/step 不动=无 rewrite 步——处置须在 ensureStep('rewrite') 之前；
        // 记账落版本 params.triageOverride，D-2/degraded 先例 chapter.ts:717 同构）
        if (config.l5TriageShadow) {
          // D-7：skip 无 rewrite 步 → 影读数落 qc finishStep outputJson 同名键（markStep merge 补记）
          const qcStepRow = runsRepo.listSteps(db, args.runId).filter((s) => s.chapterId === chapter.id && s.step === 'qc').at(-1);
          if (qcStepRow) runsRepo.markStep(db, qcStepRow.id, { outputJson: { ...qcStepRow.outputJson, triageShadow: triageOutcome } });
        }
        chaptersRepo.setVersionParams(db, currentVersion.id, { triageOverride: { verdict: triageOutcome.verdict, ts: now() } });
        break; // 退出 qc/rewrite 循环，finalize 照常走 best 选择
      }
      rounds++;
      const rewriteStep = ensureStep('rewrite', rounds + 1);
      const rwAttempt = rewriteStep.attempt;
      throwIfAborted();
      const rwFlusher = createPartialFlusher(db, inflightRef.current!.id);
      let mode = chooseRewriteMode(l0, l1); // 规则门现行判定（off/回退路径恒走，逐字节同）
      if (config.l5Triage && triageOutcome.kind === 'parsed') {
        const act = triageAction(triageOutcome.verdict);
        if (act.action !== 'skip') mode = act.action; // 'targeted' | 'full'（结构补判/句修段修；skip 已在上方 break）
      }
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
      const clicheFix = l0.clicheHits.length > 0 ? `以下套话句必须整句删除或改写（不得保留原句式）：${l0.clicheHits.map((h) => `「${h}」`).join('、')}。` : '';
      const echoFix = l0.checks.find((c) => c.name === 'echo_20gram' && !c.pass) ? '正文与前文存在 20 字以上连续复文，必须彻底改写复文段，不得换皮复用。' : '';
      const scriptFix = l0.checks.find((c) => c.name === 'script_consistency' && !c.pass) ? '正文脚本必须与前文完全一致（简体/繁体不得混用），逐字清除相反脚本字符。' : '';
      const landingPreserve = blueprint.mustHaveBeats.length > 0 ? '蓝图必含节拍（含关键词）不得在修订中丢失，缺失必须补写。' : '';
      const shrinkGuardFix = `修订不得缩水：本轮正文字数必须 ≥ 原草稿的 ${Math.round((gateBound?.shrinkGuardFloor ?? 0.85) * 100)}%（原草稿 ${draftCharCount} 字，下限 ${Math.round(draftCharCount * (gateBound?.shrinkGuardFloor ?? 0.85))} 字），只许修问题不许整段删减。`;
      // D-A（DEC-2026-1122-03①）：few-shot 样本仅供腔调与尺度参照，prompt 层防逐字搬运（plagiarism 检查器零改动）；Task-04 起改引模块级常量（与 draft 侧对称共享文本）
      const fewShotGuard = fewShotBlock ? FEWSHOT_GUARD_TEXT : '';
      const taskInstruction = appendPositiveFixHint(
        mode === 'targeted'
          ? `仅修复所列问题，其余内容保持原样；输出前清点正文字数，必须落在 ${Math.round(targetChars * 0.9)}-${Math.round(targetChars * 1.1)} 字之间（绝对上限 ${Math.round(targetChars * 1.2)} 字）；${shrinkGuardFix}章尾不得与前文章尾段落复现；${fewShotGuard}${echoFix}${scriptFix}${clicheFix}${landingPreserve}直接输出修订后的完整章节正文。`
          : `按硬规则与蓝图整章重写，消除全部所列问题；输出前清点正文字数，必须落在 ${Math.round(targetChars * 0.9)}-${Math.round(targetChars * 1.1)} 字之间（绝对上限 ${Math.round(targetChars * 1.2)} 字）；${shrinkGuardFix}章尾不得与前文章尾段落复现；${fewShotGuard}${echoFix}${scriptFix}${clicheFix}${landingPreserve}直接输出完整章节正文。`,
        l1.findings,
        { cliche: clicheFix, echo: echoFix, script: scriptFix, shrink: shrinkGuardFix, fewshot: fewShotGuard },
      );
      const taskText = renderRewrite({ findings: l1.findings, taskInstruction }) + renderTaskSummaryBlock({ mustHaveBeats: blueprint.mustHaveBeats, styleRulesText: styleRulesText, landingWords, freqTerms: styleFreqTerms, scaleDimText: styleDims?.['尺度'] });
      // ④层作者记忆：targeted 输入抽出（shadow 8k 档 originalShrink 读数需无 memory 复装配对照）；memory 仅 targeted 注入，full 式复用 draftSlots 无 memory 槽（D-5 零触）
      const targetedInput = {
        original: currentVersion.content,
        findings: l1.findings,
        factBaselineText: continuityText,
        mode,
        taskInstruction: taskText,
        hardRules,
        styleRules: styleRulesText || undefined,
        styleDims: styleDimsText || undefined,
        freqTerms: styleFreqTermsText || undefined,
        fewShot: fewShotBlock,
        memory: config.l4Mem && memOutcome.kind === 'built' ? memOutcome.block : undefined,
      };
      const rwSlots =
        mode === 'targeted'
          ? buildRewriteSlots(targetedInput, config.budgets.rewrite)
          : buildRewriteSlots(
              {
                original: currentVersion.content,
                findings: l1.findings,
                factBaselineText: continuityText,
                mode,
                taskInstruction: taskText,
                hardRules,
                worldview: book.description,
                blueprint: blueprintText(blueprint),
                continuity: continuityText,
                prevTail: prevTexts.length > 0 ? prevTexts[0] : '',
            prev2Tail: prevTexts.length > 1 ? prevTexts[1] : '',
                styleRules: styleRulesText || undefined,
                styleDims: styleDimsText || undefined,
                freqTerms: styleFreqTermsText || undefined,
                fewShot: fewShotBlock,
                draftBudgets: config.budgets.draft,
              },
              config.budgets.rewrite,
            );
      const rwAssembled = assembleContext(rwSlots, rewriterCap.contextWindow - rewriterCap.maxOutput - 500);
      // ④层影子读数（flag INKFORGE_REFACTOR_L4_MEM_SHADOW，只算不注入）：memShadow 记忆块读数；
      // 8k 档（critic OPEN-3 条件）追加 originalShrink=memory 注入前后 original 槽 usedChars 降幅（观测留痕供 G2 裁 8k 是否禁用 memory）。
      const memShadowJson = (() => {
        if (!(config.l4MemShadow && memOutcome.kind === 'built')) return {};
        const reading: { totalChars: number; sections: { task: boolean; draft: boolean; findings: number }; originalShrink?: number } = { ...memOutcome.reading };
        if (mode === 'targeted' && pickBudgetProfile(rewriterCap.contextWindow) === 'draft8k') {
          const noMemAssembled = assembleContext(buildRewriteSlots({ ...targetedInput, memory: undefined }, config.budgets.rewrite), totalBudget);
          const originalWith = rwAssembled.slotReport.find((r) => r.name === 'original')!.usedChars;
          const originalWithout = noMemAssembled.slotReport.find((r) => r.name === 'original')!.usedChars;
          reading.originalShrink = originalWithout - originalWith;
        }
        return { memShadow: reading };
      })();
      const rewriteComplete = (user: string) =>
        roleProvider('rewriter').complete({
          system: rwAssembled.system,
          user,
          temperature: rewriterCap.temperature ?? 0.7, // S1-B 收编
          topP: rewriterCap.topP ?? 0.9, // S1-B 收编
          maxOutputTokens: estimateOutputBudget(targetChars, sumSlotBudget({ ...config.budgets.rewrite }), rewriterCap.provider),
          timeoutMs: rewriterCap.timeoutMs ?? config.timeouts.rewrite, // S1-B 收编
          meta: { step: 'rewrite', chapterNo: args.chapterNo, round: rounds },
          signal,
          onDelta: (t) => {
            emit({ type: 'step.delta', runId: args.runId, chapterNo: args.chapterNo, step: 'rewrite', text: t, ts: now() });
            deps.onPartial?.(t);
            rwFlusher.push(t);
          },
        }).finally(() => rwFlusher.flush());
      const rwFirst = await rewriteComplete(rwAssembled.user);
      const rwStitched = await runStitchLoop(rwFirst, (written) => rewriteComplete(renderStitchContinuation(written, contStyleBlock)));
      const rwStitchJson = rwStitched.segments > 1 ? { stitchSegments: rwStitched.segments } : {};
      const revised = chaptersRepo.appendChapterVersion(db, {
        chapterId: chapter.id,
        kind: 'revised',
        content: rwStitched.text,
        runId: args.runId,
        promptHash: hashPrompt(rwAssembled.system, rwAssembled.user),
        model: rewriterCap.model,
        parentVersionId: currentVersion.id,
        params: { usage: rwFirst.usage, round: rounds, provider: roleLabel('rewriter'), finishReason: rwStitched.finishReason, ...rwStitchJson },
      });
      // 影子快照与 rewrite promptHash 同源（rwAssembled 首调装配面）
      const snap = writePromptSnapshot(revised.id, 'rewrite', rwAssembled);
      finishStep('rewrite', rwAttempt, {
        outputVersionId: revised.id,
        outputJson: {
          usage: rwFirst.usage,
          round: rounds,
          provider: roleLabel('rewriter'),
          providerProfile: rewriterCap.label.split(':')[0],
          providerModel: rewriterCap.model,
          configVersion: config.llm.configVersion,
          finishReason: rwStitched.finishReason,
          ...rwStitchJson,
          ...snap,
          ...memShadowJson,
          // ⑤层分诊读数（L5-C）：主 on 非 off 时 triage 供观测；影 on 时 triageShadow（章程 §5 影子开≠切流，主影同开主优先消费+影键照落）
          ...(config.l5Triage && triageOutcome.kind !== 'off' ? { triage: triageOutcome } : {}),
          ...(config.l5TriageShadow && triageOutcome.kind !== 'off' ? { triageShadow: triageOutcome } : {}),
        },
      });
      rwFlusher.discard();
      currentVersion = { id: revised.id, content: revised.content };
      prevOverall = l1.overall;
    }
    // ── finalize 先选 best（Task-08 DEC-2026-1201-01）：带内且 L0 无硬挂的轮次构成偏向池（带定义与 l0 length ±20% 逐字同式），池内 overall 最大、相等取追加序后者；
    //    池空回退旧行为（全体 overall 最大）逐字节不变 ──
    const inBand = roundVersions.filter((v) => !v.hardFail && Math.abs(v.charCount - targetChars) <= targetChars * 0.2);
    const pool = inBand.length > 0 ? inBand : roundVersions;
    const best = pool.reduce((b, v) => (v.overall >= b.overall ? v : b), pool[0]);
    // ── summarize（T20）：摘要必须取 finalize 将落指针的 best 版正文 ──
    try {
      ensureStep('summarize', 1);
      throwIfAborted();
      await runSummarizeStep({ db, provider: roleProvider('summarizer'), config, emit }, {
        runId: args.runId,
        chapterId: chapter.id,
        chapterNo: args.chapterNo,
        bookId: args.bookId,
        finalContent: chaptersRepo.getVersion(db, best.id)!.content,
        signal,
      });
      finishStep('summarize', 1, {});
    } catch (e) {
      // D3 平移（E 语义）：降档章 summarize 失败仍吞掉、照常 finalize；正常章失败即抛
      if (!degraded) throw e;
      runsRepo.markStep(db, inflightRef.current!.id, { status: 'failed', endedAt: now(), error: (e as Error).message });
      inflightRef.current = null;
    }
    return finalize(db, chapter.id, best, args, emit, degraded, config);
  } catch (e) {
    const err = e as Error;
    if (inflightRef.current) {
      runsRepo.markStep(db, inflightRef.current.id, { status: 'failed', endedAt: now(), error: err.message });
      emit({
        type: 'step.status',
        runId: args.runId,
        chapterNo: args.chapterNo,
        step: inflightRef.current.step,
        attempt: inflightRef.current.attempt,
        status: 'failed',
        ts: now(),
      });
    }
    emit({ type: 'run.status', runId: args.runId, status: 'failed', ts: now() });
    throw err;
  }
}

function finalize(
  db: Database,
  chapterId: string,
  best: { id: string; overall: number },
  args: { runId: string; bookId: string; chapterNo: number },
  emit: (e: RunEvent) => void,
  degraded: RunOutcome['degraded'] | undefined,
  config: AppConfig,
): RunOutcome {
  // 幂等：同章已有 finalize 行则复用（不重 appendStep，消除重入 UNIQUE 冲突）
  const existingFin = runsRepo.listSteps(db, args.runId).find((s) => s.chapterId === chapterId && s.step === 'finalize');
  const finAttempt = existingFin ? existingFin.attempt : 1;
  if (existingFin) {
    runsRepo.markStep(db, existingFin.id, { status: 'done', endedAt: now(), outputVersionId: best.id });
  } else {
    const finStep = runsRepo.appendStep(db, { runId: args.runId, chapterId, step: 'finalize', attempt: 1 });
    runsRepo.markStep(db, finStep.id, { status: 'done', endedAt: now(), outputVersionId: best.id });
  }
  emit({ type: 'step.status', runId: args.runId, chapterNo: args.chapterNo, step: 'finalize', attempt: finAttempt, status: 'inflight', ts: now() });
  chaptersRepo.setCurrentVersion(db, chapterId, best.id);
  // E 止损：降档标记写入库版 params（merge-patch，与 overall 写入同函数族，零 schema 迁移）
  if (degraded) chaptersRepo.setVersionParams(db, best.id, { degraded });
  const content = chaptersRepo.getVersion(db, best.id)!.content;
  ftsRepo.syncFts(db, chapterId, content);
  // E 止损：章状态恒 done（不再产 needs_human 章状态）
  chaptersRepo.setChapterStatus(db, chapterId, 'done');
  emit({ type: 'step.status', runId: args.runId, chapterNo: args.chapterNo, step: 'finalize', attempt: finAttempt, status: 'done', ts: now() });
  // run 层语义：本章处理完毕即 done（降档信息由版本 params.degraded 承载）
  emit({ type: 'run.status', runId: args.runId, status: 'done', ts: now() });
  // G1 对账钩子（章程 §4 每 run 尾；影子侧零侵入）：runTailReconcile 内部吞错，失败不炸主路径
  runTailReconcile(db, config, args.runId);
  if (config.l4Telem) runAttributionReconcile(db, args.runId);
  const rounds = runsRepo.listSteps(db, args.runId).filter((s) => s.chapterId === chapterId && s.step === 'rewrite' && s.status === 'done').length;
  return { status: 'done', finalVersionId: best.id, rounds, ...(degraded ? { degraded } : {}) };
}
