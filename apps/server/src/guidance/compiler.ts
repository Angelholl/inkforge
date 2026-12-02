import type { ContractBody } from '../contract/types';
import { OPENING_CHAPTER_LIMIT, type OperatorCondition, type OperatorPhase } from './seeds';
import type { OperatorRow } from './library';

export interface CompiledGuidance {
  kind: 'selected' | 'fallback';
  block: string; // 实例化压缩后的 volatile 块（含表头，≤400 字符，非空）
  qcItems: Array<{ key: string; text: string }>; // 选中算子 qcItems 保序并集（id 序去重）
  operatorIds: string[];
}
export type GuidanceOutcome = CompiledGuidance | { kind: 'empty' }; // empty=库空（选配与兜底均无行）

const BLOCK_HEADER = '【写法要点·本章】';
const BLOCK_BUDGET = 400;

/** 章位派生（D-3）：chapterNo<=OPENING_CHAPTER_LIMIT → 'opening'。 */
export function chapterPhase(chapterNo: number): OperatorPhase {
  return chapterNo <= OPENING_CHAPTER_LIMIT ? 'opening' : 'body';
}

/** 条件求值（D-3 语义）：子句 AND；闭区间含端点；目标键 undefined → 该子句 false（收窄）；空条件恒真。 */
export function conditionMatches(condition: OperatorCondition, body: ContractBody): boolean {
  const clause = (v: number | undefined, range: [number, number] | undefined): boolean => {
    if (v === undefined) return false; // 收窄：未测轴不默认命中
    if (!range) return true;
    return v >= range[0] && v <= range[1]; // 闭区间含端点
  };
  for (const [axis, range] of Object.entries(condition.axes ?? {})) {
    if (!clause(body.styleProfile.axes[axis as keyof typeof body.styleProfile.axes], range)) return false;
  }
  for (const [key, range] of Object.entries(condition.voice ?? {})) {
    if (!clause(body.voice[key as keyof typeof body.voice], range)) return false;
  }
  return true; // 空条件恒真（种子守卫：仅 minimal_safe 行或 phases 不含 body 行允许）
}

/** 选配+实例化+压缩（纯函数，禁 LLM）：常规选配空集 → fallbackRows 兜底；块形='【写法要点·本章】\n' + 逐条 '- <实例化短句>'；
 *  贪心 ≤400 字符至少收 1 条（id 序）；未知占位符 throw（种子缺陷显式化）。rows/fallbackRows 均空 → { kind:'empty' }。 */
export function compileGuidance(input: {
  contractBody: ContractBody;
  chapterNo: number;
  step: 'draft';
  rows: OperatorRow[];
  fallbackRows: OperatorRow[];
}): GuidanceOutcome {
  const phase = chapterPhase(input.chapterNo);
  const pick = (rows: OperatorRow[]): OperatorRow[] =>
    rows.filter((r) => r.positions.includes(input.step) && r.phases.includes(phase) && conditionMatches(r.condition, input.contractBody));
  let selected = pick(input.rows);
  let kind: 'selected' | 'fallback' = 'selected';
  if (selected.length === 0) {
    selected = pick(input.fallbackRows);
    kind = 'fallback';
  }
  if (selected.length === 0) return { kind: 'empty' };

  const lines: string[] = [BLOCK_HEADER];
  const operatorIds: string[] = [];
  const qcItems: Array<{ key: string; text: string }> = [];
  const seenKeys = new Set<string>();
  let length = BLOCK_HEADER.length;
  for (const row of selected) {
    const instantiated = row.template.replace(/\$\{(\w+)\}/g, (_, k: string) => {
      const v = row.params[k];
      if (v === undefined) throw new Error(`算子 ${row.id} 占位符未定义: ${k}`);
      return v;
    });
    const line = `- ${instantiated}`;
    if (lines.length > 1 && length + 1 + line.length > BLOCK_BUDGET) break; // 贪心：至少收 1 条（首条无条件收）
    lines.push(line);
    length += 1 + line.length;
    operatorIds.push(row.id);
    for (const qc of row.qcItems) {
      if (!seenKeys.has(qc.key)) {
        seenKeys.add(qc.key);
        qcItems.push(qc);
      }
    }
  }
  return { kind, block: lines.join('\n'), qcItems, operatorIds };
}
