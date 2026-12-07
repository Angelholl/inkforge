import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ChapterBlueprint } from '@inkforge/shared';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { upsertBlueprint } from '../../src/db/repositories/chapters';
import { createRun, getRun, listSteps } from '../../src/db/repositories/runs';
import { runQueueLoop } from '../../src/worker/queue';
import { makeMockDraft, createDefaultMockProvider } from '../../src/llm/mock';
import {
  loadHotReload,
  writeProvidersFileAtomic,
  type ProvidersFile,
} from '../../src/llm/providers-file';

// 卡 S3-A 单测 1-3（loadHotReload 语义）——e2e 隔离纪律：providers 文件指 tmp，env 还原于 afterAll
let dir: string;
const savedP = process.env.INKFORGE_PROVIDERS_FILE;
const pFile = (): string => path.join(dir, 'providers.json');

const baseFile = (configVersion: number): ProvidersFile => ({
  schemaVersion: 1,
  configVersion,
  profiles: [
    { id: 'p_a', label: 'a', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:9001/v1', keyRef: 'k1', model: 'ma' },
    { id: 'p_b', label: 'b', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:9002/v1', keyRef: 'k2', model: 'mb' },
  ],
  roles: { defaultProfileId: 'p_a', overrides: { drafter: { profileId: 'p_b' } } },
});

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-hotswitch-unit-'));
  process.env.INKFORGE_PROVIDERS_FILE = pFile();
  writeProvidersFileAtomic(baseFile(1), pFile());
});

afterAll(() => {
  if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('loadHotReload（S3-A 单测 1-3）', () => {
  it('用例1：configVersion 相同 → changed:false 且 file===current', () => {
    const current = baseFile(1);
    const hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(false);
    expect(hr.file).toBe(current);
    expect(hr.invalid).toBeUndefined();
  });

  it('用例2：手改文件合法新档 → changed:true 且 file 为新（对 PUT 和手改文件都生效）', () => {
    const current = baseFile(1);
    writeProvidersFileAtomic({ ...baseFile(2), profiles: [{ id: 'p_a', label: 'a2', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:9009/v1', keyRef: 'k9', model: 'ma2' }], roles: { defaultProfileId: 'p_a', overrides: {} } }, pFile());
    const hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(true);
    expect(hr.invalid).toBeUndefined();
    expect(hr.file).not.toBe(current);
    expect(hr.file.configVersion).toBe(2);
    expect(hr.file.profiles[0].model).toBe('ma2');
  });

  it('用例3：文件损坏（非法 JSON）/校验失败（defaultProfileId 悬空）/Q3 违规档 → changed:false + invalid 非空，current 原样', () => {
    const current = baseFile(1);
    // 非法 JSON
    fs.writeFileSync(pFile(), '{not json');
    let hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(false);
    expect(hr.file).toBe(current);
    expect(hr.invalid).not.toBe('');
    expect(hr.invalid).toBeTruthy();
    // 校验失败：defaultProfileId 悬空
    writeProvidersFileAtomic({ ...baseFile(3), roles: { defaultProfileId: 'p_ghost', overrides: {} } }, pFile());
    hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(false);
    expect(hr.file).toBe(current);
    expect(hr.invalid).toBeTruthy();
    // Q3 违规档：同 baseUrl 不同 model
    writeProvidersFileAtomic(
      {
        schemaVersion: 1,
        configVersion: 4,
        profiles: [
          { id: 'p_x', label: 'x', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:9003/v1', keyRef: 'k', model: 'mx' },
          { id: 'p_y', label: 'y', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:9003/v1/', keyRef: 'k', model: 'my' },
        ],
        roles: { defaultProfileId: 'p_x', overrides: { drafter: { profileId: 'p_y' } } },
      },
      pFile(),
    );
    hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(false);
    expect(hr.file).toBe(current);
    expect(hr.invalid).toBeTruthy();
    // 缺失文件也走 invalid
    fs.rmSync(pFile());
    hr = loadHotReload(current, pFile());
    expect(hr.changed).toBe(false);
    expect(hr.file).toBe(current);
    expect(hr.invalid).toBeTruthy();
  });
});

// ── S3-A 集成（进程内队列 rig）：fixture A/B canned anthropic SSE；用例 4 热载面隔离 + 用例 9 溯源三键 ──
const BP: ChapterBlueprint = { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] };
const SUMMARY_TEXT = `SUMMARY: 主角抵达镇上，发现告示与故人相关，夜里与故人会面密谈。
BEATS:
- 抵达镇上
- 读告示
- 夜访故人
THREADS:
- [planted] 告示背后的势力
STATE:
少年={"位置":"客栈","持有":["告示内容"]}`;

interface Fixture {
  port: number;
  chats: Array<{ model?: string; system?: string }>;
  close: () => Promise<void>;
}

/** canned anthropic Messages 端点（POST /messages SSE；按 system 关键词路由 qc/summarize/正文步）；slowMs>0 时正文步分块延迟（撑住 inflight 窗口） */
function startAnthropicFixture(slowMs = 0): Promise<Fixture> {
  return new Promise((resolve) => {
    const chats: Fixture['chats'] = [];
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString('utf8')));
      req.on('end', () => {
        const body = JSON.parse(raw || '{}') as { model?: string; system?: string; stream?: boolean };
        chats.push({ model: body.model, system: body.system });
        const text = (body.system ?? '').includes('OVERALL')
          ? 'OVERALL: 9'
          : (body.system ?? '').includes('连续性管理员')
            ? SUMMARY_TEXT
            : makeMockDraft(1);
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
        const sse = (event: string, data: unknown): void => {
          res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
        };
        sse('message_start', { type: 'message_start', message: { id: 'm', role: 'assistant', usage: { input_tokens: 10 } } });
        const chunks = slow ? Math.ceil(text.length / 20) : 1;
        let i = 0;
        const tick = (): void => {
          if (i < chunks) {
            const piece = text.slice(i * 20, ++i * 20);
            sse('content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: piece } });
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
      resolve({
        port,
        chats,
        close: () =>
          new Promise<void>((r) => {
            s.close(() => r());
          }),
      });
    });
  });
}

describe('S3-A 集成（进程内 rig）：热载面隔离 + 溯源三键', () => {
  let dir: string;
  let db: Database;
  let fx: Fixture;
  let ac: AbortController;
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;
  const savedData = process.env.INKFORGE_DATA_DIR;
  const pFile = (): string => path.join(dir, 'providers.json');

  const providersFileFor = (baseUrl: string, configVersion: number): ProvidersFile => ({
    schemaVersion: 1,
    configVersion,
    profiles: [{ id: 'p_a', label: 'a', protocol: 'anthropic', baseUrl, keyRef: 'k', model: 'm-a' }],
    roles: { defaultProfileId: 'p_a', overrides: {} },
  });

  beforeAll(async () => {
    process.env.INKFORGE_TEST_NO_MAIN = '1'; // import worker/main 复用 buildRoleProviders 不启动入口
    const { buildRoleProviders } = await import('../../src/worker/main');
    fx = await startAnthropicFixture();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-hotswitch-queue-'));
    process.env.INKFORGE_PROVIDERS_FILE = pFile();
    process.env.INKFORGE_DATA_DIR = dir;
    writeProvidersFileAtomic(providersFileFor(`http://127.0.0.1:${fx.port}/v1`, 1), pFile());
    db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    const bookId = createBook(db, { title: '热载书' }).id;
    for (const no of [1, 2]) {
      upsertBlueprint(db, { bookId, chapterNo: no, title: `第${no}章`, blueprint: BP, targetChars: 500 });
    }
    const run = createRun(db, { bookId, mode: 'generate', chapterScope: { from: 1, to: 2 } });
    const config = loadConfig({ INKFORGE_DATA_DIR: dir });
    expect(config.mock).toBe(false); // mock 门控外才热载（D-S3-2）
    const portBefore = config.port;
    const dataDirBefore = config.dataDir;
    const mockBefore = config.mock;
    const providers = await buildRoleProviders(config, () => createDefaultMockProvider());
    ac = new AbortController();
    void runQueueLoop({ db, provider: providers.drafter, providers, config, emit: () => {} }, ac.signal);
    // 等 ch1 draft inflight → 手改文件升版（对 PUT 和手改文件都生效）
    const deadline = Date.now() + 20000;
    for (;;) {
      const steps = listSteps(db, run.id);
      const ch1Row = db.prepare('SELECT id FROM chapters WHERE book_id=? AND chapter_no=1').get(bookId) as { id: string } | undefined;
      const ch1Draft = steps.find((s) => s.step === 'draft' && s.chapterId === ch1Row?.id);
      if (ch1Draft && ch1Draft.status === 'inflight') break;
      if (Date.now() > deadline) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    writeProvidersFileAtomic(providersFileFor(`http://127.0.0.1:${fx.port}/v1`, 2), pFile());
    // 等 run done
    const dl2 = Date.now() + 60000;
    for (;;) {
      const r = getRun(db, run.id)!;
      if (r.status === 'done' || r.status === 'failed') {
        expect(`${r.status}:${r.error ?? ''}`).toBe('done:');
        break;
      }
      if (Date.now() > dl2) break;
      await new Promise((r2) => setTimeout(r2, 200));
    }
    ac.abort();
    // 用例 4：热载面隔离——config.llm 已换新，port/dataDir/mock 引用相等（启动期参数不入热通道）
    expect(config.llm.configVersion).toBe(2);
    expect(config.port).toBe(portBefore);
    expect(config.dataDir).toBe(dataDirBefore);
    expect(config.mock).toBe(mockBefore);
    // D-S3-4：worker_config_version 已 upsert app_meta
    const row = db.prepare("SELECT value FROM app_meta WHERE key='worker_config_version'").get() as { value: string } | undefined;
    expect(row?.value).toBe('2');
    // 用例 9：溯源三键——draft/rewrite outputJson 含 providerProfile/providerModel/configVersion 且值正确
    const steps = listSteps(db, run.id);
    for (const stepName of ['draft', 'rewrite']) {
      const st = steps.find((s) => s.step === stepName)!;
      expect(st).toBeTruthy();
      const oj = st.outputJson as Record<string, unknown>;
      expect(oj.providerProfile).toBe('p_a');
      expect(oj.providerModel).toBe('m-a');
      expect(typeof oj.configVersion).toBe('number');
    }
    const ch2 = db.prepare('SELECT id FROM chapters WHERE book_id=? AND chapter_no=2').get(bookId) as { id: string };
    const ch2Draft = steps.find((s) => s.step === 'draft' && s.chapterId === ch2.id)!;
    expect((ch2Draft.outputJson as Record<string, unknown>).configVersion).toBe(2); // 章 2 用新档
  }, 90000);

  afterAll(async () => {
    ac?.abort();
    await fx.close();
    try {
      db.close();
    } catch {
      /* ignore */
    }
    if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedP;
    if (savedData === undefined) delete process.env.INKFORGE_DATA_DIR;
    else process.env.INKFORGE_DATA_DIR = savedData;
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('用例 4/9 于 beforeAll rig 内断言（占位 it 承载套件）', () => {
    expect(true).toBe(true);
  });
});

// ── S3-A 双进程集成（用例 5-8，D-S3-5/L-20261206-02）：spawn node --import tsx src/index.ts（服务进程含 supervisor→worker）+ fixture A/B ──
describe('S3-A 双进程集成（spawn index.ts）', () => {
  let root: string;
  let fx: Fixture;
  let fxB: Fixture;
  let port: number;
  let child: import('node:child_process').ChildProcess | null = null;
  let pidBefore = '';
  let pidAfterInvalid = '';
  let mtimes: number[] = [];
  const mtimeTicks: number[] = [];
  let watching = false;
  let run1Done = false;
  let run1: { runId: string; bookId: string } | null = null;
  const savedEnv: Record<string, string | undefined> = {};

  const api = async (method: string, url: string, payload?: unknown): Promise<{ statusCode: number; body: unknown }> => {
    const res = await fetch(`http://127.0.0.1:${port}${url}`, {
      method,
      headers: payload !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: payload !== undefined ? JSON.stringify(payload) : undefined,
    });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* keep text */
    }
    return { statusCode: res.status, body };
  };

  const waitHealth = async (): Promise<void> => {
    const dl = Date.now() + 90000;
    for (;;) {
      try {
        const r = await api('GET', '/api/health');
        if (r.statusCode === 200) return;
      } catch {
        /* not up yet */
      }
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

  beforeAll(async () => {
    process.env.INKFORGE_TEST_NO_MAIN = '1';
    fx = await startAnthropicFixture(300); // A 慢速分块：撑住 ch1 inflight 窗口供中途 PUT
    fxB = await startAnthropicFixture();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-hotswitch-e2e-'));
    const dataDir = path.join(root, 'data');
    const providersPath = path.join(root, 'providers.json');
    const configPath = path.join(root, 'config.json');
    port = 39000 + Math.floor(Math.random() * 2000);
    // L-20261206-02 启动前断言：断言不过拒启动
    if (path.resolve(dataDir) === path.resolve('apps/server/data')) throw new Error('隔离断言失败：dataDir 指向主库');
    if (port === 8787 || port === 8788) throw new Error('隔离断言失败：端口与主服务冲突');
    if (!providersPath.startsWith(root) || !configPath.startsWith(root)) throw new Error('隔离断言失败：config/providers 未指 temp');
    const savedData = process.env.INKFORGE_DATA_DIR;
    savedEnv.INKFORGE_DATA_DIR = savedData;
    savedEnv.INKFORGE_PROVIDERS_FILE = process.env.INKFORGE_PROVIDERS_FILE;
    savedEnv.INKFORGE_CONFIG_FILE = process.env.INKFORGE_CONFIG_FILE;
    savedEnv.INKFORGE_PORT = process.env.INKFORGE_PORT;
    savedEnv.INKFORGE_MOCK = process.env.INKFORGE_MOCK;
    delete process.env.INKFORGE_DATA_DIR;
    delete process.env.INKFORGE_PROVIDERS_FILE;
    delete process.env.INKFORGE_CONFIG_FILE;
    delete process.env.INKFORGE_PORT;
    delete process.env.INKFORGE_MOCK;
    writeProvidersFileAtomic(
      {
        schemaVersion: 1,
        configVersion: 1,
        profiles: [{ id: 'p_a', label: 'a', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${fx.port}/v1`, keyRef: 'k-e2e', model: 'm-a' }],
        roles: { defaultProfileId: 'p_a', overrides: {} },
      },
      providersPath,
    );
    const { spawn } = await import('node:child_process');
    const spawnEnv: NodeJS.ProcessEnv = {
      ...process.env,
      INKFORGE_DATA_DIR: dataDir,
      INKFORGE_PROVIDERS_FILE: providersPath,
      INKFORGE_CONFIG_FILE: configPath,
      INKFORGE_PORT: String(port),
    };
    delete spawnEnv.INKFORGE_TEST_NO_MAIN; // 服务/worker 子进程必须真实启动入口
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
    pidBefore = fs.readFileSync(pidPath, 'utf8').trim();
    // 用例 8：监控起点=双进程 ready 后（D-S3-6）；watchFile 记录 mtime 集
    watching = true;
    mtimes = [fs.statSync(providersPath).mtimeMs];
    fs.watchFile(providersPath, { interval: 200 }, (st) => {
      if (watching && !mtimes.includes(st.mtimeMs)) {
        mtimes.push(st.mtimeMs);
        mtimeTicks.push(Date.now());
      }
    });
    // 场景：建书+两章蓝图 → run 1..2 → ch1 inflight 时 PUT 改 baseUrl→B（configVersion bump）
    const book = await api('POST', '/api/books', { title: '双进程热载书' });
    expect(book.statusCode).toBe(201);
    const bookId = (book.body as { id: string }).id;
    for (const no of [1, 2]) {
      const bp = await api('PUT', `/api/books/${bookId}/chapters/${no}/blueprint`, {
        title: `第${no}章`,
        blueprint: { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] },
        targetChars: 500,
      });
      expect(bp.statusCode).toBe(200);
    }
    const gen = await api('POST', '/api/runs', { bookId, fromChapter: 1, toChapter: 2 });
    expect(gen.statusCode).toBe(202);
    const runId = (gen.body as { runId: string }).runId;
    await waitChDraftInflight(runId, bookId, 1);
    const put = await api('PUT', '/api/profiles/p_a', { label: 'a', protocol: 'anthropic', baseUrl: `http://127.0.0.1:${fxB.port}/v1`, model: 'm-a' });
    expect(put.statusCode).toBe(200);
    const fin = await pollRunStatus(runId, ['done', 'failed'], 120000);
    expect(`${fin.status}:${fin.error ?? ''}`).toBe('done:');
    run1 = { runId, bookId };
    run1Done = true;
  }, 240000);

  afterAll(async () => {
    watching = false;
    if (root) fs.unwatchFile(path.join(root, 'providers.json'));
    if (child) {
      try {
        const { execSync } = await import('node:child_process');
        execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' }); // 启动-查杀同脚本（含 worker 孙进程树）
      } catch {
        child.kill();
      }
    }
    await fx.close();
    await fxB.close();
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (root) {
      // 时序裕量（hot-switch e2e 第二例负载抖动，S3-A 观察项「再犯即修」兑现）：taskkill /F 的句柄释放是异步的——
      // 被杀进程树（service→supervisor→worker 孙进程）的 SQLite db/-wal/-shm 句柄在 taskkill 返回后可能仍未被 OS 回收，
      // 立即 rmSync 与之竞态 → Windows EPERM（12-07 全量负载下两连实证；单跑无争用恒绿）。退避重试至到期。
      const deadline = Date.now() + 10000;
      for (;;) {
        try {
          fs.rmSync(root, { recursive: true, force: true });
          break;
        } catch (e) {
          if (Date.now() > deadline) throw e;
          await new Promise((r) => setTimeout(r, 250));
        }
      }
    }
  });

  it('用例5：章 1 不变（fixture A 收到请求）→ 章 2 生效（fixture B 收到请求、configVersion 新值）', async () => {
    expect(run1Done).toBe(true);
    expect(fx.chats.length).toBeGreaterThan(0); // 章 1 请求落 A
    expect(fxB.chats.length).toBeGreaterThan(0); // 章 2 请求落 B
    const r = await api('GET', `/api/runs/${run1!.runId}`);
    const steps = (r.body as { steps: Array<{ step: string; chapterId: string; outputJson?: Record<string, unknown> }> }).steps;
    const book = await api('GET', `/api/books/${run1!.bookId}`);
    const ch2Id = (book.body as { chapters: Array<{ id: string; chapterNo: number }> }).chapters.find((c) => c.chapterNo === 2)!.id;
    const ch2Draft = steps.find((s) => s.step === 'draft' && s.chapterId === ch2Id)!;
    expect(ch2Draft.outputJson?.configVersion).toBe(2);
  });

  it('用例6：写入非法配置 → PUT 400 且 worker.pid 不变 → 下一章按旧配置继续成功', async () => {
    const bad = await api('PUT', '/api/roles', { defaultProfileId: 'p_ghost', overrides: {} });
    expect(bad.statusCode).toBe(400);
    pidAfterInvalid = fs.readFileSync(path.join(root, 'data', 'worker.pid'), 'utf8').trim();
    expect(pidAfterInvalid).toBe(pidBefore); // worker 未重启
    const bookId = run1!.bookId;
    const bp = await api('PUT', `/api/books/${bookId}/chapters/3/blueprint`, {
      title: '第3章',
      blueprint: { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] },
      targetChars: 500,
    });
    expect(bp.statusCode).toBe(200);
    const gen = await api('POST', '/api/runs', { bookId, fromChapter: 3, toChapter: 3 });
    expect(gen.statusCode).toBe(202);
    const runId = (gen.body as { runId: string }).runId;
    const fin = await pollRunStatus(runId, ['done', 'failed'], 120000);
    expect(`${fin.status}:${fin.error ?? ''}`).toBe('done:'); // 旧配置（v2 合法档）继续成功
  });

  it('用例7：两进程对账——PUT 后轮询 GET /api/runtime-config → serviceConfigVersion===workerConfigVersion', async () => {
    const dl = Date.now() + 30000;
    let body: { serviceConfigVersion: number; workerConfigVersion: number | null } | null = null;
    for (;;) {
      const r = await api('GET', '/api/runtime-config');
      body = r.body as { serviceConfigVersion: number; workerConfigVersion: number | null };
      if (body.workerConfigVersion !== null && body.serviceConfigVersion === body.workerConfigVersion) break;
      if (Date.now() > dl) break;
      await new Promise((r2) => setTimeout(r2, 300));
    }
    expect(body!.serviceConfigVersion).toBe(body!.workerConfigVersion);
    expect(body!.workerConfigVersion).toBeGreaterThan(1); // 章边界后 worker 已追平到 bump 后版本
  });

  it('用例8：worker 不写 providers.json——监控窗内仅 PUT 触发 mtime 变化', async () => {
    watching = false; // 停监控（监控起点=ready 后，终点=全部场景毕）
    fs.unwatchFile(path.join(root, 'providers.json'));
    // 监控窗内 mtime 集=初始值+场景中那一次 PUT（worker 只读=单写者，无任何 worker 触发的写）
    expect(mtimes.length).toBe(2);
  });
});

