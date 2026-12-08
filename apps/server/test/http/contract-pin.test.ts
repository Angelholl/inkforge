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
import { createDefaultMockProvider } from '../../src/llm/mock';
import { STYLE_DIMENSIONS } from '@inkforge/shared';

// 夹具手法沿 test/http/fusion-gate.test.ts（buildApp+loadConfig 注入 flag env）；六源夹具沿 test/contract/collect.test.ts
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

async function createRunWithChapters(): Promise<void> {
  // 样书需带章+blueprint（POST /api/runs blueprint 前验）
  for (let i = 1; i <= 1; i++) {
    db.prepare(
      'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
    ).run(`ch-pin-${i}`, bookId, i, `第${i}章`, JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
  }
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-contract-pin-'));
  const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv') });
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
  const created = await app.inject({
    method: 'POST',
    url: '/api/books',
    payload: { title: '钉版测书', description: '描述：示例设定简介。', outline: '大纲：示例卷一。' },
  });
  bookId = (created.json() as { id: string }).id;
  await createRunWithChapters();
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

describe('run 创建契约钉版（flag INKFORGE_REFACTOR_L1_CONTRACT）', () => {
  it('flag 缺省 off：run 不编译不钉版（零行为变化）', async () => {
    const res = await app.inject({ method: 'POST', url: '/api/runs', payload: { bookId, mode: 'generate', fromChapter: 1, toChapter: 1 } });
    expect(res.statusCode).toBe(202);
    const runId = (res.json() as { runId: string }).runId;
    const run = await app.inject({ method: 'GET', url: `/api/runs/${runId}` });
    expect((run.json() as { contractHash?: string }).contractHash).toBeUndefined();
    expect((db.prepare('SELECT COUNT(*) AS n FROM contract_versions').get() as { n: number }).n).toBe(0);
  });

  it('flag on + 缺源书：202 照常 + runs.error 记账 + 不钉版', async () => {
    db.prepare("UPDATE books SET description='' WHERE id=?").run(bookId);
    const flagConfig = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv'), INKFORGE_REFACTOR_L1_CONTRACT: 'on' });
    const flagApp = await buildApp({ config: flagConfig, provider: createDefaultMockProvider(), db, inlineQueue: true });
    try {
      const res = await flagApp.inject({ method: 'POST', url: '/api/runs', payload: { bookId, mode: 'generate', fromChapter: 1, toChapter: 1 } });
      expect(res.statusCode).toBe(202);
      const runId = (res.json() as { runId: string }).runId;
      const run = await flagApp.inject({ method: 'GET', url: `/api/runs/${runId}` });
      const body = run.json() as { error?: string; contractHash?: string; status: string };
      expect(body.error).toContain('contract compile failed');
      expect(body.contractHash).toBeUndefined();
      expect(body.status).toBe('queued');
    } finally {
      await flagApp.close();
    }
  });

  it('flag on + 六源齐备书：钉 64hex hash + contract_versions 幂等', async () => {
    const { rulesJson, samplesJson } = insertProfileRow(db, 'p-pin');
    // 绑定带快照：boundAt 已退出契约面（主审直修，回归见 collect.test.ts live 回落用例），带不带快照 hash 均稳定
    setBookStyleProfile(db, bookId, 'p-pin', { profileId: 'p-pin', version: 1, rulesJson, samplesJson });
    db.prepare("UPDATE books SET description='描述：恢复非空设定简介。' WHERE id=?").run(bookId);
    const flagConfig = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv'), INKFORGE_REFACTOR_L1_CONTRACT: 'on' });
    const flagApp = await buildApp({ config: flagConfig, provider: createDefaultMockProvider(), db, inlineQueue: true });
    try {
      const res = await flagApp.inject({ method: 'POST', url: '/api/runs', payload: { bookId, mode: 'generate', fromChapter: 1, toChapter: 1 } });
      expect(res.statusCode).toBe(202);
      const runId = (res.json() as { runId: string }).runId;
      const run = await flagApp.inject({ method: 'GET', url: `/api/runs/${runId}` });
      expect((run.json() as { contractHash?: string }).contractHash).toMatch(/^[0-9a-f]{64}$/);
      // 同书第二次 POST：INSERT OR IGNORE 幂等，contract_versions 仍 1 行
      const res2 = await flagApp.inject({ method: 'POST', url: '/api/runs', payload: { bookId, mode: 'generate', fromChapter: 1, toChapter: 1 } });
      expect(res2.statusCode).toBe(202);
      expect((db.prepare('SELECT COUNT(*) AS n FROM contract_versions').get() as { n: number }).n).toBe(1);
    } finally {
      await flagApp.close();
    }
  });
});
