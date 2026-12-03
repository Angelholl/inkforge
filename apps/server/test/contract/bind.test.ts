import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type AppConfig } from '../../src/config';
import { resolveBoundGateParams, type BoundGateParams } from '../../src/contract/bind';
import { L1_GATE_PARAM_DEFAULTS } from '../../src/contract/defaults';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import * as contractsRepo from '../../src/db/repositories/contracts';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

const DERIVED: BoundGateParams = {
  styleDriftBand: 0.5,
  lengthBand: 0.25,
  wordDensityPerKilo: 7,
  shrinkGuardFloor: 0.9,
};

let db: Database;

function makeConfig(opts: { main?: boolean; shadow?: boolean } = {}): AppConfig {
  return { ...loadConfig(LEGAL_ENV), l4GateBind: opts.main ?? false, l4GateBindShadow: opts.shadow ?? false } as AppConfig;
}

function insertContract(hash: string, gateParams: object, raw?: string): void {
  const body = raw ?? JSON.stringify({ gateParams });
  contractsRepo.ensureContractVersion(db, { bookId: 'b', hash, bodyJson: body });
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bind-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

describe('resolveBoundGateParams 门参数契约绑定', () => {
  it('bound 出件：契约 gateParams 四键直读透传', () => {
    insertContract('h1', { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: 'draft', styleDriftBand: DERIVED.styleDriftBand, lengthBand: DERIVED.lengthBand, wordDensityPerKilo: DERIVED.wordDensityPerKilo, shrinkGuardFloor: DERIVED.shrinkGuardFloor });
    const out = resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'h1' });
    expect(out).toEqual({ kind: 'bound', bound: DERIVED });
  });

  it('skip 三态：no_contract_hash/contract_row_missing/body_corrupt（gateParams 缺键）', () => {
    expect(resolveBoundGateParams(db, makeConfig({ main: true }), undefined)).toEqual({ kind: 'skipped', reason: 'no_contract_hash' });
    expect(resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'absent' })).toEqual({ kind: 'skipped', reason: 'contract_row_missing' });
    insertContract('h2', {}, '{"gateParams":{}}'); // 键缺 → corrupt（禁默认值替代）
    expect(resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'h2' })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
    insertContract('h3', {}, JSON.stringify({ gateParams: { ...DERIVED, lengthBand: -1 } })); // 非有限正数 → corrupt
    expect(resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'h3' })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
    insertContract('h4', {}, 'not-json'); // 坏 JSON → corrupt
    expect(resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'h4' })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
  });

  it('shadow 差分：契约 6.0 vs 现行 6.0 无差分不出件；7.0 差分收 [wordDensityPerKilo]', () => {
    insertContract('h5', L1_GATE_PARAM_DEFAULTS);
    const noDiff = resolveBoundGateParams(db, makeConfig({ shadow: true }), { contractHash: 'h5' });
    expect(noDiff.kind).toBe('shadow');
    if (noDiff.kind === 'shadow') expect(noDiff.diffs).toEqual([]);
    insertContract('h6', { ...L1_GATE_PARAM_DEFAULTS, wordDensityPerKilo: 7.0 });
    const diff = resolveBoundGateParams(db, makeConfig({ shadow: true }), { contractHash: 'h6' });
    expect(diff).toEqual({ kind: 'shadow', bound: { styleDriftBand: 0.4, lengthBand: 0.2, wordDensityPerKilo: 7, shrinkGuardFloor: 0.85 }, diffs: [{ key: 'wordDensityPerKilo', contract: 7, current: 6 }] });
  });

  it('off 与 shadow 单开互斥序：主优先', () => {
    insertContract('h7', { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: 'draft' });
    expect(resolveBoundGateParams(db, makeConfig(), { contractHash: 'h7' }).kind).toBe('off');
    expect(resolveBoundGateParams(db, makeConfig({ main: true, shadow: true }), { contractHash: 'h7' }).kind).toBe('bound');
    expect(resolveBoundGateParams(db, makeConfig({ shadow: true }), { contractHash: 'h7' }).kind).toBe('shadow');
  });

  it('结构杜绝：BoundGateParams 键集恰四（Object.keys toEqual 四键）', () => {
    insertContract('h8', { ...L1_GATE_PARAM_DEFAULTS, budgetProfile: 'draft' });
    const out = resolveBoundGateParams(db, makeConfig({ main: true }), { contractHash: 'h8' });
    if (out.kind !== 'bound') throw new Error('expected bound');
    expect(Object.keys(out.bound).sort()).toEqual(['lengthBand', 'shrinkGuardFloor', 'styleDriftBand', 'wordDensityPerKilo']);
  });
});
