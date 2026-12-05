import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb } from '../../src/db/open';
import { createDefaultMockProvider, createMockProvider, type MockScript } from '../../src/llm/mock';
import * as continuityRepo from '../../src/db/repositories/continuity';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// DEC-2026-1130-01 C 卡：临时目录夹具库，全程不连主库、不碰 apps/server/data。
type Harness = {
  app: Awaited<ReturnType<typeof buildApp>>;
  bookId: string;
  plannerCalls: CompletionRequest[];
};

let h: Harness | undefined;
afterEach(async () => {
  await h?.app.close();
  h = undefined;
});

async function makeHarness(opts: {
  summarize: MockScript['summarize'];
  description?: string;
  chapters?: Array<{ title: string; content: string }>;
  summaries?: Array<{ chapterNo: number; summary: string }>;
  characters?: Array<{ name: string; baseSetting: string }>;
  env?: Record<string, string>;
}): Promise<Harness> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-desc-suggest-'));
  const config = loadConfig({
    STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
    INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    ...opts.env,
  });
  const plannerCalls: CompletionRequest[] = [];
  const inner = createMockProvider({ summarize: opts.summarize });
  const plannerProvider: LlmProvider = {
    async complete(req) {
      plannerCalls.push(req);
      return inner.complete(req);
    },
  };
  const db = openDb(path.join(config.dataDir, 'inkforge.db'));
  const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
  const created = await app.inject({
    method: 'POST',
    url: '/api/books',
    payload: { title: '归纳测书', description: opts.description ?? '' },
  });
  const bookId = (created.json() as { id: string }).id;
  if (opts.chapters?.length) {
    const imported = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/import-original`,
      payload: { chapters: opts.chapters },
    });
    expect(imported.statusCode).toBe(201);
  }
  for (const s of opts.summaries ?? []) {
    continuityRepo.upsertChapterSummary(db, {
      bookId,
      chapterNo: s.chapterNo,
      summary: s.summary,
      beats: [],
      openThreads: [],
    });
  }
  for (const c of opts.characters ?? []) {
    await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/characters`,
      payload: { name: c.name, baseSetting: c.baseSetting },
    });
  }
  return { app, bookId, plannerCalls };
}

const DEFAULT_DRAFT = { text: '归纳出的简介正文' };

describe('POST /api/books/:bookId/description-suggest（DEC-2026-1130-01 C 卡）', () => {
  it('① 书不存在 → 404', async () => {
    h = await makeHarness({ summarize: DEFAULT_DRAFT });
    const r = await h.app.inject({
      method: 'POST',
      url: '/api/books/no-such-book/description-suggest',
      payload: {},
    });
    expect(r.statusCode).toBe(404);
    expect(h.plannerCalls).toHaveLength(0);
  });

  it('② 装配钉值：采样头尾 / 摘要前缀 / 人物 / 任务行 + meta.summarize 无 chapterNo', async () => {
    const mid = '中'.repeat(400); // 中部填充：采样只取头尾 800，这段绝不可入 user
    const content = '采样头标' + '头'.repeat(796) + mid + '尾'.repeat(796) + '采样尾标';
    expect(content).toHaveLength(2000);
    h = await makeHarness({
      summarize: DEFAULT_DRAFT,
      chapters: [{ title: '第一章', content }],
      summaries: [{ chapterNo: 1, summary: '归纳摘要标' }],
      characters: [{ name: '主角甲', baseSetting: '{"身份":"主角"}' }],
    });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ description: '归纳出的简介正文' });
    const user = h.plannerCalls[0].user;
    expect(user).toContain('【第1章采样】');
    expect(user).toContain('采样头标');
    expect(user).toContain('采样尾标');
    expect(user).not.toContain(mid);
    expect(user).toContain('[第1章摘要] 归纳摘要标');
    expect(user).toContain('【人物】');
    expect(user).toContain('【任务】为《');
    expect(h.plannerCalls[0].meta.step).toBe('summarize');
    expect(h.plannerCalls[0].meta).not.toHaveProperty('chapterNo');
  });

  it('③ 采样上限：40 章 ×2000 字 → user < 40000 且含第 1 章采样行（升序早章优先）', async () => {
    h = await makeHarness({
      summarize: DEFAULT_DRAFT,
      chapters: Array.from({ length: 40 }, (_, i) => ({
        title: `第${i + 1}章`,
        content: `章${i + 1}正文`.padEnd(2000, '文'),
      })),
    });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const user = h.plannerCalls[0].user;
    expect(user.length).toBeLessThan(40000);
    expect(user).toContain('【第1章采样】');
  });

  it('④ 围栏剥离 + 1500 字截顶', async () => {
    h = await makeHarness({
      summarize: { text: '```markdown\n' + '简'.repeat(1600) + '\n```' },
    });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    expect((r.json() as { description: string }).description).toHaveLength(1500);
  });

  it('⑤ 空产物 → 502 且带 error 字段', async () => {
    h = await makeHarness({ summarize: { text: '   ' } });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(502);
    expect((r.json() as { error: string }).error).toBeTruthy();
  });

  it('⑥ 任何路径不写库：GET book 的 description 仍为建书时值', async () => {
    h = await makeHarness({
      summarize: DEFAULT_DRAFT,
      description: '建书时简介',
      chapters: [{ title: '第一章', content: '文'.repeat(2000) }],
    });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    const got = await h.app.inject({ method: 'GET', url: `/api/books/${h.bookId}` });
    expect(got.statusCode).toBe(200);
    expect((got.json() as { description: string }).description).toBe('建书时简介');
  });

  it('⑦ 空 body 容忍：POST 不带 body → 200', async () => {
    h = await makeHarness({ summarize: DEFAULT_DRAFT });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ description: '归纳出的简介正文' });
  });

  // S0-D（bug③）：planner=cloud 时预算/上限按 resolveRole(config,'planner') 解析。
  // maxOutput 两档同值 8192，错位面在 contextWindow（524288 vs 200000）——观察面钉在 routes 装配段源头：
  // 选段重写豁免点（:2075 附近）之前不允许出现 config.providers.local 直读。
  it('⑧ planner=cloud 错位面：maxOutputTokens=8192 且 routes 装配段零 config.providers.local 残留', async () => {
    h = await makeHarness({
      summarize: DEFAULT_DRAFT,
      chapters: [{ title: '第一章', content: '文'.repeat(2000) }],
      env: {
        INKFORGE_ROLE_PLANNER: 'cloud',
        INKFORGE_CLOUD_BASE_URL: 'http://127.0.0.1:9/v1',
        INKFORGE_CLOUD_API_KEY: 'cloud-key',
        INKFORGE_CLOUD_MODEL: 'cloud-model',
      },
    });
    const r = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/description-suggest`,
      payload: {},
    });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toEqual({ description: '归纳出的简介正文' });
    expect(h.plannerCalls[0].maxOutputTokens).toBe(8192);
    const src = fs.readFileSync(new URL('../../src/http/routes.ts', import.meta.url), 'utf8');
    const cut = src.indexOf('const assembled = assembleContext(slots, config.providers.local');
    expect(cut).toBeGreaterThan(0); // 选段重写豁免点锚在（S1-B 收编前保留）
    expect(src.slice(0, cut)).not.toContain('config.providers.local');
  });
});
