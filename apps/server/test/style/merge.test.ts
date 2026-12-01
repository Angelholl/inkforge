import { describe, expect, it } from 'vitest';
import { DIM_SOURCE_COEXIST, DIM_SOURCE_NONE, STYLE_AXES, STYLE_DIMENSIONS, type StyleAxis, type StyleDimension, type StyleTermDto } from '@inkforge/shared';
import type { StyleSample } from '../../src/style/distill';
import {
  buildStyleBundle,
  contentFromProfileRow,
  mergeStyleProfiles,
  normalizeDimsSource,
  parseStyleBundle,
  type StyleBundleV2,
  type StyleProfileContent,
} from '../../src/style/merge';

const fullDims = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, `${d}的画像描述`])) as Record<StyleDimension, string>;
const fullAxes = Object.fromEntries(STYLE_AXES.map((a) => [a, 50])) as Record<StyleAxis, number>;

function prof(over: Partial<StyleProfileContent> = {}): StyleProfileContent {
  return { version: 1, metricsJson: '', rulesText: '', dims: {}, axes: {}, terms: [], samples: [], ...over };
}

function bundle(over: {
  primaryProfileId?: string;
  auxProfileIds?: string[];
  dimsSource?: Record<string, string>;
  profiles?: Record<string, StyleProfileContent>;
  boundAt?: string;
}): StyleBundleV2 {
  return buildStyleBundle({
    primaryProfileId: over.primaryProfileId ?? 'p1',
    auxProfileIds: over.auxProfileIds ?? [],
    dimsSource: over.dimsSource ?? {},
    profiles: over.profiles ?? { p1: prof({ dims: { ...fullDims }, axes: { ...fullAxes }, samples: [{ id: 's0', text: 't0' }, { id: 's1', text: 't1' }, { id: 's2', text: 't2' }, { id: 's3', text: 't3' }] }) },
    boundAt: over.boundAt ?? '2026-01-01T00:00:00.000Z',
  });
}

describe('mergeStyleProfiles 风格合并纯函数', () => {
  it('单主档案：七维全主、六轴原值、样本池取尽 4（席位 6，Task-06）', () => {
    const axes = { ...fullAxes, 叙述温度: 70, 幽默: 80 };
    const b = bundle({ profiles: { p1: prof({ dims: { ...fullDims }, axes, samples: [{ id: 's0', text: 't0' }, { id: 's1', text: 't1' }, { id: 's2', text: 't2' }, { id: 's3', text: 't3' }] }) } });
    const m = mergeStyleProfiles(b, 1);
    for (const d of STYLE_DIMENSIONS) expect(m.dims[d]).toBe(`${d}的画像描述`);
    expect(m.axes).toEqual(axes);
    expect(m.samples).toHaveLength(4); // 池 4<席位 6 → min 封顶取尽（Task-06）
    expect(m.primaryMetricsJson).toBe('');
  });

  it('双档案均分：主 70 / 辅 56 → 63（权重不再由维数派生，DEC-2026-1129-01④）', () => {
    const dimsA = { 语言与描写: 'A对话；A描写', 结构与节奏: 'A节奏', 情感基调: 'A情感' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 叙述方式: 'B写作', 特色词汇: 'B词汇', 结构与节奏: 'B章节' } as Partial<Record<StyleDimension, string>>;
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' },
      profiles: {
        pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 } }),
        pB: prof({ dims: dimsB, axes: { ...fullAxes, 叙述温度: 56 } }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63); // (70+56)/2
    expect(m.dims['叙述方式']).toBe('B写作');
    expect(m.dims['结构与节奏']).toBe('B章节');
  });

  it('六维全辅映射：均分 (70+56)/2=63（主保底随 legacy 计权退役）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, 'pB'])),
      profiles: {
        pA: prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 70 } }),
        pB: prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 56 } }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63);
  });

  it('辅档案缺轴值 → 该轴在有余值档案间重归一', () => {
    const dimsA = { 语言与描写: 'A对话；A描写', 结构与节奏: 'A节奏', 情感基调: 'A情感' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 叙述方式: 'B写作', 特色词汇: 'B词汇', 结构与节奏: 'B章节' } as Partial<Record<StyleDimension, string>>;
    const axesB = { ...fullAxes } as Partial<Record<StyleAxis, number>>;
    delete axesB['叙述温度'];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' },
      profiles: {
        pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 } }),
        pB: prof({ dims: dimsB, axes: axesB }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(70);
  });

  it('规则合并：主全量保留，辅去重补充受 800 总预算封顶（预算内追加）', () => {
    const main700 = '甲'.repeat(700);
    const b1 = bundle({ profiles: { p1: prof({ rulesText: main700 }), p2: prof({ rulesText: '乙'.repeat(30) }) }, auxProfileIds: ['p2'] });
    const m1 = mergeStyleProfiles(b1, 1);
    expect(m1.rulesText.length).toBe(700 + 1 + 30);
  });

  it('辅行超 800 封顶：break 当前辅档案不再补', () => {
    const main700 = '丙'.repeat(700);
    const b2 = bundle({ profiles: { p1: prof({ rulesText: main700 }), p2: prof({ rulesText: `${main700}\n${'丁'.repeat(120)}` }) }, auxProfileIds: ['p2'] });
    const m2 = mergeStyleProfiles(b2, 1);
    expect(m2.rulesText).toBe(main700); // 首行重复跳过；次行 700+1+120=821>800 → break
  });

  it('主 rulesText 超 800：全量保留且不补辅', () => {
    const main850 = '戊'.repeat(850);
    const b = bundle({ profiles: { p1: prof({ rulesText: main850 }), p2: prof({ rulesText: '己'.repeat(20) }) }, auxProfileIds: ['p2'] });
    const m = mergeStyleProfiles(b, 1);
    expect(m.rulesText).toBe(main850);
  });

  it('术语并集主优先、上限 10 条', () => {
    const mainTerms: StyleTermDto[] = Array.from({ length: 8 }, (_, i) => ({ term: `主术语${i}`, note: `注${i}` }));
    const auxTerms: StyleTermDto[] = [
      { term: '主术语6', note: '辅重复注' },
      { term: '主术语7', note: '辅重复注' },
      { term: '辅新词1', note: '辅注1' },
      { term: '辅新词2', note: '辅注2' },
    ];
    const b = bundle({ profiles: { p1: prof({ terms: mainTerms }), p2: prof({ terms: auxTerms }) }, auxProfileIds: ['p2'] });
    const m = mergeStyleProfiles(b, 1);
    expect(m.terms).toHaveLength(10);
    expect(m.terms.slice(0, 8)).toEqual(mainTerms);
    expect(m.terms[8]).toEqual({ term: '辅新词1', note: '辅注1' });
    expect(m.terms[9]).toEqual({ term: '辅新词2', note: '辅注2' });
  });

  it('freqTerms 并集主优先、上限 10 条；缺字段按 [] 兜底（DEC-2026-1120-06）', () => {
    const mainFreq: StyleTermDto[] = Array.from({ length: 8 }, (_, i) => ({ term: `主高频${i}`, note: `注${i}` }));
    const auxFreq: StyleTermDto[] = [
      { term: '主高频6', note: '辅重复注' },
      { term: '主高频7', note: '辅重复注' },
      { term: '辅高频1', note: '辅注1' },
      { term: '辅高频2', note: '辅注2' },
    ];
    const b = bundle({ profiles: { p1: prof({ freqTerms: mainFreq }), p2: prof({ freqTerms: auxFreq }) }, auxProfileIds: ['p2'] });
    const m = mergeStyleProfiles(b, 1);
    expect(m.freqTerms).toHaveLength(10);
    expect(m.freqTerms.slice(0, 8)).toEqual(mainFreq);
    expect(m.freqTerms[8]).toEqual({ term: '辅高频1', note: '辅注1' });
    expect(m.freqTerms[9]).toEqual({ term: '辅高频2', note: '辅注2' });
    // 双方均无 freqTerms（旧档案）→ []
    const none = mergeStyleProfiles(bundle({ auxProfileIds: ['p2'] }), 1);
    expect(none.freqTerms).toEqual([]);
  });

  it('样本席位均分：6 席 2 档案 → A3+B2（池容量封顶取尽不重复，Task-06；余数平手按绑定序主先，DEC-2026-1129-01④）', () => {
    const dimsA = { 语言与描写: 'A对话；A描写', 结构与节奏: 'A节奏', 情感基调: 'A情感' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 叙述方式: 'B写作', 特色词汇: 'B词汇', 结构与节奏: 'B章节' } as Partial<Record<StyleDimension, string>>;
    const poolA: StyleSample[] = [{ id: 'a0', text: 'xa0' }, { id: 'a1', text: 'xa1' }, { id: 'a2', text: 'xa2' }];
    const poolB: StyleSample[] = [{ id: 'b0', text: 'xb0' }, { id: 'b1', text: 'xb1' }];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' },
      profiles: { pA: prof({ dims: dimsA, samples: poolA }), pB: prof({ dims: dimsB, samples: poolB }) },
    });
    const m = mergeStyleProfiles(b, 1);
    const ids = m.samples.map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('pA:'))).toHaveLength(3);
    expect(ids.filter((id) => id.startsWith('pB:'))).toHaveLength(2);
    // id 命名空间前缀且不改池内原对象
    expect(ids.every((id) => id.includes(':'))).toBe(true);
    expect(poolA[0].id).toBe('a0');
  });

  it('样本逐章轮转（6 席）：chapterNo=1 → pA [s0,s1,s2]+顺延 s3，chapterNo=2 → pA [s1,s2,s3]+顺延 s0', () => {
    const dimsA = { 结构与节奏: 'A节奏', 语言与描写: 'A对话' } as Partial<Record<StyleDimension, string>>;
    const poolA: StyleSample[] = [{ id: 's0', text: 'x0' }, { id: 's1', text: 'x1' }, { id: 's2', text: 'x2' }, { id: 's3', text: 'x3' }];
    const poolB: StyleSample[] = [{ id: 'b0', text: 'xb0' }];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 语言与描写: 'pB' },
      profiles: { pA: prof({ dims: dimsA, samples: poolA }), pB: prof({ dims: { 语言与描写: 'B描写' }, samples: poolB }) },
    });
    const m1 = mergeStyleProfiles(b, 1);
    const idsA1 = m1.samples.map((s) => s.id).filter((id) => id.startsWith('pA:'));
    expect(idsA1).toEqual(['pA:s0', 'pA:s1', 'pA:s2', 'pA:s3']); // 席位 6：exact 3/3 → pA min(3,4)=3 + 顺延 +1（B 池 1 已尽）
    const m2 = mergeStyleProfiles(b, 2);
    const idsA2 = m2.samples.map((s) => s.id).filter((id) => id.startsWith('pA:'));
    expect(idsA2).toEqual(['pA:s1', 'pA:s2', 'pA:s3', 'pA:s0']); // 轮转起点随章号平移，顺延同型
  });

  it('辅样本不足 → 空缺席位顺延主池（6 席下主池取尽=4，Task-06）', () => {
    const poolA: StyleSample[] = [{ id: 'a0', text: 'xa0' }, { id: 'a1', text: 'xa1' }, { id: 'a2', text: 'xa2' }, { id: 'a3', text: 'xa3' }];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, 'pB'])),
      profiles: { pA: prof({ dims: { ...fullDims }, samples: poolA }), pB: prof({ dims: { ...fullDims }, samples: [] }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.samples).toHaveLength(4); // pA exact=3 + 顺延取尽池内第 4 条（B 池空无补）
    expect(m.samples.map((s) => s.id)).toEqual(['pA:a0', 'pA:a1', 'pA:a2', 'pA:a3']);
  });

  it('V1 旧快照适配：单主七维全主、注入形状齐备', () => {
    const raw = JSON.stringify({
      profileId: 'p1',
      version: 1,
      rulesJson: '{"rulesText":"R","dims":{},"axes":{},"terms":[]}',
      samplesJson: '[{"id":"s0","text":"t"}]',
      boundAt: '2026-01-02T00:00:00.000Z',
    });
    const b = parseStyleBundle(raw);
    expect(b).toBeDefined();
    const m = mergeStyleProfiles(b!, 1);
    expect(m.rulesText).toBe('R');
    expect(m.samples).toHaveLength(1);
    expect(m.samples[0]).toEqual({ id: 'p1:s0', text: 't' });
    const norm = normalizeDimsSource(b!.dimsSource, b!.primaryProfileId);
    for (const d of STYLE_DIMENSIONS) expect(norm[d]).toBe('p1');
    for (const d of STYLE_DIMENSIONS) expect(typeof m.dims[d]).toBe('string');
    expect(m.terms).toEqual([]);
    expect(typeof m.axes).toBe('object');
    expect(m.primaryMetricsJson).toBe('');
  });

  it('损坏快照 JSON → undefined', () => {
    expect(parseStyleBundle('not-json{')).toBeUndefined();
    expect(parseStyleBundle(null)).toBeUndefined();
    expect(parseStyleBundle(undefined)).toBeUndefined();
    expect(parseStyleBundle('{"rulesJson":"{}"}')).toBeUndefined();
  });

  it('normalizeDimsSource：缺键/越权值/空串全归主', () => {
    const norm = normalizeDimsSource({ 对话: 'pX', 描写: '', 节奏: 'p1' }, 'p1');
    for (const d of STYLE_DIMENSIONS) expect(norm[d]).toBe('p1');
  });

  it('辅映射维文本空回落主（dims 语义不受退役影响）、轴均分 (70+56)/2=63', () => {
    const dimsA = { ...fullDims };
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: Object.fromEntries(['叙述方式', '特色词汇', '结构与节奏'].map((d) => [d, 'pB'])),
      profiles: {
        pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 } }),
        pB: prof({ dims: { 叙述方式: '', 特色词汇: '', 结构与节奏: '' }, axes: { ...fullAxes, 叙述温度: 56 } }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63);
    expect(m.dims['叙述方式']).toBe('叙述方式的画像描述');
  });

  it('等权下任一档案有轴值即参与：主缺该轴 → 取辅档原值 56；全员缺值 → 不写入', () => {
    const dimsB = { 结构与节奏: 'B节奏；B章节', 语言与描写: 'B对话；B描写', 情感基调: 'B情感', 叙述方式: 'B写作', 特色词汇: 'B词汇' } as Partial<Record<StyleDimension, string>>;
    const axesA = { ...fullAxes } as Partial<Record<StyleAxis, number>>;
    delete axesA['叙述温度'];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: {},
      profiles: {
        pA: prof({ dims: { 结构与节奏: 'A节奏', 语言与描写: 'A对话' }, axes: axesA }),
        pB: prof({ dims: dimsB, axes: { ...fullAxes, 叙述温度: 56 } }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(56);
    expect(m.axes['幽默']).toBe(50);
    // 全员缺值 → 不写入
    const axesA2 = { ...fullAxes } as Partial<Record<StyleAxis, number>>;
    delete axesA2['幽默'];
    delete axesA2['叙述温度'];
    const axesB2 = { ...fullAxes, 叙述温度: 56 } as Partial<Record<StyleAxis, number>>;
    delete axesB2['幽默'];
    const b2 = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: {},
      profiles: {
        pA: prof({ dims: { 结构与节奏: 'A节奏' }, axes: axesA2 }),
        pB: prof({ dims: dimsB, axes: axesB2 }),
      },
    });
    const m2 = mergeStyleProfiles(b2, 1);
    expect('幽默' in m2.axes).toBe(false);
    expect(m2.axes['叙述温度']).toBe(56); // 仅 pB 有值 → 原值
  });

  it('规则多辅：B 行超预算 break、C 短行仍可补入', () => {
    const main300 = '甲'.repeat(300);
    const b = bundle({
      primaryProfileId: 'pA',
      profiles: {
        pA: prof({ rulesText: main300 }),
        pB: prof({ rulesText: '乙'.repeat(520) }), // 800 封顶下仍超预算：300+1+520=821>800 → break（DEC-2026-1120-10 冲击清单漏列项主审补录）
        pC: prof({ rulesText: '丙'.repeat(60) }),
      },
      auxProfileIds: ['pB', 'pC'],
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.rulesText.length).toBe(361);
    expect(m.rulesText).not.toContain('乙');
    expect(m.rulesText.endsWith('丙'.repeat(60))).toBe(true);
  });

  it('样本顺延多轮循环（6 席）：A 池 1/B 池 0/C 池 5 → A1+C5（C 池取尽补满，Task-06）', () => {
    const dimsA = { 结构与节奏: 'A节奏', 语言与描写: 'A对话；A描写' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 情感基调: 'B情感', 叙述方式: 'B写作' } as Partial<Record<StyleDimension, string>>;
    const dimsC = { 特色词汇: 'C词汇', 结构与节奏: 'C章节' } as Partial<Record<StyleDimension, string>>;
    const poolA: StyleSample[] = [{ id: 'a0', text: 'xa0' }];
    const poolC: StyleSample[] = [{ id: 'c0', text: 'xc0' }, { id: 'c1', text: 'xc1' }, { id: 'c2', text: 'xc2' }, { id: 'c3', text: 'xc3' }, { id: 'c4', text: 'xc4' }];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB', 'pC'],
      dimsSource: { ...dimsB, ...dimsC },
      profiles: { pA: prof({ dims: dimsA, samples: poolA }), pB: prof({ dims: dimsB, samples: [] }), pC: prof({ dims: dimsC, samples: poolC }) },
    });
    const m = mergeStyleProfiles(b, 1);
    const ids = m.samples.map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('pA:'))).toHaveLength(1);
    expect(ids.filter((id) => id.startsWith('pB:'))).toHaveLength(0);
    expect(ids.filter((id) => id.startsWith('pC:'))).toHaveLength(5); // exact 2/2/2 → A1+B0+C2，顺延循环 C 独力补至 6（A/B 池已尽）
    expect(ids).toEqual(['pA:a0', 'pC:c0', 'pC:c1', 'pC:c2', 'pC:c3', 'pC:c4']);
  });

  it('辅列表含主去重：同一档案不双计权重与样本', () => {
    const p = prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 70 }, samples: [{ id: 's0', text: 'x0' }, { id: 's1', text: 'x1' }, { id: 's2', text: 'x2' }, { id: 's3', text: 'x3' }] });
    const withDup = mergeStyleProfiles(bundle({ primaryProfileId: 'p1', auxProfileIds: ['p1'], profiles: { p1: p } }), 1);
    const pure = mergeStyleProfiles(bundle({ primaryProfileId: 'p1', auxProfileIds: [], profiles: { p1: p } }), 1);
    expect(withDup).toEqual(pure);
  });

  it('contentFromProfileRow：坏 JSON/缺键降级空内容不抛', () => {
    const c = contentFromProfileRow({ version: 3, rules_json: 'not-json{', samples_json: 'x', metrics_json: '' });
    expect(c.rulesText).toBe('');
    expect(c.dims).toEqual({ 语言与描写: '', 特色词汇: '', 结构与节奏: '', 情感基调: '', 尺度: '', 叙述方式: '' });
    expect(c.axes).toEqual({});
    expect(c.terms).toEqual([]);
    expect(c.samples).toEqual([]);
    expect(c.version).toBe(3);
    expect(c.metricsJson).toBe('');
  });

  it('确定性：同输入两次 deep-equal + profiles 键序置换输出不变', () => {
    const dimsA = { 结构与节奏: 'A节奏', 语言与描写: 'A对话' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 语言与描写: 'B描写' } as Partial<Record<StyleDimension, string>>;
    const profiles: Record<string, StyleProfileContent> = {
      pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 }, samples: [{ id: 'a0', text: 'xa0' }, { id: 'a1', text: 'xa1' }] }),
      pB: prof({ dims: dimsB, axes: { ...fullAxes, 叙述温度: 56 }, samples: [{ id: 'b0', text: 'xb0' }] }),
    };
    const b1 = bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: { 语言与描写: 'pB' }, profiles });
    const r1 = mergeStyleProfiles(b1, 1);
    const r2 = mergeStyleProfiles(b1, 1);
    expect(r2).toEqual(r1);
    const b2 = bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: { 语言与描写: 'pB' }, profiles: { pB: profiles.pB, pA: profiles.pA } });
    expect(mergeStyleProfiles(b2, 1)).toEqual(r1);
  });
});

describe('均分语义（DEC-2026-1129-01④，weights 字段与 legacy 计权退役）', () => {
  /** 与「双档案均分」同型的基准 fixture：主 pA 叙述温度 70、辅 pB 56。 */
  function abProfiles(samplesA = false, samplesB = false): Record<string, StyleProfileContent> {
    const dimsA = { 语言与描写: 'A对话；A描写', 结构与节奏: 'A节奏', 情感基调: 'A情感' } as Partial<Record<StyleDimension, string>>;
    const dimsB = { 叙述方式: 'B写作', 特色词汇: 'B词汇', 结构与节奏: 'B章节' } as Partial<Record<StyleDimension, string>>;
    const poolA: StyleSample[] = [{ id: 'a0', text: 'xa0' }, { id: 'a1', text: 'xa1' }, { id: 'a2', text: 'xa2' }, { id: 'a3', text: 'xa3' }];
    const poolB: StyleSample[] = [{ id: 'b0', text: 'xb0' }, { id: 'b1', text: 'xb1' }];
    return {
      pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 }, samples: samplesA ? poolA : [] }),
      pB: prof({ dims: dimsB, axes: { ...fullAxes, 叙述温度: 56 }, samples: samplesB ? poolB : [] }),
    };
  }

  it('均分六轴：(70+56)/2=63；七维文本不受影响（B 维照常注入）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' },
      profiles: abProfiles(),
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63);
    expect(m.dims['叙述方式']).toBe('B写作');
    expect(m.dims['结构与节奏']).toBe('B章节');
  });

  it('均分样本席位：2 档案 6 席 → pA 4 席 pB 2 席（池容量封顶+顺延主先，Task-06）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' },
      profiles: abProfiles(true, true),
    });
    const m = mergeStyleProfiles(b, 1);
    const ids = m.samples.map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('pA:'))).toHaveLength(4); // exact 3/3 → A min(3,4)=3 + 顺延 +1；B min(3,2)=2
    expect(ids.filter((id) => id.startsWith('pB:'))).toHaveLength(2);
  });

  it('旧快照残留 weights 键 → parse 剥弃、合并结果与无键一致（dead key 钉）', () => {
    const b = bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: { 叙述方式: 'pB', 特色词汇: 'pB', 结构与节奏: 'pB' }, profiles: abProfiles(true, true) });
    // 手写注入已退役的 weights 键（模拟 0011 时代旧快照）
    const legacyRaw = JSON.stringify({ ...JSON.parse(JSON.stringify(b)), weights: { pA: 70, pB: 30 } });
    const parsed = parseStyleBundle(legacyRaw);
    expect(parsed).toBeDefined();
    expect((parsed as unknown as Record<string, unknown>).weights).toBeUndefined();
    expect(mergeStyleProfiles(parsed!, 1)).toEqual(mergeStyleProfiles(b, 1));
  });

  it('新快照序列化：JSON 恒不含 weights 键（build 与 parse 往返后仍无键）', () => {
    const b = bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: {} });
    expect(JSON.stringify(b)).not.toContain('"weights"');
    const round = parseStyleBundle(JSON.stringify(b))!;
    expect(JSON.stringify(round)).not.toContain('"weights"');
  });

  it('三档案均分：轴=round(平均)（70/56/50 → 59），席位 exact 各 2 但池各 1 → 各取尽 1（Task-06）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB', 'pC'],
      dimsSource: { 叙述方式: 'pB', 特色词汇: 'pC' },
      profiles: {
        pA: prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 70 }, samples: [{ id: 'a0', text: 'xa0' }] }),
        pB: prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 56 }, samples: [{ id: 'b0', text: 'xb0' }] }),
        pC: prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: 50 }, samples: [{ id: 'c0', text: 'xc0' }] }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(59); // (70+56+50)/3=58.67 → 59
    const ids = m.samples.map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('pA:'))).toHaveLength(1);
    expect(ids.filter((id) => id.startsWith('pB:'))).toHaveLength(1);
    expect(ids.filter((id) => id.startsWith('pC:'))).toHaveLength(1);
  });

  it('四档案均分：轴=round(平均)（70/56/56/70 → 63），席位各池 1 全取（6 席取不尽=4，Task-06）', () => {
    const mk = (name: string, temp: number) => prof({ dims: { ...fullDims }, axes: { ...fullAxes, 叙述温度: temp }, samples: [{ id: `${name}-s0`, text: 'x' }] });
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB', 'pC', 'pD'],
      dimsSource: { 特色词汇: 'pC', 叙述方式: 'pD' },
      profiles: { pA: mk('pA', 70), pB: mk('pB', 56), pC: mk('pC', 56), pD: mk('pD', 70) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63); // (70+56+56+70)/4=63
    const ids = m.samples.map((s) => s.id);
    expect(ids).toEqual(['pA:pA-s0', 'pB:pB-s0', 'pC:pC-s0', 'pD:pD-s0']); // exact 1.5×4 → floor 各 1，池各 1 全取；顺延无从进行（Task-06）
  });

  it('均分下席位顺延：B 池空 → 主池取尽 4（6 席补不满，Task-06）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 叙述方式: 'pB' },
      profiles: {
        pA: prof({ dims: { ...fullDims }, axes: { ...fullAxes }, samples: [{ id: 'a0', text: 'x0' }, { id: 'a1', text: 'x1' }, { id: 'a2', text: 'x2' }, { id: 'a3', text: 'x3' }] }),
        pB: prof({ dims: { ...fullDims }, axes: { ...fullAxes }, samples: [] }),
      },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.samples.map((s) => s.id)).toEqual(['pA:a0', 'pA:a1', 'pA:a2', 'pA:a3']); // exact 3 + 顺延取尽池第 4 条（Task-06）
  });

  it('单档案：均分退化=原值、样本池取尽 4（席位 6，Task-06）、dims 全主', () => {
    const p = prof({
      dims: { ...fullDims },
      axes: { ...fullAxes, 叙述温度: 70 },
      samples: [{ id: 's0', text: 'x0' }, { id: 's1', text: 'x1' }, { id: 's2', text: 'x2' }, { id: 's3', text: 'x3' }],
    });
    const m = mergeStyleProfiles(bundle({ primaryProfileId: 'p1', profiles: { p1: p } }), 1);
    expect(m.axes['叙述温度']).toBe(70);
    expect(m.samples).toHaveLength(4); // 池 4<席位 6 → min 封顶取尽（Task-06）
    for (const d of STYLE_DIMENSIONS) expect(m.dims[d]).toBe(`${d}的画像描述`);
  });

  it('单档案池 8 样本 ≥ 席位 6：取满 6、id 命名空间前缀形态不变（Task-06）', () => {
    const pool = Array.from({ length: 8 }, (_, i) => ({ id: `s${i}`, text: `x${i}` }));
    const m = mergeStyleProfiles(bundle({ primaryProfileId: 'p1', profiles: { p1: prof({ dims: { ...fullDims }, axes: { ...fullAxes }, samples: pool }) } }), 1);
    expect(m.samples).toHaveLength(6);
    expect(m.samples.every((s) => s.id.startsWith('p1:'))).toBe(true); // ch1 startIdx=0 → s0..s5
    expect(m.samples.map((s) => s.id)).toEqual(['p1:s0', 'p1:s1', 'p1:s2', 'p1:s3', 'p1:s4', 'p1:s5']);
  });

  it('单档案池 4 样本 < 席位 6：顺延取尽不重复（Task-06）', () => {
    const pool = Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, text: `x${i}` }));
    const m = mergeStyleProfiles(bundle({ primaryProfileId: 'p1', profiles: { p1: prof({ dims: { ...fullDims }, axes: { ...fullAxes }, samples: pool }) } }), 1);
    expect(m.samples).toHaveLength(4);
    expect(new Set(m.samples.map((s) => s.id)).size).toBe(4); // 无重复样本
  });
});

describe('七维共存（DEC-2026-1118-03）', () => {
  it('共存维拼接：特色词汇=主辅按绑定序 "A词汇；B词汇"，单源维不受影响', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 特色词汇: DIM_SOURCE_COEXIST },
      profiles: { pA: prof({ dims: { 特色词汇: 'A词汇', 结构与节奏: 'A节奏' } }), pB: prof({ dims: { 特色词汇: 'B词汇' } }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.dims['特色词汇']).toBe('A词汇；B词汇');
    expect(m.dims['结构与节奏']).toBe('A节奏');
  });

  it('共存全等去重：辅文本与主全等 → 只出现一次（去重语义不受退役影响），轴均分 63（DEC-2026-1129-01④）', () => {
    const same = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, `${d}同文`])) as Partial<Record<StyleDimension, string>>;
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, DIM_SOURCE_COEXIST])),
      profiles: { pA: prof({ dims: same, axes: { ...fullAxes, 叙述温度: 70 } }), pB: prof({ dims: { ...same }, axes: { ...fullAxes, 叙述温度: 56 } }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.dims['特色词汇']).toBe('特色词汇同文'); // 无 '；' 拼接痕迹
    expect(m.axes['叙述温度']).toBe(63); // 均分：贡献记录已退役，权重恒等
  });

  it('共存均分：六维全共存主辅文本各异 → 恒等权 → 轴 63、样本 A3+B1（池容量封顶，Task-06）', () => {
    const dimsA = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, `A${d}`])) as Partial<Record<StyleDimension, string>>;
    const dimsB = Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, `B${d}`])) as Partial<Record<StyleDimension, string>>;
    const poolA: StyleSample[] = [{ id: 'a0', text: 'xa0' }, { id: 'a1', text: 'xa1' }, { id: 'a2', text: 'xa2' }];
    const poolB: StyleSample[] = [{ id: 'b0', text: 'xb0' }];
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, DIM_SOURCE_COEXIST])),
      profiles: { pA: prof({ dims: dimsA, axes: { ...fullAxes, 叙述温度: 70 }, samples: poolA }), pB: prof({ dims: dimsB, axes: { ...fullAxes, 叙述温度: 56 }, samples: poolB }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63); // (6×70+6×56)/12
    const ids = m.samples.map((s) => s.id);
    expect(ids.filter((id) => id.startsWith('pA:'))).toHaveLength(3); // exact 3/3；pA 池 3 取尽（Task-06）
    expect(ids.filter((id) => id.startsWith('pB:'))).toHaveLength(1); // pB 池 1 封顶，顺延无从补
    expect(m.dims['结构与节奏']).toBe('A结构与节奏；B结构与节奏');
  });

  it('共存单边空/全空：辅该维空 → 仅主文本；该维全空 → 空串不占注入行', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 特色词汇: DIM_SOURCE_COEXIST, 结构与节奏: DIM_SOURCE_COEXIST },
      profiles: { pA: prof({ dims: { 特色词汇: 'A词汇' } }), pB: prof({ dims: {} }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.dims['特色词汇']).toBe('A词汇');
    expect(m.dims['结构与节奏']).toBe('');
  });

  it('均分与共存正交：共存维拼接照常、轴均分 (70+56)/2=63（DEC-2026-1129-01④）', () => {
    const b = bundle({
      primaryProfileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 特色词汇: DIM_SOURCE_COEXIST },
      profiles: { pA: prof({ dims: { 特色词汇: 'A词汇' }, axes: { ...fullAxes, 叙述温度: 70 } }), pB: prof({ dims: { 特色词汇: 'B词汇' }, axes: { ...fullAxes, 叙述温度: 56 } }) },
    });
    const m = mergeStyleProfiles(b, 1);
    expect(m.axes['叙述温度']).toBe(63);
    expect(m.dims['特色词汇']).toBe('A词汇；B词汇');
  });
});

describe('七维不采用（DEC-2026-1124-04）', () => {
  it('哨兵维空文本零贡献：特色词汇=DIM_SOURCE_NONE → 该维恒空，其余维照常；axes/samples 与「来源文本空」对照组全等，对照组回落主档文本（分界钉）', () => {
    const profiles = {
      pA: prof({ dims: { 特色词汇: 'A词汇', 结构与节奏: 'A节奏' }, axes: { ...fullAxes, 叙述温度: 70 } }),
      pB: prof({ dims: { 特色词汇: '', 结构与节奏: 'B节奏' }, axes: { ...fullAxes, 叙述温度: 56 } }), // pB 特色词汇文本空
    };
    const sent = mergeStyleProfiles(
      bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: { 特色词汇: DIM_SOURCE_NONE, 结构与节奏: 'pB' }, profiles }), 1,
    );
    expect(sent.dims['特色词汇']).toBe(''); // 哨兵维空文本，不回落主档
    expect(sent.dims['结构与节奏']).toBe('B节奏'); // 其余维不受影响
    const ctrl = mergeStyleProfiles(
      bundle({ primaryProfileId: 'pA', auxProfileIds: ['pB'], dimsSource: { 特色词汇: 'pB', 结构与节奏: 'pB' }, profiles }), 1,
    );
    expect(sent.axes).toEqual(ctrl.axes); // 哨兵零贡献 ≈ 该维来源文本空（对照）→ 加权不受影响
    expect(sent.samples.map((s) => s.id)).toEqual(ctrl.samples.map((s) => s.id)); // 席位不受影响
    expect(ctrl.dims['特色词汇']).toBe('A词汇'); // 对照分界：来源文本空→回落主档文本；哨兵→恒空
  });
});

describe('读时别名接线（DM-1）', () => {
  it('parseStyleBundle：V2 旧键 dimsSource 归六维（哨兵优先）、逐 profile dims 旧文按组拼接', () => {
    const raw = JSON.stringify({
      profileId: 'pA',
      auxProfileIds: ['pB'],
      dimsSource: { 对话: 'pB', 节奏: 'pC', 章节结构: DIM_SOURCE_COEXIST },
      profiles: {
        pA: prof({ dims: { 对话: '甲', 描写: '乙' } as unknown as Partial<Record<StyleDimension, string>> }),
        pB: prof({ dims: { 节奏: '丙' } as unknown as Partial<Record<StyleDimension, string>> }),
      },
    });
    const bundle = parseStyleBundle(raw)!;
    expect(bundle.dimsSource).toEqual({ 语言与描写: 'pB', 结构与节奏: DIM_SOURCE_COEXIST });
    expect(bundle.profiles.pA.dims['语言与描写']).toBe('甲；乙');
    expect(bundle.profiles.pB.dims['结构与节奏']).toBe('丙');
  });

  it('parseStyleBundle：V1 旧快照 rulesJson 内八维 dims 读出即六维', () => {
    const raw = JSON.stringify({
      profileId: 'pA',
      version: 1,
      rulesJson: JSON.stringify({ rulesText: '', dims: { 节奏: '丁' } }),
      samplesJson: '[]',
    });
    const bundle = parseStyleBundle(raw)!;
    expect(bundle.profiles.pA.dims['结构与节奏']).toBe('丁');
  });

  it('contentFromProfileRow：rules_json 含旧八维 dims → 返回恰六键', () => {
    const row = {
      version: 1,
      rules_json: JSON.stringify({ rulesText: 'R', dims: { 节奏: '甲', 对话: '乙', 描写: '丙', 写作特点: '丁', 章节结构: '戊' } }),
      samples_json: '[]',
      metrics_json: '{}',
    };
    const content = contentFromProfileRow(row);
    expect(Object.keys(content.dims)).toHaveLength(6);
    expect(content.dims['结构与节奏']).toBe('甲；戊');
    expect(content.dims['语言与描写']).toBe('乙；丙');
  });
});
