import type { BeatRequirement, BlueprintSuggestBody, ChapterBlueprint } from '@inkforge/shared';
import { longestCommonSubstringLength } from '../quality/blueprintGate';

/** B′（DEC-2026-1130-03）：与 blueprintGate.ts:20 normalizeForeshadowText 同式（该函数未导出，此处复制正则）。 */
function normalize(s: string): string {
  return s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '');
}

/** B′（DEC-2026-1130-03）：近重复判定。trim 全等短路保既有去重语义（甲/丙等短串零扰动）；归一后 LCS≥8 或（min≥8 且占比≥0.6）即近重复。 */
function nearDup(a: string, b: string): boolean {
  if (a.trim() === b.trim()) return true;
  const na = normalize(a);
  const nb = normalize(b);
  const lcs = longestCommonSubstringLength(na, nb);
  const minLen = Math.min(na.length, nb.length);
  return lcs >= 8 || (minLen >= 8 && lcs / minLen >= 0.6);
}

/** FB-F4-2（DEC-2026-1125-03）：蓝图 seed 确定性合并——不赌模型遵循度，手写内容服务端直保。
 *  seed.beats 原样置前、模型补充按 trim 全等去重追加；goal 非空以 seed 为准；
 *  mustHaveBeats=seed 条目按 text.trim() 全等并集置前+模型追加（与 routes PUT :392-402 同口径），grade 随条目保留；
 *  bannedTopics=seed 条目原样置前 + model 侧按 trim 全等去重追加并集（F2，DEC-2026-1128-01）；seed 侧空/缺省保持 model 侧。对 undefined/空 seed 恒等返回深拷贝，不抛异常、不就地修改输入。
 *  B′（DEC-2026-1130-03）：model 侧拍与任一 seed 拍 nearDup 即丢弃，seed 侧永不删（保真红线）。 */
export function mergeSeedIntoBlueprint(seed: BlueprintSuggestBody['seed'], model: ChapterBlueprint): ChapterBlueprint {
  const clone = structuredClone(model);
  if (!seed) return clone;
  const seedBeats = seed.beats ?? [];
  clone.beats = [...seedBeats, ...clone.beats.filter((b) => !seedBeats.some((s) => nearDup(s, b)))];
  if (seed.goal?.trim()) clone.goal = seed.goal;
  if (seed.mustHaveBeats && seed.mustHaveBeats.length > 0) {
    const seedEntries: BeatRequirement[] = seed.mustHaveBeats.map((m) => ({ text: m.text.trim(), keywords: m.keywords ?? [], grade: m.grade }));
    const keys = new Set(seedEntries.map((e) => e.text.trim()));
    clone.mustHaveBeats = [...seedEntries, ...clone.mustHaveBeats.filter((m) => !keys.has(m.text.trim()))];
  }
  // F2（DEC-2026-1128-01）：bannedTopics 并集——seed 条目置前原样保留、model 侧按 trim 全等去重追加（模型侧 parseBlueprint 恒产 []，并集≈seed 覆盖；非空 model 侧作双保险）
  const seedBanned = seed.bannedTopics ?? [];
  if (seedBanned.length > 0) {
    clone.bannedTopics = [...seedBanned, ...clone.bannedTopics.filter((t) => !seedBanned.some((s) => s.trim() === t.trim()))];
  }
  return clone;
}
