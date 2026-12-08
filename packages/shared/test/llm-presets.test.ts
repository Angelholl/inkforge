import { describe, expect, it } from 'vitest';
import { PROVIDER_PRESETS, getPreset } from '../src/index';

describe('shared/llm-presets（JC#2 迁移钉值）', () => {
  it('PROVIDER_PRESETS 7 条 id 与顺序钉死', () => {
    expect(PROVIDER_PRESETS.map((p) => p.id)).toEqual([
      'strata',
      'lm-studio',
      'custom',
      'deepseek',
      'ollama',
      'siliconflow',
      'openai-compatible',
    ]);
  });

  it('每条七字段完整且类型正确', () => {
    for (const p of PROVIDER_PRESETS) {
      expect(typeof p.id).toBe('string');
      expect(typeof p.label).toBe('string');
      expect(['anthropic', 'openai']).toContain(p.protocol);
      expect(typeof p.defaultBaseUrl).toBe('string');
      expect(typeof p.defaultModel).toBe('string');
      expect(typeof p.defaultContextWindow).toBe('number');
      expect(typeof p.defaultMaxOutput).toBe('number');
    }
  });

  it('getPreset 已知 id 返回对应条（抽值钉死防漂移）', () => {
    expect(getPreset('deepseek').protocol).toBe('openai');
    expect(getPreset('deepseek').defaultBaseUrl).toBe('https://api.deepseek.com');
    expect(getPreset('ollama').defaultContextWindow).toBe(8192);
    expect(getPreset('ollama').defaultMaxOutput).toBe(4096);
    expect(getPreset('strata').defaultContextWindow).toBe(524288);
  });

  it('getPreset 未命中回落 custom（未知 id / undefined）', () => {
    const custom = PROVIDER_PRESETS.find((p) => p.id === 'custom')!;
    expect(getPreset('no-such-preset')).toEqual(custom);
    expect(getPreset(undefined)).toEqual(custom);
  });
});