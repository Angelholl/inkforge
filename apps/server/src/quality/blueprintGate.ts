// DEC-2026-1130-01 B 卡：AI 建议蓝图确定性校验门。
// 纯函数、无 IO、无依赖新增；只产 warnings，不阻断蓝图生成、不落库。
// 校验①：左边界 2 字滑窗 + KNOWN_SURNAMES 逐字清单。
// 校验②：去空白及标点归一后 LCS≥4 计命中，命中≥3 触发伏笔节奏 warning。

const CJK = /[\u4e00-\u9fff]/;

/** 逐字钉死的姓表（另加「阿」）；房/主/门/铜/玄/借/翻 不在表内 → 既有中性夹具天然静默。 */
const KNOWN_SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何林罗高郑梁谢宋唐许韩冯邓曹彭曾肖田董潘袁蔡蒋余杜叶程苏魏吕丁任卢姚沈钟姜崔谭陆范汪廖石金韦贾夏付方邹熊白孟秦邱侯江尹薛闫段雷龙黎史陶贺顾毛郝龚邵万钱严覃武戴莫孔向汤'
  .split('')
  .concat('阿');
const SURNAME_SET = new Set(KNOWN_SURNAMES);

/** 校验①归一：仅去空白，保留标点——标点即候选左边界。 */
function normalizeNameText(s: string): string {
  return s.replace(/\s+/g, '');
}

/** 校验②归一：去空白及标点（中英文成对）。 */
function normalizeForeshadowText(s: string): string {
  return s.replace(/[\s，。；、！？：""''（）,.:;!?()[\]【】—…·「」『』<>《》]/g, '');
}

/**
 * 候选提取：对文本中每个「非 CJK 字符（含字符串头）之后的位置」，取其后恰好 2 个 CJK 字符为候选（不足 2 个跳过）。
 * 首字 ∈ 姓表才视为姓名候选；被 knownNames（含别名）吸收则排除；按首现顺序去重。
 * 只产 2 字候选——3 字名不支持是已知 advisory gap。
 */
export function findUnknownNames(blueprintText: string, knownNames: string[]): string[] {
  const text = normalizeNameText(blueprintText);
  const unknown: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < text.length; i++) {
    if (i !== 0 && CJK.test(text[i - 1])) continue; // 仅左边界起点
    if (i + 1 >= text.length) continue;
    if (!CJK.test(text[i]) || !CJK.test(text[i + 1])) continue;
    if (!SURNAME_SET.has(text[i])) continue;
    const candidate = text[i] + text[i + 1];
    if (knownNames.some((k) => k === candidate || k.includes(candidate))) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    unknown.push(candidate);
  }
  return unknown;
}

/** 最长公共子串长度（滚动 DP，O(len(a)*len(b))，无外部依赖）。 */
export function longestCommonSubstringLength(a: string, b: string): number {
  if (a.length === 0 || b.length === 0) return 0;
  let prev = new Array<number>(b.length + 1).fill(0);
  let best = 0;
  for (let i = 1; i <= a.length; i++) {
    const cur = new Array<number>(b.length + 1).fill(0);
    for (let j = 1; j <= b.length; j++) {
      if (a[i - 1] === b[j - 1]) {
        cur[j] = prev[j - 1] + 1;
        if (cur[j] > best) best = cur[j];
      }
    }
    prev = cur;
  }
  return best;
}

/** 未回收伏笔描述与蓝图文本的实体短语级重叠：归一后 LCS≥4 记命中。 */
export function countForeshadowingHits(blueprintText: string, descriptions: string[]): number {
  const bp = normalizeForeshadowText(blueprintText);
  return descriptions.filter((d) => longestCommonSubstringLength(normalizeForeshadowText(d), bp) >= 4).length;
}

/** 校验门出口：先未知名 warnings，后伏笔 warning（不超阈值不出）。 */
export function runBlueprintGate(args: {
  blueprintText: string;
  roster: Array<{ name: string; aliases: string[] }>;
  foreshadowingDescriptions: string[];
}): string[] {
  const names = args.roster.flatMap((c) => [c.name, ...(c.aliases ?? [])]);
  const warnings = findUnknownNames(args.blueprintText, names).map((name) => `蓝图提及 ${name} 不在人物卡名单`);
  const hits = countForeshadowingHits(args.blueprintText, args.foreshadowingDescriptions);
  if (hits >= 3) warnings.push(`蓝图疑似回收 ${hits} 条伏笔，超单章 1-2 条节奏`);
  return warnings;
}
