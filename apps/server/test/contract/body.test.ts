import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveContractBody, hasContractBodyShape, contractSkipReason } from '../../src/contract/body';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import * as contractsRepo from '../../src/db/repositories/contracts';

let db: Database;

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-body-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

function insertContract(hash: string, bodyJson: string): void {
  contractsRepo.ensureContractVersion(db, { bookId: 'b', hash, bodyJson });
}

describe('resolveContractBody 共享原语（JC#1）', () => {
  it('no_hash：undefined / null / 空串一律 no_hash', () => {
    expect(resolveContractBody(db, undefined)).toEqual({ kind: 'no_hash' });
    expect(resolveContractBody(db, null)).toEqual({ kind: 'no_hash' });
    expect(resolveContractBody(db, '')).toEqual({ kind: 'no_hash' });
  });

  it('row_missing：未命中', () => {
    expect(resolveContractBody(db, 'absent')).toEqual({ kind: 'row_missing' });
  });

  it('corrupt：坏 JSON → corrupt（有无 validate 同判）', () => {
    insertContract('h1', 'not-json');
    expect(resolveContractBody(db, 'h1')).toEqual({ kind: 'corrupt' });
    expect(resolveContractBody(db, 'h1', hasContractBodyShape)).toEqual({ kind: 'corrupt' });
  });

  it('validate：parse 成功但校验不过 → corrupt；过 → ok{body}', () => {
    insertContract('h2', JSON.stringify({ styleProfile: { axes: {} } })); // voice 缺
    expect(resolveContractBody(db, 'h2', hasContractBodyShape)).toEqual({ kind: 'corrupt' });
    insertContract('h3', JSON.stringify({ styleProfile: { axes: {} }, voice: {} }));
    const ok = resolveContractBody(db, 'h3', hasContractBodyShape);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') expect(ok.body).toEqual({ styleProfile: { axes: {} }, voice: {} });
  });

  it('validate 缺省=仅 parse 成功（bind.ts gateParams 守卫用法同构）', () => {
    insertContract('h4', JSON.stringify({ anything: 1 }));
    expect(resolveContractBody(db, 'h4').kind).toBe('ok');
    expect(resolveContractBody(db, 'h4', () => false)).toEqual({ kind: 'corrupt' });
  });

  it('contractSkipReason：非 ok 三态 → skip 原因全映射（评审修正 JC#1）', () => {
    expect(contractSkipReason({ kind: 'no_hash' })).toBe('no_contract_hash');
    expect(contractSkipReason({ kind: 'row_missing' })).toBe('contract_row_missing');
    expect(contractSkipReason({ kind: 'corrupt' })).toBe('contract_body_corrupt');
  });

  it('hasContractBodyShape：styleProfile+voice 双键在场（null/非对象/单键均 false）', () => {
    expect(hasContractBodyShape(null)).toBe(false);
    expect(hasContractBodyShape(42)).toBe(false);
    expect(hasContractBodyShape([])).toBe(false);
    expect(hasContractBodyShape({})).toBe(false);
    expect(hasContractBodyShape({ styleProfile: {} })).toBe(false);
    expect(hasContractBodyShape({ voice: {} })).toBe(false);
    expect(hasContractBodyShape({ styleProfile: {}, voice: {} })).toBe(true);
  });
});
