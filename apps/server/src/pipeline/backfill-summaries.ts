import path from 'node:path';
import { loadConfig } from '../config';
import { openDb } from '../db/open';
import { migrate } from '../db/migrate';
import type { Database } from '../db/open';
import type { AppConfig } from '../config';
import { createAnthropicProvider } from '../llm/anthropic';
import { createMockProvider } from '../llm/mock';
import type { LlmProvider } from '../llm/types';
import { getChapter, getVersion } from '../db/repositories/chapters';
import { listSummaries } from '../db/repositories/continuity';
import { runSummarizeStep } from './summarize';

/** 单章回填结果（仅计数输出，敏感纪律：禁打印摘要/状态正文）。 */
interface BackfillLine {
  no: number;
  text: string;
}

/**
 * 存量章摘要回填（续写质量批 Card-04 [BF]）：逐章升序遍历 from..to（状态链式合并依赖前章 STATE），
 * 复用 runSummarizeStep（collectSummarizeContext+generateSummarize+commitSummarize 三段全复用，summarize.ts 零改动）。
 * 幂等：已含摘要且无 --force → skip(has-summary)。异常章打印 fail 首行继续，退出码 1。
 */
export async function runBackfillSummaries(
  deps: { db: Database; provider: LlmProvider; config: AppConfig; log: (s: string) => void },
  input: { bookId: string; from: number; to: number; force: boolean },
): Promise<{ exitCode: number }> {
  const { db, provider, config, log } = deps;
  let exitCode = 0;
  const existing = new Set(listSummaries(db, input.bookId).map((s) => s.chapterNo));
  for (let no = input.from; no <= input.to; no++) {
    const line = await backfillChapter(deps, { bookId: input.bookId, no, force: input.force, hasSummary: existing.has(no) });
    log(`ch${no}: ${line.text}`);
    if (line.text.startsWith('fail')) exitCode = 1;
  }
  // 收尾：范围内摘要行数清单（章号+长度，仅计数）
  const rows = db
    .prepare('SELECT chapter_no, summary FROM chapter_summaries WHERE book_id = ? AND chapter_no BETWEEN ? AND ? ORDER BY chapter_no')
    .all(input.bookId, input.from, input.to) as Array<{ chapter_no: number; summary: string }>;
  log(`summaries: ${rows.map((r) => `ch${r.chapter_no}=${r.summary.length}chars`).join(', ') || '(none)'}`);
  return { exitCode };
}

async function backfillChapter(
  deps: { db: Database; provider: LlmProvider; config: AppConfig },
  input: { bookId: string; no: number; force: boolean; hasSummary: boolean },
): Promise<BackfillLine> {
  const { db } = deps;
  const { bookId, no } = input;
  const chapter = getChapter(db, bookId, no);
  if (!chapter || !chapter.blueprint || !chapter.currentVersionId) {
    return { no, text: 'skip(no-version)' };
  }
  const version = getVersion(db, chapter.currentVersionId);
  if (!version || version.content === '') {
    return { no, text: 'skip(empty-content)' };
  }
  if (input.hasSummary && !input.force) {
    return { no, text: 'skip(has-summary)' };
  }
  try {
    await runSummarizeStep(
      { db, provider: deps.provider, config: deps.config, emit: () => {} },
      { runId: '', chapterId: chapter.id, chapterNo: no, bookId, finalContent: version.content },
    );
  } catch (e) {
    return { no, text: `fail(${(e as Error).message.split('\n')[0]})` };
  }
  const row = db.prepare('SELECT summary, beats_json, open_threads_json FROM chapter_summaries WHERE book_id=? AND chapter_no=?').get(bookId, no) as
    | { summary: string; beats_json: string; open_threads_json: string }
    | undefined;
  if (!row) return { no, text: 'fail(回填后摘要行缺失)' };
  const beats = JSON.parse(row.beats_json) as unknown[];
  const threads = JSON.parse(row.open_threads_json) as unknown[];
  const states = db
    .prepare('SELECT COUNT(*) AS n FROM character_states cs JOIN characters c ON c.id=cs.character_id WHERE c.book_id=? AND cs.chapter_no=?')
    .get(bookId, no) as { n: number };
  return { no, text: `ok(summary=${row.summary.length}chars, beats=${beats.length}, threads=${threads.length}, states=${states.n})` };
}

/** CLI：pnpm --filter @inkforge/server exec tsx src/pipeline/backfill-summaries.ts --book <bookId> --from 1 --to 6 [--force] */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const getArg = (n: string) => {
    const i = args.indexOf(n);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const bookId = getArg('--book');
  const from = Number(getArg('--from'));
  const to = Number(getArg('--to'));
  const force = args.includes('--force');
  if (!bookId || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from) {
    console.error('用法: backfill-summaries.ts --book <bookId> --from <N> --to <M> [--force]');
    process.exit(1);
  }
  const config = loadConfig(process.env);
  const db = openDb(path.join(config.dataDir, 'inkforge.db'));
  migrate(db);
  const provider = config.mock ? createMockProvider({}) : createAnthropicProvider(config.providers.local);
  const res = await runBackfillSummaries({ db, provider, config, log: (s) => console.log(s) }, { bookId, from, to, force });
  db.close();
  process.exit(res.exitCode);
}

if (process.argv[1] && process.argv[1].endsWith('backfill-summaries.ts')) {
  void main().catch((e) => {
    console.error('[backfill-cli] fatal:', (e as Error).message);
    process.exit(1);
  });
}
