import { assembleContext, type ContextSlot } from '../context/assembler';
import { renderQcTask } from '../prompts/render';
import { pickBudgetProfile, type AppConfig } from '../config';
import { resolveRole } from '../llm/resolve';
import { parseFindings } from '../llm/plainproto';
import type { LlmProvider, CompletionRequest } from '../llm/types';
import type { L1Report } from './gate';

const REPAIR_HEADER = '【解析失败重试】上一轮输出无法解析，错误如下：';

export function repairPrompt(errors: string[]): string {
  return `${REPAIR_HEADER}\n${errors.map((e, i) => `${i + 1}. ${e}`).join('\n')}\n请严格按【输出格式】重新输出整段评审结果。`;
}

function qcSlots(input: { draft: string; blueprintText: string; continuityText: string; hardRules: string }): ContextSlot[] {
  return [
    { name: 'hardRules', content: input.hardRules, budgetChars: 0, stable: true, keep: 'head' }, // budget 后填
    { name: 'draft', content: `【待审正文开始】\n${input.draft}\n【待审正文结束】`, budgetChars: 0, stable: false, keep: 'head' },
    { name: 'blueprint', content: input.blueprintText, budgetChars: 0, stable: false, keep: 'head' },
    { name: 'continuity', content: input.continuityText, budgetChars: 0, stable: false, keep: 'head' },
  ];
}

/** L1 引用证据质检：送审整章 → 解析 → quote 校验 → 解析失败修复重试一次。 */
export async function runL1Qc(
  deps: { provider: LlmProvider; config: AppConfig; hardRules?: string },
  input: { draft: string; blueprintText: string; continuityText: string; round: number; chapterNo?: number; signal?: AbortSignal; positiveItems?: Array<{ key: string; text: string }> },
): Promise<L1Report> {
  const { config, provider } = deps;
  const qcCap = resolveRole(config, 'qc'); // S0-C（bug③）：qc 预算/门控按角色解析
  const profile = pickBudgetProfile(qcCap.contextWindow);
  const b = profile === 'draft8k' ? config.budgets.qc8k : config.budgets.qc;
  const slots = qcSlots({
    draft: input.draft,
    blueprintText: input.blueprintText,
    continuityText: input.continuityText,
    hardRules: deps.hardRules ?? '',
  });
  slots[0].budgetChars = b.hardRules;
  slots[1].budgetChars = b.draft;
  slots[2].budgetChars = b.blueprint;
  slots[3].budgetChars = b.continuity;
  const assembled = assembleContext(slots, qcCap.contextWindow - qcCap.maxOutput - 500);
  const baseReq = (user: string): CompletionRequest => ({
    system: assembled.system,
    user,
    temperature: qcCap.temperature ?? 0.2, // S1-B 收编
    topP: qcCap.topP ?? 0.9, // S1-B 收编
    maxOutputTokens: qcCap.maxOutput,
    timeoutMs: qcCap.timeoutMs ?? config.timeouts.qc, // S1-B 收编
    meta: { step: 'qc', chapterNo: input.chapterNo, round: input.round },
    signal: input.signal,
  });

  const firstUser = `${assembled.user}\n\n${renderQcTask(input.positiveItems)}`;
  const first = parseFindings((await provider.complete(baseReq(firstUser))).text);

  let report = first;
  let repaired = false;
  if (first.errors.length > 0) {
    repaired = true;
    const second = parseFindings((await provider.complete(baseReq(`${firstUser}\n\n${repairPrompt(first.errors)}`))).text);
    report = second.errors.length > 0 ? first : second;
  }

  // 引用证据校验（续写质量批 C）：双侧去空白核验（verifyQuote），仍不匹配的纯幻觉丢弃
  let invalidQuotes = 0;
  const findings = [];
  for (const f of report.findings) {
    if (verifyQuote(input.draft, f.quote)) findings.push(f);
    else invalidQuotes++;
  }
  const warnings = invalidQuotes > 0 ? [`引用幻觉丢弃 ${invalidQuotes} 条（去空白核验后仍不匹配，已剔除）`] : [];
  return { findings, invalidQuotes, overall: report.overall, parseErrors: report.errors, repaired, warnings };
}

/** 引用核验（续写质量批 C）：双侧去空白（\s 全剥，与 ngram clean 同式）后 includes——
 *  容忍换行/空格差异的合法摘录（取证 invalidQuotes 每轮 2-5 条的主要假阳源），纯幻觉仍拦。
 *  该函数是「quote 嵌入 rewrite 指令前已对正文核验」契约的唯一守卫点：runL1Qc 产出的 findings
 *  全部经此核验，renderRewrite（render.ts:110-120）只消费 l1.findings，故下游嵌入必然已核验。 */
export function verifyQuote(sourceText: string, quote: string): boolean {
  if (quote === '' || sourceText === '') return false;
  return sourceText.replace(/\s/g, '').includes(quote.replace(/\s/g, ''));
}
