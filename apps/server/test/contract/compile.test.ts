import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { STYLE_AXES, STYLE_DIMENSIONS, type StyleAxis, type StyleDimension } from '@inkforge/shared';
import { compileContract } from '../../src/contract/compile';
import { L1_GATE_PARAM_DEFAULTS } from '../../src/contract/defaults';
import { ContractSourceError, type ContractSources } from '../../src/contract/types';

const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

export function baseSources(): ContractSources {
  return {
    bookId: 'b1',
    compileChapterNo: 1,
    description: '这是一段书籍描述。',
    style: {
      primaryProfileId: 'p1',
      auxProfileIds: [],
      dimsSource: {},
      bundleBoundAt: '2026-01-01T00:00:00.000Z',
      rulesText: '短句为主。',
      dims: Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, 'x'])) as Record<StyleDimension, string>,
      axes: Object.fromEntries(STYLE_AXES.map((a) => [a, 50])) as Partial<Record<StyleAxis, number>>,
      metricsJson: JSON.stringify(VOICE),
      terms: [],
      freqTerms: [],
      sampleIds: [],
    },
    landingWords: { h: ['词一'], l: ['词二'] },
    styleFewshotOn: false,
    gateParams: { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: 'draft' },
  };
}

describe('compileContract 契约编译纯函数', () => {
  it('同输入同 hash：两次编译 hash 与 bodyJson 逐字相等', () => {
    const a = compileContract(baseSources());
    const b = compileContract(baseSources());
    expect(a.hash).toBe(b.hash);
    expect(a.bodyJson).toBe(b.bodyJson);
    expect(a.hash).toMatch(/^[0-9a-f]{64}$/);
    // hash 式与 fingerprint.ts 同源：sha256(bodyJson)
    expect(a.hash).toBe(createHash('sha256').update(a.bodyJson).digest('hex'));
  });

  it('任一源变 hash 变：16 项扰动表', () => {
    const base = compileContract(baseSources());
    const dimsKey = STYLE_DIMENSIONS[0];
    const axesKey = STYLE_AXES[0];
    const perturbations: Array<[string, (s: ContractSources) => void]> = [
      ['description', (s) => { s.description = '换了描述。'; }],
      ['compileChapterNo', (s) => { s.compileChapterNo = 2; }],
      ['style.rulesText', (s) => { s.style.rulesText = '长句为主。'; }],
      ['style.dims', (s) => { s.style.dims = { ...s.style.dims, [dimsKey]: 'y' }; }],
      ['style.axes', (s) => { s.style.axes = { ...s.style.axes, [axesKey]: 60 }; }],
      ['style.metricsJson', (s) => { s.style.metricsJson = JSON.stringify({ ...VOICE, medianSentenceLen: 11 }); }],
      ['style.terms', (s) => { s.style.terms = [{ term: '冷僻词', note: 'n' }]; }],
      ['style.freqTerms', (s) => { s.style.freqTerms = [{ term: '高频词', note: 'n' }]; }],
      ['style.sampleIds', (s) => { s.style.sampleIds = ['s9']; }],
      ['style.dimsSource', (s) => { s.style.dimsSource = { [dimsKey]: 'p2' }; }],
      ['style.auxProfileIds', (s) => { s.style.auxProfileIds = ['p2']; }],
      ['style.primaryProfileId', (s) => { s.style.primaryProfileId = 'p3'; }],
      ['landingWords.h', (s) => { s.landingWords = { h: ['另一词'], l: s.landingWords.l }; }],
      ['landingWords.l', (s) => { s.landingWords = { h: s.landingWords.h, l: ['另一低频'] }; }],
      ['styleFewshotOn', (s) => { s.styleFewshotOn = true; }],
      ['gateParams.styleDriftBand', (s) => { s.gateParams = { ...s.gateParams, styleDriftBand: 0.5 }; }],
      ['gateParams.replayRatio（其余 8 门参数抽 1 复验）', (s) => { s.gateParams = { ...s.gateParams, replayRatio: 0.36 }; }],
    ];
    for (const [label, apply] of perturbations) {
      const s = baseSources();
      apply(s);
      const compiled = compileContract(s);
      expect(compiled.hash, `扰动项 ${label} 应使 hash 变化`).not.toBe(base.hash);
    }
  });

  it('缺源抛错：ContractSourceError.source 逐项钉值', () => {
    const cases: Array<[string, (s: ContractSources) => void, string]> = [
      ['description 空串', (s) => { s.description = ''; }, 'description'],
      ['rulesText trim 空串', (s) => { s.style.rulesText = '   '; }, 'style.rulesText'],
      ['dims 一键空', (s) => { s.style.dims = { ...s.style.dims, [STYLE_DIMENSIONS[0]]: ' ' }; }, 'style.dims'],
      ['metricsJson 非 object/键缺', (s) => { s.style.metricsJson = '{}'; }, 'voice'],
      ['landingWords 双空池', (s) => { s.landingWords = { h: [], l: [] }; }, 'landingWords'],
    ];
    for (const [label, apply, source] of cases) {
      const s = baseSources();
      apply(s);
      expect(() => compileContract(s), label).toThrowError(ContractSourceError);
      try {
        compileContract(s);
        expect.unreachable(label);
      } catch (e) {
        expect(e).toBeInstanceOf(ContractSourceError);
        expect((e as ContractSourceError).source, label).toBe(source);
      }
    }
  });

  it('canonical 键序钉死', () => {
    const compiled = compileContract(baseSources());
    expect(Object.keys(compiled.body)).toEqual([
      'schemaVersion',
      'sources',
      'styleProfile',
      'voice',
      'fewshot',
      'landingWords',
      'gateParams',
      'priority',
      'operatorInput',
    ]);
    expect(compiled.body.priority.derived).toEqual([
      '正向指导槽',
      'QC正向核对项',
      'style_drift阈值',
      'cliche敏感度',
      'beat_coverage目标',
      '字数带',
    ]);
    expect(compiled.body.priority.independent).toEqual(['echo/replay/plagiarism 绝对红线', 'L1 外部量规', '人工盲评']);
    expect(compiled.body.operatorInput).toEqual({});
    expect(compiled.body.schemaVersion).toBe(1);
  });
});
