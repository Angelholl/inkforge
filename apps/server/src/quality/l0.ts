import fs from 'node:fs';
import { countChars, type ChapterBlueprint } from '@inkforge/shared';
import { parseLandingWordsText } from './landing-words';
import { checkScriptConsistency } from './scriptCheck';
import { driftOverBandItems } from '../style/metrics';
import type { BoundGateParams } from '../contract/bind';

interface L0Check {
  name: 'length' | 'cliche' | 'replay_ngram' | 'plagiarism_ngram' | 'beat_coverage' | 'continuity_facts' | 'style_drift' | 'tail_replay' | 'echo_20gram' | 'script_consistency' | 'shrink_guard' | 'word_density' | 'intra_echo_20gram';
  pass: boolean;
  details: string;
}

export interface StyleMetrics {
  medianSentenceLen: number;
  p90SentenceLen: number;
  dialogueRatio: number;
  uniqueCharRatio: number;
}

export interface L0Report {
  checks: L0Check[];
  hardFail: boolean;
  softMajors: number;
  metrics: { charCount: number; replayRatio: number };
  /** 硬禁套话的实际命中句（供重写指令引用） */
  clicheHits: string[];
  /** 续写质量批 C：人物真值源在场（任一角色 state 非空对象）——gate 对人物一致/设定一致降级判据 */
  characterTruthPresent: boolean;
}

/** 套话表：每行一条 JS 正则 source；`!` 前缀=建议级。缺文件/不可读 → 空表 fail-open（镜像 loadLandingWords，
 *  audit 2026-11-23 F-1：此前缺文件/坏正则行会炸整章管线）；坏正则行跳过不炸管线。 */
export function loadCliches(path: string): { hard: RegExp[]; soft: RegExp[] } {
  let lines: string[] = [];
  try {
    lines = fs.readFileSync(path, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== '');
  } catch {
    return { hard: [], soft: [] };
  }
  const hard: RegExp[] = [];
  const soft: RegExp[] = [];
  for (const line of lines) {
    try {
      if (line.startsWith('!')) soft.push(new RegExp(line.slice(1)));
      else hard.push(new RegExp(line));
    } catch {
      /* 坏正则行跳过（容错优先于硬崩） */
    }
  }
  return { hard, soft };
}

export interface LandingWords {
  h: string[];
  l: string[];
}

/** 落地分级词表装载（DEC-2026-1120-10）：[H]/[L] 分节词表，每行一词，# 注释与空行跳过。
 *  其它 [X] 分节（如 [调情]）= 识别为节头但不入库：其下行忽略（DEC-2026-1122-01 词表调情档护栏，防被吸进上一节）。
 *  文件缺失/不可读 → 空表：AND 层跳过（fail-open 保守放行）。镜像 loadCliches 先例，无额外警告通道（cliches 亦无）。 */
export function loadLandingWords(path: string): LandingWords {
  try {
    const parsed = parseLandingWordsText(fs.readFileSync(path, 'utf8'));
    return { h: parsed.h, l: parsed.l };
  } catch {
    return { h: [], l: [] };
  }
}

function ngramSet(text: string, n: number): Set<string> {
  const clean = text.replace(/\s/g, '');
  const set = new Set<string>();
  for (let i = 0; i + n <= clean.length; i++) set.add(clean.slice(i, i + n));
  return set;
}

function ngrams(text: string, n: number): string[] {
  const clean = text.replace(/\s/g, '');
  const out: string[] = [];
  for (let i = 0; i + n <= clean.length; i++) out.push(clean.slice(i, i + n));
  return out;
}

/** 全文 20-gram 交集（⇔ 最长公共子串 ≥20 字）：返回命中与首个命中的去空白 draft 下标。 */
function echo20gram(draft: string, prevTexts: string[]): { hits: string[]; offset: number; cleanLen: number } {
  const clean = draft.replace(/\s/g, '');
  const draftGrams = new Set(ngrams(draft, 20));
  const prevGrams = new Set<string>();
  for (const t of prevTexts) for (const g of ngrams(t, 20)) prevGrams.add(g);
  const hits = [...draftGrams].filter((g) => prevGrams.has(g));
  const offset = hits.length > 0 ? clean.indexOf(hits[0]) : 0;
  return { hits, offset, cleanLen: clean.length };
}

/** 章内自重复检查（Task-05 DEC-2026-1201-01）：全文 20-gram Map 计数（步进 1），selfHits=计数≥2 的去重 gram 数；
 *  首个重复 gram 按插入序取并以 clean.indexOf 定位；无重复 firstOffset=-1、firstGram=''。 */
function intraEcho20gram(draft: string): { selfHits: number; firstGram: string; firstOffset: number; cleanLen: number } {
  const clean = draft.replace(/\s/g, '');
  const counts = new Map<string, number>();
  for (let i = 0; i + 20 <= clean.length; i++) {
    const g = clean.slice(i, i + 20);
    counts.set(g, (counts.get(g) ?? 0) + 1);
  }
  let selfHits = 0;
  let firstGram = '';
  for (const [g, c] of counts) {
    if (c >= 2) {
      selfHits++;
      if (!firstGram) firstGram = g;
    }
  }
  const firstOffset = firstGram ? clean.indexOf(firstGram) : -1;
  return { selfHits, firstGram, firstOffset, cleanLen: clean.length };
}

/** 与前文相比的 8-gram 重合率（占当前 draft 的 8-gram 比例）。 */
function replayRatio(draft: string, prevTexts: string[], n = 8): number {
  const grams = ngramSet(draft, n);
  if (grams.size === 0) return 0;
  const prev = new Set<string>();
  for (const t of prevTexts) for (const g of ngramSet(t, n)) prev.add(g);
  let hit = 0;
  for (const g of grams) if (prev.has(g)) hit++;
  return hit / grams.size;
}

/** 章尾 200 字复演率：draft 与各 prev 各取去空白后末 200 字，n=8 ngram 集合重合率（占 draft 尾段）。 */
function tailReplayRatio(draft: string, prevTexts: string[], n = 8, tail = 200): number {
  const tailOf = (t: string) => t.replace(/\s/g, '').slice(-tail);
  const grams = ngramSet(tailOf(draft), n);
  if (grams.size === 0) return 0;
  const prev = new Set<string>();
  for (const t of prevTexts) for (const g of ngramSet(tailOf(t), n)) prev.add(g);
  let hit = 0;
  for (const g of grams) if (prev.has(g)) hit++;
  return hit / grams.size;
}

/** ≥15 连续字抄用检测（对 few-shot/参考文本）。 */
function hasLongCopy(draft: string, references: string[], minLen = 15): boolean {
  const clean = draft.replace(/\s/g, '');
  for (const ref of references) {
    const rc = ref.replace(/\s/g, '');
    for (let i = 0; i + minLen <= rc.length; i++) {
      if (clean.includes(rc.slice(i, i + minLen))) return true;
    }
  }
  return false;
}

/** 非重叠出现计数（word_density 密度度量共用，Task-03 DEC-2026-1201-01）。 */
function countOccurrences(hay: string, needle: string): number {
  let n = 0;
  let i = 0;
  while ((i = hay.indexOf(needle, i)) >= 0) {
    n++;
    i += needle.length;
  }
  return n;
}

/** 落地词表密度（每千字命中数，去空白文本；池=[...lw.h,...lw.l] 原序拼接，与 beat_coverage H 级同池语义）。 */
function landingWordDensity(draft: string, lw: LandingWords): number {
  const clean = draft.replace(/\s/g, '');
  if (clean.length === 0) return 0;
  let hits = 0;
  for (const w of [...lw.h, ...lw.l]) hits += countOccurrences(clean, w);
  return (hits / clean.length) * 1000;
}

export function runL0Checks(input: {
  draft: string;
  targetChars: number;
  prevTexts: string[];
  blueprint: ChapterBlueprint;
  continuity: { characters: Array<{ name: string; state: object }> };
  referenceTexts?: string[];
  voiceRefMetrics?: StyleMetrics;
  /** 脚本一致性参考语料（续写=前文）；缺省/空串不产 script_consistency 检查项 */
  referenceText?: string;
  /** 修订版缩水硬门下限（仅修订轮传入）；缺省不产 shrink_guard 检查项 */
  minCharsFloor?: number;
  cliches?: { hard: RegExp[]; soft: RegExp[] };
  landingWords?: LandingWords;
  /** ④层门参数契约绑定（L4-A）：缺省 undefined=off 回落硬编码字面量（逐字节同现行）；独立红线四项不入此面 */
  bound?: BoundGateParams;
}): L0Report {
  const checks: L0Check[] = [];
  let softMajors = 0;

  // 1. length ±20%
  const charCount = countChars(input.draft);
  const band = input.targetChars * (input.bound?.lengthBand ?? 0.2);
  const lengthPass = Math.abs(charCount - input.targetChars) <= band;
  checks.push({ name: 'length', pass: lengthPass, details: `charCount=${charCount} target=${input.targetChars} band=±${band}` });

  // 1b. shrink_guard（DEC-2026-1129-01③；DEC-2026-1202-09① 下限收紧 85%）：revised ≥ 原草稿 85% 观测线升硬门；起草轮不传 minCharsFloor=不产项
  if (input.minCharsFloor !== undefined) {
    const floor = input.minCharsFloor;
    checks.push({
      name: 'shrink_guard',
      pass: charCount >= floor,
      details: charCount < floor
        ? `revised=${charCount} < 下限=${floor}（原草稿 85% 观测线升硬门，DEC-2026-1129-01③）`
        : `revised=${charCount} ≥ 下限=${floor}`,
    });
  }

  // 2. cliche：硬禁命中 fail；建议级命中仅记 details
  const clicheHits: string[] = [];
  if (input.cliches) {
    const hardHits: string[] = [];
    const softHits: string[] = [];
    for (const re of input.cliches.hard) {
      for (const m of input.draft.match(new RegExp(re.source, 'g')) ?? []) {
        if (!hardHits.includes(m)) hardHits.push(m);
      }
    }
    for (const re of input.cliches.soft) {
      const m = re.exec(input.draft);
      if (m && !softHits.includes(m[0])) softHits.push(m[0]);
    }
    clicheHits.push(...hardHits);
    checks.push({
      name: 'cliche',
      pass: hardHits.length === 0,
      details: `硬禁命中: [${hardHits.join(' | ')}]；建议级命中: [${softHits.join(' | ')}]`,
    });
  }

  // 3. replay n=8 阈值 0.35
  const ratio = replayRatio(input.draft, input.prevTexts);
  checks.push({ name: 'replay_ngram', pass: ratio < 0.35 || input.prevTexts.length === 0, details: `replayRatio=${ratio.toFixed(3)} (n=8, 阈值 0.35)` });

  // 3b. tail_replay：章尾 200 字复演 n=8 阈值 0.20（硬失败，拦章尾集中复现）
  const tailRatio = tailReplayRatio(input.draft, input.prevTexts);
  checks.push({ name: 'tail_replay', pass: input.prevTexts.length === 0 || tailRatio < 0.20, details: `tailRatio=${tailRatio.toFixed(3)} (n=8, tail=200字, 阈值 0.20)` });

  // 3c. echo_20gram：全文 20-gram 交集（硬失败，补 replay/tail 双盲区）
  const echo = echo20gram(input.draft, input.prevTexts);
  checks.push({
    name: 'echo_20gram',
    pass: input.prevTexts.length === 0 || echo.hits.length === 0,
    details: `echoHits=${echo.hits.length} (n=20); 首命中 draft offset=${echo.offset}（≈${((echo.offset / echo.cleanLen) * 100).toFixed(1)}% 处）; 示例「${echo.hits[0] ?? ''}」`,
  });

  // 3d. intra_echo_20gram（Task-05 DEC-2026-1201-01）：章内自重复硬门（n=20 零容忍，OD-4 已钉实证回退条款）；与跨章 echo 互补
  const echo2 = intraEcho20gram(input.draft);
  checks.push({
    name: 'intra_echo_20gram',
    pass: echo2.selfHits === 0,
    details: `selfHits=${echo2.selfHits} (n=20 章内重复); 首个重复片段 offset=${echo2.firstOffset}${echo2.selfHits > 0 ? `（示例「${echo2.firstGram}」）` : ''}`,
  });

  // 4. plagiarism ≥15 连续字命中 few-shot/参考
  const copied = input.referenceTexts ? hasLongCopy(input.draft, input.referenceTexts) : false;
  checks.push({ name: 'plagiarism_ngram', pass: !copied, details: copied ? '发现 ≥15 连续字与参考文本重合' : '无 ≥15 连续字重合' });

  // 5. beat_coverage：keywords 至少一个出现（OR 层）；条目带 grade 时追加分级词表 AND 层（DEC-2026-1120-10）：
  //    H 级判定=L词∪H词（L 完成⊂H 场景）、L 级=L词；词表缺失/空 → AND 层跳过（fail-open）；无 grade 条目=旧行为零改动
  const lw = input.landingWords;
  const wordsEmpty = !lw || (lw.h.length === 0 && lw.l.length === 0);
  const wordHit = (grade: 'H' | 'L'): boolean => {
    if (wordsEmpty) return true;
    const pool = grade === 'H' ? [...lw.h, ...lw.l] : lw.l;
    return pool.some((w) => input.draft.includes(w));
  };
  // 5. beat_coverage（续写质量批 C 落点级收紧）：卡源/带关键词条目从「任一关键词命中即过」（OR，转述级）收紧为
  //    「每个关键词逐一在场」（AND，落点级）——与 renderDraft 申报口径对齐；grade 词表 AND 层（wordHit）语义不动；
  //    mandate 无关键词条目（最小牙）语义不动；词表缺失 fail-open 不动。
  const beatAudit = input.blueprint.mustHaveBeats.map((m) => {
    if (m.source === 'mandate' && m.keywords.length === 0) {
      if (wordsEmpty) return { m, missedKw: [] as string[], gradeMiss: false, open: true };
      const lHits = lw!.l.filter((w) => input.draft.includes(w));
      const gradeMiss = m.grade === 'H' ? !(lw!.h.some((w) => input.draft.includes(w)) || lHits.length >= 2) : lHits.length === 0; // 最小牙：≥1 H 词或 ≥2 不同 L 词 / L：≥1 L 词
      return { m, missedKw: [] as string[], gradeMiss, open: false };
    }
    const missedKw = m.keywords.filter((k) => !input.draft.includes(k));
    const gradeMiss = m.grade !== undefined && !wordHit(m.grade);
    return { m, missedKw, gradeMiss, open: false };
  });
  const missed = beatAudit.filter((a) => !a.open && (a.missedKw.length > 0 || a.gradeMiss));
  const missDesc = missed.map((a) => {
    const tags: string[] = [];
    if (a.missedKw.length > 0) tags.push(`（缺关键词：${a.missedKw.join('、')}）`);
    if (a.gradeMiss) tags.push('（落地词未达）');
    return `${a.m.text}${tags.join('')}`;
  });
  const noMandate = input.blueprint.mustHaveBeats.length === 0 && input.blueprint.beats.length > 0;
  checks.push({
    name: 'beat_coverage',
    pass: missed.length === 0,
    details:
      missed.length === 0
        ? `必含节拍全覆盖（落点级逐词核验）${noMandate ? `；mustHaveBeats 空，${input.blueprint.beats.length} 条常规节拍未做机械核验` : ''}`
        : `缺失: ${missDesc.join('、')}${noMandate ? `；mustHaveBeats 空，${input.blueprint.beats.length} 条常规节拍未做机械核验` : ''}`,
  });

  // 5b. word_density（Task-03 DEC-2026-1201-01）：落地词表由「出现与否」升密度软门 ≥6.0/千字（OD-5 默认，阈值取原文低档）；不入 hardFail 名单
  if (!wordsEmpty) {
    const density = landingWordDensity(input.draft, lw!);
    const dPass = density >= (input.bound?.wordDensityPerKilo ?? 6);
    if (!dPass) softMajors += 1;
    checks.push({ name: 'word_density', pass: dPass, details: `density=${density.toFixed(1)}/千字（阈值 ≥${(input.bound?.wordDensityPerKilo ?? 6).toFixed(1)}，词 ${lw!.h.length + lw!.l.length} 个）` });
  }

  // 6. continuity_facts：deceased/absent 角色不得出现
  const ghosts = input.continuity.characters
    .filter((c) => (c.state as Record<string, unknown>).deceased === true || (c.state as Record<string, unknown>).absent === true)
    .map((c) => c.name)
    .filter((name) => input.draft.includes(name));
  checks.push({ name: 'continuity_facts', pass: ghosts.length === 0, details: ghosts.length === 0 ? '无已故/离场角色现身' : `已故/离场角色出现: ${ghosts.join('、')}` });

  // 6b. script_consistency（DEC-2026-1129-01③；referenceText 存在才启用，与 voiceRefMetrics 同款守卫）
  if (input.referenceText) {
    const script = checkScriptConsistency(input.draft, input.referenceText);
    if (script.softMajor) softMajors += 1;
    // 本项在硬失败名单内：softMajor 仅计数、不翻硬门（与 style_drift 同口径），故 softMajor 项 pass 置 true。
    checks.push({ name: 'script_consistency', pass: script.softMajor ? true : script.pass, details: script.details });
  }

  // 7. style_drift（T32 接线；voiceRefMetrics 存在才启用）——Task-02 起接 metrics.ts 四指标版（补 p90），本地三指标副本删除
  if (input.voiceRefMetrics) {
    const drift = driftOverBandItems(input.draft, input.voiceRefMetrics, input.bound?.styleDriftBand);
    softMajors += drift.overBandItems;
    checks.push({ name: 'style_drift', pass: drift.overBandItems === 0, details: drift.details });
  }

  const hardFail = checks.some((c) => !c.pass && ['length', 'cliche', 'replay_ngram', 'tail_replay', 'echo_20gram', 'plagiarism_ngram', 'beat_coverage', 'continuity_facts', 'script_consistency', 'shrink_guard', 'intra_echo_20gram'].includes(c.name));
  const characterTruthPresent = input.continuity.characters.some((c) => c.state != null && Object.keys(c.state as object).length > 0);
  return { checks, hardFail, softMajors, metrics: { charCount, replayRatio: ratio }, clicheHits, characterTruthPresent };
}
