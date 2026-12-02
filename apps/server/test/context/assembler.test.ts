import { describe, expect, it } from 'vitest';
import { pickBudgetProfile } from '../../src/config';
import { assembleContext, draftSlots } from '../../src/context/assembler';
import { METHOD_SLOT_TEXT } from '../../src/pipeline/methodology';

const BUDGETS = {
  hardRules: 500,
  worldview: 1000,
  characters: 800,
  styleRules: 1000,
  styleDims: 600,
  freqTerms: 600,
  methodSlot: 800, // DEC-2026-1202-01：常驻方法论槽（默认档 800、8k 档 0）
  blueprint: 1000,
  continuity: 2500,
  prevTail: 1500,
  fewShot: 1500,
  task: 500,
};

const INPUT = {
  hardRules: '硬规则：不得使用套话。',
  worldview: '这是一个修真世界。',
  blueprint: '本章目标：主角进入书房。',
  continuity: '前情：主角昨夜抵达。',
  prevTail: '他推开门。雨停了。',
  task: '写出第 3 章。',
};

describe('assembleContext 稳定性', () => {
  it('相同输入两次 → system 逐字节相等；仅换 blueprint → system 不变 user 变', () => {
    const a = assembleContext(draftSlots(INPUT, BUDGETS), 100000);
    const b = assembleContext(draftSlots(INPUT, BUDGETS), 100000);
    expect(a.system).toBe(b.system);
    const changed = assembleContext(draftSlots({ ...INPUT, blueprint: '本章目标：主角进入庭院。' }, BUDGETS), 100000);
    expect(changed.system).toBe(a.system);
    expect(changed.user).not.toBe(a.user);
  });
});

describe('assembleContext 预算', () => {
  it('worldview 超预算 → 截断 1000 且 system 含前 1000 字符；prevTail tail 保留末尾', () => {
    const longWorldview = '界'.repeat(4000);
    // 5000 个互异字符（0x4e00..0x6187），保证头部子串不会在尾部重现
    const longPrev = Array.from({ length: 5000 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('');
    const a = assembleContext(
      draftSlots({ ...INPUT, worldview: longWorldview, prevTail: longPrev }, BUDGETS),
      100000,
    );
    const wv = a.slotReport.find((s) => s.name === 'worldview')!;
    expect(wv.truncated).toBe(true);
    expect(wv.usedChars).toBe(1000);
    expect(a.system).toContain(longWorldview.slice(0, 1000));
    expect(a.system).not.toContain(longWorldview.slice(0, 1001));
    const pt = a.slotReport.find((s) => s.name === 'prevTail')!;
    expect(pt.truncated).toBe(true);
    expect(pt.usedChars).toBe(1500);
    // 计划原文"user 以 prevTail 末 20 字符结尾"与其钉死槽序矛盾（task 在 prevTail 后）——按 keep:tail 意图改为包含断言
    expect(a.user).toContain(longPrev.slice(-20));
    expect(a.user).not.toContain(longPrev.slice(0, 20));
  });

  it('sum(used) ≤ totalBudgetChars（硬预算收缩）', () => {
    const big = '文'.repeat(20000);
    const a = assembleContext(draftSlots({ ...INPUT, continuity: big, worldview: big }, BUDGETS), 9000);
    const sum = a.slotReport.reduce((acc, s) => acc + s.usedChars, 0);
    expect(sum).toBeLessThanOrEqual(9000);
  });
});

describe('槽序与 profile', () => {
  it('pickBudgetProfile 钉值', () => {
    expect(pickBudgetProfile(524288)).toBe('draft');
    expect(pickBudgetProfile(8192)).toBe('draft8k');
  });

  it('draftSlots 槽名顺序等于钉死序列；prevTail 空则跳过；styleRules/fewShot 可选', () => {
    const names = draftSlots(INPUT, BUDGETS).map((s) => s.name);
    expect(names).toEqual(['hardRules', 'worldview', 'methodSlot', 'blueprint', 'continuity', 'prevTail', 'task']);
    const full = draftSlots({ ...INPUT, styleRules: '风格规则', fewShot: '范例段落', prevTail: '' }, BUDGETS).map((s) => s.name);
    expect(full).toEqual(['hardRules', 'worldview', 'styleRules', 'methodSlot', 'blueprint', 'continuity', 'fewShot', 'task']);
  });

  it('draftSlots：characters 槽紧随 worldview（stable）且空串跳过', () => {
    const withChars = draftSlots({ ...INPUT, characters: '【人物卡】张三' }, BUDGETS).map((s) => s.name);
    expect(withChars).toEqual(['hardRules', 'worldview', 'characters', 'methodSlot', 'blueprint', 'continuity', 'prevTail', 'task']);
    const charSlot = draftSlots({ ...INPUT, characters: '【人物卡】张三' }, BUDGETS).find((s) => s.name === 'characters')!;
    expect(charSlot.stable).toBe(true);
    expect(charSlot.budgetChars).toBe(800);
    expect(draftSlots({ ...INPUT, characters: '' }, BUDGETS).map((s) => s.name)).toEqual([
      'hardRules',
      'worldview',
      'methodSlot',
      'blueprint',
      'continuity',
      'prevTail',
      'task',
    ]);
  });

  it('styleDims 槽位于 characters 之后 styleRules 之前，stable 进 system 不进 user', () => {
    const dimsText = '【文风画像】\n· 节奏：节奏偏缓的画像描述';
    const slots = draftSlots(
      { ...INPUT, characters: '【人物卡】张三', styleDims: dimsText, styleRules: '风格规则文本' },
      BUDGETS,
    );
    expect(slots.map((s) => s.name)).toEqual([
      'hardRules',
      'worldview',
      'characters',
      'styleDims',
      'styleRules',
      'methodSlot',
      'blueprint',
      'continuity',
      'prevTail',
      'task',
    ]);
    const st = slots.find((s) => s.name === 'styleDims')!;
    expect(st.stable).toBe(true);
    expect(st.keep).toBe('head');
    expect(st.budgetChars).toBe(600);
    const a = assembleContext(slots, 100000);
    expect(a.system).toContain(dimsText);
    expect(a.user).not.toContain(dimsText);
    expect(a.system.indexOf('【人物卡】张三')).toBeLessThan(a.system.indexOf(dimsText));
    expect(a.system.indexOf(dimsText)).toBeLessThan(a.system.indexOf('风格规则文本'));
  });

  it('R-F1-5 draftSlots 含 stable freqTerms 槽紧随 styleRules，fewShot 关闭仍装配（DEC-2026-1125-03①）', () => {
    const slots = draftSlots({ ...INPUT, styleRules: '风格规则文本', freqTerms: '【高频词】\n抬眸：测试语境说明' }, BUDGETS);
    expect(slots.map((s) => s.name)).toEqual([
      'hardRules',
      'worldview',
      'styleRules',
      'freqTerms',
      'methodSlot',
      'blueprint',
      'continuity',
      'prevTail',
      'task',
    ]);
    const ft = slots.find((s) => s.name === 'freqTerms')!;
    expect(ft.stable).toBe(true);
    expect(ft.keep).toBe('head');
    expect(ft.budgetChars).toBe(600);
  });

  it('methodSlot 常驻方法论槽（DEC-2026-1202-01）：位于正向风格族之后 blueprint 之前，内容=METHOD_SLOT_TEXT，stable 进 system', () => {
    const slots = draftSlots(INPUT, BUDGETS);
    expect(slots.map((s) => s.name)).toEqual(['hardRules', 'worldview', 'methodSlot', 'blueprint', 'continuity', 'prevTail', 'task']);
    const ms = slots.find((s) => s.name === 'methodSlot')!;
    expect(ms.content).toBe(METHOD_SLOT_TEXT);
    expect(ms.stable).toBe(true);
    expect(ms.keep).toBe('head');
    expect(ms.budgetChars).toBe(800);
    const a = assembleContext(slots, 100000);
    expect(a.system).toContain(METHOD_SLOT_TEXT);
    expect(a.user).not.toContain(METHOD_SLOT_TEXT);
    const rep = a.slotReport.find((s) => s.name === 'methodSlot')!;
    expect(rep.usedChars).toBe(METHOD_SLOT_TEXT.length);
    expect(rep.truncated).toBe(false);
  });

  it('methodSlot 预算 0（draft8k 档守卫）不产槽', () => {
    expect(draftSlots(INPUT, { ...BUDGETS, methodSlot: 0 }).map((s) => s.name)).not.toContain('methodSlot');
  });
});

describe('prev2Tail 次前章锚（DEC-2026-1202-03：维持前章 4000+追加次前章 500）', () => {
  const BUDGETS_P2 = { ...BUDGETS, prev2Tail: 500 };

  it('非空且预算>0：槽位插在 prevTail 之后 task 之前，volatile+tail+预算 500', () => {
    const slots = draftSlots({ ...INPUT, prev2Tail: '次前章结尾文本'.repeat(40) }, BUDGETS_P2);
    expect(slots.map((s) => s.name)).toEqual(['hardRules', 'worldview', 'methodSlot', 'blueprint', 'continuity', 'prevTail', 'prev2Tail', 'task']);
    const p2 = slots.find((s) => s.name === 'prev2Tail')!;
    expect(p2.stable).toBe(false);
    expect(p2.keep).toBe('tail');
    expect(p2.budgetChars).toBe(500);
  });

  it('空串/缺省输入不产槽；预算 0（draft8k 档守卫）不产槽', () => {
    expect(draftSlots({ ...INPUT, prev2Tail: '' }, BUDGETS_P2).map((s) => s.name)).not.toContain('prev2Tail');
    expect(draftSlots(INPUT, BUDGETS_P2).map((s) => s.name)).not.toContain('prev2Tail');
    expect(draftSlots({ ...INPUT, prev2Tail: '次前章文本' }, { ...BUDGETS_P2, prev2Tail: 0 }).map((s) => s.name)).not.toContain('prev2Tail');
  });

  it('超预算 tail 截断：保留结尾 500 字符，头部不入场', () => {
    const head = Array.from({ length: 600 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('');
    const tail = '乙'.repeat(500);
    const a = assembleContext(draftSlots({ ...INPUT, prev2Tail: head + tail }, BUDGETS_P2), 100000);
    const rep = a.slotReport.find((s) => s.name === 'prev2Tail')!;
    expect(rep.truncated).toBe(true);
    expect(rep.usedChars).toBe(500);
    expect(a.user).toContain(tail);
    expect(a.user).not.toContain(head.slice(0, 20));
  });
});

describe('worldviewSource 观测标记（L1-WDIGEST；flag off 不设置=既有形状零变化）', () => {
  it('worldviewSource=digest → 槽与 slotReport 透传 source 标记', () => {
    const slots = draftSlots({ ...INPUT, worldviewSource: 'digest' }, BUDGETS);
    const wv = slots.find((s) => s.name === 'worldview')!;
    expect(wv.source).toBe('digest');
    const a = assembleContext(slots, 100000);
    const row = a.slotReport.find((s) => s.name === 'worldview')!;
    expect(row.source).toBe('digest');
    expect(Object.keys(row)).toEqual(['name', 'requestedChars', 'usedChars', 'truncated', 'source']);
  });

  it('未传 worldviewSource → slotReport worldview 行恰 4 键（off 路径形状零变化机械证明）', () => {
    const a = assembleContext(draftSlots(INPUT, BUDGETS), 100000);
    const row = a.slotReport.find((s) => s.name === 'worldview')!;
    expect(Object.keys(row)).toEqual(['name', 'requestedChars', 'usedChars', 'truncated']);
  });
});

describe('operator 槽（L2-B Task-B6）', () => {
  it('operator 槽：传入 operator + budgets.operator=400 → volatile 区 task 前一位、stable=false、进 user', () => {
    const slots = draftSlots({ ...INPUT, operator: '【写法要点·本章】\n- 保持起伏。' }, { ...BUDGETS, operator: 400 });
    const names = slots.map((s) => s.name);
    expect(names).toContain('operator');
    expect(names.indexOf('operator')).toBe(names.indexOf('task') - 1); // task 前一位
    const op = slots.find((s) => s.name === 'operator')!;
    expect(op.stable).toBe(false);
    const a = assembleContext(slots, 100000);
    expect(a.user).toContain('【写法要点·本章】');
  });

  it('预算 0 不产槽：budgets.operator=0 或未传 operator → 槽列不含 operator', () => {
    expect(draftSlots({ ...INPUT, operator: 'x' }, { ...BUDGETS, operator: 0 }).some((s) => s.name === 'operator')).toBe(false);
    expect(draftSlots(INPUT, BUDGETS).some((s) => s.name === 'operator')).toBe(false);
  });

  it('off 形状零变化：不传 operator 时 slotReport 行键集不变（逐行四键）', () => {
    const a = assembleContext(draftSlots(INPUT, BUDGETS), 100000);
    for (const row of a.slotReport) expect(Object.keys(row).sort()).toEqual(['name', 'requestedChars', 'truncated', 'usedChars']);
  });
});
