import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig, pickBudgetProfile } from '../../src/config';
import { NoProfileError, resolveRole, requireRole } from '../../src/llm/resolve';
import { writeProvidersFileAtomic, type LlmProfile, type ProvidersFile } from '../../src/llm/providers-file';

const BASE = { STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'm' };
const NO_KEYS = {};
const ROLES = ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'] as const;
const NO_PROFILE_MSG = '未配置模型接入：请先在设置页添加 profile';

let tmpDirs: string[] = [];
let savedConfigFile: string | undefined;
let savedProvidersFile: string | undefined;

/** 用例独立 tmp：INKFORGE_CONFIG_FILE/INKFORGE_PROVIDERS_FILE 指 tmp（setup.env 先例；测毕恢复）。 */
function useIsolatedFiles(): string {
  savedConfigFile = process.env.INKFORGE_CONFIG_FILE;
  savedProvidersFile = process.env.INKFORGE_PROVIDERS_FILE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-resolve-'));
  tmpDirs.push(dir);
  process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
  return dir;
}

afterEach(() => {
  if (savedConfigFile === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedConfigFile;
  if (savedProvidersFile === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedProvidersFile;
  for (const d of tmpDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }
  tmpDirs = [];
});

function mkProfile(partial: Partial<LlmProfile> & { id: string }): LlmProfile {
  return {
    label: partial.id,
    protocol: 'anthropic',
    baseUrl: `https://${partial.id}.example.com/v1`,
    keyRef: `sk-${partial.id}`,
    model: `model-${partial.id}`,
    ...partial,
  };
}

/** 自写 providers 文件（overrides 场景）：写盘 → loadConfig 读文件真值。 */
function loadConfigWithFile(file: Omit<ProvidersFile, 'schemaVersion' | 'configVersion'>, env: NodeJS.ProcessEnv = BASE) {
  useIsolatedFiles();
  writeProvidersFileAtomic({ ...file, schemaVersion: 1, configVersion: 1 });
  return loadConfig(env);
}

describe('resolveRole（S1-B profile 解析）', () => {
  // 用例 11①（原用例 1 对齐）：单 profile 全 local 等价 + label 新形态
  it('单 profile 全 local：六角色与 legacy 两槽逐字段相等，label=`${profile.id}:${model}`', () => {
    const c = loadConfig(BASE);
    expect(c.llm.profiles.length).toBe(1);
    const p = c.llm.profiles[0];
    for (const role of ROLES) {
      const r = resolveRole(c, role);
      expect(r.model).toBe('m');
      expect(r.contextWindow).toBe(524288);
      expect(r.maxOutput).toBe(8192);
      expect(r.label).toBe(`${p.id}:m`);
      expect(r.protocol).toBe('anthropic');
      expect(r.temperature).toBeUndefined();
      expect(r.topP).toBeUndefined();
      expect(r.timeoutMs).toBeUndefined();
      expect(r.provider.name).toBe('local');
      expect(r.provider.baseURL).toBe('http://127.0.0.1:47831/v1');
      expect(r.provider.apiKey).toBe('strata');
      expect(r.provider.model).toBe('m');
      expect(r.provider.contextWindow).toBe(524288);
      expect(r.provider.maxOutput).toBe(8192);
      expect(r.provider.supportsJsonSchema).toBe(false);
    }
  });

  // 用例 11②（原用例 2 对齐）：零 profile → NoProfileError（INKFORGE_ROLE_* env 不再参与解析）
  it('零 profile：resolveRole throw NoProfileError（固定 message）', () => {
    useIsolatedFiles();
    const c = loadConfig(NO_KEYS);
    expect(c.llm.profiles.length).toBe(0);
    expect(() => resolveRole(c, 'qc')).toThrowError(NoProfileError);
    expect(() => resolveRole(c, 'qc')).toThrowError(NO_PROFILE_MSG);
  });

  // 用例 11③（原用例 3 对齐）：label 新形态二 profile 均含其 id
  it('label 新形态：default 与 override 角色各自 label=`${profileId}:${model}`', () => {
    const p1 = mkProfile({ id: 'p1' });
    const p2 = mkProfile({ id: 'p2' });
    const c = loadConfigWithFile({
      profiles: [p1, p2],
      roles: { defaultProfileId: 'p1', overrides: { qc: { profileId: 'p2' } } },
    });
    expect(resolveRole(c, 'drafter').label).toBe('p1:model-p1');
    expect(resolveRole(c, 'qc').label).toBe('p2:model-p2');
  });

  // 用例 11④（原用例 4 对齐）+ 用例 2：qc 绑第二 profile → provider 取第二 profile、name=cloud
  it('角色 override.profileId：qc 绑第二 profile → baseURL/keyRef/model 取第二 profile，provider.name=cloud', () => {
    const p1 = mkProfile({ id: 'p1' });
    const p2 = mkProfile({ id: 'p2' });
    const c = loadConfigWithFile({
      profiles: [p1, p2],
      roles: { defaultProfileId: 'p1', overrides: { qc: { profileId: 'p2' } } },
    });
    const r = resolveRole(c, 'qc');
    expect(r.provider.name).toBe('cloud');
    expect(r.provider.baseURL).toBe(p2.baseUrl);
    expect(r.provider.apiKey).toBe(p2.keyRef);
    expect(r.provider.model).toBe(p2.model);
    expect(r.model).toBe(p2.model);
    expect(r.label).toContain('p2');
    expect(resolveRole(c, 'drafter').provider.name).toBe('local');
  });

  // 用例 11⑤（原用例 5 对齐）+ 用例 3：角色 override.model
  it('角色 override.model：drafter {model:"other"} → model==="other" 且 provider.model 同步解析值', () => {
    const p1 = mkProfile({ id: 'p1' });
    const c = loadConfigWithFile({
      profiles: [p1],
      roles: { defaultProfileId: 'p1', overrides: { drafter: { model: 'other' } } },
    });
    const r = resolveRole(c, 'drafter');
    expect(r.model).toBe('other');
    expect(r.provider.model).toBe('other');
    expect(r.label).toBe('p1:other');
    expect(resolveRole(c, 'qc').model).toBe(p1.model); // 无 override 角色不受影响
  });

  // 用例 11⑥（原用例 6 对齐）+ 用例 4：能力覆盖（第二 profile=custom 预设 + overrides）
  it('能力覆盖：overrides 全槽收编（contextWindow/maxOutput/timeoutMs/temperature/topP）', () => {
    const p1 = mkProfile({ id: 'p1' });
    const p2 = mkProfile({
      id: 'p2',
      presetId: 'custom',
      overrides: { contextWindow: 8000, maxOutput: 1024, timeoutMs: 5000, temperature: 0.5, topP: 0.8 },
    });
    const c = loadConfigWithFile({
      profiles: [p1, p2],
      roles: { defaultProfileId: 'p1', overrides: { qc: { profileId: 'p2' } } },
    });
    const r = resolveRole(c, 'qc');
    expect(r.contextWindow).toBe(8000); // overrides 压过 custom 预设 200000
    expect(r.maxOutput).toBe(1024);
    expect(r.timeoutMs).toBe(5000);
    expect(r.temperature).toBe(0.5);
    expect(r.topP).toBe(0.8);
    expect(resolveRole(c, 'drafter').contextWindow).toBe(200000); // 无 overrides → custom 预设缺省
  });

  it('能力覆盖→预算档联动：单 profile overrides.contextWindow=8000 → pickBudgetProfile 落 draft8k', () => {
    const p1 = mkProfile({ id: 'p1', overrides: { contextWindow: 8000 } });
    const c = loadConfigWithFile({ profiles: [p1], roles: { defaultProfileId: 'p1' } });
    const r = resolveRole(c, 'drafter');
    expect(r.contextWindow).toBe(8000);
    expect(pickBudgetProfile(r.contextWindow)).toBe('draft8k');
  });

  // 用例 10（D8）：defaultProfileId='' 且 profiles 非空 → 解析落空 → NoProfileError
  it('defaultProfileId 空串且 profiles 非空：resolveRole throw NoProfileError（D8）', () => {
    const p1 = mkProfile({ id: 'p1' });
    const c = loadConfigWithFile({ profiles: [p1], roles: { defaultProfileId: '' } });
    expect(() => resolveRole(c, 'drafter')).toThrowError(NoProfileError);
    expect(() => resolveRole(c, 'drafter')).toThrowError(NO_PROFILE_MSG);
  });

  // 用例 12（D4 mock 豁免）：mock=true 且零 profile → 不抛，返回占位投影
  it('mock 豁免：mock=true 且零 profile → 占位投影（contextWindow 524288），不抛', () => {
    useIsolatedFiles();
    const c = loadConfig({ INKFORGE_MOCK: '1' });
    expect(c.mock).toBe(true);
    expect(c.llm.profiles.length).toBe(0);
    for (const role of ROLES) {
      const r = resolveRole(c, role);
      expect(r.model).toBe('');
      expect(r.contextWindow).toBe(524288);
      expect(r.maxOutput).toBe(8192);
      expect(r.label).toBe('local');
      expect(r.protocol).toBe('anthropic');
      expect(r.provider.name).toBe('local');
      expect(r.provider.baseURL).toBe('');
      expect(r.provider.apiKey).toBe('');
      expect(r.provider.model).toBe('');
    }
  });

  it('requireRole 与 resolveRole 纯别名（D7）', () => {
    const c = loadConfig(BASE);
    expect(requireRole(c, 'drafter')).toEqual(resolveRole(c, 'drafter'));
  });

  it('thinking 承载：config.providers.local.thinking → provider.thinking 透传（Card-07 机制不动）', () => {
    useIsolatedFiles();
    const c = loadConfig({ ...BASE, INKFORGE_LLM_THINKING: 'on' });
    expect(resolveRole(c, 'drafter').provider.thinking).toBe('on');
  });

  // 思考模式三态（2026-12-10 owner 拍板①）：profile.thinking > 全局 env INKFORGE_LLM_THINKING > 不注入（端点默认）
  it('thinking 三态：profile.thinking 显式值压过全局 env（profile off + env on → off）', () => {
    const c = loadConfigWithFile(
      { profiles: [mkProfile({ id: 'p_thk1', thinking: 'off' })], roles: { defaultProfileId: 'p_thk1' } },
      { ...BASE, INKFORGE_LLM_THINKING: 'on' },
    );
    expect(resolveRole(c, 'drafter').provider.thinking).toBe('off');
  });

  it('thinking 三态：profile 缺字段 → 回落全局 env（env on → on）', () => {
    const c = loadConfigWithFile(
      { profiles: [mkProfile({ id: 'p_thk2' })], roles: { defaultProfileId: 'p_thk2' } },
      { ...BASE, INKFORGE_LLM_THINKING: 'on' },
    );
    expect(resolveRole(c, 'drafter').provider.thinking).toBe('on');
  });

  it('thinking 三态：profile 缺字段且 env 缺省 → 不注入（provider.thinking undefined=端点默认）', () => {
    const c = loadConfigWithFile(
      { profiles: [mkProfile({ id: 'p_thk3' })], roles: { defaultProfileId: 'p_thk3' } },
      BASE,
    );
    expect(resolveRole(c, 'drafter').provider.thinking).toBeUndefined();
  });

  it('thinking 三态：角色绑定 override profile 各自独立解析（A=off、B 缺省+env on → A=off、B=on）', () => {
    const c = loadConfigWithFile(
      {
        profiles: [mkProfile({ id: 'p_thkA', thinking: 'off' }), mkProfile({ id: 'p_thkB' })],
        roles: { defaultProfileId: 'p_thkA', overrides: { qc: { profileId: 'p_thkB' } } },
      },
      { ...BASE, INKFORGE_LLM_THINKING: 'on' },
    );
    expect(resolveRole(c, 'drafter').provider.thinking).toBe('off'); // 绑 A：显式 off
    expect(resolveRole(c, 'qc').provider.thinking).toBe('on'); // 绑 B：缺省回落 env on
  });
});
