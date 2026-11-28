import { describe, expect, it } from 'vitest';
import { SCRIPT_PAIRS, classifyScript, checkScriptConsistency } from '../../src/quality/scriptCheck';

// 夹具全部自造：由配对表拼出的中性字形序列，无任何真实小说文本/情节/人物。
const TRAD_SEQ = SCRIPT_PAIRS.map(([t]) => t).join('');
const SIMP_SEQ = SCRIPT_PAIRS.map(([, s]) => s).join('');
const TRAD_REF = TRAD_SEQ.repeat(6);
const SIMP_REF = SIMP_SEQ.repeat(6);

describe('SCRIPT_PAIRS 配对表自查', () => {
  it('≥120 对；同形字/重复字/交叉字不入表；C0 残留族在表', () => {
    expect(SCRIPT_PAIRS.length).toBeGreaterThanOrEqual(120);
    const trad = SCRIPT_PAIRS.map(([t]) => t);
    const simp = SCRIPT_PAIRS.map(([, s]) => s);
    for (const [t, s] of SCRIPT_PAIRS) expect(t).not.toBe(s);
    expect(new Set(trad).size).toBe(trad.length);
    expect(new Set(simp).size).toBe(simp.length);
    expect(trad.some((c) => simp.includes(c))).toBe(false);
    for (const c of ['後', '麼', '裡', '髮', '鬆', '雲', '說', '話', '學', '時', '見', '體', '詞', '語']) {
      expect(trad).toContain(c);
    }
  });
});

describe('classifyScript 四态', () => {
  it('纯简体 → simp', () => {
    expect(classifyScript(SIMP_REF)).toBe('simp');
  });
  it('纯繁体（配对表取字造句）→ trad', () => {
    expect(classifyScript(TRAD_REF)).toBe('trad');
  });
  it('混编 → mixed', () => {
    expect(classifyScript(TRAD_REF + SIMP_REF)).toBe('mixed');
  });
  it('<20 特征字短文 → insufficient', () => {
    expect(classifyScript('学话时见开关')).toBe('insufficient');
  });
});

describe('checkScriptConsistency（DEC-2026-1129-01③）', () => {
  it('ref=simp + draft=trad → 硬失败', () => {
    const r = checkScriptConsistency(TRAD_REF, SIMP_REF);
    expect(r.pass).toBe(false);
    expect(r.softMajor).toBe(false);
    expect(r.details).toBe('脚本不一致：草稿=trad 参考语料=simp');
  });

  it('ref=simp + draft=simp 且相反脚本约 5% → softMajor', () => {
    const residue = '後'.repeat(Math.ceil(SIMP_REF.length * 0.06));
    const r = checkScriptConsistency(SIMP_REF + residue, SIMP_REF);
    expect(r.pass).toBe(false);
    expect(r.softMajor).toBe(true);
    expect(r.details).toContain(`脚本残留超阈：相反脚本 ${residue.length} 处`);
    expect(r.details).toContain('1.4%');
  });

  it('ref=mixed → pass 跳过', () => {
    expect(checkScriptConsistency(TRAD_REF, TRAD_REF + SIMP_REF)).toEqual({ pass: true, softMajor: false, details: '参考语料脚本不明，跳过' });
  });

  it('ref=simp + draft=simp 残留在阈值内 → pass', () => {
    const r = checkScriptConsistency(SIMP_REF + '後後', SIMP_REF);
    expect(r.pass).toBe(true);
    expect(r.softMajor).toBe(false);
  });

  it('draft 过短（insufficient）→ pass', () => {
    expect(checkScriptConsistency('学话时', SIMP_REF).pass).toBe(true);
  });
});
