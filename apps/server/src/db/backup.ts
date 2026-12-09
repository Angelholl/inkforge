import fs from 'node:fs';
import path from 'node:path';
import type { Database } from './open';

let seq = 0;

/** 文件名时间戳：ms + 定宽 4 位序号（定宽 → 字典序即时间序，prune 删最旧才成立）。 */
function stamp(): string {
  seq = (seq + 1) % 10000;
  return `${Date.now()}-${String(seq).padStart(4, '0')}`;
}

function escapeForRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** VACUUM INTO 快照 + 按「家族」prune：familyRe 精确圈定本家族，绝不误伤同前缀的另一家族。 */
function vacuumSnapshot(db: Database, backupDir: string, prefix: string, familyRe: RegExp, retain: number): string {
  fs.mkdirSync(backupDir, { recursive: true });
  const target = path.join(backupDir, `${prefix}${stamp()}.db`);
  db.prepare('VACUUM INTO ?').run(target);
  const mine = fs
    .readdirSync(backupDir)
    .filter((f) => familyRe.test(f))
    .sort();
  for (const f of mine.slice(0, Math.max(0, mine.length - retain))) {
    try {
      fs.rmSync(path.join(backupDir, f), { force: true });
    } catch {
      /* Windows 锁瞬态 */
    }
  }
  return target;
}

// 两家族前缀互相包含（`${bookId}-` ⊂ `${bookId}-predelete-`），故用正则而非 startsWith 圈定
const plainRe = (bookId: string): RegExp => new RegExp(`^${escapeForRegExp(bookId)}-(?!predelete-)\\d+-\\d{4}\\.db$`);
const predeleteRe = (bookId: string): RegExp => new RegExp(`^${escapeForRegExp(bookId)}-predelete-\\d+-\\d{4}\\.db$`);

/** run 前 VACUUM INTO 快照：{backupDir}/{bookId}-{ts}-{seq}.db；同书保留最近 retain 份。返回备份路径。 */
export function backupBook(db: Database, bookId: string, backupDir: string, retain = 5): string {
  return vacuumSnapshot(db, backupDir, `${bookId}-`, plainRe(bookId), retain);
}

/** 硬删版本/删书前快照（DEC-2026-1116-01 ①）：{bookId}-predelete-{ts}-{seq}.db，与 backupBook 家族互不 prune。默认留 3 份。 */
export function backupBookPredelete(db: Database, bookId: string, backupDir: string, retain = 3): string {
  return vacuumSnapshot(db, backupDir, `${bookId}-predelete-`, predeleteRe(bookId), retain);
}

/**
 * 全局帽（owner 令 2026-12-09 磁盘动机）：递归扫 backupRoot 下全部 .db 快照，按 mtime 降序只留最近 cap 份、删其余。
 * cap<=0 关闭。吞错永不抛，返回删除数。与 per-family retain（vacuumSnapshot 按书剪）正交：此为跨书总量帽，防多书整库快照堆积。
 */
export function pruneSnapshotsGlobalCap(backupRoot: string, cap: number): number {
  if (cap <= 0) return 0;
  let deleted = 0;
  try {
    const all: Array<{ p: string; mt: number }> = [];
    const walk = (dir: string): void => {
      let names: string[];
      try { names = fs.readdirSync(dir); } catch { return; }
      for (const name of names) {
        const full = path.join(dir, name);
        let st: fs.Stats;
        try { st = fs.statSync(full); } catch { continue; }
        if (st.isDirectory()) { walk(full); continue; }
        if (name.endsWith('.db')) all.push({ p: full, mt: st.mtimeMs });
      }
    };
    walk(backupRoot);
    if (all.length <= cap) return 0;
    all.sort((a, b) => b.mt - a.mt); // mtime 降序＝最近优先
    for (const f of all.slice(cap)) {
      try { fs.rmSync(f.p, { force: true }); deleted++; } catch { /* Windows 锁瞬态 */ }
    }
    return deleted;
  } catch (e) {
    console.error('[backup] 全局快照帽 prune 失败（吞错）：', (e as Error).message);
    return deleted;
  }
}

const SNAPSHOT_PRUNE_THROTTLE_MS = 600_000; // 10 分钟（快照频次低）
let lastSnapshotPruneMs = 0;

/** 节流包装：挂 worker 队列循环顶部（同 maybeRunPrune/maybeRunDailyReconcile 形态），10min 节流+吞错永不抛。 */
export function maybePruneSnapshots(backupRoot: string, cap: number, nowMs?: number): void {
  if (cap <= 0) return; // 关闭
  try {
    const now = nowMs ?? Date.now();
    if (now - lastSnapshotPruneMs < SNAPSHOT_PRUNE_THROTTLE_MS) return;
    lastSnapshotPruneMs = now;
    const deleted = pruneSnapshotsGlobalCap(backupRoot, cap);
    if (deleted > 0) console.log(`[backup] 全局快照帽(${cap})清理往期快照 ${deleted} 份`);
  } catch (e) {
    console.error('[backup] 快照 prune 检查失败（吞错）：', (e as Error).message);
  }
}
