import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { STYLE_AXES } from '@inkforge/shared';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { ensureOperatorSeeds, listActiveOperators, listMinimalSafeOperators } from '../../src/guidance/library';
import { OPERATOR_SEEDS, OPENING_CHAPTER_LIMIT, OPERATOR_SLOT_BUDGET } from '../../src/guidance/seeds';

const dirs: string[] = [];
const opened: Database[] = [];
function tmpDb(): { db: Database; dir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-seeds-'));
  dirs.push(dir);
  const db = openDb(path.join(dir, 'test.db'));
  migrate(db);
  opened.push(db);
  return { db, dir };
}

afterEach(() => {
  for (const db of opened) {
    try {
      db.close();
    } catch {
      /* 已关 */
    }
  }
  opened.length = 0;
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
  dirs.length = 0;
});

describe('算子库种子完整性（L2-A Task-A5）', () => {
  it('种子 schema 守卫：id 唯一、positions 恒含 draft 且无 rewrite、模板 ≤120 字符、minimal_safe 恰 2 行、正选无一「空条件×phases 含 body」（兜底可达性守卫，D-3 ④）', () => {
    const ids = OPERATOR_SEEDS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    const minimal = OPERATOR_SEEDS.filter((s) => s.minimalSafe);
    expect(minimal).toHaveLength(2);
    for (const s of OPERATOR_SEEDS) {
      expect(s.positions).toContain('draft');
      expect(s.positions).not.toContain('rewrite');
      expect(s.template.length).toBeLessThanOrEqual(120);
      if (!s.minimalSafe) {
        const emptyCondition = Object.keys(s.condition).length === 0;
        const bodyPhase = s.phases.includes('body');
        expect(emptyCondition && bodyPhase).toBe(false);
      }
    }
    expect(OPERATOR_SLOT_BUDGET).toBe(400);
    expect(OPENING_CHAPTER_LIMIT).toBe(3);
  });

  it('占位符可解析：模板 ${param} 键均存在于 params', () => {
    for (const s of OPERATOR_SEEDS) {
      for (const m of s.template.matchAll(/\$\{(\w+)\}/g)) {
        expect(s.params[m[1]]).toBeDefined();
      }
    }
  });

  it('qc 键防撞：恒 op_ 前缀且不与静态四键（openingHook/midTurn/endCliffhanger/payoff）同名', () => {
    const STATIC_KEYS = new Set(['openingHook', 'midTurn', 'endCliffhanger', 'payoff']);
    for (const s of OPERATOR_SEEDS) {
      for (const qc of s.qcItems) {
        expect(qc.key.startsWith('op_')).toBe(true);
        expect(STATIC_KEYS.has(qc.key)).toBe(false);
      }
    }
  });

  it('条件键白名单：condition 仅含 axes/voice 两键，axes 键 ∈ STYLE_AXES，voice 键 ∈ 四键，区间 [min,max] 满足 min<=max', () => {
    const VOICE_KEYS = ['medianSentenceLen', 'p90SentenceLen', 'dialogueRatio', 'uniqueCharRatio'];
    const axesSet = new Set(STYLE_AXES);
    for (const s of OPERATOR_SEEDS) {
      for (const k of Object.keys(s.condition)) {
        expect(['axes', 'voice']).toContain(k);
      }
      for (const [k, range] of Object.entries(s.condition.axes ?? {})) {
        expect(axesSet.has(k as (typeof STYLE_AXES)[number])).toBe(true);
        expect(range[0]).toBeLessThanOrEqual(range[1]);
      }
      for (const [k, range] of Object.entries(s.condition.voice ?? {})) {
        expect(VOICE_KEYS).toContain(k);
        expect(range[0]).toBeLessThanOrEqual(range[1]);
      }
    }
  });

  it('ensureOperatorSeeds 幂等：连跑两次后 COUNT=OPERATOR_SEEDS.length 且逐行条件/模板与种子一致', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    ensureOperatorSeeds(db);
    const count = (db.prepare('SELECT COUNT(*) AS n FROM operator_lib').get() as { n: number }).n;
    expect(count).toBe(OPERATOR_SEEDS.length);
    const active = listActiveOperators(db);
    const minimal = listMinimalSafeOperators(db);
    const rows = [...active, ...minimal];
    expect(rows).toHaveLength(OPERATOR_SEEDS.length);
    for (const s of OPERATOR_SEEDS) {
      const row = rows.find((r) => r.id === s.id)!;
      expect(row.condition).toEqual(s.condition);
      expect(row.template).toBe(s.template);
      expect(row.qcItems).toEqual(s.qcItems);
      expect(row.minimalSafe).toBe(s.minimalSafe);
      expect(row.reusable).toBe(s.reusable);
    }
  });

  it('选配取数分面：minimal_safe 行不出现在 listActiveOperators；enabled=0 行（手工 UPDATE）两侧均不出现', () => {
    const { db } = tmpDb();
    ensureOperatorSeeds(db);
    const active = listActiveOperators(db);
    const minimal = listMinimalSafeOperators(db);
    expect(active.every((r) => !r.minimalSafe)).toBe(true);
    expect(minimal.every((r) => r.minimalSafe)).toBe(true);
    expect(minimal.map((r) => r.id)).toEqual(['op-generic-hook', 'op-generic-loop']); // id ASCII 序（D-3 钉值）
    // 手工禁用正选一行 → 两侧均不出现
    db.prepare("UPDATE operator_lib SET enabled = 0 WHERE id = 'op-beat-loop'").run();
    expect(listActiveOperators(db).some((r) => r.id === 'op-beat-loop')).toBe(false);
    expect(listMinimalSafeOperators(db).some((r) => r.id === 'op-beat-loop')).toBe(false);
  });
});
