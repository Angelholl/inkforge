import { describe, expect, it } from 'vitest';
import {
  BRACKET_TAG_RE,
  CHAPTER_COUNT_CAP,
  CHAPTER_COUNT_HINT_BIG,
  CHAPTER_COUNT_HINT_TREE,
  clampChapterCount,
  collapseWhitespace,
  countChars,
} from '../src/text';

describe('countChars', () => {
  it('空串与纯空白（含全角空格）计数为 0', () => {
    expect(countChars('')).toBe(0);
    expect(countChars(' \t\r\n\u3000')).toBe(0);
  });
  it('去全部空白后计数', () => {
    expect(countChars('甲 乙\n丙')).toBe(3);
    expect(countChars('abc')).toBe(3);
  });
});

describe('collapseWhitespace', () => {
  it('空串与纯空白归一为空串', () => {
    expect(collapseWhitespace('')).toBe('');
    expect(collapseWhitespace(' \t\r\n\u3000 ')).toBe('');
  });
  it('连续混合空白（tab/换行/全角空格）压成单空格', () => {
    expect(collapseWhitespace('甲\t乙\n  丙\u3000丁')).toBe('甲 乙 丙 丁');
  });
  it('首尾空白去除', () => {
    expect(collapseWhitespace('  甲乙  ')).toBe('甲乙');
  });
  it('无空白串原样返回', () => {
    expect(collapseWhitespace('甲乙丙')).toBe('甲乙丙');
  });
});

describe('BRACKET_TAG_RE', () => {
  it('合法标签行匹配，多空白分隔时 m[1]=resolved、m[2]=描述', () => {
    const m = BRACKET_TAG_RE.exec('[resolved]   甲乙');
    expect(m).not.toBeNull();
    expect(m![1]).toBe('resolved');
    expect(m![2]).toBe('甲乙');
  });
  it('有标签无描述段不匹配', () => {
    expect(BRACKET_TAG_RE.test('[planted]')).toBe(false);
  });
  it('未收录标签值不匹配', () => {
    expect(BRACKET_TAG_RE.test('[frozen] 甲')).toBe(false);
  });
  it('零空白分隔（标签紧贴描述）仍匹配', () => {
    const m = BRACKET_TAG_RE.exec('[planted]甲乙');
    expect(m![1]).toBe('planted');
    expect(m![2]).toBe('甲乙');
  });
});

describe('chapterCount 钳制（DEC-2026-1130-02）', () => {
  it('clampChapterCount 边界钉值', () => {
    expect(clampChapterCount(200, 12)).toBe(200);
    expect(clampChapterCount(201, 12)).toBe(200);
    expect(clampChapterCount(51, 12)).toBe(51);
    expect(clampChapterCount(0, 12)).toBe(12);
    expect(clampChapterCount(-3, 12)).toBe(12);
    expect(clampChapterCount(0.4, 12)).toBe(1);
    expect(clampChapterCount(Number.NaN, 12)).toBe(12);
    expect(clampChapterCount(Number.POSITIVE_INFINITY, 12)).toBe(12);
    expect(clampChapterCount(12.4, 12)).toBe(12);
    expect(clampChapterCount(12.5, 12)).toBe(13);
  });
  it('常量钉值', () => {
    expect(CHAPTER_COUNT_CAP).toBe(200);
    expect(CHAPTER_COUNT_HINT_TREE).toBe('上限 200 · 600s 内甜区 ≤150 章');
    expect(CHAPTER_COUNT_HINT_BIG).toBe('上限 200 · N=200 本地约 40 分钟，可中途取消');
  });
});
