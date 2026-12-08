import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { useLandingWordsFixture } from '../helpers/landing-words-fixture';

// CI hermetic：契约六源词表在 runner 不存在→回落 0 词默认模板→ContractSourceError（helper 注释详）
const wordsFixture = useLandingWordsFixture();
afterAll(() => {
  wordsFixture.restore();
});
import { loadConfig, type AppConfig } from '../../src/config';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';
import { collectContractSources } from '../../src/contract/collect';
import { compileContract } from '../../src/contract/compile';
import { L1_GATE_PARAM_DEFAULTS } from '../../src/contract/defaults';
import { ContractSourceError } from '../../src/contract/types';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import * as booksRepo from '../../src/db/repositories/books';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};
const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

let db: Database;
let bookId: string;

function insertProfileRow(id: string, opts: { rulesText?: string; metricsJson?: string; samples?: Array<{ id: string; text: string }> } = {}): void {
  const dims = { 结构与节奏: '从容', 语言与描写: '白描', 情感基调: '克制', 叙述方式: '短句', 特色词汇: '冷僻字少', 尺度: '含蓄' };
  const axes = { 叙述温度: 50, 语言密度: 50, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
  db.prepare(
    'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(
    id,
    '档案',
    'src/x.txt',
    'hash',
    1,
    JSON.stringify({ rulesText: opts.rulesText ?? '短句为主。', dims, axes }),
    JSON.stringify(opts.samples ?? [{ id: 's1', text: '样本一。' }, { id: 's2', text: '样本二。' }]),
    opts.metricsJson ?? JSON.stringify(VOICE),
    new Date().toISOString(),
  );
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-contract-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  const book = booksRepo.createBook(db, { title: '契约书', description: '一段非空描述。' });
  bookId = book.id;
});

describe('collectContractSources 六源聚合器', () => {
  it('六源齐备：返回全字段且 gateParams.budgetProfile 钉值', () => {
    insertProfileRow('p1');
    booksRepo.setBookStyleProfile(db, bookId, 'p1');
    const config = loadConfig(LEGAL_ENV);
    const sources = collectContractSources(db, bookId, config, 3);
    expect(sources.bookId).toBe(bookId);
    expect(sources.compileChapterNo).toBe(3);
    expect(sources.description).toBe('一段非空描述。');
    expect(sources.style.primaryProfileId).toBe('p1');
    expect(sources.style.rulesText).toBe('短句为主。');
    expect(sources.style.sampleIds).toEqual(['p1:s1', 'p1:s2']); // mergeStyleProfiles 对样本 id 加 `profileId:` 前缀
    expect(sources.style.metricsJson).toBe(JSON.stringify(VOICE));
    expect(sources.landingWords.h.length + sources.landingWords.l.length).toBeGreaterThan(0);
    expect(sources.gateParams).toEqual({ ...L1_GATE_PARAM_DEFAULTS, budgetProfile: 'draft' });
    expect(config.providers.local.contextWindow).toBe(524288);
  });

  it('contextWindow ≤8192 → budgetProfile=draft8k', () => {
    insertProfileRow('p1');
    booksRepo.setBookStyleProfile(db, bookId, 'p1');
    const config = { providers: { local: { contextWindow: 8192 } } } as AppConfig;
    const sources = collectContractSources(db, bookId, config, 1);
    expect(sources.gateParams.budgetProfile).toBe('draft8k');
  });

  it('S0-C 用例7（bug③）：drafter 绑第二 profile（overrides.contextWindow 8000）→ gateParams.budgetProfile 跟随 drafter 解析=draft8k', () => {
    insertProfileRow('p1');
    booksRepo.setBookStyleProfile(db, bookId, 'p1');
    const config = loadConfigWithRoleBinding(
      { STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs' },
      'drafter',
      { contextWindow: 8000 },
    );
    const sources = collectContractSources(db, bookId, config, 1);
    expect(sources.gateParams.budgetProfile).toBe('draft8k'); // 无绑定的 default 档 524288 → 'draft'
  });

  it('description 空 → 抛 source=description', () => {
    db.prepare('UPDATE books SET description = ? WHERE id = ?').run('', bookId);
    booksRepo.setBookStyleProfile(db, bookId, 'p1');
    const config = { providers: { local: { contextWindow: 524288 } } } as AppConfig;
    expect(() => collectContractSources(db, bookId, config, 1)).toThrowError(ContractSourceError);
    try {
      collectContractSources(db, bookId, config, 1);
      expect.unreachable();
    } catch (e) {
      expect((e as ContractSourceError).source).toBe('description');
    }
  });

  it('无风格绑定 → 抛 source=style', () => {
    const config = { providers: { local: { contextWindow: 524288 } } } as AppConfig;
    expect(() => collectContractSources(db, bookId, config, 1)).toThrowError(ContractSourceError);
    try {
      collectContractSources(db, bookId, config, 1);
      expect.unreachable();
    } catch (e) {
      expect((e as ContractSourceError).source).toBe('style');
    }
  });

  it('metrics_json 坏 JSON 且档案行也坏 → 抛 source=voice（两步回落链后必须 throw，禁 undefined 兜底）', () => {
    insertProfileRow('p1', { metricsJson: '{bad json' });
    booksRepo.setBookStyleProfile(db, bookId, 'p1');
    const config = { providers: { local: { contextWindow: 524288 } } } as AppConfig;
    expect(() => collectContractSources(db, bookId, config, 1)).toThrowError(ContractSourceError);
    try {
      collectContractSources(db, bookId, config, 1);
      expect.unreachable();
    } catch (e) {
      expect((e as ContractSourceError).source).toBe('voice');
    }
  });

  it('live 回落路径（无快照）两次聚合与编译 hash 相等——boundAt 时间戳不入契约（回归：contract_versions 幂等锚）', () => {
    // 回归背景：loadStyleBundle live 回落经 buildStyleBundle 每读重置 boundAt（merge.ts:85 ?? new Date()），
    // boundAt 一旦入 hash，无快照书每 run 编译必产新 hash，幂等锚失效——主审直修将 boundAt 退出契约面。
    insertProfileRow('p-live');
    booksRepo.setBookStyleProfile(db, bookId, 'p-live'); // 不带快照 → loadStyleBundle 走 live 回落
    const config = { providers: { local: { contextWindow: 524288 } } } as AppConfig;
    const s1 = collectContractSources(db, bookId, config, 1);
    const s2 = collectContractSources(db, bookId, config, 1);
    expect(s2).toEqual(s1);
    const c1 = compileContract(s1);
    const c2 = compileContract(s2);
    expect(c2.hash).toBe(c1.hash);
  });
});

// S1-B（主审核准写集扩容）：INKFORGE_ROLE_* env 路由已退役（resolveRole 只读 config.llm），
// 注入手段改为自写 providers 文件：第二 profile + roles.overrides 绑角色（resolve.test.ts 先例同构）。
function loadConfigWithRoleBinding(env: NodeJS.ProcessEnv, role: string, overrides: { contextWindow?: number; maxOutput?: number }): ReturnType<typeof loadConfig> {
  const savedC = process.env.INKFORGE_CONFIG_FILE;
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-s0c-align-'));
  process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
  writeProvidersFileAtomic({
    schemaVersion: 1,
    configVersion: 1,
    profiles: [
      { id: 'p-local', label: '本地', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:47831/v1', keyRef: 'strata', model: 'iq3_xxs' },
      { id: 'p-cloud', label: '云端', protocol: 'anthropic', baseUrl: 'http://cloud.local', keyRef: 'ck', model: 'cloud-m', overrides },
    ],
    roles: { defaultProfileId: 'p-local', overrides: { [role]: { profileId: 'p-cloud' } } as ProvidersFile['roles']['overrides'] },
  });
  const cfg = loadConfig(env);
  if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedC;
  if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  return cfg;
}
