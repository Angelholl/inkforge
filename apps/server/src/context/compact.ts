import type { ContractBody } from '../contract/types';
import type { ContextSlot } from './assembler';
import { assembleContext } from './assembler';
import type { AppConfig } from '../config';
import { STYLE_DIMENSIONS } from '@inkforge/shared';
import type { Database } from '../db/open';
import * as contractsRepo from '../db/repositories/contracts';

/** 契约稳定前缀（D-2 行序钉值；机械拼接禁转述；执行者禁改表头字面）。
 * 行序：【契约·声线目标】medianSentenceLen=…/p90SentenceLen=…/dialogueRatio=…/uniqueCharRatio=…
 *     →【契约·风格规则】\n<rulesText> →【契约·维度】逐维「<dim>：<text>」六行
 *     →【契约·高频词】freqTerms 词面顿号连接 →【契约·落地词】H：<h 顿号>；L：<l 顿号>
 * voice 非有限值（NaN 等）渲染占位 `—`（critic OPEN-4 条件，禁出 "NaN" 字样污染 prompt）。 */
export function renderContractPrefix(body: ContractBody): string {
  const fmt = (n: number): string => (Number.isFinite(n) ? String(n) : '—');
  const v = body.voice;
  return [
    `【契约·声线目标】medianSentenceLen=${fmt(v.medianSentenceLen)}/p90SentenceLen=${fmt(v.p90SentenceLen)}/dialogueRatio=${fmt(v.dialogueRatio)}/uniqueCharRatio=${fmt(v.uniqueCharRatio)}`,
    `【契约·风格规则】\n${body.styleProfile.rulesText}`,
    `【契约·维度】\n${STYLE_DIMENSIONS.map((dim) => `${dim}：${body.styleProfile.dims[dim] ?? ''}`).join('\n')}`,
    `【契约·高频词】${body.styleProfile.freqTerms.map((t) => t.term).join('、')}`,
    `【契约·落地词】H：${body.landingWords.h.join('、')}；L：${body.landingWords.l.join('、')}`,
  ].join('\n');
}

export interface CompactSupplyInput {
  hardRules: string;
  contractPrefix: string;
  task: string;
  prevTail: string;
  prev2Tail?: string;
  operator?: string;
}

/** compact 槽序（D-2 钉死）：stable=[hardRules, contractPrefix]；volatile=[prevTail(tail), (prev2Tail tail), (operator), task]。空串槽不产。 */
export function compactSupplySlots(input: CompactSupplyInput, budgets: AppConfig['budgets']['draftCompact']): ContextSlot[] {
  const slots: ContextSlot[] = [
    { name: 'hardRules', content: input.hardRules, budgetChars: budgets.hardRules, stable: true, keep: 'head' },
    { name: 'contractPrefix', content: input.contractPrefix, budgetChars: budgets.contractPrefix, stable: true, keep: 'head' },
  ];
  if (input.prevTail && input.prevTail.length > 0) {
    slots.push({ name: 'prevTail', content: input.prevTail, budgetChars: budgets.prevTail, stable: false, keep: 'tail' });
  }
  if (input.prev2Tail && input.prev2Tail.length > 0 && (budgets.prev2Tail ?? 0) > 0) {
    slots.push({ name: 'prev2Tail', content: input.prev2Tail, budgetChars: budgets.prev2Tail!, stable: false, keep: 'tail' });
  }
  if (input.operator && input.operator.length > 0 && (budgets.operator ?? 0) > 0) {
    slots.push({ name: 'operator', content: input.operator, budgetChars: budgets.operator!, stable: false, keep: 'head' });
  }
  slots.push({ name: 'task', content: input.task, budgetChars: budgets.task, stable: false, keep: 'head' });
  return slots;
}

/** compact 档输出预算合计（9800；estimateOutputBudget 输入用）。 */
export function compactTotalBudget(budgets: AppConfig['budgets']['draftCompact']): number {
  return budgets.hardRules + budgets.contractPrefix + budgets.task + budgets.prevTail + (budgets.prev2Tail ?? 0) + (budgets.operator ?? 0);
}

export interface CompactShadowReading {
  totalChars: number;
  slots: Array<{ name: string; requestedChars: number; usedChars: number; truncated: boolean }>;
}

/** 影子读数（只算不注入）：compact 槽集 assembleContext 后出 slotReport 读数。零 catch 零 LLM。 */
export function computeCompactShadow(input: CompactSupplyInput, budgets: AppConfig['budgets']['draftCompact'], totalBudget: number): CompactShadowReading {
  const assembled = assembleContext(compactSupplySlots(input, budgets), totalBudget);
  return {
    totalChars: assembled.slotReport.reduce((acc, r) => acc + r.usedChars, 0),
    slots: assembled.slotReport.map((r) => ({ name: r.name, requestedChars: r.requestedChars, usedChars: r.usedChars, truncated: r.truncated })),
  };
}

export type CompactSupplyOutcome =
  | { kind: 'off' }
  | { kind: 'shadow'; body?: ContractBody }
  | { kind: 'skipped'; reason: 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' }
  | { kind: 'compiled'; body: ContractBody };

function readContractBodyLoose(db: Database, hash: string): ContractBody | undefined {
  const row = contractsRepo.getContractVersionByHash(db, hash);
  if (!row) return undefined;
  try {
    const parsed = JSON.parse(row.bodyJson) as ContractBody;
    if (parsed && typeof parsed === 'object' && 'styleProfile' in parsed && 'voice' in parsed) return parsed;
  } catch {
    /* 坏形=占位 */
  }
  return undefined;
}

/** 双 flag 消费入口（形态=resolveChapterGuidance guidance/library.ts 逐点同构）：
 * off=零行为；shadow 单开=契约读取坏形占位（影子读数非条件真值消费）；主 on=契约缺席三态显式 skip（禁静默默认）。shadow 与主同开=主优先（影子开≠切流）。 */
export function resolveCompactSupply(db: Database, config: AppConfig, input: { runRow: { contractHash?: string } | undefined }): CompactSupplyOutcome {
  if (config.l3Supply) {
    if (!input.runRow?.contractHash) return { kind: 'skipped', reason: 'no_contract_hash' };
    const row = contractsRepo.getContractVersionByHash(db, input.runRow.contractHash);
    if (!row) return { kind: 'skipped', reason: 'contract_row_missing' };
    let body: unknown;
    try {
      body = JSON.parse(row.bodyJson);
    } catch {
      return { kind: 'skipped', reason: 'contract_body_corrupt' }; // parse 抛错转显式 skip，非兜底
    }
    const contractBody = body as ContractBody;
    if (!contractBody || typeof contractBody !== 'object' || !('styleProfile' in contractBody) || !('voice' in contractBody)) {
      return { kind: 'skipped', reason: 'contract_body_corrupt' };
    }
    return { kind: 'compiled', body: contractBody };
  }
  if (config.l3SupplyShadow) {
    const body = input.runRow?.contractHash ? readContractBodyLoose(db, input.runRow.contractHash) : undefined;
    return { kind: 'shadow', ...(body ? { body } : {}) };
  }
  return { kind: 'off' };
}
