import { pickProviderForRole } from './factory';
import type { AppConfig, ProviderConfig, RoleName } from '../config';

export interface RoleResolution {
  provider: ProviderConfig; // 解析后的槽位（local 或 cloud）
  model: string; // = provider.model（bug① 修正：不再恒取 local.model）
  contextWindow: number; // = provider.contextWindow
  maxOutput: number; // = provider.maxOutput
  label: string; // S0 = provider.name（'local'|'cloud'）；S1-B 升级 `${profileId}:${model}`
}

/** 角色单点解析：provider/能力/标签一次取齐；预算与门控一律按本结果计算。 */
export function resolveRole(config: AppConfig, role: RoleName): RoleResolution {
  const provider = pickProviderForRole(config, role);
  return {
    provider,
    model: provider.model,
    contextWindow: provider.contextWindow,
    maxOutput: provider.maxOutput,
    label: provider.name,
  };
}
