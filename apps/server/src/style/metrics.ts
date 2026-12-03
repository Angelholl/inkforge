export interface StyleMetrics {
  medianSentenceLen: number;
  p90SentenceLen: number;
  dialogueRatio: number;
  uniqueCharRatio: number;
}

function countChars(s: string): number {
  return s.replace(/\s/g, '').length;
}

/** 句切分 /[。！？；\n]+/；对话比=引号内字符数/countChars；去重字符比=去重字符数/countChars。 */
export function computeStyleMetrics(text: string): StyleMetrics {
  const sentences = text.split(/[。！？；\n]+/).filter((s) => s.trim() !== '');
  const lens = sentences.map((s) => s.length).sort((a, b) => a - b);
  const pick = (p: number) => (lens.length === 0 ? 0 : lens[Math.min(lens.length - 1, Math.floor(lens.length * p))]);
  const total = countChars(text);
  const inQuotes = [...text.matchAll(/[“"]([^”"]*)[”"]/g)].reduce((acc, m) => acc + m[1].length, 0);
  const unique = new Set(text.replace(/\s/g, '')).size;
  return {
    medianSentenceLen: pick(0.5),
    p90SentenceLen: pick(0.9),
    dialogueRatio: total === 0 ? 0 : inQuotes / total,
    uniqueCharRatio: total === 0 ? 0 : unique / total,
  };
}

/** style_drift 判定：|draft−基准|/基准 ≤0.4 → pass；基准非有限正数跳过（旧档案缺 p90 键的 undefined 不得产生 NaN 恒超带）；
 *  返回超带项清单（Task-02 DEC-2026-1201-01：l0 接线本函数，四项名序=句长中位数→句长p90→对话比→去重字符比）。 */
export function driftOverBandItems(
  draft: string,
  ref: StyleMetrics,
  band = 0.4,
): { overBandItems: number; items: string[]; details: string } {
  const cur = computeStyleMetrics(draft);
  const items: string[] = [];
  const check = (name: string, c: number, b: number) => {
    if (typeof b !== 'number' || !Number.isFinite(b) || b === 0) return;
    if (Math.abs(c - b) / b > band) items.push(`${name}(cur=${c.toFixed(2)}, base=${b.toFixed(2)})`);
  };
  check('句长中位数', cur.medianSentenceLen, ref.medianSentenceLen);
  check('句长p90', cur.p90SentenceLen, ref.p90SentenceLen);
  check('对话比', cur.dialogueRatio, ref.dialogueRatio);
  check('去重字符比', cur.uniqueCharRatio, ref.uniqueCharRatio);
  return { overBandItems: items.length, items, details: items.length === 0 ? '风格带内' : `超带: ${items.join('; ')}（每项记 1 softMajor）` };
}
