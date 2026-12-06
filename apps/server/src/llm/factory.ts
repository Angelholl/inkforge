import type { AppConfig, ProviderConfig, RoleName } from '../config';
import type { LlmProvider } from './types';
import { resolveRole } from './resolve';
import { createAnthropicProvider } from './anthropic';
import { createDefaultMockProvider } from './mock';

/** 角色路由：roles[role].provider → providers.local|cloud；指 cloud 未配置 → 抛错。 */
export function pickProviderForRole(config: AppConfig, role: RoleName): ProviderConfig {
  const route = config.roles[role];
  if (route.provider === 'cloud') {
    if (!config.providers.cloud) throw new Error(`role ${role} 指向 cloud 但未配置 INKFORGE_CLOUD_*`);
    return config.providers.cloud;
  }
  return config.providers.local;
}

/** 按角色构造 provider：mock 开关优先（GUI 开发/演示）；openai 槽位显式报错（S4 实现前禁静默走 anthropic）。 */
export function createRoleProvider(config: AppConfig, role: RoleName): LlmProvider {
  if (config.mock) return createDefaultMockProvider();
  const r = resolveRole(config, role);
  if (r.protocol === 'openai') throw new Error('OpenAI 协议未实现（S4 挂起）');
  return createAnthropicProvider(r.provider);
}
