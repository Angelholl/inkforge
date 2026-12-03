import { randomUUID } from 'node:crypto';
import type { Database } from '../open';

/** 盲评尺子版本（D-5 尺子版本章程 §2:24）。 */
export const RULER_VERSION = 'blind-r1';

export interface BlindScoreSide {
  overall: number;
  note?: string;
}

export interface BlindScores {
  甲: BlindScoreSide;
  乙: BlindScoreSide;
  rulerVersion: string;
}

export interface BlindEvalRow {
  id: string;
  bookId: string;
  chapterNo: number;
  runAId: string;
  runBId: string;
  labelMap: { 甲: 'a' | 'b' };
  scores: BlindScores | undefined;
  createdAt: string;
  scoredAt?: string;
}

interface BlindEvalRecord {
  id: string;
  book_id: string;
  chapter_no: number;
  run_a_id: string;
  run_b_id: string;
  label_map_json: string;
  scores_json: string | null;
  created_at: string;
  scored_at: string | null;
}

function toRow(r: BlindEvalRecord): BlindEvalRow {
  return {
    id: r.id,
    bookId: r.book_id,
    chapterNo: r.chapter_no,
    runAId: r.run_a_id,
    runBId: r.run_b_id,
    labelMap: JSON.parse(r.label_map_json) as { 甲: 'a' | 'b' },
    scores: r.scores_json ? (JSON.parse(r.scores_json) as BlindScores) : undefined,
    createdAt: r.created_at,
    scoredAt: r.scored_at ?? undefined,
  };
}

/** 创建盲评载体：labelMap 服务端创建时随机（Math.random()<0.5 → {甲:'a'} 否则 {甲:'b'}），评分读面前不回传（防泄盲）。 */
export function createBlindEval(db: Database, input: { bookId: string; chapterNo: number; runAId: string; runBId: string }): BlindEvalRow {
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const labelMap: { 甲: 'a' | 'b' } = Math.random() < 0.5 ? { 甲: 'a' } : { 甲: 'b' };
  db.prepare(
    'INSERT INTO blind_eval(id, book_id, chapter_no, run_a_id, run_b_id, label_map_json, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(id, input.bookId, input.chapterNo, input.runAId, input.runBId, JSON.stringify(labelMap), createdAt);
  return { id, bookId: input.bookId, chapterNo: input.chapterNo, runAId: input.runAId, runBId: input.runBId, labelMap, scores: undefined, createdAt };
}

export function getBlindEval(db: Database, id: string): BlindEvalRow | undefined {
  const row = db.prepare('SELECT * FROM blind_eval WHERE id = ?').get(id) as BlindEvalRecord | undefined;
  return row ? toRow(row) : undefined;
}

export function listBlindEvalsByBook(db: Database, bookId: string): BlindEvalRow[] {
  const rows = db.prepare('SELECT * FROM blind_eval WHERE book_id = ? ORDER BY created_at').all(bookId) as BlindEvalRecord[];
  return rows.map(toRow);
}

/** 记录盲评分：追加 rulerVersion；scored_at=now；已评分（scores_json 非空）→ throw（端点转 409）。 */
export function recordBlindScores(db: Database, id: string, scores: { 甲: BlindScoreSide; 乙: BlindScoreSide }): BlindEvalRow {
  const row = db.prepare('SELECT * FROM blind_eval WHERE id = ?').get(id) as BlindEvalRecord | undefined;
  if (!row) throw new Error(`blind_eval 不存在: ${id}`);
  if (row.scores_json) throw new Error('该盲评已评分');
  const full: BlindScores = { ...scores, rulerVersion: RULER_VERSION };
  const scoredAt = new Date().toISOString();
  db.prepare('UPDATE blind_eval SET scores_json = ?, scored_at = ? WHERE id = ?').run(JSON.stringify(full), scoredAt, id);
  return toRow(db.prepare('SELECT * FROM blind_eval WHERE id = ?').get(id) as BlindEvalRecord);
}
