import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type AppConfig } from '../../src/config';
import { resolveCompactSupply } from '../../src/context/compact';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import * as contractsRepo from '../../src/db/repositories/contracts';

/**
 * JC#1 特征化测试（重构前钉死现行行为）：resolveCompactSupply 全 flag 组合的
 * 状态→outcome 映射/skip 三态判别/shadow body 省略行为。
 * 重构（取数链抽共享原语）后本套必须保持全绿。
 */

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

let db: Database;

function makeConfig(opts: { main?: boolean; shadow?: boolean } = {}): AppConfig {
  return { ...loadConfig(LEGAL_ENV), l3Supply: opts.main ?? false, l3SupplyShadow: opts.shadow ?? false } as AppConfig;
}

const VALID_BODY = { schemaVersion: 1, styleProfile: { axes: {} }, voice: {} };

function insertContract(hash: string, bodyJson: string): void {
  contractsRepo.ensureContractVersion(db, { bookId: 'b', hash, bodyJson });
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-compact-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

describe('resolveCompactSupply 特征化（JC#1 重构前钉死）', () => {
  it('off：双 flag 关 → 零行为（有契约也不取数）', () => {
    insertContract('h1', JSON.stringify(VALID_BODY));
    expect(resolveCompactSupply(db, makeConfig(), { runRow: { contractHash: 'h1' } })).toEqual({ kind: 'off' });
  });

  it('main on skip 三态：no_contract_hash / contract_row_missing / contract_body_corrupt', () => {
    const cfg = makeConfig({ main: true });
    expect(resolveCompactSupply(db, cfg, { runRow: undefined })).toEqual({ kind: 'skipped', reason: 'no_contract_hash' });
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'absent' } })).toEqual({ kind: 'skipped', reason: 'contract_row_missing' });
    insertContract('h2', 'not-json');
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'h2' } })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
    insertContract('h3', JSON.stringify({ styleProfile: { axes: {} } })); // voice 缺 → corrupt
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'h3' } })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
  });

  it('main on 有效 → compiled body 透传', () => {
    insertContract('h4', JSON.stringify(VALID_BODY));
    expect(resolveCompactSupply(db, makeConfig({ main: true }), { runRow: { contractHash: 'h4' } })).toEqual({ kind: 'compiled', body: VALID_BODY });
  });

  it('shadow 单开：有效 → shadow{body}；缺席四态 → shadow{}（body 省略）', () => {
    const cfg = makeConfig({ shadow: true });
    insertContract('h5', JSON.stringify(VALID_BODY));
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'h5' } })).toEqual({ kind: 'shadow', body: VALID_BODY });
    insertContract('h6', 'not-json');
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'h6' } })).toEqual({ kind: 'shadow' });
    insertContract('h7', JSON.stringify({ styleProfile: { axes: {} } }));
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'h7' } })).toEqual({ kind: 'shadow' });
    expect(resolveCompactSupply(db, cfg, { runRow: { contractHash: 'absent' } })).toEqual({ kind: 'shadow' });
    expect(resolveCompactSupply(db, cfg, { runRow: undefined })).toEqual({ kind: 'shadow' });
  });

  it('主优先：双 flag 同开 → 主路径 compiled（非 shadow）', () => {
    insertContract('h8', JSON.stringify(VALID_BODY));
    expect(resolveCompactSupply(db, makeConfig({ main: true, shadow: true }), { runRow: { contractHash: 'h8' } }).kind).toBe('compiled');
  });
});