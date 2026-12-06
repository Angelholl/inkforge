/**
 * LLM 供应商预设表（卡 S1-A）：profile 创建时的缺省值来源（GUI S1-B 消费）。
 * 三预设钉值见卡面；未命中 id 一律回落 custom（缺省=custom 语义）。
 */
export type LlmProtocol = 'anthropic' | 'openai';

/** profile 能力覆盖槽（overrides 全可选；缺省回落预设 defaultContextWindow/defaultMaxOutput）。 */
export interface ProfileCapabilityOverride {
  contextWindow?: number;
  maxOutput?: number;
  timeoutMs?: number;
  temperature?: number;
  topP?: number;
}

export interface ProviderPreset {
  id: string;
  label: string;
  protocol: LlmProtocol;
  defaultBaseUrl: string;
  defaultModel: string;
  defaultContextWindow: number;
  defaultMaxOutput: number;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  { id: 'strata', label: 'Strata', protocol: 'anthropic', defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'lm-studio', label: 'LM Studio', protocol: 'anthropic', defaultBaseUrl: 'http://127.0.0.1:1234/api/v0', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'custom', label: '自定义', protocol: 'anthropic', defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 },
  { id: 'deepseek', label: 'DeepSeek', protocol: 'openai', defaultBaseUrl: 'https://api.deepseek.com', defaultModel: '', defaultContextWindow: 65536, defaultMaxOutput: 8192 },
  { id: 'ollama', label: 'Ollama', protocol: 'openai', defaultBaseUrl: 'http://127.0.0.1:11434/v1', defaultModel: '', defaultContextWindow: 8192, defaultMaxOutput: 4096 },
  { id: 'siliconflow', label: 'SiliconFlow', protocol: 'openai', defaultBaseUrl: 'https://api.siliconflow.cn/v1', defaultModel: '', defaultContextWindow: 32768, defaultMaxOutput: 8192 },
  { id: 'openai-compatible', label: 'OpenAI 兼容', protocol: 'openai', defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 },
];

/** 按 id 取预设；未命中（含 undefined）返回 custom。 */
export function getPreset(id: string | undefined): ProviderPreset {
  return PROVIDER_PRESETS.find((p) => p.id === id) ?? PROVIDER_PRESETS.find((p) => p.id === 'custom')!;
}
