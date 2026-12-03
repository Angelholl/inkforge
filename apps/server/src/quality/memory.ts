import type { Finding } from '@inkforge/shared';

export interface AuthorMemoryInput {
  originalTask?: string; // 首轮 draft task（draft outputJson.draftTaskText；缺席=节缺）
  originalDraft?: string; // 首轮 draft 正文
  findings: Finding[]; // 跨轮累计（qc 步依 attempt 序展开+当前轮）
}
export interface AuthorMemoryBlock {
  kind: 'built' | 'empty';
  block: string; // ≤800（含表头）
  sections: { task: boolean; draft: boolean; findings: number };
  totalChars: number;
}

const MEMORY_HEADER = '【作者记忆】';
const SEVERITY_ORDER: Record<Finding['severity'], number> = { blocker: 0, major: 1, minor: 2 };

/** 作者记忆块（D-5 三节钉值；纯函数禁 LLM）。全空 → {kind:'empty'}。 */
export function buildAuthorMemory(input: AuthorMemoryInput, budget = 800): AuthorMemoryBlock {
  const sections: AuthorMemoryBlock['sections'] = { task: false, draft: false, findings: 0 };
  let block = MEMORY_HEADER;
  // 节序钉死：【首轮任务】head 200 → 【首轮草稿结尾】tail 400 → 【累计问题】贪心行
  if (input.originalTask && input.originalTask.length > 0) {
    sections.task = true;
    block += '\n【首轮任务】\n' + input.originalTask.slice(0, 200);
  }
  if (input.originalDraft && input.originalDraft.length > 0) {
    sections.draft = true;
    block += '\n【首轮草稿结尾】\n' + input.originalDraft.slice(-400);
  }
  // 去重键 dimension+'\u0000'+quote → blocker→major→minor 排序（同序保入参序，Array.sort 稳定）
  const seen = new Set<string>();
  const unique = input.findings.filter((fd) => {
    const key = fd.dimension + '\u0000' + fd.quote;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const sorted = [...unique].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const rows: string[] = [];
  for (const fd of sorted) {
    if (rows.length >= 6) break; // 上限 6 行
    const line = `- [${fd.severity}]（${fd.dimension}）${fd.quote.slice(0, 30)}`;
    if (block.length + 1 + line.length > budget && rows.length >= 1) break; // 贪心：超预算且已收 ≥1 行即停
    if (block.length + 1 + line.length > budget && block.length > budget) break; // 全占满（前节已超预算）→ 0 行合法
    rows.push(line);
  }
  if (rows.length > 0) {
    sections.findings = rows.length;
    block += '\n【累计问题】\n' + rows.join('\n');
  }
  if (!sections.task && !sections.draft && rows.length === 0) {
    return { kind: 'empty', block: '', sections: { task: false, draft: false, findings: 0 }, totalChars: 0 };
  }
  return { kind: 'built', block, sections, totalChars: block.length };
}
