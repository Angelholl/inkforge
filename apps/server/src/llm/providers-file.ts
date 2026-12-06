import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { configFilePath, readSettingsFile } from '../settings';
import type { ProviderConfig, RoleName } from '../config';
import { getPreset } from './presets';
import type { LlmProtocol, ProfileCapabilityOverride } from './presets';

/** profile 条目：keyRef 本轮=明文密钥值（key 加密批 2 挂账，字段名预留加密引用槽；DEC-2026-1206-03）。 */
export interface LlmProfile {
  id: string; // 'p_' + randomUUID()
  presetId?: string; // 缺省=custom 语义
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  keyRef: string;
  model: string;
  overrides?: ProfileCapabilityOverride;
}

export interface RoleOverride {
  profileId?: string;
  model?: string;
}

export interface LlmRoleBindings {
  defaultProfileId: string;
  overrides?: Partial<Record<RoleName, RoleOverride>>;
}

export interface ProvidersFile {
  schemaVersion: 1;
  configVersion: number; // S3 热切换单调递增；迁移产物=1
  profiles: LlmProfile[];
  roles: LlmRoleBindings;
}

export class ProvidersValidationError extends Error {}

const overrideSchema = z.object({
  contextWindow: z.number().int().positive().optional(),
  maxOutput: z.number().int().positive().optional(),
  timeoutMs: z.number().int().positive().optional(),
  temperature: z.number().optional(),
  topP: z.number().optional(),
});

const profileSchema = z.object({
  id: z.string().min(1),
  presetId: z.string().optional(),
  label: z.string(),
  protocol: z.enum(['anthropic', 'openai']),
  baseUrl: z.string(),
  keyRef: z.string(),
  model: z.string(),
  overrides: overrideSchema.optional(),
});

const providersFileSchema = z.object({
  schemaVersion: z.literal(1),
  configVersion: z.number().int(),
  profiles: z.array(profileSchema),
  roles: z.object({
    defaultProfileId: z.string(),
    overrides: z.record(z.string(), z.object({ profileId: z.string().optional(), model: z.string().optional() })).optional(),
  }),
});

/** providers.json 落数据根（DEC-2026-1123-01）：configFilePath() 同目录；INKFORGE_PROVIDERS_FILE 可指路。 */
export function providersFilePath(): string {
  return process.env.INKFORGE_PROVIDERS_FILE ?? path.join(path.dirname(configFilePath()), 'providers.json');
}

/** 零 profile 占位文件：LLM 路由 503（S1-B），设置路由可用。 */
export function emptyProvidersFile(): ProvidersFile {
  return { schemaVersion: 1, configVersion: 1, profiles: [], roles: { defaultProfileId: '' } };
}

/** zod parse + 引用完整性（defaultProfileId/overrides.profileId ∈ profiles.id）→ 失败 throw ProvidersValidationError。 */
export function validateProvidersFile(raw: unknown): ProvidersFile {
  let parsed: ProvidersFile;
  try {
    parsed = providersFileSchema.parse(raw);
  } catch (e) {
    throw new ProvidersValidationError(`providers.json 结构不合法：${e instanceof z.ZodError ? e.message : String(e)}`);
  }
  const ids = new Set(parsed.profiles.map((p) => p.id));
  if (parsed.roles.defaultProfileId !== '' && !ids.has(parsed.roles.defaultProfileId)) {
    throw new ProvidersValidationError(`roles.defaultProfileId 指向不存在的 profile：${parsed.roles.defaultProfileId}`);
  }
  for (const [role, ov] of Object.entries(parsed.roles.overrides ?? {})) {
    if (ov?.profileId !== undefined && !ids.has(ov.profileId)) {
      throw new ProvidersValidationError(`roles.overrides.${role}.profileId 指向不存在的 profile：${ov.profileId}`);
    }
  }
  return parsed;
}

/** 缺失 / JSON 非法 / 校验失败 → null（不抛，调用方走迁移或保留旧份）。 */
export function readProvidersFile(p: string = providersFilePath()): ProvidersFile | null {
  let raw: string;
  try {
    raw = fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  try {
    return validateProvidersFile(json);
  } catch {
    return null;
  }
}

/** 热载结果（S3-A）：changed=true 时 file 为新份（调用方整体替换 config.llm）；invalid 非空=保留旧份留痕。 */
export interface HotReloadOutcome {
  file: ProvidersFile;
  changed: boolean;
  invalid?: string;
}

/**
 * 章边界热载（S3-A）：readProvidersFile===null（缺失/损坏/校验失败）→ invalid 保留旧份；
 * configVersion 相同 → 不变；validateRuntimeUniqueness 失败 → invalid 保留旧份；否则 changed=true 返回新份。
 */
export function loadHotReload(current: ProvidersFile, p: string = providersFilePath()): HotReloadOutcome {
  const read = readProvidersFile(p);
  if (!read) return { file: current, changed: false, invalid: '读取或校验失败，保留上一份有效配置' };
  if (read.configVersion === current.configVersion) return { file: current, changed: false };
  const q3 = validateRuntimeUniqueness(read);
  if (q3) return { file: current, changed: false, invalid: q3 };
  return { file: read, changed: true };
}

/** 原子写入：先写 <p>.tmp 再 rename（settings.ts:45-50 同手法，同步无 await）。失败抛出（调用方决定兜底）。 */
export function writeProvidersFileAtomic(f: ProvidersFile, p: string = providersFilePath()): void {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(f, null, 2));
  fs.renameSync(tmp, p);
}

/** baseUrl 归一化（Q3 判定与展示统一用）：trim + 去尾部 '/'（一处或多）。 */
export function normalizeBaseUrl(u: string): string {
  return u.trim().replace(/\/+$/, '');
}

/**
 * Q3（DEC-2026-1206-02）：逐角色解析最终 (normalizeBaseUrl(profile.baseUrl), 最终model=overrides[role].model ?? profile.model)；
 * 同 baseUrlNorm 下出现 ≥2 个不同 model → 返回违规描述串；否则 null。
 * 空 baseUrl（未配置占位）不参与判定：无运行时无分流。
 */
export function validateRuntimeUniqueness(file: ProvidersFile): string | null {
  const byId = new Map(file.profiles.map((p) => [p.id, p]));
  const seen = new Map<string, string>(); // baseUrlNorm → 首个绑定的 model
  const check = (role: string, profileId: string | undefined, modelOverride: string | undefined): string | null => {
    if (!profileId) return null;
    const p = byId.get(profileId);
    if (!p) return null;
    const base = normalizeBaseUrl(p.baseUrl);
    if (base === '') return null;
    const model = modelOverride ?? p.model;
    const prev = seen.get(base);
    if (prev !== undefined && prev !== model) {
      return `同一运行时 ${base} 绑定了多个模型（${prev} / ${model}）：本项目禁止同一本地运行时多模型分流`;
    }
    if (prev === undefined) seen.set(base, model);
    return null;
  };
  const d = check('default', file.roles.defaultProfileId || undefined, undefined);
  if (d) return d;
  for (const [role, ov] of Object.entries(file.roles.overrides ?? {})) {
    const r = check(role, ov?.profileId, ov?.model);
    if (r) return r;
  }
  return null;
}

/**
 * providers.json 读改写闭环（同步无 await——读改写之间不 await，沿 settings PUT 同步手法）：
 * read → mut → validateProvidersFile + validateRuntimeUniqueness → bump configVersion+1 → writeProvidersFileAtomic。
 * mut 返回 string=调用方语义错误（端点自行定状态码）；任一校验失败返回错误串（端点回 400）。
 */
export function mutateProvidersFile(mut: (f: ProvidersFile) => ProvidersFile | string): ProvidersFile | string {
  const current = readProvidersFile();
  if (!current) return 'providers.json 缺失或结构不合法，无法写入';
  const next = mut(current);
  if (typeof next === 'string') return next;
  try {
    const valid = validateProvidersFile(next);
    const q3 = validateRuntimeUniqueness(valid);
    if (q3) return q3;
    const bumped: ProvidersFile = { ...valid, configVersion: valid.configVersion + 1 };
    writeProvidersFileAtomic(bumped);
    return bumped;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

export interface MigrationOutcome {
  file: ProvidersFile;
  migrated: boolean;
  placeholderSkipped: boolean;
  writeError?: string;
}

/** 占位判定（main.rs:25-28 不得迁成可用 profile）：安装器占位值不产 profile。 */
function isPlaceholder(merged: Record<string, string | undefined>): boolean {
  return merged.STRATA_BASE_URL === 'http://127.0.0.1:1' || merged.STRATA_API_KEY === 'placeholder';
}

function buildMigrationFile(merged: Record<string, string | undefined>): { file: ProvidersFile; placeholderSkipped: boolean } {
  const file = emptyProvidersFile();
  const placeholderSkipped = isPlaceholder(merged);
  let defaultId = '';
  // 本地 profile：STRATA_* 三键齐（占位除外）；Q3 豁免：不做同 baseUrl 多模型校验（S1-C API 层拦截）
  if (!placeholderSkipped && merged.STRATA_BASE_URL && merged.STRATA_API_KEY && merged.STRATA_MODEL) {
    const local: LlmProfile = {
      id: `p_${randomUUID()}`,
      presetId: 'strata',
      label: 'Strata（迁移）',
      protocol: 'anthropic',
      baseUrl: merged.STRATA_BASE_URL,
      keyRef: merged.STRATA_API_KEY,
      model: merged.STRATA_MODEL,
      overrides: { contextWindow: 524288, maxOutput: 8192 },
    };
    file.profiles.push(local);
    defaultId = local.id;
  }
  // cloud profile：INKFORGE_CLOUD_* 三键齐 → 第二 profile；三键不全 → 忽略（同现行 loadConfig 条件）
  if (merged.INKFORGE_CLOUD_BASE_URL && merged.INKFORGE_CLOUD_API_KEY && merged.INKFORGE_CLOUD_MODEL) {
    const cloud: LlmProfile = {
      id: `p_${randomUUID()}`,
      presetId: 'custom',
      label: 'Cloud（迁移）',
      protocol: 'anthropic',
      baseUrl: merged.INKFORGE_CLOUD_BASE_URL,
      keyRef: merged.INKFORGE_CLOUD_API_KEY,
      model: merged.INKFORGE_CLOUD_MODEL,
      overrides: { contextWindow: 200000, maxOutput: 8192 },
    };
    file.profiles.push(cloud);
  }
  // roles：defaultProfileId=本地 profile id（无本地但有 cloud 时回落首个 profile，保文件引用完整）；overrides 空
  file.roles.defaultProfileId = defaultId || file.profiles[0]?.id || '';
  return { file, placeholderSkipped };
}

/**
 * 旧配置（env STRATA_* + config.json）→ providers.json 一次性迁移。
 * 幂等=presence check：文件已在（可读可校验）→ 直接读返回 migrated=false。
 * 写失败（目标不可写）：writeError 记录、返回内存态 file，不抛不阻断启动（console.error 留痕）。
 */
export function migrateLegacyToProviders(env: NodeJS.ProcessEnv, settingsReader?: () => Record<string, string>): MigrationOutcome {
  const existing = readProvidersFile();
  if (existing) return { file: existing, migrated: false, placeholderSkipped: false };
  const merged: Record<string, string | undefined> = { ...env, ...(settingsReader ? settingsReader() : readSettingsFile()) };
  const { file, placeholderSkipped } = buildMigrationFile(merged);
  const out: MigrationOutcome = { file, migrated: true, placeholderSkipped };
  try {
    writeProvidersFileAtomic(file);
  } catch (e) {
    out.writeError = e instanceof Error ? e.message : String(e);
    console.error('[providers-file] providers.json 迁移写入失败，本次以内存态运行（不阻断启动）：', out.writeError);
  }
  return out;
}

const ROLE_NAMES: readonly RoleName[] = ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'];

function projectProvider(profile: LlmProfile, name: 'local' | 'cloud', thinking?: 'on' | 'off'): ProviderConfig {
  const preset = getPreset(profile.presetId);
  return {
    name,
    baseURL: profile.baseUrl,
    apiKey: profile.keyRef,
    model: profile.model,
    contextWindow: profile.overrides?.contextWindow ?? preset.defaultContextWindow,
    maxOutput: profile.overrides?.maxOutput ?? preset.defaultMaxOutput,
    supportsJsonSchema: name === 'cloud',
    ...(thinking ? { thinking } : {}),
  };
}

/**
 * providers.json → 旧形状（providers.local/cloud + roles 六角色）兼容桥投影。
 * S0 消费面（resolveRole/pickProviderForRole/createAnthropicProvider）零改动：config.roles 形状不变。
 * 零 profile → local=空占位、cloud=undefined、六角色全 local（零 profile 可启动）。
 */
export function deriveLegacyProviders(
  file: ProvidersFile,
  legacy: { local: ProviderConfig; cloud?: ProviderConfig; thinking?: 'on' | 'off' },
): { local: ProviderConfig; cloud?: ProviderConfig; roles: Record<RoleName, { provider: 'local' | 'cloud'; model: string }> } {
  const byId = new Map(file.profiles.map((p) => [p.id, p]));
  const defaultProfile = file.roles.defaultProfileId ? byId.get(file.roles.defaultProfileId) : undefined;
  const roles = {} as Record<RoleName, { provider: 'local' | 'cloud'; model: string }>;
  if (!defaultProfile) {
    // 零 profile 占位：LLM 路由 503（S1-B），进程可启动
    const local: ProviderConfig = {
      name: 'local',
      baseURL: '',
      apiKey: '',
      model: '',
      contextWindow: 524288,
      maxOutput: 8192,
      supportsJsonSchema: false,
      ...(legacy.thinking ? { thinking: legacy.thinking } : {}),
    };
    for (const role of ROLE_NAMES) roles[role] = { provider: 'local', model: '' };
    return { local, cloud: undefined, roles };
  }
  const local = projectProvider(defaultProfile, 'local', legacy.thinking);
  // cloud = 首个与 default 不同的 profile（文件引用面；无则 undefined）
  const distinct = file.profiles.find((p) => p.id !== file.roles.defaultProfileId);
  const cloud = distinct ? projectProvider(distinct, 'cloud', legacy.thinking) : undefined;
  for (const role of ROLE_NAMES) {
    const ov = file.roles.overrides?.[role];
    const routedCloud = ov?.profileId !== undefined && ov.profileId !== file.roles.defaultProfileId;
    const target = ov?.profileId ? byId.get(ov.profileId) : undefined;
    roles[role] = {
      provider: routedCloud ? 'cloud' : 'local',
      model: ov?.model ?? (routedCloud ? (target?.model ?? local.model) : local.model),
    };
  }
  return { local, cloud, roles };
}
