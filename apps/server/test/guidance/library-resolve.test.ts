import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { loadConfig, type AppConfig } from '../../src/config';
import { resolveChapterGuidance } from '../../src/guidance/library';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import * as contractsRepo from '../../src/db/repositories/contracts';
import type { ContractBody } from '../../src/contract/types';

/**
 * JC#1 特征化测试（重构前钉死现行行为）：resolveChapterGuidance 全 flag 组合的
 * 状态→outcome 映射/skip 三态判别/shadow 占位行为/ensureOperatorSeeds 副作用。
 * 重构（取数链抽共享原语）后本套必须保持全绿——深度编译结构由 pipeline/operator.test.ts 钉。
 */

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

let db: Database;

function makeConfig(opts: { main?: boolean; shadow?: boolean } = {}): AppConfig {
  return { ...loadConfig(LEGAL_ENV), l2Operator: opts.main ?? false, l2OperatorShadow: opts.shadow ?? false } as AppConfig;
}

/** ContractBody 完整形状（与 pipeline/operator.test.ts 夹具同源——证明可编译非 empty）。 */
function validBodyJson(axes: Record<string, number> = {}): string {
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

function insertContract(hash: string, bodyJson: string): void {
  contractsRepo.ensureContractVersion(db, { bookId: 'b', hash, bodyJson });
}

function minimalSafeSeedCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM operator_lib WHERE minimal_safe = 1').get() as { n: number }).n;
}

beforeEach(() => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-libres-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
});

describe('resolveChapterGuidance 特征化（JC#1 重构前钉死）', () => {
  it('off：双 flag 关 → 零行为（有契约也不取数）', () => {
    insertContract('h1', validBodyJson());
    expect(resolveChapterGuidance(db, makeConfig(), { runRow: { contractHash: 'h1' }, chapterNo: 4 })).toEqual({ kind: 'off' });
  });

  it('main on skip 三态：no_contract_hash / contract_row_missing / contract_body_corrupt', () => {
    const cfg = makeConfig({ main: true });
    expect(resolveChapterGuidance(db, cfg, { runRow: undefined, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'no_contract_hash' });
    expect(resolveChapterGuidance(db, cfg, { runRow: {}, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'no_contract_hash' });
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'absent' }, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'contract_row_missing' });
    insertContract('h2', 'not-json');
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h2' }, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
    insertContract('h3', JSON.stringify({ styleProfile: { axes: {} } })); // voice 缺 → corrupt
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h3' }, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
    insertContract('h4', JSON.stringify(42)); // 非对象 → corrupt
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h4' }, chapterNo: 4 })).toEqual({ kind: 'skipped', reason: 'contract_body_corrupt' });
  });

  it('main on 有效 → compiled（outcome 非 empty，selected|fallback）', () => {
    insertContract('h5', validBodyJson({ 节奏: 80 }));
    const out = resolveChapterGuidance(db, makeConfig({ main: true }), { runRow: { contractHash: 'h5' }, chapterNo: 4 });
    expect(out.kind).toBe('compiled');
    if (out.kind === 'compiled') expect(['selected', 'fallback']).toContain(out.outcome.kind);
  });

  it('main on compiled 副作用：ensureOperatorSeeds 落盘（operator_lib minimal_safe 非空）', () => {
    insertContract('h6', validBodyJson());
    resolveChapterGuidance(db, makeConfig({ main: true }), { runRow: { contractHash: 'h6' }, chapterNo: 4 });
    expect(minimalSafeSeedCount()).toBeGreaterThan(0);
  });

  it('shadow 单开：有效 → shadow；缺席四态（无 hash/行缺/坏 JSON/坏形）→ shadow 占位亦编译', () => {
    const cfg = makeConfig({ shadow: true });
    insertContract('h7', validBodyJson({ 节奏: 80 }));
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h7' }, chapterNo: 4 }).kind).toBe('shadow');
    insertContract('h8', 'not-json');
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h8' }, chapterNo: 4 }).kind).toBe('shadow');
    insertContract('h9', JSON.stringify({ styleProfile: { axes: {} } }));
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'h9' }, chapterNo: 4 }).kind).toBe('shadow');
    expect(resolveChapterGuidance(db, cfg, { runRow: { contractHash: 'absent' }, chapterNo: 4 }).kind).toBe('shadow');
    expect(resolveChapterGuidance(db, cfg, { runRow: undefined, chapterNo: 4 }).kind).toBe('shadow');
  });

  it('shadow 副作用：占位路径亦 ensureOperatorSeeds 落盘', () => {
    resolveChapterGuidance(db, makeConfig({ shadow: true }), { runRow: undefined, chapterNo: 4 });
    expect(minimalSafeSeedCount()).toBeGreaterThan(0);
  });

  it('主优先：双 flag 同开 → 主路径 compiled（非 shadow）', () => {
    insertContract('h10', validBodyJson({ 节奏: 80 }));
    const out = resolveChapterGuidance(db, makeConfig({ main: true, shadow: true }), { runRow: { contractHash: 'h10' }, chapterNo: 4 });
    expect(out.kind).toBe('compiled');
  });
});