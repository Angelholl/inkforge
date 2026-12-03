import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { migrate } from '../../src/db/migrate';
import { openDb } from '../../src/db/open';
import { createDefaultMockProvider } from '../../src/llm/mock';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

const FLAG_KEYS = [
  'l1Contract',
  'l1ContractShadow',
  'wdigest',
  'l2Operator',
  'l2OperatorShadow',
  'l3Supply',
  'l3SupplyShadow',
  'l4GateBind',
  'l4GateBindShadow',
  'l4Mem',
  'l4MemShadow',
  'l4Telem',
  'l5QcReal',
  'l5QcRealShadow',
  'l5Triage',
  'l5TriageShadow',
] as const;

describe('GET /api/refactor/flags（L6-B flag 观测面：只读非控制）', () => {
  let dir: string;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-flags-'));
  });

  afterAll(() => {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 文件锁瞬态 */
    }
  });

  it('16 键全布尔且缺省全 false（LEGAL_ENV 无 flag env）', async () => {
    const db = openDb(path.join(dir, 'off.db'));
    migrate(db);
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-off') });
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
    const res = await app.inject({ method: 'GET', url: '/api/refactor/flags' });
    expect(res.statusCode).toBe(200);
    const flags = (res.json() as { flags: Record<string, unknown> }).flags;
    expect(Object.keys(flags).sort()).toEqual([...FLAG_KEYS].sort());
    for (const k of FLAG_KEYS) expect(flags[k]).toBe(false);
    await app.close();
    db.close();
  });

  it('INKFORGE_REFACTOR_L5_TRIAGE=on → l5Triage:true 且其余 false', async () => {
    const db = openDb(path.join(dir, 'on.db'));
    migrate(db);
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: path.join(dir, 'srv-on'), INKFORGE_REFACTOR_L5_TRIAGE: 'on' });
    const app = await buildApp({ config, provider: createDefaultMockProvider(), db, inlineQueue: true });
    const res = await app.inject({ method: 'GET', url: '/api/refactor/flags' });
    expect(res.statusCode).toBe(200);
    const flags = (res.json() as { flags: Record<string, unknown> }).flags;
    expect(flags.l5Triage).toBe(true);
    for (const k of FLAG_KEYS) if (k !== 'l5Triage') expect(flags[k]).toBe(false);
    await app.close();
    db.close();
  });
});
