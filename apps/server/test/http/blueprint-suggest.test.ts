import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb } from '../../src/db/open';
import { createDefaultMockProvider, createMockProvider, type MockScript } from '../../src/llm/mock';
import { upsertBlueprint } from '../../src/db/repositories/chapters';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// 行文样：GOAL/BEATS/HOOK 协议（parseBlueprint 兼容；mustHaveBeats 恒 []——确定性叠加不靠模型）
const BLUEPRINT_TEXT = `GOAL: 主角与房东初次正面撞接
BEATS:
- 门口对峙
- 借口周旋
HOOK: 门内传来第二个人声`;

const TREE = {
  volumes: [
    {
      title: '卷一', body: '', seq: 1,
      stages: [{ title: '开局', body: '', seq: 1, cards: [{ title: '第一夜', body: 'H（撞见场：房东×阿美）', seq: 1, chapterFrom: 1, chapterTo: 2 }] }],
    },
  ],
};

describe('blueprint-suggest 大纲卡注入与确定性叠加（DEC-2026-1120-10）', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let bookId: string;
  const plannerCalls: CompletionRequest[] = [];

  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-suggest-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerInner = createMockProvider({ summarize: { text: BLUEPRINT_TEXT } });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return plannerInner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    // 书籍简介 300 字：task 内容（协议行 ~210 + 简介 300 + 尾部两行）≈570 字 > 旧 300 预算，用于钉 800 预算断言
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '蓝图卡测书', description: '介'.repeat(300) } });
    bookId = (created.json() as { id: string }).id;
    const put = await app.inject({ method: 'PUT', url: `/api/books/${bookId}/outline-tree`, payload: { tree: TREE } });
    expect(put.statusCode).toBe(200);
  });

  afterAll(async () => { await app.close(); });

  it('命中章：task 侧注入【本章大纲卡】+ 响应蓝图确定性带落地格 mustHaveBeats（含 grade）', async () => {
    const sug = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(sug.statusCode).toBe(200);
    const plannerReq = plannerCalls[plannerCalls.length - 1];
    expect(plannerReq.user).toContain('【本章大纲卡】');
    expect(plannerReq.user).toContain('第1-2章 第一夜：H（撞见场：房东×阿美）');
    const bp = (sug.json() as { blueprint: { mustHaveBeats: Array<{ text: string; keywords: string[]; grade?: string }> } }).blueprint;
    expect(bp.mustHaveBeats).toEqual([{ text: 'H（撞见场：房东×阿美）', keywords: ['撞见场', '房东', '阿美'], grade: 'H' }]);
  });

  it('未命中章（chapterNo=9）：不注入大纲卡槽、不叠加 mustHaveBeats', async () => {
    const sug = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 9 } });
    expect(sug.statusCode).toBe(200);
    const plannerReq = plannerCalls[plannerCalls.length - 1];
    expect(plannerReq.user).not.toContain('【本章大纲卡】');
    expect((sug.json() as { blueprint: { mustHaveBeats: unknown[] } }).blueprint.mustHaveBeats).toEqual([]);
  });

  it('task 预算 800：renderBlueprintTask 尾部（连续性摘要行）不再被截断', async () => {
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 2 } });
    const req = plannerCalls[plannerCalls.length - 1];
    // R-F3-3 随迁（DEC-2026-1125-03）：task 不再含【书籍简介】行，世界观走独立槽；协议尾部行存活=本用例主断言
    expect(req.user).toContain('【连续性摘要】（无）');
    expect(req.user).not.toContain('【书籍简介】');
  });

  it('seed schema：畸形 seed→400，合法 seed 透传不炸（FB-F4-1，DEC-2026-1125-03）', async () => {
    const bad = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1, seed: { beats: 'x' } } });
    expect(bad.statusCode).toBe(400);
    const good = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1, seed: { goal: '', beats: ['手写节拍甲'], mustHaveBeats: [{ text: '手写硬要求乙', keywords: ['甲'] }] } } });
    expect(good.statusCode).toBe(200);
    // F4-1 阶段：合法 seed 已进 handler（合并纯函数 FB-F4-2 接入后此断言随 R-F4-2 扩展）
    expect((good.json() as { blueprint: { beats: string[] } }).blueprint.beats.length).toBeGreaterThan(0);
  });

  it('planner worldview 独立槽 2000 字 + 超截断 warning（R-F3-1，DEC-2026-1125-03）', async () => {
    const longDesc = '甲'.repeat(1900) + '前段存活标' + '乙'.repeat(594) + '尾部牺牲标'; // 2504 字 > 2000 预算；存活标整体在预算内、尾标在截断线外
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '世界观槽测书', description: longDesc } });
    expect(created.statusCode).toBe(201);
    const newBookId = (created.json() as { id: string }).id;
    const sug = await app.inject({ method: 'POST', url: `/api/books/${newBookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(sug.statusCode).toBe(200);
    const req = plannerCalls[plannerCalls.length - 1];
    // worldview=stable 槽 → assembleContext 拼 system（KV cache 前缀）；预算内标记存活、截断线外牺牲
    expect(req.system).toContain('前段存活标');
    expect(req.system).not.toContain('尾部牺牲标');
    expect((sug.json() as { warnings?: string[] }).warnings).toContain('书籍简介超 2000 字，planner 世界观槽已按 head 截断');
  });

  it('BR：draftText 进 schema 且注入 planner user；空串 400（D4）', async () => {
    const prose = '主角夜探旧宅，发现密室';
    const sug = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1, draftText: prose } });
    expect(sug.statusCode).toBe(200);
    const plannerReq = plannerCalls[plannerCalls.length - 1];
    expect(plannerReq.user).toContain('【散文草稿】');
    expect(plannerReq.user).toContain(prose);
    // 空串被 zod min(1) 兜住 → 400，禁 500
    const bad = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1, draftText: '' } });
    expect(bad.statusCode).toBe(400);
  });

  it('BR：draftText 超 3000 head 截断 + warning 可观测', async () => {
    // 3030 字 > 3000 预算；加上 65 字前缀后头标落在 2965（预算内存活）、尾标落在 3090（截断线外牺牲）
    const longDraft = '甲'.repeat(2900) + '头部存活标' + '乙'.repeat(120) + '尾部牺牲标';
    const sug = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1, draftText: longDraft } });
    expect(sug.statusCode).toBe(200);
    const plannerReq = plannerCalls[plannerCalls.length - 1];
    expect(plannerReq.user).toContain('头部存活标');
    expect(plannerReq.user).not.toContain('尾部牺牲标');
    expect((sug.json() as { warnings?: string[] }).warnings).toContain('散文草稿超 3000 字，planner 草稿槽已按 head 截断');
  });
});

describe('PUT blueprint 保存保留既有 mustHaveBeats（DEC-2026-1120-10 防洗掉）', () => {
  let app2: Awaited<ReturnType<typeof buildApp>>;
  let bookId2: string;

  beforeAll(async () => {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-put-'));
    const config2 = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir2, 'srv'),
    });
    const db2 = openDb(path.join(config2.dataDir, 'inkforge.db'));
    app2 = await buildApp({ config: config2, provider: createDefaultMockProvider(), db: db2, inlineQueue: true });
    const created = await app2.inject({ method: 'POST', url: '/api/books', payload: { title: '蓝图保留测书' } });
    bookId2 = (created.json() as { id: string }).id;
    upsertBlueprint(db2, {
      bookId: bookId2,
      chapterNo: 1,
      title: '第1章',
      blueprint: { goal: 'g', beats: [], mustHaveBeats: [{ text: 'X（场景一）', keywords: ['场景一'], grade: 'H' }], bannedTopics: [] },
    });
  });

  afterAll(async () => { await app2.close(); });

  const savedBeats = async (): Promise<Array<{ text: string; keywords: string[]; grade?: string }>> => {
    const book = (await app2.inject({ method: 'GET', url: `/api/books/${bookId2}` })).json() as {
      chapters: Array<{ blueprint: { mustHaveBeats: Array<{ text: string; keywords: string[]; grade?: string }> } }>;
    };
    return book.chapters[0].blueprint.mustHaveBeats;
  };

  it('建议缺 mustHaveBeats → 预填（含 grade）保留', async () => {
    const put = await app2.inject({
      method: 'PUT',
      url: `/api/books/${bookId2}/chapters/1/blueprint`,
      payload: { title: '第1章', blueprint: { goal: 'g2', beats: ['b'], mustHaveBeats: [], bannedTopics: [] } },
    });
    expect(put.statusCode).toBe(200);
    expect(await savedBeats()).toEqual([{ text: 'X（场景一）', keywords: ['场景一'], grade: 'H' }]);
  });

  it('建议带新增条目 → 并集；重复 text（trim 变体）不重且预填 grade 存活', async () => {
    const put = await app2.inject({
      method: 'PUT',
      url: `/api/books/${bookId2}/chapters/1/blueprint`,
      payload: {
        title: '第1章',
        blueprint: {
          goal: 'g3',
          beats: [],
          mustHaveBeats: [{ text: 'Y（场景二）', keywords: ['场景二'] }, { text: ' X（场景一） ', keywords: ['场景一'] }],
          bannedTopics: [],
        },
      },
    });
    expect(put.statusCode).toBe(200);
    expect(await savedBeats()).toEqual([
      { text: 'X（场景一）', keywords: ['场景一'], grade: 'H' },
      { text: 'Y（场景二）', keywords: ['场景二'] },
    ]);
  });
});

describe('planner LANDING 落地格槽（DEC-2026-1122-01）', () => {
  type Harness = {
    app: Awaited<ReturnType<typeof buildApp>>;
    bookId: string;
    plannerCalls: CompletionRequest[];
  };
  let h: Harness;

  afterEach(async () => { await h?.app.close(); });

  const makeHarness = async (summarize: MockScript['summarize']): Promise<Harness> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-landing-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerCalls: CompletionRequest[] = [];
    const inner = createMockProvider({ summarize });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return inner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'LANDING 测书' } });
    const bookId = (created.json() as { id: string }).id;
    const put = await app.inject({ method: 'PUT', url: `/api/books/${bookId}/outline-tree`, payload: { tree: TREE } });
    expect(put.statusCode).toBe(200);
    return { app, bookId, plannerCalls };
  };

  const withLanding = (cell: string) => `${BLUEPRINT_TEXT}\nLANDING: ${cell}`;

  it('模型输出合规 LANDING → 与卡并集、text 重复时卡优先', async () => {
    h = await makeHarness({
      sequence: [
        { text: withLanding('H（撞见场：房东×阿美）') },
        { text: withLanding('L（借宿夜：表哥家中）') },
      ],
    });
    const dup = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(dup.statusCode).toBe(200);
    expect((dup.json() as { blueprint: { mustHaveBeats: Array<{ text: string }> } }).blueprint.mustHaveBeats).toEqual([
      { text: 'H（撞见场：房东×阿美）', keywords: ['撞见场', '房东', '阿美'], grade: 'H' },
    ]);
    const union = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(union.statusCode).toBe(200);
    expect((union.json() as { blueprint: { mustHaveBeats: Array<{ text: string }> } }).blueprint.mustHaveBeats).toEqual([
      { text: 'H（撞见场：房东×阿美）', keywords: ['撞见场', '房东', '阿美'], grade: 'H' },
      { text: 'L（借宿夜：表哥家中）', keywords: ['借宿夜', '表哥家中'], grade: 'L' },
    ]);
  });

  it('LANDING 不合格（LANDING: X（场景））→ 重试 1 次后丢弃 + warnings 告知，响应 200', async () => {
    h = await makeHarness({ text: withLanding('X（场景）') });
    const sug = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 9 } });
    expect(sug.statusCode).toBe(200);
    expect(h.plannerCalls.length).toBe(2);
    const body = sug.json() as { blueprint: { mustHaveBeats: unknown[] }; warnings?: string[] };
    expect(body.warnings?.length).toBe(1);
    expect(body.warnings?.[0]).toContain('不合格');
    expect(body.blueprint.mustHaveBeats).toEqual([]);
  });

  it('无卡命中章（chapterNo=9）→ 有 LANDING 期望：mock 无 LANDING → 重试恰 1 次→丢弃+warnings 恰 1 条，响应 200 且 mustHaveBeats 仍 []', async () => {
    h = await makeHarness({ text: BLUEPRINT_TEXT });
    const sug = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 9 } });
    expect(sug.statusCode).toBe(200);
    expect(h.plannerCalls.length).toBe(2);
    const body = sug.json() as { blueprint: { mustHaveBeats: unknown[] }; warnings?: string[] };
    expect(body.warnings?.length).toBe(1);
    expect(body.warnings?.[0]).toContain('未输出 LANDING');
    expect(body.blueprint.mustHaveBeats).toEqual([]);
  });

  it('卡命中章（chapterNo=1）→ 无 LANDING 期望：plannerCalls 恰 1、响应无 warnings 键', async () => {
    h = await makeHarness({ text: BLUEPRINT_TEXT });
    const sug = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(sug.statusCode).toBe(200);
    expect(h.plannerCalls.length).toBe(1);
    const body = sug.json() as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(body, 'warnings')).toBe(false);
    expect((body as { blueprint: { mustHaveBeats: Array<{ text: string }> } }).blueprint.mustHaveBeats).toEqual([
      { text: 'H（撞见场：房东×阿美）', keywords: ['撞见场', '房东', '阿美'], grade: 'H' },
    ]);
  });
});

// F1（DEC-2026-1128-01）：seedText 进 planner 独立槽——夹具全中性自造，不引任何作品原文
const NEUTRAL_BP = `GOAL: 主角夜探旧宅
BEATS:
- 玄关对峙
- 借口周旋
HOOK: 门内传来响动
LANDING: H（玄关场：铜锁，门槛）`;

describe('seedText 注入 planner 独立槽（F1，DEC-2026-1128-01）', () => {
  type Harness = {
    app: Awaited<ReturnType<typeof buildApp>>;
    bookId: string;
    plannerCalls: CompletionRequest[];
  };
  let h: Harness;

  afterEach(async () => { await h?.app.close(); });

  const makeHarness = async (): Promise<Harness> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-seed-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerCalls: CompletionRequest[] = [];
    const inner = createMockProvider({ summarize: { text: NEUTRAL_BP } });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return inner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'seed 注入测书' } });
    const bookId = (created.json() as { id: string }).id;
    return { app, bookId, plannerCalls };
  };

  it('seedText 四栏→planner user 含围栏包裹原文+软化指令；不复用 draftText 槽', async () => {
    h = await makeHarness();
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: {
        chapterNo: 9,
        seedText: {
          goal: '主角夜探旧宅',
          beats: '玄关对峙\n铜锁拨动',
          mustHaveBeats: '[H] 玄关对峙 | 铜锁',
          bannedTopics: '不写鬼怪',
        },
      },
    });
    expect(sug.statusCode).toBe(200);
    expect(h.plannerCalls.length).toBe(1);
    const user = h.plannerCalls[h.plannerCalls.length - 1].user as string;
    for (const token of [
      '—— 用户原文开始 ——', '—— 用户原文结束 ——', '【用户蓝图草稿】',
      '目标：主角夜探旧宅', '场景要点：', '玄关对峙', '铜锁拨动',
      '必含节拍：', '[H] 玄关对峙 | 铜锁', '禁写话题：', '不写鬼怪',
      '覆盖用户场景要点', '可合并相近场景', '新增节拍仅限衔接',
    ]) {
      expect(user).toContain(token);
    }
    expect(user).not.toContain('【散文草稿】');
    expect((sug.json() as { blueprint: { goal: string } }).blueprint.goal).toBe('主角夜探旧宅');
  });

  it('8 条场景长 seed→200、seed 节拍置前、无超限 warning', async () => {
    h = await makeHarness();
    const eight = ['场景要点一', '场景要点二', '场景要点三', '场景要点四', '场景要点五', '场景要点六', '场景要点七', '场景要点八'];
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9, seedText: { goal: '', beats: eight.join('\n'), mustHaveBeats: '', bannedTopics: '' } },
    });
    expect(sug.statusCode).toBe(200);
    expect(h.plannerCalls.length).toBe(1);
    const body = sug.json() as { blueprint: { beats: string[] }; warnings?: string[] };
    expect(body.blueprint.beats.slice(0, 8)).toEqual(eight);
    expect(Object.prototype.hasOwnProperty.call(body, 'warnings')).toBe(false);
    expect(h.plannerCalls[0].user).toContain('场景要点一');
  });

  it('owner 原景复现：整段散文贴 goal 栏→散文原文进注入槽', async () => {
    h = await makeHarness();
    const prose = '主角深夜潜入旧宅阁楼，发现一只上锁的木匣；匣中是一封未寄出的信，落款是早已搬走的邻居；她决定按信中地址寻访，却在门口被拦下。';
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9, seedText: { goal: prose, beats: '', mustHaveBeats: '', bannedTopics: '' } },
    });
    expect(sug.statusCode).toBe(200);
    const user = h.plannerCalls[h.plannerCalls.length - 1].user as string;
    expect(user).toContain(prose);
    expect(user).toContain('用户原文开始');
    expect((sug.json() as { blueprint: { goal: string } }).blueprint.goal).toBe(prose);
  });

  it('seed 超 3000→head 截断可观测+warning', async () => {
    h = await makeHarness();
    const beats = '头部存活标' + '甲'.repeat(3100) + '尾部牺牲标';
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9, seedText: { goal: '', beats, mustHaveBeats: '', bannedTopics: '' } },
    });
    expect(sug.statusCode).toBe(200);
    const body = sug.json() as { warnings?: string[] };
    expect(body.warnings).toContain('蓝图草稿超 3000 字，planner seed 槽已按 head 截断');
    const user = h.plannerCalls[0].user as string;
    expect(user).toContain('头部存活标');
    expect(user).not.toContain('尾部牺牲标');
  });
});
