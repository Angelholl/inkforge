import { getPreset } from './presets';
import type { LlmProtocol } from './presets';
import type { AppConfig, ProviderConfig, RoleName } from '../config';

/** 零 profile/解析落空（S1-B）：HTTP 层转 503（app.ts setErrorHandler 全局映射；JC#3 收敛原 routes.ts llmGuard）；mock 演示豁免见 resolveRole。 */
export class NoProfileError extends Error {}

export interface RoleResolution {
  provider: ProviderConfig; // 解析后的 profile 投影（default=local 档，override=cloud 档）
  model: string; // = roles.overrides[role].model ?? profile.model
  contextWindow: number; // = profile.overrides.contextWindow ?? preset.defaultContextWindow
  maxOutput: number; // = profile.overrides.maxOutput ?? preset.defaultMaxOutput
  label: string; // S1-B 起 = `${profile.id}:${model}`
  protocol: LlmProtocol; // = profile.protocol（openai 槽位 S4 实现前 factory 显式报错）
  timeoutMs?: number; // = profile.overrides.timeoutMs（undefined=调用方回落 config.timeouts[step] 或现硬编码值）
  temperature?: number; // = profile.overrides.temperature（undefined=调用点现值不动）
  topP?: number; // = profile.overrides.topP（undefined=调用点现值不动）
}

/** D4 mock 豁免占位投影：与 S1-A 兼容桥零 profile 占位同形（providers-file.ts deriveLegacyProviders）。 */
function mockPlaceholder(config: AppConfig): RoleResolution {
  return {
    provider: {
      name: 'local',
      baseURL: '',
      apiKey: '',
      model: '',
      contextWindow: 524288,
      maxOutput: 8192,
      supportsJsonSchema: false,
      ...(config.providers.local?.thinking ? { thinking: config.providers.local.thinking } : {}),
    },
    model: '',
    contextWindow: 524288,
    maxOutput: 8192,
    label: 'local',
    protocol: 'anthropic',
  };
}

/** 角色单点解析：profile/能力/标签一次取齐；预算与门控一律按本结果计算。
 *  解析语义（卡 S1-B 钉死）：config.llm=真值；INKFORGE_ROLE_* env 不再参与解析
 *  （config.roles 桥与 pickProviderForRole 保留零触碰=卡外）。 */
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution {
  const profiles = config.llm.profiles;
  const ov = config.llm.roles.overrides?.[role];
  const profileId = ov?.profileId ?? config.llm.roles.defaultProfileId;
  const profile = profileId !== '' ? profiles.find((p) => p.id === profileId) : undefined;
  if (!profile) {
    if (config.mock && profiles.length === 0) return mockPlaceholder(config); // D4：仅零 profile 且 mock
    throw new NoProfileError('未配置模型接入：请先在设置页添加 profile');
  }
  const model = ov?.model ?? profile.model;
  const preset = getPreset(profile.presetId);
  const contextWindow = profile.overrides?.contextWindow ?? preset.defaultContextWindow;
  const maxOutput = profile.overrides?.maxOutput ?? preset.defaultMaxOutput;
  // 思考模式三态（2026-12-10 owner 拍板①）：profile.thinking 显式值优先；缺省回落全局 env（Card-07 机制）；两者皆无=不注入（端点默认）。
  const thinking = profile.thinking ?? config.providers.local?.thinking;
  const provider: ProviderConfig = {
    name: profileId === config.llm.roles.defaultProfileId ? 'local' : 'cloud',
    baseURL: profile.baseUrl,
    apiKey: profile.keyRef,
    model,
    contextWindow,
    maxOutput,
    supportsJsonSchema: false, // 全仓零消费方（仅 routes.ts settings-test 写点），S1-B 钉 false
    ...(thinking ? { thinking } : {}),
  };
  return {
    provider,
    model,
    contextWindow,
    maxOutput,
    label: `${profile.id}:${model}`,
    protocol: profile.protocol,
    timeoutMs: profile.overrides?.timeoutMs,
    temperature: profile.overrides?.temperature,
    topP: profile.overrides?.topP,
  };
}

/** D7 纯别名：S1-C/S2/S3 消费的显式语义名（行为同 resolveRole）。 */
export const requireRole = resolveRole;
