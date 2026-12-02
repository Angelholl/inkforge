import { describe, expect, it } from 'vitest';
import { decideGate, type L1Report } from '../../src/quality/gate';
import type { L0Report } from '../../src/quality/l0';

const CFG = { scoreThreshold: 8.0, maxRounds: 2, minGain: 0.05 };

function l0(over: Partial<Pick<L0Report, 'hardFail' | 'softMajors' | 'checks' | 'characterTruthPresent'>> = {}): L0Report {
  return { checks: over.checks ?? [], hardFail: over.hardFail ?? false, softMajors: over.softMajors ?? 0, metrics: { charCount: 0, replayRatio: 0 }, clicheHits: [], characterTruthPresent: over.characterTruthPresent ?? true };
}
function l1(over: Partial<L1Report> = {}): L1Report {
  return {
    findings: over.findings ?? [],
    invalidQuotes: 0,
    overall: over.overall ?? 9,
    parseErrors: [],
    repaired: false,
    warnings: [],
  };
}

describe('decideGate 表驱动 8 例', () => {
  it('① hardFail + 轮满(2/2) → needs_human', () => {
    const r = decideGate({ l0: l0({ hardFail: true }), l1: l1(), roundsUsed: 2 }, CFG);
    expect(r.action).toBe('needs_human');
  });
  it('① hardFail + 轮未满 → rewrite', () => {
    const r = decideGate({ l0: l0({ hardFail: true }), l1: l1(), roundsUsed: 0 }, CFG);
    expect(r.action).toBe('rewrite');
  });
  it('softMajor×1 + major×0 + overall 8.5 → pass', () => {
    const r = decideGate({ l0: l0({ softMajors: 1 }), l1: l1({ overall: 8.5 }), roundsUsed: 0 }, CFG);
    expect(r.action).toBe('pass');
  });
  it('softMajor×1 + major×1 → rewrite', () => {
    const r = decideGate(
      { l0: l0({ softMajors: 1 }), l1: l1({ findings: [{ severity: 'major', dimension: '节奏', quote: 'q', comment: 'c' }], overall: 8.5 }), roundsUsed: 0 },
      CFG,
    );
    expect(r.action).toBe('rewrite');
  });
  it('③ blocker×1 → rewrite', () => {
    const r = decideGate(
      { l0: l0(), l1: l1({ findings: [{ severity: 'blocker', dimension: '设定一致', quote: 'q', comment: 'c' }] }), roundsUsed: 1 },
      CFG,
    );
    expect(r.action).toBe('rewrite');
  });
  it('④ overall 7.9 → rewrite', () => {
    const r = decideGate({ l0: l0(), l1: l1({ overall: 7.9 }), roundsUsed: 0 }, CFG);
    expect(r.action).toBe('rewrite');
  });
  it('④ overall 8.0（边界含）→ pass', () => {
    const r = decideGate({ l0: l0(), l1: l1({ overall: 8.0 }), roundsUsed: 0 }, CFG);
    expect(r.action).toBe('pass');
  });
  it("⑤' prevOverall 5.0 → 5.2（增益 4%）→ needs_human（无改善先于阈值）", () => {
    const r = decideGate({ l0: l0(), l1: l1({ overall: 5.2 }), roundsUsed: 0, prevOverall: 5.0 }, { ...CFG, maxRounds: 5 });
    expect(r.action).toBe('needs_human');
  });
});

describe('人物真值源缺失降级（续写质量批 C）', () => {
  const blockerTruth = l1({ findings: [{ severity: 'blocker', dimension: '人物一致', quote: 'q', comment: 'c' }] });

  it('① characterTruthPresent=false → 人物一致 blocker 降 minor → pass + reasons 含降级 + demotedFindings===1', () => {
    const r = decideGate({ l0: l0({ characterTruthPresent: false }), l1: blockerTruth, roundsUsed: 0 }, CFG);
    expect(r.action).toBe('pass');
    expect(r.reasons.some((s) => s.includes('降级'))).toBe(true);
    expect(r.demotedFindings).toBe(1);
  });

  it('② characterTruthPresent=true → blocker 生效（rewrite）', () => {
    expect(decideGate({ l0: l0({ characterTruthPresent: true }), l1: blockerTruth, roundsUsed: 1 }, CFG).action).toBe('rewrite');
  });

  it('③ 字段缺省（undefined，旧式手工报告）→ 行为同 ②（零新增放行回归钉）', () => {
    const oldL0 = { ...l0(), characterTruthPresent: undefined } as unknown as L0Report;
    expect(decideGate({ l0: oldL0, l1: blockerTruth, roundsUsed: 1 }, CFG).action).toBe('rewrite');
  });
});

describe('shrink_guard 硬挂的 gate 口径（DEC-2026-1129-01③；gate.ts 零改动）', () => {
  const shrinkFail = l0({
    hardFail: true,
    checks: [{ name: 'shrink_guard', pass: false, details: 'revised=2156 < 下限=2864（原草稿 85% 观测线升硬门，DEC-2026-1129-01③）' }],
  });

  it('硬挂 + 轮未满(1/2) → rewrite', () => {
    expect(decideGate({ l0: shrinkFail, l1: l1(), roundsUsed: 1 }, CFG).action).toBe('rewrite');
  });

  it('硬挂 + 轮尽(2/2) → needs_human', () => {
    expect(decideGate({ l0: shrinkFail, l1: l1(), roundsUsed: 2 }, CFG).action).toBe('needs_human');
  });
});

describe('positiveChecklist additive 兼容钉（DEC-2026-1202-01 卡 DG1；gate.ts 零改动）', () => {
  it('含/不含 positiveChecklist 字段的 QC 输入 → decideGate 输出逐字一致', () => {
    const input = { l0: l0({ softMajors: 1 }), l1: l1({ findings: [{ severity: 'major', dimension: '节奏', quote: 'q', comment: 'c' }], overall: 8.5 }), roundsUsed: 0 };
    const without = decideGate(input, CFG);
    const withField = decideGate({ ...input, l1: { ...input.l1, positiveChecklist: { openingHook: { pass: true, evidence: '示例' }, midTurn: { pass: false, evidence: '示' } } } } as unknown as Parameters<typeof decideGate>[0], CFG);
    expect(JSON.stringify(withField)).toBe(JSON.stringify(without));
  });
});
