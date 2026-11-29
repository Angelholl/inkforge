import { describe, expect, it } from 'vitest';
import {
  countForeshadowingHits,
  findUnknownNames,
  longestCommonSubstringLength,
  runBlueprintGate,
} from '../../src/quality/blueprintGate';

// DEC-2026-1130-01 B 卡：校验门纯函数。夹具全为自造中性文本，不引任何书籍原文。
const BP_WITH_THREE = '铜锁线索通向阁楼，翻出上锁的木匣与阁楼信件';
const DESC_THREE = ['她在阁楼发现一只上锁的木匣', '阁楼信件藏着旧宅秘密', '铜锁线索指向旧宅暗门'];
const REWRITTEN_THREE = ['木匣已移位', '信件已焚毁', '暗门已封死'];

describe('findUnknownNames（校验①：左边界 2 字滑窗 + 姓表）', () => {
  it('命中：冒号后左边界提出「张三」，横线后「玄关」不在姓表 → 仅 张三', () => {
    expect(findUnknownNames('GOAL: 张三调查旧宅\n- 玄关对峙', ['阿美', '房东'])).toEqual(['张三']);
  });

  it('不命中：仅 roster 名 / 非姓表词 → []', () => {
    expect(findUnknownNames('GOAL: 阿美登场', ['阿美'])).toEqual([]);
    expect(findUnknownNames('GOAL: 玄关对峙\n- 铜锁拨动', [])).toEqual([]);
  });

  it('不命中：候选是被吸收的 knownName 子串 → []', () => {
    expect(findUnknownNames('GOAL: 房东大婶发现异常', ['房东大婶'])).toEqual([]);
  });

  it('离场人物：roster 只传在场名单（调用方已过滤），蓝图含「孙二」→ 产 warning 文本', () => {
    expect(runBlueprintGate({ blueprintText: 'GOAL: 孙二登场', roster: [], foreshadowingDescriptions: [] })).toEqual([
      '蓝图提及 孙二 不在人物卡名单',
    ]);
  });
});

describe('longestCommonSubstringLength（校验②原子）', () => {
  it('最长公共子串：5 / 2（<4）/ 0', () => {
    expect(longestCommonSubstringLength('上锁的木匣', '她抱紧上锁的木匣')).toBe(5);
    expect(longestCommonSubstringLength('铜锁', '铜锁已换')).toBe(2);
    expect(longestCommonSubstringLength('甲乙丙', '丁戊己')).toBe(0);
  });
});

describe('countForeshadowingHits（校验②：归一去标点 + LCS≥4）', () => {
  it('三条各有 ≥4 字重叠 → 3；同三条全改写各 <4 → 0', () => {
    expect(countForeshadowingHits(BP_WITH_THREE, DESC_THREE)).toBe(3);
    expect(countForeshadowingHits(BP_WITH_THREE, REWRITTEN_THREE)).toBe(0);
  });
});

describe('runBlueprintGate（阈值与文案逐字）', () => {
  it('2 条命中 → 无伏笔 warning；3 条命中 → 恰 1 条且文案逐字匹配', () => {
    expect(runBlueprintGate({ blueprintText: BP_WITH_THREE, roster: [], foreshadowingDescriptions: DESC_THREE.slice(0, 2) })).toEqual([]);
    expect(runBlueprintGate({ blueprintText: BP_WITH_THREE, roster: [], foreshadowingDescriptions: DESC_THREE })).toEqual([
      '蓝图疑似回收 3 条伏笔，超单章 1-2 条节奏',
    ]);
  });

  it('未知名 warning 在前、伏笔 warning 在后', () => {
    expect(
      runBlueprintGate({
        blueprintText: `GOAL: 张三${BP_WITH_THREE}`,
        roster: [],
        foreshadowingDescriptions: DESC_THREE,
      }),
    ).toEqual(['蓝图提及 张三 不在人物卡名单', '蓝图疑似回收 3 条伏笔，超单章 1-2 条节奏']);
  });

  it('空输入：空 blueprintText / 空 roster / 空 descriptions → []，不抛错', () => {
    expect(runBlueprintGate({ blueprintText: '', roster: [], foreshadowingDescriptions: [] })).toEqual([]);
    expect(runBlueprintGate({ blueprintText: '铜锁线索', roster: [], foreshadowingDescriptions: [] })).toEqual([]);
    expect(
      runBlueprintGate({
        blueprintText: '',
        roster: [{ name: '张三', aliases: ['小三'] }],
        foreshadowingDescriptions: DESC_THREE,
      }),
    ).toEqual([]);
    expect(findUnknownNames('', [])).toEqual([]);
    expect(countForeshadowingHits('', [])).toBe(0);
  });
});
