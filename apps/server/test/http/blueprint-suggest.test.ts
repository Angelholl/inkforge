import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { openDb } from '../../src/db/open';
import { createDefaultMockProvider, createMockProvider, type MockScript } from '../../src/llm/mock';
import { upsertBlueprint } from '../../src/db/repositories/chapters';
import * as booksRepo from '../../src/db/repositories/books';
import * as chaptersRepo from '../../src/db/repositories/chapters';
import * as continuityRepo from '../../src/db/repositories/continuity';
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
    // DEC-2026-1130-01 B 卡基线保护：补建 阿美/房东，使确定性校验门不产未知名 warning（断言零改动）
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '阿美', baseSetting: '{"身份":"主角"}' } });
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '房东', baseSetting: '{"身份":"房东"}' } });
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
    // DEC-2026-1130-01 B 卡基线保护：大纲卡落地格含 阿美/房东，补建两人使其仍无 warning（:248 断言不动）
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '阿美', baseSetting: '{"身份":"主角"}' } });
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '房东', baseSetting: '{"身份":"房东"}' } });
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

  const makeHarness = async (summarize: MockScript['summarize'] = { text: NEUTRAL_BP }): Promise<Harness> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-seed-'));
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
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'seed 注入测书' } });
    const bookId = (created.json() as { id: string }).id;
    // DEC-2026-1130-01 B 卡基线保护：与主/LANDING describe 同口径补建两人（:354 断言不动）
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '阿美', baseSetting: '{"身份":"主角"}' } });
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '房东', baseSetting: '{"身份":"房东"}' } });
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
      '覆盖用户场景要点', '补充推进拍', '禁止输出仅为输入的逐拍改写复述',
    ]) {
      expect(user).toContain(token);
    }
    expect(user).not.toContain('【散文草稿】');
    expect((sug.json() as { blueprint: { goal: string } }).blueprint.goal).toBe('主角夜探旧宅');
  });

  it('draftText 死通道：同发请求被 zod 剥键、仅 seedText 槽生效（DEC-2026-1128-02）', async () => {
    h = await makeHarness();
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: {
        chapterNo: 9,
        draftText: '整篇散文草稿不应被注入',
        seedText: { goal: '一句话目标', beats: '', mustHaveBeats: '', bannedTopics: '' },
      },
    });
    expect(sug.statusCode).toBe(200);
    const user = h.plannerCalls[h.plannerCalls.length - 1].user as string;
    expect(user).toContain('【用户蓝图草稿】');
    expect(user).toContain('一句话目标');
    expect(user).not.toContain('【散文草稿】');
    expect(user).not.toContain('整篇散文草稿不应被注入');
    expect((sug.json() as { blueprint: { goal: string } }).blueprint.goal).toBe('一句话目标');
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

  // 近重复探针（DEC-2026-1130-03）：扩展增量可观测。夹具全中性自造，不引任何作品原文。
  const PROBE_SEED_BEAT = '清晨厨房她借招待客人的话追问昨夜客房动静';
  const PROBE_WARNING = '本轮产出与草稿近重复占比超 70%，扩展增量偏低';
  // parseBlueprint 会把 HOOK 行也并入 beats；① 夹具 HOOK 用同条改写拍，合并后仅剩 seed 拍（占比 1/1）。
  const probeBp = (beat: string, hook = '门内传来响动') => `GOAL: 夜探旧宅\nBEATS:\n- ${beat}\nHOOK: ${hook}\nLANDING: H（玄关场：铜锁，门槛）`;

  it('近重复探针①：全改写稿→合并后占比 1/1>70%，warning 触发（B′ 联动：model 拍被丢弃）', async () => {
    const rewrite = '清晨厨房她借招待客人的话追问昨晚的客房声响';
    h = await makeHarness({ text: probeBp(rewrite, rewrite) });
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9, seedText: { goal: '', beats: PROBE_SEED_BEAT, mustHaveBeats: '', bannedTopics: '' } },
    });
    expect(sug.statusCode).toBe(200);
    const body = sug.json() as { warnings?: string[] };
    expect(body.warnings).toContain(PROBE_WARNING);
  });

  it('近重复探针②：真新增稿（无 ≥8 连续段）→ warning 不出现', async () => {
    h = await makeHarness({ text: probeBp('次日三人餐桌寒暄阿泰宣布离开') });
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9, seedText: { goal: '', beats: PROBE_SEED_BEAT, mustHaveBeats: '', bannedTopics: '' } },
    });
    expect(sug.statusCode).toBe(200);
    const body = sug.json() as { warnings?: string[] };
    expect(body.warnings ?? []).not.toContain(PROBE_WARNING);
  });

  it('近重复探针③：无 seedText→永不出现近重复 warning', async () => {
    h = await makeHarness();
    const sug = await h.app.inject({
      method: 'POST',
      url: `/api/books/${h.bookId}/blueprint-suggest`,
      payload: { chapterNo: 9 },
    });
    expect(sug.statusCode).toBe(200);
    const body = sug.json() as { warnings?: string[] };
    expect(body.warnings ?? []).not.toContain(PROBE_WARNING);
  });
});

describe('planner 注入面扩容（DEC-2026-1130-01 A 卡）', () => {
  type Harness = {
    app: Awaited<ReturnType<typeof buildApp>>;
    bookId: string;
    plannerCalls: CompletionRequest[];
  };
  let h: Harness;

  afterEach(async () => { await h?.app.close(); });

  const makeHarness = async (): Promise<Harness> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-inject-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerCalls: CompletionRequest[] = [];
    const inner = createMockProvider({ summarize: { text: BLUEPRINT_TEXT } });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return inner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });

    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '注入面扩容测书' } });
    expect(created.statusCode).toBe(201);
    const bookId = (created.json() as { id: string }).id;

    const amei = (await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '阿美', baseSetting: '{"身份":"主角"}' } })).json() as { id: string };
    expect(amei.id).toBeTruthy();
    await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '房东', baseSetting: '{"身份":"房东"}' } });
    const passerby = (await app.inject({ method: 'POST', url: `/api/books/${bookId}/characters`, payload: { name: '过客甲' } })).json() as { id: string };
    // 过客甲第 2 章起下线：updateCharacterSchema 不含 offlineFromChapter（卡外 schemas.ts 禁改）→ 走仓储直写
    booksRepo.updateCharacter(db, bookId, passerby.id, { offlineFromChapter: 2 });

    // 第 1..8 章摘要，各含独占标记；写第 9 章时窗口 6 = 第 3..8 章
    for (let n = 1; n <= 8; n++) {
      continuityRepo.upsertChapterSummary(db, { bookId, chapterNo: n, summary: `摘${n}标`, beats: [], openThreads: [] });
    }

    // 第 1 章正文 > 4000：头部标 + 5000 字填充 + 尾部标，keep 'tail' 截掉头部
    chaptersRepo.importOriginalChapters(db, {
      bookId,
      chapters: [{ title: '第1章', content: `头部存活标${'填'.repeat(5000)}尾部存活标` }],
    });

    return { app, bookId, plannerCalls };
  };

  const suggestUser = async (chapterNo: number): Promise<string> => {
    const sug = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo } });
    expect(sug.statusCode).toBe(200);
    return h.plannerCalls[h.plannerCalls.length - 1].user as string;
  };

  it('① prevTail keep tail + 4000 预算：尾部存活、头部被切', async () => {
    h = await makeHarness();
    const user = await suggestUser(2);
    expect(user).toContain('尾部存活标');
    expect(user).not.toContain('头部存活标');
  });

  it('② 人物槽在场 + 离场排除（离场者仅留在 continuity 的已下线行）', async () => {
    h = await makeHarness();
    const user = await suggestUser(2);
    expect(user).toContain('【在册人物】');
    expect(user).toContain('【人物】阿美');
    expect(user).not.toContain('【人物】过客甲');
    expect(user).toContain('[已下线] 过客甲（第2章起退场，不得再登场）');
  });

  it('③ 槽序钉死：人物槽在 prevTail 之前', async () => {
    h = await makeHarness();
    const user = await suggestUser(2);
    expect(user.indexOf('【在册人物】')).toBeLessThan(user.indexOf('尾部存活标'));
  });

  it('④ 摘要窗口 6：8 条摘要取最近 6（第 3..8 章）', async () => {
    h = await makeHarness();
    const user = await suggestUser(9);
    expect(user).toContain('摘3标');
    expect(user).not.toContain('摘2标');
  });

  it('⑤ task 三行指令在场', async () => {
    h = await makeHarness();
    const user = await suggestUser(2);
    expect(user).toContain('【剧情承接】');
    expect(user).toContain('【人物一致】');
    expect(user).toContain('【伏笔节奏】');
  });
});

// DEC-2026-1130-01 B 卡：确定性校验门接线验收。独立 harness——书不建人物、无大纲卡；
// planner mock 必须回完整行协议（GOAL/BEATS/HOOK/LANDING），只回 GOAL 会 parse 502 走不到 gate。
describe('蓝图校验门（DEC-2026-1130-01 B 卡）', () => {
  const GATE_BP = `GOAL: 张三沿铜锁线索潜入阁楼，翻出上锁的木匣与阁楼信件
BEATS:
- 张三撬开铜锁潜入阁楼
- 翻出上锁的木匣与阁楼信件
HOOK: 木匣夹层掉出半张泛黄照片
LANDING: H（阁楼场：张三×木匣）`;

  type Harness = {
    app: Awaited<ReturnType<typeof buildApp>>;
    bookId: string;
  };
  let h: Harness;

  afterEach(async () => { await h?.app.close(); });

  const makeHarness = async (): Promise<Harness> => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-gate-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
    });
    const plannerInner = createMockProvider({ summarize: { text: GATE_BP } });
    const plannerProvider: LlmProvider = {
      async complete(req) { return plannerInner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '蓝图校验门测书' } });
    const bookId = (created.json() as { id: string }).id;
    // 三条未回收伏笔各有 ≥4 字实体短语（上锁的木匣/阁楼信件/铜锁线索）出现在蓝图文本中
    continuityRepo.upsertForeshadowing(db, { bookId, description: '她在阁楼发现一只上锁的木匣', plantedCh: 1 });
    continuityRepo.upsertForeshadowing(db, { bookId, description: '阁楼信件藏着旧宅秘密', plantedCh: 2 });
    continuityRepo.upsertForeshadowing(db, { bookId, description: '铜锁线索指向旧宅暗门', plantedCh: 3 });
    return { app, bookId };
  };

  const suggest = async () => {
    const sug = await h.app.inject({ method: 'POST', url: `/api/books/${h.bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(sug.statusCode).toBe(200);
    return sug.json() as {
      blueprint: { goal: string; mustHaveBeats: Array<{ text: string; keywords: string[]; grade?: string }> };
      warnings?: string[];
    };
  };

  it('① 未知名：warnings 含「蓝图提及 张三 不在人物卡名单」', async () => {
    h = await makeHarness();
    expect((await suggest()).warnings).toContain('蓝图提及 张三 不在人物卡名单');
  });

  it('② 伏笔节奏：warnings 含「蓝图疑似回收 3 条伏笔，超单章 1-2 条节奏」', async () => {
    h = await makeHarness();
    expect((await suggest()).warnings).toContain('蓝图疑似回收 3 条伏笔，超单章 1-2 条节奏');
  });

  it('③ 软门不阻断：goal 与 mustHaveBeats 形态不变，gate 只产 warnings', async () => {
    h = await makeHarness();
    const body = await suggest();
    expect(body.blueprint.goal).toBe('张三沿铜锁线索潜入阁楼，翻出上锁的木匣与阁楼信件');
    expect(body.blueprint.mustHaveBeats).toEqual([
      { text: 'H（阁楼场：张三×木匣）', keywords: ['阁楼场', '张三', '木匣'], grade: 'H' },
    ]);
  });
});

// S0-D（bug③）：planner=cloud 时 suggestBlueprintCore 预算/上限按 resolveRole(config,'planner') 解析。
// maxOutput 两档同值 8192，错位面在 contextWindow（524288 vs 200000）——观察面钉在 routes 装配段源头。
describe('blueprint-suggest planner=cloud 错位面（S0-D）', () => {
  it('maxOutputTokens=8192 且 routes 装配段零 config.providers.local 残留', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-bp-cloud-'));
    const config = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1', STRATA_API_KEY: 'strata', STRATA_MODEL: 'iq3_xxs',
      INKFORGE_DATA_DIR: path.join(dir, 'srv'),
      INKFORGE_ROLE_PLANNER: 'cloud',
      INKFORGE_CLOUD_BASE_URL: 'http://127.0.0.1:9/v1',
      INKFORGE_CLOUD_API_KEY: 'cloud-key',
      INKFORGE_CLOUD_MODEL: 'cloud-model',
    });
    const plannerCalls: CompletionRequest[] = [];
    const inner = createMockProvider({ summarize: { text: BLUEPRINT_TEXT } });
    const plannerProvider: LlmProvider = {
      async complete(req) { plannerCalls.push(req); return inner.complete(req); },
    };
    const db = openDb(path.join(config.dataDir, 'inkforge.db'));
    const app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider, db, inlineQueue: true });
    try {
      const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: '蓝图云档测书' } });
      const bookId = (created.json() as { id: string }).id;
      const sug = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
      expect(sug.statusCode).toBe(200);
      expect(plannerCalls[0].maxOutputTokens).toBe(8192);
      const src = fs.readFileSync(new URL('../../src/http/routes.ts', import.meta.url), 'utf8');
      const cut = src.indexOf('const assembled = assembleContext(slots, config.providers.local');
      expect(cut).toBeGreaterThan(0); // 选段重写豁免点锚在（S1-B 收编前保留）
      expect(src.slice(0, cut)).not.toContain('config.providers.local');
    } finally {
      await app.close();
    }
  });
});
