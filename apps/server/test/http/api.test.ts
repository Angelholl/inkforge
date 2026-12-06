import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunDto } from '@inkforge/shared';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb } from '../../src/db/open';
import { upsertChapterSummary } from '../../src/db/repositories/continuity';
import { createDefaultMockProvider } from '../../src/llm/mock';

const BP = { goal: '推进主线', beats: ['进镇'], mustHaveBeats: [], bannedTopics: [] };

let dir: string;
let app: Awaited<ReturnType<typeof buildApp>>;
let bookId: string;
let runId: string;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-api-'));
  const config = loadConfig({ STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs', INKFORGE_DATA_DIR: dir });
  app = await buildApp({ config, provider: createDefaultMockProvider(), inlineQueue: true });
  const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'API 测试书', description: 'API 描述', characters: [{ name: '张三' }] } });
  expect(created.statusCode).toBe(201);
  bookId = (created.json() as { id: string }).id;
  const bp = await app.inject({ method: 'PUT', url: `/api/books/${bookId}/chapters/1/blueprint`, payload: { title: '第一章', blueprint: BP, targetChars: 500 } });
  expect(bp.statusCode).toBe(200);
});

afterAll(async () => {
  await app.close();
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('REST API', () => {
  it('createBook 重复 title 允许', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'API 测试书' } });
    expect(r.statusCode).toBe(201);
  });

  it('GET book 含 chapters 且 blueprint 往返', async () => {
    const r = await app.inject({ method: 'GET', url: `/api/books/${bookId}` });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { chapters: Array<{ blueprint: typeof BP }> };
    expect(body.chapters[0].blueprint).toEqual(BP);
  });

  it('generate 202 → 轮询 run ≤10s done → versions ≥1 → rollback 生效', async () => {
    const gen = await app.inject({ method: 'POST', url: `/api/books/${bookId}/chapters/1/generate`, payload: {} });
    expect(gen.statusCode).toBe(202);
    runId = (gen.json() as { runId: string }).runId;
    let run: RunDto | null = null;
    for (let i = 0; i < 100; i++) {
      await new Promise((r) => setTimeout(r, 100));
      const rr = await app.inject({ method: 'GET', url: `/api/runs/${runId}` });
      run = rr.json() as RunDto;
      if (run.status === 'done') break;
    }
    expect(run!.status).toBe('done');
    const versions = await app.inject({ method: 'GET', url: `/api/books/${bookId}/chapters/1/versions` });
    const body = versions.json() as { currentVersionId: string | null; versions: Array<{ id: string; kind: string }> };
    expect(body.versions.length).toBeGreaterThanOrEqual(1);
    const list = body.versions;
    // rollback 到最早版本
    const oldest = list[list.length - 1];
    const rb = await app.inject({ method: 'POST', url: `/api/versions/${oldest.id}/rollback` });
    expect(rb.statusCode).toBe(200);
    expect(rb.json()).toMatchObject({ ok: true, currentVersionId: oldest.id });
  });

  it('export 200 且文件落盘（回传 outDir 绝对路径）；search 命中', async () => {
    const ex = await app.inject({ method: 'POST', url: `/api/books/${bookId}/export` });
    expect(ex.statusCode).toBe(200);
    const body = ex.json() as { files: string[]; outDir: string };
    expect(body.files.length).toBeGreaterThanOrEqual(1);
    expect(body.files.every((f) => f.endsWith('.txt'))).toBe(true); // 缺省 txt（DEC-2026-1118-01）
    expect(path.isAbsolute(body.outDir)).toBe(true); // D3：toast 报位依据
    expect(body.outDir).toContain('exports');
    const hits = await app.inject({ method: 'GET', url: `/api/books/${bookId}/search?q=${encodeURIComponent('章1段')}` });
    expect(hits.statusCode).toBe(200);
    expect((hits.json() as unknown[]).length).toBeGreaterThanOrEqual(1);
  });

  it('纯点号书名导出不越出 exports 根（audit 2026-11-23 F-3）', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '..' } });
    expect(created.statusCode).toBe(201);
    const dotBookId = (created.json() as { id: string }).id;
    const ex = await app.inject({ method: 'POST', url: `/api/books/${dotBookId}/export` });
    expect(ex.statusCode).toBe(200);
    const body = ex.json() as { outDir: string };
    // '..' 经 safeSegment 归 '_'：解析后 outDir 必须仍在 {dataDir}/exports 之下（修复前=越级到 dataDir 根）
    expect(path.resolve(body.outDir).startsWith(path.resolve(path.join(dir, 'exports')))).toBe(true);
  });

  it('run scope 倒挂（from>to）400（audit 2026-11-23 F-4）', async () => {
    const r = await app.inject({ method: 'POST', url: '/api/runs', payload: { bookId, fromChapter: 3, toChapter: 1, mode: 'generate' } });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: string }).error).toContain('fromChapter 不得大于 toChapter');
  });

  it('zod 非法 body 400；未知 id 404', async () => {
    const bad = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '' } });
    expect(bad.statusCode).toBe(400);
    const nf = await app.inject({ method: 'GET', url: '/api/books/no-such-id' });
    expect(nf.statusCode).toBe(404);
    const nfRun = await app.inject({ method: 'GET', url: '/api/runs/no-such-run' });
    expect(nfRun.statusCode).toBe(404);
    const nfVersion = await app.inject({ method: 'GET', url: '/api/versions/no-such-version' });
    expect(nfVersion.statusCode).toBe(404);
  });

  it('cancel 端点 202（对已完成 run 幂等）', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/runs/${runId}/cancel` });
    expect(r.statusCode).toBe(202);
  });

  it('SPA history 回退：深链接 GET 回 index.html，未知 API 仍 404 JSON（回归：2026-11-12 GUI 目验发现）', async () => {
    const deep = await app.inject({ method: 'GET', url: `/books/${bookId}/chapters/1` });
    expect(deep.statusCode).toBe(200);
    expect(deep.headers['content-type']).toContain('text/html');
    expect(deep.body).toContain('<div id="root">');
    const apiMiss = await app.inject({ method: 'GET', url: '/api/definitely-not-a-route' });
    expect(apiMiss.statusCode).toBe(404);
    expect(apiMiss.headers['content-type']).toContain('application/json');
  });
});

describe('GET /api/books/:bookId/summaries（T3-UI 只读展示面）', () => {
  let summaryDb: ReturnType<typeof openDb>;
  let summaryApp: Awaited<ReturnType<typeof buildApp>>;
  let summaryBookId: string;

  beforeAll(async () => {
    summaryDb = openDb(path.join(dir, 'summaries-ui.db'));
    const config = loadConfig({ STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs', INKFORGE_DATA_DIR: dir });
    summaryApp = await buildApp({ config, provider: createDefaultMockProvider(), db: summaryDb });
    const created = await summaryApp.inject({ method: 'POST', url: '/api/books', payload: { title: '摘要展示面测试书' } });
    expect(created.statusCode).toBe(201);
    summaryBookId = (created.json() as { id: string }).id;
    // 乱序插入钉升序返回；openThreads 空数组钉展示层空态
    upsertChapterSummary(summaryDb, { bookId: summaryBookId, chapterNo: 2, summary: '第二章摘要全文', beats: ['入城', '受阻'], openThreads: ['密信来源'] });
    upsertChapterSummary(summaryDb, { bookId: summaryBookId, chapterNo: 1, summary: '第一章摘要全文', beats: ['出发'], openThreads: [] });
  });

  afterAll(async () => {
    await summaryApp.close();
    summaryDb.close();
  });

  it('200 全字段：chapterNo/summary/beats/openThreads 按章升序', async () => {
    const r = await summaryApp.inject({ method: 'GET', url: `/api/books/${summaryBookId}/summaries` });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual([
      { chapterNo: 1, summary: '第一章摘要全文', beats: ['出发'], openThreads: [] },
      { chapterNo: 2, summary: '第二章摘要全文', beats: ['入城', '受阻'], openThreads: ['密信来源'] },
    ]);
  });

  it('book 不存在 404', async () => {
    const r = await summaryApp.inject({ method: 'GET', url: '/api/books/no-such-book/summaries' });
    expect(r.statusCode).toBe(404);
  });
});

// 卡 S1-B 用例 5：零 profile（非 mock，D4）→ LLM 端点 503 契约 + health 不受影响
describe('零 profile LLM 路由 503（S1-B，非 mock config）', () => {
  let emptyApp: Awaited<ReturnType<typeof buildApp>>;
  let emptyBookId: string;
  const savedC = process.env.INKFORGE_CONFIG_FILE;
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;

  beforeAll(async () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-api-noprofile-'));
    process.env.INKFORGE_CONFIG_FILE = path.join(emptyDir, 'config.json');
    process.env.INKFORGE_PROVIDERS_FILE = path.join(emptyDir, 'providers.json');
    const config = loadConfig({ INKFORGE_DATA_DIR: emptyDir }); // 无 STRATA_* → 迁移产零 profile；config.mock=false
    expect(config.mock).toBe(false);
    expect(config.llm.profiles.length).toBe(0);
    emptyApp = await buildApp({ config, provider: createDefaultMockProvider(), inlineQueue: true });
    const created = await emptyApp.inject({ method: 'POST', url: '/api/books', payload: { title: '零 profile 测试书' } });
    expect(created.statusCode).toBe(201);
    emptyBookId = (created.json() as { id: string }).id;
  });

  afterAll(async () => {
    await emptyApp.close();
    if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
    else process.env.INKFORGE_CONFIG_FILE = savedC;
    if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  });

  it('GET /api/health 仍 200', async () => {
    const r = await emptyApp.inject({ method: 'GET', url: '/api/health' });
    expect(r.statusCode).toBe(200);
  });

  it('blueprint-suggest 503 { error: 未配置模型接入：请先在设置页添加 profile }', async () => {
    const r = await emptyApp.inject({
      method: 'POST',
      url: `/api/books/${emptyBookId}/blueprint-suggest`,
      payload: { chapterNo: 1 },
    });
    expect(r.statusCode).toBe(503);
    expect(r.json()).toEqual({ error: '未配置模型接入：请先在设置页添加 profile' });
  });
});
