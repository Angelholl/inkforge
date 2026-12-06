import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { openDb, type Database } from '../../src/db/open';
import { createDefaultMockProvider } from '../../src/llm/mock';

let dir: string;
let configFile: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let db: Database;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-settings-'));
  configFile = path.join(dir, 'config.json');
  process.env.INKFORGE_CONFIG_FILE = configFile;
  const config = loadConfig({
    STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
    STRATA_API_KEY: 'env-key',
    STRATA_MODEL: 'env-model',
    INKFORGE_DATA_DIR: path.join(dir, 'data'),
  });
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  app = await buildApp({ config, provider: createDefaultMockProvider(), db });
});

afterEach(async () => {
  await app.close();
  db.close();
  delete process.env.INKFORGE_CONFIG_FILE;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('GET/PUT /api/settings', () => {
  it('PUT 全字段 → 409 钉死文案且旧 config.json 字节不变（S1-C：配置已迁移 profile 体系，旧文件只读不写）', async () => {
    fs.writeFileSync(configFile, JSON.stringify({ STRATA_MODEL: 'keep-me' }));
    const bytesBefore = fs.readFileSync(configFile);
    const put = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: {
        strataBaseUrl: 'http://127.0.0.1:12345/v1',
        strataApiKey: 'sk-test-local',
        strataModel: 'iq3_xxs',
        cloudBaseUrl: 'https://cloud.example.com/v1',
        cloudApiKey: 'cloud-test-key',
        cloudModel: 'cloud-model',
      },
    });
    expect(put.statusCode).toBe(409);
    expect(put.json()).toEqual({ error: '配置已迁移至 profile 体系（providers.json），旧设置端点停用' });
    expect(fs.readFileSync(configFile)).toEqual(bytesBefore);
  });

  it('PUT 空串 → 409（停用无条件，不区分字段）', async () => {
    fs.writeFileSync(configFile, JSON.stringify({ STRATA_MODEL: 'keep-me' }));
    const bytesBefore = fs.readFileSync(configFile);
    const put = await app.inject({
      method: 'PUT',
      url: '/api/settings',
      payload: { strataApiKey: '', strataBaseUrl: '' },
    });
    expect(put.statusCode).toBe(409);
    expect(put.json()).toEqual({ error: '配置已迁移至 profile 体系（providers.json），旧设置端点停用' });
    expect(fs.readFileSync(configFile)).toEqual(bytesBefore);
  });

  it('无文件时 GET 全空且 hasApiKey=false（无 mock 字段）', async () => {
    const get = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(get.statusCode).toBe(200);
    const body = get.json();
    expect(body).toMatchObject({
      strataBaseUrl: '',
      strataModel: '',
      hasApiKey: false,
      cloudBaseUrl: '',
      cloudModel: '',
      hasCloudApiKey: false,
      configPath: configFile,
    });
    expect(body).not.toHaveProperty('mock');
  });

  it('loadConfig：仅文件提供 STRATA_* 时不抛，providers.local 取文件值', () => {
    fs.writeFileSync(
      configFile,
      JSON.stringify({
        STRATA_BASE_URL: 'http://file-only/v1',
        STRATA_API_KEY: 'file-key',
        STRATA_MODEL: 'file-model',
      }),
    );
    const config = loadConfig({
      STRATA_BASE_URL: '',
      STRATA_API_KEY: '',
      STRATA_MODEL: '',
      INKFORGE_CONFIG_FILE: configFile,
    });
    expect(config.providers.local.baseURL).toBe('http://file-only/v1');
    expect(config.providers.local.apiKey).toBe('file-key');
    expect(config.providers.local.model).toBe('file-model');
  });
});

describe('GET/PUT /api/settings/quality（B3 入库分阈值可调）', () => {
  it('PUT scoreThreshold=9 → saved 且 GET 回读覆盖值 isDefault=false', async () => {
    const put = await app.inject({ method: 'PUT', url: '/api/settings/quality', payload: { scoreThreshold: 9 } });
    expect(put.statusCode).toBe(200);
    expect(put.json()).toEqual({ saved: true, restartRequired: false });
    const get = await app.inject({ method: 'GET', url: '/api/settings/quality' });
    expect(get.statusCode).toBe(200);
    expect(get.json()).toEqual({ scoreThreshold: 9, isDefault: false });
  });

  it('PUT 越界 11 → 400（不落库）', async () => {
    const put = await app.inject({ method: 'PUT', url: '/api/settings/quality', payload: { scoreThreshold: 11 } });
    expect(put.statusCode).toBe(400);
    const get = await app.inject({ method: 'GET', url: '/api/settings/quality' });
    expect(get.json()).toMatchObject({ scoreThreshold: 8, isDefault: true });
  });

  it('app_meta 存非法值 → readScoreThreshold 判非法，GET 回落默认 8.0 且 isDefault=true', async () => {
    db.prepare("INSERT INTO app_meta(key, value) VALUES('quality_score_threshold', 'abc') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run();
    const get = await app.inject({ method: 'GET', url: '/api/settings/quality' });
    expect(get.statusCode).toBe(200);
    expect(get.json()).toMatchObject({ scoreThreshold: 8, isDefault: true });
  });
});

describe('POST /api/settings/test（连接测试，owner 12-01 令）', () => {
  // 起一个最小 Anthropic Messages 桩：任意 POST /messages 回合法 completion JSON
  async function startStub(): Promise<string> {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ content: [{ type: 'text', text: 'pong' }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } }));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    (server as unknown as { _port?: number })._port = port;
    stubServer = server;
    return `http://127.0.0.1:${port}`;
  }
  let stubServer: http.Server | undefined;
  afterEach(() => {
    stubServer?.close();
    stubServer = undefined;
  });

  it('草稿值指向可用端点 → 200 {ok:true, model}，且不落盘（下次 GET 配置不变）', async () => {
    const base = await startStub();
    const r = await app.inject({ method: 'POST', url: '/api/settings/test', payload: { strataBaseUrl: base, strataModel: 'stub-model', strataApiKey: 'test-key' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ ok: true, model: 'stub-model' });
    expect(fs.existsSync(configFile)).toBe(false);
    const get = await app.inject({ method: 'GET', url: '/api/settings' });
    expect(get.json()).toMatchObject({ strataBaseUrl: '', strataModel: '' });
  });

  it('端点不可达 → 502 且 error 含 连接失败 与底层 cause（如 ECONNREFUSED）', async () => {
    delete process.env.STRATA_BASE_URL;
    delete process.env.STRATA_MODEL;
    // 先占端口拿号再释放，保证该端口此刻无监听（端口 1 会被 undici 判 bad port）
    const probe = http.createServer();
    await new Promise<void>((r) => probe.listen(0, '127.0.0.1', r));
    const { port } = probe.address() as { port: number };
    await new Promise<void>((r) => probe.close(() => r()));
    const r = await app.inject({ method: 'POST', url: '/api/settings/test', payload: { strataBaseUrl: `http://127.0.0.1:${port}/v1`, strataModel: 'm' } });
    expect(r.statusCode).toBe(502);
    expect((r.json() as { error: string }).error).toContain('连接失败');
    expect((r.json() as { error: string }).error).toMatch(/ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ETIMEDOUT/);
  });

  it('端点与模型均空（文件/env 也无）→ 400 提示填地址', async () => {
    delete process.env.STRATA_BASE_URL;
    delete process.env.STRATA_MODEL;
    const r = await app.inject({ method: 'POST', url: '/api/settings/test', payload: {} });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: string }).error).toContain('端点地址为空');
  });
});
