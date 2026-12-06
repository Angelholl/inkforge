import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { pickProviderForRole, createRoleProvider } from '../../src/llm/factory';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';

process.env.INKFORGE_TEST_NO_MAIN = '1'; // worker/main 仅作 buildRoleProviders 模块导入（禁启动 main 循环）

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

  // S4-F 用例 4：mock 开关优先语义钉死——mock=1 + openai profile → mock provider（不打真实端点）
  it('mock=1 + openai profile → mock provider（mock 优先，不触 fixture）', async () => {
    const port = await startRoutingFixture();
    const c = loadConfigWithProviders(
      {
        profiles: [{ id: 'p-openai', label: 'OpenAI', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-test', model: 'gpt-test' }],
        roles: { defaultProfileId: 'p-openai' },
      },
      { ...BASE, INKFORGE_MOCK: '1' },
    );
    const p = createRoleProvider(c, 'drafter');
    expect(typeof p.complete).toBe('function');
    expect(routingFixtureHits()).toHaveLength(0); // mock 优先：零 HTTP 请求
  });
});

// S4-F：openai 分支双路径回归（factory createRoleProvider + worker buildRoleProviders）。
// fixture 端点按路径分形响应：/chat/completions → openai JSON，/messages → anthropic JSON；记录命中路径。
let fixtureServer: http.Server | undefined;
const fixtureHits: string[] = [];

function startRoutingFixture(): Promise<number> {
  fixtureHits.length = 0; // 每用例独立命中记录（防跨用例累加混因）
  if (fixtureServer) return Promise.resolve((fixtureServer.address() as { port: number }).port);
  fixtureServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      fixtureHits.push(req.url ?? '');
      res.setHeader('content-type', 'application/json');
      if (req.url?.endsWith('/chat/completions')) {
        res.end(
          JSON.stringify({
            id: 'chatcmpl_1',
            object: 'chat.completion',
            model: 'gpt-test',
            choices: [{ index: 0, message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            content: [{ type: 'text', text: '你好' }],
            stop_reason: 'end_turn',
            usage: { input_tokens: 12, output_tokens: 3 },
          }),
        );
      }
    });
  });
  return new Promise((resolve) => {
    fixtureServer!.listen(0, '127.0.0.1', () => resolve((fixtureServer!.address() as { port: number }).port));
  });
}

const routingFixtureHits = (): string[] => fixtureHits;

afterAll(async () => {
  if (fixtureServer) await new Promise<void>((resolve) => fixtureServer!.close(() => resolve()));
});

describe('openai 分支（S4-F 双路径）', () => {
  const REQ = { system: 's', user: 'u', temperature: 0.7, topP: 0.9, maxOutputTokens: 512, timeoutMs: 10000, meta: { step: 'draft' as const, chapterNo: 1 } };

  function openaiConfig(port: number) {
    return loadConfigWithProviders({
      profiles: [{ id: 'p-openai', label: 'OpenAI', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-test', model: 'gpt-test' }],
      roles: { defaultProfileId: 'p-openai' },
    });
  }

  // 用例 1：createRoleProvider openai profile → 发 /chat/completions（非 /messages）
  it('createRoleProvider：openai profile → fixture 收 /chat/completions', async () => {
    const port = await startRoutingFixture();
    const p = createRoleProvider(openaiConfig(port), 'drafter');
    const r = await p.complete(REQ);
    expect(r.text).toBe('你好');
    expect(routingFixtureHits()).toHaveLength(1);
    expect(routingFixtureHits()[0]).toBe('/v1/chat/completions');
  });

  // 用例 2：buildRoleProviders（生产 worker 唯一真实流量路径）openai profile → drafter 发 /chat/completions
  it('buildRoleProviders：openai profile → drafter 对 fixture 发 /chat/completions', async () => {
    const port = await startRoutingFixture();
    const { buildRoleProviders } = await import('../../src/worker/main');
    const providers = await buildRoleProviders(openaiConfig(port));
    const r = await providers.drafter.complete(REQ);
    expect(r.text).toBe('你好');
    const hits = routingFixtureHits().filter((u) => u === '/v1/chat/completions');
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(routingFixtureHits().every((u) => u === '/v1/chat/completions')).toBe(true);
  });

  // 用例 3：anthropic profile 两路径仍发 /messages（分支不改旧路由）
  it('anthropic profile 两路径仍发 /messages', async () => {
    const port = await startRoutingFixture();
    const c = loadConfigWithProviders({
      profiles: [{ id: 'p-ant', label: 'Anthropic', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-test', model: 'claude-test' }],
      roles: { defaultProfileId: 'p-ant' },
    });
    const p = createRoleProvider(c, 'drafter');
    await p.complete(REQ);
    const { buildRoleProviders } = await import('../../src/worker/main');
    const providers = await buildRoleProviders(c);
    await providers.drafter.complete(REQ);
    expect(routingFixtureHits().filter((u) => u === '/v1/messages')).toHaveLength(2);
    expect(routingFixtureHits().every((u) => u === '/v1/messages')).toBe(true);
  });
});
