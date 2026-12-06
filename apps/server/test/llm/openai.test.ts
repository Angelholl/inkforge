import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { createOpenAiProvider } from '../../src/llm/openai';
import { ProviderError, type CompletionRequest, type LlmProvider } from '../../src/llm/types';
import type { ProviderConfig } from '../../src/config';

const cfg: ProviderConfig = {
  name: 'local',
  baseURL: 'http://127.0.0.1:0/v1', // 每个用例起随机端口后覆盖
  apiKey: 'sk-test',
  model: 'deepseek-chat',
  contextWindow: 65536,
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
  id: 'chatcmpl_1',
  object: 'chat.completion',
  model: 'deepseek-chat',
  choices: [{ index: 0, message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
};

/** 手写 SSE 帧：每帧 data: {...}\n\n，末尾 data: [DONE]\n\n */
const sseFrame = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const DONE_FRAME = 'data: [DONE]\n\n';

const chunk = (delta: Record<string, unknown>, finish: string | null = null) =>
  ({ id: 'c', object: 'chat.completion.chunk', choices: [{ index: 0, delta, finish_reason: finish }] });

function streamServer(frames: string[]): Promise<number> {
  return startServer((_req, res) => {
    res.setHeader('content-type', 'text/event-stream');
    let i = 0;
    const timer = setInterval(() => {
      if (i < frames.length) res.write(frames[i++]);
      else {
        clearInterval(timer);
        res.end();
      }
    }, 5);
  });
}

describe('openai provider', () => {
  it('非流式 200 → text/usage/finishReason 映射正确', async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p: LlmProvider = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq());
    expect(r.text).toBe('你好');
    expect(r.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(r.finishReason).toBe('stop');
  });

  it("非流式 finish_reason 'length' → 原样透传（stitch 回路词汇恒等）", async () => {
    const port = await startServer((_req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ ...CANNED, choices: [{ ...CANNED.choices[0], finish_reason: 'length' }] }));
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq());
    expect(r.finishReason).toBe('length');
  });

  it('流式多 chunk + [DONE] → text 拼接、onDelta 逐段回调、usage 取自末 usage chunk（choices 空数组）', async () => {
    const frames = [
      sseFrame(chunk({ content: '你' })),
      sseFrame(chunk({ content: '好' })),
      sseFrame(chunk({ content: '啊' }, 'stop')),
      sseFrame({ id: 'c', object: 'chat.completion.chunk', choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } }),
      DONE_FRAME,
    ];
    const port = await streamServer(frames);
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const deltas: string[] = [];
    const r = await p.complete(baseReq({ onDelta: (t) => deltas.push(t) }));
    expect(deltas).toEqual(['你', '好', '啊']);
    expect(r.text).toBe('你好啊');
    expect(r.usage).toEqual({ promptTokens: 12, completionTokens: 3 });
    expect(r.finishReason).toBe('stop');
  });

  it('流式无 usage 帧（端点不支持 include_usage）→ tokens 0 不炸、text 完整', async () => {
    const frames = [
      sseFrame(chunk({ content: '你' })),
      sseFrame(chunk({ content: '好啊' }, 'stop')),
      DONE_FRAME,
    ];
    const port = await streamServer(frames);
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    const r = await p.complete(baseReq({ onDelta: () => {} }));
    expect(r.text).toBe('你好啊');
    expect(r.usage).toEqual({ promptTokens: 0, completionTokens: 0 });
    expect(r.finishReason).toBe('stop');
  });

  it("流式 error chunk → ProviderError kind 'stream_interrupted'，不重试（计数 1）", async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.setHeader('content-type', 'text/event-stream');
      res.write(sseFrame(chunk({ content: '你' })));
      res.write(sseFrame({ error: { message: 'overloaded' } }));
      res.end();
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq({ onDelta: () => {} }))).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('stream_interrupted');
      expect(e.message).toContain('openai SSE error');
      return true;
    });
    expect(count).toBe(1);
  });

  it('流式首增量后连接中断 → 不重试 stream_interrupted（deltaSent 语义对齐 anthropic）', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.setHeader('content-type', 'text/event-stream');
      res.write(sseFrame(chunk({ content: '你' })));
      setTimeout(() => res.destroy(), 20);
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq({ onDelta: () => {} }))).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('stream_interrupted');
      return true;
    });
    expect(count).toBe(1);
  });

  it('429 → 重试 3 次', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 429;
      res.end('rate limited');
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(3);
  });

  it('401 → 一次即抛', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 401;
      res.end('unauthorized');
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toMatchObject({ name: 'ProviderError', status: 401 });
    expect(count).toBe(1);
  });

  it("400 → 一次即抛 kind 'other' 带 status", async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 400;
      res.end('bad request');
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('other');
      expect(e.status).toBe(400);
      expect(e.message).toContain('openai http 400');
      return true;
    });
    expect(count).toBe(1);
  });

  it('408 → 重试 3 次（R0 瞬态扩容在 openai 路径生效）', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 408;
      res.end('timeout');
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(3);
  });

  it('302 redirect → 拒绝跟随一次即抛（redirect:\'error\' + isRedirectRejection）', async () => {
    let count = 0;
    const port = await startServer((_req, res) => {
      count++;
      res.statusCode = 302;
      res.setHeader('location', 'http://evil.example.com/steal');
      res.end();
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await expect(p.complete(baseReq())).rejects.toBeInstanceOf(ProviderError);
    expect(count).toBe(1);
  });

  it('连接拒绝 → ProviderError kind network，message 含 cause.code，不重试', async () => {
    // 死端口（ECONNREFUSED）：断言 kind/message 形态
    const dead = await startServer(() => {});
    await new Promise<void>((r) => servers[0]!.close(() => r()));
    const pDead = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${dead}/v1` });
    await expect(pDead.complete(baseReq())).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('network');
      expect(e.message).toContain('openai network error');
      expect(e.message).toContain('ECONNREFUSED');
      return true;
    });
    // 连接层计数（socket 级销毁，cause.code=ECONNRESET）：断言不重试 count===1
    let count = 0;
    const destroyPort = await new Promise<number>((resolve) => {
      const s = http.createServer();
      s.on('connection', (sock) => {
        count++;
        sock.destroy();
      });
      servers.push(s);
      s.listen(0, '127.0.0.1', () => resolve((s.address() as { port: number }).port));
    });
    const pReset = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${destroyPort}/v1` });
    await expect(pReset.complete(baseReq())).rejects.toSatisfy((e: ProviderError) => {
      expect(e).toBeInstanceOf(ProviderError);
      expect(e.kind).toBe('network');
      expect(e.message).toContain('ECONNRESET');
      return true;
    });
    expect(count).toBe(1);
  });

  it('请求形状断言：system/user 两消息、max_tokens、temperature/top_p、stream 标志、头 Authorization: Bearer、无 x-api-key、URL /chat/completions', async () => {
    let captured: { url: string; headers: http.IncomingHttpHeaders; body: string } | null = null;
    const port = await startServer((req, res, body) => {
      captured = { url: req.url ?? '', headers: req.headers, body };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq());
    expect(captured!.url).toBe('/v1/chat/completions');
    expect(captured!.headers['authorization']).toBe('Bearer sk-test');
    expect(captured!.headers['x-api-key']).toBeUndefined();
    const sent = JSON.parse(captured!.body) as Record<string, unknown>;
    expect(sent.model).toBe('deepseek-chat');
    expect(sent.messages).toEqual([
      { role: 'system', content: '<system 文本>' },
      { role: 'user', content: '<user 文本>' },
    ]);
    expect(sent.max_tokens).toBe(512);
    expect(sent.temperature).toBe(0.9);
    expect(sent.top_p).toBe(0.9);
    expect(sent.stream).toBe(false);
  });

  it('流式请求 stream=true + stream_options.include_usage；非流式无 stream_options', async () => {
    let captured: string | null = null;
    const frames = [sseFrame(chunk({ content: '好' }, 'stop')), DONE_FRAME];
    const port = await startServer((_req, res, body) => {
      captured = body;
      res.setHeader('content-type', 'text/event-stream');
      let i = 0;
      const timer = setInterval(() => {
        if (i < frames.length) res.write(frames[i++]);
        else {
          clearInterval(timer);
          res.end();
        }
      }, 5);
    });
    const p = createOpenAiProvider({ ...cfg, baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq({ onDelta: () => {} }));
    const sent = JSON.parse(captured!) as Record<string, unknown>;
    expect(sent.stream).toBe(true);
    expect(sent.stream_options).toEqual({ include_usage: true });
  });

  it('cfg.thinking 设置 → 请求体零 thinking 键（Anthropic 专属不泄漏）', async () => {
    let captured: string | null = null;
    const port = await startServer((_req, res, body) => {
      captured = body;
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(CANNED));
    });
    const p = createOpenAiProvider({ ...cfg, thinking: 'on', baseURL: `http://127.0.0.1:${port}/v1` });
    await p.complete(baseReq());
    const sent = JSON.parse(captured!) as Record<string, unknown>;
    expect('thinking' in sent).toBe(false);
  });
});
