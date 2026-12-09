import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { backupBook, backupBookPredelete, pruneSnapshotsGlobalCap } from '../../src/db/backup';
import { createBook } from '../../src/db/repositories/books';

let db: Database;
let dir: string;
let bookId: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bak-'));
  db = openDb(path.join(dir, 'main.db'));
  migrate(db);
  bookId = createBook(db, { title: '备份测试书' }).id;
});

afterAll(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
});

describe('backupBook', () => {
  it('连续 6 次 → 目录仅 5 份且最旧被删；备份可打开且含 books 行', () => {
    const backupDir = path.join(dir, 'backups', bookId);
    const files: string[] = [];
    for (let i = 0; i < 6; i++) {
      files.push(backupBook(db, bookId, backupDir));
    }
    const listed = fs.readdirSync(backupDir).filter((f) => f.endsWith('.db'));
    expect(listed.length).toBe(5);
    expect(listed).not.toContain(path.basename(files[0])); // 最旧被删
    const bak = openDb(path.join(backupDir, listed[0]));
    const books = bak.prepare('SELECT COUNT(*) AS n FROM books').get() as { n: number };
    expect(books.n).toBe(1);
    bak.close();
  });

  it('plain 与 predelete 两家族同目录互不 prune（各留各的 retain）', () => {
    const backupDir = path.join(dir, 'backups-mixed', bookId);
    for (let i = 0; i < 4; i++) backupBookPredelete(db, bookId, backupDir, 3);
    for (let i = 0; i < 2; i++) backupBook(db, bookId, backupDir, 5);
    const listed = fs.readdirSync(backupDir).filter((f) => f.endsWith('.db'));
    expect(listed.filter((f) => f.includes('-predelete-'))).toHaveLength(3); // 4 份 → prune 到 3
    expect(listed.filter((f) => !f.includes('-predelete-'))).toHaveLength(2); // 不被 predelete prune 误伤
    backupBook(db, bookId, backupDir, 5);
    expect(fs.readdirSync(backupDir).filter((f) => f.includes('-predelete-'))).toHaveLength(3); // 反向也不误伤
  });
});

describe('pruneSnapshotsGlobalCap（全局帽，owner 令 2026-12-09 磁盘动机）', () => {
  it('跨书子目录递归：留最近 cap 份、删最旧、返回删除数', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-gcap-'));
    try {
      const base = Date.now() - 3600_000;
      const files: string[] = [];
      // 3 书：3+2+2=7 份快照
      [3, 2, 2].forEach((n, b) => {
        const bookDir = path.join(root, `bk${b + 1}`);
        fs.mkdirSync(bookDir, { recursive: true });
        for (let i = 0; i < n; i++) {
          const f = path.join(bookDir, `bk${b + 1}-${base + files.length}-0001.db`);
          fs.writeFileSync(f, 'x');
          files.push(f);
        }
      });
      // 钉死 mtime 按创建序（旧→新），消除文件系统分辨率噪声
      files.forEach((f, i) => { const mt = new Date(base + i * 1000); fs.utimesSync(f, mt, mt); });
      const deleted = pruneSnapshotsGlobalCap(root, 3);
      expect(deleted).toBe(4); // 7-3
      const remain = files.filter((f) => fs.existsSync(f));
      expect(remain).toEqual([files[4], files[5], files[6]]); // 最近 3 份留（files 旧→新序）
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('cap=0 → 关闭（零删除）', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-gcap0-'));
    try {
      const f = path.join(root, 'bk-1-0001.db');
      fs.writeFileSync(f, 'x');
      expect(pruneSnapshotsGlobalCap(root, 0)).toBe(0);
      expect(fs.existsSync(f)).toBe(true);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  it('份数 ≤ cap → 零删除', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-gcap2-'));
    try {
      fs.writeFileSync(path.join(root, 'a-1-0001.db'), 'x');
      fs.writeFileSync(path.join(root, 'b-1-0001.db'), 'x');
      expect(pruneSnapshotsGlobalCap(root, 5)).toBe(0);
      expect(fs.readdirSync(root)).toHaveLength(2);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
