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

/** 种 3 行归因（gate/l0_check/l1_finding 各一），runId='rT'。 */
function seedRows(db: Database): void {
  const now = '2026-12-03T00:00:00Z';
  db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('bT','书',?,?)").run(now, now);
  db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at, contract_hash) VALUES('rT','bT','generate','done','{\"from\":1,\"to\":1}',?,'hashT')").run(now);
  db.prepare("INSERT INTO attribution_log(id, run_id, book_id, chapter_id, chapter_no, version_id, contract_hash, alarm, label, dimension, severity, created_at, anchor_key) VALUES('a1','rT','bT',NULL,NULL,'v1','hashT','gate','gate.pass','',NULL,?, '')").run(now);
  db.prepare("INSERT INTO attribution_log(id, run_id, book_id, chapter_id, chapter_no, version_id, contract_hash, alarm, label, dimension, severity, created_at, anchor_key) VALUES('a2','rT','bT','cT',1,'v1','hashT','l0_check','gateParams.lengthBand','length','hard',?, 'length')").run(now);
  db.prepare("INSERT INTO attribution_log(id, run_id, book_id, chapter_id, chapter_no, version_id, contract_hash, alarm, label, dimension, severity, details_json, created_at, anchor_key) VALUES('a3','rT','bT','cT',1,'v1','hashT','l1_finding','styleProfile','文风贴合','major','{\"quote\":\"引文甲\"}',?, '文风贴合#ab')").run(now);
}

describe('GET /api/runs/:runId/attribution（L4-C 人读报告端点）', () => {
  let dir: string;
  let db: Database;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-attrib-http-'));
  });

  afterAll(() => {
    try {
      db?.close();
    } catch {
      /* 忽略 */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 文件锁瞬态 */
    }
  });

  it('flag off → {enabled:false,report:\'\'}（端点常注册）', async () => {
    db = openDb(path.join(dir, 'off.db'));
    migrate(db);
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-off') });
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
    const res = await app.inject({ method: 'GET', url: '/api/runs/rT/attribution' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ enabled: false, report: '' });
    await app.close();
  });

  it('flag on + 种 3 行 → enabled:true 且 report 含 label 字样', async () => {
    db = openDb(path.join(dir, 'on.db'));
    migrate(db);
    seedRows(db);
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-on'), INKFORGE_REFACTOR_L4_TELEM: 'on' });
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
    const res = await app.inject({ method: 'GET', url: '/api/runs/rT/attribution' });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { enabled: boolean; report: string };
    expect(body.enabled).toBe(true);
    expect(body.report).toContain('gate.pass');
    expect(body.report).toContain('gateParams.lengthBand');
    await app.close();
  });
});
