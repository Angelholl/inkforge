#!/usr/bin/env node
// Card-L3-C：ctxq 查询并发压测脚本（真实库只读读数工具；读数产出本身=G1 门动作非本批）。
// 用法：node scripts/eval/ctxq-pressure.mjs --db <路径> [--n <并发数默认 200>]
// 只读连接（打开后不写）；同四查询轮转（queryPrevTails/queryCharacters/queryContinuity/queryBlueprint 镜像 SQL）；
// 输出读数行 `[ctxq-pressure] n=<n> p50=Xms p95=Yms fail=<f>`；fail>0 → 非零退出码。
// SQL 镜像 apps/server/src/context/service.ts 取数语义（零兜底捕获，错误显式计 fail）。
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
const dbPath = arg('db');
const n = Number(arg('n') ?? 200);
if (!dbPath || !Number.isInteger(n) || n <= 0) {
  console.error('usage: node scripts/eval/ctxq-pressure.mjs --db <路径> [--n <并发数默认 200>]');
  process.exit(2);
}

const db = new DatabaseSync(dbPath, { readOnly: true });

// 书目清单（books.id）；每书取最大 chapter_no 用于查询参数轮转
const books = db.prepare('SELECT id FROM books ORDER BY created_at').all().map((r) => r.id);
if (books.length === 0) {
  console.error('no books in db');
  process.exit(2);
}

const stmtPrevVersion = db.prepare(
  'SELECT v.content FROM chapters c JOIN chapter_versions v ON v.id = c.current_version_id WHERE c.book_id = ? AND c.chapter_no = ?',
);
const stmtCharacters = db.prepare(
  'SELECT name, base_setting FROM characters WHERE book_id = ? AND (offline_from_chapter IS NULL OR offline_from_chapter > ?)',
);
const stmtContinuity = db.prepare(
  'SELECT * FROM chapter_summaries WHERE book_id = ? AND chapter_no < ? ORDER BY chapter_no DESC LIMIT 3',
);
const stmtBlueprint = db.prepare('SELECT blueprint_json FROM chapters WHERE book_id = ? AND chapter_no = ?');

// 四查询轮转镜像（service.ts 同语义）
function qPrevTails(bookId, chapterNo) {
  const tail = stmtPrevVersion.get(bookId, chapterNo - 1);
  const tail2 = stmtPrevVersion.get(bookId, chapterNo - 2);
  if (tail === undefined && tail2 === undefined) return undefined;
  return {
    tail: tail ? String(tail.content).slice(-4000) : undefined,
    tail2: tail2 ? String(tail2.content).slice(-500) : undefined,
  };
}
function qCharacters(bookId, chapterNo) {
  return stmtCharacters.all(bookId, chapterNo);
}
function qContinuity(bookId, chapterNo) {
  return stmtContinuity.all(bookId, chapterNo);
}
function qBlueprint(bookId, chapterNo) {
  const row = stmtBlueprint.get(bookId, chapterNo);
  // 设计内缺数据（无蓝图章）=预期空结果不计 fail（service.queryBlueprint 的 throw 是禁兜底语义，
  // 真实管线由调用方 catch；压测读数只度量查询路径故障，数据缺席会污染 G1 准入读数——L3-C 验收期主审直修）。
  if (!row || !row.blueprint_json) return null;
  return JSON.parse(row.blueprint_json);
}

const maxNo = db.prepare('SELECT book_id, MAX(chapter_no) AS m FROM chapters GROUP BY book_id').all();
const noByBook = new Map(maxNo.map((r) => [r.book_id, r.m]));

const latencies = [];
let fail = 0;
const tasks = Array.from({ length: n }, async (_, i) => {
  const bookId = books[i % books.length];
  const max = noByBook.get(bookId) ?? 1;
  const chapterNo = Math.max(1, (i % max) + 1);
  const t0 = performance.now();
  try {
    switch (i % 4) {
      case 0: qPrevTails(bookId, chapterNo); break;
      case 1: qCharacters(bookId, chapterNo); break;
      case 2: qContinuity(bookId, chapterNo); break;
      default: qBlueprint(bookId, chapterNo); break;
    }
  } catch {
    fail++;
  }
  latencies.push(performance.now() - t0);
});
await Promise.all(tasks);

const sorted = [...latencies].sort((a, b) => a - b);
const pick = (p) => (sorted.length === 0 ? 0 : sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1))]);
const p50 = pick(0.5);
const p95 = pick(0.95);
console.info(`[ctxq-pressure] n=${n} p50=${p50.toFixed(2)}ms p95=${p95.toFixed(2)}ms fail=${fail}`);
process.exit(fail > 0 ? 1 : 0);
