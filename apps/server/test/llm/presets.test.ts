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

  it('预设表恰为七条（旧三条+S4-P 四行，无多余项）', () => {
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

  it('S4-P 四行 OpenAI 预设逐字段钉值（deepseek/ollama/siliconflow/openai-compatible）', () => {
    const cases: Record<string, Record<string, unknown>> = {
      deepseek: {
        id: 'deepseek',
        label: 'DeepSeek',
        protocol: 'openai',
        defaultBaseUrl: 'https://api.deepseek.com',
        defaultModel: '',
        defaultContextWindow: 65536,
        defaultMaxOutput: 8192,
      },
      ollama: {
        id: 'ollama',
        label: 'Ollama',
        protocol: 'openai',
        defaultBaseUrl: 'http://127.0.0.1:11434/v1',
        defaultModel: '',
        defaultContextWindow: 8192,
        defaultMaxOutput: 4096,
      },
      siliconflow: {
        id: 'siliconflow',
        label: 'SiliconFlow',
        protocol: 'openai',
        defaultBaseUrl: 'https://api.siliconflow.cn/v1',
        defaultModel: '',
        defaultContextWindow: 32768,
        defaultMaxOutput: 8192,
      },
      'openai-compatible': {
        id: 'openai-compatible',
        label: 'OpenAI 兼容',
        protocol: 'openai',
        defaultBaseUrl: '',
        defaultModel: '',
        defaultContextWindow: 200000,
        defaultMaxOutput: 8192,
      },
    };
    for (const [id, expected] of Object.entries(cases)) {
      const p = PROVIDER_PRESETS.find((x) => x.id === id);
      expect(p, `预设 ${id} 不存在`).toBeDefined();
      expect(p).toEqual(expected);
    }
  });

  it('getPreset 未命中返回 custom（含 undefined）', () => {
    expect(getPreset('nope').id).toBe('custom');
    expect(getPreset(undefined).id).toBe('custom');
    expect(getPreset('strata').id).toBe('strata');
  });
});
