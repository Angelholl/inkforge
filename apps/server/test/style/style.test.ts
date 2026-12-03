import { describe, expect, it } from 'vitest';
import { pickFewShotSamples, sampleReferenceText } from '../../src/style/sample';
import { pickStyleSamples, renderStyleBlock } from '../../src/style/inject';
import { computeStyleMetrics, driftOverBandItems, type StyleMetrics } from '../../src/style/metrics';

describe('sampleReferenceText', () => {
  it('确定性（两次 deep equal）', () => {
    const text = '甲'.repeat(50000);
    expect(sampleReferenceText(text)).toEqual(sampleReferenceText(text));
  });

  it('40 块取 20；20 块以内全取', () => {
    const text = '甲乙丙丁'.repeat(10000); // 40000 字 → segmentChars 1000 → 40 块
    const picked = sampleReferenceText(text, { segmentChars: 1000, maxSegments: 20 });
    expect(picked.length).toBe(20);
    expect(picked.every((p) => p.length <= 1000)).toBe(true);
    const few = sampleReferenceText('甲'.repeat(15000), { segmentChars: 1000, maxSegments: 20 });
    expect(few.length).toBe(15); // 15 块全取
  });
});

describe('pickFewShotSamples', () => {
  it('滑窗均匀取 count 段，确定性', () => {
    const text = '正文段落'.repeat(200); // 800 字
    const a = pickFewShotSamples(text, { count: 4, minChars: 200, maxChars: 400 });
    const b = pickFewShotSamples(text, { count: 4, minChars: 200, maxChars: 400 });
    expect(a).toEqual(b);
    expect(a.length).toBe(4);
    expect(a.every((s) => s.length >= 200 && s.length <= 400)).toBe(true);
  });

  it('文本不足 minChars → []', () => {
    expect(pickFewShotSamples('太短', { minChars: 200 })).toEqual([]);
  });
});

describe('pickStyleSamples + renderStyleBlock', () => {
  const samples = [1, 2, 3, 4, 5].map((i) => ({ id: `s${i}`, text: `片段${i}` }));

  it('len=3 时 ch1 与 ch4 选样 deep equal（轮换周期）', () => {
    const three = samples.slice(0, 3);
    expect(pickStyleSamples(three, 1)).toEqual(pickStyleSamples(three, 4));
    expect(pickStyleSamples(three, 1)).toEqual([three[0], three[1], three[2]]);
    expect(pickStyleSamples(three, 2)).toEqual([three[1], three[2], three[0]]);
  });

  it('len=5 时 ch2 → [s2,s3,s4]', () => {
    expect(pickStyleSamples(samples, 2).map((s) => s.id)).toEqual(['s2', 's3', 's4']);
  });

  it('renderStyleBlock 预算截断', () => {
    const block = renderStyleBlock('规则行', samples, 50);
    expect(block.length).toBeLessThanOrEqual(50);
    const full = renderStyleBlock('规则行', samples, 10000);
    expect(full).toContain('片段5');
  });
});

describe('computeStyleMetrics', () => {
  it('10 句 × 10 字 → medianSentenceLen 10', () => {
    const text = Array.from({ length: 10 }, () => '字'.repeat(10)).join('。') + '。';
    const m = computeStyleMetrics(text);
    expect(m.medianSentenceLen).toBe(10);
  });

  it('1/3 引号内容 → dialogueRatio ≈ 0.33', () => {
    const text = '他说：“这是引号内的话，一共十五个字左右吧”。' + '这是叙述文字没有对话，凑足两倍长度以获得三分之一比例。'.repeat(2);
    const m = computeStyleMetrics(text);
    expect(m.dialogueRatio).toBeGreaterThan(0.2);
    expect(m.dialogueRatio).toBeLessThan(0.5);
  });

  it('driftOverBandItems：超带计数与 0 基准跳过', () => {
    const ref = { medianSentenceLen: 10, p90SentenceLen: 20, dialogueRatio: 0, uniqueCharRatio: 0 };
    const draft = '短。'.repeat(5); // median 1 → |1-10|/10=0.9 超带
    const d = driftOverBandItems(draft, ref);
    expect(d.overBandItems).toBe(2); // median + p90，dialogue/unique 基准 0 跳过（Task-02 断言迁移）
    expect(d.items.join(';')).toContain('句长p90');
    expect(d.items.join(';')).toContain('句长中位数');
  });

  it('driftOverBandItems：仅 p90 超带（名序首项句长中位数，本例仅第 2 项入列）', () => {
    const ref = { medianSentenceLen: 10, p90SentenceLen: 60, dialogueRatio: 0, uniqueCharRatio: 0 };
    const draft = '甲乙丙丁戊己庚辛壬癸。'.repeat(20); // 20 句每句 10 字：median=10 带内，p90=10 vs base=60 超带
    const d = driftOverBandItems(draft, ref);
    expect(d.overBandItems).toBe(1);
    expect(d.items[0].startsWith('句长p90')).toBe(true);
    expect(d.details).toContain('超带');
  });

  it('driftOverBandItems：ref 缺 p90 键（旧档案）→ undefined 守卫跳过，不产生 NaN 恒超带', () => {
    const ref = { medianSentenceLen: 10, dialogueRatio: 0, uniqueCharRatio: 0 } as StyleMetrics;
    const draft = '甲乙丙丁戊己庚辛壬癸。'.repeat(20); // median=10 vs base=10 带内；p90 undefined 守卫跳过
    const d = driftOverBandItems(draft, ref);
    expect(d.items.join(';')).not.toContain('句长p90');
    expect(d.overBandItems).toBe(0);
  });
});

describe('driftOverBandItems 第三可选参 band（L4-A）', () => {
  it('band=0.2 收紧超带项；缺省 0.4 行为不变（既有断言即锚）', () => {
    const ref: StyleMetrics = { medianSentenceLen: 10, p90SentenceLen: 10, dialogueRatio: 0, uniqueCharRatio: 0 };
    const draft = '甲乙丙丁戊己庚辛壬癸甲乙丙。'.repeat(20); // 20 句每句 13 字：|13-10|/10=0.3
    const dflt = driftOverBandItems(draft, ref);
    expect(dflt.overBandItems).toBe(0); // 0.3 ≤ 0.4 缺省带内（行为不变锚）
    const tight = driftOverBandItems(draft, ref, 0.2);
    expect(tight.overBandItems).toBe(2); // median+p90 均 0.3>0.2 超带
    expect(tight.items[0].startsWith('句长中位数')).toBe(true);
  });
});
