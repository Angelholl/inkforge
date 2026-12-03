import { describe, expect, it, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { migrate } from '../../src/db/migrate';
import { openDb, type Database } from '../../src/db/open';
import { createBook, createCharacter } from '../../src/db/repositories/books';
import { upsertBlueprint } from '../../src/db/repositories/chapters';
import * as chaptersRepo from '../../src/db/repositories/chapters';
import { upsertChapterSummary } from '../../src/db/repositories/continuity';
import { saveWorldviewDigestProfile } from '../../src/db/repositories/worldview';
import { resolveLandingWordsPath } from '../../src/quality/landing-words';
import {
  escalate,
  queryBlueprint,
  queryCharacters,
  queryContinuity,
  queryLandingWords,
  queryPrevTails,
  queryWorldview,
  queryWorldviewDigest,
  SUPPLY_WINDOW,
  SupplyQueryGuard,
  TOOL_FAIL_COUNT_THRESHOLD,
  TOOL_FAIL_RATE_THRESHOLD,
} from '../../src/context/service';
import type { ChapterBlueprint } from '@inkforge/shared';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-supply-'));
const db: Database = openDb(path.join(DIR, 't.db'));
migrate(db);

afterAll(() => {
  db.close();
  fs.rmSync(DIR, { recursive: true, force: true });
});

const BP: ChapterBlueprint = {
  goal: '主角进入书房并发现信件',
  beats: ['进门', '发现信件'],
  mustHaveBeats: [{ text: '发现信件', keywords: ['信'] }],
  bannedTopics: ['穿越'],
};

function seedBook(description: string, withCharacter = true) {
  const book = createBook(db, {
    title: '测试书',
    description,
    characters: withCharacter ? undefined : undefined,
  });
  if (withCharacter) createCharacter(db, book.id, { name: '林晚', baseSetting: '{"身份":"佣兵"}' });
  return book;
}

describe('ContextService 类型化查询面', () => {
  it('原文保真：queryWorldview.text 与 books.description 逐字节一致；queryBlueprint.text=JSON.stringify(blueprint)', () => {
    const desc = '这是一个修真世界。\n灵气复苏。';
    const book = seedBook(desc);
    upsertBlueprint(db, { bookId: book.id, chapterNo: 1, title: '第一章', blueprint: BP });
    const wv = queryWorldview(db, book.id);
    expect(wv.text).toBe(desc); // 逐字节
    expect(wv.kind).toBe('worldview');
    expect(wv.origin).toBe('books.description');
    const bp = queryBlueprint(db, book.id, 1);
    expect(bp.text).toBe(JSON.stringify(BP));
    expect(bp.origin).toBe('chapters.blueprint_json');
    // 缺章 → throw（禁兜底）
    expect(() => queryBlueprint(db, book.id, 99)).toThrow();
  });

  it('tail 机械切片：queryPrevTails 对 >4000 字前章返回尾部 4000 字、truncated=true、tail2 取次前章 500；前章缺失 → undefined', () => {
    const book = seedBook('', false);
    const short = '次前章正文'.repeat(120); // 第1章 600 字 > 500
    const long = Array.from({ length: 4500 }, (_, i) => String.fromCharCode(0x4e00 + (i % 1000))).join(''); // 第2章 4500 字 > 4000
    chaptersRepo.importOriginalChapters(db, {
      bookId: book.id,
      chapters: [
        { title: '第1章', content: short },
        { title: '第2章', content: long },
      ],
    });
    const r = queryPrevTails(db, book.id, 3); // tail=第2章（最近前章），tail2=第1章
    expect(r.tail?.text).toBe(long.slice(-4000));
    expect(r.tail?.truncated).toBe(true);
    expect(r.tail2?.text).toBe(short.slice(-500));
    expect(r.tail2?.truncated).toBe(true);
    // 前章缺失 → undefined
    const r2 = queryPrevTails(db, book.id, 1);
    expect(r2.tail).toBeUndefined();
    expect(r2.tail2).toBeUndefined();
  });

  it('机械渲染在场：queryCharacters 含人物名、queryContinuity 含 snapshot 渲染文本、queryLandingWords 含文件原文行', () => {
    const book = seedBook('');
    upsertBlueprint(db, { bookId: book.id, chapterNo: 1, title: '第一章', blueprint: BP });
    upsertChapterSummary(db, { bookId: book.id, chapterNo: 1, summary: '主角抵达北境。', beats: [], openThreads: [] });
    const chars = queryCharacters(db, book.id, 1);
    expect(chars.text).toContain('林晚');
    expect(chars.origin).toBe('renderCharacterCards');
    const cont = queryContinuity(db, book.id, 2);
    expect(cont.text).toContain('[第1章摘要] 主角抵达北境。');
    const lw = queryLandingWords();
    expect(lw.text).toBe(fs.readFileSync(resolveLandingWordsPath(), 'utf8'));
    expect(lw.text.length).toBeGreaterThan(0);
  });

  it('守卫阈值：19 成功 1 失败 rate=0.05 → level none；18 成功 2 失败 rate=0.10 → cache；escalate 链 none→cache→digest→manual→manual', () => {
    expect(SUPPLY_WINDOW).toBe(20);
    const g = new SupplyQueryGuard();
    for (let i = 0; i < 19; i++) g.record(true);
    g.record(false);
    expect(g.failureRate()).toBeCloseTo(0.05, 10);
    expect(g.level()).toBe('none');
    const g2 = new SupplyQueryGuard();
    for (let i = 0; i < 18; i++) g2.record(true);
    g2.record(false);
    g2.record(false);
    expect(g2.failureRate()).toBeCloseTo(0.1, 10);
    expect(g2.level()).toBe('cache');
    expect(escalate('none')).toBe('cache');
    expect(escalate('cache')).toBe('digest');
    expect(escalate('digest')).toBe('manual');
    expect(escalate('manual')).toBe('manual');
  });

  it('工具失败阈值：3 次 noteToolFailure（分母 10）→ toolOverThreshold=true；2 次（分母 10）→ false；rate 0.30 恰触发', () => {
    expect(TOOL_FAIL_COUNT_THRESHOLD).toBe(3);
    expect(TOOL_FAIL_RATE_THRESHOLD).toBeCloseTo(0.3, 10);
    const g = new SupplyQueryGuard();
    for (let i = 0; i < 10; i++) g.record(true);
    g.noteToolFailure();
    g.noteToolFailure();
    expect(g.toolOverThreshold()).toBe(false);
    g.noteToolFailure();
    expect(g.toolFailCount()).toBe(3);
    expect(g.toolFailRate()).toBeCloseTo(0.3, 10);
    expect(g.toolOverThreshold()).toBe(true);
  });

  it('digest 标注：queryWorldviewDigest origin 含 digest；未绑定书 → undefined', () => {
    const desc = '世界观原文';
    const book = seedBook(desc, false);
    // 未绑定 → undefined
    expect(queryWorldviewDigest(db, book.id)).toBeUndefined();
    const prof = saveWorldviewDigestProfile(db, { name: '摘要', sourceHash: 'h', digest: '蒸馏后的世界观摘要' });
    db.prepare('UPDATE books SET worldview_digest_id = ? WHERE id = ?').run(prof.id, book.id);
    const d = queryWorldviewDigest(db, book.id);
    expect(d).toBeDefined();
    expect(d!.text).toBe('蒸馏后的世界观摘要');
    expect(d!.origin).toContain('digest');
  });
});
