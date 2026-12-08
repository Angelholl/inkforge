import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { injectDpapiFfiForTest, type DpapiFfi } from '../../src/llm/dpapi';
import { emptyProvidersFile } from '../../src/llm/providers-file';
import { eraseLegacyKeyFields, inkforgeEnvPath, shouldEraseLegacyKeys } from '../../src/llm/legacy-key-erase';

/**
 * 卡 B2-05：H1=a 迁移后擦除 config.json/inkforge.env 明文 key 字段（D-4-C 前置门）。
 * 每用例独立 tmp 目录：INKFORGE_CONFIG_FILE + INKFORGE_PROVIDERS_FILE 指向 tmp（inkforge.env=config.json 同目录）；测毕恢复。
 */

const PREFIX = 'dpapi:v1:';
const b64Ref = (content: string): string => PREFIX + Buffer.from(content, 'utf8').toString('base64');

let tmpDir: string;
const saved = { config: undefined as string | undefined, providers: undefined as string | undefined, appdata: undefined as string | undefined };

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-erase-'));
  saved.config = process.env.INKFORGE_CONFIG_FILE;
  saved.providers = process.env.INKFORGE_PROVIDERS_FILE;
  saved.appdata = process.env.APPDATA; // HR-2 扩域用例管 APPDATA（legacyAppDataDir 调用期现读）
  process.env.INKFORGE_CONFIG_FILE = path.join(tmpDir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(tmpDir, 'providers.json');
  // HR-2 隔离硬门：默认指向 tmp 内不存在目录——防测试误触真实 %APPDATA% 迁移源（owner 机真实 legacy key 误擦风险）
  process.env.APPDATA = path.join(tmpDir, 'no-legacy-appdata');
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (saved.config === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = saved.config;
  if (saved.providers === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = saved.providers;
  if (saved.appdata === undefined) delete process.env.APPDATA;
  else process.env.APPDATA = saved.appdata;
  injectDpapiFfiForTest(null);
});

/** 透明假 FFI（恒等映射）：密文即 base64(明文)——跨平台确定语义，不触真 DPAPI。 */
const transparentFfi = (): DpapiFfi => ({
  protect: (plain) => ({ ok: true, data: plain }),
  unprotect: (cipher) => ({ ok: true, data: cipher }),
});
/** 失败假 FFI：unprotect 恒败 → 门③解密失败。 */
const failFfi = (): DpapiFfi => ({
  protect: () => ({ ok: false, code: 87 }),
  unprotect: () => ({ ok: false, code: 13 }),
});

/** 临时改写 process.platform（decryptKey 平台门调用期读取；02a/02b/03 同手法）。 */
function withPlatform<T>(platform: string, fn: () => T): T {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (desc) Object.defineProperty(process, 'platform', desc);
  }
}

/** 直写 providers.json（精确控制磁盘 keyRef，不经写路径加密）：n profile，keyRef 按入参。 */
function writeProviders(keyRefs: string[]): void {
  const f = emptyProvidersFile();
  keyRefs.forEach((kr, i) => {
    f.profiles.push({
      id: `p_${i}`,
      label: `P${i}`,
      protocol: 'openai',
      baseUrl: `http://127.0.0.1:${10 + i}/v1`,
      keyRef: kr,
      model: `m-${i}`,
    });
  });
  if (f.profiles.length > 0) f.roles.defaultProfileId = f.profiles[0]!.id;
  fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, JSON.stringify(f, null, 2));
}

// —— D-4-C 前置门 shouldEraseLegacyKeys（三门各有正反例；磁盘真值现读）——
describe('legacy-key-erase D-4-C 前置门（shouldEraseLegacyKeys）', () => {
  it('红例：解密失败注入 → erase=false（门③：本进程解不开密文，留 legacy 明文 key）', () => {
    writeProviders([b64Ref('sk-secret')]);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(failFfi);
      const r = shouldEraseLegacyKeys();
      expect(r.erase).toBe(false);
      expect(r.reason).toBeTruthy();
      expect(r.reason).not.toContain('sk-secret'); // 留痕零 key 子串
    });
  });

  it('全条件满足 → erase=true（门①ok+②全前缀+③全可解）', () => {
    writeProviders([b64Ref('sk-a'), b64Ref('sk-b')]);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      expect(shouldEraseLegacyKeys().erase).toBe(true);
    });
  });

  it('门②反例：前缀缺失明文 keyRef → erase=false（未加密 legacy 明文，不擦）', () => {
    writeProviders(['sk-legacy-plain']);
    const r = shouldEraseLegacyKeys(); // 门②先于门③失败，无需 FFI/平台
    expect(r.erase).toBe(false);
    expect(r.reason).toContain('前缀');
  });

  it('门①反例：providers.json 缺失 → erase=false（无密文可验证，不擦）', () => {
    const r = shouldEraseLegacyKeys(); // 不写 providers.json
    expect(r.erase).toBe(false);
  });

  it('门①反例：providers.json 非法（手改坏）→ erase=false', () => {
    fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, '{not json');
    const r = shouldEraseLegacyKeys();
    expect(r.erase).toBe(false);
  });

  it('零 profile（门②③ vacuous 全过）→ erase=true（擦 placeholder）', () => {
    writeProviders([]); // 零 profile：无 keyRef 可检 → vacuous
    expect(shouldEraseLegacyKeys().erase).toBe(true);
  });
});

// —— eraseLegacyKeyFields（config.json raw 保未知键 + inkforge.env 逐行保字节；幂等）——
describe('legacy-key-erase eraseLegacyKeyFields', () => {
  it('全条件满足 → 两文件 key 字段消失且其余内容逐字节保留（未知键/注释/空行/INKFORGE_MOCK=1）', () => {
    // config.json：含未知键 + 两 key 字段（raw parse 不经 zod strip → 未知键须保留）
    const cfg = {
      STRATA_BASE_URL: 'http://s:1/v1',
      STRATA_API_KEY: 'sk-strata',
      STRATA_MODEL: 'm',
      INKFORGE_CLOUD_API_KEY: 'sk-cloud',
      CUSTOM_UNKNOWN_KEY: 'keep-me',
      INKFORGE_MOCK: '1',
    };
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify(cfg, null, 2));
    // inkforge.env：注释+空行+key 行+其余键
    const envContent = '# 注释行\nSTRATA_API_KEY=sk-strata\n\nINKFORGE_CLOUD_API_KEY=sk-cloud\nINKFORGE_MOCK=1\nOTHER_KEY=keep\n';
    fs.writeFileSync(inkforgeEnvPath(), envContent);

    const r = eraseLegacyKeyFields();
    expect(r.erasedConfig).toBe(true);
    expect(r.erasedEnv).toBe(true);

    // config.json：两 key 字段消失，其余保留（含未知键 CUSTOM_UNKNOWN_KEY——不经 zod strip）
    const cfgAfter = JSON.parse(fs.readFileSync(process.env.INKFORGE_CONFIG_FILE!, 'utf8')) as Record<string, string>;
    expect(cfgAfter.STRATA_API_KEY).toBeUndefined();
    expect(cfgAfter.INKFORGE_CLOUD_API_KEY).toBeUndefined();
    expect(cfgAfter.STRATA_BASE_URL).toBe('http://s:1/v1');
    expect(cfgAfter.STRATA_MODEL).toBe('m');
    expect(cfgAfter.CUSTOM_UNKNOWN_KEY).toBe('keep-me');
    expect(cfgAfter.INKFORGE_MOCK).toBe('1');

    // inkforge.env：key 行删除，其余逐字节保留（注释/空行/INKFORGE_MOCK/OTHER_KEY）
    const envAfter = fs.readFileSync(inkforgeEnvPath(), 'utf8');
    expect(envAfter).not.toContain('STRATA_API_KEY');
    expect(envAfter).not.toContain('INKFORGE_CLOUD_API_KEY');
    expect(envAfter).toContain('# 注释行');
    expect(envAfter).toContain('INKFORGE_MOCK=1');
    expect(envAfter).toContain('OTHER_KEY=keep');
    expect(envAfter).toContain('\n\n'); // 空行保留
  });

  it('config.json parse 失败 → 留痕跳过（不擦、文件不动）', () => {
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, '{bad json');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = eraseLegacyKeyFields();
      expect(r.erasedConfig).toBe(false);
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
    expect(fs.readFileSync(process.env.INKFORGE_CONFIG_FILE!, 'utf8')).toBe('{bad json'); // 未动
  });

  it('两文件缺失 → 各自跳过（不抛、不创建）', () => {
    const r = eraseLegacyKeyFields(); // config.json 与 inkforge.env 均不写
    expect(r.erasedConfig).toBe(false);
    expect(r.erasedEnv).toBe(false);
    expect(fs.existsSync(process.env.INKFORGE_CONFIG_FILE!)).toBe(false); // 未创建
    expect(fs.existsSync(inkforgeEnvPath())).toBe(false);
  });

  it('幂等重跑：字段已不存在 → no-op（不重写、字节+mtime 不变）', () => {
    const cfg = { STRATA_BASE_URL: 'http://s:1/v1', STRATA_MODEL: 'm' }; // 无 key 字段
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify(cfg, null, 2));
    const before = fs.readFileSync(process.env.INKFORGE_CONFIG_FILE!, 'utf8');
    const mtimeBefore = fs.statSync(process.env.INKFORGE_CONFIG_FILE!).mtimeMs;
    const r = eraseLegacyKeyFields();
    expect(r.erasedConfig).toBe(false); // 无 key 字段 → no-op
    expect(fs.readFileSync(process.env.INKFORGE_CONFIG_FILE!, 'utf8')).toBe(before);
    expect(fs.statSync(process.env.INKFORGE_CONFIG_FILE!).mtimeMs).toBe(mtimeBefore); // 未重写
  });
});

// —— HR-2 扩域（DEC-2026-1207-03③）：旧 %APPDATA% 迁移源擦除——legacyAppDataDir=%APPDATA%\dev.inkforge.app ——
describe('HR-2 扩域：旧 %APPDATA% 迁移源擦除', () => {
  /** 造 legacy 源目录（tmp 内假 APPDATA，afterEach 随 tmpDir 清场）。 */
  function seedLegacy(appdataName: string, files: { config?: string; env?: string }): string {
    const appdataDir = path.join(tmpDir, appdataName);
    const legacyDir = path.join(appdataDir, 'dev.inkforge.app');
    fs.mkdirSync(legacyDir, { recursive: true });
    process.env.APPDATA = appdataDir;
    if (files.config !== undefined) fs.writeFileSync(path.join(legacyDir, 'config.json'), files.config);
    if (files.env !== undefined) fs.writeFileSync(path.join(legacyDir, 'inkforge.env'), files.env);
    return legacyDir;
  }

  it('legacy 源有 key → config.json/inkforge.env key 字段一并擦除（未知键/注释/其余键保留）', () => {
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify({ STRATA_BASE_URL: 'http://s:1/v1' })); // 当前根无 key
    const legacyDir = seedLegacy('legacy-appdata', {
      config: JSON.stringify({ STRATA_API_KEY: 'sk-legacy', INKFORGE_CLOUD_API_KEY: 'sk-c', OTHER: 'keep' }, null, 2),
      env: '# c\nSTRATA_API_KEY=sk-legacy\nINKFORGE_CLOUD_API_KEY=sk-c\nMOCK=1\n',
    });

    const r = eraseLegacyKeyFields();
    expect(r.erasedLegacyConfig).toBe(true);
    expect(r.erasedLegacyEnv).toBe(true);

    const cfgAfter = JSON.parse(fs.readFileSync(path.join(legacyDir, 'config.json'), 'utf8')) as Record<string, string>;
    expect(cfgAfter.STRATA_API_KEY).toBeUndefined();
    expect(cfgAfter.INKFORGE_CLOUD_API_KEY).toBeUndefined();
    expect(cfgAfter.OTHER).toBe('keep'); // 未知键保留（raw parse 口径同当前根）
    const envAfter = fs.readFileSync(path.join(legacyDir, 'inkforge.env'), 'utf8');
    expect(envAfter).not.toContain('STRATA_API_KEY');
    expect(envAfter).not.toContain('INKFORGE_CLOUD_API_KEY');
    expect(envAfter).toContain('# c');
    expect(envAfter).toContain('MOCK=1');
  });

  it('legacy 目录/文件缺失 → 跳过零异常（不抛、不创建）', () => {
    process.env.APPDATA = path.join(tmpDir, 'no-appdata'); // 目录不存在
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify({ STRATA_API_KEY: 'sk-x' }));
    const r = eraseLegacyKeyFields();
    expect(r.erasedConfig).toBe(true); // 当前根擦除不受影响
    expect(r.erasedLegacyConfig).toBe(false);
    expect(r.erasedLegacyEnv).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, 'no-appdata'))).toBe(false); // 未创建
  });

  it('回退场景（当前根==legacy 目录）→ legacy 趟路径相等跳过（不双重擦除）', () => {
    const appdataDir = path.join(tmpDir, 'fb-appdata');
    const legacyDir = path.join(appdataDir, 'dev.inkforge.app');
    fs.mkdirSync(legacyDir, { recursive: true });
    process.env.APPDATA = appdataDir;
    process.env.INKFORGE_CONFIG_FILE = path.join(legacyDir, 'config.json'); // 当前根==legacy 目录
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE, JSON.stringify({ STRATA_API_KEY: 'sk-fb', OTHER: 'keep' }));

    const r = eraseLegacyKeyFields();
    expect(r.erasedConfig).toBe(true); // 当前根趟擦除
    expect(r.erasedLegacyConfig).toBe(false); // legacy 趟相等跳过
    const after = JSON.parse(fs.readFileSync(process.env.INKFORGE_CONFIG_FILE!, 'utf8')) as Record<string, string>;
    expect(after.STRATA_API_KEY).toBeUndefined();
    expect(after.OTHER).toBe('keep');
  });

  it('幂等：二次调用 legacy 文件 no-op（字节+mtime 不变）', () => {
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify({}));
    const legacyDir = seedLegacy('idem-appdata', { config: JSON.stringify({ STRATA_API_KEY: 'sk-i' }) });
    const legacyCfg = path.join(legacyDir, 'config.json');

    const r1 = eraseLegacyKeyFields();
    expect(r1.erasedLegacyConfig).toBe(true);
    const before = fs.readFileSync(legacyCfg, 'utf8');
    const mtimeBefore = fs.statSync(legacyCfg).mtimeMs;

    const r2 = eraseLegacyKeyFields();
    expect(r2.erasedLegacyConfig).toBe(false); // no-op（字段已不存在）
    expect(fs.readFileSync(legacyCfg, 'utf8')).toBe(before);
    expect(fs.statSync(legacyCfg).mtimeMs).toBe(mtimeBefore); // 未重写
  });

  it('APPDATA 缺失 → legacy 趟跳过+留痕（不抛）', () => {
    delete process.env.APPDATA;
    fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify({ STRATA_API_KEY: 'sk-y' }));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const r = eraseLegacyKeyFields();
      expect(r.erasedConfig).toBe(true); // 当前根不受影响
      expect(r.erasedLegacyConfig).toBe(false);
      expect(r.erasedLegacyEnv).toBe(false);
      expect(warnSpy).toHaveBeenCalled(); // 留痕
    } finally {
      warnSpy.mockRestore();
    }
  });
});