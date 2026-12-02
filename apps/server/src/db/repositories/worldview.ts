import { randomUUID } from 'node:crypto';
import type { Database } from '../open';
import type { WorldviewDigestDraft } from '../../worldview';

interface WorldviewProfileRow {
  id: string;
  name: string;
  source_hash: string;
  digest_text: string;
  created_at: string;
}

export interface WorldviewDigestProfileDetail {
  id: string;
  name: string;
  sourceHash: string;
  digest: string;
  createdAt: string;
}

/** 世界观摘要档案入库（L1 二阶段 #1）：无 version 语义（每条蒸馏=独立档案，沿 plot 同构）。 */
export function saveWorldviewDigestProfile(db: Database, draft: WorldviewDigestDraft): { id: string } {
  const id = randomUUID();
  db.prepare(
    'INSERT INTO worldview_profiles(id, name, source_hash, digest_text, created_at) VALUES(?,?,?,?,?)',
  ).run(id, draft.name, draft.sourceHash, draft.digest, new Date().toISOString());
  return { id };
}

export function listWorldviewDigestProfiles(db: Database): WorldviewDigestProfileDetail[] {
  const rows = db.prepare('SELECT * FROM worldview_profiles ORDER BY created_at DESC').all() as WorldviewProfileRow[];
  return rows.map(toDetail);
}

export function getWorldviewDigestProfile(db: Database, id: string): WorldviewDigestProfileDetail | undefined {
  const row = db.prepare('SELECT * FROM worldview_profiles WHERE id = ?').get(id) as WorldviewProfileRow | undefined;
  return row ? toDetail(row) : undefined;
}

/** 删档案并解绑全部引用（books.worldview_digest_id 无 FK，防悬挂绑定，plot.ts:50-59 同构）。 */
export function deleteWorldviewDigestProfile(db: Database, id: string): boolean {
  const row = db.prepare('SELECT id FROM worldview_profiles WHERE id = ?').get(id);
  if (!row) return false;
  const tx = db.transaction(() => {
    db.prepare('UPDATE books SET worldview_digest_id = NULL WHERE worldview_digest_id = ?').run(id);
    db.prepare('DELETE FROM worldview_profiles WHERE id = ?').run(id);
  });
  tx();
  return true;
}

function toDetail(r: WorldviewProfileRow): WorldviewDigestProfileDetail {
  return { id: r.id, name: r.name, sourceHash: r.source_hash, digest: r.digest_text, createdAt: r.created_at };
}
