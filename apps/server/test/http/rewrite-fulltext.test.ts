import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createMockProvider } from '../../src/llm/mock';
import { writeProvidersFileAtomic, type ProvidersFile } from '../../src/llm/providers-file';
import { openDb, type Database } from '../../src/db/open';
import { appendChapterVersion, getChapter, setCurrentVersion } from '../../src/db/repositories/chapters';
import type { CompletionRequest } from '../../src/llm/types';

// DEC-2026-1120-01：全文改写开关 + 8000 字硬门 + 指令截断修复（F2）回归
// S4-G（DEC-2026-1206-04）：rewrite-selection 双协议分派回归——本地 fixture 按 /messages 与 /chat/completions 分形响应并分别计数
let dir: string;
let db: Database;
let app: Awaited<ReturnType<typeof buildApp>>;
let bookId: string;
let calls: CompletionRequest[];
let vidNormal: string;
let vidLong: string;
let vidEmpty: string;

const NORMAL_CONTENT = '夜雨初歇。山道泥泞。'.repeat(30); // ~600 字
const REWRITE_OUTPUT = '改写后的全文正文。';
const BASE = { STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs' };

// ---- 双协议 fixture（routing.test.ts 先例）：按路径分形响应，记录命中路径/请求体/Bearer 头 ----
let fixtureServer: http.Server | undefined;
const fixtureHits: Array<{ path: string; authorization?: string }> = [];
let bearerSeen = false;
const fixturePort = (): number => (fixtureServer!.address() as { port: number }).port;
const resetFixtureHits = (): void => {
  fixtureHits.length = 0;
  bearerSeen = false;
};
const fixturePaths = (): string[] => fixtureHits.map((h) => h.path);

function startFixture(): Promise<void> {
  if (fixtureServer) return Promise.resolve();
  return new Promise((resolve) => {
    fixtureServer = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('data', () => {});
      req.on('end', () => {
        fixtureHits.push({ path: req.url ?? '', authorization: req.headers.authorization });
        if (req.headers.authorization?.startsWith('Bearer ')) bearerSeen = true;
        let system = '';
        let user = '';
        try {
          const body = JSON.parse(raw) as { system?: string; messages?: Array<{ role: string; content: unknown }> };
          const msgs = body.messages ?? [];
          system = body.system ?? String(msgs.find((m) => m.role === 'system')?.content ?? '');
          user = String(msgs.find((m) => m.role === 'user')?.content ?? '');
        } catch {
          /* 无法解析时不记 prompt */
        }
        calls.push({ system, user, temperature: 0.7, topP: 0.9, maxOutputTokens: 512, timeoutMs: 10000, meta: { step: 'rewrite', chapterNo: 1 } });
        res.setHeader('content-type', 'application/json');
        if (req.url?.endsWith('/chat/completions')) {
          res.end(
            JSON.stringify({
              id: 'chatcmpl_1',
              object: 'chat.completion',
              model: 'gpt-test',
              choices: [{ index: 0, message: { role: 'assistant', content: REWRITE_OUTPUT }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
            }),
          );
        } else {
          res.end(
            JSON.stringify({
              id: 'msg_1',
              type: 'message',
              role: 'assistant',
              content: [{ type: 'text', text: REWRITE_OUTPUT }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 12, output_tokens: 3 },
            }),
          );
        }
      });
    });
    fixtureServer.listen(0, '127.0.0.1', () => resolve());
  });
}

/** providers 文件 fixture：单 profile 指向本地 fixture 端点（测毕文件随 dir 清理）。 */
function loadConfigWithProfile(protocol: 'anthropic' | 'openai', model: string) {
  const profileId = `p-${protocol}`;
  const file: Omit<ProvidersFile, 'schemaVersion' | 'configVersion'> = {
    profiles: [{ id: profileId, label: protocol, protocol, baseUrl: `http://127.0.0.1:${fixturePort()}/v1`, keyRef: 'sk-test', model }],
    roles: { defaultProfileId: profileId },
  };
  const providersFile = path.join(dir, `providers-${protocol}-${Math.random().toString(36).slice(2)}.json`);
  writeProvidersFileAtomic({ ...file, schemaVersion: 1, configVersion: 1 }, providersFile);
  const savedP = process.env.INKFORGE_PROVIDERS_FILE; // providersFilePath() 读 process.env（routing.test 先例）
  process.env.INKFORGE_PROVIDERS_FILE = providersFile;
  try {
    return loadConfig({ ...BASE, INKFORGE_DATA_DIR: dir });
  } finally {
    if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  }
}

/** 双协议分派用例独立 app（db 复用主 fixture 库；provider 桩仅为满足 buildApp 签名，分派修后端点不经它）。 */
async function buildDispatchApp(protocol: 'anthropic' | 'openai') {
  const config = loadConfigWithProfile(protocol, protocol === 'openai' ? 'gpt-test' : 'claude-test');
  return buildApp({ config, provider: createMockProvider({}), db, inlineQueue: true });
}

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-rewrite-fulltext-'));
  await startFixture();
  const config = loadConfigWithProfile('anthropic', 'claude-test');
  db = openDb(path.join(config.dataDir, 'inkforge.db'));
  calls = [];
  app = await buildApp({ config, provider: createMockProvider({}), db, inlineQueue: true });
  const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '全文改写测书', description: '修真。' } });
  bookId = (created.json() as { id: string }).id;
  db.prepare(
    'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
  ).run('pfull1', bookId, 1, '第1章', JSON.stringify({ goal: '第1章目标', beats: [], mustHaveBeats: [], bannedTopics: [] }), 500, new Date().toISOString());
  const ch = getChapter(db, bookId, 1)!;
  const vNormal = appendChapterVersion(db, { chapterId: ch.id, kind: 'draft', content: NORMAL_CONTENT });
  setCurrentVersion(db, ch.id, vNormal.id);
  vidNormal = vNormal.id;
  vidLong = appendChapterVersion(db, { chapterId: ch.id, kind: 'draft', content: '夜'.repeat(8001) }).id; // 超门版本
  vidEmpty = appendChapterVersion(db, { chapterId: ch.id, kind: 'draft', content: '' }).id; // 空正文版本
});

afterAll(async () => {
  await app.close();
  if (fixtureServer) await new Promise<void>((resolve) => fixtureServer!.close(() => resolve()));
  try {
    db.close();
  } catch {
    /* ignore */
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    /* Windows 锁瞬态 */
  }
});

describe('全文改写（DEC-2026-1120-01）', () => {
  it('全文模式：201 revised、params.fullText=true 无 selection、parentVersionId 指原版本、current 不动、prompt 含完整指令与全文正文', async () => {
    const before = getChapter(db, bookId, 1)!.currentVersionId;
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { instruction: '统一全文用词并去掉套话' } });
    expect(r.statusCode).toBe(201);
    const body = r.json() as { id: string; kind: string; parentVersionId: string; params: Record<string, unknown> };
    expect(body.kind).toBe('revised');
    expect(body.params.fullText).toBe(true);
    expect('selection' in body.params).toBe(false);
    expect(body.params.selectionRewrite).toBe(true);
    expect(body.parentVersionId).toBe(vidNormal);
    expect(getChapter(db, bookId, 1)!.currentVersionId).toBe(before);

    const req = calls[calls.length - 1];
    expect(req.user).toContain('【指令】统一全文用词并去掉套话');
    expect(req.user).toContain('夜雨初歇');
  });

  it('全文超 8000 字 → 400 fulltext-too-long，且未发起模型调用', async () => {
    const countBefore = calls.length;
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidLong}/rewrite-selection`, payload: { instruction: '润色全文' } });
    expect(r.statusCode).toBe(400);
    const body = r.json() as { error: string; reason: string };
    expect(body.reason).toBe('fulltext-too-long');
    expect(body.error).toContain('8000');
    expect(calls.length).toBe(countBefore);
  });

  it('全文空正文 → 400 当前版本无正文', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidEmpty}/rewrite-selection`, payload: { instruction: '润色全文' } });
    expect(r.statusCode).toBe(400);
    expect((r.json() as { error: string }).error).toBe('当前版本无正文');
  });

  it('selection 模式回归：201 且 params.selection 在场', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { selection: '一小段文字', instruction: '压缩它' } });
    expect(r.statusCode).toBe(201);
    const body = r.json() as { params: Record<string, unknown> };
    expect(body.params.selection).toBe('一小段文字');
    expect(body.params.fullText).toBeUndefined();
  });

  it('长选段（>500 字符）指令不被 task 槽截断（F2 回归钉死）', async () => {
    const longSelection = '甲'.repeat(600);
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { selection: longSelection, instruction: '压缩到三分之一' } });
    expect(r.statusCode).toBe(201);
    const req = calls[calls.length - 1];
    expect(req.user).toContain('【指令】压缩到三分之一');
    expect(req.user).toContain(longSelection);
  });

  it('缺 instruction → 400', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { selection: '一小段文字' } });
    expect(r.statusCode).toBe(400);
  });
});

describe('rewrite-selection 双协议分派（S4-G DEC-2026-1206-04）', () => {
  // 用例 1（卡面）：default profile=openai → 请求落 fixture /chat/completions（Bearer 头），/messages 零请求
  it('default profile=openai → fixture 收 /chat/completions（Bearer 头），/messages 零请求', async () => {
    const appO = await buildDispatchApp('openai');
    resetFixtureHits();
    const r = await appO.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { instruction: '统一全文用词并去掉套话' } });
    expect(r.statusCode).toBe(201);
    const paths = fixturePaths();
    expect(paths.length).toBeGreaterThanOrEqual(1);
    expect(paths.every((p) => p.endsWith('/chat/completions'))).toBe(true);
    expect(paths.filter((p) => p.endsWith('/messages'))).toHaveLength(0);
    expect(bearerSeen).toBe(true);
    await appO.close();
  });

  // 用例 2（卡面零漂移哨兵）：default profile=anthropic → 仍 /messages（零 /chat/completions）
  it('default profile=anthropic → 仍 /messages', async () => {
    const appA = await buildDispatchApp('anthropic');
    resetFixtureHits();
    const r = await appA.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { instruction: '统一全文用词并去掉套话' } });
    expect(r.statusCode).toBe(201);
    const paths = fixturePaths();
    expect(paths.length).toBeGreaterThanOrEqual(1);
    expect(paths.every((p) => p.endsWith('/messages'))).toBe(true);
    expect(paths.filter((p) => p.endsWith('/chat/completions'))).toHaveLength(0);
    await appA.close();
  });

  // 用例 3（卡面）：openai 返回文本 → 201 新版本 kind 'revised'、usage 入 params
  it('openai 返回文本 → 201 kind revised、usage 入 params', async () => {
    const appO = await buildDispatchApp('openai');
    resetFixtureHits();
    const r = await appO.inject({ method: 'POST', url: `/api/versions/${vidNormal}/rewrite-selection`, payload: { instruction: '统一全文用词并去掉套话' } });
    expect(r.statusCode).toBe(201);
    const body = r.json() as { kind: string; content: string; params: Record<string, unknown> };
    expect(body.kind).toBe('revised');
    expect(body.content).toBe(REWRITE_OUTPUT);
    expect(body.params.usage).toBeTruthy();
    await appO.close();
  });

  // 用例 4（卡面 CLI 对齐哨兵）：createAnthropicProvider(config.providers.local) 仅剩 index.ts 一处
  it('哨兵：createAnthropicProvider(config.providers.local) 全仓仅剩 src/index.ts 一处', () => {
    const srcRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../src');
    const hits: string[] = [];
    const walk = (d: string): void => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (e.name.endsWith('.ts') && fs.readFileSync(p, 'utf8').includes('createAnthropicProvider(config.providers.local)')) hits.push(p);
      }
    };
    walk(srcRoot);
    expect(hits).toHaveLength(1);
    expect(hits[0].replace(/\\/g, '/')).toContain('src/index.ts');
  });
  // 用例 5（卡面）：style/backfill 既有 mock 测试保持绿——由既有 mock 测试套件覆盖（专用桩保留，无新断言）。
});
