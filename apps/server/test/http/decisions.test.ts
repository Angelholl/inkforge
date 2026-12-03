import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import { createBook } from '../../src/db/repositories/books';
import * as contractsRepo from '../../src/db/repositories/contracts';
import { ensureOperatorSeeds } from '../../src/guidance/library';
import type { ContractBody } from '../../src/contract/types';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

describe('POST/GET /api/runs/:runId/decisions（L6-B 拍板记录端点）', () => {
  let dir: string;
  let db: Database;
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-dec-'));
    db = openDb(path.join(dir, 't.db'));
    migrate(db);
    const now = new Date().toISOString();
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('bT','书',?,?)").run(now, now);
    db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rT','bT','generate','done','{\"from\":1,\"to\":1}',?)").run(now);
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
      /* ignore */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 文件锁瞬态 */
    }
  });

  it('创建拍板：POST 201 回行字段齐', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs/rT/decisions', payload: { code: 'guidance_minimal_safe', choice: 'keep_minimal' } });
    expect(res.statusCode).toBe(201);
    const row = res.json() as { id: string; runId: string; code: string; choice: string; note?: string; createdAt: string };
    expect(row.id).toBeTruthy();
    expect(row.runId).toBe('rT');
    expect(row.code).toBe('guidance_minimal_safe');
    expect(row.choice).toBe('keep_minimal');
    expect(row.createdAt).toBeTruthy();
  });

  it('同 run 同码重复 POST → 409', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs/rT/decisions', payload: { code: 'guidance_minimal_safe', choice: 'switch_profile' } });
    expect(res.statusCode).toBe(409);
    expect((res.json() as { error: string }).error).toBe('该 run 此码已拍板');
  });

  it('未知 run → 404；列表 GET 回已答项', async () => {
    const nf = await app.inject({ method: 'POST', url: '/api/runs/rNOSUCH/decisions', payload: { code: 'guidance_minimal_safe', choice: 'keep_minimal' } });
    expect(nf.statusCode).toBe(404);
    const list = await app.inject({ method: 'GET', url: '/api/runs/rT/decisions' });
    expect(list.statusCode).toBe(200);
    const body = list.json() as { decisions: Array<{ code: string; choice: string }> };
    expect(body.decisions.length).toBe(1);
    expect(body.decisions[0]).toMatchObject({ code: 'guidance_minimal_safe', choice: 'keep_minimal' });
  });

  it('非法 choice → 400（schema 拒）', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs/rT/decisions', payload: { code: 'guidance_minimal_safe', choice: 'auto_fix' } });
    expect(res.statusCode).toBe(400);
  });
});

// chapter 接线（并入 decisions.test，卡面钉值 7）：L2 fallback → draft outputJson.guidancePending 在场；L2 off → 零键
function contractBodyJson(axes: Record<string, number>): string {
  const body: ContractBody = {
    schemaVersion: 1,
    sources: { bookId: 'b1', compileChapterNo: 4, descriptionSha256: 'd', style: { primaryProfileId: 'p', auxProfileIds: [], dimsSource: {}, sampleIds: [], metricsSha256: 'm' }, landingWordsSha256: 'l' },
    styleProfile: { rulesText: '', dims: { '语言与描写': '', '特色词汇': '', '结构与节奏': '', '情感基调': '', '尺度': '', '叙述方式': '' }, axes, terms: [], freqTerms: [] },
    voice: { medianSentenceLen: 20, p90SentenceLen: 34, dialogueRatio: 0.3, uniqueCharRatio: 0.6 },
    fewshot: { enabled: false },
    landingWords: { h: [], l: [] },
    gateParams: { styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20, budgetProfile: 'draft' },
    priority: { derived: [], independent: [] },
    operatorInput: {},
  };
  return JSON.stringify(body);
}

describe('draft outputJson.guidancePending 条件键（D-6：与 guidance_minimal_safe notice 同条件）', () => {
  let dir: string;
  let db: Database;
  let bookId: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-gp-'));
    db = openDb(path.join(dir, 't.db'));
    migrate(db);
    bookId = createBook(db, { title: '拍板接线测试书', description: '这是一个修真世界的测试设定。' }).id;
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run('ch4', bookId, 4, '第4章', JSON.stringify({ goal: '推进到第4章', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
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
      /* ignore */
    }
  });

  function freshRun(): string {
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, contract_hash, created_at) VALUES(?,?, 'generate', ?, 1, ?, ?)").run(
      `run-${Math.random().toString(36).slice(2)}`,
      bookId,
      JSON.stringify({ from: 4, to: 4 }),
      'h-sparse',
      new Date().toISOString(),
    );
    return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
  }

  async function runOnce(cfg: ReturnType<typeof loadConfig>): Promise<object | undefined> {
    const runId = freshRun();
    await runChapterPipeline({ db, provider: createDefaultMockProvider(), config: cfg, emit: () => undefined }, { runId, bookId, chapterNo: 4 });
    const row = db.prepare("SELECT output_json FROM run_steps WHERE run_id = ? AND step = 'draft' LIMIT 1").get(runId) as { output_json: string } | undefined;
    return row ? (JSON.parse(row.output_json) as object) : undefined;
  }

  it('L2 fallback 场景 draft outputJson.guidancePending 在场；L2 off 场景零键', async () => {
    ensureOperatorSeeds(db);
    contractsRepo.ensureContractVersion(db, { bookId, hash: 'h-sparse', bodyJson: contractBodyJson({}) });
    const on = await runOnce(loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-on'), INKFORGE_REFACTOR_L1_CONTRACT: 'on', INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on', INKFORGE_REFACTOR_L2_OPERATOR: 'on' }));
    expect((on as { guidancePending?: unknown } | undefined)?.guidancePending).toMatchObject({ code: 'guidance_minimal_safe' });
    const off = await runOnce(loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-off'), INKFORGE_REFACTOR_L1_CONTRACT: 'on', INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: 'on' }));
    expect('guidancePending' in (off as object)).toBe(false);
  });
});
