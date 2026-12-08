import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useLandingWordsFixture } from '../helpers/landing-words-fixture';

// CI hermetic：契约六源词表在 runner 不存在→回落 0 词默认模板→ContractSourceError（helper 注释详）
const wordsFixture = useLandingWordsFixture();
afterAll(() => {
  wordsFixture.restore();
});
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb, type Database } from '../../src/db/open';
import { setBookStyleProfile } from '../../src/db/repositories/books';
import { collectContractSources } from '../../src/contract/collect';
import { compileContract } from '../../src/contract/compile';
import { ensureContractVersion } from '../../src/db/repositories/contracts';
import { appendReconcileLog } from '../../src/db/repositories/reconcile';
import { createDefaultMockProvider } from '../../src/llm/mock';
import { STYLE_DIMENSIONS } from '@inkforge/shared';

// 查询面夹具：六源样书沿 test/http/contract-pin.test.ts（绑定带快照，boundAt 已退出契约面）；flag 无关——查询面不读 flag
const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};
const VOICE = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0.3, uniqueCharRatio: 0.5 };

function insertProfileRow(db: Database, id: string): { rulesJson: string; samplesJson: string } {
  // compileContract 钉死七维 dims 全键非空 → 夹具按 STYLE_DIMENSIONS 全量生成
  const dims = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, '从容']));
  const axes = { 叙述温度: 50, 语言密度: 50, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
  const rulesJson = JSON.stringify({ rulesText: '短句为主。', dims, axes });
  const samplesJson = JSON.stringify([{ id: 's1', text: '样本一。' }, { id: 's2', text: '样本二。' }]);
  db.prepare(
    'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
  ).run(id, '档案', 'src/x.txt', 'hash', 1, rulesJson, samplesJson, JSON.stringify(VOICE), new Date().toISOString());
  return { rulesJson, samplesJson };
}

let app: Awaited<ReturnType<typeof buildApp>>;
let db: Database;
let dir: string;
let bookId: string;
let hash: string;
let compiledBody: unknown;

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-contracts-query-'));
  const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv') });
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
  const created = await app.inject({
    method: 'POST',
    url: '/api/books',
    payload: { title: '查询测书', description: '描述：示例设定简介。', outline: '大纲：示例卷一。' },
  });
  bookId = (created.json() as { id: string }).id;
  // 六源齐备：插档案 + 绑定带快照
  const { rulesJson, samplesJson } = insertProfileRow(db, 'p-query');
  setBookStyleProfile(db, bookId, 'p-query', { profileId: 'p-query', version: 1, rulesJson, samplesJson });
  // 种入一行契约：collect → compile → ensure（直接经仓储，不经 run 管线）
  const sources = collectContractSources(db, bookId, config, 1);
  const compiled = compileContract(sources);
  hash = compiled.hash;
  compiledBody = compiled.body;
  ensureContractVersion(db, { bookId, hash, bodyJson: compiled.bodyJson });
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
    /* ignore */
  }
});

describe('契约查询面三端点', () => {
  it('GET /api/books/:id/contracts：列表+hash+createdAt', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/books/${bookId}/contracts` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { contracts: Array<{ id: string; hash: string; createdAt: string }> };
    expect(body.contracts).toHaveLength(1);
    expect(body.contracts[0]!.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.contracts[0]!.createdAt).not.toBe('');
  });

  it('未知书 404', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/books/no-such-book/contracts' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not found' });
  });

  it('GET /api/contracts/:hash：body 直出', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/contracts/${hash}` });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { id: string; hash: string; bookId: string; createdAt: string; body: unknown };
    expect(body.body).toEqual(compiledBody);
    expect(body.hash).toBe(hash);
    expect(body.bookId).toBe(bookId);
    expect(body.createdAt).not.toBe('');
  });

  it('未知 hash 404', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/contracts/${'a'.repeat(64)}` });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not found' });
  });

  it('verify：源未漂 → status ok', async () => {
    const res = await app.inject({ method: 'GET', url: `/api/contracts/${hash}/verify` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ hash, status: 'ok' });
  });

  it('verify：description 漂移 → status drift + recomputedHash；解绑风格 → drift + reason', async () => {
    db.prepare('UPDATE books SET description=? WHERE id=?').run('描述：已被改动的设定简介。', bookId);
    let res = await app.inject({ method: 'GET', url: `/api/contracts/${hash}/verify` });
    expect(res.statusCode).toBe(200);
    let body = res.json() as { hash: string; status: string; recomputedHash?: string; reason?: string };
    expect(body.status).toBe('drift');
    expect(body.recomputedHash).toMatch(/^[0-9a-f]{64}$/);
    expect(body.recomputedHash).not.toBe(hash);
    // 追加：解绑风格档案 → collect 抛（reason 显式化）
    setBookStyleProfile(db, bookId, null);
    res = await app.inject({ method: 'GET', url: `/api/contracts/${hash}/verify` });
    expect(res.statusCode).toBe(200);
    body = res.json() as { hash: string; status: string; reason?: string };
    expect(body.status).toBe('drift');
    expect(body.reason).toContain('style');
  });

  // G1 硬前置对账卡（DEC-2026-1205-01②）：连续零漂移天数聚合只读端点。
  // buildApp 常驻 queue loop 首 tick 已落 UTC 今日 daily 行（生产接线现场实证，空库读数全零）。
  // 用例按文件序执行共享本库——插入序列即最终态剧本；日界用 UTC 与模块 todayUtc 同基。
  describe('GET /api/reconcile/daily（G1③ 读数面）', () => {
    const utcToday = new Date().toISOString().slice(0, 10);
    const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
    const insertDaily = (d: string, driftCount: number) =>
      appendReconcileLog(db, { type: 'daily', runsCount: 0, snapshotCount: 0, versionCount: 0, missingCount: 0, driftCount, sampleTotal: 5, sampleOk: 5 - driftCount, day: d });

    it('启动接线落行：queue loop tick 已驱动 daily 对账，UTC 今日恰一行全零 → streak=1', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/reconcile/daily' });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { days: Array<{ day: string; driftCount: number }>; consecutiveZeroDriftDays: number };
      expect(body.days).toHaveLength(1); // 日锚+节流：多 tick 只落一行
      expect(body.days[0]!.day).toBe(utcToday);
      expect(body.days[0]!.driftCount).toBe(0);
      expect(body.consecutiveZeroDriftDays).toBe(1);
    });

    it('断日破链：D-6/D-5 全零+D-3 全零，今日→D-3 间隔 2 天 → streak=1', async () => {
      insertDaily(day(6), 0);
      insertDaily(day(5), 0); // D-4 留空 = 断日
      insertDaily(day(3), 0);
      const res = await app.inject({ method: 'GET', url: '/api/reconcile/daily' });
      expect(res.statusCode).toBe(200);
      const body = res.json() as { days: Array<{ day: string; driftCount: number }>; consecutiveZeroDriftDays: number };
      expect(body.days.map((r) => r.day)).toEqual([utcToday, day(3), day(5), day(6)]); // DESC
      expect(body.consecutiveZeroDriftDays).toBe(1); // 今日行下望 D-4 无行即止
    });

    it('全零生长：补 D-2/D-1 连上今日 → streak=4（今日→D-1→D-2→D-3，断日 D-4 止）', async () => {
      insertDaily(day(2), 0);
      insertDaily(day(1), 0);
      const res = await app.inject({ method: 'GET', url: '/api/reconcile/daily' });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { consecutiveZeroDriftDays: number }).consecutiveZeroDriftDays).toBe(4);
    });

    it('最新日漂移：明日行 drift=2 入表成最新 → streak=0（当日读数须零漂移）', async () => {
      insertDaily(day(-1), 2);
      const res = await app.inject({ method: 'GET', url: '/api/reconcile/daily' });
      expect(res.statusCode).toBe(200);
      expect((res.json() as { consecutiveZeroDriftDays: number }).consecutiveZeroDriftDays).toBe(0);
    });
  });
});
