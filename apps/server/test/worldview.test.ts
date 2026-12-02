import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { buildApp } from '../src/app';
import { createMockProvider } from '../src/llm/mock';
import { migrate } from '../src/db/migrate';
import { openDb, type Database } from '../src/db/open';
import { analyzeWorldviewDigest } from '../src/worldview';
import {
  saveWorldviewDigestProfile,
  getWorldviewDigestProfile,
  deleteWorldviewDigestProfile,
  listWorldviewDigestProfiles,
} from '../src/db/repositories/worldview';
import { createBook, setBookWorldviewDigest, getBook } from '../src/db/repositories/books';

// L1 二阶段 #1：worldview 摘要化（analyzeWorldviewDigest + 档案库 + 书绑定 born-fresh 校验）
const PROSE =
  '核心冲突主线围绕失踪信物推进到第二卷。金手指为残匣，须以记忆换取指引，代价是遗忘片段。力量体系分九境，每境三重。少年与匣主为师徒，立场相左。世界禁忌：不得直呼真名，违者引来窥视。未设定。';
const SAMPLE = '山川草木皆有意。'.repeat(60) + '少年负匣而行。'.repeat(40);

let db: Database;
let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-worldview-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 锁瞬态 */
  }
});

describe('analyzeWorldviewDigest（世界观摘要蒸馏）', () => {
  it('prose 摘要解析：digest 原文透传、hash 64 位、name 回传', async () => {
    const provider = createMockProvider({ summarize: { text: PROSE } });
    const draft = await analyzeWorldviewDigest({ db, provider }, { name: '世界观A', text: SAMPLE });
    expect(draft.digest).toBe(PROSE);
    expect(draft.sourceHash).toHaveLength(64);
    expect(draft.name).toBe('世界观A');
  });

  it('去空白不足 200 字 → 抛「不足 200 字」', async () => {
    const provider = createMockProvider({ summarize: { text: PROSE } });
    await expect(analyzeWorldviewDigest({ db, provider }, { name: '世界观B', text: '太短。' })).rejects.toThrow(
      '不足 200 字',
    );
  });

  it('空输出 → 抛「世界观摘要失败：空输出」', async () => {
    const provider = createMockProvider({ summarize: { text: '  \n\t  ' } });
    await expect(analyzeWorldviewDigest({ db, provider }, { name: '世界观C', text: SAMPLE })).rejects.toThrow(
      '世界观摘要失败：空输出',
    );
  });
});

describe('世界观档案库（repo）', () => {
  it('save/list/get/delete 全链：delete 解绑 books.worldview_digest_id', () => {
    const book = createBook(db, { title: '世界观绑测书' });
    const { id } = saveWorldviewDigestProfile(db, {
      name: '世界观A',
      sourceHash: 'a'.repeat(64),
      digest: '纯 prose 摘要',
    });
    const listed = listWorldviewDigestProfiles(db);
    expect(listed).toHaveLength(1);
    expect(listed[0].digest).toBe('纯 prose 摘要');
    setBookWorldviewDigest(db, book.id, id);
    expect(getBook(db, book.id)!.worldviewDigestId).toBe(id);
    expect(getWorldviewDigestProfile(db, id)!.name).toBe('世界观A');
    expect(deleteWorldviewDigestProfile(db, id)).toBe(true);
    expect(getWorldviewDigestProfile(db, id)).toBeUndefined();
    expect(getBook(db, book.id)!.worldviewDigestId).toBeNull(); // 解绑防悬挂
    expect(deleteWorldviewDigestProfile(db, id)).toBe(false);
  });
});

describe('世界观摘要 HTTP 层', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let appDb: Database;
  let bookId: string;

  beforeAll(async () => {
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
      STRATA_API_KEY: 'strata',
      STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    appDb = openDb(path.join(config.dataDir, 'inkforge.db'));
    app = await buildApp({
      config,
      provider: createMockProvider({ summarize: { text: PROSE } }),
      db: appDb,
    });
    // 绑定校验锚：档案 sourceHash 必须=sha256(当前 description)
    const created = await app.inject({
      method: 'POST',
      url: '/api/books',
      payload: { title: '世界观 HTTP 测书', description: SAMPLE },
    });
    bookId = (created.json() as { id: string }).id;
  });

  afterAll(async () => {
    await app.close();
  });

  it('analyze→save→bind→list boundBooks 全链', async () => {
    const an = await app.inject({
      method: 'POST',
      url: '/api/worldview-digests/analyze',
      payload: { name: '世界观H', text: SAMPLE },
    });
    expect(an.statusCode).toBe(200);
    const draft = (an.json() as { draft: { name: string; sourceHash: string; digest: string } }).draft;
    expect(draft.digest).toBe(PROSE);
    expect(draft.sourceHash).toHaveLength(64);

    const saved = await app.inject({ method: 'POST', url: '/api/worldview-digests', payload: { draft } });
    expect(saved.statusCode).toBe(201);
    const pid = (saved.json() as { id: string }).id;

    const bound = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/worldview-digest`,
      payload: { profileId: pid },
    });
    expect(bound.statusCode).toBe(200);
    expect((bound.json() as { worldviewDigestId: string }).worldviewDigestId).toBe(pid);

    const listed = (await app.inject({ method: 'GET', url: '/api/worldview-digests' })).json() as Array<{
      id: string;
      boundBooks?: Array<{ id: string; title: string }>;
    }>;
    expect(listed.find((p) => p.id === pid)!.boundBooks).toEqual([{ id: bookId, title: '世界观 HTTP 测书' }]);
  });

  it('bind：description 已变 → 409 且绑定列仍 NULL', async () => {
    const an = await app.inject({
      method: 'POST',
      url: '/api/worldview-digests/analyze',
      payload: { name: '世界观失效', text: SAMPLE },
    });
    const draft = (an.json() as { draft: { name: string; sourceHash: string; digest: string } }).draft;
    const saved = await app.inject({ method: 'POST', url: '/api/worldview-digests', payload: { draft } });
    const pid = (saved.json() as { id: string }).id;
    const created = await app.inject({
      method: 'POST',
      url: '/api/books',
      payload: { title: '世界观失效测书', description: SAMPLE },
    });
    const changedBookId = (created.json() as { id: string }).id;
    // 直接改库模拟导入后设定集变动（description 与档案 sourceHash 失源）
    appDb.prepare('UPDATE books SET description = ? WHERE id = ?').run('设定集全文已重写：'.repeat(30), changedBookId);

    const bound = await app.inject({
      method: 'PUT',
      url: `/api/books/${changedBookId}/worldview-digest`,
      payload: { profileId: pid },
    });
    expect(bound.statusCode).toBe(409);
    expect(getBook(appDb, changedBookId)!.worldviewDigestId).toBeNull();
    const listed = (await app.inject({ method: 'GET', url: '/api/worldview-digests' })).json() as Array<{
      id: string;
      boundBooks?: Array<{ id: string }>;
    }>;
    expect(listed.find((p) => p.id === pid)!.boundBooks).toEqual([]);
  });

  it('bind：解绑（profileId=null）200；未知档案 404；未知书 404', async () => {
    const un = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/worldview-digest`,
      payload: { profileId: null },
    });
    expect(un.statusCode).toBe(200);
    expect((un.json() as { worldviewDigestId: string | null }).worldviewDigestId).toBeNull();

    const badProfile = await app.inject({
      method: 'PUT',
      url: `/api/books/${bookId}/worldview-digest`,
      payload: { profileId: 'nope' },
    });
    expect(badProfile.statusCode).toBe(404);

    const saved = await app.inject({
      method: 'POST',
      url: '/api/worldview-digests',
      payload: { draft: { name: '任意档案', sourceHash: 'b'.repeat(64), digest: PROSE } },
    });
    const pid = (saved.json() as { id: string }).id;
    const badBook = await app.inject({
      method: 'PUT',
      url: '/api/books/nope/worldview-digest',
      payload: { profileId: pid },
    });
    expect(badBook.statusCode).toBe(404);
  });

  it('DELETE：未知 404；在场 ok 且绑定书解绑', async () => {
    const unknown = await app.inject({ method: 'DELETE', url: '/api/worldview-digests/nope' });
    expect(unknown.statusCode).toBe(404);

    const created = await app.inject({
      method: 'POST',
      url: '/api/books',
      payload: { title: '世界观删除测书', description: SAMPLE },
    });
    const deleteBookId = (created.json() as { id: string }).id;
    const an = await app.inject({
      method: 'POST',
      url: '/api/worldview-digests/analyze',
      payload: { name: '待删档案', text: SAMPLE },
    });
    const draft = (an.json() as { draft: { name: string; sourceHash: string; digest: string } }).draft;
    const saved = await app.inject({ method: 'POST', url: '/api/worldview-digests', payload: { draft } });
    const pid = (saved.json() as { id: string }).id;
    const bound = await app.inject({
      method: 'PUT',
      url: `/api/books/${deleteBookId}/worldview-digest`,
      payload: { profileId: pid },
    });
    expect(bound.statusCode).toBe(200);

    const deleted = await app.inject({ method: 'DELETE', url: `/api/worldview-digests/${pid}` });
    expect(deleted.statusCode).toBe(200);
    expect((deleted.json() as { ok: boolean }).ok).toBe(true);
    expect(getBook(appDb, deleteBookId)!.worldviewDigestId).toBeNull();
  });
});
