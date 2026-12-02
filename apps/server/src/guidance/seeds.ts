import type { StyleAxis } from '@inkforge/shared';

/** 风格契约条件谓词（D-3 白名单：仅 axes/voice 两键族；目标键 undefined=该子句不命中（收窄）；空对象=恒真） */
export interface OperatorCondition {
  axes?: Partial<Record<StyleAxis, [number, number]>>;
  voice?: Partial<Record<'medianSentenceLen' | 'p90SentenceLen' | 'dialogueRatio' | 'uniqueCharRatio', [number, number]>>;
}

export type OperatorCategory = 'pacing' | 'opening' | 'hook' | 'craft';
export type OperatorPosition = 'draft' | 'rewrite'; // 'rewrite' v1 预留不实现（种子禁用）
export type OperatorPhase = 'opening' | 'body'; // opening=chapterNo<=3（OPENING_CHAPTER_LIMIT）

export interface QcItem { key: string; text: string } // key 恒 'op_' 前缀且不与静态四键同名

export interface OperatorSeed {
  id: string;
  name: string;
  category: OperatorCategory;
  condition: OperatorCondition;
  positions: OperatorPosition[];
  phases: OperatorPhase[];
  template: string; // ≤120 字符；`${param}` 占位符必须可在 params 解析
  params: Record<string, string>;
  qcItems: QcItem[];
  source: 'maoying-distill';
  lifecycle: 'volatile';
  reusable: boolean;
  minimalSafe: boolean;
}

/** 首版种子（毛颖六技能蒸馏，主审离线终审定稿；演进=新 id 新行）。 */
export const OPERATOR_SEEDS: readonly OperatorSeed[] = [
  {
    id: 'op-beat-loop',
    name: '正反馈环节拍',
    category: 'pacing',
    condition: { axes: { 节奏: [60, 100] } },
    positions: ['draft'],
    phases: ['opening', 'body'],
    template: '本章完成一次「目标→行动→收获」闭环：主角带明确目标入场，行动后当场给出收获或代价，不留空转章。',
    params: {},
    qcItems: [{ key: 'op_beat_loop', text: '本章是否完成一次「目标→行动→收获」闭环' }],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: false,
  },
  {
    id: 'op-opening-incident',
    name: '前 300 字出事',
    category: 'opening',
    condition: {},
    positions: ['draft'],
    phases: ['opening'],
    template: '开篇即入事：前 300 字内出现具体事件或张力（冲突/异常/抉择），不做天气、设定倾销或起床流水账式开场。',
    params: {},
    qcItems: [{ key: 'op_opening_incident', text: '开头 300 字是否直接入事且无设定倾销' }],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: false,
  },
  {
    id: 'op-hook-rotation',
    name: '章尾钩子轮换',
    category: 'hook',
    condition: { axes: { 节奏: [40, 100] } },
    positions: ['draft'],
    phases: ['opening', 'body'],
    template: '章尾留改变下一章前提的钩子（新威胁/新信息/关系变化/未决抉择任一）；与前两章同型须换型，禁空悬。',
    params: {},
    qcItems: [{ key: 'op_hook_fresh', text: '章尾钩子是否改变下一章前提且与前两章不同型' }],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: false,
  },
  {
    id: 'op-payoff-ratio',
    name: '压抑-爽点配比',
    category: 'pacing',
    condition: { axes: { 节奏: [60, 100] } },
    positions: ['draft'],
    phases: ['body'],
    template: '压抑不过量：受挫/压制篇幅不超过本章六成，压抑后须兑付至少一次小爽点（反击/进展/揭示/情感回报任一）。',
    params: {},
    qcItems: [{ key: 'op_payoff_ratio', text: '本章压抑占比是否不超过六成且兑付至少一次小爽点' }],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: false,
  },
  {
    id: 'op-generic-loop',
    name: '通用节拍环（兜底）',
    category: 'pacing',
    condition: {},
    positions: ['draft'],
    phases: ['opening', 'body'],
    template: '本章保持「目标→行动→收获」推进，章内至少一次起伏。',
    params: {},
    qcItems: [],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: true,
  },
  {
    id: 'op-generic-hook',
    name: '通用章尾钩子（兜底）',
    category: 'hook',
    condition: {},
    positions: ['draft'],
    phases: ['opening', 'body'],
    template: '章尾留改变下一章前提的钩子，禁空悬。',
    params: {},
    qcItems: [],
    source: 'maoying-distill',
    lifecycle: 'volatile',
    reusable: true,
    minimalSafe: true,
  },
];
export const OPENING_CHAPTER_LIMIT = 3; // 毛颖 golden-opening 前三章职能分工（research:34）
export const OPERATOR_SLOT_BUDGET = 400; // operator 槽 draft 档预算（draft8k 档显式 0）
