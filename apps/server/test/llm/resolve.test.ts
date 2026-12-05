import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { resolveRole } from '../../src/llm/resolve';

const BASE = { STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'm' };
const CLOUD = {
  INKFORGE_CLOUD_BASE_URL: 'https://api.example.com/v1',
  INKFORGE_CLOUD_API_KEY: 'sk-test',
  INKFORGE_CLOUD_MODEL: 'cloud-model',
};
const ROLES = ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'] as const;

describe('resolveRole', () => {
  it('全 local 配置：resolveRole 返回值与 config.providers.local 逐字段相等', () => {
    const c = loadConfig(BASE);
    for (const role of ROLES) {
      const r = resolveRole(c, role);
      expect(r.model).toBe('m');
      expect(r.contextWindow).toBe(524288);
      expect(r.maxOutput).toBe(8192);
      expect(r.label).toBe('local');
      expect(r.provider).toBe(c.providers.local);
    }
  });

  it('角色指 cloud 未配置 → 抛错', () => {
    const c = loadConfig({ ...BASE, INKFORGE_ROLE_QC: 'cloud' });
    expect(() => resolveRole(c, 'qc')).toThrowError(/指向 cloud 但未配置/);
  });

  it('label 恒 local|cloud 二值（S0 契约）', () => {
    const local = loadConfig(BASE);
    const clouded = loadConfig({ ...BASE, ...CLOUD, INKFORGE_ROLE_QC: 'cloud' });
    for (const role of ROLES) {
      expect(['local', 'cloud']).toContain(resolveRole(local, role).label);
      expect(['local', 'cloud']).toContain(resolveRole(clouded, role).label);
    }
    expect(resolveRole(clouded, 'qc').label).toBe('cloud');
  });

  it('INKFORGE_ROLE_QC=cloud：qc 解析取 cloud 槽，model===cloud-model', () => {
    const c = loadConfig({ ...BASE, ...CLOUD, INKFORGE_ROLE_QC: 'cloud' });
    const r = resolveRole(c, 'qc');
    expect(r.provider).toBe(c.providers.cloud);
    expect(r.model).toBe('cloud-model');
  });

  it('roles[role].model 自洽：cloud 角色的 config.roles.qc.model===cloud-model，local 角色===m', () => {
    const c = loadConfig({ ...BASE, ...CLOUD, INKFORGE_ROLE_QC: 'cloud' });
    expect(c.roles.qc.model).toBe('cloud-model');
    expect(c.roles.qc.provider).toBe('cloud');
    expect(c.roles.drafter.model).toBe('m');
    expect(c.roles.drafter.provider).toBe('local');
  });

  it('cloud 槽能力：contextWindow===200000 && maxOutput===8192', () => {
    const c = loadConfig({ ...BASE, ...CLOUD, INKFORGE_ROLE_QC: 'cloud' });
    const r = resolveRole(c, 'qc');
    expect(r.contextWindow).toBe(200000);
    expect(r.maxOutput).toBe(8192);
  });
});
