import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  emptyProvidersFile,
  migrateLegacyToProviders,
  mutateProvidersFile,
  providersFilePath,
  readProvidersFile,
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
