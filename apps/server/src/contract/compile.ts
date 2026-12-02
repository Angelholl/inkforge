import { createHash } from 'node:crypto';
import { ContractSourceError, type ContractBody, type ContractCompilation, type ContractSources } from './types';

/** sha256 hex（fusion/fingerprint.ts:21-23 同式；禁 salt/前缀） */
function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** voice 四键有限正数校验（缺键/非数/非正即不可解析）；collect.ts 回落链复用。 */
export function parseVoice(metricsJson: string): ContractBody['voice'] {
  let parsed: unknown;
  try {
    // 唯一允许的 catch：voice 解析 try——解析失败必须 rethrow 为 ContractSourceError，不得回落默认向量
    parsed = JSON.parse(metricsJson);
  } catch (e) {
    throw new ContractSourceError('voice', `metricsJson 不可解析为 JSON: ${String(e)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new ContractSourceError('voice', 'metricsJson 非 object');
  }
  const o = parsed as Record<string, unknown>;
  const keys = ['medianSentenceLen', 'p90SentenceLen', 'dialogueRatio', 'uniqueCharRatio'] as const;
  for (const k of keys) {
    const v = o[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      throw new ContractSourceError('voice', `metricsJson 四键校验失败（${k} 非有限正数）`);
    }
  }
  return {
    medianSentenceLen: o.medianSentenceLen as number,
    p90SentenceLen: o.p90SentenceLen as number,
    dialogueRatio: o.dialogueRatio as number,
    uniqueCharRatio: o.uniqueCharRatio as number,
  };
}

/** 契约编译纯函数：canonical 键序（键序即 canonical 序，增删或改序=hash 变）；缺源即抛错（禁默认值兜底）。 */
export function compileContract(sources: ContractSources): ContractCompilation {
  // 缺源校验（禁兜底）——逐项抛 ContractSourceError，source 字段钉死
  if (typeof sources.description !== 'string' || sources.description === '') {
    throw new ContractSourceError('description');
  }
  if (!sources.style) {
    throw new ContractSourceError('style');
  }
  if (typeof sources.style.rulesText !== 'string' || sources.style.rulesText.trim() === '') {
    throw new ContractSourceError('style.rulesText');
  }
  for (const [dim, text] of Object.entries(sources.style.dims)) {
    if (typeof text !== 'string' || text.trim() === '') {
      throw new ContractSourceError('style.dims', `style.dims 键 ${dim} 为空`);
    }
  }
  const voice = parseVoice(sources.style.metricsJson);
  if (sources.landingWords.h.length + sources.landingWords.l.length === 0) {
    throw new ContractSourceError('landingWords');
  }

  const body: ContractBody = {
    schemaVersion: 1,
    sources: {
      bookId: sources.bookId,
      compileChapterNo: sources.compileChapterNo,
      descriptionSha256: sha256(sources.description),
      style: {
        primaryProfileId: sources.style.primaryProfileId,
        auxProfileIds: sources.style.auxProfileIds,
        dimsSource: sources.style.dimsSource,
        bundleBoundAt: sources.style.bundleBoundAt,
        sampleIds: sources.style.sampleIds,
        metricsSha256: sha256(sources.style.metricsJson),
      },
      landingWordsSha256: sha256(JSON.stringify({ h: sources.landingWords.h, l: sources.landingWords.l })),
    },
    styleProfile: {
      rulesText: sources.style.rulesText,
      dims: sources.style.dims,
      axes: sources.style.axes,
      terms: sources.style.terms,
      freqTerms: sources.style.freqTerms,
    },
    voice,
    fewshot: { enabled: sources.styleFewshotOn },
    landingWords: { h: sources.landingWords.h, l: sources.landingWords.l },
    gateParams: sources.gateParams,
    priority: {
      derived: ['正向指导槽', 'QC正向核对项', 'style_drift阈值', 'cliche敏感度', 'beat_coverage目标', '字数带'],
      independent: ['echo/replay/plagiarism 绝对红线', 'L1 外部量规', '人工盲评'],
    },
    operatorInput: {}, // ②层预留空槽，本批恒 {}
  };
  const bodyJson = JSON.stringify(body);
  return { hash: sha256(bodyJson), bodyJson, body };
}
