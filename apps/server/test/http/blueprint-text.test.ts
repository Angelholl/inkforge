import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb } from '../../src/db/open';
import { createDefaultMockProvider, createMockProvider } from '../../src/llm/mock';
import { upsertBlueprint } from '../../src/db/repositories/chapters';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// 中性 planner 行协议夹具（仿 blueprint-suggest.test.ts:13-17；禁引《少年阿磊》/阿美原文）
const BLUEPRINT_TEXT = `GOAL: 主角夜探旧宅
BEATS:
- 玄关对峙
- 借口周旋
HOOK: 门内传来响动`;

interface SavedBlueprint {
  goal: string;
  beats: string[];
  mustHaveBeats: Array<{ text: string; keywords: string[]; grade?: string }>;
  bannedTopics: string[];
}
interface SavedChapter {
  chapterNo: number;
  blueprint: SavedBlueprint;
}

describe('blueprint/text 路由与 suggest seedText（DEC-2026-1127-04）', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let db: ReturnType<typeof openDb>;
  let bookId: string;
  const plannerCalls: CompletionRequest[] = [];

  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-text-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerInner = createMockProvider({ summarize: { text: BLUEPRINT_TEXT } });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return plannerInner.complete(req); },
    };
    db = openDb(path.join(config.dataDir, 'inkforge.db'));
    app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '蓝图文本化测书' } });
    bookId = (created.json() as { id: string }).id;
  });

  afterAll(async () => { await app.close(); });

  const savedChapter = async (chapterNo: number): Promise<SavedBlueprint> => {
    const book = (await app.inject({ method: 'GET', url: `/api/books/${bookId}` })).json() as { chapters: SavedChapter[] };
    return book.chapters.find((c) => c.chapterNo === chapterNo)!.blueprint;
  };

  it('PUT text：四栏文本→200 落库结构化', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/chapters/1/blueprint/text`,
      payload: {
        title: '第一章',
        blueprintText: {
          goal: '夜探旧宅',
          beats: '玄关对峙\n借口周旋',
          mustHaveBeats: '[H] 玄关对峙 | 铜锁，门槛\n[L] 玉佩特写 | 玉佩',
          bannedTopics: '不写鬼怪',
        },
        targetChars: 500,
      },
    });
    expect(put.statusCode).toBe(200);
    expect(await savedChapter(1)).toEqual({
      goal: '夜探旧宅',
      beats: ['玄关对峙', '借口周旋'],
      mustHaveBeats: [
        { text: '玄关对峙', keywords: ['铜锁', '门槛'], grade: 'H' },
        { text: '玉佩特写', keywords: ['玉佩'], grade: 'L' },
      ],
      bannedTopics: ['不写鬼怪'],
    });
  });

  it('PUT text：mustHaveBeats 合并语义保持（text trim 全等并集、卡条目在前）', async () => {
    upsertBlueprint(db, {
      bookId,
      chapterNo: 2,
      title: '第2章',
      blueprint: { goal: '旧目标', beats: [], mustHaveBeats: [{ text: '玉佩归位', keywords: ['玉佩'], grade: 'L' }], bannedTopics: [] },
    });
    const put = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/chapters/2/blueprint/text`,
      payload: {
        title: '第2章',
        blueprintText: { goal: '夜探旧宅', beats: '', mustHaveBeats: '[H] 玉佩归位 | 玉佩', bannedTopics: '' },
      },
    });
    expect(put.statusCode).toBe(200);
    expect((await savedChapter(2)).mustHaveBeats).toEqual([{ text: '玉佩归位', keywords: ['玉佩'], grade: 'L' }]);
  });

  it('PUT text：解析失败→400 行级报错分号连接', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/chapters/3/blueprint/text`,
      payload: {
        title: '第3章',
        blueprintText: {
          goal: '夜探旧宅',
          beats: '{"goal":"旧版"}\n借口周旋',
          mustHaveBeats: '玄关对峙 没有分隔符',
          bannedTopics: '',
        },
      },
    });
    expect(put.statusCode).toBe(400);
    const error = (put.json() as { error: string }).error;
    expect(error).toContain('；');
    expect(error).toContain('第 1 行疑似旧版 JSON');
    expect(error).toContain('缺少关键词');
    expect(error).not.toContain('SyntaxError');
    expect(error).not.toContain(':');
  });

  it('PUT text：goal 空→400 目标不能为空', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/chapters/4/blueprint/text`,
      payload: {
        title: '第4章',
        blueprintText: { goal: '   ', beats: '', mustHaveBeats: '', bannedTopics: '' },
      },
    });
    expect(put.statusCode).toBe(400);
    expect((put.json() as { error: string }).error).toContain('目标不能为空');
  });

  it('PUT text：书不存在→404', async () => {
    const put = await app.inject({
      method: 'PUT',
      url: '/api/books/no-such-book/chapters/1/blueprint/text',
      payload: {
        title: '第1章',
        blueprintText: { goal: '夜探旧宅', beats: '', mustHaveBeats: '', bannedTopics: '' },
      },
    });
    expect(put.statusCode).toBe(404);
  });

  it('suggest seedText：手写内容直保', async () => {
    const sug = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/blueprint-suggest`,
      payload: {
        chapterNo: 5,
        seedText: { goal: '', beats: '手写节拍甲', mustHaveBeats: '[L] 玉佩特写 | 玉佩', bannedTopics: '' },
      },
    });
    expect(sug.statusCode).toBe(200);
    const bp = (sug.json() as { blueprint: SavedBlueprint }).blueprint;
    expect(bp.beats[0]).toBe('手写节拍甲');
    expect(bp.mustHaveBeats).toContainEqual({ text: '玉佩特写', keywords: ['玉佩'], grade: 'L' });
  });

  it('suggest seedText：解析失败→400 行级报错', async () => {
    const sug = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/blueprint-suggest`,
      payload: {
        chapterNo: 6,
        seedText: { goal: '', beats: '{"旧版":1}', mustHaveBeats: '裸正文', bannedTopics: '' },
      },
    });
    expect(sug.statusCode).toBe(400);
    const error = (sug.json() as { error: string }).error;
    expect(error).toContain('；');
    expect(error).toContain('缺少关键词');
    expect(error).not.toContain('SyntaxError');
  });

  it('suggest 不带 seedText：seed undefined 行为不变（回归护栏）', async () => {
    const sug = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/blueprint-suggest`,
      payload: { chapterNo: 7 },
    });
    expect(sug.statusCode).toBe(200);
    expect((sug.json() as { blueprint: SavedBlueprint }).blueprint.beats).not.toContain('手写节拍甲');
  });

  it('suggest seedText：bannedTopics 直保进响应不再静默丢失（F2 路由级）', async () => {
    const sug = await app.inject({
      method: 'POST',
      url: `/api/books/${bookId}/blueprint-suggest`,
      payload: {
        chapterNo: 8,
        seedText: { goal: '', beats: '', mustHaveBeats: '', bannedTopics: '不写鬼怪\n不写重生' },
      },
    });
    expect(sug.statusCode).toBe(200);
    const bp = (sug.json() as { blueprint: SavedBlueprint }).blueprint;
    expect(bp.bannedTopics).toEqual(['不写鬼怪', '不写重生']);
  });
});
