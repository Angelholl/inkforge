import type { BeatRequirement, ChapterBlueprint } from './domain';
import type { BlueprintTextFields } from './api';

export type BlueprintTextParseResult =
  | { ok: true; blueprint: ChapterBlueprint }
  | { ok: false; errors: string[] };

interface NumberedLine {
  text: string;
  no: number;
}

/** 行切分=split('\n') 逐行 trim()；空/纯空白行跳过，但行号按原始行计数（1 起） */
function numberedLines(raw: string): NumberedLine[] {
  return raw
    .split('\n')
    .map((line, index) => ({ text: line.trim(), no: index + 1 }))
    .filter((line) => line.text !== '');
}

// 行级只查 '{'，goal 额外查 '['——差异有意（计划决策钉值 2）：节拍/话题行可带「[伏笔] …」类方括号标签须按正文保留，单行 goal 以 '[' 开头则视为旧 JSON 数组粘贴
const isJsonLine = (text: string): boolean => text.startsWith('{');

/**
 * 分字段纯文本 → ChapterBlueprint（DEC-2026-1127-04）。
 * 零 zod 依赖；错误跨四栏全量收集不短路，栏序 goal→beats→mustHaveBeats→bannedTopics。
 */
export function parseBlueprintFields(
  f: BlueprintTextFields,
  opts?: { requireGoal?: boolean },
): BlueprintTextParseResult {
  const errors: string[] = [];

  const goal = f.goal.trim();
  if (goal === '') {
    if (opts?.requireGoal !== false) errors.push('目标不能为空');
  } else if (goal.startsWith('{') || goal.startsWith('[')) {
    errors.push('目标疑似旧版 JSON 粘贴：请改填一句话目标');
  }

  const beats: string[] = [];
  for (const { text, no } of numberedLines(f.beats)) {
    if (isJsonLine(text)) {
      errors.push(`节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍`);
    } else {
      beats.push(text);
    }
  }

  const mustHaveBeats: BeatRequirement[] = [];
  for (const { text, no } of numberedLines(f.mustHaveBeats)) {
    if (isJsonLine(text)) {
      errors.push(`必含节拍第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本`);
      continue;
    }

    let rest = text;
    let grade: 'H' | 'L' | undefined;
    const gradeMatch = /^\[([HL])\]\s*/.exec(rest);
    if (gradeMatch) {
      grade = gradeMatch[1] as 'H' | 'L';
      rest = rest.slice(gradeMatch[0].length);
    } else if (/^\[[^\]]*\]/.test(rest)) {
      errors.push(`必含节拍第 ${no} 行分级标记无法识别（仅支持 [H]/[L]）：${text}`);
      continue;
    }

    // 正文含 | 时取最后一个 | 分隔，正文保真
    const separator = rest.lastIndexOf('|');
    if (separator < 0) {
      errors.push(`必含节拍第 ${no} 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2`);
      continue;
    }
    const body = rest.slice(0, separator).trim();
    if (body === '') {
      errors.push(`必含节拍第 ${no} 行正文为空`);
      continue;
    }
    const keywords = rest
      .slice(separator + 1)
      .split(/[,，]/)
      .map((keyword) => keyword.trim())
      .filter((keyword) => keyword !== '');
    if (keywords.length === 0) {
      errors.push(`必含节拍第 ${no} 行关键词为空`);
      continue;
    }

    const requirement: BeatRequirement = { text: body, keywords };
    if (grade) requirement.grade = grade;
    mustHaveBeats.push(requirement);
  }

  const bannedTopics: string[] = [];
  for (const { text, no } of numberedLines(f.bannedTopics)) {
    if (isJsonLine(text)) {
      errors.push(`禁写话题第 ${no} 行疑似旧版 JSON 粘贴：请每行一条纯文本话题`);
    } else {
      bannedTopics.push(text);
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, blueprint: { goal, beats, mustHaveBeats, bannedTopics } };
}

/** ChapterBlueprint → 分字段纯文本；空栏=空串 */
export function renderBlueprintText(bp: ChapterBlueprint): BlueprintTextFields {
  return {
    goal: bp.goal,
    beats: bp.beats.join('\n'),
    mustHaveBeats: bp.mustHaveBeats
      .map((beat) => `${beat.grade ? `[${beat.grade}] ` : ''}${beat.text} | ${beat.keywords.join('，')}`)
      .join('\n'),
    bannedTopics: bp.bannedTopics.join('\n'),
  };
}
