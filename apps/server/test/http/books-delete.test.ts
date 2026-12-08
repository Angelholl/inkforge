import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RunDto } from '@inkforge/shared';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { openDb, type Database } from '../../src/db/open';
import { queryWorldviewDigest } from '../../src/context/service';

let dir: string;
let db: Database;
let app: Awaited<ReturnType<typeof buildApp>>;
let bookId: string;

/** 按书聚合计数（覆盖经 chapters/runs/characters 中转的关联表）。 */
function countByBook(sql: string): number {
  return (db.prepare(sql).get(bookId) as { n: number }).n;
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-books-delete-'));
  const config = loadConfig({ STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs', INKFORGE_DATA_DIR: dir });
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });

  const created = await app.inject({
    method: 'POST',
    url: '/api/books',
    payload: { title: '删书测试书', characters: [{ name: '张三' }] },
  });
  expect(created.statusCode).toBe(201);
  bookId = (created.json() as { id: string }).id;

  const imported = await app.inject({
    method: 'POST',
    url: `/api/books/${bookId}/import-original`,
    payload: { chapters: [{ title: '第一章 山门', content: '少年抬头望向远方，山风掠过松林，影子被夕阳拉得很长。' }] },
  });
  expect(imported.statusCode).toBe(201);

  const bp = await app.inject({
    method: 'PUT',
    url: `/api/books/${bookId}/chapters/2/blueprint`,
    payload: { title: '第二章', blueprint: { goal: '推进主线', beats: ['进镇'], mustHaveBeats: [], bannedTopics: [] }, targetChars: 500 },
  });
  expect(bp.statusCode).toBe(200);

  // 真实 generate 产 runs/run_steps/chapter_versions/summaries（mock 内联队列）
  const gen = await app.inject({ method: 'POST', url: `/api/books/${bookId}/chapters/2/generate`, payload: {} });
  expect(gen.statusCode).toBe(202);
  const runId = (gen.json() as { runId: string }).runId;
  let run: RunDto | null = null;
  for (let i = 0; i < 100; i++) {
    await new Promise((r) => setTimeout(r, 100));
    const rr = await app.inject({ method: 'GET', url: `/api/runs/${runId}` });
    run = rr.json() as RunDto;
    if (run.status === 'done' || run.status === 'failed') break;
  }
  expect(run?.status).toBe('done');

  // 流水线可能不产的工件直插补齐（伏笔无手动 CRUD 入口；partial 按真实 step 补一行）
  db.prepare(
    "INSERT INTO foreshadowings(id, book_id, description, planted_ch, advanced_json, status, created_at) VALUES('fs-del-1', ?, '玉佩来历', 1, '[]', 'open', ?)",
  ).run(bookId, new Date().toISOString());
  const characterId = (db.prepare('SELECT id FROM characters WHERE book_id = ? LIMIT 1').get(bookId) as { id: string }).id;
  db.prepare(
    "INSERT INTO character_states(id, character_id, chapter_no, state_json, created_at) VALUES('cs-del-1', ?, 1, '{}', ?)",
  ).run(characterId, new Date().toISOString());
  const stepId = (db.prepare('SELECT id FROM run_steps WHERE run_id = ? LIMIT 1').get(runId) as { id: string }).id;
  db.prepare(
    "INSERT OR IGNORE INTO partial_outputs(run_step_id, content, updated_at) VALUES(?, '残稿片段', ?)",
  ).run(stepId, new Date().toISOString());
  // 全局工件（风格档案不入书级联）直插一行，删书后须原样保留
  db.prepare(
    "INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES('sp-del-1', '公版档案', 'inline:abcd1234', 'h', 1, '{}', '[]', '{}', ?)",
  ).run(new Date().toISOString());
});

afterAll(async () => {
  await app.close();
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

describe('DELETE /api/books/:bookId', () => {
  it('删书级联：200 后 book 404，全部关联表清零', async () => {
    // 删除前各表确有数据（级联断言非空过）
    expect(countByBook('SELECT COUNT(*) AS n FROM chapters WHERE book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_versions v JOIN chapters c ON c.id = v.chapter_id WHERE c.book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_fts f JOIN chapters c ON c.id = f.chapter_id WHERE c.book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM runs WHERE book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM run_steps s JOIN runs r ON r.id = s.run_id WHERE r.book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM partial_outputs p JOIN run_steps s ON s.id = p.run_step_id JOIN runs r ON r.id = s.run_id WHERE r.book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_summaries WHERE book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM characters WHERE book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM character_states cs JOIN characters c ON c.id = cs.character_id WHERE c.book_id = ?')).toBeGreaterThan(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM foreshadowings WHERE book_id = ?')).toBeGreaterThan(0);

    const r = await app.inject({ method: 'DELETE', url: `/api/books/${bookId}` });
    expect(r.statusCode).toBe(200);
    expect(r.json() as { ok: boolean }).toEqual({ ok: true });

    expect(await app.inject({ method: 'GET', url: `/api/books/${bookId}` }).then((x) => x.statusCode)).toBe(404);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapters WHERE book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_versions v JOIN chapters c ON c.id = v.chapter_id WHERE c.book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_fts f JOIN chapters c ON c.id = f.chapter_id WHERE c.book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM runs WHERE book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM run_steps s JOIN runs r ON r.id = s.run_id WHERE r.book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM partial_outputs p JOIN run_steps s ON s.id = p.run_step_id JOIN runs r ON r.id = s.run_id WHERE r.book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM chapter_summaries WHERE book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM characters WHERE book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM character_states cs JOIN characters c ON c.id = cs.character_id WHERE c.book_id = ?')).toBe(0);
    expect(countByBook('SELECT COUNT(*) AS n FROM foreshadowings WHERE book_id = ?')).toBe(0);
    // 全局工件不受牵连：风格档案原样保留
    expect((db.prepare("SELECT COUNT(*) AS n FROM style_profiles WHERE id = 'sp-del-1'").get() as { n: number }).n).toBe(1);
  });

  it('CORS 预检放行 DELETE（tauri webview 跨域删除链路）', async () => {
    const preflight = await app.inject({
      method: 'OPTIONS',
      url: `/api/books/${bookId}`,
      headers: {
        origin: 'http://tauri.localhost',
        'access-control-request-method': 'DELETE',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(preflight.statusCode).toBe(204);
    expect(preflight.headers['access-control-allow-methods']).toContain('DELETE');
  });

  it('书不存在 → 404', async () => {
    const r = await app.inject({ method: 'DELETE', url: '/api/books/no-such-book' });
    expect(r.statusCode).toBe(404);
  });

  it('存在 running run → 409，取消后可删', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '409 守卫书' } });
    const guardId = (created.json() as { id: string }).id;
    db.prepare(
      "INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, skip_failures, salvage_partial, max_rounds, created_at) VALUES('guard-run-1', ?, 'generate', 'running', '[1,1]', 1, 1, 2, ?)",
    ).run(guardId, new Date().toISOString());

    const conflict = await app.inject({ method: 'DELETE', url: `/api/books/${guardId}` });
    expect(conflict.statusCode).toBe(409);

    db.prepare("UPDATE runs SET status = 'cancelled' WHERE id = 'guard-run-1'").run();
    const ok = await app.inject({ method: 'DELETE', url: `/api/books/${guardId}` });
    expect(ok.statusCode).toBe(200);
  });

  it('删书清 attribution_log 孤儿行（他书行对照保留）', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '归因孤儿书' } });
    const orphanId = (created.json() as { id: string }).id;
    const now = new Date().toISOString();
    // 种两行：book_id 指向该书 / 他书（attribution_log 无 FK，0022 先例）
    db.prepare(
      "INSERT INTO attribution_log(id, run_id, book_id, version_id, alarm, label, created_at) VALUES('al-del-a', 'r-al-x', ?, 'v-al-x', 'gate', 'n/a', ?)",
    ).run(orphanId, now);
    db.prepare(
      "INSERT INTO attribution_log(id, run_id, book_id, version_id, alarm, label, created_at) VALUES('al-del-b', 'r-al-x', 'other-book-al', 'v-al-y', 'gate', 'n/a', ?)",
    ).run(now);

    const del = await app.inject({ method: 'DELETE', url: `/api/books/${orphanId}` });
    expect(del.statusCode).toBe(200);
    expect((db.prepare('SELECT COUNT(*) AS n FROM attribution_log WHERE book_id = ?').get(orphanId) as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM attribution_log WHERE book_id = 'other-book-al'").get() as { n: number }).n).toBe(1);
    db.prepare("DELETE FROM attribution_log WHERE id = 'al-del-b'").run(); // 对照行清场，不污染后续用例
  });

  it('删书清 worldview_profiles 孤儿档案（他书档案对照保留）', async () => {
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '世界观孤儿书' } });
    const orphanId = (created.json() as { id: string }).id;
    const now = new Date().toISOString();
    // 种两档案：一本绑定该书（books.worldview_digest_id 无 FK，0020 先例），一本归属他书
    db.prepare("INSERT INTO worldview_profiles(id, name, created_at) VALUES('wp-del-a', '孤儿档案', ?)").run(now);
    db.prepare("INSERT INTO worldview_profiles(id, name, created_at) VALUES('wp-del-b', '他书档案', ?)").run(now);
    db.prepare("UPDATE books SET worldview_digest_id = 'wp-del-a' WHERE id = ?").run(orphanId);

    const del = await app.inject({ method: 'DELETE', url: `/api/books/${orphanId}` });
    expect(del.statusCode).toBe(200);
    expect((db.prepare("SELECT COUNT(*) AS n FROM worldview_profiles WHERE id = 'wp-del-a'").get() as { n: number }).n).toBe(0);
    expect((db.prepare("SELECT COUNT(*) AS n FROM worldview_profiles WHERE id = 'wp-del-b'").get() as { n: number }).n).toBe(1);
    db.prepare("DELETE FROM worldview_profiles WHERE id = 'wp-del-b'").run(); // 对照行清场
  });

  it('共享档案绑定随删书存活（他书绑定完好+消费路径可达——JC#6 悬空修复红绿钉）', async () => {
    const createdA = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '共享档案书A' } });
    const createdB = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '共享档案书B' } });
    const bookA = (createdA.json() as { id: string }).id;
    const bookB = (createdB.json() as { id: string }).id;
    const now = new Date().toISOString();
    // 种：一档案同绑两书（books.worldview_digest_id 无 FK/无互斥检查，跨书共享结构上允许）
    db.prepare("INSERT INTO worldview_profiles(id, name, created_at) VALUES('wp-shared', '共享档案', ?)").run(now);
    db.prepare('UPDATE books SET worldview_digest_id = ? WHERE id IN (?, ?)').run('wp-shared', bookA, bookB);

    const del = await app.inject({ method: 'DELETE', url: `/api/books/${bookA}` });
    expect(del.statusCode).toBe(200);
    // 档案行存活（共享≠孤儿：OPEN-7 追认 DEC-2026-1205-01④ 清理本意=仅删无人再引用者）
    expect((db.prepare("SELECT COUNT(*) AS n FROM worldview_profiles WHERE id = 'wp-shared'").get() as { n: number }).n).toBe(1);
    // 他书绑定完好 + 消费路径可达（queryWorldviewDigest 不静默降级 undefined）
    expect((db.prepare('SELECT worldview_digest_id AS wid FROM books WHERE id = ?').get(bookB) as { wid: string }).wid).toBe('wp-shared');
    expect(queryWorldviewDigest(db, bookB)).toBeDefined();
    db.prepare("DELETE FROM worldview_profiles WHERE id = 'wp-shared'").run(); // 清场不污染后续用例
  });
});
