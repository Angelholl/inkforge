import { describe, expect, it } from 'vitest';
import {
  TRIAGE_ANCHOR_BUDGET,
  TRIAGE_CONFIDENCE_FLOOR,
  parseTriageVerdict,
  resolveTriageOutcome,
  triageAction,
  triageFallbackFromError,
  type TriageVerdict,
} from '../../src/pipeline/triage';
import { ProviderError } from '../../src/llm/types';

const verdictLines = (kind: string, confidence: string, note = '理由') =>
  `VERDICT: ${kind}\nCONFIDENCE: ${confidence}\nNOTE: ${note}`;

describe('parseTriageVerdict', () => {
  it('四 kind 解析：VERDICT/CONFIDENCE/NOTE 三行各 kind 逐一出件', () => {
    for (const kind of ['false_positive', 'sentence', 'section', 'structure'] as const) {
      const v = parseTriageVerdict(verdictLines(kind, '0.8', 'note-x'));
      expect(v).toBeDefined();
      expect(v!.kind).toBe(kind);
      expect(v!.confidence).toBe(0.8);
      expect(v!.note).toBe('note-x');
    }
  });

  it('非法 kind（VERDICT: mood）→ undefined', () => {
    expect(parseTriageVerdict(verdictLines('mood', '0.8'))).toBeUndefined();
  });

  it('置信越界：1.5 / -0.1 / NaN / 缺行 → undefined', () => {
    expect(parseTriageVerdict(verdictLines('sentence', '1.5'))).toBeUndefined();
    expect(parseTriageVerdict(verdictLines('sentence', '-0.1'))).toBeUndefined();
    expect(parseTriageVerdict(verdictLines('sentence', 'NaN'))).toBeUndefined();
    expect(parseTriageVerdict(`VERDICT: sentence\nNOTE: 缺置信行`)).toBeUndefined();
  });
});

describe('resolveTriageOutcome', () => {
  it('resolveTriageOutcome：confidence 0.9 → parsed；0.4 → fallback(low_confidence)；undefined → fallback(parse_failed)', () => {
    const ok: TriageVerdict = { kind: 'sentence', confidence: 0.9, note: 'n' };
    expect(resolveTriageOutcome(ok)).toEqual({ kind: 'parsed', verdict: ok });
    const low: TriageVerdict = { kind: 'sentence', confidence: 0.4, note: 'n' };
    expect(resolveTriageOutcome(low)).toEqual({ kind: 'fallback', reason: 'low_confidence' });
    expect(resolveTriageOutcome(undefined)).toEqual({ kind: 'fallback', reason: 'parse_failed' });
  });
});

describe('triageAction', () => {
  it('triageAction：sentence/section→targeted、structure→full、false_positive→skip（D-2 映射逐键）', () => {
    expect(triageAction({ kind: 'sentence', confidence: 1, note: '' }).action).toBe('targeted');
    expect(triageAction({ kind: 'section', confidence: 1, note: '' }).action).toBe('targeted');
    expect(triageAction({ kind: 'structure', confidence: 1, note: '' }).action).toBe('full');
    expect(triageAction({ kind: 'false_positive', confidence: 1, note: '' }).action).toBe('skip');
  });
});

describe('triageFallbackFromError', () => {
  it('triageFallbackFromError：ProviderError(kind timeout) → timeout；Error → provider_error', () => {
    expect(triageFallbackFromError(new ProviderError('t', 'timeout'))).toBe('timeout');
    expect(triageFallbackFromError(new Error('boom'))).toBe('provider_error');
    expect(triageFallbackFromError('not-an-error')).toBe('provider_error');
  });
});

describe('常量钉值', () => {
  it('常量钉值：TRIAGE_CONFIDENCE_FLOOR=0.7、TRIAGE_ANCHOR_BUDGET=1500', () => {
    expect(TRIAGE_CONFIDENCE_FLOOR).toBe(0.7);
    expect(TRIAGE_ANCHOR_BUDGET).toBe(1500);
  });
});
