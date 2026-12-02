import { randomUUID } from 'node:crypto';
import type { AssembledPrompt } from '../../context/assembler';
import type { Database } from '../open';

/** 契约版本入库（幂等锚：同 hash 重跑 run 不产生重复行，章程 §4——hash UNIQUE + OR IGNORE）。 */
export function ensureContractVersion(db: Database, input: { bookId: string; hash: string; bodyJson: string }): { id: string; created: boolean } {
  const id = randomUUID();
  const res = db
    .prepare('INSERT OR IGNORE INTO contract_versions(id, book_id, hash, body_json, created_at) VALUES(?,?,?,?,?)')
    .run(id, input.bookId, input.hash, input.bodyJson, new Date().toISOString());
  if (res.changes === 1) return { id, created: true };
  const row = db.prepare('SELECT id FROM contract_versions WHERE hash = ?').get(input.hash) as { id: string } | undefined;
  return { id: row!.id, created: false };
}

/** 影子快照落库（只读旁路的写点；不进交付，对账用章程 §4）。幂等锚 0019 UNIQUE(version_id)：同版本重复写保旧（先例 ensureContractVersion）。 */
export function appendPromptSnapshot(
  db: Database,
  input: { runId: string; bookId: string; chapterId: string; versionId: string; step: 'draft' | 'rewrite'; systemText: string; userText: string; slotReport: AssembledPrompt['slotReport'] },
): void {
  const id = randomUUID();
  db.prepare(
    'INSERT OR IGNORE INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
  ).run(
    id,
    input.versionId,
    input.runId,
    input.bookId,
    input.chapterId,
    input.step,
    input.systemText,
    input.userText,
    JSON.stringify(input.slotReport),
    new Date().toISOString(),
  );
}

/** 按书列契约版本（查询面，created_at 倒序）；C3 卡新增只读函数。 */
export function listContractVersionsByBook(db: Database, bookId: string): Array<{ id: string; hash: string; createdAt: string }> {
  const rows = db
    .prepare('SELECT id, hash, created_at FROM contract_versions WHERE book_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(bookId) as Array<{ id: string; hash: string; created_at: string }>;
  return rows.map((r) => ({ id: r.id, hash: r.hash, createdAt: r.created_at }));
}

/** 按 hash 取契约版本行（直出/verify 用）；不存在返回 undefined。 */
export function getContractVersionByHash(db: Database, hash: string): { id: string; bookId: string; hash: string; bodyJson: string; createdAt: string } | undefined {
  const row = db.prepare('SELECT id, book_id, hash, body_json, created_at FROM contract_versions WHERE hash = ?').get(hash) as
    | { id: string; book_id: string; hash: string; body_json: string; created_at: string }
    | undefined;
  if (!row) return undefined;
  return { id: row.id, bookId: row.book_id, hash: row.hash, bodyJson: row.body_json, createdAt: row.created_at };
}

/** 对账查询（章程 §4 每 run 尾计数）；slotReport 解析 JSON，NULL 原样。 */
export function listPromptSnapshotsByRun(db: Database, runId: string): Array<{ id: string; versionId: string | null; step: string; slotReport: AssembledPrompt['slotReport'] | null }> {
  const rows = db
    .prepare('SELECT id, version_id, step, slot_report_json FROM prompt_snapshots WHERE run_id = ? ORDER BY rowid')
    .all(runId) as Array<{ id: string; version_id: string | null; step: string; slot_report_json: string | null }>;
  return rows.map((r) => ({
    id: r.id,
    versionId: r.version_id,
    step: r.step,
    slotReport: r.slot_report_json ? (JSON.parse(r.slot_report_json) as AssembledPrompt['slotReport']) : null,
  }));
}
