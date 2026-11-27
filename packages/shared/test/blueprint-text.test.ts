import { describe, expect, it } from 'vitest';
import type { ChapterBlueprint } from '../src/domain';
import { parseBlueprintFields, renderBlueprintText } from '../src/blueprint-text';

describe('parseBlueprintFields', () => {
  it('①空行/纯空白行跳过且行号按原行计数', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '玄关对峙 | 铜锁\n\n  \n玄关冲突',
      bannedTopics: '',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.some((e) => e.includes('第 4 行缺少关键词'))).toBe(true);
      expect(result.errors).toHaveLength(1);
    }
  });

  it('②无标记无分隔符裸正文行→缺少关键词行级报错', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '玄关冲突',
      bannedTopics: '',
    });
    expect(result).toEqual({
      ok: false,
      errors: ['必含节拍第 1 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2'],
    });
  });

  it('③关键词全角/半角逗号混收', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '[H] 玄关对峙 | 铜锁，门槛, 灯影',
      bannedTopics: '',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blueprint.mustHaveBeats[0]).toEqual({
        text: '玄关对峙',
        keywords: ['铜锁', '门槛', '灯影'],
        grade: 'H',
      });
    }
  });

  it('④正文本身含 | 取最后一个 | 分割正文保真', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '夜探旧宅|遇袭 | 旧信',
      bannedTopics: '',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.blueprint.mustHaveBeats[0]).toEqual({
        text: '夜探旧宅|遇袭',
        keywords: ['旧信'],
      });
    }
  });

  it('⑤旧 JSON 整坨粘贴→goal 与节拍栏各报疑似 JSON', () => {
    const result = parseBlueprintFields({
      goal: '{"goal":"夜探旧宅"}',
      beats: '{"text":"玄关对峙"}',
      mustHaveBeats: '',
      bannedTopics: '',
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors).toContain('目标疑似旧版 JSON 粘贴：请改填一句话目标');
      expect(result.errors).toContain('节拍第 1 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍');
    }
  });

  it('⑥[H]/[L] 前缀与无标记行（grade 写入/无 grade 键）', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '[H] 玄关对峙 | 铜锁\n[L] 门槛试探 | 玉佩\n夜探旧宅 | 灯影',
      bannedTopics: '',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const [first, second, third] = result.blueprint.mustHaveBeats;
      expect(first.grade).toBe('H');
      expect(second.grade).toBe('L');
      expect(Object.prototype.hasOwnProperty.call(third, 'grade')).toBe(false);
    }
  });

  it('⑦未知标记 [X]→分级标记无法识别且该行丢弃', () => {
    const result = parseBlueprintFields({
      goal: '夜探旧宅',
      beats: '',
      mustHaveBeats: '[X] 玄关对峙 | 铜锁',
      bannedTopics: '',
    });
    expect(result).toEqual({
      ok: false,
      errors: ['必含节拍第 1 行分级标记无法识别（仅支持 [H]/[L]）：[X] 玄关对峙 | 铜锁'],
    });
  });

  it('⑧requireGoal:false 容忍空 goal 与默认空 goal 报错各一断言', () => {
    const fields = {
      goal: '   ',
      beats: '玄关对峙',
      mustHaveBeats: '',
      bannedTopics: '玉佩',
    };
    expect(parseBlueprintFields(fields, { requireGoal: false })).toEqual({
      ok: true,
      blueprint: { goal: '', beats: ['玄关对峙'], mustHaveBeats: [], bannedTopics: ['玉佩'] },
    });
    expect(parseBlueprintFields(fields)).toEqual({ ok: false, errors: ['目标不能为空'] });
  });

  it('⑨多错全量收集且按栏序/行号升序', () => {
    const result = parseBlueprintFields({
      goal: '   ',
      beats: '{"a":1}\n{"b":2}',
      mustHaveBeats: '玄关冲突',
      bannedTopics: '玉佩',
    });
    expect(result).toEqual({
      ok: false,
      errors: [
        '目标不能为空',
        '节拍第 1 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍',
        '节拍第 2 行疑似旧版 JSON 粘贴：请每行一条纯文本节拍',
        '必含节拍第 1 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2',
      ],
    });
  });
});

describe('renderBlueprintText', () => {
  it('⑩grade/无 grade/多关键词行逐字', () => {
    expect(
      renderBlueprintText({
        goal: '夜探旧宅',
        beats: ['玄关对峙', '门槛试探'],
        mustHaveBeats: [
          { text: '玄关对峙', keywords: ['铜锁', '门槛'], grade: 'H' },
          { text: '夜探旧宅', keywords: ['旧信'] },
        ],
        bannedTopics: ['玉佩'],
      }),
    ).toEqual({
      goal: '夜探旧宅',
      beats: '玄关对峙\n门槛试探',
      mustHaveBeats: '[H] 玄关对峙 | 铜锁，门槛\n夜探旧宅 | 旧信',
      bannedTopics: '玉佩',
    });
  });

  it('⑪往返：parse(render(bp)) 深等于 bp', () => {
    const bp: ChapterBlueprint = {
      goal: '夜探旧宅',
      beats: ['玄关对峙', '门槛试探'],
      mustHaveBeats: [
        { text: '玄关对峙', keywords: ['铜锁', '门槛'], grade: 'H' },
        { text: '夜探旧宅', keywords: ['旧信'] },
      ],
      bannedTopics: ['玉佩', '灯影'],
    };
    // 合法域：条目 trim 非空、关键词不含 ,/，/|、text 不以半角 [ 开头；source 不参与文本往返
    expect(parseBlueprintFields(renderBlueprintText(bp))).toEqual({ ok: true, blueprint: bp });
  });

  it('⑫render：空 blueprint → 四空串', () => {
    expect(
      renderBlueprintText({ goal: '', beats: [], mustHaveBeats: [], bannedTopics: [] }),
    ).toEqual({ goal: '', beats: '', mustHaveBeats: '', bannedTopics: '' });
  });
});
