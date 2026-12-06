import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChapterBlueprint } from '@inkforge/shared';
import { loadConfig } from '../../src/config';
import { openDb } from '../../src/db/open';
import { buildApp } from '../../src/app';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';
import { isRunEvent } from '../../src/worker/supervisor';

// ── 卡 S4-E2 用例 1：isRunEvent 守卫单测（四种合法形状 true；缺 runId/未知 type/非对象 false）──
describe('isRunEvent（S4-E2 用例1）', () => {
  const mk = (type: string, runId = 'r1'): unknown => ({ type, runId, ts: new Date().toISOString(), message: 'm' });
  it('四种合法事件形状 → true', () => {
    expect(isRunEvent(mk('run.status'))).toBe(true);
    expect(isRunEvent(mk('step.status'))).toBe(true);
    expect(isRunEvent(mk('step.delta'))).toBe(true);
    expect(isRunEvent(mk('run.notice'))).toBe(true);
  });
  it('缺 runId / 未知 type / 非对象 → false', () => {
    expect(isRunEvent({ type: 'run.status' })).toBe(false);
    expect(isRunEvent({ runId: 'r1' })).toBe(false);
    expect(isRunEvent(mk('ready'))).toBe(false);
    expect(isRunEvent('str')).toBe(false);
    expect(isRunEvent(null)).toBe(false);
    expect(isRunEvent(42)).toBe(false);
  });
});

// ── 卡 S4-E2 用例 2：buildApp bus 注入——opts.bus 与 state.bus 同引用（SSE 订阅收到注入 bus 上发射的事件）──
describe('buildApp bus 注入（S4-E2 用例2，进程内半链路）', () => {
  let dir: string;
  let db: import('../../src/db/open').Database;
  const savedData = process.env.INKFORGE_DATA_DIR;
  const BP: ChapterBlueprint = { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] };

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-runnotice-bus-'));
    process.env.INKFORGE_DATA_DIR = dir;
  });
  afterAll(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    if (savedData === undefined) delete process.env.INKFORGE_DATA_DIR;
    else process.env.INKFORGE_DATA_DIR = savedData;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('注入 bus 上 emit run.notice → SSE /api/runs/:id/events 收到同事件', async () => {
    const config = loadConfig({ INKFORGE_DATA_DIR: dir, INKFORGE_MOCK: '1' });
    db = openDb(path.join(dir, 'inkforge.db'));
    const bus = new EventEmitter();
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db, bus });
    await app.listen({ port: 0, host: '127.0.0.1' });
    const port = (app.server.address() as { port: number }).port;
    const base = `http://127.0.0.1:${port}`;
    try {
      const book = await fetch(`${base}/api/books`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'bus注入书' }) });
      const bookId = (await book.json() as { id: string }).id;
      await fetch(`${base}/api/books/${bookId}/chapters/1/blueprint`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: '第1章', blueprint: BP, targetChars: 100 }) });
      const gen = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bookId, fromChapter: 1, toChapter: 1 }) });
      expect(gen.status).toBe(202);
      const runId = (await gen.json() as { runId: string }).runId;
      // SSE 订阅（bus 注入缝：bus.emit(runId, e) 应直达该订阅）
      const res = await fetch(`${base}/api/runs/${runId}/events`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let snapshotSeen = false;
      const notice = { type: 'run.notice', runId, code: 'config_hot_reload_invalid', message: 'providers 热载校验失败，保留旧份', ts: new Date().toISOString() };
      bus.emit(runId, notice);
      const deadline = Date.now() + 10000;
      let gotNotice = false;
      for (;;) {
        if (Date.now() > deadline) break;
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        if (buf.includes('event: snapshot')) snapshotSeen = true;
        for (const frame of buf.split('\n\n')) {
          const evLine = frame.split('\n').find((l) => l.startsWith('event: '));
          const dataLine = frame.split('\n').find((l) => l.startsWith('data: '));
          if (evLine === 'event: run.notice' && dataLine) {
            const parsed = JSON.parse(dataLine.slice(6)) as { type: string; code: string; runId: string };
            expect(parsed.code).toBe('config_hot_reload_invalid');
            expect(parsed.runId).toBe(runId);
            gotNotice = true;
          }
        }
        if (gotNotice) break;
      }
      try {
        await reader.cancel();
      } catch {
        /* ignore */
      }
      expect(snapshotSeen).toBe(true);
      expect(gotNotice).toBe(true);
    } finally {
      await app.close();
    }
  }, 30000);
});

// ── 卡 S4-E2 用例 3：e2e 双进程（沿 hot-switch spawn 手法）：run 进行中手改 providers.json 为 Q3 违规档且
//    bump configVersion → 下一章边界 worker 发 run.notice(config_hot_reload_invalid) → SSE 收到；run 按旧配置继续完成 ──
describe('S4-E2 双进程 e2e：手改 providers.json Q3 违规档 → run.notice 达 SSE', () => {
  interface Fixture { port: number; readonly chats: number; close: () => Promise<void> }

  /** canned anthropic Messages 端点（沿 hot-switch 手法；slowMs>0 撑住 inflight 窗口） */
  const startFixture = (slowMs = 0): Promise<Fixture> =>
    new Promise((resolve) => {
      let chats = 0;
      const s = http.createServer((req, res) => {
        let raw = '';
        req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
        req.on('end', () => {
          chats++;
          const body = JSON.parse(raw || '{}') as { system?: string; stream?: boolean };
          const text = (body.system ?? '').includes('OVERALL')
            ? 'OVERALL: 9'
            : (body.system ?? '').includes('连续性管理员')
              ? 'SUMMARY: 少年夜访故人。\nBEATS:\n- 夜访\nTHREADS:\n- [planted] 故人\nSTATE:\n少年={"位置":"客栈"}'
              : 'Draft: 主角抵达镇上，夜里与故人会面密谈，暗流涌动。'.repeat(10);
          const slow = slowMs > 0 && !(body.system ?? '').includes('OVERALL') && !(body.system ?? '').includes('连续性管理员');
          if (!body.stream) {
            const send = (): void => {
              res.setHeader('content-type', 'application/json');
              res.end(JSON.stringify({ content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 10, output_tokens: 20 } }));
            };
            if (slow) setTimeout(send, slowMs);
            else send();
            return;
          }
          res.setHeader('content-type', 'text/event-stream');
          const sse = (event: string, data: unknown): void => { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
          sse('message_start', { type: 'message_start', message: { id: 'm', role: 'assistant', usage: { input_tokens: 10 } } });
          const chunks = slow ? Math.ceil(text.length / 20) : 1;
          let i = 0;
          const tick = (): void => {
            if (i < chunks) {
              sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: text.slice(i * 20, ++i * 20) } });
              setTimeout(tick, slow ? slowMs : 0);
            } else {
              sse('message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } });
              sse('message_stop', { type: 'message_stop' });
              res.end();
            }
          };
          tick();
        });
      });
      s.listen(0, '127.0.0.1', () => {
        const port = (s.address() as { port: number }).port;
        resolve({ port, get chats() { return chats; }, close: () => new Promise<void>((r) => { s.close(() => r()); }) });
      });
    });

  let root: string;
  let fx: Fixture;
  let port: number;
  let child: import('node:child_process').ChildProcess | null = null;
  const savedEnv: Record<string, string | undefined> = {};
  const providersPath = (): string => path.join(root, 'providers.json');

  const api = async (method: string, url: string, payload?: unknown): Promise<{ statusCode: number; body: unknown }> => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: payload !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    const text = await res.text();
    let body: unknown = text;
    try { body = JSON.parse(text); } catch { /* keep text */ }
    return { statusCode: res.status, body };
  };

  const waitHealth = async (): Promise<void> => {
    const dl = Date.now() + 90000;
    for (;;) {
      try {
        const r = await api('GET', '/api/health');
        if (r.statusCode === 200) return;
      } catch { /* not up yet */ }
      if (Date.now() > dl) throw new Error('service health 超时');
      await new Promise((r) => setTimeout(r, 500));
    }
  };

  const pollRunStatus = async (runId: string, want: string[], timeoutMs: number): Promise<{ status: string; error?: string }> => {
    const dl = Date.now() + timeoutMs;
    for (;;) {
      const r = await api('GET', `/api/runs/${runId}`);
      const run = r.body as { status: string; error?: string };
      if (want.includes(run.status)) return run;
      if (Date.now() > dl) return run;
      await new Promise((r2) => setTimeout(r2, 300));
    }
  };

  const waitChDraftInflight = async (runId: string, bookId: string, chapterNo: number): Promise<void> => {
    const book = await api('GET', `/api/books/${bookId}`);
    const chapters = (book.body as { chapters: Array<{ id: string; chapterNo: number }> }).chapters;
    const chId = chapters.find((c) => c.chapterNo === chapterNo)!.id;
    const dl = Date.now() + 60000;
    for (;;) {
      const r = await api('GET', `/api/runs/${runId}`);
      const steps = (r.body as { steps?: Array<{ step: string; status: string; chapterId: string }> }).steps ?? [];
      if (steps.some((s) => s.step === 'draft' && s.status === 'inflight' && s.chapterId === chId)) return;
      const run = r.body as { status: string };
      if (['done', 'failed', 'cancelled', 'paused'].includes(run.status)) throw new Error(`章 ${chapterNo} 等待 inflight 时 run 已 ${run.status}`);
      if (Date.now() > dl) throw new Error('等 ch draft inflight 超时');
      await new Promise((r2) => setTimeout(r2, 200));
    }
  };

  /** SSE 流客户端（raw http）：收集 event 帧，直到谓词命中或超时 */
  const collectSse = async (runId: string, until: (buf: string) => boolean, timeoutMs: number): Promise<string> => {
    return new Promise((resolve, reject) => {
      const req = http.get({ host: '127.0.0.1', port, path: `/api/runs/${runId}/events` }, (res) => {
        let buf = '';
        res.on('data', (c: Buffer) => {
          buf += c.toString('utf8');
          if (until(buf)) {
            req.destroy();
            resolve(buf);
          }
        });
        res.on('error', () => { if (until(buf)) resolve(buf); });
        res.on('end', () => resolve(buf));
      });
      req.on('error', (e) => { if (until('')) reject(e); });
      setTimeout(() => { req.destroy(); resolve(''); }, timeoutMs);
    });
  };

  beforeAll(async () => {
    fx = await startFixture(300); // 慢速分块：撑住 ch1 inflight 窗口供中途手改
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-runnotice-e2e-'));
    const dataDir = path.join(root, 'data');
    const configPath = path.join(root, 'config.json');
    port = 8795; // L-20261206-02：非默认端口（8787/8788 禁用）
    // 隔离纪律启动前断言：断言不过拒启动
    if (path.resolve(dataDir) === path.resolve('apps/server/data')) throw new Error('隔离断言失败：dataDir 指向主库');
    if (port === 8787 || port === 8788) throw new Error('隔离断言失败：端口与主服务冲突');
    savedEnv.INKFORGE_DATA_DIR = process.env.INKFORGE_DATA_DIR;
    savedEnv.INKFORGE_PROVIDERS_FILE = process.env.INKFORGE_PROVIDERS_FILE;
    savedEnv.INKFORGE_CONFIG_FILE = process.env.INKFORGE_CONFIG_FILE;
    savedEnv.INKFORGE_PORT = process.env.INKFORGE_PORT;
    savedEnv.INKFORGE_MOCK = process.env.INKFORGE_MOCK;
    delete process.env.INKFORGE_DATA_DIR;
    delete process.env.INKFORGE_PROVIDERS_FILE;
    delete process.env.INKFORGE_CONFIG_FILE;
    delete process.env.INKFORGE_PORT;
    delete process.env.INKFORGE_MOCK;
    // v1 合法档：单 profile 指向 fixture
    writeProvidersFileAtomic(
      {
        schemaVersion: 1,
        configVersion: 1,
        profiles: [{ id: 'p_a', label: 'a', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${fx.port}/v1`, keyRef: 'k-e2e', model: 'm-a' }],
        roles: { defaultProfileId: 'p_a', overrides: {} },
      },
      providersPath(),
    );
    const { spawn } = await import('node:child_process');
    const spawnEnv: NodeJS.ProcessEnv = {
      ...process.env,
      INKFORGE_DATA_DIR: dataDir,
      INKFORGE_PROVIDERS_FILE: providersPath(),
      INKFORGE_CONFIG_FILE: configPath,
      INKFORGE_PORT: String(port),
    };
    delete spawnEnv.INKFORGE_TEST_NO_MAIN; // 服务/worker 子进程真实启动入口
    child = spawn(process.execPath, ['--import', 'tsx', 'src/index.ts'], { cwd: process.cwd(), env: spawnEnv, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout?.on('data', (c: Buffer) => (out += c.toString()));
    child.stderr?.on('data', (c: Buffer) => (out += c.toString()));
    await waitHealth();
    const pidPath = path.join(dataDir, 'worker.pid');
    const dl = Date.now() + 30000;
    while (!fs.existsSync(pidPath)) {
      if (Date.now() > dl) throw new Error(`worker.pid 未出现；输出：${out.slice(-500)}`);
      await new Promise((r) => setTimeout(r, 200));
    }
  }, 120000);

  afterAll(async () => {
    if (child) {
      try {
        const { execSync } = await import('node:child_process');
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' }); // 启动-查杀同脚本（含 worker 孙进程树）
      } catch {
        child.kill();
      }
    }
    await fx?.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (root) {
      // Windows：taskkill 后子进程句柄释放有延迟，rmSync 带限次重试（清理保证完成）
      for (let i = 0; i < 10; i++) {
        try {
          fs.rmSync(root, { recursive: true, force: true });
          break;
        } catch {
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
  });

  it('用例3：ch1 inflight 中手改 providers.json 为 Q3 违规档（bump configVersion）→ 下一章边界发 run.notice(config_hot_reload_invalid) 达 SSE，run 按旧配置完成', async () => {
    const BP: ChapterBlueprint = { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] };
    const book = await api('POST', '/api/books', { title: 'run.notice 书' });
    expect(book.statusCode).toBe(201);
    const bookId = (book.body as { id: string }).id;
    for (const no of [1, 2]) {
      const bp = await api('PUT', `/api/books/${bookId}/chapters/${no}/blueprint`, { title: `第${no}章`, blueprint: BP, targetChars: 500 });
      expect(bp.statusCode).toBe(200);
    }
    const gen = await api('POST', '/api/runs', { bookId, fromChapter: 1, toChapter: 2 });
    expect(gen.statusCode).toBe(202);
    const runId = (gen.body as { runId: string }).runId;
    await waitChDraftInflight(runId, bookId, 1);
    // ch1 draft inflight 中：SSE 订阅先挂上，再手改 providers.json 为 Q3 违规档（同 baseUrl 不同 model）且 bump 版本
    const sseDone = collectSse(runId, (buf) => buf.includes('event: run.notice') && buf.includes('config_hot_reload_invalid'), 180000);
    await new Promise((r) => setTimeout(r, 500)); // 等 SSE 连接建立
    const bad: ProvidersFile = {
      schemaVersion: 1,
      configVersion: 2,
      profiles: [
        { id: 'p_x', label: 'x', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${fx.port}/v1`, keyRef: 'k', model: 'mx' },
        { id: 'p_y', label: 'y', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${fx.port}/v1/`, keyRef: 'k', model: 'my' }, // Q3：同 baseUrl 不同 model
      ],
      roles: { defaultProfileId: 'p_x', overrides: { drafter: { profileId: 'p_y' } } },
    };
    writeProvidersFileAtomic(bad, providersPath());
    const buf = await sseDone;
    expect(buf).toContain('event: run.notice');
    expect(buf).toContain('config_hot_reload_invalid');
    // run 按旧配置继续完成
    const fin = await pollRunStatus(runId, ['done', 'failed'], 120000);
    expect(`${fin.status}:${fin.error ?? ''}`).toBe('done:');
    expect(fx.chats).toBeGreaterThan(0);
  }, 240000);
});
