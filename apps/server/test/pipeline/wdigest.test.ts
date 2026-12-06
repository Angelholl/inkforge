import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppConfig } from '../../src/config';
import { loadConfig } from '../../src/config';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook, setBookWorldviewDigest } from '../../src/db/repositories/books';
import { saveWorldviewDigestProfile } from '../../src/db/repositories/worldview';
import { createDefaultMockProvider } from '../../src/llm/mock';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';
import { runChapterPipeline } from '../../src/pipeline/chapter';

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

const DIGEST = '【摘要标记】核心冲突推进至第二卷。';

const configOn = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_WDIGEST: 'on' });
const configOff = loadConfig(LEGAL_ENV);
// S1-B 对齐（主审核准）：窄对象覆写 providers.local → 独立加载 + profile.overrides.contextWindow（resolveRole 现读 config.llm）
const configOn8k = (() => {
  const c = loadConfig({ ...LEGAL_ENV, INKFORGE_REFACTOR_L1_WDIGEST: 'on' });
  c.llm.profiles[0].overrides = { ...(c.llm.profiles[0].overrides ?? {}), contextWindow: 8192 };
  return c as AppConfig;
})();

interface CapturedCall {
  step: string;
  system: string;
  user: string;
  maxOutputTokens?: number;
}

/** 沿 chapter.test.ts:18-29 capturing 同款，追加记录 maxOutputTokens（预算联动取证用）。 */
function capturing(inner: LlmProvider): { calls: CapturedCall[]; provider: LlmProvider } {
  const calls: CapturedCall[] = [];
  return {
    calls,
    provider: {
      complete: async (req: CompletionRequest) => {
        calls.push({
          step: String((req.meta as { step?: string } | undefined)?.step ?? ''),
          system: req.system ?? '',
          user: req.user ?? '',
          maxOutputTokens: req.maxOutputTokens,
        });
        return inner.complete(req);
      },
    },
  };
}

/** description 钉 21000 字：头标记在前 100 字内，深标记在 >3000 处。 */
function makeDescription(): string {
  const head = '【描述头标记】';
  const deep = '【描述深标记】';
  const mid = '修'.repeat(12000);
  const tail = '界'.repeat(21000 - head.length - deep.length - mid.length);
  return head + mid + deep + tail;
}

let db: Database;
let dir: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-wdigest-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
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

/** 书 fixture：description + 1 章裸 SQL（沿 chapter.test.ts:46-58），可选种入 fresh 摘要档案并绑定。 */
function seedBook(description: string, bindDigest: boolean): string {
  const bookId = createBook(db, { title: 'WDIGEST 测试书', description }).id;
  db.prepare(
    'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(
    `wd-ch-${bookId}`,
    bookId,
    1,
    '第1章',
    JSON.stringify({ goal: '推进到第1章', beats: [], mustHaveBeats: [], bannedTopics: [] }),
    500,
    new Date().toISOString(),
  );
  if (bindDigest) {
    const { id } = saveWorldviewDigestProfile(db, {
      name: '摘要A',
      sourceHash: createHash('sha256').update(description).digest('hex'),
      digest: DIGEST,
    });
    setBookWorldviewDigest(db, bookId, id);
  }
  return bookId;
}

/** runs 种入沿 chapter.test.ts:74-83 freshRun；max_rounds=1 锁定单轮避免 mock QC 抖动。 */
function freshRun(bookId: string): string {
  const id = `wd-run-${Math.random().toString(36).slice(2)}`;
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, 1, ?)").run(
    id,
    bookId,
    JSON.stringify({ from: 1, to: 1 }),
    new Date().toISOString(),
  );
  return id;
}

async function runWith(config: AppConfig, description: string, bindDigest: boolean): Promise<CapturedCall> {
  const bookId = seedBook(description, bindDigest);
  const runId = freshRun(bookId);
  const cap = capturing(createDefaultMockProvider());
  await runChapterPipeline(
    { db, provider: cap.provider, config, emit: () => {} },
    { runId, bookId, chapterNo: 1 },
  );
  const draft = cap.calls.find((c) => c.step === 'draft');
  if (!draft) throw new Error('draft call not captured');
  return draft;
}

describe('WDIGEST 管线切换（flag on 摘要注入 / 失效与8k回落 / off 零变更）', () => {
  it('flag on + 绑定且 fresh：worldview 槽注入摘要且 3000 预算截断生效', async () => {
    const draft = await runWith(configOn, makeDescription(), true);
    expect(draft.system).toContain('【摘要标记】');
    expect(draft.system).not.toContain('【描述头标记】');
    // 回落路径下 20000 预算可见深标记；摘要路径整段 description 不入场=预算切换生效反证
    expect(draft.user).not.toContain('【描述深标记】');
  });

  it('flag on + description 已编辑（失效）：回落 description', async () => {
    const description = makeDescription();
    const bookId = seedBook(description, true);
    // 追加尾段使 sha256 与档案 sourceHash 不再相等（读时失效检测）
    db.prepare('UPDATE books SET description = ? WHERE id = ?').run(description + '【编辑追加】', bookId);
    const runId = freshRun(bookId);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline(
      { db, provider: cap.provider, config: configOn, emit: () => {} },
      { runId, bookId, chapterNo: 1 },
    );
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.system).toContain('【描述头标记】');
    expect(draft.system).not.toContain('【摘要标记】');
  });

  it('flag on + 未绑定：回落 description', async () => {
    const draft = await runWith(configOn, makeDescription(), false);
    expect(draft.system).toContain('【描述头标记】');
    expect(draft.system).not.toContain('【摘要标记】');
  });

  it('flag on + 8k 机（contextWindow=8192）：零效果等价 off', async () => {
    const draft = await runWith(configOn8k, makeDescription(), true);
    expect(draft.system).toContain('【描述头标记】');
    expect(draft.system).not.toContain('【摘要标记】');
  });

  it('flag off + 绑定且 fresh：零变更（既有行为逐字节）', async () => {
    const draft = await runWith(configOff, makeDescription(), true);
    expect(draft.system).toContain('【描述头标记】');
    expect(draft.system).not.toContain('【摘要标记】');
  });
});
