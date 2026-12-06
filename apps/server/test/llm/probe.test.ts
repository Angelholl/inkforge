import http from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as anthropicModule from '../../src/llm/anthropic';
import { REALTEST_TIMEOUT_MS, testProfile } from '../../src/llm/probe';
import type { LlmProfile } from '../../src/llm/providers-file';
import type { ProviderConfig } from '../../src/config';
import type { CompletionRequest } from '../../src/llm/types';

// 卡 S2-B 用例3/7（D4B 红线）：捕获 createAnthropicProvider().complete() 收到的 timeoutMs——
// 包装而非替换（inner 真跑），记录入参后透传；probe.ts 经本 mock 拿到包装版 provider。
vi.mock('../../src/llm/anthropic', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../../src/llm/anthropic')>();
  let lastTimeoutMs: number | undefined;
  return {
    ...mod,
    __lastTimeoutMs: () => lastTimeoutMs, // 测试断言入口（用例3/7：===180000）
    createAnthropicProvider: (cfg: ProviderConfig) => {
      const inner = mod.createAnthropicProvider(cfg);
      return {
        complete: async (req: CompletionRequest) => {
          lastTimeoutMs = req.timeoutMs;
          return inner.complete(req);
        },
      };
    },
  };
});

const lastTimeoutMs = () =>
  (anthropicModule as unknown as { __lastTimeoutMs?: () => number | undefined }).__lastTimeoutMs?.();

const prof = (baseUrl: string, over: Partial<LlmProfile> = {}): LlmProfile => ({
  id: 'p_probe',
  label: 't',
  protocol: 'anthropic',
  baseUrl,
  keyRef: 'sk-probe-secret',
  model: 'iq3_xxs',
  ...over,
});

const CANNED = {
  id: 'msg_1',
  type: 'message',
  role: 'assistant',
  model: 'iq3_xxs',
  content: [{ type: 'text', text: '你好' }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 12, output_tokens: 3 },
};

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

/** 双端点 stub：GET=/models 分路，POST=/messages 分路（返回 chatCount 请求计数，用例1/4 钉） */
async function startDualServer(opts: {
  onModels: (res: http.ServerResponse) => void;
  onChat: (res: http.ServerResponse) => void;
}) {
  let chatCount = 0;
  const port = await startServer((req, res) => {
    if (req.method === 'POST') {
      chatCount++;
      // 消费请求体，防连接悬挂
      req.resume();
      req.on('end', () => opts.onChat(res));
      return;
    }
    req.resume();
    opts.onModels(res);
  });
  return { port, chatCount: () => chatCount };
}

describe('testProfile 双层连接测试（S2-B）', () => {
  it('用例1：探活任意响应=通——上游 GET /models 404 → probe.ok===true 且 realTest 照常执行（chat 计数≥1）', async () => {
    const { port, chatCount } = await startDualServer({
      onModels: (res) => {
        res.statusCode = 404;
        res.end('nope');
      },
      onChat: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(r.probe.ok).toBe(true);
    expect(r.probe.detail).toContain('404');
    expect(chatCount()).toBeGreaterThanOrEqual(1);
    expect(r.realTest.ok).toBe(true);
    expect(JSON.stringify(r)).not.toContain('sk-probe-secret'); // 零 key 回传
  });

  it('用例2：真测成功——stub 极小 chat 回包 → realTest.ok===true、latencyMs≥0、detail 含回包内容标记', async () => {
    const { port } = await startDualServer({
      onModels: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
      },
      onChat: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(r.probe.detail).toContain('1 个模型');
    expect(r.realTest.ok).toBe(true);
    expect(r.realTest.latencyMs).toBeGreaterThanOrEqual(0);
    expect(r.realTest.detail).toContain('chat ok');
    expect(r.realTest.detail).toContain('你好'); // 回包内容标记
  });

  it('用例3+7：真测超时不沿用 10s——complete 收到 timeoutMs===REALTEST_TIMEOUT_MS（180000）；chat 延迟 200ms 冷启动慢响应通过', async () => {
    const { port } = await startDualServer({
      onModels: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [] }));
      },
      onChat: (res) => {
        setTimeout(() => {
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(CANNED));
        }, 200);
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(lastTimeoutMs()).toBe(REALTEST_TIMEOUT_MS);
    expect(REALTEST_TIMEOUT_MS).toBe(180000); // 钉值红线
    expect(r.realTest.ok).toBe(true);
  }, 10000);

  it('用例4：探活超时短路——GET 不响应（>PROBE_TIMEOUT_MS）→ probe.ok===false、realTest.detail===skip（探活未通过）、不发 chat', async () => {
    const { port, chatCount } = await startDualServer({
      onModels: () => {
        /* 故意不响应：探活 10s 真实等待后超时 */
      },
      onChat: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(r.probe.ok).toBe(false);
    expect(r.realTest.detail).toBe('skip（探活未通过）');
    expect(r.realTest.latencyMs).toBe(0);
    expect(r.realTest.ok).toBe(false);
    expect(chatCount()).toBe(0);
  }, 30000);

  it('用例5：真测失败——chat 401 → realTest.ok===false、detail 含 anthropic http 401', async () => {
    const { port } = await startDualServer({
      onModels: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [] }));
      },
      onChat: (res) => {
        res.statusCode = 401;
        res.end('unauthorized');
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(r.realTest.ok).toBe(false);
    expect(r.realTest.detail).toContain('anthropic http 401');
    expect(JSON.stringify(r)).not.toContain('sk-probe-secret');
  });

  it('用例8（D3B）：探活 401 分流——上游 GET /models 401 → probe.ok===true 且 detail 含 401，真测照常执行', async () => {
    const { port, chatCount } = await startDualServer({
      onModels: (res) => {
        res.statusCode = 401;
        res.end('unauthorized');
      },
      onChat: (res) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(CANNED));
      },
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`));
    expect(r.probe.ok).toBe(true);
    expect(r.probe.detail).toContain('401');
    expect(chatCount()).toBe(1);
    expect(r.realTest.ok).toBe(true);
  });
});

// 卡 S4-T：openai profile 双层按协议分支——层1 /models 收 Bearer（S4-D），层2 走 /chat/completions（S4-O）。
// 缺省 anthropic 分支零漂移由上方既有用例 1-8（全部 anthropic profile）哨兵。
describe('testProfile openai 协议分支（S4-T）', () => {
  const OPENAI_CANNED = {
    id: 'chatcmpl_1',
    object: 'chat.completion',
    model: 'iq3_xxs',
    choices: [{ index: 0, message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 12, completion_tokens: 3 },
  };

  /** openai 形态 stub：GET /models（校验 Bearer）、POST /chat/completions（校验 Bearer+messages 体）；其余 POST 一律 404——发错协议形态必红。 */
  async function startOpenAiServer(
    onChat: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void,
  ): Promise<{ port: number; chatCount: () => number }> {
    let chatCount = 0;
    const port = await startServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        expect(req.headers.authorization).toBe('Bearer sk-probe-secret'); // 层1 Bearer 鉴权头
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ data: [{ id: 'm1' }] }));
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        chatCount++;
        let raw = '';
        req.on('data', (c: Buffer) => (raw += c.toString()));
        req.on('end', () => {
          expect(req.headers.authorization).toBe('Bearer sk-probe-secret'); // 层2 Bearer 鉴权头
          expect(JSON.parse(raw)).toHaveProperty('messages'); // openai 形态请求体
          onChat(req, res, raw);
        });
        return;
      }
      // 错误协议路径（如 /v1/messages）→ 404：当前实现层2 硬编码 anthropic 会打到这里
      res.statusCode = 404;
      res.end('wrong protocol path');
    });
    return { port, chatCount: () => chatCount };
  }

  it('S4-T 用例1：openai profile 双层全通——层1 /models 收 Bearer、层2 /chat/completions 收 openai 体 → probe/realTest 双 ok', async () => {
    const { port, chatCount } = await startOpenAiServer((req, res) => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(OPENAI_CANNED));
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`, { protocol: 'openai' }));
    expect(r.probe.ok).toBe(true);
    expect(r.probe.detail).toContain('1 个模型'); // openai 形态 { data:[{id}] } 解析复用（S2 核验）
    expect(chatCount()).toBe(1); // 层2 打到 /chat/completions（非错误路径 404）
    expect(r.realTest.ok).toBe(true);
    expect(r.realTest.detail).toContain('chat ok');
    expect(r.realTest.detail).toContain('你好');
    expect(JSON.stringify(r)).not.toContain('sk-probe-secret'); // 零 key 回传
  });

  it('S4-T 用例2：openai profile 真测 401 → realTest.ok===false、detail 含 openai http 401、不 throw（D5B 数据形态）', async () => {
    const { port } = await startOpenAiServer((req, res) => {
      res.statusCode = 401;
      res.end('unauthorized');
    });
    const r = await testProfile(prof(`http://127.0.0.1:${port}/v1`, { protocol: 'openai' }));
    expect(r.realTest.ok).toBe(false);
    expect(r.realTest.detail).toContain('openai http 401');
    expect(JSON.stringify(r)).not.toContain('sk-probe-secret'); // 零 key 回传
  });
});
