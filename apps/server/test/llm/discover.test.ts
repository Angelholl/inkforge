import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { listModels } from '../../src/llm/discover';
import { ProviderError } from '../../src/llm/types';

// 卡 S2-A：模型发现 listModels 单测（node:http stub，沿 anthropic.test.ts:28-45 startServer 先例；D3''：零 retry）
const servers: http.Server[] = [];
const cleanup = () => {
  for (const s of servers) s.close();
  servers.length = 0;
};
afterEach(cleanup);

function startServer(handler: (req: http.IncomingMessage, res: http.ServerResponse) => void): Promise<number> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => handler(req, res));
    servers.push(s);
    s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port));
  });
}

const prof = (base: string) => ({ baseUrl: base, keyRef: 'sk-test' });

describe('listModels（S2-A 模型发现）', () => {
  it('用例1：Anthropic 形态 {data:[{id}]} → { supported:true, models }，并断言 GET 头', async () => {
    let captured: { method: string | undefined; url: string | undefined; headers: http.IncomingHttpHeaders } | null = null;
    const port = await startServer((req, res) => {
      captured = { method: req.method, url: req.url, headers: req.headers };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ data: [{ id: 'm1' }, { id: 'm2' }] }));
    });
    const r = await listModels(prof(`http://127.0.0.1:${port}/v1`));
    expect(r).toEqual({ supported: true, models: ['m1', 'm2'] });
    expect(captured!.method).toBe('GET');
    expect(captured!.url).toBe('/v1/models');
    expect(captured!.headers['x-api-key']).toBe('sk-test');
    expect(captured!.headers['anthropic-version']).toBe('2023-06-01');
  });

  it('用例2：裸数组形态 ["a","b"] → { supported:true, models:["a","b"] }', async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(['a', 'b']));
    });
    const r = await listModels(prof(`http://127.0.0.1:${port}`));
    expect(r).toEqual({ supported: true, models: ['a', 'b'] });
  });

  it('用例3：上游 404 → { supported:false, models:[] }', async () => {
    const port = await startServer((_req, res) => {
      res.statusCode = 404;
      res.end('not found');
    });
    const r = await listModels(prof(`http://127.0.0.1:${port}/v1`));
    expect(r).toEqual({ supported: false, models: [] });
  });

  it('用例4：上游 401 → ProviderError kind other，message 含 anthropic http 401', async () => {
    const port = await startServer((_req, res) => {
      res.statusCode = 401;
      res.end('unauthorized');
    });
    await expect(listModels(prof(`http://127.0.0.1:${port}/v1`))).rejects.toMatchObject({
      kind: 'other',
      status: 401,
      message: expect.stringContaining('anthropic http 401'),
    } as Partial<ProviderError>);
  });

  it('用例5：上游不响应 + timeoutMs=200 → ProviderError kind network', async () => {
    const port = await startServer((_req, res) => {
      // 挂起不响应
      void res;
    });
    await expect(listModels(prof(`http://127.0.0.1:${port}/v1`), 200)).rejects.toMatchObject({
      kind: 'network',
    } as Partial<ProviderError>);
  });

  it('用例6补：redirect error——3xx 不跟随；baseUrl 尾斜杠归一', async () => {
    const port = await startServer((_req, res) => {
      res.statusCode = 302;
      res.setHeader('location', 'http://127.0.0.1:1/elsewhere');
      res.end();
    });
    await expect(listModels(prof(`http://127.0.0.1:${port}/v1/`))).rejects.toMatchObject({
      kind: 'network',
    } as Partial<ProviderError>);
  });

  it('用例2补：2xx 解析不出模型列表 → { supported:true, models:[] }', async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ weird: true }));
    });
    const r = await listModels(prof(`http://127.0.0.1:${port}/v1`));
    expect(r).toEqual({ supported: true, models: [] });
  });
});
