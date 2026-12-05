import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS, getPreset } from '../../src/llm/presets';

describe('PROVIDER_PRESETS 三预设（卡 S1-A 用例 1：逐字段钉值）', () => {
  it('strata 预设逐字段', () => {
    const p = PROVIDER_PRESETS.find((x) => x.id === 'strata')!;
    expect(p).toEqual({
      id: 'strata',
      label: 'Strata',
      protocol: 'anthropic',
      defaultBaseUrl: '',
      defaultModel: '',
      defaultContextWindow: 524288,
      defaultMaxOutput: 8192,
    });
  });

  it('lm-studio 预设逐字段', () => {
    const p = PROVIDER_PRESETS.find((x) => x.id === 'lm-studio')!;
    expect(p).toEqual({
      id: 'lm-studio',
      label: 'LM Studio',
      protocol: 'anthropic',
      defaultBaseUrl: 'http://127.0.0.1:1234/api/v0',
      defaultModel: '',
      defaultContextWindow: 524288,
      defaultMaxOutput: 8192,
    });
  });

  it('custom 预设逐字段', () => {
    const p = PROVIDER_PRESETS.find((x) => x.id === 'custom')!;
    expect(p).toEqual({
      id: 'custom',
      label: '自定义',
      protocol: 'anthropic',
      defaultBaseUrl: '',
      defaultModel: '',
      defaultContextWindow: 200000,
      defaultMaxOutput: 8192,
    });
  });

  it('预设表恰为三条（无多余项）', () => {
    expect(PROVIDER_PRESETS.map((p) => p.id)).toEqual(['strata', 'lm-studio', 'custom']);
  });

  it('getPreset 未命中返回 custom（含 undefined）', () => {
    expect(getPreset('nope').id).toBe('custom');
    expect(getPreset(undefined).id).toBe('custom');
    expect(getPreset('strata').id).toBe('strata');
  });
});
