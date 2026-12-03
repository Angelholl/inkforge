import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { countChars, type BeatRequirement } from '@inkforge/shared';
import { loadCliches, loadLandingWords, runL0Checks } from '../../src/quality/l0';
import {
  BEAT_BP,
  BEAT_MISS_DRAFT,
  BP_EMPTY,
  CLICHE_DRAFT,
  DECEASED_APPEAR_DRAFT,
  ECHO_BAD_DRAFT,
  ECHO_BAD_PREV,
  ECHO_FREE_DRAFT,
  ECHO_FREE_PREV,
  HAPPY_DRAFT,
  PLAGIARISM_DRAFT,
  PLAGIARISM_REF,
  pseudoDraft,
  REPLAY_DRAFT,
  REPLAY_PREV,
  SHORT_DRAFT,
  TAIL_REPLAY_DRAFT,
  TAIL_REPLAY_PREV,
  WORD_DENSITY_LW,
  WORD_DENSITY_PASS_DRAFT,
  WORD_DENSITY_FAIL_DRAFT,
  INTRA_FREE_DRAFT,
  INTRA_HIT_DRAFT,
} from './fixtures';

const cliches = loadCliches(path.join(process.cwd(), 'config/quality/cliches.default.txt'));

/** 确定性 Fisher-Yates 洗牌（种子固定）——Task-05 扫雷：纯 .repeat 周期文本会被 intra_echo_20gram 抓到；
 *  多重集不变 → scriptCheck 字形占比/计数断言原样成立。 */
function shuffleChars(s: string): string {
  const arr = [...s];
  let seed = 7;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648; // LCG 取高位段（低 4 位短周期坑，见 fixtures.pseudoDraft 注释）
    return Math.floor(seed / 65536) / 32768;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.join('');
}

describe('L0 length + cliche', () => {
  it('HAPPY 以 target=120 过；SHORT 以 target=300 fail', () => {
    const ok = runL0Checks({ draft: HAPPY_DRAFT, targetChars: 120, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    expect(ok.checks.find((c) => c.name === 'length')!.pass).toBe(true);
    const bad = runL0Checks({ draft: SHORT_DRAFT, targetChars: 300, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    expect(bad.checks.find((c) => c.name === 'length')!.pass).toBe(false);
    expect(bad.hardFail).toBe(true);
  });

  it('cliche：硬禁命中 fail；建议级命中 pass 且 details 非空', () => {
    const hard = runL0Checks({ draft: CLICHE_DRAFT, targetChars: 100, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    expect(hard.checks.find((c) => c.name === 'cliche')!.pass).toBe(false);
    expect(hard.hardFail).toBe(true);
    const soft = runL0Checks({
      draft: '湖面宛如镜子。此外无事。',
      targetChars: 20,
      prevTexts: [],
      blueprint: BP_EMPTY,
      continuity: { characters: [] },
      cliches,
    });
    const c = soft.checks.find((c) => c.name === 'cliche')!;
    expect(c.pass).toBe(true);
    expect(c.details).toContain('宛如');
  });
});

describe('L0 replay + plagiarism', () => {
  it('REPLAY 对 prev → fail 且 replayRatio>0.35', () => {
    const r = runL0Checks({ draft: REPLAY_DRAFT, targetChars: 500, prevTexts: [REPLAY_PREV], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    const c = r.checks.find((c) => c.name === 'replay_ngram')!;
    expect(c.pass).toBe(false);
    expect(r.metrics.replayRatio).toBeGreaterThan(0.35);
  });

  it('plagiarism：≥15 连续字命中 fail', () => {
    const r = runL0Checks({
      draft: PLAGIARISM_DRAFT,
      targetChars: 500,
      prevTexts: [],
      blueprint: BP_EMPTY,
      continuity: { characters: [] },
      referenceTexts: [PLAGIARISM_REF],
      cliches,
    });
    expect(r.checks.find((c) => c.name === 'plagiarism_ngram')!.pass).toBe(false);
    expect(r.hardFail).toBe(true);
  });
});

describe('L0 beat/continuity + 全过基线', () => {
  it('beat_coverage：缺关键词 fail；补齐后 pass', () => {
    const bad = runL0Checks({ draft: BEAT_MISS_DRAFT, targetChars: 100, prevTexts: [], blueprint: BEAT_BP, continuity: { characters: [] }, cliches });
    expect(bad.checks.find((c) => c.name === 'beat_coverage')!.pass).toBe(false);
    const good = runL0Checks({ draft: BEAT_MISS_DRAFT + '他终于握住了那枚温润的玉佩。', targetChars: 100, prevTexts: [], blueprint: BEAT_BP, continuity: { characters: [] }, cliches });
    expect(good.checks.find((c) => c.name === 'beat_coverage')!.pass).toBe(true);
  });

  it('continuity_facts：deceased 角色出现 fail', () => {
    const r = runL0Checks({
      draft: DECEASED_APPEAR_DRAFT,
      targetChars: 100,
      prevTexts: [],
      blueprint: BP_EMPTY,
      continuity: { characters: [{ name: '李慕白', state: { deceased: true } }] },
      cliches,
    });
    expect(r.checks.find((c) => c.name === 'continuity_facts')!.pass).toBe(false);
    expect(r.hardFail).toBe(true);
  });

  it('HAPPY 全过：hardFail=false softMajars=0', () => {
    const r = runL0Checks({ draft: HAPPY_DRAFT, targetChars: 120, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    expect(r.hardFail).toBe(false);
    expect(r.softMajors).toBe(0);
    for (const c of r.checks) {
      expect(c.pass).toBe(true);
    }
  });
});

describe('L0 tail_replay + 实证套话', () => {
  it('tail_replay：章尾复现前文尾段 → 硬失败', () => {
    const r = runL0Checks({ draft: TAIL_REPLAY_DRAFT, targetChars: 500, prevTexts: [TAIL_REPLAY_PREV], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    const c = r.checks.find((c) => c.name === 'tail_replay')!;
    expect(c.pass).toBe(false);
    expect(r.hardFail).toBe(true);
  });

  it('tail_replay：独立章尾 → 通过', () => {
    const r = runL0Checks({ draft: HAPPY_DRAFT, targetChars: 120, prevTexts: [TAIL_REPLAY_PREV], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    const c = r.checks.find((c) => c.name === 'tail_replay')!;
    expect(c.pass).toBe(true);
    expect(r.hardFail).toBe(false);
  });

  it('cliche：新增实证套话句命中', () => {
    const r = runL0Checks({ draft: '事了之后，他步伐沉稳，眼神冷峻地离开。', targetChars: 100, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    const c = r.checks.find((c) => c.name === 'cliche')!;
    expect(c.pass).toBe(false);
    expect(r.clicheHits).toContain('步伐沉稳，眼神冷峻');
  });
});

describe('L0 echo_20gram + 模板系套话', () => {
  it('echo_20gram：复文置于 42.6% 位置（004 形状）→ 硬失败且 details 报命中与位置', () => {
    const r = runL0Checks({
      draft: ECHO_BAD_DRAFT,
      targetChars: countChars(ECHO_BAD_DRAFT),
      prevTexts: [ECHO_BAD_PREV],
      blueprint: BP_EMPTY,
      continuity: { characters: [] },
      cliches,
    });
    const c = r.checks.find((c) => c.name === 'echo_20gram')!;
    expect(c.pass).toBe(false);
    expect(r.hardFail).toBe(true);
    expect(c.details).toContain('echoHits=');
    expect(c.details).toContain('42.');
    // 双盲区补位证明：章尾无复演，tail_replay 仍通过
    expect(r.checks.find((c) => c.name === 'tail_replay')!.pass).toBe(true);
  });

  it('echo_20gram：prev 非空且零 20-gram 共享 → 通过', () => {
    const r = runL0Checks({
      draft: ECHO_FREE_DRAFT,
      targetChars: countChars(ECHO_FREE_DRAFT),
      prevTexts: [ECHO_FREE_PREV],
      blueprint: BP_EMPTY,
      continuity: { characters: [] },
      cliches,
    });
    const c = r.checks.find((c) => c.name === 'echo_20gram')!;
    expect(c.pass).toBe(true);
    expect(r.hardFail).toBe(false);
  });

  it('cliche：第X层的试炼正在展开 模板系命中', () => {
    const r = runL0Checks({
      draft: '他沿着石阶向上，第四层的试炼正在展开，火光在墙上摇晃。',
      targetChars: 100,
      prevTexts: [],
      blueprint: BP_EMPTY,
      continuity: { characters: [] },
      cliches,
    });
    const c = r.checks.find((c) => c.name === 'cliche')!;
    expect(c.pass).toBe(false);
    expect(r.clicheHits).toContain('第四层的试炼正在展开');
  });
});

describe('L0 beat_coverage 分级词表 AND 层（DEC-2026-1120-10）', () => {
  const LW = { h: ['玉佩光'], l: ['铜镜摇'] }; // 中性占位词表（语义同构：H 词/L 词）
  const gradeBp = {
    goal: 'g',
    beats: [],
    mustHaveBeats: [{ text: 'H（撞见场：房东×阿美）', keywords: ['阿美'], grade: 'H' as const }],
    bannedTopics: [],
  };
  const noGradeBp = {
    goal: 'g',
    beats: [],
    mustHaveBeats: [{ text: '信物到手', keywords: ['玉佩'] }],
    bannedTopics: [],
  };
  const run = (draft: string, bp: object, landingWords?: { h: string[]; l: string[] }) =>
    runL0Checks({ draft, targetChars: 100, prevTexts: [], blueprint: bp as never, continuity: { characters: [] }, cliches, landingWords });
  // 关键词在场文（含 '阿美'，不含任何占位词表词）：隔离 OR 层，专测 AND 层
  const kwDraft = BEAT_MISS_DRAFT + '阿美在门口张望。';

  it('① 人名关键词命中但无词表词 → H 级节拍不覆盖（硬失败）；同输入无词表 → 覆盖（对照证明失败源=AND 层）', () => {
    const r = run(kwDraft, gradeBp, LW);
    const c = r.checks.find((x) => x.name === 'beat_coverage')!;
    expect(c.pass).toBe(false);
    expect(r.hardFail).toBe(true);
    expect(c.details).toContain('H（撞见场：房东×阿美）');
    const orOnly = run(kwDraft, gradeBp);
    expect(orOnly.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(true);
  });

  it('② 词表词命中但 keyword 全 miss → 不覆盖', () => {
    const r = run(BEAT_MISS_DRAFT + '她抬手碰了碰床头的玉佩光。', gradeBp, LW);
    expect(r.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(false);
  });

  it('③ keyword 与词表词双命中 → 覆盖', () => {
    const r = run(BEAT_MISS_DRAFT + '阿美侧身，床头的玉佩光晃了一下。', gradeBp, LW);
    expect(r.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(true);
  });

  it('④ 无 grade 旧条目：词表在场也只走 OR 层，行为与改前逐字节同形', () => {
    const r = run(BEAT_MISS_DRAFT, noGradeBp, LW);
    expect(r.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(false); // BEAT_MISS_DRAFT 不含 '玉佩'
    const good = run(BEAT_MISS_DRAFT + '他终于握住了那枚玉佩。', noGradeBp, LW);
    expect(good.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(true);
  });

  it('⑤ 词表缺失/空 → AND 层跳过（fail-open 放行）', () => {
    const empty = { h: [] as string[], l: [] as string[] };
    for (const lw of [undefined, empty]) {
      const r = run(BEAT_MISS_DRAFT + '阿美点头。', gradeBp, lw);
      expect(r.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(true);
    }
  });

  it('⑥ loadLandingWords：出厂默认文件已中性化=空表（DEC-2026-1122-02）；两节解析能力由夹具承接；缺失路径 → 空表不抛', () => {
    // 默认词表中性化（DEC-2026-1122-02）：项目不带默认词表，空表=AND 层 fail-open 放行=新用户零落地判定
    const lw = loadLandingWords(path.join(process.cwd(), 'config/quality/landing-words.default.txt'));
    expect(lw).toEqual({ h: [], l: [] });
    // 「默认文件解析出两节」能力改由夹具承接（原断言依赖默认词表非空，已随中性化改钉）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-lw-'));
    const f = path.join(dir, 'w.txt');
    fs.writeFileSync(f, '[H]\n玉佩光\n[L]\n窗棂摇\n', 'utf8');
    expect(loadLandingWords(f)).toEqual({ h: ['玉佩光'], l: ['窗棂摇'] });
    fs.rmSync(dir, { recursive: true, force: true });
    const missing = loadLandingWords(path.join(process.cwd(), 'config/quality/__no_such__.txt'));
    expect(missing).toEqual({ h: [], l: [] });
  });

  it('⑦ loadLandingWords 调情档护栏（DEC-2026-1122-01）：未知 [X] 节=节头识别但不入库，其下行忽略', () => {
    // 默认文件已中性化（DEC-2026-1122-02），护栏语义改由夹具钉：[调情] 节词不得进判定池（否则调情又变落地）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-lw-'));
    const f = path.join(dir, 'w.txt');
    fs.writeFileSync(f, '# 注释\n[H]\n甲\n[调情]\n乙\n丙\n[L]\n丁\n', 'utf8');
    const lw = loadLandingWords(f);
    expect(lw.l).not.toContain('乙');
    expect(lw.l).not.toContain('丙');
    expect(loadLandingWords(f)).toEqual({ h: ['甲'], l: ['丁'] });
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('L0 书级落地策略条目（DEC-2026-1122-01）', () => {
  const LW = { h: ['玉佩光'], l: ['铜镜摇', '铜镜暗'] }; // 中性占位词表（语义同构：H 词/L 词；L 两词测「≥2 不同 L」）
  const run = (draft: string, mustHaveBeats: BeatRequirement[], landingWords?: { h: string[]; l: string[] }) =>
    runL0Checks({
      draft,
      targetChars: 100,
      prevTexts: [],
      blueprint: { goal: 'g', beats: [], mustHaveBeats, bannedTopics: [] },
      continuity: { characters: [] },
      cliches,
      landingWords,
    });
  const cover = (draft: string, mustHaveBeats: BeatRequirement[], landingWords?: { h: string[]; l: string[] }) =>
    run(draft, mustHaveBeats, landingWords).checks.find((x) => x.name === 'beat_coverage')!;
  const mandateBeat = (grade: 'H' | 'L', text = '落地场'): BeatRequirement => ({ text, keywords: [], grade, source: 'mandate' });

  it('H 条目：1 个 H 词 → pass；0 H + 恰 1 个 L 词 → fail；0 H + 2 个不同 L 词 → pass', () => {
    const beat = mandateBeat('H');
    expect(cover('她抬手碰了碰床头的玉佩光。', [beat], LW).pass).toBe(true);
    const oneL = cover('铜镜摇了一下。', [beat], LW);
    expect(oneL.pass).toBe(false);
    expect(oneL.details).toContain('落地词未达'); // C 门锚语义迁移（details 落点级读数升级：书级未达 →（落地词未达））
    expect(cover('铜镜摇了一下，铜镜暗又亮起。', [beat], LW).pass).toBe(true);
  });

  it('L 条目：1 个 L 词 → pass；无 L 词 → fail', () => {
    const beat = mandateBeat('L');
    expect(cover('铜镜摇了一下。', [beat], LW).pass).toBe(true);
    expect(cover('他推开门。', [beat], LW).pass).toBe(false);
  });

  it('卡源同文条目（无 source）同正文 → 旧语义逐字节不变（1 个 L 词即满足 H 级 AND 层）', () => {
    const cardBeat: BeatRequirement = { text: '落地场', keywords: ['铜镜摇'], grade: 'H' };
    const draft = '铜镜摇了一下。';
    const old = cover(draft, [cardBeat], LW);
    expect(old.pass).toBe(true);
    expect(old.details).not.toContain('书级');
    // 同正文若换成 mandate 条目则最小牙不放行（≥2 不同 L）——证明放宽仅作用于 source==='mandate'
    expect(cover(draft, [mandateBeat('H')], LW).pass).toBe(false);
  });

  it('词表空 → mandate 条目 fail-open pass', () => {
    for (const lw of [undefined, { h: [] as string[], l: [] as string[] }]) {
      expect(cover('他推开门。', [mandateBeat('H')], lw).pass).toBe(true);
      expect(cover('他推开门。', [mandateBeat('L')], lw).pass).toBe(true);
    }
  });
});

describe('loadCliches 容错（audit 2026-11-23 F-1）', () => {
  it('缺文件 → 空表 fail-open（镜像 loadLandingWords，不再炸整章管线）', () => {
    expect(loadCliches(path.join(os.tmpdir(), `no-such-cliches-${Date.now()}.txt`))).toEqual({ hard: [], soft: [] });
  });

  it('坏正则行跳过、合法行保留；soft 前缀坏行同样容错', () => {
    const p = path.join(os.tmpdir(), `cliches-bad-${Date.now()}.txt`);
    fs.writeFileSync(p, '不是.*而是\n!坏括号(未闭合\n这一刻，他明白了\n', 'utf8');
    const r = loadCliches(p);
    expect(r.hard.map((re) => re.source)).toEqual(['不是.*而是', '这一刻，他明白了']);
    expect(r.soft).toEqual([]);
    fs.rmSync(p, { force: true });
  });
});

describe('L0 script_consistency（DEC-2026-1129-01③）', () => {
  // 自造中性字形夹具（配对表取字拼句，无真实小说文本）；Task-05 扫雷：.repeat→确定性洗牌（多重集不变，占比断言不动）
  const TRAD_POOL = '我們說話時見開關頭個過還進動聽對氣經來讓談錯覺車馬門風飛龍愛樂實條認識應該體間點給與詞語';
  const SIMP_POOL = '我们说话时见开关头个过还进动听对气经来让谈错觉车马门风飞龙爱乐实条认识应该体间点给与词语';
  const TRAD = shuffleChars(TRAD_POOL.repeat(6));
  const SIMP = shuffleChars(SIMP_POOL.repeat(6));
  const base = { prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches };

  it('硬失败：ref=simp + draft=trad → 产检查项且 hardFail=true', () => {
    const r = runL0Checks({ ...base, draft: TRAD, targetChars: countChars(TRAD), referenceText: SIMP });
    const c = r.checks.find((x) => x.name === 'script_consistency')!;
    expect(c.pass).toBe(false);
    expect(c.details).toContain('脚本不一致');
    expect(r.hardFail).toBe(true);
  });

  it('softMajor：相反脚本超阈 → softMajors+1 且 hardFail 不翻转', () => {
    const residue = shuffleChars(SIMP + '後'.repeat(Math.ceil(countChars(SIMP) * 0.06))); // 字形计数不变（≥6% 阈值语义保持），破周期防 intra
    const draft = residue;
    const r = runL0Checks({ ...base, draft, targetChars: countChars(draft), referenceText: SIMP });
    const c = r.checks.find((x) => x.name === 'script_consistency')!;
    expect(c.details).toContain('脚本残留超阈');
    expect(r.softMajors).toBe(1);
    expect(r.hardFail).toBe(false);
  });

  it('referenceText 缺省/空串 → 不产检查项', () => {
    for (const referenceText of [undefined, '']) {
      const r = runL0Checks({ ...base, draft: HAPPY_DRAFT, targetChars: 120, referenceText });
      expect(r.checks.some((x) => x.name === 'script_consistency')).toBe(false);
    }
  });
});

describe('L0 shrink_guard（DEC-2026-1129-01③）', () => {
  const base = { targetChars: 2156, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches };

  it('revised=2156 < 下限=2864 → 挂且 hardFail=true', () => {
    const r = runL0Checks({ ...base, draft: '字'.repeat(2156), minCharsFloor: 2864 });
    const c = r.checks.find((x) => x.name === 'shrink_guard')!;
    expect(c.pass).toBe(false);
    expect(c.details).toBe('revised=2156 < 下限=2864（原草稿 85% 观测线升硬门，DEC-2026-1129-01③）');
    expect(r.hardFail).toBe(true);
  });

  it('回归（DEC-2026-1202-09①）：draft 6647 → rewrite 5000（75%）被 85% 守卫拦（下限=round(6647×0.85)=5650）', () => {
    const floor = Math.round(6647 * 0.85);
    expect(floor).toBe(5650);
    const r = runL0Checks({ ...base, draft: '字'.repeat(5000), minCharsFloor: floor });
    const c = r.checks.find((x) => x.name === 'shrink_guard')!;
    expect(c.pass).toBe(false);
    expect(c.details).toBe('revised=5000 < 下限=5650（原草稿 85% 观测线升硬门，DEC-2026-1129-01③）');
    expect(r.hardFail).toBe(true);
  });

  it('revised=2864 ≥ 下限=2864 → pass 且 details 钉值', () => {
    const r = runL0Checks({ ...base, draft: pseudoDraft(2864, 'zi'), targetChars: 2864, minCharsFloor: 2864 }); // Task-05 扫雷：pass 路径禁周期文本（hardFail=false 断言）
    const c = r.checks.find((x) => x.name === 'shrink_guard')!;
    expect(c.pass).toBe(true);
    expect(c.details).toBe('revised=2864 ≥ 下限=2864');
    expect(r.hardFail).toBe(false);
  });

  it('minCharsFloor 缺省（起草轮）→ 不产该项', () => {
    const r = runL0Checks({ ...base, draft: HAPPY_DRAFT, targetChars: 120 });
    expect(r.checks.some((x) => x.name === 'shrink_guard')).toBe(false);
  });
});

describe('L0 word_density', () => {
  it('① PASS_DRAFT+LW → pass、softMajors=0、details 含 density=166.7', () => {
    const r = runL0Checks({ draft: WORD_DENSITY_PASS_DRAFT, targetChars: 300, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, landingWords: WORD_DENSITY_LW });
    const c = r.checks.find((x) => x.name === 'word_density')!;
    expect(c.pass).toBe(true);
    expect(r.softMajors).toBe(0);
    expect(c.details).toContain('density=166.7');
  });

  it('② FAIL_DRAFT+LW → fail、softMajors=1、hardFail=false、details 含 density=0.5', () => {
    const r = runL0Checks({ draft: WORD_DENSITY_FAIL_DRAFT, targetChars: 2000, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, landingWords: WORD_DENSITY_LW });
    const c = r.checks.find((x) => x.name === 'word_density')!;
    expect(c.pass).toBe(false);
    expect(r.softMajors).toBe(1);
    expect(r.hardFail).toBe(false);
    expect(c.details).toContain('density=0.5');
  });

  it('③ 空词表 → checks 不含 word_density（fail-open 同 beat_coverage）', () => {
    const r = runL0Checks({ draft: HAPPY_DRAFT, targetChars: 120, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, landingWords: { h: [], l: [] } });
    expect(r.checks.find((x) => x.name === 'word_density')).toBeUndefined();
  });
});

describe('L0 intra_echo_20gram', () => {
  it('FREE 夹具（非周期）→ pass，不触发 hardFail', () => {
    const r = runL0Checks({ draft: INTRA_FREE_DRAFT, targetChars: 500, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] } });
    const c = r.checks.find((x) => x.name === 'intra_echo_20gram')!;
    expect(c.pass).toBe(true);
    expect(r.hardFail).toBe(false);
  });

  it('HIT 夹具 S+S → fail、hardFail=true，details 含 selfHits=6 与 offset=0', () => {
    const r = runL0Checks({ draft: INTRA_HIT_DRAFT, targetChars: 50, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] } });
    const c = r.checks.find((x) => x.name === 'intra_echo_20gram')!;
    expect(c.pass).toBe(false);
    expect(r.hardFail).toBe(true);
    expect(c.details).toContain('selfHits=6');
    expect(c.details).toContain('offset=0');
  });
});

describe('L0 beat_coverage 落点级（续写质量批 C）', () => {
  const run = (bp: object, draft: string, landingWords?: { h: string[]; l: string[] }) =>
    runL0Checks({ draft, targetChars: 100, prevTexts: [], blueprint: bp as never, continuity: { characters: [] }, cliches, landingWords });

  it('① 双关键词仅含其一 → fail、details 含「缺关键词：更鼓」（AND 收紧）', () => {
    const bp = { goal: 'g', beats: [], mustHaveBeats: [{ text: '取信', keywords: ['密信', '更鼓'] }], bannedTopics: [] };
    const r = run(bp, BEAT_MISS_DRAFT + '他在枕下摸出那封密信。');
    const c = r.checks.find((x) => x.name === 'beat_coverage')!;
    expect(c.pass).toBe(false);
    expect(c.details).toContain('缺关键词：更鼓');
  });

  it('② 关键词全含 → pass、details 含「落点级」', () => {
    const bp = { goal: 'g', beats: [], mustHaveBeats: [{ text: '取信', keywords: ['密信', '更鼓'] }], bannedTopics: [] };
    const r = run(bp, BEAT_MISS_DRAFT + '更鼓敲过三巡，他在枕下摸出那封密信。');
    const c = r.checks.find((x) => x.name === 'beat_coverage')!;
    expect(c.pass).toBe(true);
    expect(c.details).toContain('落点级');
  });

  it('③ mustHaveBeats 空 + beats 非空 → pass、details 含「2 条常规节拍未做机械核验」', () => {
    const bp = { goal: 'g', beats: ['夜探', '取信'], mustHaveBeats: [], bannedTopics: [] };
    const r = run(bp, BEAT_MISS_DRAFT);
    const c = r.checks.find((x) => x.name === 'beat_coverage')!;
    expect(c.pass).toBe(true);
    expect(c.details).toContain('2 条常规节拍未做机械核验');
  });

  it('④ grade H 条目关键词全含但词表零命中 → fail（grade 牙保持）', () => {
    const bp = { goal: 'g', beats: [], mustHaveBeats: [{ text: '撞见', keywords: ['阿美'], grade: 'H' as const }], bannedTopics: [] };
    const r = run(bp, BEAT_MISS_DRAFT + '阿美在门口张望。', { h: ['玉佩光'], l: ['铜镜摇'] });
    expect(r.checks.find((x) => x.name === 'beat_coverage')!.pass).toBe(false);
  });
});

describe('L0 characterTruthPresent（续写质量批 C）', () => {
  it('① continuity.characters 空数组 → false', () => {
    const r = runL0Checks({ draft: HAPPY_DRAFT, targetChars: 120, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    expect(r.characterTruthPresent).toBe(false);
  });

  it('② 一条非空 state → true', () => {
    const r = runL0Checks({
      draft: HAPPY_DRAFT,
      targetChars: 120,
      prevTexts: [],
      blueprint: BP_EMPTY,
      continuity: { characters: [{ name: '甲', state: { 伤: '臂' } }] },
      cliches,
    });
    expect(r.characterTruthPresent).toBe(true);
  });
});

describe('L0 门参数契约绑定（bound，L4-A）', () => {
  it('绑定生效：bound.lengthBand=0.3 → length band=±30%；bound.wordDensityPerKilo=7 → density 阈值 7.0；bound 缺省 → 行为零变化（既有断言即锚）', () => {
    const draft = '字'.repeat(1250); // target 1000 → 超出 20% 带但落在 30% 带内
    const off = runL0Checks({ draft, targetChars: 1000, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches });
    const offLen = off.checks.find((c) => c.name === 'length')!;
    expect(offLen.pass).toBe(false);
    expect(offLen.details).toContain('band=±200');
    const on = runL0Checks({ draft, targetChars: 1000, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, bound: { styleDriftBand: 0.4, lengthBand: 0.3, wordDensityPerKilo: 6, shrinkGuardFloor: 0.85 } });
    const onLen = on.checks.find((c) => c.name === 'length')!;
    expect(onLen.pass).toBe(true);
    expect(onLen.details).toContain('band=±300');
    // density：FAIL_DRAFT density=0.5，阈值 6 与 7 均不过——断言 details 阈值文案随 bound 变化
    const dOff = runL0Checks({ draft: WORD_DENSITY_FAIL_DRAFT, targetChars: 2000, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, landingWords: WORD_DENSITY_LW });
    expect(dOff.checks.find((c) => c.name === 'word_density')!.details).toContain('≥6.0');
    const dOn = runL0Checks({ draft: WORD_DENSITY_FAIL_DRAFT, targetChars: 2000, prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, landingWords: WORD_DENSITY_LW, bound: { styleDriftBand: 0.4, lengthBand: 0.2, wordDensityPerKilo: 7, shrinkGuardFloor: 0.85 } });
    expect(dOn.checks.find((c) => c.name === 'word_density')!.details).toContain('≥7.0');
  });

  it('独立红线恒赢：bound 四键全设时，replay_ngram 仍按 0.35、tail_replay 仍按 0.20、plagiarism 仍 15、echo 仍 20 判定', () => {
    const bound = { styleDriftBand: 0.9, lengthBand: 0.5, wordDensityPerKilo: 0.1, shrinkGuardFloor: 0.1 };
    const base = { prevTexts: [], blueprint: BP_EMPTY, continuity: { characters: [] }, cliches, bound };
    const replay = runL0Checks({ ...base, draft: REPLAY_DRAFT, targetChars: 500, prevTexts: [REPLAY_PREV] });
    expect(replay.checks.find((c) => c.name === 'replay_ngram')!.pass).toBe(false);
    const tail = runL0Checks({ ...base, draft: TAIL_REPLAY_DRAFT, targetChars: 500, prevTexts: [TAIL_REPLAY_PREV] });
    expect(tail.checks.find((c) => c.name === 'tail_replay')!.pass).toBe(false);
    const plag = runL0Checks({ ...base, draft: PLAGIARISM_DRAFT, targetChars: 500, referenceTexts: [PLAGIARISM_REF] });
    expect(plag.checks.find((c) => c.name === 'plagiarism_ngram')!.pass).toBe(false);
    const echo = runL0Checks({ ...base, draft: ECHO_BAD_DRAFT, targetChars: 500, prevTexts: [ECHO_BAD_PREV] });
    expect(echo.checks.find((c) => c.name === 'echo_20gram')!.pass).toBe(false);
  });
});
