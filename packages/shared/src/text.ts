/** 正文字数统计：去除全部空白字符后计数（与模型目标字数口径一致）。 */
export function countChars(s: string): number {
  return s.replace(/\s/g, '').length;
}

/** 空白归一：连续空白压成单个空格并去首尾；server summarize / web 详情页双端共用。 */
export function collapseWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** 方括号标签行匹配：三个固定标签值加空白分隔的描述段（禁加 g 标志以免 lastIndex 带状态）；server summarize / web 详情页双端共用。 */
export const BRACKET_TAG_RE: RegExp = /^\[(planted|advanced|resolved)\]\s*(.+)$/;

/** DEC-2026-1130-02：chapterCount 上限 50→200，server zod 与前端钳制同源的唯一真值源。 */
export const CHAPTER_COUNT_CAP = 200;

/** 大纲树：超时固定 600s，故甜区须标出（实测 N≤150 约 490s 舒适通过、N=200 零余量）。 */
export const CHAPTER_COUNT_HINT_TREE = '上限 200 · 600s 内甜区 ≤150 章';

/** 蓝图/仿写：走动态超时，大 N 跑得完但要等，取消钮是唯一逃生口。 */
export const CHAPTER_COUNT_HINT_BIG = '上限 200 · N=200 本地约 40 分钟，可中途取消';

/**
 * chapterCount 钳制（DEC-2026-1130-02）：非有限（NaN/±Infinity）**或 ≤0** → fallback；正数四舍五入后钳 [1, 200]。
 * ≤0 归非法系 owner 2026-11-30 裁决（三入口统一回退各自默认值）；旧 ImitationProfilesSection `|| 12` 链路的 NaN 分支等价迁移，≤0 分支按本条新口径。
 */
export function clampChapterCount(raw: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback; // ≤0=非法输入，回退调用方默认值（owner 2026-11-30 裁决）
  return Math.min(CHAPTER_COUNT_CAP, Math.max(1, Math.round(n)));
}
