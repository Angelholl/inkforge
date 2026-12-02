import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { ensureOperatorSeeds, listActiveOperators, listMinimalSafeOperators, type OperatorRow } from '../../src/guidance/library';
import { chapterPhase, compileGuidance, conditionMatches } from '../../src/guidance/compiler';
import type { ContractBody } from '../../src/contract/types';

const dirs: string[] = [];
const opened: Database[] = [];
function tmpDb(): { db: Database; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-compiler-'));
  dirs.push(dir);
  const db = openDb(path.join(dir, 'test.db'));
  migrate(db);
  opened.push(db);
  return { db, dir };
}
afterEach(() => {
  for (const db of opened) db.close();
  opened.length = 0;
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

// 手造 ContractBody 最小全形对象（plan Task-B5 夹具钉值）：operatorInput 恒 {}、axes 按用例、voice 四键 20/34/0.3/0.6
function body(axes: Partial<Record<string, number>> = {}): ContractBody {
  return {
    schemaVersion: 1,
    sources: { bookId: 'b1', compileChapterNo: 4, descriptionSha256: 'd', style: { primaryProfileId: 'p', auxProfileIds: [], dimsSource: {}, sampleIds: [], metricsSha256: 'm' }, landingWordsSha256: 'l' },
    styleProfile: { rulesText: '', dims: { '语言与描写': '', '特色词汇': '', '结构与节奏': '', '情感基调': '', '尺度': '', '叙述方式': '' }, axes, terms: [], freqTerms: [] },
    voice: { medianSentenceLen: 20, p90SentenceLen: 34, dialogueRatio: 0.3, uniqueCharRatio: 0.6 },
    fewshot: { enabled: false },
    landingWords: { h: [], l: [] },
    gateParams: { styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20, budgetProfile: 'draft' as const },
    priority: { derived: [], independent: [] },
    operatorInput: {},
  };
}
const noDbRows: OperatorRow[] = [];
const noFallback: OperatorRow[] = [];

describe('指导编译器（L2-B Task-B5）', () => {
  it('chapterPhase：1/2/3 → opening；4 → body', () => {
    expect(chapterPhase(1)).toBe('opening');
    expect(chapterPhase(3)).toBe('opening');
    expect(chapterPhase(4)).toBe('body');
  });

  it('conditionMatches：axes[节奏]=80 → op-beat-loop 条件命中', () => {
    const b = body({ 节奏: 80 });
    expect(conditionMatches({ axes: { 节奏: [60, 100] } }, b)).toBe(true);
  });

  it('慢热档排除：axes[节奏]=30 → 节奏轴条件算子均不命中（附录 :84 回归项）', () => {
    const b = body({ 节奏: 30 });
    expect(conditionMatches({ axes: { 节奏: [60, 100] } }, b)).toBe(false);
    expect(conditionMatches({ axes: { 节奏: [40, 100] } }, b)).toBe(false);
  });

  it('缺键收窄：axes 无节奏键 → 含该子句算子不命中（不默认中位档）', () => {
    expect(conditionMatches({ axes: { 节奏: [60, 100] } }, body({}))).toBe(false);
  });

  it('voice 区间：dialogueRatio=0.3 ∈ [0.2,0.5] 命中 / 0.1 不命中', () => {
    const cond = { voice: { dialogueRatio: [0.2, 0.5] as [number, number] } };
    expect(conditionMatches(cond, body())).toBe(true);
    expect(conditionMatches(cond, body({ 节奏: 80 }) && { ...body(), voice: { ...body().voice, dialogueRatio: 0.1 } })).toBe(false);
  });

  it('章位 join：chapterNo=3 → op-opening-incident 命中；chapterNo=4 → 不命中', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    const rows = listActiveOperators(db);
    const opening = rows.find((r) => r.id === 'op-opening-incident')!;
    const b = body({});
    const hit3 = compileGuidance({ contractBody: b, chapterNo: 3, step: 'draft', rows: [opening], fallbackRows: [] });
    expect(hit3.kind).toBe('selected');
    const hit4 = compileGuidance({ contractBody: b, chapterNo: 4, step: 'draft', rows: [opening], fallbackRows: [] });
    expect(hit4).toEqual({ kind: 'empty' });
  });

  it('选配空集 → fallback：种子库 + axes={} + chapterNo=4 → kind=fallback、block 含两条 generic 短句、operatorIds=[op-generic-hook,op-generic-loop]（id ASC 序）', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    const rows = listActiveOperators(db);
    const fallbackRows = listMinimalSafeOperators(db);
    const out = compileGuidance({ contractBody: body({}), chapterNo: 4, step: 'draft', rows, fallbackRows });
    expect(out.kind).toBe('fallback');
    if (out.kind === 'empty') throw new Error('unexpected empty');
    expect(out.operatorIds).toEqual(['op-generic-hook', 'op-generic-loop']);
    expect(out.block).toContain('本章保持「目标→行动→收获」推进');
    expect(out.block).toContain('章尾留改变下一章前提的钩子，禁空悬。');
    expect(out.qcItems).toEqual([]);
  });

  it('实例化+块形：block 以【写法要点·本章】开头、逐条 - 前缀、id 序', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    const out = compileGuidance({ contractBody: body({ 节奏: 80 }), chapterNo: 4, step: 'draft', rows: listActiveOperators(db), fallbackRows: [] });
    expect(out.kind).toBe('selected');
    if (out.kind === 'empty') throw new Error('unexpected empty');
    expect(out.block.startsWith('【写法要点·本章】\n- ')).toBe(true);
    expect(out.operatorIds).toEqual([...out.operatorIds].sort());
    for (const line of out.block.split('\n').slice(1)) expect(line.startsWith('- ')).toBe(true);
  });

  it('400 贪心：构造 6 行超限库（测试内直插 operator_lib 非种子），块 ≤400 且至少收 1 条', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    for (let i = 0; i < 6; i++) {
      db.prepare("INSERT INTO operator_lib(id,name,category,condition_json,positions_json,phases_json,template,params_json,qc_items_json,source,lifecycle,reusable,minimal_safe,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)").run(
        `op-x-${i}`, `x${i}`, 'craft', '{}', '["draft"]', '["body"]', `超长模板${i}：${'长'.repeat(150)}`, '{}', '[]', 'maoying-distill', 'volatile', 1, 0, 1, '2026-01-01T00:00:00Z');
    }
    const out = compileGuidance({ contractBody: body({}), chapterNo: 4, step: 'draft', rows: listActiveOperators(db), fallbackRows: [] });
    if (out.kind === 'empty') throw new Error('unexpected empty');
    expect(out.block.length).toBeLessThanOrEqual(400);
    expect(out.operatorIds.length).toBeGreaterThanOrEqual(1);
  });

  it('未知占位符 → throw /占位符未定义/；rows 与 fallbackRows 均空 → { kind:empty }', () => {
    const row: OperatorRow = { id: 'op-bad', name: 'x', category: 'craft', condition: {}, positions: ['draft'], phases: ['body'], template: '用 ${missing} 占位', params: {}, qcItems: [], source: 'x', lifecycle: 'volatile', reusable: true, minimalSafe: false };
    expect(() => compileGuidance({ contractBody: body({}), chapterNo: 4, step: 'draft', rows: [row], fallbackRows: noFallback })).toThrow(/占位符未定义/);
    expect(compileGuidance({ contractBody: body({}), chapterNo: 4, step: 'draft', rows: noDbRows, fallbackRows: noFallback })).toEqual({ kind: 'empty' });
  });
});
