import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { pickProviderForRole, createRoleProvider } from '../../src/llm/factory';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';

const BASE = { STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs' };

/** 用例独立 tmp providers 文件（resolve.test.ts 先例；测毕恢复 env）。 */
function loadConfigWithProviders(file: Omit<ProvidersFile, 'schemaVersion' | 'configVersion'>, env: NodeJS.ProcessEnv = BASE) {
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;
  const savedC = process.env.INKFORGE_CONFIG_FILE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-routing-'));
  process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
  process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
  writeProvidersFileAtomic({ ...file, schemaVersion: 1, configVersion: 1 });
  const config = loadConfig(env);
  if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedC;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  return config;
}

describe('pickProviderForRole', () => {
  it('默认全 local', () => {
    const c = loadConfig(BASE);
    for (const role of ['planner', 'drafter', 'qc', 'rewriter', 'summarizer'] as const) {
      expect(pickProviderForRole(c, role).name).toBe('local');
    }
  });

  it('INKFORGE_ROLE_QC=cloud + cloud 三 env 齐 → qc→cloud', () => {
    const c = loadConfig({
      ...BASE,
      INKFORGE_ROLE_QC: 'cloud',
      INKFORGE_CLOUD_BASE_URL: 'https://api.example.com/v1',
      INKFORGE_CLOUD_API_KEY: 'sk-test',
      INKFORGE_CLOUD_MODEL: 'cloud-model',
    });
    expect(pickProviderForRole(c, 'qc').name).toBe('cloud');
    expect(pickProviderForRole(c, 'qc').model).toBe('cloud-model');
    expect(pickProviderForRole(c, 'drafter').name).toBe('local');
  });

  it('指 cloud 未配置 → 抛错', () => {
    const c = loadConfig({ ...BASE, INKFORGE_ROLE_QC: 'cloud' });
    expect(() => pickProviderForRole(c, 'qc')).toThrowError(/指向 cloud 但未配置/);
  });

  it('supportsJsonSchema=false 时恒走 plain 协议（Strata 本地恒 false）', () => {
    const c = loadConfig(BASE);
    expect(pickProviderForRole(c, 'drafter').supportsJsonSchema).toBe(false);
  });
});

describe('createRoleProvider', () => {
  it('mock=1 → 全角色走默认 mock（分账不受影响）', () => {
    const c = loadConfig({ ...BASE, INKFORGE_MOCK: '1' });
    for (const role of ['drafter', 'qc'] as const) {
      const p = createRoleProvider(c, role);
      expect(typeof p.complete).toBe('function');
    }
  });

  // 用例 12（D4）后半：mock=true 且零 profile → createRoleProvider 返回 mock provider（不抛）
  it('mock=1 且零 profile → createRoleProvider 返回 mock provider（D4 豁免）', () => {
    const savedP = process.env.INKFORGE_PROVIDERS_FILE;
    const savedC = process.env.INKFORGE_CONFIG_FILE;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-routing-'));
    process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
    process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
    try {
      const c = loadConfig({ INKFORGE_MOCK: '1' });
      expect(c.llm.profiles.length).toBe(0);
      const p = createRoleProvider(c, 'drafter');
      expect(typeof p.complete).toBe('function');
    } finally {
      if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
      else process.env.INKFORGE_PROVIDERS_FILE = savedP;
      if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
      else process.env.INKFORGE_CONFIG_FILE = savedC;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  // 用例 6：openai 槽位 → 显式报错（S4 实现前禁静默走 anthropic）
  it('profile.protocol=openai → createRoleProvider throw OpenAI 协议未实现（S4 挂起）', () => {
    const c = loadConfigWithProviders({
      profiles: [
        {
          id: 'p-openai',
          label: 'OpenAI',
          protocol: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          keyRef: 'sk-test',
          model: 'gpt-test',
        },
      ],
      roles: { defaultProfileId: 'p-openai' },
    });
    expect(() => createRoleProvider(c, 'drafter')).toThrowError('OpenAI 协议未实现（S4 挂起）');
  });
});
