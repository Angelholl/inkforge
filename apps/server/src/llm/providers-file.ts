import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { configFilePath, readSettingsFile } from '../settings';
import type { ProviderConfig, RoleName } from '../config';
import { getPreset } from './presets';
import type { LlmProtocol, ProfileCapabilityOverride } from './presets';
import { decryptKey, encryptKey, isEncryptedKeyRef } from './dpapi';

/** profile 条目：内存态 keyRef 恒=明文（B2-02a I/O 边界解密收敛）；磁盘态可为 dpapi:v1: 自描述密文引用（DEC-2026-1206-03 预留槽落地）。 */
export interface LlmProfile {
  id: string; // 'p_' + randomUUID()
  presetId?: string; // 缺省=custom 语义
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  keyRef: string;
  model: string;
  overrides?: ProfileCapabilityOverride;
  /** 思考模式三态（2026-12-10 owner 拍板①）：'on'/'off' 显式注入；缺省=跟随端点默认（不注入字段）。解析优先级=本字段 > 全局 env INKFORGE_LLM_THINKING > 不注入。 */
  thinking?: 'on' | 'off';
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
  thinking: z.enum(['on', 'off']).optional(), // 磁盘态三态：缺省=跟随端点默认（旧文件零迁移）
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

/**
 * 三态读基元（B2-02a/计划 §4.3）：missing=ENOENT（唯一可触发迁移的态）；
 * invalid=文件存在但读取失败（共享冲突等）/JSON 非法/校验失败（带 reason）；ok=正常。
 * 本卡只建判定；改名留证与 migrate 接入动作归 02b。
 */
export type ReadProvidersDetailed =
  | { kind: 'ok'; file: ProvidersFile }
  | { kind: 'missing' }
  | { kind: 'invalid'; reason: string };

export function readProvidersFileDetailed(p: string = providersFilePath()): ReadProvidersDetailed {
  let raw: string;
  try {
    raw = fs.readFileSync(p, 'utf8');
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { kind: 'missing' };
    return { kind: 'invalid', reason: `providers.json 读取失败：${e instanceof Error ? e.message : String(e)}` };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    return { kind: 'invalid', reason: `providers.json JSON 非法：${e instanceof Error ? e.message : String(e)}` };
  }
  try {
    return { kind: 'ok', file: validateProvidersFile(json) };
  } catch (e) {
    return { kind: 'invalid', reason: e instanceof Error ? e.message : String(e) };
  }
}

/** 单 profile 磁盘/内存对照：disk=磁盘原串，plain=内存明文（解密失败=''），ok=解密可用。 */
export interface DiskKeyRefState {
  disk: string;
  plain: string;
  ok: boolean;
}

export interface ProvidersKeyState {
  file: ProvidersFile;
  /** profileId → R8 分类用户文案（固定常量，零 key 子串）。 */
  keyErrors: Record<string, string>;
  /** profileId → 磁盘原串对照态。 */
  diskKeyRefs: Record<string, DiskKeyRefState>;
}

/**
 * R8 分类文案（D-5/卡面）：decryptKey 的 reason 携带分类细节（不可达/不可用 vs 环境不匹配），
 * 映射为两条固定用户文案——零 key 子串、零错误码泄漏。
 */
function r8UserText(reason: string): string {
  return reason.includes('不可达') || reason.includes('不可用')
    ? 'DPAPI 不可达（系统层），请重启应用或联系支持'
    : '加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key';
}

/** 加解密收敛在 I/O 边界（计划 §4.2）：逐 profile 前缀判定 → decryptKey → 内存 keyRef 恒=明文（失败='' + keyErrors）。 */
function applyKeyState(file: ProvidersFile): ProvidersKeyState {
  const keyErrors: Record<string, string> = {};
  const diskKeyRefs: Record<string, DiskKeyRefState> = {};
  const profiles = file.profiles.map((profile) => {
    const { keyRef: disk } = profile; // 解构读取：收敛点即此，直读点集合零增量
    if (!isEncryptedKeyRef(disk)) {
      // 非前缀明文（v1 惰性未迁）→ 原样入内存
      diskKeyRefs[profile.id] = { disk, plain: disk, ok: true };
      return profile;
    }
    const res = decryptKey(disk);
    if (res.ok) {
      diskKeyRefs[profile.id] = { disk, plain: res.plain, ok: true };
      return { ...profile, keyRef: res.plain };
    }
    // D-5 降级：内存 ''（=「未保存 key」语义）+ R8 文案；其余 profile 隔离不受影响
    diskKeyRefs[profile.id] = { disk, plain: '', ok: false };
    keyErrors[profile.id] = r8UserText(res.reason);
    return { ...profile, keyRef: '' };
  });
  return { file: { ...file, profiles }, keyErrors, diskKeyRefs };
}

/**
 * 带 key 态读入口（B2-02a）：解密随读发生（每 profile 一次进程内 CryptUnprotectData，亚毫秒级；不做 mtime 缓存——§12 不做清单）。
 * missing/invalid → 零 profile 占位 + 空记录（三态判定归 readProvidersFileDetailed；改名留证归 02b）。本卡不写盘。
 */
export function readProvidersFileWithKeyState(p: string = providersFilePath()): ProvidersKeyState {
  const detailed = readProvidersFileDetailed(p);
  if (detailed.kind !== 'ok') return { file: emptyProvidersFile(), keyErrors: {}, diskKeyRefs: {} };
  return applyKeyState(detailed.file);
}

/** 缺失 / JSON 非法 / 校验失败 → null（不抛，调用方走迁移或保留旧份）。B2-02a：改经三态基元包装，外部形状 ProvidersFile | null 不变（调用方零破坏）；内存 keyRef=明文（I/O 边界解密收敛）。 */
export function readProvidersFile(p: string = providersFilePath()): ProvidersFile | null {
  const detailed = readProvidersFileDetailed(p);
  if (detailed.kind !== 'ok') return null;
  return applyKeyState(detailed.file).file;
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

/**
 * 原子写入（B2-02b 四分支+R5）：先写 <p>.tmp 再 rename（settings.ts:45-50 同手法，同步无 await）。失败抛出（调用方决定兜底）。
 * keyRef 落盘四分支（计划 §4.4，DEC-2026-1207-02）：
 * ① diskKeyRefs[id] 存在且 ok 且内存 keyRef===plain → 写磁盘原串逐字节（未解密密文不动）；
 * ② diskKeyRefs[id] 存在且 !ok 且内存 keyRef==='' → 写磁盘原串（不可解密密文上清除=无操作）；
 * ③ diskKeyRefs[id] 存在且内存 keyRef≠plain → 真换：非空→encryptKey(新值)、''→落空；
 * ④ 无 diskKeyRefs[id]（新建/迁移构造/无参调用）→ 非空且非前缀→加密、已带前缀→原样贯穿（幂等守卫防双重加密）、空→落空。
 * diskKeyRefs 为第三参：既有传 p 的调用方（rewrite-fulltext/hot-switch/run-notice 测试）零破坏。
 * R5 写后复核（计划 §4.5）：仅当本次真发生加密时，写 tmp 后重解析 tmp，对前缀值解密比对期望明文；
 * 任一不符→删 tmp+throw（rename 未发生，原文件字节无损）；throw 消息零 key 子串。
 */
export function writeProvidersFileAtomic(
  f: ProvidersFile,
  p: string = providersFilePath(),
  diskKeyRefs?: Record<string, DiskKeyRefState>,
): void {
  const encryptedIds = new Set<string>();
  const profiles = f.profiles.map((pr) => {
    const { keyRef: mem } = pr;
    const st = diskKeyRefs?.[pr.id];
    if (!st) {
      if (mem === '' || isEncryptedKeyRef(mem)) return pr; // ④ 空照旧 / 已前缀原样贯穿（幂等守卫）
      encryptedIds.add(pr.id);
      return { ...pr, keyRef: encryptKey(mem) }; // ④ 明文加密
    }
    if (st.ok && mem === st.plain) return { ...pr, keyRef: st.disk }; // ① 磁盘原串逐字节（原串贯穿，非重加密）
    if (!st.ok && mem === '') return { ...pr, keyRef: st.disk }; // ② 不可解密密文上清除=无操作（原串留盘）
    if (mem === '') return { ...pr, keyRef: '' }; // ③b 真清
    encryptedIds.add(pr.id);
    return { ...pr, keyRef: encryptKey(mem) }; // ③a 真换
  });
  const payload: ProvidersFile = { ...f, profiles };

  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2));

  // R5：复核仅当本次发生加密（全贯穿/全空文件跳过）
  if (encryptedIds.size > 0) {
    let reparsed: { profiles?: { id?: string; keyRef?: string }[] };
    try {
      reparsed = JSON.parse(fs.readFileSync(tmp, 'utf8'));
    } catch (e) {
      fs.rmSync(tmp, { force: true });
      throw new Error(`R5 写后复核失败：tmp 重解析异常（${e instanceof Error ? e.message : String(e)}），原文件未动`);
    }
    for (const pr of reparsed.profiles ?? []) {
      const { id, keyRef: written } = pr;
      if (!id || !encryptedIds.has(id)) continue;
      const expected = f.profiles.find((x) => x.id === id);
      const { keyRef: plain } = expected ?? { keyRef: '' };
      const dec = decryptKey(written ?? '');
      if (!expected || !dec.ok || dec.plain !== plain) {
        fs.rmSync(tmp, { force: true });
        throw new Error(`R5 写后复核失败：密文复核不符（profile ${id}），原文件未动`);
      }
    }
  }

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
 * Detailed 三态读 → applyKeyState（内存明文+diskKeyRefs 对照，D-4-B）→ mut → validateProvidersFile + validateRuntimeUniqueness →
 * bump configVersion+1 → writeProvidersFileAtomic（携带 diskKeyRefs 走四分支落盘）。
 * mut 返回 string=调用方语义错误（端点自行定状态码）；任一校验失败返回错误串（端点回 400）。
 * R5/encryptKey throw → catch 返回错误串（tmp 已删、rename 未发生，原文件字节无损）。
 */
export function mutateProvidersFile(mut: (f: ProvidersFile) => ProvidersFile | string): ProvidersFile | string {
  const detailed = readProvidersFileDetailed();
  if (detailed.kind !== 'ok') return 'providers.json 缺失或结构不合法，无法写入';
  const { file, diskKeyRefs } = applyKeyState(detailed.file);
  const next = mut(file);
  if (typeof next === 'string') return next;
  try {
    const valid = validateProvidersFile(next);
    const q3 = validateRuntimeUniqueness(valid);
    if (q3) return q3;
    const bumped: ProvidersFile = { ...valid, configVersion: valid.configVersion + 1 };
    writeProvidersFileAtomic(bumped, providersFilePath(), diskKeyRefs);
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
  /** D-4-A（B2-02b）：invalid 文件已改名留证（providers.json.corrupted-<epochMs>），本次以空文件内存态启动。 */
  corruptedRenamed?: boolean;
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
 * D-4-A（B2-02b）三态：ok（文件在且合法）→ 直接返回 migrated=false（幂等 presence check）；
 * missing（ENOENT）→ 照旧迁移（无参写=全明文加密+R5，改法 6：迁移落盘全前缀）；
 * invalid（文件在但坏/读失败）→ 不覆写：console.error 留痕 + 改名 providers.json.corrupted-<epochMs> 留证 →
 *   改名成功 → corruptedRenamed:true + 空文件内存态；改名失败（仍被占用）→ 不改名不写、内存态启动+留痕。
 * 写失败（目标不可写）：writeError 记录、返回内存态 file，不抛不阻断启动（console.error 留痕）。
 */
export function migrateLegacyToProviders(env: NodeJS.ProcessEnv, settingsReader?: () => Record<string, string>): MigrationOutcome {
  const detailed = readProvidersFileDetailed();
  // ok 分支经 applyKeyState：返回内存明文态（与旧 readProvidersFile 契约一致，config 投影拿明文 apiKey）
  if (detailed.kind === 'ok') return { file: applyKeyState(detailed.file).file, migrated: false, placeholderSkipped: false };
  if (detailed.kind === 'invalid') {
    // D-4-A：损坏/截断/共享冲突文件不覆写——改名留证，空配置内存态启动（loadHotReload 永不改名不写，零改动）
    console.error("[providers-file] providers.json 不合法（不覆写，改名留证），本次以空配置内存态启动：", detailed.reason);
    const p = providersFilePath();
    try {
      fs.renameSync(p, `${p}.corrupted-${Date.now()}`);
      return { file: emptyProvidersFile(), migrated: false, placeholderSkipped: false, corruptedRenamed: true };
    } catch (e2) {
      console.error("[providers-file] 损坏文件改名失败（仍被占用？），不改名不写、以内存态启动：", e2 instanceof Error ? e2.message : String(e2));
      return { file: emptyProvidersFile(), migrated: false, placeholderSkipped: false };
    }
  }
  // missing → 照旧迁移
  const merged: Record<string, string | undefined> = { ...env, ...(settingsReader ? settingsReader() : readSettingsFile()) };
  const { file, placeholderSkipped } = buildMigrationFile(merged);
  const out: MigrationOutcome = { file, migrated: true, placeholderSkipped };
  try {
    writeProvidersFileAtomic(file); // 无参=全明文加密+R5（改法 6：迁移落盘全前缀）
  } catch (e) {
    out.writeError = e instanceof Error ? e.message : String(e);
    console.error("[providers-file] providers.json 迁移写入失败，本次以内存态运行（不阻断启动）：", out.writeError);
  }
  return out;
}

/**
 * R3/R4（B2-02b，计划 §4.6）：service 启动 v1→v2 加密重写（幂等）。
 * Detailed ok 且存在非前缀非空 keyRef → 已前缀与空值给 diskKeyRefs 走分支①贯穿、明文走分支④加密+R5 复核；
 * 全部已前缀/全空 → no-op（文件字节零变化）；missing/invalid → 不动（迁移与留证归 migrate）；
 * 失败（DPAPI 不可达/R5 不符）→ console.warn 留痕、文件不动、下次启动重试。
 * 挂载点：仅 index.ts main() 内 loadConfig 之后调用（service 路径）；worker/main.ts 不挂、零触碰。
 */
export function rewriteProvidersEncryptionAtStartup(): void {
  const detailed = readProvidersFileDetailed();
  if (detailed.kind !== 'ok') return;
  const needsRewrite = detailed.file.profiles.some((pr) => {
    const { keyRef } = pr;
    return keyRef !== '' && !isEncryptedKeyRef(keyRef);
  });
  if (!needsRewrite) return; // 幂等：全已前缀/全空 → 零字节变化
  const diskKeyRefs: Record<string, DiskKeyRefState> = {};
  for (const pr of detailed.file.profiles) {
    const { keyRef } = pr;
    if (keyRef === '' || isEncryptedKeyRef(keyRef)) diskKeyRefs[pr.id] = { disk: keyRef, plain: keyRef, ok: true };
  }
  try {
    writeProvidersFileAtomic(detailed.file, providersFilePath(), diskKeyRefs);
  } catch (e) {
    console.warn('[providers-file] 启动加密重写失败（文件未动，下次启动重试）：', e instanceof Error ? e.message : String(e));
  }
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
