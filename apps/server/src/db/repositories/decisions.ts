import { randomUUID } from 'node:crypto';
import type { Database } from '../open';

export interface DecisionRow {
  id: string;
  runId: string;
  code: string;
  choice: string;
  note?: string;
  createdAt: string;
}

interface DecisionRecord {
  id: string;
  run_id: string;
  code: string;
  choice: string;
  note: string | null;
  created_at: string;
}

/** 创建拍板记录：UNIQUE(run_id,code) 冲突 throw 显式暴露（端点层转 409），禁 INSERT OR（无幂等补种语义）。 */
export function createDecision(db: Database, input: { runId: string; code: string; choice: string; note?: string }): DecisionRow {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  db.prepare('INSERT INTO decision_log(id, run_id, code, choice, note, created_at) VALUES(?,?,?,?,?,?)').run(
    id,
    input.runId,
    input.code,
    input.choice,
    input.note ?? null,
    createdAt,
  );
  return { id, runId: input.runId, code: input.code, choice: input.choice, note: input.note, createdAt };
}

export function listDecisionsByRun(db: Database, runId: string): DecisionRow[] {
  const rows = db.prepare('SELECT * FROM decision_log WHERE run_id = ? ORDER BY created_at').all(runId) as DecisionRecord[];
  return rows.map((r) => ({ id: r.id, runId: r.run_id, code: r.code, choice: r.choice, note: r.note ?? undefined, createdAt: r.created_at }));
}
