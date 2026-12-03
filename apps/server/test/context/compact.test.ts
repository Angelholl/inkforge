import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { assembleContext } from '../../src/context/assembler';
import { compactSupplySlots, computeCompactShadow, compactTotalBudget, renderContractPrefix } from '../../src/context/compact';
import type { ContractBody } from '../../src/contract/types';

// 手造最小全形 ContractBody 夹具（Task-B5 钉值：voice 四键 20/34/0.3/0.6、rulesText='短句。'/dims 六键/freqTerms 两词、landingWords {h:['玉佩'],l:['剑']}）
function fixtureBody(): ContractBody {
  return {
    schemaVersion: 1,
    sources: { bookId: 'b1', compileChapterNo: 4, descriptionSha256: 'd', style: { primaryProfileId: 'p', auxProfileIds: [], dimsSource: {}, sampleIds: [], metricsSha256: 'm' }, landingWordsSha256: 'l' },
    styleProfile: {
      rulesText: '短句。',
      dims: { '语言与描写': '白描', '特色词汇': '修真术语', '结构与节奏': '短章节', '情感基调': '克制', '尺度': '低直白度', '叙述方式': '第三人称' },
      axes: {},
      terms: [],
      freqTerms: [
        { term: '灵力', note: '能量单位' },
        { term: '玉简', note: '记录载体' },
      ],
    },
    voice: { medianSentenceLen: 20, p90SentenceLen: 34, dialogueRatio: 0.3, uniqueCharRatio: 0.6 },
    fewshot: { enabled: false },
    landingWords: { h: ['玉佩'], l: ['剑'] },
    gateParams: { styleDriftBand: 0.4, replayRatio: 0.35, tailReplayRatio: 0.2, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85, lengthBand: 0.2, plagiarismMinChars: 15, echoNgramLen: 20, budgetProfile: 'draft' },
    priority: { derived: [], independent: [] },
    operatorInput: {},
  };
}

const config = loadConfig({
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
});
const compactBudgets = config.budgets.draftCompact;

describe('renderContractPrefix（D-2 行序钉值）', () => {
  it('行序钉值：五表头依次在场且顺序正确；voice 数值逐字渲染', () => {
    const text = renderContractPrefix(fixtureBody());
    const h1 = text.indexOf('【契约·声线目标】');
    const h2 = text.indexOf('【契约·风格规则】');
    const h3 = text.indexOf('【契约·维度】');
    const h4 = text.indexOf('【契约·高频词】');
    const h5 = text.indexOf('【契约·落地词】');
    expect(h1).toBeGreaterThanOrEqual(0);
    expect(h2).toBeGreaterThan(h1);
    expect(h3).toBeGreaterThan(h2);
    expect(h4).toBeGreaterThan(h3);
    expect(h5).toBeGreaterThan(h4);
    expect(text).toContain('medianSentenceLen=20/p90SentenceLen=34/dialogueRatio=0.3/uniqueCharRatio=0.6');
    expect(text).toContain('短句。');
    expect(text).toContain('灵力、玉简');
    expect(text).toContain('H：玉佩；L：剑');
  });

  it('renderContractPrefix 非有限值占位（critic OPEN-4 条件）：voice 键=NaN → 该行渲染占位 —，输出不含 "NaN" 字样', () => {
    const body = fixtureBody();
    body.voice = { medianSentenceLen: NaN, p90SentenceLen: 34, dialogueRatio: NaN, uniqueCharRatio: 0.6 };
    const text = renderContractPrefix(body);
    expect(text).not.toContain('NaN');
    expect(text).toContain('medianSentenceLen=—');
    expect(text).toContain('dialogueRatio=—');
    expect(text).toContain('p90SentenceLen=34');
  });
});

describe('compactSupplySlots（D-2 槽序钉死）', () => {
  const input = {
    hardRules: '硬规则',
    contractPrefix: '契约前缀',
    task: '任务块',
    prevTail: '前章尾',
    prev2Tail: '次前章尾',
    operator: '算子块',
  };

  it('槽序：stable=[hardRules,contractPrefix] 前、volatile=[prevTail(tail),prev2Tail(tail),operator,task] 后；operator 紧邻 task 前一位', () => {
    const slots = compactSupplySlots(input, compactBudgets);
    expect(slots.map((s) => s.name)).toEqual(['hardRules', 'contractPrefix', 'prevTail', 'prev2Tail', 'operator', 'task']);
    expect(slots.map((s) => s.stable)).toEqual([true, true, false, false, false, false]);
    expect(slots.map((s) => s.keep)).toEqual(['head', 'head', 'tail', 'tail', 'head', 'head']);
    expect(slots[4].name).toBe('operator');
    expect(slots[5].name).toBe('task');
  });

  it('空串不产槽：prev2Tail/operator 缺省 → 槽名集不含该行', () => {
    const slots = compactSupplySlots({ hardRules: 'a', contractPrefix: 'b', task: 'c', prevTail: 'd' }, compactBudgets);
    const names = slots.map((s) => s.name);
    expect(names).not.toContain('prev2Tail');
    expect(names).not.toContain('operator');
    expect(names).toEqual(['hardRules', 'contractPrefix', 'prevTail', 'task']);
  });

  it('预算截断：contractPrefix >3200 → used=3200 truncated=true keep head', () => {
    const long = '长'.repeat(4000);
    const assembled = assembleContext(compactSupplySlots({ ...input, contractPrefix: long }, compactBudgets), compactTotalBudget(compactBudgets));
    const row = assembled.slotReport.find((r) => r.name === 'contractPrefix')!;
    expect(row.requestedChars).toBe(4000);
    expect(row.usedChars).toBe(3200);
    expect(row.truncated).toBe(true);
    expect(assembled.system).toBe(`硬规则\n\n${long.slice(0, 3200)}`); // keep head：截断保留前缀且恰 3200 字
  });
});

describe('compactTotalBudget / computeCompactShadow', () => {
  it('compactTotalBudget=9800；双锚预算钉值 4000/500（DEC-2026-1202-03 锚）', () => {
    expect(compactTotalBudget(compactBudgets)).toBe(9800);
    expect(compactBudgets).toEqual({ hardRules: 500, contractPrefix: 3200, task: 1200, prevTail: 4000, prev2Tail: 500, operator: 400 });
    expect(compactBudgets.prevTail).toBe(config.budgets.draft.prevTail);
    expect(compactBudgets.prev2Tail).toBe(config.budgets.draft.prev2Tail);
  });

  it('computeCompactShadow：totalChars=slotReport usedChars 合计、slots 行名集与槽序一致', () => {
    const reading = computeCompactShadow(
      { hardRules: '硬规则', contractPrefix: '契约前缀', task: '任务块', prevTail: '前章尾', prev2Tail: '次前章尾', operator: '算子块' },
      compactBudgets,
      compactTotalBudget(compactBudgets),
    );
    expect(reading.slots.map((s) => s.name)).toEqual(['hardRules', 'contractPrefix', 'prevTail', 'prev2Tail', 'operator', 'task']);
    expect(reading.totalChars).toBe(reading.slots.reduce((acc, s) => acc + s.usedChars, 0));
    expect(reading.totalChars).toBeGreaterThan(0);
  });
});
