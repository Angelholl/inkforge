import { createHash } from 'node:crypto';
import type { Database } from './db/open';
import type { LlmProvider } from './llm/types';

const WORLDVIEW_INSTRUCTION = `你是长篇设定集分析师。阅读全文设定集，输出一份供长篇写手起草章节时使用的世界观摘要：
纯 prose 连贯段落（不用列表、标题或行协议），总长不超过 2000 字，须依次覆盖五段刚需（某段原文未设定时写「未设定」一句占位，禁止编造原文没有的设定）：
1. 核心冲突主线（含当前推进到的阶段）；
2. 金手指/核心奇遇设定（规则、限制、代价）；
3. 力量体系与等级划分；
4. 主要人物关系网（姓名+关系+当前立场，只列对冲突主线有作用的人物）；
5. 世界关键规则（禁忌、限制、独特常识）。
【设定集全文开始】`;

export interface WorldviewDigestDraft {
  name: string;
  sourceHash: string;
  digest: string;
}

/** 世界观摘要蒸馏（L1 二阶段 #1）：单轮 LLM 全文直喂 prose 摘要（不抽样——description 导入时已 refineForDescription 精炼 ≤20000 字符
 *  且金手指/力量体系散在设定集节中，抽样 8×2000 会丢节；plot 抽样先例针对整本书原文，场景不同）。draft 不入库。 */
export async function analyzeWorldviewDigest(
  deps: { db: Database; provider: LlmProvider },
  input: { name: string; text: string },
): Promise<WorldviewDigestDraft> {
  const source = input.text;
  if (source.replace(/\s/g, '').length < 200) {
    throw new Error('样本为空或不足 200 字，禁止蒸馏');
  }
  const sourceHash = createHash('sha256').update(source).digest('hex');
  const baseReq = (user: string) => ({
    system: '你是长篇小说的设定集分析师。',
    user,
    temperature: 0.3,
    topP: 0.9,
    maxOutputTokens: 4096,
    timeoutMs: 900000,
    meta: { step: 'summarize' as const },
  });
  const res = await deps.provider.complete(baseReq(`${WORLDVIEW_INSTRUCTION}\n${source}\n【设定集全文结束】`));
  const digest = res.text.trim();
  if (digest === '') throw new Error('世界观摘要失败：空输出');
  return { name: input.name, sourceHash, digest };
}
