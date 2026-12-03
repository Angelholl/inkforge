import type { Finding } from '@inkforge/shared';
import { draftSlots, type ContextSlot } from '../context/assembler';
import type { AppConfig } from '../config';
import type { L0Report } from '../quality/l0';
import type { L1Report } from '../quality/gate';

/**
 * l0.hardFail || blocker ≥1 || L0 不通过检查项 ≥3 → full（整章重生成）；否则 targeted（定点修订）。
 */
export function chooseRewriteMode(l0: L0Report, l1: L1Report): 'targeted' | 'full' {
  if (l0.hardFail) return 'full';
  if (l1.findings.some((f) => f.severity === 'blocker')) return 'full';
  if (l0.checks.filter((c) => !c.pass).length >= 3) return 'full';
  return 'targeted';
}

export interface RewriteSlotsInput {
  original: string;
  memory?: string; // ④层作者记忆槽（L4-MEM）：仅 targeted 式注入（full 式 memory 缺席钉死，D-5）
  findings: Finding[];
  factBaselineText: string;
  mode: 'targeted' | 'full';
  taskInstruction: string;
  hardRules?: string;
  // full 模式复用 draft 装配素材（槽名集与 draftSlots 一致）
  worldview?: string;
  styleRules?: string;
  styleDims?: string;
  freqTerms?: string;
  blueprint?: string;
  continuity?: string;
  prevTail?: string;
  prev2Tail?: string;
  fewShot?: string;
  draftBudgets?: AppConfig['budgets']['draft'];
}

export function buildRewriteSlots(input: RewriteSlotsInput, budgets: AppConfig['budgets']['rewrite']): ContextSlot[] {
  if (input.mode === 'full') {
    if (!input.draftBudgets) throw new Error('full 模式需要 draftBudgets');
    return draftSlots(
      {
        hardRules: input.hardRules ?? '',
        worldview: input.worldview ?? '',
        styleRules: input.styleRules,
        styleDims: input.styleDims,
        freqTerms: input.freqTerms,
        blueprint: input.blueprint ?? '',
        continuity: input.continuity ?? '',
        prevTail: input.prevTail ?? '',
        prev2Tail: input.prev2Tail,
        fewShot: input.fewShot,
        task: input.taskInstruction,
      },
      input.draftBudgets,
    );
  }
  const actionable = input.findings.filter((f) => f.severity === 'blocker' || f.severity === 'major');
  const findingsText =
    actionable.length > 0
      ? actionable.map((f, i) => `${i + 1}. [${f.severity}]（${f.dimension}）引文：${f.quote}——${f.comment}`).join('\n')
      : '（无 blocker/major）';
  const slots: ContextSlot[] = [
    { name: 'hardRules', content: input.hardRules ?? '', budgetChars: budgets.hardRules, stable: true, keep: 'head' },
  ];
  // B1：targeted 重写同样注入风格精简槽（有值才插，紧随 hardRules，stable 进 system）；styleDims/fewShot 同（DEC-2026-1122-03①）
  if (input.styleRules && input.styleRules.length > 0) {
    slots.push({ name: 'styleRules', content: input.styleRules, budgetChars: budgets.styleRules, stable: true, keep: 'head' });
  }
  if (input.styleDims && input.styleDims.length > 0) {
    slots.push({ name: 'styleDims', content: input.styleDims, budgetChars: budgets.styleDims, stable: true, keep: 'head' });
  }
  // freqTerms 常注槽（DEC-2026-1125-03①）：有值即插，不受 fewShot 开关门控
  if (input.freqTerms && input.freqTerms.length > 0) {
    slots.push({ name: 'freqTerms', content: input.freqTerms, budgetChars: budgets.freqTerms, stable: true, keep: 'head' });
  }
  if (input.fewShot) {
    slots.push({ name: 'fewShot', content: input.fewShot, budgetChars: budgets.fewShot, stable: false, keep: 'head' });
  }
  slots.push({ name: 'original', content: input.original, budgetChars: budgets.original, stable: false, keep: 'head' });
  // ④层作者记忆槽（flag INKFORGE_REFACTOR_L4_MEM，缺省 0=不产槽）：仅 targeted 式，original 之后 findings 之前（docs/plans/2026-12-03-l3-supply-l4-loop.md）
  if (input.memory && input.memory.length > 0 && (budgets.memory ?? 0) > 0) {
    slots.push({ name: 'memory', content: input.memory, budgetChars: budgets.memory!, stable: false, keep: 'head' });
  }
  slots.push(
    { name: 'findings', content: findingsText, budgetChars: budgets.findings, stable: false, keep: 'head' },
    { name: 'factBaseline', content: input.factBaselineText, budgetChars: budgets.factBaseline, stable: false, keep: 'head' },
    { name: 'task', content: input.taskInstruction, budgetChars: budgets.task, stable: false, keep: 'head' },
  );
  return slots;
}
