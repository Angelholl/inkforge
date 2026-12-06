import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, afterEach, describe, expect, it } from 'vitest';
import { loadConfig, pickBudgetProfile } from '../../src/config';
import { writeProvidersFileAtomic } from '../../src/llm/providers-file';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook, createCharacter, setBookFewshot, setBookStyleBinding } from '../../src/db/repositories/books';
import { buildStyleBundle, type StyleProfileContent } from '../../src/style/merge';
import { appendChapterVersion, getChapter, getCurrentVersion, listVersions, setCurrentVersion } from '../../src/db/repositories/chapters';
import { listSteps } from '../../src/db/repositories/runs';
import { createDefaultMockProvider, createMockProvider } from '../../src/llm/mock';
import { pseudoDraft } from '../quality/fixtures';
import type { RunEvent } from '@inkforge/shared';
import { runChapterPipeline } from '../../src/pipeline/chapter';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

function capturing(inner: LlmProvider): {
  calls: Array<{ step: string; system: string; user: string; temperature?: number; topP?: number; timeoutMs?: number; maxOutputTokens?: number }>;
  provider: LlmProvider;
} {
  const calls: Array<{ step: string; system: string; user: string; temperature?: number; topP?: number; timeoutMs?: number; maxOutputTokens?: number }> = [];
  return {
    calls,
    provider: {
      complete: async (req: CompletionRequest) => {
        calls.push({
          step: String((req.meta as { step?: string } | undefined)?.step ?? ''),
          system: req.system ?? '',
          user: req.user ?? '',
          temperature: req.temperature,
          topP: req.topP,
          timeoutMs: req.timeoutMs,
          maxOutputTokens: req.maxOutputTokens,
        });
        return inner.complete(req);
      },
    },
  };
}

const config = loadConfig({
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
});

let db: Database;
let dir: string;
let bookId: string;

beforeAll(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-pipe-'));
  db = openDb(path.join(dir, 't.db'));
  migrate(db);
  bookId = createBook(db, { title: '管线测试书', description: '这是一个修真世界的测试设定。' }).id;
  for (let i = 1; i <= 3; i++) {
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `ch${i}`,
      bookId,
      i,
      `第${i}章`,
      JSON.stringify({ goal: `推进到第${i}章`, beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }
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

function freshRun(chapterNo: number): string {
  const run = db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)").run(
    `run-${Math.random().toString(36).slice(2)}`,
    bookId,
    JSON.stringify({ from: chapterNo, to: chapterNo }),
    new Date().toISOString(),
  );
  void run;
  return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
}

function chapterIdOf(no: number): string {
  return (db.prepare('SELECT id FROM chapters WHERE book_id = ? AND chapter_no = ?').get(bookId, no) as { id: string }).id;
}

describe('runChapterPipeline', () => {
  it('场景一 happy（maxRounds=1）：done rounds=0，draft/qc/finalize 全 done，事件首 running 末 done', async () => {
    const runId = freshRun(1);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const events: RunEvent[] = [];
    const outcome = await runChapterPipeline(
      { db, provider: createDefaultMockProvider(), config, emit: (e) => events.push(e) },
      { runId, bookId, chapterNo: 1 },
    );
    expect(outcome).toMatchObject({ status: 'done', rounds: 0 });
    expect(outcome.finalVersionId).toBeDefined();
    const steps = listSteps(db, runId);
    expect(steps.map((s) => `${s.step}:${s.status}`)).toEqual(['draft:done', 'qc:done', 'summarize:done', 'finalize:done']);
    expect(events[0]).toMatchObject({ type: 'run.status', status: 'running' });
    expect(events[events.length - 1]).toMatchObject({ type: 'run.status', status: 'done' });
    const ch = getChapter(db, bookId, 1)!;
    expect(ch.status).toBe('done');
    expect(getCurrentVersion(db, ch.id)!.wordCount).toBe(500);
  }, 30000);

  it('场景二 一轮重写：qc 首轮 blocker 次轮 9 → versions=[draft,revised] rounds=1 done', async () => {
    const runId = freshRun(2);
    db.prepare('UPDATE runs SET max_rounds = 2 WHERE id = ?').run(runId);
    const blockerQc = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 引文锚定测试块（blocker）`;
    const goodQc = `OVERALL: 9`;
    const provider = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'xian') },
      qc: { sequence: [{ text: blockerQc }, { repeat: { text: goodQc } }] },
      rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第2章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId, chapterNo: 2 });
    expect(outcome.status).toBe('done');
    expect(outcome.rounds).toBe(1);
    const chId = chapterIdOf(2);
    const versions = listVersions(db, chId);
    expect(versions.map((v) => v.kind)).toEqual(['revised', 'draft']);
    expect(outcome.finalVersionId).toBe(versions[0].id);
    expect(getChapter(db, bookId, 2)!.status).toBe('done');
    const steps = listSteps(db, runId);
    expect(steps.map((s) => s.step)).toEqual(['draft', 'qc', 'rewrite', 'qc', 'summarize', 'finalize']);
  }, 30000);

  it('场景三 永不通过（maxRounds=1）：降档入库 degraded rounds=1，章状态 done（E 止损语义迁移）', async () => {
    const runId = freshRun(3);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const blockerQc = `OVERALL: 5
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 恒定 blocker`;
    const provider = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}三】开头。` + pseudoDraft(480, 'san') },
      qc: { repeat: { text: blockerQc } },
      rewrite: { textFn: (m) => `【章${m.chapterNo}三】开头。` + pseudoDraft(480, 'san') },
      summarize: { text: 'SUMMARY: 第3章停滞。\nBEATS:\nTHREADS:\nSTATE:' },
    });
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId, chapterNo: 3 });
    expect(outcome.status).toBe('done'); // E 止损语义迁移：降档入库
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
    expect(outcome.degraded?.reasons.length).toBeGreaterThan(0);
    expect(outcome.rounds).toBe(1);
    expect(getChapter(db, bookId, 3)!.status).toBe('done'); // E 止损语义迁移：章状态恒 done
    expect(versionDegraded(chapterIdOf(3))?.reasons.length).toBeGreaterThan(0); // 版本 params.degraded 非空
    const steps = listSteps(db, runId);
    expect(steps.map((s) => s.step)).toEqual(['draft', 'qc', 'rewrite', 'qc', 'summarize', 'finalize']); // E 止损语义迁移：降档走 summarize→finalize 公共路径（D3 平移），步骤序不变
    // 计划原文"current version=draft"与"相等取新"规则冲突：重写内容与原稿相同时按取新规则取 revised（内容等价），此处断言等价性
    const cur = getCurrentVersion(db, chapterIdOf(3))!;
    const draftV = versionsByKind(chapterIdOf(3), 'draft');
    expect(cur.content).toBe(draftV.content);
  }, 30000);

  it('场景四 draft 流式中止 → failed、draft step failed 且 error 含 AbortError', async () => {
    const runId = freshRun(1);
    const ac = new AbortController();
    const provider = createMockProvider({ draft: { text: '很长的正文。'.repeat(80), chunks: 40, chunkDelayMs: 20 } });
    setTimeout(() => ac.abort(), 80);
    await expect(
      runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId, chapterNo: 1, signal: ac.signal }),
    ).rejects.toThrowError(/aborted/i);
    const draftStep = listSteps(db, runId).find((s) => s.step === 'draft')!;
    expect(draftStep.status).toBe('failed');
    expect(draftStep.error).toContain('aborted');
  }, 30000);

  it('场景五 prompt 稳定性：同输入两次运行 → draft prompt_hash 相等', async () => {
    const runIdA = freshRun(1);
    const runIdB = freshRun(1);
    const provider = createDefaultMockProvider();
    await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId: runIdA, bookId, chapterNo: 1 });
    const hashA = listSteps(db, runIdA).find((s) => s.step === 'draft')!.outputVersionId!;
    await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId: runIdB, bookId, chapterNo: 1 });
    const hashB = listSteps(db, runIdB).find((s) => s.step === 'draft')!.outputVersionId!;
    const vA = (db.prepare('SELECT prompt_hash FROM chapter_versions WHERE id = ?').get(hashA) as { prompt_hash: string }).prompt_hash;
    const vB = (db.prepare('SELECT prompt_hash FROM chapter_versions WHERE id = ?').get(hashB) as { prompt_hash: string }).prompt_hash;
    expect(vA).toBe(vB);
    expect(vA).toBeTruthy();
  }, 30000);

  it('场景六 draft 顶格续写：length 触发接缝拼接，两次调用/两段/JSON 标记落库', async () => {
    const runId = freshRun(1);
    const overlap = '接缝重叠标记';
    const seg1 = '【章1段1】' + pseudoDraft(244, 'jia') + overlap;
    const seg2 = overlap + pseudoDraft(244, 'yi');
    const cap = capturing(createMockProvider({
      draft: { sequence: [{ text: seg1, finishReason: 'length' }, { text: seg2, finishReason: 'end_turn' }] },
      qc: { text: 'OVERALL: 9' },
      summarize: { text: 'SUMMARY: 续写完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    }));
    // 续写质量批 D：绑定文风档案使 contStyleBlock 非空，验证续写段 user 注入【文风锚定】
    const dims = { 结构与节奏: '', 语言与描写: '', 情感基调: '', 叙述方式: '', 特色词汇: '', 尺度: '高直白度' };
    const axes = { 叙述温度: 50, 语言密度: 50, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
    db.prepare(
      'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(
      'stitch-style-profile',
      '续写锚档案',
      'src/stitch.txt',
      'stitchhash',
      1,
      JSON.stringify({ rulesText: '短句为主。\n白描为主。\n对话推动剧情。', dims, axes }),
      JSON.stringify([]),
      JSON.stringify({}),
      new Date().toISOString(),
    );
    db.prepare('UPDATE books SET style_profile_id = ? WHERE id = ?').run('stitch-style-profile', bookId);
    try {
      await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    } finally {
      db.prepare('UPDATE books SET style_profile_id = NULL WHERE id = ?').run(bookId);
    }
    const draftCalls = cap.calls.filter((c) => c.step === 'draft');
    expect(draftCalls).toHaveLength(2);
    expect(draftCalls[1].user).toContain('禁止重复已写内容');
    expect(draftCalls[1].user).toContain(seg1);
    expect(draftCalls[1].user).toContain('【文风锚定】'); // 续写质量批 D：风格锚只进续写段
    expect(draftCalls[1].user).toContain('短句为主。');
    expect(draftCalls[0].user).not.toContain('【文风锚定】'); // 首段 draft 不拼块
    const draftStep = listSteps(db, runId).find((s) => s.step === 'draft')!;
    const v = db.prepare('SELECT content, params_json FROM chapter_versions WHERE id = ?').get(draftStep.outputVersionId!) as { content: string; params_json: string };
    expect(v.content).toBe(seg1 + seg2.slice(overlap.length));
    const params = JSON.parse(v.params_json) as { finishReason?: string; stitchSegments?: number };
    expect(params.finishReason).toBe('length');
    expect(params.stitchSegments).toBe(2);
    const out = draftStep.outputJson as { finishReason?: string; stitchSegments?: number };
    expect(out.finishReason).toBe('length');
    expect(out.stitchSegments).toBe(2);
  }, 30000);

  it('场景七 人物卡护栏：蓝图零命中时 characters 槽仍全量注入，draft output_json 记 warning', async () => {
    const names = ['群像甲', '群像乙', '群像丙'];
    const ids = names.map((name) => createCharacter(db, bookId, { name }).id);
    try {
      const runId = freshRun(1);
      const cap = capturing(createDefaultMockProvider());
      await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
      const draftCall = cap.calls.find((c) => c.step === 'draft')!;
      const prompt = draftCall.system + draftCall.user;
      for (const name of names) expect(prompt).toContain(`【人物卡】${name}`);
      const draftStep = listSteps(db, runId).find((s) => s.step === 'draft')!;
      const out = draftStep.outputJson as { warnings?: unknown };
      expect(Array.isArray(out.warnings)).toBe(true);
      expect((out.warnings as string[]).some((w) => typeof w === 'string' && w.length > 0)).toBe(true);
    } finally {
      const del = db.prepare('DELETE FROM characters WHERE id = ?');
      for (const id of ids) del.run(id);
    }
  }, 30000);
});

/** E 止损语义迁移：取该章任一版本的 params.degraded（无则 undefined） */
function versionDegraded(chapterId: string): { reason: string; reasons: string[] } | undefined {
  const rows = db.prepare('SELECT params_json FROM chapter_versions WHERE chapter_id = ?').all(chapterId) as Array<{ params_json: string }>;
  for (const r of rows) {
    const p = JSON.parse(r.params_json) as { degraded?: { reason: string; reasons: string[] } };
    if (p.degraded) return p.degraded;
  }
  return undefined;
}

function versionsByKind(chapterId: string, kind: string): { content: string } {
  const rows = db.prepare('SELECT content FROM chapter_versions WHERE chapter_id = ? AND kind = ? ORDER BY rowid DESC').all(chapterId, kind) as Array<{ content: string }>;
  return rows[0];
}

// 静默 unused 警告（appendChapterVersion/setCurrentVersion 供后续 T20 使用）
void appendChapterVersion;
void setCurrentVersion;

describe('B1 风格注入接线（T7B）', () => {
  function boundProfileBook(tag: string, sampleText = '范例片段：他推开门，雨停了。'): string {
    const id = createBook(db, { title: `注入接线测试书 ${tag}`, description: '这是一个修真世界的注入测试设定。' }).id;
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      `inj-ch-${tag}`,
      id,
      1,
      '第1章',
      JSON.stringify({ goal: '推进注入测试', beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
    const dims = { 结构与节奏: '场景从容，少跳切；单层推进', 语言与描写: '对话稀疏；白描为主', 情感基调: '克制', 叙述方式: '短句为主', 特色词汇: '冷僻字少', 尺度: '' };
    const axes = { 叙述温度: 20, 语言密度: 80, 叙述者姿态: 50, 节奏: 50, 幽默: 50, 情绪表达: 50 };
    db.prepare(
      'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(
      `inj-profile-${tag}`,
      '注入档案',
      'src/inj.txt',
      `injhash-${tag}`,
      1,
      JSON.stringify({ rulesText: '短句为主，克制抒情。', dims, axes }),
      JSON.stringify([{ id: 's1', text: sampleText }]),
      JSON.stringify({}),
      new Date().toISOString(),
    );
    db.prepare('UPDATE books SET style_profile_id = ? WHERE id = ?').run(`inj-profile-${tag}`, id);
    return id;
  }

  function runFor(bid: string): string {
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, 2, ?)").run(
      `run-${Math.random().toString(36).slice(2)}`,
      bid,
      JSON.stringify({ from: 1, to: 1 }),
      new Date().toISOString(),
    );
    return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
  }

  function capturing(inner: LlmProvider): {
    calls: Array<{ step: string; system: string; user: string; temperature?: number; topP?: number; timeoutMs?: number; maxOutputTokens?: number }>;
    provider: LlmProvider;
  } {
    const calls: Array<{ step: string; system: string; user: string; temperature?: number; topP?: number; timeoutMs?: number; maxOutputTokens?: number }> = [];
    return {
      calls,
      provider: {
        complete: async (req: CompletionRequest) => {
          calls.push({
            step: String((req.meta as { step?: string } | undefined)?.step ?? ''),
            system: req.system ?? '',
            user: req.user ?? '',
            temperature: req.temperature,
            topP: req.topP,
            timeoutMs: req.timeoutMs,
            maxOutputTokens: req.maxOutputTokens,
          });
          return inner.complete(req);
        },
      },
    };
  }

  it('绑定档案：draft system 含七维画像与六轴低带映射句；fewShot 不再产出空【文风规则】头', async () => {
    const bid = boundProfileBook('a');
    // B4 裁决④把开关默认改成「关」，本例验的是注入功能的正向路径 → 显式开启该开关
    db.prepare('UPDATE books SET style_fewshot_on = 1 WHERE id = ?').run(bid);
    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    // stable 槽进 system（不进 user）：断言抓 system
    expect(draft.system).toContain('【文风画像】');
    expect(draft.system).toContain('· 结构与节奏：场景从容，少跳切；单层推进');
    expect(draft.system).toContain('【六轴锚点】');
    expect(draft.system).toContain('叙述温度：叙述温度偏冷');
    expect(draft.system).toContain('（值 20）');
    expect(draft.system).not.toContain('幽默：');
    expect(draft.user).toContain('【范例片段】');
    expect(draft.user).not.toContain('【文风规则】');
  }, 30000);

  it('重写轮（targeted 关 fewshot）：rewrite system 含 styleRules 精简槽+文风画像、无范例片段（DEC-2026-1122-03①）', async () => {
    const bid = boundProfileBook('b');
    const runId = runFor(bid);
    const majorQc = `OVERALL: 6
---
SEVERITY: major
DIMENSION: 节奏
QUOTE: 【章
COMMENT: 节奏拖沓，需压缩。`;
    const inner = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}修】独有开头。` + pseudoDraft(480, 'xian') },
      qc: { sequence: [{ text: majorQc }, { repeat: { text: 'OVERALL: 9' } }] },
      rewrite: { textFn: (m) => `【章${m.chapterNo}改】重写开头。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第1章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const cap = capturing(inner);
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.rounds).toBeGreaterThanOrEqual(1);
    const rw = cap.calls.find((c) => c.step === 'rewrite')!;
    expect(rw.system).toContain('短句为主，克制抒情。');
    expect(rw.system).toContain('【文风画像】'); // styleDimsText 不受 fewshot 开关门控，targeted 槽补齐后进 system（critic 条件 1，DEC-2026-1122-03①）
    expect(rw.user).not.toContain('【范例片段】'); // fs=0 → fewShotBlock=undefined
  }, 30000);

  it('重写轮（targeted 开 fewshot）：rewrite user 含【范例片段】且 system 含【文风画像】（DEC-2026-1122-03①）', async () => {
    const bid = boundProfileBook('tfew');
    db.prepare('UPDATE books SET style_fewshot_on = 1 WHERE id = ?').run(bid); // 沿 :259 先例
    const runId = runFor(bid);
    const majorQc = `OVERALL: 6
---
SEVERITY: major
DIMENSION: 节奏
QUOTE: 【章
COMMENT: 节奏拖沓，需压缩。`;
    const inner = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}修】独有开头。` + pseudoDraft(480, 'xian') },
      qc: { sequence: [{ text: majorQc }, { repeat: { text: 'OVERALL: 9' } }] },
      rewrite: { textFn: (m) => `【章${m.chapterNo}改】重写开头。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第1章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const cap = capturing(inner);
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.rounds).toBeGreaterThanOrEqual(1);
    const rw = cap.calls.find((c) => c.step === 'rewrite')!;
    expect(rw.system).toContain('【文风画像】');
    expect(rw.user).toContain('【范例片段】');
    expect(rw.user).toContain('不得复用其中连续 15 字以上的原文'); // D-A 防抄护栏进任务指令
  }, 30000);

  it('文风示例开关默认关：draft user 不含【范例片段】，但抄用检测仍以绑定样本为参考（plagiarism_ngram 仍判抄）', async () => {
    // 样本文本必须 ≥15 连续字（hasLongCopy 的窗口长度），否则「恒开的抄用检测」无从证明
    const bid = boundProfileBook('fewoff', '范例长样本：少年推开木门，庭院的积水映着冷月，他没有回头。');
    // 夹具裸 SQL 置 style_profile_id 不经绑定路径 → 保持列默认 0；绑定即置 1 由 repositories/style 测试钉（DEC-2026-1122-03③）
    // `on` 是 SQL 保留字，别名不得用它
    expect((db.prepare('SELECT style_fewshot_on AS fs FROM books WHERE id = ?').get(bid) as { fs: number }).fs).toBe(0);
    const runId = runFor(bid);
    const inner = createMockProvider({
      draft: { textFn: () => `少年推开木门，庭院的积水映着冷月，他没有回头。${pseudoDraft(480, 'xian')}` },
      qc: { sequence: [{ text: 'OVERALL: 9' }, { repeat: { text: 'OVERALL: 9' } }] },
      rewrite: { textFn: (m) => `第${m.chapterNo}章改。${pseudoDraft(480, 'gai')}` },
      summarize: { text: 'SUMMARY: 第1章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const cap = capturing(inner);
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    // 抄用命中是 L0 硬失败 → 第一轮 qc 即触发降档收口（E 止损语义迁移：不再 needs_human）
    expect(outcome.status).toBe('done');
    expect(outcome.degraded?.reason).toBe('gate_needs_human');

    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).not.toContain('【范例片段】'); // 注入被开关拦下
    // 但样本仍作 referenceTexts 喂给 L0：mock 正文逐字抄了样本 → 判抄
    const qc1 = listSteps(db, runId).find((s) => s.step === 'qc' && s.attempt === 1)!;
    const l0 = (qc1.outputJson as { l0: { checks: Array<{ name: string; pass: boolean; details?: string }> } }).l0;
    const plag = l0.checks.find((c) => c.name === 'plagiarism_ngram')!;
    expect(plag.pass).toBe(false);
    expect(plag.details).toContain('与参考文本重合');
    // 样本 id 记录也不受开关影响（裁决④：只有注入这一件事受控）；merge 第 7 步 id 带 `${profileId}:` 命名空间前缀
    const rows = db
      .prepare('SELECT style_sample_ids_json FROM chapter_versions WHERE chapter_id = ?')
      .all('inj-ch-fewoff') as Array<{ style_sample_ids_json: string }>;
    expect(rows.some((r) => (JSON.parse(r.style_sample_ids_json) as string[]).some((id) => id.endsWith(':s1')))).toBe(true);
  }, 60000);

  it('混合档案：draft system 含辅档案维度文本与均分轴值，styleRules 为合并规则', async () => {
    const bid = createBook(db, { title: '混合档案测试书', description: '混合档案注入测试设定。' }).id;
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      'mix-ch',
      bid,
      1,
      '第1章',
      JSON.stringify({ goal: '混合档案注入测试', beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
    const bundle = buildStyleBundle({
      primaryProfileId: 'mix-main',
      auxProfileIds: ['mix-aux'],
      dimsSource: { 叙述方式: 'mix-aux', 特色词汇: 'mix-aux', 结构与节奏: 'mix-aux' },
      profiles: {
        'mix-main': {
          version: 1,
          metricsJson: '{}',
          rulesText: '主规则甲',
          dims: { 结构与节奏: '主节奏文本', 语言与描写: '主对话文本；主描写文本', 情感基调: '主情感基调文本' },
          axes: { 叙述温度: 70 },
          terms: [],
          samples: [
            { id: 's1', text: '混合主样本一' },
            { id: 's2', text: '混合主样本二' },
          ],
        },
        'mix-aux': {
          version: 1,
          metricsJson: '',
          rulesText: '辅规则乙',
          dims: { 叙述方式: '辅写作特点文本', 特色词汇: '辅特色词汇文本', 结构与节奏: '辅章节结构文本' },
          axes: { 叙述温度: 56 },
          terms: [],
          samples: [{ id: 'a1', text: '辅样本一' }],
        },
      } satisfies Record<string, StyleProfileContent>,
    });
    setBookStyleBinding(
      db,
      bid,
      { primaryProfileId: 'mix-main', auxProfileIds: ['mix-aux'], dimsSource: { 叙述方式: 'mix-aux', 特色词汇: 'mix-aux', 结构与节奏: 'mix-aux' } },
      JSON.stringify(bundle),
    );

    // generate：混合注入（恒等权均分 → 叙述温度 (70+56)/2=63，DEC-2026-1129-01④）
    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.system).toContain('【文风画像】');
    expect(draft.system).toContain('主对话文本；主描写文本');
    expect(draft.system).toContain('辅写作特点文本');
    expect(draft.system).toContain('辅章节结构文本');
    expect(draft.system).toContain('（值 63）');
    expect(draft.system).toContain('主规则甲');
    expect(draft.system).toContain('辅规则乙');

    // continue：同 bundle 仍注入混合风格 + task 段末尾追加指令行
    const contRunId = `run-mix-cont-${Math.random().toString(36).slice(2)}`;
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'continue', ?, 1, ?)").run(
      contRunId,
      bid,
      JSON.stringify({ from: 1, to: 1 }),
      new Date().toISOString(),
    );
    const capCont = capturing(createDefaultMockProvider());
    const contOutcome = await runChapterPipeline({ db, provider: capCont.provider, config, emit: () => {} }, { runId: contRunId, bookId: bid, chapterNo: 1 });
    expect(contOutcome.status).toBe('done');
    const contDraft = capCont.calls.find((c) => c.step === 'draft')!;
    expect(contDraft.system).toContain('【文风画像】');
    expect(contDraft.user).toContain('前文腔调优先，文风档案作质感参照。');
  }, 60000);

  it('FB-F1-4 fewShot 关闭时 freqTerms 常注槽仍进 draft system（DEC-2026-1125-03①）', async () => {
    const bid = createBook(db, { title: '高频词常注测试书', description: '常注槽接线测试设定。' }).id;
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      'ft-ch',
      bid,
      1,
      '第1章',
      JSON.stringify({ goal: '高频词常注测试', beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
    const bundle = buildStyleBundle({
      primaryProfileId: 'ft-main',
      auxProfileIds: [],
      dimsSource: {},
      profiles: {
        'ft-main': { version: 1, metricsJson: '{}', rulesText: '', dims: {}, axes: {}, terms: [], freqTerms: [{ term: '抬眸', note: '测试高频词说明' }], samples: [] },
      } satisfies Record<string, StyleProfileContent>,
    });
    setBookStyleBinding(db, bid, { primaryProfileId: 'ft-main', auxProfileIds: [], dimsSource: {} }, JSON.stringify(bundle));
    // styleFewshotOn 未开（默认关）→ fewShot 块不装配；常注槽不受门控，有值即进 system
    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.system).toContain('【高频词】');
    expect(draft.system).toContain('抬眸：测试高频词说明');
  }, 60000);

  it('不采用哨兵：特色词汇=__none__ → draft prompt 不含该维画像行，其余维照常（DEC-2026-1124-04）', async () => {
    const bid = createBook(db, { title: '不采用哨兵测试书', description: '混合档案注入测试设定。' }).id;
    db.prepare(
      "INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run(
      'none-ch',
      bid,
      1,
      '第1章',
      JSON.stringify({ goal: '不采用哨兵注入测试', beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
    // 主档保留该维文本，哨兵须阻断回落主档（否则画像行仍进 prompt）；辅档同维文本在场但不采用
    const dimsSource = { 叙述方式: 'mix-aux', 特色词汇: '__none__', 结构与节奏: 'mix-aux' };
    const bundle = buildStyleBundle({
      primaryProfileId: 'mix-main',
      auxProfileIds: ['mix-aux'],
      dimsSource,
      profiles: {
        'mix-main': {
          version: 1,
          metricsJson: '{}',
          rulesText: '主规则甲',
          dims: { 结构与节奏: '主节奏文本', 语言与描写: '主对话文本；主描写文本', 情感基调: '主情感基调文本', 特色词汇: '主特色词汇文本' },
          axes: { 叙述温度: 70 },
          terms: [],
          samples: [
            { id: 's1', text: '混合主样本一' },
            { id: 's2', text: '混合主样本二' },
          ],
        },
        'mix-aux': {
          version: 1,
          metricsJson: '',
          rulesText: '辅规则乙',
          dims: { 叙述方式: '辅写作特点文本', 特色词汇: '辅特色词汇文本', 结构与节奏: '辅章节结构文本' },
          axes: { 叙述温度: 56 },
          terms: [],
          samples: [{ id: 'a1', text: '辅样本一' }],
        },
      } satisfies Record<string, StyleProfileContent>,
    });
    setBookStyleBinding(db, bid, { primaryProfileId: 'mix-main', auxProfileIds: ['mix-aux'], dimsSource }, JSON.stringify(bundle));

    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.system).not.toContain('特色词汇：');
    expect(draft.system).toContain('结构与节奏：辅章节结构文本');
  }, 60000);

  it('Task-04 draft 侧 fewShotGuard 对称化：fewshot 开时 draft task 含防抄护栏句（DEC-2026-1201-01）', async () => {
    const bid = boundProfileBook('t04on', '范例长样本：' + pseudoDraft(210, 'smp')); // ≥200 字中性样本（禁周期→用 pseudoDraft）
    db.prepare('UPDATE books SET style_fewshot_on = 1 WHERE id = ?').run(bid); // 裸 SQL 绑定不设开关，显式开（沿 :305 先例）
    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).toContain('【范例片段】'); // 前置条件：block 在场
    expect(draft.user).toContain('不得复用其中连续 15 字以上'); // 护栏句进 draft task（与 rewrite 对称）
  }, 60000);

  it('Task-04 guard 随 fewshot 开关不单飞：关闭后 draft task 不含护栏句', async () => {
    const bid = boundProfileBook('t04off', '范例长样本：' + pseudoDraft(210, 'smp'));
    db.prepare('UPDATE books SET style_fewshot_on = 1 WHERE id = ?').run(bid);
    setBookFewshot(db, bid, false); // 计划钉死走仓库函数（非裸 SQL）
    const runId = runFor(bid);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).not.toContain('【范例片段】');
    expect(draft.user).not.toContain('不得复用其中连续 15 字以上');
  }, 60000);
});

describe('B3 入库分阈值 app_meta 覆盖（章级生效）', () => {
  function bookWithChapter(tag: string): string {
    const id = createBook(db, { title: `阈值测试书 ${tag}` }).id;
    db.prepare('INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)').run(
      `th-ch-${tag}`,
      id,
      1,
      '第1章',
      JSON.stringify({ goal: '阈值场景', beats: [], mustHaveBeats: [], bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
    return id;
  }

  function newRun(bid: string): string {
    const runId = `run-${Math.random().toString(36).slice(2)}`;
    db.prepare("INSERT INTO runs(id, book_id, mode, max_rounds, chapter_scope_json, created_at) VALUES(?,?, 'generate', 2, ?, ?)").run(
      runId,
      bid,
      JSON.stringify({ from: 1, to: 1 }),
      new Date().toISOString(),
    );
    return runId;
  }

  function providerOverall8(): LlmProvider {
    return createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}阈】独有开头。` + pseudoDraft(480, 'yu') },
      qc: { repeat: { text: 'OVERALL: 8' } },
      rewrite: { textFn: (m) => `【章${m.chapterNo}阈】重写后。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第1章完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
  }

  function setThreshold(v: string | null): void {
    if (v === null) db.prepare("DELETE FROM app_meta WHERE key = 'quality_score_threshold'").run();
    else
      db
        .prepare("INSERT INTO app_meta(key, value) VALUES('quality_score_threshold', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(v);
  }

  async function firstQcGate(tag: string): Promise<{ action: string; reasons: string[] }> {
    const bid = bookWithChapter(tag);
    const runId = newRun(bid);
    await runChapterPipeline({ db, provider: providerOverall8(), config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    const qc1 = listSteps(db, runId).find((s) => s.step === 'qc' && s.attempt === 1)!;
    return (qc1.outputJson as { gate: { action: string; reasons: string[] } }).gate;
  }

  it('overall 8 遇入库阈值 9 → 第一轮 qc 判 rewrite（reasons 含「< 9」）；未覆盖时同场景判 pass', async () => {
    try {
      setThreshold('9');
      const overridden = await firstQcGate('a');
      expect(overridden.action).toBe('rewrite');
      expect(overridden.reasons.some((r) => r.includes('< 9'))).toBe(true);
      setThreshold(null);
      const defaulted = await firstQcGate('b');
      expect(defaulted.action).toBe('pass');
    } finally {
      setThreshold(null);
    }
  }, 60000);
});

describe('Task-08 finalize 带内偏向（DEC-2026-1201-01）', () => {
  // target=7000 → L0 length 带=[5600,8400]；扩写回路（Task-09 同期在场）会多打 draft 调用，闭包计数器首呼返主文、后续返空串（stitch 对空段恒等），字数前提不破
  function taskBook(tag: string): { bid: string; chapterId: string } {
    const bid = createBook(db, { title: `带内偏向测试书 ${tag}` }).id;
    const cid = `t08-ch-${tag}`;
    db.prepare('INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)').run(
      cid, bid, 1, '第1章', JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 7000, new Date().toISOString());
    return { bid, chapterId: cid };
  }
  function taskRun(bid: string): string {
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)").run(
      `t08-run-${Math.random().toString(36).slice(2)}`, bid, JSON.stringify({ from: 1, to: 1 }), new Date().toISOString());
    return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
  }

  it('① f8989d94 复刻：带内但 L0 硬挂的 r2 被排除，池空回退旧行为选高分 r1（偏向不得压过硬门）', async () => {
    const { bid, chapterId } = taskBook('a');
    let draftCalls = 0;
    const provider = createMockProvider({
      draft: { textFn: () => (draftCalls++ === 0 ? pseudoDraft(4104) : '') }, // r1 带外高分（length 硬挂）
      qc: { sequence: [{ text: 'OVERALL: 7' }, { text: 'OVERALL: 4' }, { repeat: { text: 'OVERALL: 5' } }] },
      rewrite: { sequence: [
        { text: pseudoDraft(5909) + '这一刻，他明白了。' }, // r2 带内但硬挂（cliche 机制=计划 echo 语义的无上一章等价实现）→ 排除出池
        { text: pseudoDraft(3604, 'r3') }, // r3 带外
      ] },
      summarize: { text: 'SUMMARY: x' },
    });
    const runId = taskRun(bid);
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done'); // E 止损语义迁移：降档入库
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
    expect(getCurrentVersion(db, chapterId)!.wordCount).toBe(4104); // 池空回退旧行为 → r1（与基线同结果）
  }, 60000);

  it('② 全带外 → 池空回退旧行为取高分版 4104', async () => {
    const { bid, chapterId } = taskBook('b');
    let draftCalls = 0;
    const provider = createMockProvider({
      draft: { textFn: () => (draftCalls++ === 0 ? pseudoDraft(4104) : '') }, // overall 7（带外）
      qc: { sequence: [{ text: 'OVERALL: 7' }, { text: 'OVERALL: 5' }, { repeat: { text: 'OVERALL: 4' } }] },
      rewrite: { sequence: [
        { text: pseudoDraft(3604, 'b2') + '这一刻，他明白了。' }, // overall 5（带外；硬挂驱动第三轮）
        { text: pseudoDraft(3000, 'b3') }, // overall 4（带外）→ 无改善停
      ] },
      summarize: { text: 'SUMMARY: x' },
    });
    const runId = taskRun(bid);
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done'); // E 止损语义迁移：降档入库
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
    expect(getCurrentVersion(db, chapterId)!.wordCount).toBe(4104); // 全带外 → 旧行为高分版
  }, 60000);

  it('③ 带内偏向正路：带内干净 5 分稿压过高分硬挂稿（OD-2 裁决落地）', async () => {
    const { bid, chapterId } = taskBook('c');
    let draftCalls = 0;
    const provider = createMockProvider({
      draft: { textFn: () => (draftCalls++ === 0 ? pseudoDraft(4104, 'd3') + '这一刻，他明白了。' : '') }, // 高分但 L0 硬挂 → 不入池
      qc: { sequence: [{ text: 'OVERALL: 7' }, { repeat: { text: 'OVERALL: 5' } }] },
      rewrite: { sequence: [{ text: pseudoDraft(6800, 'r3b') }] }, // 带内 L0 全过 → 池唯一成员
      summarize: { text: 'SUMMARY: x' },
    });
    const runId = taskRun(bid);
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done'); // gain -28.6% <5% 无改善停（E 止损语义迁移：降档入库）
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
    expect(getCurrentVersion(db, chapterId)!.wordCount).toBe(6800); // 带内干净稿胜出
  }, 60000);

  it('resume 回填：既往版本 charCount/hardFail 计入池归属（带内硬挂版不得当 best）', async () => {
    const { bid, chapterId } = taskBook('d');
    let draftCalls = 0;
    const provider = createMockProvider({
      draft: { textFn: () => (draftCalls++ === 0 ? pseudoDraft(4104) + '这一刻，他明白了。' : '') }, // 高分硬挂（驱动重写）
      qc: { sequence: [{ text: 'OVERALL: 7' }, { repeat: { text: 'OVERALL: 5' } }] },
      rewrite: { sequence: [{ text: pseudoDraft(6800, 'd2') }] }, // 带内干净（池成员）
      summarize: { text: 'SUMMARY: x' },
    });
    const runId = taskRun(bid);
    const outcome = await runChapterPipeline({ db, provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done'); // E 止损语义迁移：降档入库
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
    // 同状态二次进入 resumeFrom='qc'：currentVersion 从 draft 步输出恢复（硬挂版）→ gate① 再重写一次（增益 0%<5% 停），
    // roundVersions=回填池 [draft(7,hardFail) excluded, revised1(5,in-band)] + 新 rewrite 版——带内平手取追加序后者，指针仍钉带内数
    const outcome2 = await runChapterPipeline(
      { db, provider: createMockProvider({ qc: { repeat: { text: 'OVERALL: 5' } }, rewrite: { sequence: [{ text: pseudoDraft(6800, 'd3b') }] }, summarize: { text: 'SUMMARY: x' } }), config, emit: () => {} },
      { runId, bookId: bid, chapterNo: 1, resumeFrom: 'qc' },
    );
    expect(outcome2.status).toBe('done'); // 幂等重入（E 止损语义迁移：降档入库；finalize 指针消除 UNIQUE 冲突）
    expect(outcome2.degraded?.reason).toBe('gate_needs_human');
    expect(getCurrentVersion(db, chapterId)!.wordCount).toBe(6800); // 硬挂高分版（4114）不得当 best——池归属回填生效
  }, 60000);
});

describe('Task-09 draft 低带扩写回路（DEC-2026-1201-01）', () => {
  // target=7000 → 触发线 <round(5600)；拼段两槽必用不同 tag（同 tag 短=长前缀，stitch「宁留重复」会保留 ~周期重叠撞 intra——DEC-2026-1201-01）
  function t9Book(tag: string): { bid: string; chapterId: string } {
    const bid = createBook(db, { title: `扩写回路测试书 ${tag}` }).id;
    const cid = `t09-ch-${tag}`;
    db.prepare('INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)').run(
      cid, bid, 1, '第1章', JSON.stringify({ goal: '推进', beats: [], mustHaveBeats: [], bannedTopics: [] }), 7000, new Date().toISOString());
    return { bid, chapterId: cid };
  }
  function t9Run(bid: string): string {
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, created_at) VALUES(?,?, 'generate', ?, ?)").run(
      `t09-run-${Math.random().toString(36).slice(2)}`, bid, JSON.stringify({ from: 1, to: 1 }), new Date().toISOString());
    return (db.prepare('SELECT id FROM runs ORDER BY created_at DESC, rowid DESC LIMIT 1').get() as { id: string }).id;
  }

  it('① 触发一次收敛：3000→扩4500=7500，draft 调用数 2、params.expandSegments=1', async () => {
    const { bid, chapterId } = t9Book('a');
    const cap = capturing(createMockProvider({
      draft: { sequence: [{ text: pseudoDraft(3000, 'a') }, { text: pseudoDraft(4500, 'b') }] },
      qc: { repeat: { text: 'OVERALL: 9' } },
      summarize: { text: 'SUMMARY: x' },
    }));
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId: t9Run(bid), bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    expect(cap.calls.filter((c) => c.step === 'draft')).toHaveLength(2);
    const v = getCurrentVersion(db, chapterId)!;
    expect(v.content.length).toBe(7500); // 随机拼接边界零裁剪（实测校准）
    expect((v.params as { expandSegments?: number }).expandSegments).toBe(1);
  }, 60000);

  it('② 带内不触发：单次 draft 调用，params 无 expandSegments 键', async () => {
    const { bid, chapterId } = t9Book('b');
    const cap = capturing(createMockProvider({
      draft: { sequence: [{ text: pseudoDraft(7500, 'a') }] },
      qc: { repeat: { text: 'OVERALL: 9' } },
      summarize: { text: 'SUMMARY: x' },
    }));
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId: t9Run(bid), bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    expect(cap.calls.filter((c) => c.step === 'draft')).toHaveLength(1);
    const v = getCurrentVersion(db, chapterId)!;
    expect(v.params as Record<string, unknown>).not.toHaveProperty('expandSegments'); // >0 才写键（计划钉死）
  }, 60000);

  it('③ 两段上限：3000+2000+2000=7000 收敛，调用数 3、expandSegments=2', async () => {
    const { bid, chapterId } = t9Book('c');
    const cap = capturing(createMockProvider({
      draft: { sequence: [{ text: pseudoDraft(3000, 'a') }, { text: pseudoDraft(2000, 'b') }, { text: pseudoDraft(2000, 'c') }] },
      qc: { repeat: { text: 'OVERALL: 9' } },
      summarize: { text: 'SUMMARY: x' },
    }));
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId: t9Run(bid), bookId: bid, chapterNo: 1 });
    expect(outcome.status).toBe('done'); // 7000 恰目标字数，带内干净一次过
    expect(cap.calls.filter((c) => c.step === 'draft')).toHaveLength(3);
    const v = getCurrentVersion(db, chapterId)!;
    expect(v.content.length).toBe(7000);
    expect((v.params as { expandSegments?: number }).expandSegments).toBe(2);
  }, 60000);

  it('③b 上限停于两段（5500<触发线也停）：调用数仍 3、流程继续进 qc', async () => {
    const { bid, chapterId } = t9Book('d');
    const cap = capturing(createMockProvider({
      draft: { sequence: [{ text: pseudoDraft(3000, 'a') }, { text: pseudoDraft(2000, 'b') }, { text: pseudoDraft(500, 'd') }] },
      qc: { repeat: { text: 'OVERALL: 9' } },
      rewrite: { sequence: [{ text: pseudoDraft(6100, 'e') }] }, // draft 版 length 硬挂 → gate① 重写；带内干净版过门（gain 0%<5% 无改善停）
      summarize: { text: 'SUMMARY: x' },
    }));
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId: t9Run(bid), bookId: bid, chapterNo: 1 });
    expect(cap.calls.filter((c) => c.step === 'draft')).toHaveLength(3); // 上限停，不再打第 4 呼
    const draftV = versionsByKind(chapterId, 'draft');
    expect(draftV.content.length).toBe(5500); // 两段扩写后仍低于触发线也须停（上限优先）
    const draftParams = JSON.parse((db.prepare('SELECT params_json FROM chapter_versions WHERE chapter_id=? AND kind=? ORDER BY rowid DESC').get(chapterId, 'draft') as { params_json: string }).params_json) as { expandSegments?: number };
    expect(draftParams.expandSegments).toBe(2); // 上限两段照记参数（>0 才写键）
    expect(outcome.status).toBe('done'); // 9→9 gain 0%<5%（E 止损语义迁移：降档入库）
    expect(outcome.degraded?.reason).toBe('gate_needs_human');
  }, 60000);
});

describe('Task-03 rewrite 落地保全 + task 尾部摘要块', () => {
  function insertCh4(blueprint: string): void {
    db.prepare(
      "INSERT OR REPLACE INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)",
    ).run('ch4', bookId, 4, '第四章', blueprint, 500, new Date().toISOString());
  }

  it('mustHaveBeats(grade H) 章 → draft task 尾含【本章硬要求】分级文案，无档案书不含【文风铁则】', async () => {
    insertCh4(JSON.stringify({ goal: '推进落地', beats: [], mustHaveBeats: [{ text: 'X（场景一）', keywords: ['场景一', '房东'], grade: 'H' }], bannedTopics: [] }));
    const runId = freshRun(4);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId, chapterNo: 4 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).toContain('【本章硬要求】');
    expect(draft.user).toContain('· X（场景一）（落地·H级须显性词）（须出现关键词：场景一、房东）');
    expect(draft.user.indexOf('【本章硬要求】')).toBeGreaterThan(draft.user.indexOf('【任务】'));
    expect(draft.user).not.toContain('【文风铁则】');
  }, 30000);

  it('无必含节拍章 → task 尾零污染', async () => {
    const runId = freshRun(1);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).not.toContain('【本章硬要求】');
    expect(draft.user).not.toContain('蓝图必含节拍');
  }, 30000);

  it('重写保全：rewrite 指令含保全句与硬要求块', async () => {
    insertCh4(JSON.stringify({ goal: '推进落地', beats: [], mustHaveBeats: [{ text: 'X（场景一）', keywords: ['场景一', '房东'], grade: 'H' }], bannedTopics: [] }));
    const runId = freshRun(4);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const blockerQc = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 引文锚定测试块（blocker）`;
    const provider = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'xian') },
      qc: { repeat: { text: blockerQc } },
      rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第4章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const cap = capturing(provider);
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId, chapterNo: 4 });
    const rewrite = cap.calls.find((c) => c.step === 'rewrite')!;
    expect(rewrite.user).toContain('不得在修订中丢失');
    expect(rewrite.user).toContain('【本章硬要求】');
  }, 30000);
});

describe('显性词池接线（DEC-2026-1122-03②）', () => {
  // 必须走 USER_PATH env：resolveLandingWordsPath 用户路径优先级最高，防开发机 ~/.inkforge/landing-words.txt 真词表窜入夹具
  let savedEnv: string | undefined;
  const wordDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-lw-'));
  const wordsPath = path.join(wordDir, 'landing-words.txt');

  beforeAll(() => {
    savedEnv = process.env.INKFORGE_LANDING_WORDS_USER_PATH;
    fs.writeFileSync(wordsPath, '[H]\n玉佩光\n[L]\n窗棂摇\n', 'utf8'); // 夹具词全中性（1301 纪律）
    process.env.INKFORGE_LANDING_WORDS_USER_PATH = wordsPath;
  });

  afterAll(() => {
    if (savedEnv === undefined) delete process.env.INKFORGE_LANDING_WORDS_USER_PATH;
    else process.env.INKFORGE_LANDING_WORDS_USER_PATH = savedEnv;
  });

  function lwBook(tag: string, description: string): string {
    return createBook(db, { title: `词池之书${tag}`, description }).id;
  }

  function lwChapter(bid: string, mustHaveBeats: Array<{ text: string; keywords: string[]; grade?: 'H' | 'L' }>): void {
    db.prepare(
      'INSERT INTO chapters(id, book_id, chapter_no, title, blueprint_json, target_chars, created_at) VALUES(?,?,?,?,?,?,?)',
    ).run(
      `lw-ch-${bid}`,
      bid,
      1,
      '第1章',
      JSON.stringify({ goal: '推进落地', beats: [], mustHaveBeats, bannedTopics: [] }),
      500,
      new Date().toISOString(),
    );
  }

  function lwRun(bid: string): string {
    db.prepare("INSERT INTO runs(id, book_id, mode, chapter_scope_json, max_rounds, created_at) VALUES(?,?, 'generate', ?, 1, ?)").run(
      `run-${Math.random().toString(36).slice(2)}`,
      bid,
      JSON.stringify({ from: 1, to: 1 }),
      new Date().toISOString(),
    );
    return (db.prepare('SELECT id FROM runs ORDER BY rowid DESC LIMIT 1').get() as { id: string }).id;
  }

  it('grade H 章 + 用户词表 → draft 与 rewrite task 均含【显性词参考】（DEC-2026-1122-03②）', async () => {
    const bid = lwBook('a', '这是一个修真世界的测试设定。');
    lwChapter(bid, [{ text: '祠堂对峙重场戏', keywords: ['场景一'], grade: 'H' }]);
    const runId = lwRun(bid);
    const blockerQc = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 【章
COMMENT: 引文锚定测试块（blocker）`;
    const provider = createMockProvider({
      draft: { textFn: (m) => `【章${m.chapterNo}改】独有开头。` + pseudoDraft(480, 'xian') },
      qc: { repeat: { text: blockerQc } },
      rewrite: { textFn: (m) => `【章${m.chapterNo}修】重写后开头。` + pseudoDraft(480, 'gai') },
      summarize: { text: 'SUMMARY: 第1章推进完成。\nBEATS:\n- 完成\nTHREADS:\nSTATE:' },
    });
    const cap = capturing(provider);
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).toContain('【显性词参考】');
    expect(draft.user).toContain('玉佩光'); // H∪L 池全量（含 L 池词 窗棂摇）
    const rw = cap.calls.find((c) => c.step === 'rewrite')!;
    expect(rw.user).toContain('【显性词参考】'); // 改写端同吃词池=改写不丢显性词
    expect(rw.user).toContain('玉佩光');
  }, 30000);

  it('4 节拍+词表：task 槽截尾保铁则（D-D 挤压钉：词池居末先让位）', async () => {
    const bid = lwBook('b', '这是一个修真世界的测试设定。');
    // 铁则来自档案 rulesText：绑档案（生产路径，顺带验 DEC-2026-1122-03③ 绑定置 1 无副作用）
    db.prepare(
      'INSERT INTO style_profiles(id, name, source_path, source_hash, version, rules_json, samples_json, metrics_json, created_at) VALUES(?,?,?,?,?,?,?,?,?)',
    ).run(
      'lw-profile',
      '词池档案',
      'src/lw.txt',
      'lwhash',
      1,
      JSON.stringify({ rulesText: '短句为主。', dims: { 尺度: '直白浓墨，露骨直写。' }, axes: {}, freqTerms: [{ term: '甲乙', note: '打斗动作高频用语。' }] }), // Task-07：夹具带尺度维+词表（词全中性）
      JSON.stringify([]),
      JSON.stringify({}),
      new Date().toISOString(),
    );
    db.prepare('UPDATE books SET style_profile_id = ? WHERE id = ?').run('lw-profile', bid);
    // 4 条长节拍（每条 ~70 字）令硬要求+铁则+词池合计超 task 槽 800（keep:head 从尾截）
    const longBeat =
      '雪夜长街灯火将熄，他抱着剑穿过三个坊门，每一步都踩在积水与碎冰之间，谁也没有说话，风把幡旗吹得猎猎作响，远处的更鼓敲过三巡';
    lwChapter(bid, [
      { text: longBeat, keywords: [], grade: 'H' },
      { text: longBeat, keywords: [], grade: 'L' },
      { text: longBeat, keywords: [], grade: 'H' },
      { text: longBeat, keywords: [], grade: 'L' },
    ]);
    const runId = lwRun(bid);
    const cap = capturing(createDefaultMockProvider());
    await runChapterPipeline({ db, provider: cap.provider, config, emit: () => {} }, { runId, bookId: bid, chapterNo: 1 });
    const draft = cap.calls.find((c) => c.step === 'draft')!;
    expect(draft.user).toContain('【文风铁则】'); // 词池居末先让位，铁则不得被挤出（task 1200 后仍真）
    expect(draft.user).toContain('· 尺度：直白浓墨，露骨直写。'); // Task-07：铁则块内第 4 行尺度行
    expect(draft.user).toContain('【高频词提醒】'); // Task-07：高频词提醒恒末位
    expect(draft.user.indexOf('【高频词提醒】')).toBeGreaterThan(draft.user.indexOf('【显性词参考】'));
  }, 30000);
});

// 卡 S1-B 用例 7/8/9：chapter 管线能力收编（temperature/topP/timeoutMs/budget 档）
describe('S1-B 能力收编：chapter 管线 draft 点', () => {
  let savedC: string | undefined;
  let savedP: string | undefined;
  let tmpDir: string;

  /** overrides 场景：独立 tmp providers 文件 + loadConfig 生产路径（卡面夹具手法；测毕恢复）。 */
  function loadConfigWithOverrides(overrides?: { temperature?: number; topP?: number; timeoutMs?: number; contextWindow?: number }): ReturnType<typeof loadConfig> {
    savedC = process.env.INKFORGE_CONFIG_FILE;
    savedP = process.env.INKFORGE_PROVIDERS_FILE;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-pipe-s1b-'));
    process.env.INKFORGE_CONFIG_FILE = path.join(tmpDir, 'config.json');
    process.env.INKFORGE_PROVIDERS_FILE = path.join(tmpDir, 'providers.json');
    writeProvidersFileAtomic({
      schemaVersion: 1,
      configVersion: 1,
      profiles: [
        {
          id: 'p-s1b',
          label: 'S1B',
          protocol: 'anthropic',
          baseUrl: 'http://127.0.0.1:47831/v1',
          keyRef: 'strata',
          model: 'iq3_xxs',
          ...(overrides ? { overrides } : {}),
        },
      ],
      roles: { defaultProfileId: 'p-s1b' },
    });
    return loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
      STRATA_API_KEY: 'strata',
      STRATA_MODEL: 'iq3_xxs',
    });
  }

  afterEach(() => {
    if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
    else process.env.INKFORGE_CONFIG_FILE = savedC;
    if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedP;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  });

  async function runDraft(cfg: ReturnType<typeof loadConfig>): Promise<{ draft: { temperature?: number; topP?: number; timeoutMs?: number; maxOutputTokens?: number } }> {
    const runId = freshRun(1);
    db.prepare('UPDATE runs SET max_rounds = 1 WHERE id = ?').run(runId);
    const cap = capturing(createDefaultMockProvider());
    const outcome = await runChapterPipeline({ db, provider: cap.provider, config: cfg, emit: () => {} }, { runId, bookId, chapterNo: 1 });
    expect(outcome.status).toBe('done');
    return { draft: cap.calls.find((c) => c.step === 'draft')! };
  }

  // 用例 7 前半 + 用例 8 后半：无 overrides 零行为变化
  it('无 overrides：draft complete 收到 temperature=0.9/topP=0.9/timeoutMs=config.timeouts.draft(3600000)', async () => {
    const cfg = loadConfigWithOverrides();
    const { draft } = await runDraft(cfg);
    expect(draft.temperature).toBe(0.9);
    expect(draft.topP).toBe(0.9);
    expect(draft.timeoutMs).toBe(3600000);
    expect(cfg.timeouts.draft).toBe(3600000);
  }, 30000);

  // 用例 7 后半：overrides.temperature 收编
  it('overrides.temperature=0.5 → draft complete 收到 temperature=0.5', async () => {
    const cfg = loadConfigWithOverrides({ temperature: 0.5 });
    const { draft } = await runDraft(cfg);
    expect(draft.temperature).toBe(0.5);
    expect(draft.topP).toBe(0.9); // 未覆盖字段回落现值
  }, 30000);

  // 用例 8 前半：overrides.timeoutMs 收编
  it('overrides.timeoutMs=5000 → draft complete 收到 timeoutMs=5000', async () => {
    const cfg = loadConfigWithOverrides({ timeoutMs: 5000 });
    const { draft } = await runDraft(cfg);
    expect(draft.timeoutMs).toBe(5000);
  }, 30000);

  // 用例 9：C2 消费点清零——8k 档绑 drafter → draft 槽预算取 draft8k（管线级联动：
  // l1.ts:31-32 先例仿——pickBudgetProfile(drafterCap.contextWindow)='draft8k' 后，
  // estimateOutputBudget 受 8k 窗口 clamp（prompt+预留超窗）→ maxOutputTokens 落 FLOOR_TOKENS=1024）
  it('8k 档 profile 绑 drafter：draft 槽预算落 draft8k（maxOutputTokens=FLOOR 1024）', async () => {
    const cfg = loadConfigWithOverrides({ contextWindow: 8000 });
    const { draft } = await runDraft(cfg);
    expect(pickBudgetProfile(8000)).toBe('draft8k');
    expect(draft.maxOutputTokens).toBe(1024);
  }, 30000);
});
