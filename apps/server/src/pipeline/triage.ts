import { ProviderError } from '../llm/types';

export type TriageVerdictKind = 'false_positive' | 'sentence' | 'section' | 'structure';
export interface TriageVerdict {
  kind: TriageVerdictKind;
  confidence: number;
  note: string;
}
export type TriageFallbackReason = 'parse_failed' | 'low_confidence' | 'timeout' | 'provider_error';
export type TriageOutcome = { kind: 'parsed'; verdict: TriageVerdict } | { kind: 'fallback'; reason: TriageFallbackReason };

export const TRIAGE_CONFIDENCE_FLOOR = 0.7; // 低置信回退阈值（章程 §2 常量口径，非用户旋钮）
export const TRIAGE_ANCHOR_BUDGET = 1500; // continuity 锚预算（tail 截取，D-2）

const TRIAGE_KINDS: readonly TriageVerdictKind[] = ['false_positive', 'sentence', 'section', 'structure'];

/** 三行 plainproto 式解析：VERDICT/CONFIDENCE/NOTE；kind 非法或置信非 [0,1] 有限数 → undefined（禁 repair 重试，单调用无状态 D-2）。 */
export function parseTriageVerdict(text: string): TriageVerdict | undefined {
  let kind: string | undefined;
  let confidenceStr: string | undefined;
  let note: string | undefined;
  for (const line of text.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('VERDICT:')) kind = trimmed.slice('VERDICT:'.length).trim();
    else if (trimmed.startsWith('CONFIDENCE:')) confidenceStr = trimmed.slice('CONFIDENCE:'.length).trim();
    else if (trimmed.startsWith('NOTE:')) note = trimmed.slice('NOTE:'.length).trim();
  }
  if (kind === undefined || confidenceStr === undefined) return undefined;
  if (!TRIAGE_KINDS.includes(kind as TriageVerdictKind)) return undefined;
  const confidence = Number(confidenceStr);
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) return undefined;
  return { kind: kind as TriageVerdictKind, confidence, note: note ?? '' };
}

/** 解析结果 → 回退判定（低置信回退 D-2；undefined → parse_failed）。 */
export function resolveTriageOutcome(parsed: TriageVerdict | undefined): TriageOutcome {
  if (parsed === undefined) return { kind: 'fallback', reason: 'parse_failed' };
  if (parsed.confidence < TRIAGE_CONFIDENCE_FLOOR) return { kind: 'fallback', reason: 'low_confidence' };
  return { kind: 'parsed', verdict: parsed };
}

/** 动作映射（D-2 钉死）：sentence/section→targeted、structure→full、false_positive→skip。 */
export function triageAction(verdict: TriageVerdict): { action: 'targeted' | 'full' | 'skip' } {
  switch (verdict.kind) {
    case 'sentence':
    case 'section':
      return { action: 'targeted' };
    case 'structure':
      return { action: 'full' };
    case 'false_positive':
      return { action: 'skip' };
  }
}

/** ProviderError kind==='timeout' → 'timeout'，其余 throw → 'provider_error'（接线卡消费）。 */
export function triageFallbackFromError(e: unknown): TriageFallbackReason {
  if (e instanceof ProviderError && e.kind === 'timeout') return 'timeout';
  return 'provider_error';
}
