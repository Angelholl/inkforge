import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook } from '../../src/db/repositories/books';
import { upsertBlueprint, listVersions } from '../../src/db/repositories/chapters';
import { listSteps } from '../../src/db/repositories/runs';
import { runChapterPipeline, type PipelineRole } from '../../src/pipeline/chapter';
import { createMockProvider } from '../../src/llm/mock';
import { pseudoDraft } from '../quality/fixtures';
import type { ChapterBlueprint } from '@inkforge/shared';
import type { CompletionRequest } from '../../src/llm/types';
import type { MockScript } from '../../src/llm/mock';

process.env.INKFORGE_TEST_NO_MAIN = '1'; // worker/main 仅作 buildRoleProviders 模块导入（禁启动 main 循环）

const BP: ChapterBlueprint = { goal: 'g', beats: [], mustHaveBeats: [], bannedTopics: [] };
const config = loadConfig({ STRATA_BASE_URL: 'http://x', STRATA_API_KEY: 'k', STRATA_MODEL: 'm' });
const CLOUD_ENV = {
  STRATA_BASE_URL: 'http://x',
  STRATA_API_KEY: 'k',
  STRATA_MODEL: 'm',
  INKFORGE_CLOUD_BASE_URL: 'http://cloud.local',
  INKFORGE_CLOUD_API_KEY: 'ck',
  INKFORGE_CLOUD_MODEL: 'cloud-m',
};

/** 全步 mock 脚本（draft/qc/rewrite/summary 全覆盖，qc OVERALL 9 ≥ 8 → 不触发 rewrite）。 */
const ALL_STEP_SCRIPT: MockScript = {
  draft: { textFn: (m) => `【章${m.chapterNo}L】本地稿。` + pseudoDraft(479, 'cap') },
  qc: { text: 'OVERALL: 9' },
  rewrite: { textFn: (m) => `【章${m.chapterNo}R】改写稿。` + pseudoDraft(479, 'cap') },
  summarize: { text: 'SUMMARY: 路由验证。' },
};

/** 按角色构造带请求捕获的 mock provider（S0-C 注入语义验证用）。 */
function capturingRoleMocks(): { providers: Record<PipelineRole, import('../../src/llm/types').LlmProvider>; capture: Record<PipelineRole, CompletionRequest[]> } {
  const capture = {} as Record<PipelineRole, CompletionRequest[]>;
  const providers = {} as Record<PipelineRole, import('../../src/llm/types').LlmProvider>;
  for (const role of ['drafter', 'qc', 'rewriter', 'summarizer'] as const) {
    const seen: CompletionRequest[] = [];
    capture[role] = seen;
    const base = createMockProvider(ALL_STEP_SCRIPT);
    providers[role] = { complete: async (req) => { seen.push(req); return base.complete(req); } };
  }
  return { providers, capture };
}

async function insertRun(): Promise<string> {
  db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)").run(
    `run-route-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: 1, to: 1 }),
    new Date().toISOString(),
  );
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC LIMIT 1').get() as { id: string }).id;
}

function draftVersionParams(runId: string): Record<string, unknown> {
  const chId = (db.prepare('SELECT id FROM chapters WHERE book_id=? AND chapter_no=1').get(bookId) as { id: string }).id;
  // listVersions DESC（新版本在前）；按 runId 过滤取本次 run 的 draft 版本
  const draftVersion = listVersions(db, chId).find((v) => v.kind === 'draft' && v.runId === runId)!;
  return draftVersion.params as Record<string, unknown>;
}

let db: Database;
let dir: string;
let bookId: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-route-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '路由 e2e 书' }).id;
  upsertBlueprint(db, { bookId, chapterNo: 1, title: '章一', blueprint: BP, targetChars: 500 });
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

describe('routing e2e（双 mock 分账）', () => {
  it('qc 步 usageProvider=cloud、draft 版本 provider=local', async () => {
    const run = (db
      .prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)")
      .run(`run-route-${Math.random().toString(36).slice(2)}`, bookId, JSON.stringify({ from: 1, to: 1 }), new Date().toISOString()),
    void 0);
    void run;
    const runId = (db.prepare('SELECT id FROM runs ORDER BY created_at DESC LIMIT 1').get() as { id: string }).id;

    const localDraft = createMockProvider({ draft: { textFn: (m) => `【章${m.chapterNo}L】本地稿。` + pseudoDraft(479, 'cap') } });
    const cloudQc = createMockProvider({ qc: { text: 'OVERALL: 9' } });
    await runChapterPipeline(
      {
        db,
        provider: localDraft, // 兜底（rewriter/summarizer 落本地）
        providers: {
          drafter: localDraft,
          qc: cloudQc,
          rewriter: localDraft,
          summarizer: createMockProvider({ summarize: { text: 'SUMMARY: 路由验证。' } }),
          labels: { drafter: 'local', qc: 'cloud', rewriter: 'local', summarizer: 'local' },
        },
        config,
        emit: () => {},
      },
      { runId, bookId, chapterNo: 1 },
    );
    const qcStep = listSteps(db, runId).find((s) => s.step === 'qc')!;
    expect((qcStep.outputJson as { usageProvider?: string }).usageProvider).toBe('cloud');
    const draftVersion = listVersions(db, (db.prepare('SELECT id FROM chapters WHERE book_id=? AND chapter_no=1').get(bookId) as { id: string }).id).find(
      (v) => v.kind === 'draft',
    )!;
    expect((draftVersion.params as { provider?: string }).provider).toBe('local');
  }, 30000);

  it('S0-C 用例1（bug②）：drafter 绑第二 profile + buildRoleProviders 注入 → draft 走绑定 profile 且版本 params.provider 含其 profileId（label 新形态）', async () => {
    const { buildRoleProviders } = await import('../../src/worker/main');
    const cloudConfig = loadConfigWithRoleBinding(CLOUD_ENV, 'drafter', {});
    const runId = await insertRun();
    // worker main.ts 同式构造：经 helper 钉死注入语义
    const providers = await buildRoleProviders(cloudConfig, () => createMockProvider(ALL_STEP_SCRIPT));
    expect(providers.labels?.drafter).toBe('p-cloud:cloud-m'); // S1-B label=`${profileId}:${model}`，分账意图=绑定 profile 实走
    expect(providers.labels?.qc).toBe('p-local:iq3_xxs');
    await runChapterPipeline(
      { db, provider: providers.drafter, providers, config: cloudConfig, emit: () => {} },
      { runId, bookId, chapterNo: 1 },
    );
    expect(draftVersionParams(runId).provider).toBe('p-cloud:cloud-m');
  }, 30000);

  it('S0-C 用例3（bug③）：drafter 绑第二 profile overrides.contextWindow 8000 → draft 装配预算按角色解析（8k 档 totalBudget 收紧）', async () => {
    const { buildRoleProviders } = await import('../../src/worker/main');
    const book8k = createBook(db, { title: '路由8k书', description: '设'.repeat(9000) }); // worldview 槽 9000 字：8k 档必截断
    upsertBlueprint(db, { bookId: book8k.id, chapterNo: 1, title: '章一', blueprint: BP, targetChars: 500 });
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)").run(
      'run-route-8k', book8k.id, JSON.stringify({ from: 1, to: 1 }), new Date().toISOString(),
    );
    const runId = (db.prepare('SELECT id FROM runs ORDER BY created_at DESC LIMIT 1').get() as { id: string }).id;
    const cloudConfig = loadConfigWithRoleBinding(CLOUD_ENV, 'drafter', { contextWindow: 8000, maxOutput: 1000 }); // totalBudget = 8000-1000-500 = 6500，避免负预算混因
    const { providers, capture } = capturingRoleMocks();
    const injected = await buildRoleProviders(cloudConfig, (role) => providers[role]);
    await runChapterPipeline(
      { db, provider: injected.drafter, providers: injected, config: cloudConfig, emit: () => {} },
      { runId, bookId: book8k.id, chapterNo: 1 },
    );
    // pickBudgetProfile(drafterCap.contextWindow)=draft8k（:311/:329/:366/:465 门控按角色档）+ totalBudget=6500；
    // worldview 槽 stable 9400 字 > 6500 → assembler 收缩循环清空全部 volatile 槽 → user 为空；
    // 旧行为（按 local 524288，totalBudget 507596）volatile（blueprint+task 等）全保留 → user 非空（红）
    const draftReqs = capture.drafter.filter((r) => r.meta.step === 'draft');
    expect(draftReqs.length).toBeGreaterThan(0);
    expect(draftReqs[0].user).toBe('');
  }, 30000);

  it('S0-C 用例6（labels 向后兼容）：deps.providers 缺席 → draft 版本 params.provider=local', async () => {
    const runId = await insertRun();
    const localAll = createMockProvider(ALL_STEP_SCRIPT);
    await runChapterPipeline(
      { db, provider: localAll, config, emit: () => {} }, // 无 providers 字段（既有测试同形）
      { runId, bookId, chapterNo: 1 },
    );
    expect(draftVersionParams(runId).provider).toBe('local');
  }, 30000);
});

// S1-B（主审核准写集扩容）：INKFORGE_ROLE_* env 路由已退役（resolveRole 只读 config.llm），
// 注入手段改为自写 providers 文件：第二 profile + roles.overrides 绑角色（resolve.test.ts 先例同构）。
function loadConfigWithRoleBinding(env: NodeJS.ProcessEnv, role: string, overrides: { contextWindow?: number; maxOutput?: number }): ReturnType<typeof loadConfig> {
  const savedC = process.env.INKFORGE_CONFIG_FILE;
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-s0c-align-'));
  process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
  process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
  writeProvidersFileAtomic({
    schemaVersion: 1,
    configVersion: 1,
    profiles: [
      { id: 'p-local', label: '本地', protocol: 'anthropic', baseUrl: 'http://127.0.0.1:47831/v1', keyRef: 'strata', model: 'iq3_xxs' },
      { id: 'p-cloud', label: '云端', protocol: 'anthropic', baseUrl: 'http://cloud.local', keyRef: 'ck', model: 'cloud-m', overrides },
    ],
    roles: { defaultProfileId: 'p-local', overrides: { [role]: { profileId: 'p-cloud' } } as ProvidersFile['roles']['overrides'] },
  });
  const cfg = loadConfig(env);
  if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
  else process.env.INKFORGE_CONFIG_FILE = savedC;
  if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
  else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* ignore */
  }
  return cfg;
}
