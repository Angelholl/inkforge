import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createDefaultMockProvider } from '../../src/llm/mock';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

describe('POST/GET /api/books/:bookId/blind-evals（L6-C 盲评载体端点）', () => {
  let dir: string;
  let db: Database;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-blind-'));
    db = openDb(path.join(dir, 't.db'));
    migrate(db);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('bB','盲评书',?,?)").run(now, now);
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('bX','别书',?,?)").run(now, now);
    // 同书两 done run（章 1-3）；一未完成 run；别书一 done run
    db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rA','bB','generate','done','{\"from\":1,\"to\":3}',?)").run(now);
    db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rB','bB','generate','done','{\"from\":1,\"to\":3}',?)").run(now + '1');
    db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rRun','bB','generate','paused','{\"from\":1,\"to\":3}',?)").run(now + '2');
    db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rX','bX','generate','done','{\"from\":1,\"to\":3}',?)").run(now + '3');
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv') });
    app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
  });

  afterAll(async () => {
    try {
      await app?.close();
    } catch {
      /* ignore */
    }
    try {
      db?.close();
    } catch {
      /* Windows 文件锁瞬态 */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  it('创建：同书同章两 done run → 201；响应无 labelMap 键（经 redactBlind）', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rB', chapterNo: 2 } });
    expect(res.statusCode).toBe(201);
    const row = res.json() as Record<string, unknown> & { id: string; chapterNo: number };
    expect(row.id).toBeTruthy();
    expect(row.chapterNo).toBe(2);
    expect('labelMap' in row).toBe(false);
  });

  it('校验：run 未 done → 400；章号越界 → 400；跨书 run → 400；同 run 两次 → 400', async () => {
    const notDone = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rRun', chapterNo: 2 } });
    expect(notDone.statusCode).toBe(400);
    const outOfRange = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rB', chapterNo: 99 } });
    expect(outOfRange.statusCode).toBe(400);
    const crossBook = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rX', chapterNo: 2 } });
    expect(crossBook.statusCode).toBe(400);
    const sameRun = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rA', chapterNo: 2 } });
    expect(sameRun.statusCode).toBe(400);
    const nf = await app.inject({ method: 'POST', url: '/api/books/bNOSUCH/blind-evals', payload: { runAId: 'rA', runBId: 'rB', chapterNo: 2 } });
    expect(nf.statusCode).toBe(404);
  });

  it('泄盲防护：GET 列表未评分行无 labelMap 键（字段级剔除非 null——\'labelMap\' in row 为 false）', async () => {
    const list = await app.inject({ method: 'GET', url: '/api/books/bB/blind-evals' });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { evals: Array<Record<string, unknown>> };
    expect(body.evals.length).toBeGreaterThanOrEqual(1);
    for (const row of body.evals) {
      expect('labelMap' in row).toBe(false);
      expect(row.scores).toBeUndefined();
    }
  });

  it('评分定稿：POST scores → 200 回 labelMap 揭示+scores 含 rulerVersion blind-r1+scoredAt；再 POST → 409', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rB', chapterNo: 3 } });
    const id = (created.json() as { id: string }).id;
    const scores = { 甲: { overall: 8, note: '顺' }, 乙: { overall: 6 } };
    const post = await app.inject({ method: 'POST', url: `/api/blind-evals/${id}/scores`, payload: scores });
    expect(post.statusCode).toBe(200);
    const row = post.json() as { labelMap: { 甲: 'a' | 'b' }; scores: { 甲: { overall: number }; 乙: { overall: number }; rulerVersion: string }; scoredAt: string };
    expect(['a', 'b']).toContain(row.labelMap.甲);
    expect(row.scores.rulerVersion).toBe('blind-r1');
    expect(row.scores.甲.overall).toBe(8);
    expect(row.scoredAt).toBeTruthy();
    // 评分后列表读面：该行已评分 → labelMap 揭示在场
    const list = await app.inject({ method: 'GET', url: '/api/books/bB/blind-evals' });
    const scored = ((list.json() as { evals: Array<Record<string, unknown>> }).evals).find((r) => r.id === id);
    expect(scored && 'labelMap' in scored).toBe(true);
    const again = await app.inject({ method: 'POST', url: `/api/blind-evals/${id}/scores`, payload: scores });
    expect(again.statusCode).toBe(409);
    expect((again.json() as { error: string }).error).toBe('该盲评已评分');
    const nf = await app.inject({ method: 'POST', url: '/api/blind-evals/nosuch/scores', payload: scores });
    expect(nf.statusCode).toBe(404);
  });

  it('评分 schema：overall 0/11/小数 → 400；拒 400 后该行 scores_json IS NULL 保持零污染', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books/bB/blind-evals', payload: { runAId: 'rA', runBId: 'rB', chapterNo: 1 } });
    const id = (created.json() as { id: string }).id;
    const zero = await app.inject({ method: 'POST', url: `/api/blind-evals/${id}/scores`, payload: { 甲: { overall: 0 }, 乙: { overall: 5 } } });
    expect(zero.statusCode).toBe(400);
    const eleven = await app.inject({ method: 'POST', url: `/api/blind-evals/${id}/scores`, payload: { 甲: { overall: 11 }, 乙: { overall: 5 } } });
    expect(eleven.statusCode).toBe(400);
    const frac = await app.inject({ method: 'POST', url: `/api/blind-evals/${id}/scores`, payload: { 甲: { overall: 7.5 }, 乙: { overall: 5 } } });
    expect(frac.statusCode).toBe(400);
    const row = db.prepare('SELECT scores_json FROM blind_eval WHERE id = ?').get(id) as { scores_json: string | null };
    expect(row.scores_json).toBeNull();
  });
});
