import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openDb } from '../../src/db/open';
import { migrate } from '../../src/db/migrate';
import { appendPromptSnapshot } from '../../src/db/repositories/contracts';

function tmpDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-mig-'));
}

describe('migrate', () => {
  it('同一新库迁移两次（模拟双进程先后首迁）→ 幂等，user_version 一致', () => {
    const dir = tmpDir();
    const dbPath = path.join(dir, 'inkforge.db');
    const db1 = openDb(dbPath);
    const db2 = openDb(dbPath);
    migrate(db1);
    expect(() => migrate(db2)).not.toThrow(); // 回归：打包态 server/worker 双进程并发首迁，DDL 幂等不再互相炸
    const v1 = db1.pragma('user_version', { simple: true });
    const v2 = db2.pragma('user_version', { simple: true });
    expect(v1).toBe(v2);
    expect(v1).toBeGreaterThan(0);
    db1.close();
    db2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('三进程真并发首迁（TOCTOU 竞态）→ 全部跑完互不炸，user_version 一致且 schema 完整', async () => {
    // 回归（2026-12-05 实测第一优先挂账，两执行器独立撞到 duplicate column 'outline'）：
    // migrate() 的版本门是跨进程 check-then-act——各子进程在任何人提交前都读到旧 user_version，
    // 然后一起重放文件流；带守卫的文件 no-op 幸存，裸 ALTER（0004 outline）让后到者 fatal。
    // 修复 = 每文件写锁下重读版本、已应用的跳过。竞态窗口经 GATE_DELAY_MS 测试缝确定性打开。
    const dir = tmpDir();
    const dbPath = path.join(dir, 'inkforge.db');
    openDb(dbPath).close(); // 先建空库（WAL），子进程不再争 journal_mode 写 pragma
    const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'migrate-child.ts');
    const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
    const spawnChild = () =>
      spawn(process.execPath, ['--import', 'tsx', fixture, dbPath], {
        cwd: serverRoot,
        env: { ...process.env, INKFORGE_MIGRATE_GATE_DELAY_MS: '400' },
        stdio: 'pipe',
      });
    const collect = (c: ReturnType<typeof spawnChild>) =>
      new Promise<{ code: number | null; out: string }>((resolve) => {
        let out = '';
        c.stdout?.on('data', (d) => (out += d));
        c.stderr?.on('data', (d) => (out += d));
        c.on('exit', (code) => resolve({ code, out }));
      });
    const p1 = spawnChild();
    await new Promise((r) => setTimeout(r, 120));
    const p2 = spawnChild();
    await new Promise((r) => setTimeout(r, 120));
    const p3 = spawnChild();
    const results = await Promise.all([collect(p1), collect(p2), collect(p3)]);
    for (const r of results) {
      expect(r.code, `子进程炸了: ${r.out.trim().split('\n').slice(-3).join(' | ')}`).toBe(0);
    }
    const db = openDb(dbPath);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare("SELECT name FROM pragma_table_info('books') WHERE name = 'outline'").all()).toHaveLength(1);
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  it('0003 索引 + 0004 outline 列：user_version=13 且迁移物在场；user_version=2 旧库升级数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN (?, ?)").all(
        'idx_chapter_versions_chapter',
        'idx_runs_book_created',
      ) as Array<{ name: string }>
    )
      .map((r) => r.name)
      .sort();
    expect(indexes).toEqual(['idx_chapter_versions_chapter', 'idx_runs_book_created']);
    const outlineCol = db.prepare("SELECT name FROM pragma_table_info('books') WHERE name = 'outline'").all();
    expect(outlineCol).toHaveLength(1);
    // 0009：人物下线列
    expect(db.prepare("SELECT name FROM pragma_table_info('characters') WHERE name = 'offline_from_chapter'").all()).toHaveLength(1);

    // 模拟 user_version=2 的旧库（0001+0002 已跑过、有数据）：先移除 0003-0014 全部增量物再造数据，回拨后重迁
    // （ADD COLUMN/CREATE 无 SQL 级幂等，须把 schema 真实还原到 v2 态再升 0003+0004+0005+0006+0007+0008+0009+0010+0011+0012+0013+0014+0015）
    const now = new Date().toISOString();
    db.exec('DROP INDEX IF EXISTS idx_chapter_versions_chapter');
    db.exec('DROP INDEX IF EXISTS idx_runs_book_created');
    db.exec('DROP TABLE IF EXISTS outline_nodes');
    db.exec('DROP TABLE IF EXISTS imitation_profiles');
    db.exec('ALTER TABLE books DROP COLUMN outline');
    db.exec('ALTER TABLE books DROP COLUMN imitation_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN style_snapshot_json');
    db.exec('ALTER TABLE runs DROP COLUMN kind');
    db.exec('DROP TABLE IF EXISTS chapter_version_tombstones');
    db.exec('ALTER TABLE books DROP COLUMN style_fewshot_on');
    db.exec('DROP TABLE IF EXISTS distill_jobs');
    db.exec('DROP TABLE IF EXISTS style_sources');
    db.exec('DROP TABLE IF EXISTS book_style_profiles');
    db.exec('ALTER TABLE characters DROP COLUMN offline_from_chapter');
    db.exec('DROP TABLE IF EXISTS plot_profiles');
    db.exec('ALTER TABLE books DROP COLUMN plot_profile_id');
    db.exec('DROP TABLE IF EXISTS spectrum_profiles');
    db.exec('ALTER TABLE books DROP COLUMN spectrum_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN landing_mandate_json');
    db.exec('ALTER TABLE books DROP COLUMN gen_gate_json');
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('b1','书',?,?)").run(now, now);
    db.prepare("INSERT INTO chapters(id, book_id, chapter_no, created_at) VALUES('c1','b1',1,?)").run(now);
    db.prepare(
      "INSERT INTO chapter_versions(id, chapter_id, kind, content, word_count, created_at) VALUES('v1','c1','draft','正文',2,?)",
    ).run(now);
    db.prepare(
      "INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES('r1','b1','generate','{\"from\":1,\"to\":1}',?)",
    ).run(now);
    const tables = {
      books: 'SELECT id, title, created_at, updated_at FROM books ORDER BY id',
      chapters: 'SELECT id, book_id, chapter_no, created_at FROM chapters ORDER BY id',
      chapter_versions: 'SELECT id, chapter_id, kind, content, word_count, created_at FROM chapter_versions ORDER BY id',
      runs: 'SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id',
    } as const;
    const snapshot = () =>
      Object.fromEntries(Object.entries(tables).map(([t, sql]) => [t, db.prepare(sql).all()]));
    const before = snapshot();
    db.exec('ALTER TABLE characters DROP COLUMN aliases');
    db.exec('ALTER TABLE runs DROP COLUMN contract_hash');
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db.pragma('user_version = 2');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(snapshot()).toEqual(before);
    expect(db.prepare("SELECT name FROM pragma_table_info('books') WHERE name = 'outline'").all()).toHaveLength(1);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0005 round4 scope：三级蓝图/仿写档案表 + books 两列 + runs.kind 列在场（v4 旧库升级 runs 数据 intact）', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    const newTables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('outline_nodes','imitation_profiles')").all() as Array<{ name: string }>)
      .map((r) => r.name)
      .sort();
    expect(newTables).toEqual(['imitation_profiles', 'outline_nodes']);
    const bookCols = (db.prepare("SELECT name FROM pragma_table_info('books')").all() as Array<{ name: string }>).map((r) => r.name);
    expect(bookCols).toContain('imitation_profile_id');
    expect(bookCols).toContain('style_snapshot_json');
    const runCols = (db.prepare("SELECT name FROM pragma_table_info('runs')").all() as Array<{ name: string }>).map((r) => r.name);
    expect(runCols).toContain('kind');

    // 模拟 user_version=4 旧库（有 runs 数据）：回拨后重迁，runs.kind 默认值回落、数据 intact
    const now = new Date().toISOString();
    db.exec('DROP TABLE outline_nodes');
    db.exec('DROP TABLE imitation_profiles');
    db.exec('ALTER TABLE books DROP COLUMN imitation_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN style_snapshot_json');
    db.exec('ALTER TABLE runs DROP COLUMN kind');
    db.exec('DROP TABLE IF EXISTS chapter_version_tombstones');
    db.exec('ALTER TABLE books DROP COLUMN style_fewshot_on');
    db.exec('DROP TABLE IF EXISTS distill_jobs');
    db.exec('DROP TABLE IF EXISTS style_sources');
    db.exec('DROP TABLE IF EXISTS book_style_profiles');
    db.exec('ALTER TABLE characters DROP COLUMN offline_from_chapter');
    db.exec('DROP TABLE IF EXISTS plot_profiles');
    db.exec('ALTER TABLE books DROP COLUMN plot_profile_id');
    db.exec('DROP TABLE IF EXISTS spectrum_profiles');
    db.exec('ALTER TABLE books DROP COLUMN spectrum_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN landing_mandate_json');
    db.exec('ALTER TABLE books DROP COLUMN gen_gate_json');
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('b5','书五',?,?)").run(now, now);
    db.prepare(
      "INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES('r5','b5','generate','{\"from\":1,\"to\":1}',?)",
    ).run(now);
    db.exec('ALTER TABLE characters DROP COLUMN aliases');
    db.exec('ALTER TABLE runs DROP COLUMN contract_hash');
    const before = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db.pragma('user_version = 4');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    const after = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    expect(after).toEqual(before);
    expect((db.prepare("SELECT kind FROM runs WHERE id = 'r5'").get() as { kind: string }).kind).toBe('pipeline');

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0010 关联表+存量回填：v9 旧库升级，绑定行 is_primary=1 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    // 模拟 v9 旧库：移除 0010 增量物、造一本已绑风格的书，回拨后重迁验证回填
    const now = new Date().toISOString();
    db.exec('DROP TABLE book_style_profiles');
    db.exec('DROP TABLE IF EXISTS plot_profiles');
    db.exec('ALTER TABLE books DROP COLUMN plot_profile_id');
    db.exec('DROP TABLE IF EXISTS spectrum_profiles');
    db.exec('ALTER TABLE books DROP COLUMN spectrum_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN landing_mandate_json');
    db.exec('ALTER TABLE characters DROP COLUMN aliases');
    db.exec('ALTER TABLE books DROP COLUMN gen_gate_json');
    db.exec('ALTER TABLE runs DROP COLUMN contract_hash');
    db.prepare("INSERT INTO books(id, title, style_profile_id, created_at, updated_at) VALUES('b10','书十', 'p-legacy', ?, ?)").run(now, now);
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db.pragma('user_version = 9');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 0017 列已删：回填行仅三键可读（DEC-2026-1129-01④）
    const bound = db.prepare("SELECT profile_id, is_primary, dims_json FROM book_style_profiles WHERE book_id = 'b10'").get() as {
      profile_id: string;
      is_primary: number;
      dims_json: string;
    };
    expect(bound).toEqual({ profile_id: 'p-legacy', is_primary: 1, dims_json: '{}' });
    const book = db.prepare("SELECT id, title, style_profile_id, created_at FROM books WHERE id = 'b10'").get() as {
      id: string;
      title: string;
      style_profile_id: string;
      created_at: string;
    };
    expect(book).toEqual({ id: 'b10', title: '书十', style_profile_id: 'p-legacy', created_at: now });

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0011+0017 串联：v10 旧库升级至 17，weights_json 加后即删、存量绑定行 dims_json 完整保留（DEC-2026-1129-01④）', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    // 模拟 v10 旧库：book_style_profiles 尚无 weights_json 列（0010 形态）——DROP 后按 0010 列集手工重建再造行
    const now = new Date().toISOString();
    db.exec('DROP TABLE book_style_profiles');
    db.exec(
      "CREATE TABLE book_style_profiles(book_id TEXT NOT NULL REFERENCES books(id), profile_id TEXT NOT NULL, is_primary INTEGER NOT NULL DEFAULT 0, dims_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, UNIQUE(book_id, profile_id))",
    );
    db.exec('DROP TABLE IF EXISTS plot_profiles');
    db.exec('ALTER TABLE books DROP COLUMN plot_profile_id');
    db.exec('DROP TABLE IF EXISTS spectrum_profiles');
    db.exec('ALTER TABLE books DROP COLUMN spectrum_profile_id');
    db.exec('ALTER TABLE books DROP COLUMN landing_mandate_json');
    db.exec('ALTER TABLE characters DROP COLUMN aliases');
    db.exec('ALTER TABLE books DROP COLUMN gen_gate_json');
    db.exec('ALTER TABLE runs DROP COLUMN contract_hash');
    db.prepare("INSERT INTO books(id, title, style_profile_id, created_at, updated_at) VALUES('b11','书十一','p-old',?,?)").run(now, now);
    db.prepare("INSERT INTO book_style_profiles(book_id, profile_id, is_primary, dims_json, created_at) VALUES('b11','p-old',1,'{\"语言与描写\":\"p-old\"}',?)").run(now);
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db.pragma('user_version = 10');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 0011 加列 → 0017 删列：终态无 weights_json
    expect(db.prepare("SELECT name FROM pragma_table_info('book_style_profiles') WHERE name = 'weights_json'").all()).toHaveLength(0);
    // 存量绑定行升级后完整可读（dims_json 原文保留）
    const row = db.prepare("SELECT profile_id, is_primary, dims_json FROM book_style_profiles WHERE book_id = 'b11'").get() as {
      profile_id: string;
      is_primary: number;
      dims_json: string;
    };
    expect(row).toEqual({ profile_id: 'p-old', is_primary: 1, dims_json: '{"语言与描写":"p-old"}' });

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0018 契约/影子两新表 + runs.contract_hash 列：user_version=18 且迁移物在场；v17 旧库升级 runs 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    const newTables = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contract_versions','prompt_snapshots')").all() as Array<{ name: string }>)
      .map((r) => r.name)
      .sort();
    expect(newTables).toEqual(['contract_versions', 'prompt_snapshots']);
    const runCols = (db.prepare("SELECT name FROM pragma_table_info('runs')").all() as Array<{ name: string }>).map((r) => r.name);
    expect(runCols).toContain('contract_hash');
    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN (?, ?)").all(
        'idx_contract_versions_book',
        'idx_prompt_snapshots_run',
      ) as Array<{ name: string }>
    )
      .map((r) => r.name)
      .sort();
    expect(indexes).toEqual(['idx_contract_versions_book', 'idx_prompt_snapshots_run']);

    // 模拟 v17 旧库：移除 0018 增量物、造一本一书一 run，回拨后重迁验证数据 intact
    const now = new Date().toISOString();
    db.exec('DROP TABLE IF EXISTS prompt_snapshots');
    db.exec('DROP TABLE IF EXISTS contract_versions');
    db.exec('DROP INDEX IF EXISTS idx_contract_versions_book');
    db.exec('DROP INDEX IF EXISTS idx_prompt_snapshots_run');
    db.exec('ALTER TABLE runs DROP COLUMN contract_hash');
    db.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('b18','书十八',?,?)").run(now, now);
    db.prepare(
      "INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES('r18','b18','generate','{\"from\":1,\"to\":1}',?)",
    ).run(now);
    const before = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db.pragma('user_version = 17');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    const after = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    expect(after).toEqual(before);
    expect((db.prepare("SELECT contract_hash FROM runs WHERE id = 'r18'").get() as { contract_hash: string | null }).contract_hash).toBeNull();
    expect((db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('contract_versions','prompt_snapshots')").all() as Array<{ name: string }>).map((r) => r.name).sort()).toEqual(['contract_versions', 'prompt_snapshots']);
    expect(
      (db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN (?, ?)").all('idx_contract_versions_book', 'idx_prompt_snapshots_run') as Array<{ name: string }>).map((r) => r.name).sort(),
    ).toEqual(['idx_contract_versions_book', 'idx_prompt_snapshots_run']);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0019 reconcile_log + prompt_snapshots 幂等锚：user_version=19 且迁移物在场；v18 旧库升级快照去重防御 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 表 + 三索引在场
    expect(
      db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reconcile_log'").all(),
    ).toHaveLength(1);
    const indexes = (
      db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN (?, ?, ?)").all(
        'idx_reconcile_log_daily',
        'idx_reconcile_log_created',
        'idx_prompt_snapshots_version',
      ) as Array<{ name: string }>
    )
      .map((r) => r.name)
      .sort();
    expect(indexes).toEqual(['idx_prompt_snapshots_version', 'idx_reconcile_log_created', 'idx_reconcile_log_daily']);
    // 锚行为预演（迁移后新库）：同 version_id 重复写，INSERT OR IGNORE 保旧
    appendPromptSnapshot(db, {
      runId: 'r-pre', bookId: 'b-pre', chapterId: 'c-pre', versionId: 'v1', step: 'draft',
      systemText: '旧文', userText: 'u', slotReport: [],
    });
    appendPromptSnapshot(db, {
      runId: 'r-pre', bookId: 'b-pre', chapterId: 'c-pre', versionId: 'v1', step: 'draft',
      systemText: '新文本', userText: 'u', slotReport: [],
    });
    expect((db.prepare("SELECT COUNT(*) AS n FROM prompt_snapshots WHERE version_id = 'v1'").get() as { n: number }).n).toBe(1);
    expect((db.prepare("SELECT system_text FROM prompt_snapshots WHERE version_id = 'v1'").get() as { system_text: string }).system_text).toBe('旧文');

    // 模拟 v18 旧库（用第二只干净库，避开上方锚预演行混入去重窗口）：注入含异常重复行的快照数据，移除 0019 增量物，回拨后重迁验证去重防御
    const now = new Date().toISOString();
    const db2 = openDb(path.join(dir, 'inkforge-v18.db'));
    migrate(db2);
    db2.prepare("INSERT INTO books(id, title, created_at, updated_at) VALUES('b19','书十九',?,?)").run(now, now);
    db2.prepare(
      "INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES('r19','b19','generate','{\"from\":1,\"to\":1}',?)",
    ).run(now);
    db2.prepare("INSERT INTO chapters(id, book_id, chapter_no, created_at) VALUES('c19','b19',1,?)").run(now);
    db2.prepare(
      "INSERT INTO chapter_versions(id, chapter_id, kind, content, word_count, run_id, created_at) VALUES('v1','c19','draft','正文',2,'r19',?)",
    ).run(now);
    db2.prepare(
      "INSERT INTO chapter_versions(id, chapter_id, kind, content, word_count, run_id, created_at) VALUES('v2','c19','draft','正文二',3,'r19',?)",
    ).run(now);
    // 先移除 0019 增量物（v18 态无 UNIQUE 锚），再注入含异常重复行的快照
    db2.exec('DROP TABLE reconcile_log');
    db2.exec('DROP INDEX IF EXISTS idx_reconcile_log_daily');
    db2.exec('DROP INDEX IF EXISTS idx_reconcile_log_created');
    db2.exec('DROP INDEX IF EXISTS idx_prompt_snapshots_version');
    db2.prepare(
      "INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at) VALUES('s1','v1','r19','b19','c19','draft','原文','u','[]',?)",
    ).run(now);
    db2.prepare(
      "INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at) VALUES('s3','v2','r19','b19','c19','draft','原文三','u','[]',?)",
    ).run(now);
    db2.prepare(
      "INSERT INTO prompt_snapshots(id, version_id, run_id, book_id, chapter_id, step, system_text, user_text, slot_report_json, created_at) VALUES('s2','v1','r19','b19','c19','draft','重复','u','[]',?)",
    ).run(now);
    const snapshotsBefore = db2.prepare('SELECT id, version_id, system_text FROM prompt_snapshots ORDER BY rowid').all();
    db2.exec('ALTER TABLE books DROP COLUMN worldview_digest_id'); // 0020 增量物回退（新版本钉值联动）
    db2.pragma('user_version = 18');
    migrate(db2);
    expect(db2.pragma('user_version', { simple: true })).toBe(23);
    expect(
      (db2.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='reconcile_log'").all() as Array<{ name: string }>).map((r) => r.name),
    ).toEqual(['reconcile_log']);
    expect(
      (db2.prepare("SELECT name FROM sqlite_master WHERE type='index' AND name IN (?, ?, ?)").all('idx_reconcile_log_daily', 'idx_reconcile_log_created', 'idx_prompt_snapshots_version') as Array<{ name: string }>).map((r) => r.name).sort(),
    ).toEqual(['idx_prompt_snapshots_version', 'idx_reconcile_log_created', 'idx_reconcile_log_daily']);
    // runs/chapter_versions 数据 intact
    expect(db2.prepare("SELECT id FROM runs WHERE id = 'r19'").all()).toHaveLength(1);
    expect(db2.prepare("SELECT id FROM chapter_versions WHERE run_id = 'r19' ORDER BY id").all()).toHaveLength(2);
    // 快照去重保首弃 s2，恰为快照集 ['s1','s3']，s1 原文 intact
    expect((db2.prepare('SELECT id FROM prompt_snapshots ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id)).toEqual(['s1', 's3']);
    expect((db2.prepare("SELECT system_text FROM prompt_snapshots WHERE id = 's1'").get() as { system_text: string }).system_text).toBe('原文');
    expect(snapshotsBefore).toHaveLength(3); // 迁移前确为三行（含异常重复行）

    db.close();
    db2.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0020 worldview_profiles 表 + books.worldview_digest_id 列：user_version=20 且迁移物在场；v19 旧库升级 books 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='worldview_profiles'").all()).toHaveLength(1);
    const bookCols = (db.prepare("SELECT name FROM pragma_table_info('books')").all() as Array<{ name: string }>).map((r) => r.name);
    expect(bookCols).toContain('worldview_digest_id');

    // 模拟 v19 旧库：移除 0020 增量物、造一本书，回拨后重迁验证数据 intact
    const now = new Date().toISOString();
    db.exec('DROP TABLE IF EXISTS worldview_profiles');
    db.exec('ALTER TABLE books DROP COLUMN worldview_digest_id');
    db.prepare(
      "INSERT INTO books(id, title, description, created_at, updated_at) VALUES('b20','书二十','世界观摘要测试设定文本',?,?)",
    ).run(now, now);
    const before = db.prepare('SELECT id, title, description, created_at, updated_at FROM books WHERE id = ?').all('b20');
    db.pragma('user_version = 19');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare('SELECT id, title, description, created_at, updated_at FROM books WHERE id = ?').all('b20')).toEqual(before);
    expect((db.prepare("SELECT worldview_digest_id FROM books WHERE id = 'b20'").get() as { worldview_digest_id: string | null }).worldview_digest_id).toBeNull();

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0021 operator_lib 算子库表：user_version=21 且迁移物在场；v20 旧库升级 runs 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 表在场；空表（种子经应用侧 ensureOperatorSeeds 补种，迁移不夹带数据）
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='operator_lib'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM operator_lib').get() as { n: number }).n).toBe(0);

    // 模拟旧库：回退 0021 增量物 + 插入 books/runs 行 + user_version 回拨
    db.exec('DROP TABLE IF EXISTS operator_lib');
    db.exec("INSERT INTO books(id, title, created_at, updated_at) VALUES('b21', 'v20旧书', '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z')");
    db.exec("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, skip_failures, salvage_partial, max_rounds, created_at) VALUES('r21', 'b21', 'generate', 'done', '{\"from\":1,\"to\":1}', 0, 1, 2, '2026-12-03T00:00:00Z')");
    const afterInsert = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    db.pragma('user_version = 20');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all()).toEqual(afterInsert);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='operator_lib'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM operator_lib').get() as { n: number }).n).toBe(0);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0022 attribution_log 归因遥测表：user_version=22 且迁移物在场；v21 旧库升级 runs 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 表在场；空表（写入唯一入口=管线 qc 门点，迁移不夹带数据）
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='attribution_log'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM attribution_log').get() as { n: number }).n).toBe(0);

    // 模拟旧库：回退 0022 增量物 + 插入 books/runs 行 + user_version 回拨
    db.exec('DROP TABLE IF EXISTS attribution_log');
    db.exec("INSERT INTO books(id, title, created_at, updated_at) VALUES('b22', 'v21旧书', '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z')");
    db.exec("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, skip_failures, salvage_partial, max_rounds, created_at) VALUES('r22', 'b22', 'generate', 'done', '{\"from\":1,\"to\":1}', 0, 1, 2, '2026-12-03T00:00:00Z')");
    const afterInsert = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    db.pragma('user_version = 21');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all()).toEqual(afterInsert);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='attribution_log'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM attribution_log').get() as { n: number }).n).toBe(0);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('0023 拍板记录与盲评两表：user_version=23 且迁移物在场；v22 旧库升级 runs 数据 intact', () => {
    const dir = tmpDir();
    const db = openDb(path.join(dir, 'inkforge.db'));
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    // 两表在场；空表（写入唯一入口=HTTP POST 人工操作，迁移不夹带数据）
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='decision_log'").all()).toHaveLength(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='blind_eval'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM decision_log').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM blind_eval').get() as { n: number }).n).toBe(0);

    // 模拟旧库：回退 0023 增量物 + 插入 books/runs 行 + user_version 回拨
    db.exec('DROP TABLE IF EXISTS blind_eval');
    db.exec('DROP TABLE IF EXISTS decision_log');
    db.exec("INSERT INTO books(id, title, created_at, updated_at) VALUES('b23', 'v22旧书', '2026-12-03T00:00:00Z', '2026-12-03T00:00:00Z')");
    db.exec("INSERT INTO runs(id, book_id, mode, status, chapter_scope_json, skip_failures, salvage_partial, max_rounds, created_at) VALUES('r23', 'b23', 'generate', 'done', '{\"from\":1,\"to\":1}', 0, 1, 2, '2026-12-03T00:00:00Z')");
    const afterInsert = db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all();
    db.pragma('user_version = 22');
    migrate(db);
    expect(db.pragma('user_version', { simple: true })).toBe(23);
    expect(db.prepare('SELECT id, book_id, mode, chapter_scope_json, created_at FROM runs ORDER BY id').all()).toEqual(afterInsert);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='decision_log'").all()).toHaveLength(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='blind_eval'").all()).toHaveLength(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM decision_log').get() as { n: number }).n).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM blind_eval').get() as { n: number }).n).toBe(0);

    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});
