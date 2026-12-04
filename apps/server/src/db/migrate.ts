import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Database } from './open';

const MIGRATIONS_DIR = process.env.INKFORGE_MIGRATIONS_DIR ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

// 仅回归测试用：版本门读取后同步停顿，制造多进程并发首迁的确定性竞态窗口（缺省 0=零行为）。
const GATE_DELAY_MS = Number(process.env.INKFORGE_MIGRATE_GATE_DELAY_MS ?? 0);

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * 顺序迁移：按文件名序执行 user_version < N 的脚本，每脚本单事务并推进 user_version。幂等。
 */
export function migrate(db: Database): void {
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const current = (db.pragma('user_version', { simple: true }) as number) ?? 0;
  if (GATE_DELAY_MS > 0) sleepSync(GATE_DELAY_MS);
  for (const file of files) {
    const version = Number(file.split('_')[0]);
    if (!(version > current)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    // 跨进程原子化：入口读取只是快路径；写锁（BEGIN IMMEDIATE）下重读 user_version，
    // 并发迁移者若已被别人推进过本档则跳过——否则两进程带旧快照一起重放文件流，
    // 裸 ALTER（0004 outline）处后到者 fatal duplicate column（2026-12-05 实测挂账根因）。
    const run = db.transaction(() => {
      const live = (db.pragma('user_version', { simple: true }) as number) ?? 0;
      if (!(version > live)) return;
      db.exec(sql);
      db.pragma(`user_version = ${version}`);
    });
    run.immediate(); // 先取写锁再判版本（run() 是 DEFERRED，读时不持锁=跨进程 TOCTOU）
  }
}
