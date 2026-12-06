import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createAnthropicProvider } from '../../src/llm/anthropic';
import { ProviderError, type CompletionRequest, type LlmProvider } from '../../src/llm/types';
import type { ProviderConfig } from '../../src/config';

const cfg: ProviderConfig = {
  name: 'local',
  baseURL: 'http://127.0.0.1:0/v1', // 每个用例起随机端口后覆盖
  apiKey: 'strata',
  model: 'iq3_xxs',
  contextWindow: 524288,
  maxOutput: 8192,
  supportsJsonSchema: false,
};

const baseReq = (over: Partial<CompletionRequest> = {}): CompletionRequest => ({
  system: '<system 文本>',
  user: '<user 文本>',
  temperature: 0.9,
  topP: 0.9,
  maxOutputTokens: 512,
  timeoutMs: 10000, // 重试用例真实退避（retryDelayMs 计 1500-2000ms）横跨整个 withRetry 的 AbortSignal；缺省 2000 会被退避抖动+负载顶穿致 AbortError 假红（S4-O 验收 flaky 修，DEC-2026-1206-04）
  meta: { step: 'draft', chapterNo: 1 },
  ...over,
});

const servers: http.Server[] = [];
const cleanup = () => {
  for (const s of servers) s.close();
  servers.length = 0;
};
afterEach(cleanup);

function startServer(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void): Promise<number> {
  return new Promise((resolve) => {
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', () => handler(req, res, raw));
    });
    servers.push(s);
    s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port));
  });
}

const CANNED = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'iq3_xxs',
  content: [{ type: 'text', text: '你好' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 12, output_tokens: 3 },
};

describe('anthropic provider', () => {
  it('非流式：解析文本/usage/finishReason，并断言请求头与 body', async () => {
    let captured: { headers: http.IncomingHttpHeaders; body: string } | null = null;
    const port = await startServer((req, res, body) => {
      captured = { headers: req.headers, body };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p: LlmProvider = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq());
    expect(r.text).toBe('你好');
    expect(r.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(r.finishReason).toBe('end_turn');
    expect(captured!.headers['x-api-key']).toBe('strata');
    expect(captured!.headers['anthropic-version']).toBe('2023-06-01');
    const sent = JSON.parse(captured!.body) as Record<string, unknown>;
    expect(sent.max_tokens).toBe(512);
    expect(sent.stream).toBe(false);
    expect(sent.model).toBe('iq3_xxs');
  });

  it('首响应 500 次响应 200 → 重试成功且请求两次', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      if (count === 1) {
        res.statusCode = 500;
        res.end('boom');
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      }
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq());
    expect(r.text).toBe('你好');
    expect(count).toBe(2);
  });

  it('超时 → AbortError', async () => {
    const port = await startServer((_req, res) => {
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      }, 200);
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq({ timeoutMs: 50 }))).rejects.toSatisfy((e: Error) => {
      expect(e.name).toBe('AbortError');
      return true;
    });
  });

  it('流式：3 片 delta 依序回调，文本拼接与 output tokens 正确', async () => {
    const events = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_2","role":"assistant","usage":{"input_tokens":12}}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"好"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"啊"}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":3}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ];
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'text/event-stream');
      let i = 0;
      const timer = setInterval(() => {
        if (i < events.length) res.write(events[i++] + '\n\n');
        else {
          clearInterval(timer);
          res.end();
        }
      }, 5);
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const deltas: string[] = [];
    const r = await p.complete(baseReq({ onDelta: (t) => deltas.push(t) }));
    expect(deltas).toEqual(['你', '好', '啊']);
    expect(r.text).toBe('你好啊');
    expect(r.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(r.finishReason).toBe('end_turn');
  });

  it('非流式：stop_reason=max_tokens 归一为 length（DEC stitch 回路回归）', async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ...CANNED, stop_reason: 'max_tokens' }));
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq());
    expect(r.finishReason).toBe('length');
  });

  it('Card-07：默认（未配置 thinking）请求体不含 thinking 字段（unset 零行为变化钉死）', async () => {
    let captured: string | null = null;
    const port = await startServer((_req, res, body) => {
      captured = body;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq());
    const sent = JSON.parse(captured!) as Record<string, unknown>;
    expect('thinking' in sent).toBe(false);
  });

  it('Card-07：thinking=off → 注入 thinking:{type:"disabled"}', async () => {
    let captured: string | null = null;
    const port = await startServer((_req, res, body) => {
      captured = body;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p = createAnthropicProvider({ ...cfg, thinking: 'off', baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq());
    const sent = JSON.parse(captured!) as Record<string, unknown>;
    expect(sent.thinking).toEqual({ type: 'disabled' });
  });

  it('Card-07：thinking=on → 注入 thinking:{type:"enabled",budget_tokens}', async () => {
    let captured: string | null = null;
    const port = await startServer((_req, res, body) => {
      captured = body;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p = createAnthropicProvider({ ...cfg, thinking: 'on', baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq());
    const sent = JSON.parse(captured!) as Record<string, unknown>;
    expect(sent.thinking).toEqual({ type: 'enabled', budget_tokens: expect.any(Number) });
  });

  it('流式：stop_reason=max_tokens 归一为 length（DEC stitch 回路回归）', async () => {
    const events = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_3","role":"assistant","usage":{"input_tokens":12}}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你"}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":3}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
    ];
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'text/event-stream');
      let i = 0;
      const timer = setInterval(() => {
        if (i < events.length) res.write(events[i++] + '\n\n');
        else {
          clearInterval(timer);
          res.end();
        }
      }, 5);
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq({ onDelta: () => {} }));
    expect(r.finishReason).toBe('length');
  });

  // ===== S0-B：协议无关重试/错误分类 + 流式失败语义 + redirect 策略 =====

  it('S0-B retry：401 → 不重试，一次请求即抛 ProviderError status 401', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 401;
      res.end('unauthorized');
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toMatchObject({ name: 'ProviderError', status: 401 });
    expect(count).toBe(1);
  });

  it('S0-B retry：403 → 不重试', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 403;
      res.end('forbidden');
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toMatchObject({ name: 'ProviderError', status: 403 });
    expect(count).toBe(1);
  });

  it.each([400, 404])('S0-B 验收修正：%i 非瞬态 HTTP 状态 → 不重试，一次请求即抛（沿旧 kind other 立抛行为）', async (status) => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = status;
      res.end('client error');
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toMatchObject({ name: 'ProviderError', status });
    expect(count).toBe(1);
  });

  it('S0-B retry：连接拒绝（server 未启动端口）→ 不重试，ProviderError kind network', async () => {
    // 起一个 server 拿到端口后立即关闭 → 该端口无监听（连接拒绝）
    const dead = await startServer(() => {});
    await new Promise<void>((r) => servers[0]!.close(() => r()));
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${dead}/v1` });
    await expect(p.complete(baseReq())).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('network');
      return true;
    });
  });

  it.each([429, 500, 502, 503, 504, 529])('S0-B retry：%i → 重试至 3 次后抛', async (status) => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = status;
      res.end('err');
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(3);
  });

  it.each([408, 505])('S4-R0 retry：%i → 重试至 3 次后抛（瞬态集扩容协议路径）', async (status) => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = status;
      res.end('err');
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(3);
  });

  it('S0-B 流式：首个 delta 下发后连接中断 → 不重试，ProviderError kind stream_interrupted', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.setHeader('content-type', 'text/event-stream');
      res.write('event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","usage":{"input_tokens":1}}}\n\n');
      res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"你"}}\n\n');
      setTimeout(() => res.destroy(), 20);
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq({ onDelta: () => {} }))).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('stream_interrupted');
      return true;
    });
    expect(count).toBe(1);
  });

  it('S0-B 流式：SSE error 事件 → 显式失败 kind stream_interrupted（message 含 overloaded）', async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'text/event-stream');
      res.write('event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","usage":{"input_tokens":1}}}\n\n');
      res.write('event: error\ndata: {"type":"error","error":{"message":"overloaded"}}\n\n');
      res.end();
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq({ onDelta: () => {} }))).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('stream_interrupted');
      expect(e.message).toContain('overloaded');
      return true;
    });
  });

  it('S0-B 流式：首增量前失败（无 delta）→ 沿旧语义整次重试，count===2 成功', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      if (count === 1) {
        res.destroy();
        return;
      }
      res.setHeader('content-type', 'text/event-stream');
      res.write('event: message_start\ndata: {"type":"message_start","message":{"id":"m","role":"assistant","usage":{"input_tokens":1}}}\n\n');
      res.write('event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"好"}}\n\n');
      res.write('event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n');
      res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
      res.end();
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq({ onDelta: () => {} }));
    expect(r.text).toBe('好');
    expect(count).toBe(2);
  });

  it('S0-B redirect：非流式 302 → fetch 拒绝跟随，请求计数===1', async () => {
    let count = 0;
    const port = await startServer((req, res) => {
      count++;
      if (count === 1) {
        res.statusCode = 302;
        res.setHeader('location', `http://127.0.0.1:${(req.socket.localPort)}${req.url}`);
        res.end();
      } else {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      }
    });
    const p = createAnthropicProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(1);
  });
});
