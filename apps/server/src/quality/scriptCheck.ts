/**
 * 繁简脚本一致性判定（DEC-2026-1129-01③ / C0 实测校准）。
 *
 * 只拦坏结果、不产生好结果：参考语料主导脚本自适应判定，不锁死繁体方向。
 */

/** [繁, 简] 高频繁简配对表；同形字不入表（无信号），多繁对一简只取高频繁体代表。 */
export const SCRIPT_PAIRS: Array<[string, string]> = [
  // C0 实测残留族（前六章繁体残留 0.2%–1.4% 的主要来源）
  ['後', '后'], ['麼', '么'], ['裡', '里'], ['髮', '发'], ['鬆', '松'], ['雲', '云'],
  // 高常用族（配对完整性自查：仅繁简字形不同者成对）
  ['說', '说'], ['話', '话'], ['學', '学'], ['時', '时'], ['見', '见'], ['開', '开'], ['關', '关'],
  ['頭', '头'], ['個', '个'], ['過', '过'], ['還', '还'], ['進', '进'], ['動', '动'], ['聽', '听'],
  ['對', '对'], ['氣', '气'], ['經', '经'], ['來', '来'], ['們', '们'], ['讓', '让'], ['談', '谈'],
  ['錯', '错'], ['覺', '觉'], ['車', '车'], ['馬', '马'], ['門', '门'], ['風', '风'], ['飛', '飞'],
  ['龍', '龙'], ['愛', '爱'], ['樂', '乐'], ['實', '实'], ['條', '条'], ['認', '认'], ['識', '识'],
  ['應', '应'], ['該', '该'], ['體', '体'], ['間', '间'], ['點', '点'], ['給', '给'], ['與', '与'],
  ['詞', '词'], ['語', '语'],
  // 常用扩充族
  ['國', '国'], ['數', '数'], ['書', '书'], ['寫', '写'], ['讀', '读'], ['記', '记'], ['誰', '谁'],
  ['課', '课'], ['調', '调'], ['誠', '诚'], ['計', '计'], ['論', '论'], ['設', '设'], ['許', '许'],
  ['訴', '诉'], ['詳', '详'], ['誤', '误'], ['證', '证'], ['講', '讲'], ['謝', '谢'], ['會', '会'],
  ['並', '并'], ['樣', '样'], ['種', '种'], ['類', '类'], ['東', '东'], ['邊', '边'], ['內', '内'],
  ['這', '这'], ['場', '场'], ['塊', '块'], ['壞', '坏'], ['堅', '坚'], ['強', '强'], ['牆', '墙'],
  ['電', '电'], ['腦', '脑'], ['視', '视'], ['親', '亲'], ['嚴', '严'], ['亞', '亚'], ['債', '债'],
  ['傷', '伤'], ['億', '亿'], ['儀', '仪'], ['劍', '剑'], ['勵', '励'], ['區', '区'], ['醫', '医'],
  ['華', '华'], ['單', '单'], ['賣', '卖'], ['盧', '卢'], ['臥', '卧'], ['衛', '卫'], ['廠', '厂'],
  ['廣', '广'], ['廳', '厅'], ['廚', '厨'], ['彈', '弹'], ['歸', '归'], ['當', '当'], ['錄', '录'],
  ['徑', '径'], ['響', '响'], ['圖', '图'], ['圓', '圆'], ['園', '园'], ['違', '违'], ['運', '运'],
  ['達', '达'], ['遠', '远'], ['適', '适'], ['選', '选'], ['遺', '遗'], ['郵', '邮'], ['鄉', '乡'],
  ['鄭', '郑'], ['鐵', '铁'], ['銀', '银'], ['鎮', '镇'], ['長', '长'], ['閉', '闭'], ['悶', '闷'],
  ['閒', '闲'], ['陣', '阵'], ['陸', '陆'], ['陽', '阳'], ['陰', '阴'], ['險', '险'], ['隨', '随'],
  ['隱', '隐'], ['雖', '虽'], ['雙', '双'], ['雜', '杂'], ['雞', '鸡'], ['離', '离'], ['難', '难'],
  ['霧', '雾'], ['靈', '灵'], ['靜', '静'], ['韓', '韩'], ['順', '顺'], ['須', '须'], ['顏', '颜'],
  ['願', '愿'], ['顧', '顾'], ['飯', '饭'], ['飲', '饮'], ['養', '养'], ['館', '馆'], ['駕', '驾'],
  ['騎', '骑'], ['騙', '骗'], ['魚', '鱼'], ['鳥', '鸟'], ['鳳', '凤'], ['鳴', '鸣'], ['麗', '丽'],
  ['黃', '黄'], ['齒', '齿'], ['龜', '龟'],
];

const TRAD_CHARS = new Set(SCRIPT_PAIRS.map(([t]) => t));
const SIMP_CHARS = new Set(SCRIPT_PAIRS.map(([, s]) => s));

function countScriptChars(text: string): { tradHits: number; simpHits: number } {
  let tradHits = 0;
  let simpHits = 0;
  for (const ch of text) {
    if (TRAD_CHARS.has(ch)) tradHits++;
    else if (SIMP_CHARS.has(ch)) simpHits++;
  }
  return { tradHits, simpHits };
}

/** 四态判定：hits 和 <20 样本不足；主导脚本须超另一方的 3 倍，否则 mixed。 */
export function classifyScript(text: string): 'trad' | 'simp' | 'mixed' | 'insufficient' {
  const { tradHits, simpHits } = countScriptChars(text);
  if (tradHits + simpHits < 20) return 'insufficient';
  if (tradHits > simpHits * 3) return 'trad';
  if (simpHits > tradHits * 3) return 'simp';
  return 'mixed';
}

export function checkScriptConsistency(
  draft: string,
  referenceText: string,
): { pass: boolean; softMajor: boolean; details: string } {
  const reference = classifyScript(referenceText);
  if (reference !== 'trad' && reference !== 'simp') {
    return { pass: true, softMajor: false, details: '参考语料脚本不明，跳过' };
  }
  const draftScript = classifyScript(draft);
  if (draftScript === 'insufficient') {
    return { pass: true, softMajor: false, details: '草稿特征字不足，跳过' };
  }
  if (draftScript === 'mixed' || draftScript !== reference) {
    return { pass: false, softMajor: false, details: `脚本不一致：草稿=${draftScript} 参考语料=${reference}` };
  }
  const { tradHits, simpHits } = countScriptChars(draft);
  const opposite = reference === 'trad' ? simpHits : tradHits;
  // DEC-2026-1129-01③ / C0 实测：基线繁体残留上限 1.4%，阈值取 2 倍余量≈3%；
  // 绝对下限 15 字防短文本按比例误报（草稿去空白字数口径）。
  const bareLen = draft.replace(/\s/g, '').length;
  const threshold = Math.max(15, bareLen * 0.03);
  if (opposite > threshold) {
    return {
      pass: false,
      softMajor: true,
      details: `脚本残留超阈：相反脚本 ${opposite} 处（基线实测残留上限 1.4%，阈值取 2 倍余量）`,
    };
  }
  return { pass: true, softMajor: false, details: `脚本一致：草稿=${draftScript} 参考语料=${reference}，相反脚本 ${opposite} 处在阈内` };
}
