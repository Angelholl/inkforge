import type { AppConfig } from '../config';
import { METHOD_SLOT_TEXT } from '../pipeline/methodology';

export interface ContextSlot {
  name: string;
  content: string;
  budgetChars: number;
  stable: boolean;
  keep: 'head' | 'tail';
  source?: 'digest' | 'description'; // L1-WDIGEST 观测口径：worldview 槽来源标记（flag off 不设置=既有形状零变化）
}

export interface AssembledPrompt {
  system: string;
  user: string;
  slotReport: Array<{ name: string; requestedChars: number; usedChars: number; truncated: boolean; source?: 'digest' | 'description' }>;
}

/** 单槽超预算即截断：head 取前 N 字符、tail 取后 N 字符。 */
function applySlot(slot: ContextSlot): { content: string; truncated: boolean } {
  if (slot.content.length <= slot.budgetChars) {
    return { content: slot.content, truncated: false };
  }
  return {
    content: slot.keep === 'head' ? slot.content.slice(0, slot.budgetChars) : slot.content.slice(-slot.budgetChars),
    truncated: true,
  };
}

/**
 * 槽位装配：stable 槽依序拼 system（KV cache 前缀），volatile 槽依序拼 user，段间 \n\n。
 * 全槽 used 合计超出 totalBudgetChars 时按最大 volatile 槽迭代收缩 10%（确定性）。
 */
export function assembleContext(slots: ContextSlot[], totalBudgetChars: number): AssembledPrompt {
  const applied = slots.map((s) => ({ slot: s, ...applySlot(s) }));
  const sum = () => applied.reduce((acc, a) => acc + a.content.length, 0);
  while (sum() > totalBudgetChars) {
    const target = applied
      .filter((a) => !a.slot.stable && a.content.length > 0)
      .sort((x, y) => y.content.length - x.content.length)[0];
    if (!target) break;
    const nextLen = Math.floor(target.content.length * 0.9);
    target.content = nextLen > 0 ? target.content.slice(0, nextLen) : '';
    target.truncated = true;
  }
  const system = applied
    .filter((a) => a.slot.stable && a.content.length > 0)
    .map((a) => a.content)
    .join('\n\n');
  const user = applied
    .filter((a) => !a.slot.stable && a.content.length > 0)
    .map((a) => a.content)
    .join('\n\n');
  return {
    system,
    user,
    slotReport: applied.map((a) => ({
      name: a.slot.name,
      requestedChars: a.slot.content.length,
      usedChars: a.content.length,
      truncated: a.truncated,
      ...(a.slot.source ? { source: a.slot.source } : {}),
    })),
  };
}

/** draft 槽序（钉死）：stable=hardRules/worldview/(characters)/(styleDims)/styleRules/(freqTerms)/(methodSlot)；volatile=blueprint/continuity/prevTail(tail)/(prev2Tail(tail))/fewShot/(operator)/task。 */
export function draftSlots(
  input: {
    hardRules: string;
    worldview: string;
    worldviewSource?: 'digest' | 'description'; // L1-WDIGEST 观测口径：仅 worldview 槽透传来源，flag off 不传=形状零变化
    characters?: string;
    styleRules?: string;
    styleDims?: string;
    freqTerms?: string;
    blueprint: string;
    continuity: string;
    prevTail: string;
    prev2Tail?: string;
    fewShot?: string;
    operator?: string; // ②层指导槽（L2-OPERATOR）：volatile 区 task 前一位；预算 0/缺省不产槽
    task: string;
  },
  budgets: AppConfig['budgets']['draft'],
): ContextSlot[] {
  const slots: ContextSlot[] = [
    { name: 'hardRules', content: input.hardRules, budgetChars: budgets.hardRules, stable: true, keep: 'head' },
    { name: 'worldview', content: input.worldview, budgetChars: budgets.worldview, stable: true, keep: 'head', ...(input.worldviewSource ? { source: input.worldviewSource } : {}) },
  ];
  if (input.characters && input.characters.length > 0) {
    slots.push({ name: 'characters', content: input.characters, budgetChars: budgets.characters, stable: true, keep: 'head' });
  }
  if (input.styleDims && input.styleDims.length > 0) {
    slots.push({ name: 'styleDims', content: input.styleDims, budgetChars: budgets.styleDims, stable: true, keep: 'head' });
  }
  if (input.styleRules && input.styleRules.length > 0) {
    slots.push({ name: 'styleRules', content: input.styleRules, budgetChars: budgets.styleRules, stable: true, keep: 'head' });
  }
  // freqTerms 常注槽（DEC-2026-1125-03①）：不受 fewShot 开关门控，有值即插 stable
  if (input.freqTerms && input.freqTerms.length > 0) {
    slots.push({ name: 'freqTerms', content: input.freqTerms, budgetChars: budgets.freqTerms, stable: true, keep: 'head' });
  }
  // 常驻方法论槽（DEC-2026-1202-01）：预算 0/缺省（draft8k 档）不产槽——prev2Tail 守卫同款
  if ((budgets.methodSlot ?? 0) > 0) {
    slots.push({ name: 'methodSlot', content: METHOD_SLOT_TEXT, budgetChars: budgets.methodSlot!, stable: true, keep: 'head' });
  }
  slots.push(
    { name: 'blueprint', content: input.blueprint, budgetChars: budgets.blueprint, stable: false, keep: 'head' },
    { name: 'continuity', content: input.continuity, budgetChars: budgets.continuity, stable: false, keep: 'head' },
  );
  if (input.prevTail && input.prevTail.length > 0) {
    slots.push({ name: 'prevTail', content: input.prevTail, budgetChars: budgets.prevTail, stable: false, keep: 'tail' });
  }
  // 次前章锚（DEC-2026-1202-03）：预算 0/缺省（draft8k 档）不产槽；tail 截断保留结尾
  if (input.prev2Tail && input.prev2Tail.length > 0 && (budgets.prev2Tail ?? 0) > 0) {
    slots.push({ name: 'prev2Tail', content: input.prev2Tail, budgetChars: budgets.prev2Tail!, stable: false, keep: 'tail' });
  }
  if (input.fewShot && input.fewShot.length > 0) {
    slots.push({ name: 'fewShot', content: input.fewShot, budgetChars: budgets.fewShot, stable: false, keep: 'head' });
  }
  // ②层指导槽（L2-OPERATOR）：volatile 区 task 前一位；预算 0/缺省（draft8k 档/未接线）不产槽——methodSlot 守卫同款
  if (input.operator && input.operator.length > 0 && (budgets.operator ?? 0) > 0) {
    slots.push({ name: 'operator', content: input.operator, budgetChars: budgets.operator!, stable: false, keep: 'head' });
  }
  slots.push({ name: 'task', content: input.task, budgetChars: budgets.task, stable: false, keep: 'head' });
  return slots;
}
