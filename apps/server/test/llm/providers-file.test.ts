import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptKey, injectDpapiFfiForTest, type DpapiFfi } from '../../src/llm/dpapi';
import {
  emptyProvidersFile,
  loadHotReload,
  migrateLegacyToProviders,
  mutateProvidersFile,
  providersFilePath,
  readProvidersFile,
  readProvidersFileDetailed,
  readProvidersFileWithKeyState,
  rewriteProvidersEncryptionAtStartup,
  validateProvidersFile,
  writeProvidersFileAtomic,
  ProvidersValidationError,
  type ProvidersFile,
} from '../../src/llm/providers-file';
import { configFilePath } from '../../src/settings';

/**
 * 卡 S1-A 用例 2/3/4/5/6/7/8/11：providers.json 读写/校验/迁移层。
 * 每用例独立 tmp 目录：INKFORGE_CONFIG_FILE + INKFORGE_PROVIDERS_FILE 均指向 tmp（测毕恢复）。
 */

let tmpDir: string;
let savedConfigFile: string | undefined;
let savedProvidersFile: string | undefined;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-pf-'));
  savedConfigFile = process.env.INKFORGE_CONFIG_FILE;
  savedProvidersFile = process.env.INKFORGE_PROVIDERS_FILE;
  process.env.INKFORGE_CONFIG_FILE = path.join(tmpDir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(tmpDir, 'providers.json');
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  if (savedConfigFile === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedConfigFile;
  if (savedProvidersFile === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedProvidersFile;
});

const ENV_FULL = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata-key',
  STRATA_MODEL: 'iq3_xxs',
  INKFORGE_CLOUD_BASE_URL: 'https://api.example.com/v1',
  INKFORGE_CLOUD_API_KEY: 'sk-cloud',
  INKFORGE_CLOUD_MODEL: 'cloud-model',
};

function writeLegacyConfig(obj: Record<string, string>): void {
  fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify(obj), 'utf8');
}

/** 逐字段比较两份迁移产物（id 为 randomUUID 每次不同，先归一为占位再深比较）。 */
function normalizeIds(f: ProvidersFile): unknown {
  const map = new Map<string, string>();
  f.profiles.forEach((p, i) => map.set(p.id, `<id-${i}>`));
  return {
    ...f,
    profiles: f.profiles.map((p) => ({ ...p, id: map.get(p.id) })),
    roles: { ...f.roles, defaultProfileId: map.get(f.roles.defaultProfileId) ?? f.roles.defaultProfileId },
  };
}

describe('providers-file 迁移', () => {
  it('用例 2 迁移·正常双槽：config.json 六键齐 → 2 profile、default=local、configVersion=1；旧 config.json 只读不写（内容+mtime 不变）', () => {
    writeLegacyConfig(ENV_FULL);
    const cfgPath = process.env.INKFORGE_CONFIG_FILE!;
    const before = fs.readFileSync(cfgPath, 'utf8');
    const mtimeBefore = fs.statSync(cfgPath).mtimeMs;

    const out = migrateLegacyToProviders({});

    expect(out.migrated).toBe(true);
    expect(out.placeholderSkipped).toBe(false);
    expect(out.writeError).toBeUndefined();
    expect(out.file.configVersion).toBe(1);
    expect(out.file.schemaVersion).toBe(1);
    expect(out.file.profiles).toHaveLength(2);
    const [local, cloud] = out.file.profiles;
    expect(local.id).toMatch(/^p_[0-9a-f-]{36}$/);
    expect(local.presetId).toBe('strata');
    expect(local.label).toBe('Strata（迁移）');
    expect(local.protocol).toBe('anthropic');
    expect(local.baseUrl).toBe('http://127.0.0.1:47831/v1');
    expect(local.keyRef).toBe('strata-key');
    expect(local.model).toBe('iq3_xxs');
    expect(local.overrides).toEqual({ contextWindow: 524288, maxOutput: 8192 });
    expect(cloud.baseUrl).toBe('https://api.example.com/v1');
    expect(cloud.keyRef).toBe('sk-cloud');
    expect(cloud.model).toBe('cloud-model');
    expect(cloud.overrides).toEqual({ contextWindow: 200000, maxOutput: 8192 });
    expect(out.file.roles.defaultProfileId).toBe(local.id);
    expect(out.file.roles.overrides).toBeUndefined();
    // 落盘成功且旧 config.json 只读不写
    expect(fs.existsSync(process.env.INKFORGE_PROVIDERS_FILE!)).toBe(true);
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(before);
    expect(fs.statSync(cfgPath).mtimeMs).toBe(mtimeBefore);
  });

  it('用例 3 迁移·幂等：第二次 migrate migrated=false 且 file 深相等', () => {
    writeLegacyConfig(ENV_FULL);
    const first = migrateLegacyToProviders({});
    expect(first.migrated).toBe(true);
    const second = migrateLegacyToProviders({});
    expect(second.migrated).toBe(false);
    expect(second.file).toEqual(first.file);
    expect(second.placeholderSkipped).toBe(false);
  });

  it('用例 4 夹具①env-only：config.json 缺失 + env STRATA_* → env 兜底产 profile（C1）', () => {
    // config.json 不写（缺失）
    const out = migrateLegacyToProviders({
      STRATA_BASE_URL: 'http://env-only:1/v1',
      STRATA_API_KEY: 'env-key',
      STRATA_MODEL: 'env-model',
    });
    expect(out.migrated).toBe(true);
    expect(out.file.profiles).toHaveLength(1);
    expect(out.file.profiles[0].baseUrl).toBe('http://env-only:1/v1');
    expect(out.file.profiles[0].keyRef).toBe('env-key');
    expect(out.file.profiles[0].model).toBe('env-model');
  });

  it('用例 5 夹具②cloud 部分填写：仅 INKFORGE_CLOUD_BASE_URL → 只产本地 profile', () => {
    const out = migrateLegacyToProviders({
      STRATA_BASE_URL: 'http://s:1/v1',
      STRATA_API_KEY: 'k',
      STRATA_MODEL: 'm',
      INKFORGE_CLOUD_BASE_URL: 'https://partial.example.com/v1',
    });
    expect(out.file.profiles).toHaveLength(1);
    expect(out.file.profiles[0].presetId).toBe('strata');
    expect(out.file.roles.defaultProfileId).toBe(out.file.profiles[0].id);
  });

  it('用例 6 夹具③首装占位：127.0.0.1:1 + placeholder + mock + INKFORGE_MOCK=1 → placeholderSkipped=true 且 profiles=[]', () => {
    const out = migrateLegacyToProviders({
      STRATA_BASE_URL: 'http://127.0.0.1:1',
      STRATA_API_KEY: 'placeholder',
      STRATA_MODEL: 'mock',
      INKFORGE_MOCK: '1',
    });
    expect(out.placeholderSkipped).toBe(true);
    expect(out.migrated).toBe(true);
    expect(out.file.profiles).toEqual([]);
    expect(out.file.roles.defaultProfileId).toBe('');
    // INKFORGE_MOCK=1 下仍可 mock 演示的判定不在迁移层（loadConfig.mock 沿用 env），此处仅钉 profiles 空
  });

  it('用例 7 夹具④目标不可写：providers 路径以普通文件为父（Windows chmod 语义弱的手法替代）→ writeError 非空、file 仍返回、进程不抛', () => {
    // Windows 下 chmod 0o444 不产生真实不可写语义（ACL 决定），故用「父路径是普通文件」构造不可写：
    // mkdirSync(<普通文件>/x) 与写盘均恒失败（ENOTDIR/EEXIST），跨平台确定成立。
    const blocker = path.join(tmpDir, 'not-a-dir');
    fs.writeFileSync(blocker, 'I am a file');
    process.env.INKFORGE_PROVIDERS_FILE = path.join(blocker, 'providers.json');
    let out: ReturnType<typeof migrateLegacyToProviders>;
    expect(() => {
      out = migrateLegacyToProviders(ENV_FULL);
    }).not.toThrow();
    expect(out!.writeError).toBeTruthy();
    expect(out!.migrated).toBe(true);
    expect(out!.file.profiles).toHaveLength(2); // 内存态 file 仍返回（不阻断启动）
    expect(fs.existsSync(process.env.INKFORGE_PROVIDERS_FILE!)).toBe(false);
  });

  it('用例 8 回滚演练：迁移后删除 providers.json → 重跑迁移产物（id 归一后）逐字段相等；config.json 始终未被写', () => {
    writeLegacyConfig(ENV_FULL);
    const cfgPath = process.env.INKFORGE_CONFIG_FILE!;
    const before = fs.readFileSync(cfgPath, 'utf8');
    const mtimeBefore = fs.statSync(cfgPath).mtimeMs;

    const first = migrateLegacyToProviders({});
    expect(first.migrated).toBe(true);
    // 回滚 = 删新文件（旧 config.json 未动）
    fs.unlinkSync(process.env.INKFORGE_PROVIDERS_FILE!);
    const rerun = migrateLegacyToProviders({});
    expect(rerun.migrated).toBe(true);
    expect(normalizeIds(rerun.file)).toEqual(normalizeIds(first.file));
    // 旧 config.json 全程未被写
    expect(fs.readFileSync(cfgPath, 'utf8')).toBe(before);
    expect(fs.statSync(cfgPath).mtimeMs).toBe(mtimeBefore);
  });
});

describe('providers-file 读写/校验', () => {
  it('readProvidersFile：缺失 / JSON 非法 / 校验失败 → null（不抛）', () => {
    expect(readProvidersFile()).toBeNull(); // 缺失
    fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, '{not json');
    expect(readProvidersFile()).toBeNull(); // JSON 非法
    fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, JSON.stringify({ schemaVersion: 2 }));
    expect(readProvidersFile()).toBeNull(); // schema 不符
  });

  it('writeProvidersFileAtomic + readProvidersFile 往返一致', () => {
    const f = emptyProvidersFile();
    writeProvidersFileAtomic(f);
    expect(readProvidersFile()).toEqual(f);
  });

  it('用例 11 校验抛错：defaultProfileId 指向不存在 id → ProvidersValidationError；overrides.profileId 不存在 → ProvidersValidationError', () => {
    const base = emptyProvidersFile();
    base.profiles.push({
      id: 'p_aaa',
      presetId: 'strata',
      label: 'L',
      protocol: 'anthropic',
      baseUrl: 'http://x',
      keyRef: 'k',
      model: 'm',
    });
    // default 指向空文件合法（零 profile 占位），指向不存在 id 非法
    const badDefault = { ...base, roles: { defaultProfileId: 'p_missing' } };
    expect(() => validateProvidersFile(badDefault)).toThrowError(ProvidersValidationError);
    const badRef: ProvidersFile = {
      ...base,
      roles: { defaultProfileId: 'p_aaa', overrides: { qc: { profileId: 'p_ghost' } } },
    };
    expect(() => validateProvidersFile(badRef)).toThrowError(ProvidersValidationError);
    expect(() => validateProvidersFile(base)).not.toThrow();
    expect(() => validateProvidersFile(emptyProvidersFile())).not.toThrow(); // default='' = 零 profile 占位合法
  });

  it('thinking 字段校验（2026-12-10 owner 拍板①）：on/off 通过、缺省通过（旧文件零迁移）、非法值抛错', () => {
    const mk = (thinking?: unknown) => {
      const base = emptyProvidersFile();
      base.profiles.push({
        id: 'p_aaa',
        label: 'L',
        protocol: 'anthropic',
        baseUrl: 'http://x',
        keyRef: 'k',
        model: 'm',
        ...(thinking !== undefined ? { thinking: thinking as 'on' | 'off' } : {}),
      });
      return base;
    };
    expect(() => validateProvidersFile(mk('on'))).not.toThrow();
    expect(() => validateProvidersFile(mk('off'))).not.toThrow();
    expect(() => validateProvidersFile(mk())).not.toThrow(); // 缺省=跟随端点默认
    expect(() => validateProvidersFile(mk('maybe'))).toThrowError(ProvidersValidationError);
    expect(() => validateProvidersFile(mk(true))).toThrowError(ProvidersValidationError);
  });

  it('用例 13 同目录断言：providersFilePath() 默认落 configFilePath() 同目录（unset 两 env 后比较默认值）', () => {
    const savedC = process.env.INKFORGE_CONFIG_FILE;
    const savedP = process.env.INKFORGE_PROVIDERS_FILE;
    delete process.env.INKFORGE_CONFIG_FILE;
    delete process.env.INKFORGE_PROVIDERS_FILE;
    try {
      expect(path.dirname(providersFilePath())).toBe(path.dirname(configFilePath()));
    } finally {
      if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
      else process.env.INKFORGE_CONFIG_FILE = savedC;
      if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
      else process.env.INKFORGE_PROVIDERS_FILE = savedP;
    }
  });

  // —— 卡 S4-P：跨协议 Q3 钉测（校验逻辑零改动，仅钉行为；Q3 protocol 无关）——
  /** 双 profile 夹具：A=anthropic、B=openai，model 各异。 */
  const twoProfiles = (baseA: string, baseB: string, modelA = 'm-a', modelB = 'm-b'): ProvidersFile => {
    const f = emptyProvidersFile();
    f.profiles.push(
      { id: 'p_a', presetId: 'strata', label: 'A', protocol: 'anthropic', baseUrl: baseA, keyRef: 'k', model: modelA },
      { id: 'p_b', presetId: 'openai-compatible', label: 'B', protocol: 'openai', baseUrl: baseB, keyRef: 'k', model: modelB },
    );
    f.roles = {
      defaultProfileId: 'p_a',
      overrides: { qc: { profileId: 'p_b' } },
    };
    return f;
  };

  it('S4-P 钉测①：跨协议（anthropic+openai）同 baseUrl 不同 model → mutate 返回违规串', () => {
    writeProvidersFileAtomic(twoProfiles('http://127.0.0.1:1234/v0', 'http://127.0.0.1:1234/v0'));
    const out = mutateProvidersFile((f) => ({ ...f }));
    expect(typeof out).toBe('string');
    expect(out as string).toContain('多个模型');
  });

  it('S4-P 钉测②：跨协议同 baseUrl 同 model → 写入成功、configVersion+1', () => {
    writeProvidersFileAtomic(twoProfiles('http://127.0.0.1:1234/v0', 'http://127.0.0.1:1234/v0', 'same-model', 'same-model'));
    const out = mutateProvidersFile((f) => ({ ...f }));
    expect(typeof out).not.toBe('string');
    const written = out as ProvidersFile;
    expect(written.configVersion).toBe(2);
    expect(readProvidersFile()!.configVersion).toBe(2);
  });

  it('S4-P 钉测③：baseUrl 尾斜杠差异（/v1 vs /v1/）归一化后拦截', () => {
    writeProvidersFileAtomic(twoProfiles('http://x/v1', 'http://x/v1/'));
    const out = mutateProvidersFile((f) => ({ ...f }));
    expect(typeof out).toBe('string');
    expect(out as string).toContain('多个模型');
  });
});

// —— B2-02a：读路径解密（keyState + R8 + 内存明文不变量；卡面=唯一真值源）——
describe('providers-file 读路径解密（B2-02a）', () => {
  const PREFIX = 'dpapi:v1:';
  const b64Ref = (content: string): string => PREFIX + Buffer.from(content, 'utf8').toString('base64');

  /** 透明假 FFI（恒等映射）：密文即 base64(明文)——跨平台确定语义，不触真 DPAPI。 */
  const transparentFfi = (): DpapiFfi => ({
    protect: (plain) => ({ ok: true, data: plain }),
    unprotect: (cipher) => ({ ok: true, data: cipher }),
  });

  /** 临时改写 process.platform（decryptKey 平台门在调用期读取；dpapi.test.ts 同手法）。 */
  function withPlatform<T>(platform: string, fn: () => T): T {
    const desc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: platform, configurable: true, writable: true });
    try {
      return fn();
    } finally {
      if (desc) Object.defineProperty(process, 'platform', desc);
    }
  }

  /** 双 profile 夹具：p_a=磁盘密文 / p_b=明文透传；default=p_a；baseUrl 各异避 Q3。 */
  function writeCipherFile(diskA: string, diskB = 'sk-plain-legacy'): ProvidersFile {
    const f = emptyProvidersFile();
    f.profiles.push(
      { id: 'p_a', label: 'A', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', keyRef: diskA, model: 'm-a' },
      { id: 'p_b', label: 'B', protocol: 'openai', baseUrl: 'http://127.0.0.1:8/v1', keyRef: diskB, model: 'm-b' },
    );
    f.roles.defaultProfileId = 'p_a';
    // 主审裁断（B2-02b）：读路径夹具直写磁盘字节——02b 起无参写=全明文加密，公共写器不再是放置明文夹具的通道；
    // 本夹具语义=精确控制磁盘串（读路径钉测），断言与调用点零改动。
    fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, JSON.stringify(f, null, 2));
    return f;
  }

  afterEach(() => {
    injectDpapiFfiForTest(null);
  });

  it('B2-02a 红例：dpapi:v1: 密文读 → 内存 keyRef=明文，磁盘原串字节+mtime 不变', () => {
    const cipher = b64Ref('sk-test-1');
    writeCipherFile(cipher);
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const diskBefore = fs.readFileSync(p, 'utf8');
    const mtimeBefore = fs.statSync(p).mtimeMs;

    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const f = readProvidersFile();
      expect(f).not.toBeNull();
      expect(f!.profiles[0].keyRef).toBe('sk-test-1');
    });

    // 本卡不写盘：字节+mtime 零变化
    expect(fs.readFileSync(p, 'utf8')).toBe(diskBefore);
    expect(fs.statSync(p).mtimeMs).toBe(mtimeBefore);
  });

  it('B2-02a: WithKeyState 形状钉测——file/keyErrors/diskKeyRefs 三段，disk=磁盘原串，明文 ok:true 透传', () => {
    const cipher = b64Ref('sk-state-1');
    writeCipherFile(cipher);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const s = readProvidersFileWithKeyState();
      expect(Object.keys(s).sort()).toEqual(['diskKeyRefs', 'file', 'keyErrors']);
      expect(s.keyErrors).toEqual({});
      expect(s.file.schemaVersion).toBe(1);
      expect(s.file.configVersion).toBe(1);
      expect(s.diskKeyRefs.p_a).toEqual({ disk: cipher, plain: 'sk-state-1', ok: true });
      expect(s.diskKeyRefs.p_b).toEqual({ disk: 'sk-plain-legacy', plain: 'sk-plain-legacy', ok: true });
      expect(s.file.profiles.map((pr) => pr.keyRef)).toEqual(['sk-state-1', 'sk-plain-legacy']);
    });
  });

  it('B2-02a: 解密失败降级——内存 keyRef=""、R8 mismatch 文案、零 key 子串、其余 profile 隔离', () => {
    // markFfi：哨兵往返成功（自检过 → 分类=mismatch），外来密文 unprotect 失败（code 13）
    const MARK = Buffer.from('MARK');
    const markFfi = (): DpapiFfi => ({
      protect: (plain) => ({ ok: true, data: Buffer.concat([MARK, plain]) }),
      unprotect: (data) =>
        data.subarray(0, 4).equals(MARK) ? { ok: true, data: data.subarray(4) } : { ok: false, code: 13 },
    });
    const foreignCipher = b64Ref('foreign-secret-material');
    const okCipher = PREFIX + Buffer.concat([MARK, Buffer.from('sk-ok-2', 'utf8')]).toString('base64');
    writeCipherFile(foreignCipher, okCipher);

    withPlatform('win32', () => {
      injectDpapiFfiForTest(markFfi);
      const s = readProvidersFileWithKeyState();
      // p_a 解密失败 → D-5 降级：内存 ''+R8 文案+磁盘原串留证
      expect(s.file.profiles[0].keyRef).toBe('');
      expect(s.keyErrors.p_a).toBe('加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key');
      expect(s.diskKeyRefs.p_a).toEqual({ disk: foreignCipher, plain: '', ok: false });
      // p_b 隔离不受影响（另一枚密文照常解密）
      expect(s.file.profiles[1].keyRef).toBe('sk-ok-2');
      expect(s.keyErrors.p_b).toBeUndefined();
      expect(s.diskKeyRefs.p_b).toEqual({ disk: okCipher, plain: 'sk-ok-2', ok: true });
      // 约束：keyErrors 零 key 子串
      for (const reason of Object.values(s.keyErrors)) {
        expect(reason).not.toContain('foreign-secret-material');
        expect(reason).not.toContain('sk-ok-2');
        expect(reason).not.toContain(foreignCipher);
      }
      // 包装形状：解密失败文件仍可整体读（非 null），其余字段保全
      const f = readProvidersFile();
      expect(f).not.toBeNull();
      expect(f!.profiles[0].keyRef).toBe('');
      expect(f!.profiles[1].keyRef).toBe('sk-ok-2');
      expect(f!.schemaVersion).toBe(1);
      expect(f!.roles.defaultProfileId).toBe('p_a');
    });
  });

  it('B2-02a: R8 不可达分支——自检往返即失败 → 系统层文案', () => {
    const failAll = (): DpapiFfi => ({
      protect: () => ({ ok: false, code: 87 }),
      unprotect: () => ({ ok: false, code: 87 }),
    });
    const cipher = b64Ref('whatever');
    writeCipherFile(cipher);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(failAll);
      const s = readProvidersFileWithKeyState();
      expect(s.keyErrors.p_a).toBe('DPAPI 不可达（系统层），请重启应用或联系支持');
      expect(s.file.profiles[0].keyRef).toBe('');
      expect(s.diskKeyRefs.p_a).toEqual({ disk: cipher, plain: '', ok: false });
      expect(Object.values(s.keyErrors).every((r) => !r.includes('whatever'))).toBe(true);
    });
  });

  it('B2-02a: 非前缀明文透传（v1 惰性未迁）——零触解密路径（tripwire 不炸）', () => {
    writeCipherFile('sk-v1-legacy');
    // tripwire：明文若误入解密路径，loader 抛错立炸
    injectDpapiFfiForTest(() => {
      throw new Error('tripwire: 明文不得进入解密路径');
    });
    const s = readProvidersFileWithKeyState();
    expect(s.file.profiles[0].keyRef).toBe('sk-v1-legacy');
    expect(s.diskKeyRefs.p_a).toEqual({ disk: 'sk-v1-legacy', plain: 'sk-v1-legacy', ok: true });
    expect(s.keyErrors).toEqual({});
    const f = readProvidersFile();
    expect(f!.profiles[0].keyRef).toBe('sk-v1-legacy');
  });

  it('B2-02a: Detailed 三态与 WithKeyState 占位——ok/missing/invalid 各钉一例', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    // ok：写入即可读回
    const f0 = emptyProvidersFile();
    writeProvidersFileAtomic(f0);
    const ok = readProvidersFileDetailed();
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') expect(ok.file).toEqual(f0);
    // missing：ENOENT → 唯一可触发迁移的态
    fs.unlinkSync(p);
    expect(readProvidersFileDetailed()).toEqual({ kind: 'missing' });
    expect(readProvidersFile()).toBeNull();
    const sMissing = readProvidersFileWithKeyState();
    expect(sMissing.file).toEqual(emptyProvidersFile());
    expect(sMissing.keyErrors).toEqual({});
    expect(sMissing.diskKeyRefs).toEqual({});
    // invalid ①：JSON 非法
    fs.writeFileSync(p, '{not json');
    const invJson = readProvidersFileDetailed();
    expect(invJson.kind).toBe('invalid');
    if (invJson.kind === 'invalid') expect(invJson.reason).toContain('JSON 非法');
    expect(readProvidersFile()).toBeNull();
    // invalid ②：schema 不符（schemaVersion literal(1) 零触碰的判定面）
    fs.writeFileSync(p, JSON.stringify({ schemaVersion: 2 }));
    expect(readProvidersFileDetailed().kind).toBe('invalid');
    // invalid ③：引用完整性失败（悬空 defaultProfileId）
    const dangling = emptyProvidersFile();
    dangling.roles.defaultProfileId = 'p_ghost';
    fs.writeFileSync(p, JSON.stringify(dangling));
    expect(readProvidersFileDetailed().kind).toBe('invalid');
  });

  it('B2-02a: loadHotReload 钉测①——有效密文热更：changed 照常、invalid 空、内存明文', () => {
    const current = emptyProvidersFile();
    const next = emptyProvidersFile();
    next.configVersion = 2;
    next.profiles.push({ id: 'p_h', label: 'H', protocol: 'openai', baseUrl: 'http://127.0.0.1:7/v1', keyRef: b64Ref('sk-hot-1'), model: 'm-h' });
    next.roles.defaultProfileId = 'p_h';
    writeProvidersFileAtomic(next);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const out = loadHotReload(current);
      expect(out.changed).toBe(true);
      expect(out.invalid).toBeUndefined();
      expect(out.file.profiles[0].keyRef).toBe('sk-hot-1');
    });
  });

  it('B2-02a: loadHotReload 钉测②——解密失败文件：changed 按 configVersion 照常、invalid 空（D-5）、同版本零改动', () => {
    const current = emptyProvidersFile();
    const failAll = (): DpapiFfi => ({
      protect: () => ({ ok: false, code: 87 }),
      unprotect: () => ({ ok: false, code: 87 }),
    });
    const next = emptyProvidersFile();
    next.configVersion = 2;
    next.profiles.push({ id: 'p_h', label: 'H', protocol: 'openai', baseUrl: 'http://127.0.0.1:7/v1', keyRef: b64Ref('junk'), model: 'm-h' });
    next.roles.defaultProfileId = 'p_h';
    writeProvidersFileAtomic(next);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(failAll);
      const out = loadHotReload(current);
      expect(out.changed).toBe(true);
      expect(out.invalid).toBeUndefined();
      expect(out.file.profiles[0].keyRef).toBe('');
      // 同 configVersion → changed=false（零改动预期）
      const out2 = loadHotReload(out.file);
      expect(out2.changed).toBe(false);
    });
  });
});

// —— B2-02b：写路径加密（四分支+R5 写后复核+D-4-A ENOENT-only 迁移+R3/R4 启动重写；卡面=唯一真值源）——
describe('providers-file 写路径 encryption (B2-02b)', () => {
  const PREFIX = 'dpapi:v1:';
  const b64Ref = (content: string): string => PREFIX + Buffer.from(content, 'utf8').toString('base64');

  /** 透明假 FFI（恒等映射）：密文即 base64(明文)——跨平台确定语义，不触真 DPAPI。 */
  const transparentFfi = (): DpapiFfi => ({
    protect: (plain) => ({ ok: true, data: plain }),
    unprotect: (cipher) => ({ ok: true, data: cipher }),
  });

  /** 临时改写 process.platform（加解密平台门在调用期读取；02a/dpapi.test.ts 同手法）。 */
  function withPlatform<T>(platform: string, fn: () => T): T {
    const desc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: platform, configurable: true, writable: true });
    try {
      return fn();
    } finally {
      if (desc) Object.defineProperty(process, 'platform', desc);
    }
  }

  /** 绕过写路径的夹具：手写 JSON 精确控制磁盘字节（序列化格式与 writeProvidersFileAtomic 一致）。 */
  function writeRawFile(file: ProvidersFile): void {
    fs.writeFileSync(process.env.INKFORGE_PROVIDERS_FILE!, JSON.stringify(file, null, 2));
  }

  /** 双 profile 夹具：p_a 磁盘密文 / p_b 明文透传；default=p_a；baseUrl 各异避 Q3。 */
  function rawFileWith(cipherA: string, keyB = 'sk-plain-legacy'): ProvidersFile {
    const f = emptyProvidersFile();
    f.profiles.push(
      { id: 'p_a', label: 'A', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', keyRef: cipherA, model: 'm-a' },
      { id: 'p_b', label: 'B', protocol: 'openai', baseUrl: 'http://127.0.0.1:8/v1', keyRef: keyB, model: 'm-b' },
    );
    f.roles.defaultProfileId = 'p_a';
    return f;
  }

  afterEach(() => {
    injectDpapiFfiForTest(null);
  });

  it('B2-02b 红例：D-4-B mutate 仅改 label → 磁盘 keyRef 逐字节=原串，全文件行 diff 仅 label+configVersion 两处', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const cipher = b64Ref('sk-test');
    writeRawFile(rawFileWith(cipher));
    const rawBefore = fs.readFileSync(p, 'utf8');

    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const out = mutateProvidersFile((f) => ({
        ...f,
        profiles: f.profiles.map((pr) => ({ ...pr, label: pr.id === 'p_a' ? 'A2' : pr.label })),
      }));
      expect(typeof out).not.toBe('string');
    });

    const rawAfter = fs.readFileSync(p, 'utf8');
    const after = JSON.parse(rawAfter);
    // 磁盘 keyRef 逐字节=原串（分支①贯穿）
    expect(after.profiles[0].keyRef).toBe(cipher);
    // 全文件行 diff：仅 label 与 configVersion 两行
    const beforeLines = rawBefore.split('\n');
    const afterLines = rawAfter.split('\n');
    expect(afterLines.length).toBe(beforeLines.length);
    const diffs: string[] = [];
    for (let i = 0; i < beforeLines.length; i++) {
      if (beforeLines[i] !== afterLines[i]) diffs.push(`${i}: ${beforeLines[i].trim()} -> ${afterLines[i].trim()}`);
    }
    expect(diffs.length).toBe(2);
    expect(diffs.some((d) => d.includes('configVersion'))).toBe(true);
    expect(diffs.some((d) => d.includes('label'))).toBe(true);
  });

  it('B2-02b: 分支② 不可解密密文+内存空 → 原串贯穿（不可解密密文上清除=无操作）', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const foreign = b64Ref('foreign-material');
    writeRawFile(rawFileWith(foreign));
    const failFfi = (): DpapiFfi => ({
      protect: () => ({ ok: false, code: 87 }),
      unprotect: () => ({ ok: false, code: 13 }),
    });
    withPlatform('win32', () => {
      injectDpapiFfiForTest(failFfi);
      const out = mutateProvidersFile((f) => ({
        ...f,
        profiles: f.profiles.map((pr) => ({ ...pr, label: pr.id === 'p_a' ? 'A2' : pr.label })),
      }));
      expect(typeof out).not.toBe('string');
      // D-5 降级：内存 keyRef=''（不可解密），落盘原串照旧
      expect((out as ProvidersFile).profiles[0].keyRef).toBe('');
    });
    const after = JSON.parse(fs.readFileSync(p, 'utf8'));
    expect(after.profiles[0].keyRef).toBe(foreign); // 分支②：原串贯穿逐字节
    expect(after.profiles[1].keyRef).toBe('sk-plain-legacy');
    expect(after.profiles[0].label).toBe('A2');
    expect(after.configVersion).toBe(2);
  });

  it('B2-02b: 分支③a 真换 → 新密文可解负新值（≠原密文）；明文 profile 原串贯穿', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const oldCipher = b64Ref('sk-old');
    writeRawFile(rawFileWith(oldCipher));
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const out = mutateProvidersFile((f) => ({
        ...f,
        profiles: f.profiles.map((pr) => (pr.id === 'p_a' ? { ...pr, keyRef: 'sk-new' } : pr)),
      }));
      expect(typeof out).not.toBe('string');
    });
    const after = JSON.parse(fs.readFileSync(p, 'utf8'));
    // ③a 真换：新密文 ≠ 原密文，可解出新值
    expect(after.profiles[0].keyRef).not.toBe(oldCipher);
    expect(after.profiles[0].keyRef.startsWith(PREFIX)).toBe(true);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const dec = decryptKey(after.profiles[0].keyRef);
      expect(dec.ok).toBe(true);
      if (dec.ok) expect(dec.plain).toBe('sk-new');
    });
    // ① 明文 profile 原串贯穿（逐字节不变）
    expect(after.profiles[1].keyRef).toBe('sk-plain-legacy');
  });

  it('B2-02b: 分支③b 真清 → 落盘空串', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    writeRawFile(rawFileWith(b64Ref('sk-old')));
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const out = mutateProvidersFile((f) => ({
        ...f,
        profiles: f.profiles.map((pr) => (pr.id === 'p_a' ? { ...pr, keyRef: '' } : pr)),
      }));
      expect(typeof out).not.toBe('string');
      expect((out as ProvidersFile).profiles[0].keyRef).toBe('');
    });
    const after = JSON.parse(fs.readFileSync(p, 'utf8'));
    expect(after.profiles[0].keyRef).toBe(''); // ③b：真清落空（''=「未配置 key」合法语义）
  });

  it('B2-02b: 分支④ 无参写——明文加密/空照旧/已前缀原样贯穿（幂等守卫防双重加密）', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const f = emptyProvidersFile();
    f.profiles.push(
      { id: 'p_new', label: 'N', protocol: 'openai', baseUrl: 'http://127.0.0.1:6/v1', keyRef: 'sk-plain-new', model: 'm-n' },
      { id: 'p_blank', label: 'E', protocol: 'openai', baseUrl: 'http://127.0.0.1:5/v1', keyRef: '', model: 'm-e' },
      { id: 'p_pref', label: 'P', protocol: 'openai', baseUrl: 'http://127.0.0.1:4/v1', keyRef: b64Ref('sk-prefixed'), model: 'm-p' },
    );
    f.roles.defaultProfileId = 'p_new';
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      writeProvidersFileAtomic(f); // 无 diskKeyRefs = 分支④（新建/迁移构造语义）
    });
    const raw = fs.readFileSync(p, 'utf8');
    const after = JSON.parse(raw);
    expect(after.profiles[0].keyRef.startsWith(PREFIX)).toBe(true); // 明文 → 加密
    expect(after.profiles[1].keyRef).toBe(''); // 空 → 空
    expect(after.profiles[2].keyRef).toBe(b64Ref('sk-prefixed')); // 已前缀 → 原样贯穿（不双重加密）
    // 禁明文导出通道：全文零明文 key 子串
    expect(raw).not.toContain('sk-plain-new');
    // 往返：读路径解密回明文
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const rd = readProvidersFile()!;
      expect(rd.profiles[0].keyRef).toBe('sk-plain-new');
      expect(rd.profiles[1].keyRef).toBe('');
      expect(rd.profiles[2].keyRef).toBe('sk-prefixed');
    });
  });

  it('B2-02b: R5 坏密文中止——throw+tmp 删除+原文件字节不变+消息零 key 子串；mutate 返回错误串', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    writeRawFile(rawFileWith(b64Ref('sk-old')));
    const diskBefore = fs.readFileSync(p, 'utf8');
    // trapFfi：读路径可解（只认 sk-old），加密产物必复核失败（protect  prepend TRAP 垃圾头）
    const trapFfi = (): DpapiFfi => ({
      protect: (plain) => ({ ok: true, data: Buffer.concat([Buffer.from('TRAP'), plain]) }),
      unprotect: (data) => (data.equals(Buffer.from('sk-old')) ? { ok: true, data } : { ok: false, code: 13 }),
    });
    // 直写：加密「成功」但 R5 复核不符 → throw + tmp 删除 + 原文件字节无损
    const next = emptyProvidersFile();
    next.profiles.push({ id: 'p_x', label: 'X', protocol: 'openai', baseUrl: 'http://127.0.0.1:3/v1', keyRef: 'sk-rotated', model: 'm-x' });
    next.roles.defaultProfileId = 'p_x';
    withPlatform('win32', () => {
      injectDpapiFfiForTest(trapFfi);
      let msg = '';
      try {
        writeProvidersFileAtomic(next);
      } catch (e) {
        msg = e instanceof Error ? e.message : String(e);
      }
      expect(msg).toContain('R5 写后复核失败');
      expect(msg).not.toContain('sk-rotated'); // 零 key 子串
      expect(fs.existsSync(`${p}.tmp`)).toBe(false);
    });
    expect(fs.readFileSync(p, 'utf8')).toBe(diskBefore);
    // mutate 语义：返回错误串（端点 400 语义既有），原文件字节不变
    withPlatform('win32', () => {
      injectDpapiFfiForTest(trapFfi);
      const out = mutateProvidersFile((f) => ({
        ...f,
        profiles: f.profiles.map((pr) => (pr.id === 'p_a' ? { ...pr, keyRef: 'sk-rotated' } : pr)),
      }));
      expect(typeof out).toBe('string');
      expect(out as string).toContain('R5 写后复核失败');
      expect(fs.existsSync(`${p}.tmp`)).toBe(false);
    });
    expect(fs.readFileSync(p, 'utf8')).toBe(diskBefore);
  });

  it('B2-02b: D-4-A invalid 手写坏 JSON → 改名留证不覆写，内存空文件态', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const bad = '{"schemaVersion": 1, "profiles": [truncated';
    fs.writeFileSync(p, bad);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // env 有值：若 invalid 被误走迁移路径会产出 profile → 断言 catches
      const out = migrateLegacyToProviders({ STRATA_BASE_URL: 'http://env:1/v1', STRATA_API_KEY: 'env-k', STRATA_MODEL: 'env-m' });
      expect(out.migrated).toBe(false);
      expect(out.corruptedRenamed).toBe(true);
      expect(out.writeError).toBeUndefined();
      expect(out.file).toEqual(emptyProvidersFile()); // 内存空文件态（env 有值也不迁移）
      expect(fs.existsSync(p)).toBe(false); // 不覆写
      const names = fs.readdirSync(tmpDir).filter((n) => n.startsWith('providers.json.corrupted-'));
      expect(names).toHaveLength(1);
      expect(names[0]).toMatch(/^providers\.json\.corrupted-\d+$/);
      expect(fs.readFileSync(path.join(tmpDir, names[0]), 'utf8')).toBe(bad); // 留证字节一致
      expect(errSpy).toHaveBeenCalledTimes(1);
    } finally {
      errSpy.mockRestore();
    }
  });

  it('B2-02b: D-4-A 改名失败（仍被占用）→ 不改名不写、内存态启动+留痕', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const bad = '{bad';
    fs.writeFileSync(p, bad);
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EPERM: file in use'), { code: 'EPERM' });
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const out = migrateLegacyToProviders({});
      expect(out.migrated).toBe(false);
      expect(out.corruptedRenamed).toBeUndefined(); // 改名未遂
      expect(out.file).toEqual(emptyProvidersFile());
      expect(fs.readFileSync(p, 'utf8')).toBe(bad); // 原文件未动（不改名不写）
      expect(fs.readdirSync(tmpDir).filter((n) => n.startsWith('providers.json.corrupted-'))).toHaveLength(0);
      expect(errSpy).toHaveBeenCalledTimes(2); // invalid 留痕 + 改名失败留痕
    } finally {
      renameSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('B2-02b: D-4-A 非 ENOENT 读失败（EACCES）→ 不写盘：不覆写不迁移，内存态启动', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const good = JSON.stringify(emptyProvidersFile(), null, 2);
    fs.writeFileSync(p, good);
    const realRead = fs.readFileSync;
    const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation(
      ((target: unknown, ...rest: unknown[]) => {
        if (String(target) === p) {
          throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
        }
        return (realRead as unknown as (...args: unknown[]) => unknown)(target, ...rest);
      }) as unknown as typeof fs.readFileSync,
    );
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: still occupied'), { code: 'EBUSY' });
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      // env 有值：若 EACCES 被误当 missing 会触发迁移（migrated=true）→ 断言 catches
      const out = migrateLegacyToProviders({ STRATA_BASE_URL: 'http://env:1/v1', STRATA_API_KEY: 'env-k', STRATA_MODEL: 'env-m' });
      expect(out.migrated).toBe(false);
      expect(out.corruptedRenamed).toBeUndefined();
      expect(out.file).toEqual(emptyProvidersFile());
      readSpy.mockRestore();
      renameSpy.mockRestore();
      expect(fs.readFileSync(p, 'utf8')).toBe(good); // 原文件未动：不覆写不迁移不改名
      expect(fs.readdirSync(tmpDir).filter((n) => n.startsWith('providers.json.corrupted-'))).toHaveLength(0);
      errSpy.mockRestore();
    } finally {
      readSpy.mockRestore();
      renameSpy.mockRestore();
      errSpy.mockRestore();
    }
  });

  it('B2-02b: R3 启动重写——v1 明文 → 全前缀+重跑字节零变化+missing/invalid no-op', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const f = emptyProvidersFile();
    f.profiles.push(
      { id: 'p_v1', label: 'V1', protocol: 'openai', baseUrl: 'http://127.0.0.1:3/v1', keyRef: 'sk-legacy-plain', model: 'm-v1' },
      { id: 'p_blank', label: 'BL', protocol: 'openai', baseUrl: 'http://127.0.0.1:2/v1', keyRef: '', model: 'm-bl' },
    );
    f.roles.defaultProfileId = 'p_v1';
    writeRawFile(f);
    expect(fs.readFileSync(p, 'utf8')).toContain('sk-legacy-plain');
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      rewriteProvidersEncryptionAtStartup();
    });
    const bytesV2 = fs.readFileSync(p, 'utf8');
    expect(bytesV2).not.toContain('sk-legacy-plain'); // 禁明文导出通道
    const after = JSON.parse(bytesV2);
    expect(after.profiles[0].keyRef.startsWith(PREFIX)).toBe(true); // 明文 → 加密
    expect(after.profiles[1].keyRef).toBe(''); // 空照旧
    expect(after.configVersion).toBe(1); // 重写不 bump 版本（不触发热载）
    // 往返可解
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const rd = readProvidersFile()!;
      expect(rd.profiles[0].keyRef).toBe('sk-legacy-plain');
    });
    // 重跑幂等：文件字节零变化
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      rewriteProvidersEncryptionAtStartup();
    });
    expect(fs.readFileSync(p, 'utf8')).toBe(bytesV2);
    // missing → no-op 不建文件（迁移归 migrate）
    fs.unlinkSync(p);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      rewriteProvidersEncryptionAtStartup();
    });
    expect(fs.existsSync(p)).toBe(false);
    // invalid → 不动不改名（留证归 migrate）
    fs.writeFileSync(p, '{bad');
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      rewriteProvidersEncryptionAtStartup();
    });
    expect(fs.readFileSync(p, 'utf8')).toBe('{bad');
    expect(fs.readdirSync(tmpDir).filter((n) => n.startsWith('providers.json.corrupted-'))).toHaveLength(0);
  });

  it('B2-02b: R3 启动重写失败——warn 留痕文件不动、无 tmp 残留', () => {
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const f = emptyProvidersFile();
    f.profiles.push({ id: 'p_v1', label: 'V1', protocol: 'openai', baseUrl: 'http://127.0.0.1:3/v1', keyRef: 'sk-legacy-plain', model: 'm-v1' });
    f.roles.defaultProfileId = 'p_v1';
    writeRawFile(f);
    const bytesBefore = fs.readFileSync(p, 'utf8');
    const failFfi = (): DpapiFfi => ({
      protect: () => ({ ok: false, code: 87 }),
      unprotect: () => ({ ok: false, code: 87 }),
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      withPlatform('win32', () => {
        injectDpapiFfiForTest(failFfi);
        rewriteProvidersEncryptionAtStartup(); // encryptKey 硬抛 → rewrite 捕获 → warn
      });
      expect(warnSpy).toHaveBeenCalledTimes(1);
      expect(String(warnSpy.mock.calls[0]?.[0])).toContain('启动加密重写失败');
      expect(fs.readFileSync(p, 'utf8')).toBe(bytesBefore); // 文件不动，下次启动重试
      expect(fs.existsSync(`${p}.tmp`)).toBe(false); // 无 tmp 残留
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('B2-02b: 迁移落盘全前缀+全文零明文 key 子串+可解往返', () => {
    writeLegacyConfig(ENV_FULL);
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const out = migrateLegacyToProviders({});
      expect(out.migrated).toBe(true);
      expect(out.writeError).toBeUndefined();
      expect(out.file.profiles).toHaveLength(2);
    });
    const p = process.env.INKFORGE_PROVIDERS_FILE!;
    const raw = fs.readFileSync(p, 'utf8');
    const after = JSON.parse(raw);
    expect(after.profiles).toHaveLength(2);
    expect(after.profiles[0].keyRef.startsWith(PREFIX)).toBe(true); // 迁移落盘全加密（改法 6）
    expect(after.profiles[1].keyRef.startsWith(PREFIX)).toBe(true);
    // 禁明文导出通道：全文零明文 key 子串
    expect(raw).not.toContain('strata-key');
    expect(raw).not.toContain('sk-cloud');
    // 可解往返（读路径回明文）
    withPlatform('win32', () => {
      injectDpapiFfiForTest(transparentFfi);
      const rd = readProvidersFile()!;
      expect(rd.profiles[0].keyRef).toBe('strata-key');
      expect(rd.profiles[1].keyRef).toBe('sk-cloud');
    });
  });
});
