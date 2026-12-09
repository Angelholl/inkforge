import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { openDb, type Database } from '../../src/db/open';
import { backupBook } from '../../src/db/backup';
import { configFilePath } from '../../src/settings';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { providersFilePath } from '../../src/llm/providers-file';
import { injectDpapiFfiForTest, type DpapiFfi } from '../../src/llm/dpapi';

// 卡 S1-C fixture（钉：沿 api.test.ts:173-195 先例）——beforeAll 保存并覆盖到独立 tmpdir，afterAll 还原
let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let db: Database;
const savedC = process.env.INKFORGE_CONFIG_FILE;
const savedP = process.env.INKFORGE_PROVIDERS_FILE;
const savedEnv: Record<string, string | undefined> = {};
for (const k of ['STRATA_BASE_URL', 'STRATA_API_KEY', 'STRATA_MODEL', 'INKFORGE_CLOUD_BASE_URL', 'INKFORGE_CLOUD_API_KEY', 'INKFORGE_CLOUD_MODEL']) {
  savedEnv[k] = process.env[k];
  delete process.env[k];
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-profiles-'));
  process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
  const config = loadConfig({ INKFORGE_DATA_DIR: dir }); // 无 STRATA_* → 迁移产零 profile
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  app = await buildApp({ config, provider: createDefaultMockProvider(), db });
});

afterAll(async () => {
  await app.close();
  db.close();
  if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedC;
  if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

const postProfile = async (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/api/profiles', payload });

describe('profiles CRUD + 角色绑定 + 引用保护 + Q3 拦截（S1-C）', () => {
  it('用例1：POST 创建 → 201，响应无 keyRef 字段，GET 回 hasKey===true', async () => {
    const r = await postProfile({ label: '本地', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:1234/v1', keyRef: 'sk-secret-1', model: 'm1' });
    expect(r.statusCode).toBe(201);
    const body = r.json() as Record<string, unknown>;
    expect(body).toMatchObject({ label: '本地', model: 'm1', hasKey: true });
    expect(body).not.toHaveProperty('keyRef');
    expect(r.body).not.toContain('sk-secret-1');
    const get = await app.inject({ method: 'GET', url: '/api/profiles' });
    expect(get.statusCode).toBe(200);
    const list = (get.json() as { profiles: Array<Record<string, unknown>> }).profiles;
    expect(list).toHaveLength(1);
    expect(list[0].hasKey).toBe(true);
    expect(list[0]).not.toHaveProperty('keyRef');
    expect(get.body).not.toContain('sk-secret-1');
    expect((get.json() as { configPath: string }).configPath).toBe(providersFilePath());
  });

  it('用例2：PUT 改 label 不带 keyRef → key 保留（hasKey 仍 true）；PUT keyRef:"" → hasKey false', async () => {
    const created = await postProfile({ label: 'a', protocol: 'anthropic', baseUrl: 'http://a/v1', keyRef: 'sk-a', model: 'ma' });
    const id = (created.json() as { id: string }).id;
    const put = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'a2', protocol: 'anthropic', baseUrl: 'http://a/v1', model: 'ma' } });
    expect(put.statusCode).toBe(200);
    expect((put.json() as { hasKey: boolean }).hasKey).toBe(true);
    const put2 = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'a2', protocol: 'anthropic', baseUrl: 'http://a/v1', model: 'ma', keyRef: '' } });
    expect(put2.statusCode).toBe(200);
    expect((put2.json() as { hasKey: boolean }).hasKey).toBe(false);
  });

  it('用例2b：thinking 三态（2026-12-10 owner 拍板①）——POST 带 on → 响应/GET 回 on；PUT 缺省=不改动；PUT off=改；PUT null=清除；非法值 → 400', async () => {
    const created = await postProfile({ label: 'thk', protocol: 'anthropic', baseUrl: 'http://thk/v1', keyRef: 'sk-thk', model: 'mthk', thinking: 'on' });
    expect(created.statusCode).toBe(201);
    expect((created.json() as { thinking?: string }).thinking).toBe('on');
    const id = (created.json() as { id: string }).id;
    const get1 = await app.inject({ method: 'GET', url: '/api/profiles' });
    const row1 = (get1.json() as { profiles: Array<Record<string, unknown>> }).profiles.find((p) => p.id === id);
    expect(row1?.thinking).toBe('on');
    // PUT 缺省 thinking → 不改动（仍 on）
    const putKeep = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'thk', protocol: 'anthropic', baseUrl: 'http://thk/v1', model: 'mthk' } });
    expect(putKeep.statusCode).toBe(200);
    expect((putKeep.json() as { thinking?: string }).thinking).toBe('on');
    // PUT off → 改
    const putOff = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'thk', protocol: 'anthropic', baseUrl: 'http://thk/v1', model: 'mthk', thinking: 'off' } });
    expect(putOff.statusCode).toBe(200);
    expect((putOff.json() as { thinking?: string }).thinking).toBe('off');
    // PUT null → 清除回落「跟随端点默认」（响应与 GET 均无 thinking 字段）
    const putClear = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'thk', protocol: 'anthropic', baseUrl: 'http://thk/v1', model: 'mthk', thinking: null } });
    expect(putClear.statusCode).toBe(200);
    expect(putClear.json() as Record<string, unknown>).not.toHaveProperty('thinking');
    const get2 = await app.inject({ method: 'GET', url: '/api/profiles' });
    const row2 = (get2.json() as { profiles: Array<Record<string, unknown>> }).profiles.find((p) => p.id === id);
    expect(row2).not.toHaveProperty('thinking');
    // 非法值 → 400
    const bad = await postProfile({ label: 'thk-bad', protocol: 'anthropic', baseUrl: 'http://thk-bad/v1', model: 'mb', thinking: 'maybe' });
    expect(bad.statusCode).toBe(400);
  });

  it('用例3：DELETE 未引用 → 200；被 defaultProfileId 引用 → 409；被 override.profileId 引用 → 409；解绑后 → 200', async () => {
    const a = await postProfile({ label: 'a', protocol: 'anthropic', baseUrl: 'http://a/v1', model: 'ma' });
    const idA = (a.json() as { id: string }).id;
    const del = await app.inject({ method: 'DELETE', url: `/api/profiles/${idA}` });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toEqual({ ok: true, effective: 'next_chapter' }); // S3-A R1：响应形状同步改写

    const d = await postProfile({ label: 'd', protocol: 'anthropic', baseUrl: 'http://d/v1', model: 'md' });
    const idD = (d.json() as { id: string }).id;
    const q = await postProfile({ label: 'q', protocol: 'anthropic', baseUrl: 'http://q/v1', model: 'mq' });
    const idQ = (q.json() as { id: string }).id;
    // 先各绑不同 baseUrl 下的角色，避免触发 Q3（不同运行时）
    const bind = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idD, overrides: { qc: { profileId: idQ } } } });
    expect(bind.statusCode).toBe(200);
    const delD = await app.inject({ method: 'DELETE', url: `/api/profiles/${idD}` });
    expect(delD.statusCode).toBe(409);
    expect(delD.json()).toEqual({ error: '该 profile 被角色绑定引用，请先解绑' });
    const delQ = await app.inject({ method: 'DELETE', url: `/api/profiles/${idQ}` });
    expect(delQ.statusCode).toBe(409);
    // 解绑后再删 → 200
    await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idD, overrides: {} } });
    const delQ2 = await app.inject({ method: 'DELETE', url: `/api/profiles/${idQ}` });
    expect(delQ2.statusCode).toBe(200);
  });

  it('用例4：PUT /api/roles 引用不存在 profile → 400', async () => {
    const r = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: 'p_no-such' } });
    expect(r.statusCode).toBe(400);
  });

  it('用例5：Q3——同 baseUrl（尾斜杠归一化差异）不同 model，分别绑 default 与 qc override → 400 且错误串含两 model 名与 baseUrl', async () => {
    const a = await postProfile({ label: 'a', protocol: 'anthropic', baseUrl: 'http://same:1234/v1', model: 'model-a' });
    const idA = (a.json() as { id: string }).id;
    const b = await postProfile({ label: 'b', protocol: 'anthropic', baseUrl: 'http://same:1234/v1/', model: 'model-b' });
    const idB = (b.json() as { id: string }).id;
    const r = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idA, overrides: { qc: { profileId: idB } } } });
    expect(r.statusCode).toBe(400);
    const err = (r.json() as { error: string }).error;
    expect(err).toContain('model-a');
    expect(err).toContain('model-b');
    expect(err).toContain('http://same:1234/v1');
    // 清场：删掉 b 供后续用例
    await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idA, overrides: {} } });
    await app.inject({ method: 'DELETE', url: `/api/profiles/${idB}` });
  });

  it('用例6：Q3 写路径——PUT profile 改 baseUrl 与另一 override profile 同 baseUrl 不同 model → 400', async () => {
    const a = await postProfile({ label: 'a', protocol: 'anthropic', baseUrl: 'http://x/v1', model: 'model-a' });
    const idA = (a.json() as { id: string }).id;
    const c = await postProfile({ label: 'c', protocol: 'anthropic', baseUrl: 'http://y/v1', model: 'model-c' });
    const idC = (c.json() as { id: string }).id;
    await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idA, overrides: { qc: { profileId: idC } } } });
    const put = await app.inject({ method: 'PUT', url: `/api/profiles/${idA}`, payload: { label: 'a', protocol: 'anthropic', baseUrl: 'http://y/v1', model: 'model-a' } });
    expect(put.statusCode).toBe(400);
    expect((put.json() as { error: string }).error).toContain('model-a');
    expect((put.json() as { error: string }).error).toContain('model-c');
  });

  it('用例7：Q3 同 baseUrl 同 model（不同 label/preset）→ 200 放行', async () => {
    const a = await postProfile({ label: 'a', protocol: 'anthropic', baseUrl: 'http://dup/v1', model: 'same-model' });
    const idA = (a.json() as { id: string }).id;
    const b = await postProfile({ label: 'b', presetId: 'lm-studio', protocol: 'anthropic', baseUrl: 'http://dup/v1/', model: 'same-model' });
    expect(b.statusCode).toBe(201);
    const idB = (b.json() as { id: string }).id;
    const r = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: idA, overrides: { qc: { profileId: idB } } } });
    expect(r.statusCode).toBe(200);
  });

  it('用例8：写后 configVersion 递增：POST 前 GET configVersion=n → POST 后 n+1', async () => {
    const before = await app.inject({ method: 'GET', url: '/api/profiles' });
    const n = (before.json() as { configVersion: number }).configVersion;
    const r = await postProfile({ label: 'v', protocol: 'anthropic', baseUrl: 'http://v/v1', model: 'mv' });
    expect(r.statusCode).toBe(201);
    const after = await app.inject({ method: 'GET', url: '/api/profiles' });
    expect((after.json() as { configVersion: number }).configVersion).toBe(n + 1);
  });

  it('用例9：PUT /api/settings → 409 钉死文案；旧 config.json 文件字节不变', async () => {
    const seed = path.join(dir, 'config.json');
    fs.writeFileSync(seed, JSON.stringify({ STRATA_MODEL: 'keep-me' }));
    const bytesBefore = fs.readFileSync(seed);
    const r = await app.inject({ method: 'PUT', url: '/api/settings', payload: { strataModel: 'changed' } });
    expect(r.statusCode).toBe(409);
    expect(r.json()).toEqual({ error: '配置已迁移至 profile 体系（providers.json），旧设置端点停用' });
    expect(fs.readFileSync(seed)).toEqual(bytesBefore);
  });

  it('用例10：备份/导出面无明文 key——backupBook 到 tmp 后目录树无 keyRef 值字符串', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '备份无明文书' } });
    expect(created.statusCode).toBe(201);
    const bookId = (created.json() as { id: string }).id;
    const key = 'sk-backup-plain-secret';
    const p = await postProfile({ label: 'bk', protocol: 'anthropic', baseUrl: 'http://bk/v1', keyRef: key, model: 'mbk' });
    expect(p.statusCode).toBe(201);
    const backupDir = path.join(dir, 'backup-out');
    const out = backupBook(db, bookId, backupDir, 5);
    expect(fs.existsSync(out)).toBe(true);
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    const files = walk(backupDir);
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const content = fs.readFileSync(f, 'latin1');
      expect(content).not.toContain(key);
    }
  });

  it('用例11：providers.json 与 config.json 同目录', () => {
    expect(path.dirname(providersFilePath())).toBe(path.dirname(configFilePath()));
  });
});

// ── S2-A：模型发现端点 GET /api/profiles/:id/models ──
describe('profiles 模型发现端点（S2-A）', () => {
  const servers: http.Server[] = [];
  const closeServers = async () => {
    for (const s of servers) await new Promise<void>((r) => s.close(() => r()));
    servers.length = 0;
  };

  function startServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<number> {
    return new Promise((resolve) => {
      const s = http.createServer((req, res) => handler(req, res));
      servers.push(s);
      s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port));
    });
  }

  it('发现用例A：profile 不存在 → 404 文案「profile 不存在：」', async () => {
    const r = await app.inject({ method: 'GET', url: '/api/profiles/p_no_such/models' });
    expect(r.statusCode).toBe(404);
    expect((r.json() as { error: string }).error).toContain('profile 不存在：p_no_such');
  });

  it('发现用例B：上游 200 Anthropic 形态 → 200 { supported:true, models }；captured headers 断言 x-api-key 在场', async () => {
    let captured: http.IncomingHttpHeaders | null = null;
    const port = await startServer((req, res) => {
      captured = req.headers;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }));
    });
    const created = await postProfile({ label: 'disc', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-disc-1', model: 'm' });
    const id = (created.json() as { id: string }).id;
    const r = await app.inject({ method: 'GET', url: `/api/profiles/${id}/models` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ supported: true, models: ['m1', 'm2'] });
    expect(captured!['x-api-key']).toBe('sk-disc-1');
    expect(captured!['anthropic-version']).toBe('2023-06-01');
    expect(r.body).not.toContain('sk-disc-1'); // 响应零 key 回传（D4''）
    const del = await app.inject({ method: 'DELETE', url: `/api/profiles/${id}` });
    expect(del.statusCode).toBe(200);
    await closeServers();
  });

  it('发现用例C：上游 401 → 端点 502 且错误含 anthropic http 401（文案不含 key）', async () => {
    const port = await startServer((_req, res) => {
      res.statusCode = 401;
      res.end('unauthorized');
    });
    const created = await postProfile({ label: 'disc401', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-disc-2', model: 'm' });
    const id = (created.json() as { id: string }).id;
    const r = await app.inject({ method: 'GET', url: `/api/profiles/${id}/models` });
    expect(r.statusCode).toBe(502);
    const err = (r.json() as { error: string }).error;
    expect(err).toContain('anthropic http 401');
    expect(err).not.toContain('sk-disc-2');
    await closeServers();
  });

  it('发现用例D：上游 404 → 200 { supported:false, models:[] }；redirect 3xx 不跟随（network 错）→ 502', async () => {
    const port404 = await startServer((_req, res) => {
      res.statusCode = 404;
      res.end('nope');
    });
    const c1 = await postProfile({ label: 'd404', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port404}/v1`, model: 'm' });
    const id1 = (c1.json() as { id: string }).id;
    const r1 = await app.inject({ method: 'GET', url: `/api/profiles/${id1}/models` });
    expect(r1.statusCode).toBe(200);
    expect(r1.json()).toEqual({ supported: false, models: [] });
    await closeServers();

    const port302 = await startServer((_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'http://127.0.0.1:1/x');
      res.end();
    });
    const c2 = await postProfile({ label: 'd302', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port302}/v1`, model: 'm' });
    const id2 = (c2.json() as { id: string }).id;
    const r2 = await app.inject({ method: 'GET', url: `/api/profiles/${id2}/models` });
    expect(r2.statusCode).toBe(502);
    await closeServers();
  });
  // S4-D 新增：openai profile 的模型发现走 Authorization: Bearer（红：routes.ts:2386 尚未传 protocol）
  it('发现用例E（S4-D）：POST openai profile → GET models → fixture 校验收到 Bearer 头、无 anthropic 头', async () => {
    let captured: http.IncomingHttpHeaders | null = null;
    const port = await startServer((req, res) => {
      captured = req.headers;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'dm1' }] }));
    });
    const created = await postProfile({ label: 'disc-openai', protocol: 'openai', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-disc-oai', model: 'm' });
    const id = (created.json() as { id: string }).id;
    const r = await app.inject({ method: 'GET', url: `/api/profiles/${id}/models` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ supported: true, models: ['dm1'] });
    expect(captured!['authorization']).toBe('Bearer sk-disc-oai');
    expect(captured!['x-api-key']).toBeUndefined();
    expect(captured!['anthropic-version']).toBeUndefined();
    const del = await app.inject({ method: 'DELETE', url: `/api/profiles/${id}` });
    expect(del.statusCode).toBe(200);
    await closeServers();
  });
});

// ── S2-B：双层连接测试端点 POST /api/profiles/:id/test ──
describe('profiles 双层测试端点（S2-B）', () => {
  const servers: http.Server[] = [];
  const closeServers = async () => {
    for (const s of servers) await new Promise<void>((r) => s.close(() => r()));
    servers.length = 0;
  };

  function startDualServer(onModels: (res: http.ServerResponse) => void, onChat: (res: http.ServerResponse) => void): Promise<number> {
    return new Promise((resolve) => {
      const s = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => (req.method === 'POST' ? onChat(res) : onModels(res)));
      });
      servers.push(s);
      s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port));
    });
  }

  it('用例6：无此 profile → 404 文案「profile 不存在：」；真测失败仍 200（LayeredTestResult 数据形态）', async () => {
    const miss = await app.inject({ method: 'POST', url: '/api/profiles/p_no_such/test', payload: {} });
    expect(miss.statusCode).toBe(404);
    expect((miss.json() as { error: string }).error).toContain('profile 不存在：p_no_such');

    // 探活通（GET 200 models）+ 真测失败（POST /messages 401）→ 端点仍 200，失败是数据非异常（D5B）
    const port = await startDualServer(
      (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
      },
      (res) => {
        res.statusCode = 401;
        res.end('unauthorized');
      },
    );
    const created = await postProfile({ label: 's2b', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${port}/v1`, keyRef: 'sk-s2b-1', model: 'm' });
    const id = (created.json() as { id: string }).id;
    const r = await app.inject({ method: 'POST', url: `/api/profiles/${id}/test`, payload: {} });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { probe: { ok: boolean; detail: string }; realTest: { ok: boolean; detail: string; latencyMs: number } };
    expect(body.probe.ok).toBe(true);
    expect(body.realTest.ok).toBe(false);
    expect(body.realTest.detail).toContain('anthropic http 401');
    expect(r.body).not.toContain('sk-s2b-1'); // 响应零 key 回传
    await closeServers();
  });
});

// ── S3-A：effective:'next_chapter' 四写端点 + GET /api/runtime-config（R1/R3）──
describe('profiles effective + runtime-config（S3-A）', () => {
  it('用例10：POST 201 / PUT 200 / DELETE 200 / roles 200 各含 effective:"next_chapter"', async () => {
    const post = await postProfile({ label: 'eff', protocol: 'anthropic', baseUrl: 'http://eff/v1', keyRef: 'sk-eff', model: 'meff' });
    expect(post.statusCode).toBe(201);
    const created = post.json() as Record<string, unknown>;
    expect(created.effective).toBe('next_chapter');
    const id = created.id as string;

    const put = await app.inject({ method: 'PUT', url: `/api/profiles/${id}`, payload: { label: 'eff2', protocol: 'anthropic', baseUrl: 'http://eff/v1', model: 'meff' } });
    expect(put.statusCode).toBe(200);
    expect((put.json() as Record<string, unknown>).effective).toBe('next_chapter');

    const bind = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: id, overrides: {} } });
    expect(bind.statusCode).toBe(200);
    const bindBody = bind.json() as Record<string, unknown>;
    expect(bindBody.effective).toBe('next_chapter');
    expect(bindBody).toMatchObject({ roles: { defaultProfileId: id } });
    expect(typeof bindBody.configVersion).toBe('number');

    const del = await app.inject({ method: 'PUT', url: '/api/roles', payload: { defaultProfileId: '', overrides: {} } });
    expect(del.statusCode).toBe(200);
    const d = await app.inject({ method: 'DELETE', url: `/api/profiles/${id}` });
    expect(d.statusCode).toBe(200);
    expect(d.json()).toEqual({ ok: true, effective: 'next_chapter' });
  });

  it('用例11：runtime-config 无值面——app_meta 无 worker_config_version → workerConfigVersion===null，serviceConfigVersion=providers 文件版', async () => {
    db.prepare("DELETE FROM app_meta WHERE key='worker_config_version'").run();
    const r = await app.inject({ method: 'GET', url: '/api/runtime-config' });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { serviceConfigVersion: number; workerConfigVersion: number | null };
    expect(body.workerConfigVersion).toBeNull();
    expect(typeof body.serviceConfigVersion).toBe('number');
    const get = await app.inject({ method: 'GET', url: '/api/profiles' });
    expect(body.serviceConfigVersion).toBe((get.json() as { configVersion: number }).configVersion);
    expect(r.body).not.toContain('sk-'); // 只读端点零 key
  });
});

// —— B2-03：keyUnavailable 露出（跨机降级 UX，D-5+§9；卡面=唯一真值源）——
describe('profiles keyUnavailable 露出（B2-03）', () => {
  const PREFIX = 'dpapi:v1:';
  /** 假 FFI：哨兵往返成功（自检过 → mismatch 分类=换机/换用户文案）；外来密文 unprotect 失败。 */
  const MARK = Buffer.from('MARK');
  const markFfi = (): DpapiFfi => ({
    protect: (plain) => ({ ok: true, data: Buffer.concat([MARK, plain]) }),
    unprotect: (data) => (data.subarray(0, 4).equals(MARK) ? { ok: true, data: data.subarray(4) } : { ok: false, code: 13 }),
  });

  afterEach(() => {
    injectDpapiFfiForTest(null);
  });

  /** 平台门调用期读取：临时钉 win32（本机即 win32，此为保证跨机可移植；测毕恢复描述符）。 */
  async function withWin32<T>(fn: () => Promise<T>): Promise<T> {
    const desc = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true, writable: true });
    try {
      return await fn();
    } finally {
      if (desc) Object.defineProperty(process, 'platform', desc);
    }
  }

  it('红例：解密失败 profile → keyUnavailable:true+R8 文案+hasKey:false；响应零明文零 blob', async () => {
    const foreign = PREFIX + Buffer.from('foreign-cipher-material', 'utf8').toString('base64');
    fs.writeFileSync(
      providersFilePath(),
      JSON.stringify(
        {
          schemaVersion: 1,
          configVersion: 1,
          profiles: [{ id: 'p_dead', label: '死机档', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', keyRef: foreign, model: 'm-dead' }],
          roles: { defaultProfileId: 'p_dead' },
        },
        null,
        2,
      ),
    );
    injectDpapiFfiForTest(markFfi);
    const body = await withWin32(async () => {
      const res = await app.inject({ method: 'GET', url: '/api/profiles' });
      expect(res.statusCode).toBe(200);
      return res.json() as { profiles: Record<string, unknown>[] };
    });
    const row = body.profiles[0]!;
    expect(row.hasKey).toBe(false); // 与内存 '' 一致（D-5 降级）
    expect(row.keyUnavailable).toBe(true);
    expect(row.keyUnavailableReason).toBe('加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key');
    // 响应面零明文零 blob（S1 读取面条款）：磁盘密文/明文材料/前缀/keyRef 字段均不出现
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(foreign);
    expect(raw).not.toContain('dpapi:v1:');
    expect(raw).not.toContain('foreign-cipher-material');
    expect(raw).not.toContain('keyRef');
  });

  it('正常 profile 不附 keyUnavailable：legacy 明文透传+可解密密文均 hasKey:true 且零新字段（形状钉）', async () => {
    const okCipher = PREFIX + Buffer.concat([MARK, Buffer.from('sk-ok-material', 'utf8')]).toString('base64');
    fs.writeFileSync(
      providersFilePath(),
      JSON.stringify(
        {
          schemaVersion: 1,
          configVersion: 1,
          profiles: [
            { id: 'p_plain', label: '明文旧档', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', keyRef: 'sk-plain-legacy', model: 'm-plain' },
            { id: 'p_ok', label: '密文可解', protocol: 'openai', baseUrl: 'http://127.0.0.1:8/v1', keyRef: okCipher, model: 'm-ok' },
          ],
          roles: { defaultProfileId: 'p_plain' },
        },
        null,
        2,
      ),
    );
    injectDpapiFfiForTest(markFfi);
    const body = await withWin32(async () => {
      const res = await app.inject({ method: 'GET', url: '/api/profiles' });
      expect(res.statusCode).toBe(200);
      return res.json() as { profiles: Record<string, unknown>[] };
    });
    expect(body.profiles[0]!.hasKey).toBe(true);
    expect(body.profiles[0]!.keyUnavailable).toBeUndefined();
    expect(body.profiles[1]!.hasKey).toBe(true);
    expect(body.profiles[1]!.keyUnavailable).toBeUndefined();
    // 零明文：内存明文（解密产物）与 legacy 明文均不出现在响应
    const raw = JSON.stringify(body);
    expect(raw).not.toContain('sk-ok-material');
    expect(raw).not.toContain('sk-plain-legacy');
  });
});
