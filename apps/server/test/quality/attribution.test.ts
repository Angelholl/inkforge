import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Finding } from '@inkforge/shared';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { appendAttributionRows, listAttributionByRun, mapFindingLabel, mapL0CheckLabel, renderAttributionReport, runAttributionReconcile } from '../../src/quality/attribution';
import type { L0Report } from '../../src/quality/l0';
import type { GateDecision } from '../../src/quality/gate';

const dirs: string[] = [];
const opened: Database[] = [];
function tmpDb(): Database {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-attrib-'));
  dirs.push(dir);
  const db = openDb(path.join(dir, 'test.db'));
  migrate(db);
  opened.push(db);
  return db;
}

afterEach(() => {
  for (const db of opened) {
    try {
      db.close();
    } catch {
      /* 已关闭则忽略 */
    }
  }
  opened.length = 0;
  for (const dir of dirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 文件锁瞬态：tmp 目录交给系统清理 */
    }
  }
  dirs.length = 0;
});

function finding(severity: Finding['severity'], dimension: string, quote: string, comment = '评语'): Finding {
  return { dimension, severity, quote, comment };
}

function l0Report(failedNames: string[]): L0Report {
  const all = ['length', 'word_density', 'style_drift', 'shrink_guard', 'replay_ngram', 'tail_replay', 'echo_20gram', 'intra_echo_20gram', 'plagiarism_ngram', 'cliche', 'beat_coverage', 'script_consistency', 'continuity_facts'];
  return {
    checks: all.map((name) => ({ name: name as L0Report['checks'][number]['name'], pass: !failedNames.includes(name), details: `${name} 详情` })),
    hardFail: failedNames.length > 0,
    softMajors: 0,
    metrics: { charCount: 3000, replayRatio: 0.01 },
    clicheHits: [],
    characterTruthPresent: true,
  };
}

const GATE: GateDecision = { action: 'rewrite', reasons: ['overall<阈值'] };

/** 种 run 骨架（books/runs/run_steps qc done ×2）：对账守恒用例底座。 */
function seedRun(db: Database, qcDone = 2): void {
  const now = '2026-12-03T00:00:00Z';
  db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('bA','书',?,?)").run(now, now);
  db.prepare("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, created_at) VALUES('rA','bA','generate','done','{\"from\":1,\"to\":1}',?)").run(now);
  db.prepare("INSERT INTO chapters(id, book_id, chapter_no, created_at) VALUES('cA','bA',1,?)").run(now);
  for (let i = 1; i <= qcDone; i++) {
    // attempt=i：UNIQUE(run_id,chapter_id,step,attempt) 下多轮 qc 各占一个 attempt（管线同式）
    db.prepare("INSERT INTO run_steps(id, run_id, chapter_id, step, attempt, status, started_at, ended_at) VALUES(?,?,?,?,?,'done',?,?)").run(`rs${i}`, 'rA', 'cA', 'qc', i, now, now);
  }
}

function writeInput(db: Database, l0: L0Report, l1findings: Finding[], gate: GateDecision, versionId = 'v1') {
  return appendAttributionRows(db, {
    runId: 'rA',
    bookId: 'bA',
    chapterId: 'cA',
    chapterNo: 1,
    versionId,
    contractHash: 'hash123',
    l0,
    l1: { findings: l1findings },
    gate,
  });
}

describe('attribution（L4-C 归因遥测）', () => {
  it('label 映射表逐键：l0 十二名+l1 七维全断言（含未知→n/a）', () => {
    expect(mapL0CheckLabel('length')).toBe('gateParams.lengthBand');
    expect(mapL0CheckLabel('word_density')).toBe('gateParams.wordDensityPerKilo');
    expect(mapL0CheckLabel('style_drift')).toBe('gateParams.styleDriftBand');
    expect(mapL0CheckLabel('shrink_guard')).toBe('gateParams.shrinkGuardFloor');
    expect(mapL0CheckLabel('replay_ngram')).toBe('independent.replay');
    expect(mapL0CheckLabel('tail_replay')).toBe('independent.tailReplay');
    expect(mapL0CheckLabel('echo_20gram')).toBe('independent.echo');
    expect(mapL0CheckLabel('intra_echo_20gram')).toBe('independent.echo');
    expect(mapL0CheckLabel('plagiarism_ngram')).toBe('independent.plagiarism');
    expect(mapL0CheckLabel('cliche')).toBe('n/a');
    expect(mapL0CheckLabel('beat_coverage')).toBe('n/a');
    expect(mapL0CheckLabel('script_consistency')).toBe('n/a');
    expect(mapL0CheckLabel('continuity_facts')).toBe('continuity');
    expect(mapL0CheckLabel('不认识的检查名')).toBe('n/a');
    expect(mapFindingLabel('文风贴合')).toBe('styleProfile');
    expect(mapFindingLabel('节奏')).toBe('styleProfile.axes.节奏');
    expect(mapFindingLabel('重复度')).toBe('independent');
    expect(mapFindingLabel('设定一致')).toBe('continuity');
    expect(mapFindingLabel('人物一致')).toBe('continuity');
    expect(mapFindingLabel('情节推进')).toBe('blueprint');
    expect(mapFindingLabel('结尾钩子')).toBe('blueprint');
    expect(mapFindingLabel('未知维度')).toBe('n/a');
  });

  it('写入行集钉值：l0 两失败项+l1 两 findings+gate 一行 → 恰 5 行、gate 恰 1、version_id/contract_hash 留痕在场', () => {
    const db = tmpDb();
    seedRun(db);
    const { telemError } = writeInput(db, l0Report(['length', 'word_density']), [finding('major', '文风贴合', '引文甲'), finding('minor', '节奏', '引文乙')], GATE);
    expect(telemError).toBeUndefined();
    const rows = listAttributionByRun(db, 'rA');
    expect(rows).toHaveLength(5);
    expect(rows.filter((r) => r.alarm === 'gate')).toHaveLength(1);
    const gateRow = rows.find((r) => r.alarm === 'gate')!;
    expect(gateRow.label).toBe('gate.rewrite');
    expect(gateRow.dimension).toBe('');
    expect(gateRow.chapterNo).toBe(1);
    // l0 行 severity=hardFail 名单判 hard/soft：length∈名单→hard、word_density∉名单→soft
    const l0Rows = rows.filter((r) => r.alarm === 'l0_check');
    expect(l0Rows.find((r) => r.dimension === 'length')!.severity).toBe('hard');
    expect(l0Rows.find((r) => r.dimension === 'word_density')!.severity).toBe('soft');
    expect(l0Rows.find((r) => r.dimension === 'length')!.label).toBe('gateParams.lengthBand');
    expect(l0Rows.find((r) => r.dimension === 'word_density')!.label).toBe('gateParams.wordDensityPerKilo');
    // l1 行 label 映射+severity 透传+version_id 留痕（listAttributionByRun 不出 version_id，经 db 直查钉死）
    const l1Rows = rows.filter((r) => r.alarm === 'l1_finding');
    expect(l1Rows.map((r) => r.label).sort()).toEqual(['styleProfile', 'styleProfile.axes.节奏'].sort());
    expect(l1Rows.map((r) => r.severity).sort()).toEqual(['major', 'minor'].sort());
    const dbRow = db.prepare('SELECT version_id, contract_hash, chapter_no FROM attribution_log WHERE alarm=?').get('gate') as { version_id: string; contract_hash: string; chapter_no: number };
    expect(dbRow.version_id).toBe('v1');
    expect(dbRow.contract_hash).toBe('hash123');
    expect(dbRow.chapter_no).toBe(1);
  });

  it('幂等：同 version 重复写入 → COUNT 不变（OR IGNORE 保旧）', () => {
    const db = tmpDb();
    seedRun(db);
    writeInput(db, l0Report(['length']), [finding('major', '文风贴合', '引文甲')], GATE);
    writeInput(db, l0Report(['length']), [finding('major', '文风贴合', '引文甲')], GATE);
    expect(listAttributionByRun(db, 'rA')).toHaveLength(3);
  });

  it('同维度多 findings 不吞行（critic HIGH_RISK 修法①回归）：同 version 同 dimension 两条不同 quote findings → 恰 2 行；同 version 同 dimension+同 quote 重复 → 仍 1 行', () => {
    const db = tmpDb();
    seedRun(db);
    writeInput(db, l0Report([]), [finding('major', '文风贴合', '引文甲'), finding('minor', '文风贴合', '引文乙')], { action: 'pass', reasons: [] });
    expect(listAttributionByRun(db, 'rA').filter((r) => r.alarm === 'l1_finding')).toHaveLength(2);
    // 同 quote 重复写入 → OR IGNORE 仍 1 行
    writeInput(db, l0Report([]), [finding('major', '文风贴合', '引文甲')], { action: 'pass', reasons: [] });
    expect(listAttributionByRun(db, 'rA').filter((r) => r.alarm === 'l1_finding')).toHaveLength(2);
  });

  it('对账守恒：gate 行数=done qc 步数零漂移；构造漂移（手工删 gate 行）→ spy console.warn 触发', () => {
    const db = tmpDb();
    seedRun(db, 2);
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // 两轮 qc 各写一行 gate → 守恒零 warn
    writeInput(db, l0Report([]), [], { action: 'pass', reasons: [] }, 'v1');
    writeInput(db, l0Report([]), [], { action: 'rewrite', reasons: ['r'] }, 'v2');
    runAttributionReconcile(db, 'rA');
    expect(spy).not.toHaveBeenCalled();
    // 漂移：手工删一行 gate → warn 且带 [attribution-reconcile] 前缀
    db.prepare("DELETE FROM attribution_log WHERE run_id='rA' AND alarm='gate' AND label='gate.pass'").run();
    runAttributionReconcile(db, 'rA');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).toContain('[attribution-reconcile]');
    spy.mockRestore();
  });

  it('旁路容错：注入坏 db（抛错桩）→ 返回 telemError 不 throw', () => {
    const badDb = {
      prepare: () => {
        throw new Error('boom');
      },
    } as unknown as Database;
    const out = appendAttributionRows(badDb, {
      runId: 'rA',
      bookId: 'bA',
      chapterId: 'cA',
      chapterNo: 1,
      versionId: 'v1',
      l0: l0Report(['length']),
      l1: { findings: [] },
      gate: GATE,
    });
    expect(out.telemError).toBeDefined();
    expect(String(out.telemError)).toContain('boom');
  });

  it('报告渲染：含「## 归因报告」标题/runId/契约 hash/分组计数/明细行；rows 空 → 含「无归因行」', () => {
    const db = tmpDb();
    seedRun(db);
    writeInput(db, l0Report(['length']), [finding('major', '文风贴合', '引文甲')], { action: 'pass', reasons: [] });
    const rows = listAttributionByRun(db, 'rA');
    const report = renderAttributionReport(rows, { runId: 'rA', contractHash: 'hash123', generatedAt: '2026-12-03T01:00:00Z' });
    expect(report).toContain('## 归因报告');
    expect(report).toContain('rA');
    expect(report).toContain('hash123');
    expect(report).toContain('gate.pass');
    expect(report).toContain('l1_finding');
    const empty = renderAttributionReport([], { runId: 'rX', generatedAt: '2026-12-03T01:00:00Z' });
    expect(empty).toContain('无归因行');
  });
});
