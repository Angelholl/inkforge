import fs from 'node:fs';
import path from 'node:path';
import { configFilePath, writeSettingsFile } from '../settings';
import { readProvidersFileDetailed } from './providers-file';
import { decryptKey, isEncryptedKeyRef } from './dpapi';

/**
 * H1=a 处置（卡 B2-05 / DEC-2026-1207-02 §1+补记重裁 6）：providers.json 经 DPAPI 加密迁移后，
 * 擦除 config.json/inkforge.env 的明文 key 字段（消除明文残留；「config.json 只读」不变量开例外=owner 授权规则变更）。
 * 擦除前置门 D-4-C（三门，磁盘真值现读）：任一不满足 → 不擦 + 留痕（防新机误擦唯一可用 key）。
 * HR-2 扩域（DEC-2026-1207-03③）：擦除范围扩至旧 %APPDATA% 迁移源（legacyAppDataDir）——
 * main.rs copy_contents「永不删旧」源残留明文 key 字段门过后一并擦除；门/原子写/保未知键/幂等沿 D-4-C 同口径。
 */

/** 擦除目标 key 字段（config.json 键 / inkforge.env 行键）。 */
const KEY_FIELDS = ['STRATA_API_KEY', 'INKFORGE_CLOUD_API_KEY'] as const;

/**
 * inkforge.env 路径 = config.json 同目录（数据根；壳侧 main.rs:94/112-113 cfg_root 链：DATA_DIR/CONFIG_FILE/inkforge.env 同根）。
 * dev 环境通常无此文件（壳首启才写）→ 缺失各自跳过覆盖。
 */
export function inkforgeEnvPath(): string {
  return path.join(path.dirname(configFilePath()), 'inkforge.env');
}

/**
 * HR-2 扩域（DEC-2026-1207-03③）：旧 %APPDATA% 迁移源目录 = %APPDATA%\dev.inkforge.app
 * （identifier 对齐 tauri.conf.json:5；main.rs:76 app_config_dir + :126「永不删旧」→ 源残留明文即扩域擦除对象）。
 * APPDATA 缺失（非 Windows/异常）→ null（调用端跳过+留痕）。
 */
export function legacyAppDataDir(): string | null {
  const appdata = process.env.APPDATA;
  if (!appdata) return null;
  return path.join(appdata, 'dev.inkforge.app');
}

/**
 * D-4-C 擦除前置门（磁盘真值现读，非内存缓存）：
 * ① readProvidersFileDetailed kind=ok（磁盘读回成功且 schema 合法）；
 * ② 所有非空 keyRef 带 dpapi:v1: 前缀（未加密 legacy 明文 → 不擦）；
 * ③ 本进程对全部带前缀 keyRef 解密成功（换机/换用户解不开 → 拷来的明文 key 仍有效，误擦=毁唯一可用 key）。
 * 防反例（§6）：数据根整目录拷到新机 → 密文不可解但 config.json 明文 key 仍有效 → 「有前缀就擦」会毁唯一可用 key——门③必需。
 */
export function shouldEraseLegacyKeys(): { erase: boolean; reason?: string } {
  const detailed = readProvidersFileDetailed();
  // 门①：磁盘读回成功且 schema 合法（missing/invalid 均不擦——无密文可验证）
  if (detailed.kind !== 'ok') {
    return { erase: false, reason: `providers.json 不可读或 schema 不合法（${detailed.kind}），不擦` };
  }
  const profiles = detailed.file.profiles; // detailed.file = 磁盘原样（keyRef=磁盘原串，非解密明文）
  // 门②：所有非空 keyRef 带前缀（空 key=未配置，无明文可擦；非空非前缀=未加密 legacy 明文 → 不擦）
  for (const p of profiles) {
    const { keyRef } = p;
    if (keyRef !== '' && !isEncryptedKeyRef(keyRef)) {
      return { erase: false, reason: `profile ${p.id} keyRef 无 dpapi:v1: 前缀（未加密 legacy 明文），不擦` };
    }
  }
  // 门③：本进程对全部带前缀 keyRef 解密成功（换机/换用户解不开 → 留 legacy 明文 key）
  for (const p of profiles) {
    const { keyRef } = p;
    if (keyRef === '') continue; // 门②已保证非空=前缀；空 key 无密文可解
    const dec = decryptKey(keyRef);
    if (!dec.ok) {
      return { erase: false, reason: `profile ${p.id} 密文解密失败（换机/换用户？），保留 legacy 明文 key 不擦` };
    }
  }
  return { erase: true };
}

/**
 * 目录级擦除 helper（HR-2：原 eraseLegacyKeyFields 逻辑参数化，语义零漂移）——
 * config.json：raw JSON.parse（保未知键，不经 readSettingsFile 的 zod strip）→ delete 两 key 字段 → writeSettingsFile 原子写。
 * inkforge.env：逐行删 `^\s*(STRATA_API_KEY|INKFORGE_CLOUD_API_KEY)\s*=` 行；注释/空行/其余键（含 INKFORGE_MOCK=1）逐字节保留 → tmp+rename 原子写。
 * 两文件缺失 → 各自跳过；parse 失败 → 留痕跳过（不擦、不阻断）。幂等：字段已不存在 → no-op（不重写，字节+mtime 不变）。
 */
function eraseKeyFieldsIn(configPath: string, envPath: string): { config: boolean; env: boolean } {
  let erasedConfig = false;
  let erasedEnv = false;

  // —— config.json：raw parse 保未知键 → delete 两 key 字段 → 原子写 ——
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const obj = JSON.parse(raw) as Record<string, string>;
    const had = KEY_FIELDS.some((k) => k in obj);
    if (had) {
      for (const k of KEY_FIELDS) delete obj[k];
      writeSettingsFile(obj, configPath); // tmp+rename 原子写；未知键保留（写入不过 schema）
      erasedConfig = true;
    }
    // !had → no-op（幂等：不重写，字节+mtime 不变）
  } catch (e) {
    // 缺失或 parse 失败 → 留痕跳过（不擦、不阻断启动）
    console.warn('[key-erase] config.json 跳过擦除（缺失或解析失败）：', configPath, e instanceof Error ? e.message : String(e));
  }

  // —— inkforge.env：逐行删 key 行，其余逐字节保留 → tmp+rename 原子写 ——
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    const lines = raw.split('\n');
    const keyLineRe = /^\s*(STRATA_API_KEY|INKFORGE_CLOUD_API_KEY)\s*=/;
    const had = lines.some((l) => keyLineRe.test(l));
    if (had) {
      const kept = lines.filter((l) => !keyLineRe.test(l));
      fs.mkdirSync(path.dirname(envPath), { recursive: true });
      const tmp = `${envPath}.tmp`;
      fs.writeFileSync(tmp, kept.join('\n'));
      fs.renameSync(tmp, envPath);
      erasedEnv = true;
    }
    // !had → no-op（幂等）
  } catch (e) {
    // 缺失或读取失败 → 留痕跳过（不擦、不阻断启动）
    console.warn('[key-erase] inkforge.env 跳过擦除（缺失或读取失败）：', envPath, e instanceof Error ? e.message : String(e));
  }

  return { config: erasedConfig, env: erasedEnv };
}

/**
 * 擦除 config.json/inkforge.env 明文 key 字段（门过之后调用；门=shouldEraseLegacyKeys，调用端 index.ts 管总）。
 * 当前数据根（configFilePath()+inkforgeEnvPath()，原语义零漂移）→ HR-2 扩域：旧 %APPDATA% 迁移源
 * （legacyAppDataDir；与当前根路径相等=回退场景跳过防双重擦除；APPDATA 缺失→跳过+留痕）。
 */
export function eraseLegacyKeyFields(): { erasedConfig: boolean; erasedEnv: boolean; erasedLegacyConfig: boolean; erasedLegacyEnv: boolean } {
  // —— 当前数据根 ——
  const current = eraseKeyFieldsIn(configFilePath(), inkforgeEnvPath());

  // —— HR-2 扩域：旧 %APPDATA% 迁移源（DEC-2026-1207-03③）——
  let erasedLegacyConfig = false;
  let erasedLegacyEnv = false;
  const legacyDir = legacyAppDataDir();
  if (legacyDir === null) {
    console.warn('[key-erase] APPDATA 缺失，跳过旧 %APPDATA% 迁移源擦除（HR-2 扩域）');
  } else if (path.resolve(legacyDir) !== path.resolve(path.dirname(configFilePath()))) {
    // 回退场景（main.rs:240 安装目录不可写→数据根=旧目录）：当前根==legacy 目录 → 跳过（当前根趟已擦，防双重擦除）
    const legacy = eraseKeyFieldsIn(path.join(legacyDir, 'config.json'), path.join(legacyDir, 'inkforge.env'));
    erasedLegacyConfig = legacy.config;
    erasedLegacyEnv = legacy.env;
  }

  return { erasedConfig: current.config, erasedEnv: current.env, erasedLegacyConfig, erasedLegacyEnv };
}
