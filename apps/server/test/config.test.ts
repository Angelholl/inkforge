import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, pickBudgetProfile } from '../src/config';
import { readSettingsFile } from '../src/settings';
import { writeProvidersFileAtomic } from '../src/llm/providers-file';
import type { ProvidersFile } from '../src/llm/providers-file';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

/** 向测试封闭的设置文件（setup.env.ts 指向 tmpdir）写入 JSON。 */
function writeCfg(obj: Record<string, string>): void {
  fs.writeFileSync(process.env.INKFORGE_CONFIG_FILE!, JSON.stringify(obj), 'utf8');
}

describe('loadConfig', () => {
  it('最小合法 env → 默认值与钉值全表', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.port).toBe(8787);
    expect(c.dataDir).toBe('data');
    expect(c.mock).toBe(false);
    expect(c.providers.local).toEqual({
      name: 'local',
      baseURL: 'http://127.0.0.1:47831/v1',
      apiKey: 'strata',
      model: 'iq3_xxs',
      contextWindow: 524288,
      maxOutput: 8192,
      supportsJsonSchema: false,
    });
    expect(c.budgets.draft).toEqual({
      hardRules: 500,
      worldview: 20000,
      characters: 8000,
      styleRules: 1000,
      styleDims: 1600,
      freqTerms: 600, // DEC-2026-1125-03①
      methodSlot: 800, // DEC-2026-1202-01：常驻方法论槽（默认档 800）
      blueprint: 1000,
      continuity: 2500,
      prevTail: 4000, // 续写质量批（owner 2026-12-01 拍板）：对齐 planner prevTail 4000
      prev2Tail: 500, // DEC-2026-1202-03（owner 2026-12-02 拍板）：维持 4000+追加次前章尾 500
      fewShot: 5000, // Task-06（DEC-2026-1201-01）：席位 3→6×窗口 800 → 预算扩容
      task: 1200, // Task-07（DEC-2026-1201-01）：铁则块加尺度行+高频词块后算术 ≈882<1200
      operator: 400, // L2-B（DEC-2026-1203 ②层）：operator 槽随迁
    });
    expect(c.budgets.draft8k).toEqual({
      hardRules: 300,
      worldview: 200,
      characters: 0,
      styleRules: 0,
      styleDims: 0,
      freqTerms: 0, // DEC-2026-1125-03①：低配档关闭
      methodSlot: 0, // DEC-2026-1202-01：低配档关闭（预算 0=不产槽）
      operator: 0, // L2-B：低配档关闭（预算 0=不产槽）
      blueprint: 500,
      continuity: 1000,
      prevTail: 800,
      prev2Tail: 0, // 8K 窗约束不动（低配档不吃锚增量）
      fewShot: 1000,
      task: 200,
    });
    expect(c.budgets.qc).toEqual({ hardRules: 400, draft: 6000, blueprint: 500, continuity: 500 });
    expect(c.budgets.qc8k).toEqual({ hardRules: 300, draft: 3000, blueprint: 300, continuity: 200 });
    expect(c.budgets.rewrite).toEqual({
      hardRules: 500,
      styleRules: 400,
      styleDims: 1600, // DEC-2026-1122-03①：targeted 补画像与样本槽，预算对齐 draft
      freqTerms: 600, // DEC-2026-1125-03①
      fewShot: 5000, // Task-06（DEC-2026-1201-01）：与 draft 槽同步扩容
      original: 6000,
      findings: 800,
      factBaseline: 1000,
      task: 1200, // Task-07（DEC-2026-1201-01）：与 draft 槽同步
      memory: 800, // ④层作者记忆槽（L4-MEM，Task-B1）
    });
    expect(c.quality).toEqual({ targetChars: 3000, scoreThreshold: 8.0, minGain: 0.05, maxRounds: 2 });
    expect(c.timeouts).toEqual({ draft: 3600000, qc: 900000, rewrite: 3600000, summarize: 1200000, refine: 180000 });
    for (const role of ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'] as const) {
      expect(c.roles[role]).toEqual({ provider: 'local', model: 'iq3_xxs' });
    }
  });

  it('budgets.planner 钉值', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.budgets.planner).toEqual({ hardRules: 300, continuity: 3000, prevTail: 4000, task: 800 });
  });

  it('draft prevTail 对齐 planner（续写质量批）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.budgets.draft.prevTail).toBe(c.budgets.planner.prevTail);
  });

  // S1-A 改写（原「缺值抛错」）：STRATA_* 改 optional，缺值→零 profile 可启动（卡面用例 9 语义，index.ts 退出码 1 消除）
  it('缺 STRATA_API_KEY → 不抛，零 profile 可启动', () => {
    const env = { STRATA_BASE_URL: 'http://x', STRATA_MODEL: 'm' };
    const c = loadConfig(env);
    expect(c.llm.profiles).toEqual([]);
    expect(c.providers.local.baseURL).toBe('');
    expect(c.roles.qc).toEqual({ provider: 'local', model: '' });
  });

  it('缺 STRATA_BASE_URL → 不抛，零 profile 可启动', () => {
    const env = { STRATA_API_KEY: 'k', STRATA_MODEL: 'm' };
    const c = loadConfig(env);
    expect(c.llm.profiles).toEqual([]);
    expect(c.providers.local.baseURL).toBe('');
  });

  it('INKFORGE_MOCK=1 → mock true；cloud 三 env 齐备 → cloud provider 出现', () => {
    const c = loadConfig({
      ...LEGAL_ENV,
      INKFORGE_MOCK: '1',
      INKFORGE_CLOUD_BASE_URL: 'https://api.example.com/v1',
      INKFORGE_CLOUD_API_KEY: 'sk-test',
      INKFORGE_CLOUD_MODEL: 'cloud-model',
    });
    expect(c.mock).toBe(true);
    expect(c.providers.cloud).toEqual({
      name: 'cloud',
      baseURL: 'https://api.example.com/v1',
      apiKey: 'sk-test',
      model: 'cloud-model',
      contextWindow: 200000,
      maxOutput: 8192,
      supportsJsonSchema: true,
    });
  });

  it('cloud 缺任一 env → cloud provider 不出现', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_CLOUD_BASE_URL: 'https://x', INKFORGE_CLOUD_API_KEY: 'k' });
    expect(c.providers.cloud).toBeUndefined();
  });

  it('refiner 默认走 local 且 timeouts.refine=180000', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.roles.refiner.provider).toBe('local');
    expect(c.timeouts.refine).toBe(180000);
  });

  it('INKFORGE_ROLE_REFINER=cloud → roles.refiner.provider=cloud', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_ROLE_REFINER: 'cloud' });
    expect(c.roles.refiner.provider).toBe('cloud');
  });

  it('Card-07：INKFORGE_LLM_THINKING 未设 → providers.*.thinking 均未定义（零行为钉死）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.providers.local.thinking).toBeUndefined();
    expect(c.providers.cloud?.thinking).toBeUndefined();
  });

  it('Card-07：INKFORGE_LLM_THINKING=on/off → providers 挂载 thinking', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_LLM_THINKING: 'on' }).providers.local.thinking).toBe('on');
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_LLM_THINKING: 'off' }).providers.local.thinking).toBe('off');
  });

  it('Card-07：INKFORGE_LLM_THINKING 非法值 → ZodError', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_LLM_THINKING: 'maybe' })).toThrow(/INKFORGE_LLM_THINKING/);
  });

  it('重构 L1 flag 缺省双 off（零行为变化）', () => {
    expect(loadConfig(LEGAL_ENV).refactor).toEqual({ l1Contract: false, l1ContractShadow: false });
  });

  it('INKFORGE_REFACTOR_L1_CONTRACT=on/SHADOW=on 解析 true/true', () => {
    expect(
      loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_CONTRACT: 'on', INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' }).refactor,
    ).toEqual({ l1Contract: true, l1ContractShadow: true });
  });

  it('L2 双 flag 缺省 off（零行为变化）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.l2Operator).toBe(false);
    expect(c.l2OperatorShadow).toBe(false);
    expect(c.refactor).toEqual({ l1Contract: false, l1ContractShadow: false }); // 锚定 refactor 字面未被本卡改动
  });

  it('INKFORGE_REFACTOR_L2_OPERATOR=on/SHADOW=on → true/true', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'on', INKFORGE_REFACTOR_L2_OPERATOR_SHADOW: 'on' });
    expect(c.l2Operator).toBe(true);
    expect(c.l2OperatorShadow).toBe(true);
  });

  it('INKFORGE_REFACTOR_L2_OPERATOR 非法值 → ZodError(/INKFORGE_REFACTOR_L2_OPERATOR/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L2_OPERATOR: 'maybe' })).toThrow(/INKFORGE_REFACTOR_L2_OPERATOR/);
  });

  it('L3 双 flag 缺省 off（零行为变化）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.l3Supply).toBe(false);
    expect(c.l3SupplyShadow).toBe(false);
    expect(c.refactor).toEqual({ l1Contract: false, l1ContractShadow: false }); // 锚定 refactor 字面未被本卡改动
  });

  it('INKFORGE_REFACTOR_L3_SUPPLY=on/SHADOW=on → true/true', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L3_SUPPLY: 'on', INKFORGE_REFACTOR_L3_SUPPLY_SHADOW: 'on' });
    expect(c.l3Supply).toBe(true);
    expect(c.l3SupplyShadow).toBe(true);
  });

  it('budgets.draftCompact 钉值+算术锚', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.budgets.draftCompact).toEqual({ hardRules: 500, contractPrefix: 3200, task: 1200, prevTail: 4000, prev2Tail: 500, operator: 400 });
    expect(
      c.budgets.draftCompact.hardRules + c.budgets.draftCompact.contractPrefix + c.budgets.draftCompact.task + c.budgets.draftCompact.prevTail + (c.budgets.draftCompact.prev2Tail ?? 0) + (c.budgets.draftCompact.operator ?? 0),
    ).toBe(9800);
    expect(c.budgets.draftCompact.prevTail).toBe(c.budgets.draft.prevTail); // DEC-2026-1202-03 维持锚
    expect(c.budgets.draftCompact.prev2Tail).toBe(c.budgets.draft.prev2Tail); // DEC-2026-1202-03 维持锚
  });

  it('draft 预算钉值：operator=400、methodSlot=800、draft8k 两键=0', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.budgets.draft.operator).toBe(400);
    expect(c.budgets.draft.methodSlot).toBe(800);
    expect(c.budgets.draft8k.operator).toBe(0);
    expect(c.budgets.draft8k.methodSlot).toBe(0);
  });
});

describe('设置文件通道封闭（回归 DEC-2026-1117-02 P2：mock 仅认环境变量）', () => {
  afterEach(() => {
    try {
      fs.unlinkSync(process.env.INKFORGE_CONFIG_FILE!);
    } catch {
      /* 已不存在 */
    }
  });

  it('config.json 含 INKFORGE_MOCK → readSettingsFile strip 该键（旧设置页开关残留键成死数据）', () => {
    writeCfg({ STRATA_BASE_URL: 'http://x', STRATA_API_KEY: 'k', STRATA_MODEL: 'm', INKFORGE_MOCK: '1' });
    expect(readSettingsFile()).not.toHaveProperty('INKFORGE_MOCK');
  });

  it('config.json 含 INKFORGE_MOCK=1 → loadConfig mock 仍 false（文件通道无法启用 mock）', () => {
    writeCfg({ STRATA_BASE_URL: 'http://x', STRATA_API_KEY: 'k', STRATA_MODEL: 'm', INKFORGE_MOCK: '1' });
    expect(loadConfig(LEGAL_ENV).mock).toBe(false);
  });

  it('config.json 的合法键仍生效：STRATA_API_KEY 文件值覆盖 env', () => {
    writeCfg({ STRATA_BASE_URL: 'http://file', STRATA_API_KEY: 'from-file', STRATA_MODEL: 'm-file' });
    const c = loadConfig(LEGAL_ENV);
    expect(c.providers.local.apiKey).toBe('from-file');
    expect(c.providers.local.model).toBe('m-file');
  });
});

describe('pickBudgetProfile', () => {
  it('≤8192 → draft8k，否则 draft', () => {
    expect(pickBudgetProfile(8192)).toBe('draft8k');
    expect(pickBudgetProfile(8193)).toBe('draft');
    expect(pickBudgetProfile(524288)).toBe('draft');
  });
});

describe('budgets.outline', () => {
  it('钉值', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.budgets.outline).toEqual({ hardRules: 300, worldview: 20000, characters: 8000, outline: 8000, task: 600 });
  });
});

describe('WDIGEST flag（L1 二阶段 #1，缺省 off=零行为变化）', () => {
  it('WDIGEST flag 缺省 off（零行为变化）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.wdigest).toBe(false);
    // 顶层字段不进 refactor 组——既有 refactor 全字面断言逐字节不动（机械证明）
    expect(c.refactor).toEqual({ l1Contract: false, l1ContractShadow: false });
  });

  it('INKFORGE_REFACTOR_L1_WDIGEST=on → wdigest=true', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_WDIGEST: 'on' }).wdigest).toBe(true);
  });

  it('INKFORGE_REFACTOR_L1_WDIGEST 非法值 → ZodError(/INKFORGE_REFACTOR_L1_WDIGEST/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_WDIGEST: 'maybe' })).toThrow(/INKFORGE_REFACTOR_L1_WDIGEST/);
  });

  it('L4_TELEM flag 缺省 off（零写入零事件）+ on 翻转 → l4Telem=true', () => {
    expect(loadConfig(LEGAL_ENV).l4Telem).toBe(false);
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L4_TELEM: 'on' }).l4Telem).toBe(true);
  });

  it('budgets.draftDigest 钉值 + 单变量重排机械锁', () => {
    const c = loadConfig(LEGAL_ENV);
    // 十三键全字面（含 fb-f1 车道 freqTerms 键，勿删勿改）
    expect(c.budgets.draftDigest).toEqual({
      hardRules: 500,
      worldview: 3000,
      characters: 8000,
      styleRules: 1000,
      styleDims: 1600,
      freqTerms: 600,
      methodSlot: 800,
      blueprint: 3000,
      continuity: 2500,
      prevTail: 4000,
      prev2Tail: 500,
      fewShot: 5000,
      task: 3000,
    });
    // 单变量灰度归因机械锁：仅 worldview/blueprint/task 三键重排为 3000，其余键逐值相等
    // （L2-B 随迁：operator 为 draft 档可选键，digest 档缺省不产槽——键集差恰为 operator）
    const changed = new Set(['worldview', 'blueprint', 'task']);
    const draft = c.budgets.draft;
    const digest = c.budgets.draftDigest;
    const draftKeys = Object.keys(draft).sort();
    const digestKeys = Object.keys(digest).sort();
    expect(digestKeys).toEqual(draftKeys.filter((k) => k !== 'operator'));
    for (const key of Object.keys(draft) as Array<keyof typeof draft>) {
      if (key === 'operator') continue; // 仅 draft 档可选键
      if (changed.has(key)) {
        expect(digest[key]).toBe(3000);
        expect(digest[key]).not.toBe(draft[key]);
      } else {
        expect(digest[key]).toBe(draft[key]);
      }
    }
  });
});

describe('L5_QCREAL 双 flag（重构⑤审校实时查询，缺省 off=零行为变化）', () => {
  it('双 flag 缺省 off（零行为变化）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.l5QcReal).toBe(false);
    expect(c.l5QcRealShadow).toBe(false);
    // 顶层字段不进 refactor 组——既有 refactor 全字面断言逐字节不动（机械证明）
    expect(c.refactor).toEqual({ l1Contract: false, l1ContractShadow: false });
  });

  it('INKFORGE_REFACTOR_L5_QCREAL=on → l5QcReal=true（shadow 独立仍 off）', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_QCREAL: 'on' });
    expect(c.l5QcReal).toBe(true);
    expect(c.l5QcRealShadow).toBe(false); // 两 flag 独立（影子开≠切流）
  });

  it('INKFORGE_REFACTOR_L5_QCREAL_SHADOW=on → l5QcRealShadow=true', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_QCREAL_SHADOW: 'on' }).l5QcRealShadow).toBe(true);
  });

  it('INKFORGE_REFACTOR_L5_QCREAL 非法值 → ZodError(/INKFORGE_REFACTOR_L5_QCREAL/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_QCREAL: 'maybe' })).toThrow(/INKFORGE_REFACTOR_L5_QCREAL/);
  });
});

describe('L5_TRIAGE 双 flag（重构⑤分诊，缺省 off=零行为变化）', () => {
  it('双 flag 缺省 off（零行为变化）', () => {
    const c = loadConfig(LEGAL_ENV);
    expect(c.l5Triage).toBe(false);
    expect(c.l5TriageShadow).toBe(false);
  });

  it('INKFORGE_REFACTOR_L5_TRIAGE=on → l5Triage=true（shadow 独立仍 off）', () => {
    const c = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'on' });
    expect(c.l5Triage).toBe(true);
    expect(c.l5TriageShadow).toBe(false); // 两 flag 独立（影子开≠切流）
  });

  it('INKFORGE_REFACTOR_L5_TRIAGE_SHADOW=on → l5TriageShadow=true', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_TRIAGE_SHADOW: 'on' }).l5TriageShadow).toBe(true);
  });

  it('INKFORGE_REFACTOR_L5_TRIAGE 非法值 → ZodError(/INKFORGE_REFACTOR_L5_TRIAGE/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L5_TRIAGE: 'maybe' })).toThrow(/INKFORGE_REFACTOR_L5_TRIAGE/);
  });
});

describe('INKFORGE_RUN_RETENTION_HOURS（往期 run 自动清理窗口，owner 令 2026-12-09）', () => {
  it('缺省 168（7 天）', () => {
    expect(loadConfig(LEGAL_ENV).runRetentionHours).toBe(168);
  });
  it('显式值生效（24）', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_RUN_RETENTION_HOURS: '24' }).runRetentionHours).toBe(24);
  });
  it('0=关闭清理', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_RUN_RETENTION_HOURS: '0' }).runRetentionHours).toBe(0);
  });
  it('负数 → ZodError(/INKFORGE_RUN_RETENTION_HOURS/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_RUN_RETENTION_HOURS: '-1' })).toThrow(/INKFORGE_RUN_RETENTION_HOURS/);
  });
  it('顶层字段不进 refactor 组（既有 refactor 全字面断言零改动）', () => {
    expect(loadConfig(LEGAL_ENV).refactor).toEqual({ l1Contract: false, l1ContractShadow: false });
  });
});

describe('INKFORGE_BACKUP_SNAPSHOT_CAP（整库快照全局帽，owner 令 2026-12-09）', () => {
  it('缺省 10', () => {
    expect(loadConfig(LEGAL_ENV).backupSnapshotCap).toBe(10);
  });
  it('显式值生效（30）', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_BACKUP_SNAPSHOT_CAP: '30' }).backupSnapshotCap).toBe(30);
  });
  it('0=关闭（仅 per-family retain）', () => {
    expect(loadConfig({ ...LEGAL_ENV, INKFORGE_BACKUP_SNAPSHOT_CAP: '0' }).backupSnapshotCap).toBe(0);
  });
  it('负数 → ZodError(/INKFORGE_BACKUP_SNAPSHOT_CAP/)', () => {
    expect(() => loadConfig({ ...LEGAL_ENV, INKFORGE_BACKUP_SNAPSHOT_CAP: '-1' })).toThrow(/INKFORGE_BACKUP_SNAPSHOT_CAP/);
  });
});

// S1-A：providers.json 接线回归（卡面用例 9/10/12；13 在 providers-file.test.ts）
describe('S1-A providers.json 接线（loadConfig 真值切换）', () => {
  let tmpDir: string;
  let savedProvidersFile: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-cfg-pf-'));
    savedProvidersFile = process.env.INKFORGE_PROVIDERS_FILE;
    process.env.INKFORGE_PROVIDERS_FILE = path.join(tmpDir, 'providers.json');
    try {
      fs.unlinkSync(process.env.INKFORGE_CONFIG_FILE!);
    } catch {
      /* 本就缺失 */
    }
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (savedProvidersFile === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedProvidersFile;
  });

  function writeProvidersFile(profiles: ProvidersFile['profiles'], overrides?: ProvidersFile['roles']['overrides']): void {
    const f: ProvidersFile = {
      schemaVersion: 1,
      configVersion: 1,
      profiles,
      roles: { defaultProfileId: profiles[0]?.id ?? '', ...(overrides ? { overrides } : {}) },
    };
    writeProvidersFileAtomic(f);
  }

  it('用例 9 零 profile 可启动：env 无 STRATA_*、无 config.json、无 providers.json → loadConfig 不抛，profiles=[]，local.baseURL=""', () => {
    const c = loadConfig({});
    expect(c.llm.profiles).toEqual([]);
    expect(c.providers.local.baseURL).toBe('');
    expect(c.providers.local.model).toBe('');
    expect(c.roles.planner).toEqual({ provider: 'local', model: '' });
    expect(fs.existsSync(process.env.INKFORGE_PROVIDERS_FILE!)).toBe(true); // 迁移落盘空文件（幂等 presence check）
  });

  it('用例 10 派生兼容桥：双 profile default=local → local 投影 + cloud 在场 + roles 默认全 local；override qc→cloud → qc provider=cloud', () => {
    const localProfile = {
      id: 'p_local1',
      presetId: 'strata',
      label: 'L',
      protocol: 'anthropic' as const,
      baseUrl: 'http://local:1/v1',
      keyRef: 'k1',
      model: 'local-model',
      overrides: { contextWindow: 524288, maxOutput: 8192 },
    };
    const cloudProfile = { ...localProfile, id: 'p_cloud1', presetId: 'custom', baseUrl: 'http://cloud:1/v1', keyRef: 'k2', model: 'cloud-model', overrides: { contextWindow: 200000, maxOutput: 8192 } };
    writeProvidersFile([localProfile, cloudProfile]);
    const c = loadConfig({});
    expect(c.providers.local.model).toBe('local-model');
    expect(c.providers.local.baseURL).toBe('http://local:1/v1');
    expect(c.providers.cloud).toBeDefined();
    expect(c.providers.cloud!.model).toBe('cloud-model');
    expect(c.roles.qc.model).toBe('local-model');
    expect(c.roles.qc.provider).toBe('local');
    // override 场景
    writeProvidersFile([localProfile, cloudProfile], { qc: { profileId: 'p_cloud1' } });
    const c2 = loadConfig({});
    expect(c2.roles.qc.provider).toBe('cloud');
    expect(c2.roles.qc.model).toBe('cloud-model');
    expect(c2.roles.drafter.provider).toBe('local');
  });

  it('用例 12 文件压过 env：providers.json 与 env STRATA_* 并存 → 解析取 providers.json', () => {
    writeProvidersFile([
      {
        id: 'p_truth',
        presetId: 'strata',
        label: 'T',
        protocol: 'anthropic',
        baseUrl: 'http://file-truth:1/v1',
        keyRef: 'file-key',
        model: 'file-model',
        overrides: { contextWindow: 524288, maxOutput: 8192 },
      },
    ]);
    const c = loadConfig(LEGAL_ENV);
    expect(c.providers.local.baseURL).toBe('http://file-truth:1/v1');
    expect(c.providers.local.apiKey).toBe('file-key');
    expect(c.providers.local.model).toBe('file-model');
    expect(c.roles.drafter.model).toBe('file-model');
  });
});
