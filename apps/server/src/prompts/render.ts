import { DIMENSIONS, type BeatRequirement, type ChapterBlueprint, type Finding, type OutlineCardDto, type OutlineTreeDto, type StyleTermDto } from '@inkforge/shared';
import { TRIAGE_ANCHOR_BUDGET } from '../pipeline/triage';

const LENGTH_RULE = (target: number) => `字数目标 ${target} 字，允许偏差 ±20%。`;

/** 硬规则三行：长度带 0.9-1.1 + 字数自检 + 套话禁令 + 纯正文输出。 */
export function renderHardRules(targetChars: number): string {
  return [
    '【硬规则】',
    `1. 正文字数硬约束：以 ${targetChars} 字为目标写作，落在 ${Math.round(targetChars * 0.9)} 至 ${Math.round(targetChars * 1.1)} 字之间；${Math.round(targetChars * 1.2)} 字为绝对上限，超过视为废稿。写完正文后清点一遍字数，超出区间必须自行删改到区间内再输出。`,
    '2. 严禁套话句式，包括但不限于：「不是…而是…」「这一刻，他明白了」「空气仿佛凝固」「宛如」。',
    // 硬规则③强化（2026-12-10 owner 拍板②）：第七章「一、二、三」行首编号分节实证——字面只禁「标题」拦不住行首编号行，显式点名编号分节形态。
    '3. 直接输出正文，不要任何标题、小标题、行首编号分节（如以「一、」「二、」「1.」等编号起头的分节行），也不要解释或元信息；整章必须是连续的自然段。',
  ].join('\n');
}

/** draft 步任务段：含世界观要点、章节蓝图（goal/beats/mustHave/banned）与硬性要求。 */
export function renderDraft(input: { chapterNo: number; targetChars: number; worldview: string; blueprint: ChapterBlueprint }): string {
  const lines = [
    `【任务】撰写第 ${input.chapterNo} 章正文。${LENGTH_RULE(input.targetChars)}`,
    `【世界观要点】${input.worldview.slice(0, 100)}`,
    `【本章目标】${input.blueprint.goal}`,
    ...input.blueprint.beats.map((b, i) => `【节拍 ${i + 1}】${b}`),
    ...input.blueprint.mustHaveBeats.map((m) => `【必含节拍】${m.text}${m.grade !== undefined ? `（落地·${m.grade}级须显性词）` : ''}${m.keywords.length > 0 ? `（须出现关键词：${m.keywords.join('、')}）` : ''}`),
    ...(input.blueprint.bannedTopics.length > 0 ? [`【禁区】本章不得涉及：${input.blueprint.bannedTopics.join('；')}`] : []),
  ];
  return lines.join('\n');
}

/**
 * baseSetting 展平（DEC-2026-1130-01 A 卡）：JSON object → 逐 entry「k: v」以「；」连接；
 * 非 object / 解析失败 → trim 后原文；空 / '{}' → ''。从 renderCharacterCards 原样抽出，对外输出逐字节不变。
 */
function settingSummary(raw: string): string {
  const text = (raw ?? '').trim();
  if (!text || text === '{}') return '';
  try {
    const obj = JSON.parse(text) as Record<string, unknown>;
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      return Object.entries(obj)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join('；');
    }
    return text;
  } catch {
    return text;
  }
}

/**
 * 人物卡渲染：每卡一块「【人物卡】姓名 + 设定行」。
 * baseSetting 为 JSON 对象 → 逐 entry「k: v」以「；」连接；'{}' → 仅名字行；非法 JSON → trim 后原文。
 * 空数组返回空串（调用方据此跳过 characters 槽）。
 */
export function renderCharacterCards(cards: Array<{ name: string; baseSetting: string }>): string {
  const blocks = cards.map((c) => {
    const setting = settingSummary(c.baseSetting);
    return setting ? `【人物卡】${c.name}\n${setting}` : `【人物卡】${c.name}`;
  });
  return blocks.join('\n');
}

/**
 * planner 人物槽渲染（DEC-2026-1130-01 A 卡）：在册人物名单 + 设定摘要 + 最新状态，每人一行。
 * identity 取 settingSummary 前 60 字、state JSON 前 80 字；空数组 → ''（调用方据此跳过槽）。
 */
export function renderPlannerCharacterBrief(cards: Array<{ name: string; baseSetting: string; state: object | null }>): string {
  if (cards.length === 0) return '';
  const lines = ['【在册人物】'];
  for (const c of cards) {
    const identity = settingSummary(c.baseSetting).slice(0, 60);
    const stateStr = c.state ? JSON.stringify(c.state).slice(0, 80) : '';
    lines.push(`【人物】${c.name}${identity ? `｜${identity}` : ''}${stateStr ? `｜状态 ${stateStr}` : ''}`);
  }
  return lines.join('\n');
}

/**
 * 世界观归纳任务三行（DEC-2026-1130-01 C 卡）：素材由路由侧分段注入，此处只钉任务/素材/要求三行。
 */
export function renderDescriptionSuggestTask(args: { bookTitle: string }): string {
  return [
    `【任务】为《${args.bookTitle}》归纳世界观与剧情简介（后续 AI 续写将以此为背景参考）。`,
    '【素材】见上文分段：章节首尾采样 / 逐章摘要 / 在册人物名单。',
    '【要求】用不超过 1500 字的简体中文纯文本，覆盖世界观设定、主要人物及其关系、截至最新章的主线进展与未决悬念；只输出简介正文本身，不要输出任何标题、编号、markdown、代码块或解释。',
  ].join('\n');
}

/** qc 步输出协议块：评审任务 + 七维度清单 + 输出格式与示例 + 负约束。不嵌入正文（正文由槽承载）。 */
export function renderQcTask(derived?: Array<{ key: string; text: string }>): string {
  const derivedKeysPart = (derived ?? []).map((item) => `|${item.key}`).join('');
  // 无参=钉版逐字节锚（中文数字「四」）；有派生项=阿拉伯数字键数（C4 it1/it2 双锚）
  const countLabel = (derived?.length ?? 0) === 0 ? '四键' : `${4 + derived!.length} 键`;
  return [
    `【评审任务】请逐项检查以下七个维度，找出正文中存在的问题：`,
    ...DIMENSIONS.map((d) => `- ${d}`),
    `【正向核对（逐项判 pass/fail，evidence 引原文不超过 20 字）】`,
    `- openingHook：开头 300 字内是否入戏（事件或张力直接开场）`,
    `- midTurn：章内是否有至少一次起伏（冲突升级或反转）`,
    `- endCliffhanger：章尾钩子是否改变下一章前提（新威胁/新信息/关系变化/未决抉择）`,
    `- payoff：本章是否有至少一次小爽点（反击/进展/揭示/情感回报）`,
    ...(derived ?? []).map((item) => `- ${item.key}：${item.text}`),
    `【文风贴合评准】该维以本书文风档案的规则与范例方向为基准：档案要求高直白度或高露骨度时，露骨直白的表达即为贴合；不得以「过于直白」「应改含蓄」为由出 finding 或压低 OVERALL。`,
    `【输出格式】第一行输出 OVERALL: <1-10 整数>（整体评分）；若存在问题，随后每个问题输出一块，块间以单独一行 --- 分隔，每块恰好四行：`,
    `SEVERITY: blocker|major|minor`,
    `DIMENSION: <维度名，取自上述七维度之一>`,
    `QUOTE: <从正文中原样摘录的引文>`,
    `COMMENT: <一句评审意见>`,
    `【正向核对输出】无论是否有问题，均须在 OVERALL 行之后另起一行输出 additive 字段：positiveChecklist: { openingHook|midTurn|endCliffhanger|payoff${derivedKeysPart}: {pass, evidence} }（${countLabel}齐备，pass 取 true/false，evidence 引原文不超过 20 字）。`,
    `【OVERALL 锚点】1=废稿：复文、套话或剧情硬伤密集，无法修复；5=不合格：存在多项 major，人物或逻辑明显失真，须整章大改；8=可入库：至多个别 minor 瑕疵，节奏、人物与对话符合蓝图；10=范文级：无可指摘，可作展示样章。`,
    `示例：`,
    `OVERALL: 6`,
    `---`,
    `SEVERITY: major`,
    `DIMENSION: 示例维度`,
    `QUOTE: 示例引文`,
    `COMMENT: 示例评审意见`,
    `不要输出 JSON、markdown 代码块或任何解释；QUOTE 必须从正文原样摘录，不超过 30 字；无问题则只输出 OVERALL 行。`,
  ].join('\n');
}

/** 正向修法问题域枚举（DEC-2026-1202-01 卡 DG1；code-review 收口单源化）：五禁令源自 L0 机械命中（套话/复文/脚本/缩水/防抄），kind 真值源在此单一维护。 */
export type PositiveFixKind = 'cliche' | 'echo' | 'script' | 'shrink' | 'fewshot';

export const POSITIVE_FIX_KINDS: readonly PositiveFixKind[] = ['cliche', 'echo', 'script', 'shrink', 'fewshot'];

/** rewrite taskInstruction 输出锚串（code-review 收口）：渲染模板与追加定位共用，防文案改动静默失锚。 */
export const OUTPUT_ANCHOR = '直接输出';

/** 正向修法句映射（DEC-2026-1202-01 卡 DG1）：kind→改写方向；未知 kind → 空串。 */
export function renderPositiveFixHint(kind: string): string {
  switch (kind) {
    case 'cliche':
      return '改为只属于本人物的具体反应（感官细节/习惯动作/语气癖），删通用描写';
    case 'echo':
      return '改为推进新信息或新变化，删与前文重复处';
    case 'script':
      return '展开成现场：动作+对话+感官，让读者看到而非被告知';
    case 'shrink':
      return '砍静态描写与重复心理，保留推进剧情的句';
    case 'fewshot':
      return '范例只取腔调与尺度，内容走本章自己的事';
    default:
      return '';
  }
}

/** rewrite 步修订指令：findings 清单嵌入。 */
export function renderRewrite(input: { findings: Finding[]; taskInstruction: string }): string {
  return [
    `【需修复的问题清单】`,
    ...input.findings.map(
      (f, i) => `${i + 1}. [${f.severity}]（${f.dimension}）引文：${f.quote}——${f.comment}`,
    ),
    `【修订要求】${input.taskInstruction}`,
    // 输出格式行同族强化（2026-12-10 owner 拍板②）：rewrite 轮是编号分节扩写实证重灾区（r2 扩到十节）；「直接输出」锚串=OUTPUT_ANCHOR 定位依赖，禁动。
    `【输出格式】直接输出修订后的完整章节正文，保持连续自然段，不要任何解释、标记、标题或「一、二、三」式行首编号分节。`,
  ].join('\n');
}

/** 顶格续写指令（DEC-2026-1126-07）：断点直续、禁重复、禁总结，已写全文随指令一并回灌。
 *  续写质量批 D：第二可选参 styleBlock 非空时插首行指令之后、【已写正文】之前；缺省/空串输出与旧签名逐字节一致。 */
export function renderStitchContinuation(writtenSoFar: string, styleBlock?: string): string {
  return [
    '从断点直接续写正文，禁止重复已写内容、禁止总结。',
    ...(styleBlock ? [styleBlock] : []),
    '【已写正文】',
    writtenSoFar,
    '【从断点继续】',
  ].join('\n');
}

/** draft 低带扩写指令（Task-09，DEC-2026-1201-01）：起草版低于字数带下限时定向续写补足；四行文案钉死（contract.test 钉形态）。
 *  续写质量批 D：第三可选参 styleBlock 同构插入首行之后（缺省零变化）。 */
export function renderExpandContinuation(writtenSoFar: string, deficitChars: number, styleBlock?: string): string {
  return [
    `【扩写任务】正文尚未达到目标字数，还差约 ${deficitChars} 字。从断点直接续写正文补足，禁止重复已写内容、禁止总结、禁止提前收尾。`,
    ...(styleBlock ? [styleBlock] : []),
    '【已写正文】',
    writtenSoFar,
    '【从断点继续】',
  ].join('\n');
}

/** 续写段浓缩风格块（续写质量批 D）：只带规则/词表行——禁带 fewShot 样本、七维画像文本、任何原文片段
 *  （plagiarism 15 字闸门防误触，取证样本口径）。块形钉死：
 *  【文风锚定】\n<rulesText 前 3 非空行原样整行>\n· 尺度：<scaleDimText>（非空才产）\n【高频词提醒】\n· <term>：<note>（前 5 条，300 字贪心，同 renderTaskSummaryBlock 手法）
 *  输入全空 → ''（调用方不拼块，零污染）。 */
export function renderContinuationStyleBlock(input: { styleRulesText?: string; freqTerms?: StyleTermDto[]; scaleDimText?: string }): string {
  const parts: string[] = [];
  const ironRules = (input.styleRulesText ?? '').split('\n').map((l) => l.trim()).filter((l) => l !== '').slice(0, 3);
  const scaleLine = (input.scaleDimText ?? '').trim();
  if (ironRules.length > 0) {
    parts.push(['【文风锚定】', ...ironRules, ...(scaleLine !== '' ? [`· 尺度：${scaleLine}`] : [])].join('\n'));
  }
  if ((input.freqTerms?.length ?? 0) > 0) {
    const lines = input.freqTerms!.slice(0, 5).map((t) => `· ${t.term}：${t.note}`);
    const accLines: string[] = [];
    for (const cand of lines) {
      if (['【高频词提醒】', ...accLines, cand].join('\n').length > LANDING_POOL_BUDGET_CHARS && accLines.length > 0) break;
      accLines.push(cand);
    }
    parts.push(['【高频词提醒】', ...accLines].join('\n'));
  }
  return parts.join('\n\n');
}

/** 显性词池贪心预算（D-C，DEC-2026-1122-03②）：词池作用=可执行词清单非全量字典，不得挤压任务协议（task 槽 800）。 */
export const LANDING_POOL_BUDGET_CHARS = 300;

/** task 槽尾部 recency 摘要块（DEC-2026-1120-10）：必含节拍文本+关键词（带 grade 显示落地分级）、文风铁则（rulesText 前 3 非空行）、
 *  显性词参考（落地词池，DEC-2026-1122-03②：H∪L 池随 grade 选池、300 字符贪心、居块末位让位铁则 D-D）。
 *  Task-07（DEC-2026-1201-01）：铁则块第 4 行=尺度画像行（scaleDimText 非空才产）、块尾【高频词提醒】恒末位（freqTerms 前 5 条、300 字贪心）。
 *  块序钉死：硬要求→铁则（含尺度）→显性词参考→高频词提醒。块全空返回 ''——无蓝图硬要求且无档案的书零污染。签名不动 renderDraft/renderRewrite（contract.test 钉其形态）。 */
export function renderTaskSummaryBlock(input: { mustHaveBeats: BeatRequirement[]; styleRulesText?: string; landingWords?: { h: string[]; l: string[] }; freqTerms?: StyleTermDto[]; scaleDimText?: string }): string {
  const parts: string[] = [];
  if (input.mustHaveBeats.length > 0) {
    parts.push([
      '【本章硬要求】',
      ...input.mustHaveBeats.map(
        (m) => `· ${m.text}${m.grade !== undefined ? `（落地·${m.grade}级须显性词）` : ''}${m.keywords.length > 0 ? `（须出现关键词：${m.keywords.join('、')}）` : ''}`,
      ),
    ].join('\n'));
  }
  const ironRules = (input.styleRulesText ?? '').split('\n').map((l) => l.trim()).filter((l) => l !== '').slice(0, 3);
  const scaleLine = (input.scaleDimText ?? '').trim(); // Task-07：尺度行=铁则块第 4 行（空不产；随既有块在场，孤尺不产块）
  if (ironRules.length > 0) {
    parts.push(['【文风铁则】', ...ironRules, ...(scaleLine !== '' ? [`· 尺度：${scaleLine}`] : [])].join('\n'));
  }
  const gradeH = input.mustHaveBeats.some((m) => m.grade === 'H');
  const gradeL = input.mustHaveBeats.some((m) => m.grade === 'L');
  const lw = input.landingWords;
  const poolRaw = gradeH ? [...(lw?.h ?? []), ...(lw?.l ?? [])] : lw?.l ?? [];
  if ((gradeH || gradeL) && poolRaw.length > 0) {
    // 贪心：逐词 '、' 连接，超预算且已收词即停（至少收 1 词，D-C）
    let acc = '';
    for (const cand of poolRaw) {
      const next = acc ? `${acc}、${cand}` : cand;
      if (next.length > LANDING_POOL_BUDGET_CHARS && acc !== '') break;
      acc = next;
    }
    const hitRule = gradeH
      ? 'H级场景至少使用 1 个 H 池词或 2 个不同 L 池词；L级场景至少 1 个 L 池词。整章自然分布，不得堆砌单句。'
      : 'L级场景至少 1 个 L 池词。整章自然分布，不得堆砌单句。';
    parts.push([`【显性词参考】`, `落地词池（${gradeH ? 'H∪L' : 'L'}）：${acc}`, hitRule].join('\n'));
  }
  if ((input.freqTerms?.length ?? 0) > 0) {
    // Task-07【高频词提醒】恒末位：取前 5 条逐行，贪心预算复用 LANDING_POOL_BUDGET_CHARS（已收 ≥1 行后超预算即停，同显性词池手法）
    const lines = input.freqTerms!.slice(0, 5).map((t) => `· ${t.term}：${t.note}`);
    const accLines: string[] = [];
    for (const cand of lines) {
      if (['【高频词提醒】', ...accLines, cand].join('\n').length > LANDING_POOL_BUDGET_CHARS && accLines.length > 0) break;
      accLines.push(cand);
    }
    parts.push(['【高频词提醒】', ...accLines].join('\n'));
  }
  return parts.join('\n\n');
}

/** summarize 步指令：四段输出协议。 */
export function renderSummarize(input: {
  chapterNo: number;
  content: string;
  roster: string[];
  rosterTruncated: boolean;
  foreshadowTitles: string[];
  foreshadowTruncated: boolean;
}): string {
  const inject: string[] = [];
  if (input.roster.length > 0) {
    inject.push(
      `【已知角色名册】（STATE 优先使用下列名字，括号内别名同样可用；名册遗漏的本章出场人物照常写入 STATE，落库时逐行裁决）`,
      ...input.roster.map((name) => `- ${name}`),
    );
    if (input.rosterTruncated) inject.push(`（名册未列全，超出上限部分未列出）`);
  }
  if (input.foreshadowTitles.length > 0) {
    inject.push(
      `【既有伏笔清单】（[advanced]/[resolved] 只可指向下列条目）`,
      ...input.foreshadowTitles.map((title) => `- ${title}`),
    );
    if (input.foreshadowTruncated) inject.push(`（伏笔未列全，超出上限部分未列出）`);
  }
  return [
    `【待摘要正文开始】`,
    input.content,
    `【待摘要正文结束】`,
    ...inject,
    `【输出格式】严格遵循：`,
    `SUMMARY: <不超过 120 字的本章梗概>`,
    `BEATS:`,
    `- <节拍 1>`,
    `THREADS:`,
    `- [planted] <新埋伏笔> 或 [advanced] <推进的既有伏笔> 或 [resolved] <回收的伏笔>`,
    `STATE:`,
    `角色名={"位置":"...","持有":[...]}`,
  ].join('\n');
}

function headExcerpt(text: string, n: number): string {
  return text.length > n ? `${text.slice(0, n)}…` : text;
}

function tailExcerpt(text: string, n: number): string {
  return text.length > n ? `…${text.slice(-n)}` : text;
}

/**
 * planner 蓝图任务段：行协议 + 负约束 + 书籍简介/上一章末尾/连续性摘录。
 * 协议与负约束前置，保证 task 槽 300 字预算内不被截断；context 全量由 continuity/prevTail 槽承载。
 */
export function renderBlueprintTask(args: {
  chapterNo: number;
  bookTitle: string;
  prevTail: string;
  continuityText: string;
}): string {
  return [
    `【任务】为第 ${args.chapterNo} 章拟蓝图。书名《${args.bookTitle}》。`,
    `【输出格式】`,
    `GOAL: 一句话本章目标`,
    `BEATS: 每行一条 2-4 节拍`,
    `HOOK: 结尾钩子一句`,
    `LANDING: 本章落地格，形态为 H（场景）或 L（场景），场景写具体人物事件`,
    `不要输出 JSON、markdown 代码块或任何解释；不要复述前文情节；每行前缀必须为 GOAL:/BEATS 条目/HOOK:/LANDING: 之一`,
    `【剧情承接】本章蓝图必须承接上一章末尾钩子与悬念推进剧情，不得与前文脱节。`,
    `【人物一致】人物言行动机必须符合其最新角色状态与设定，不得让已下线人物登场。`,
    `【伏笔节奏】未回收伏笔为可选素材，本章至多推进或回收 1-2 条，选与本章目标最相关者，其余不要融入本章。`,
    `【上一章末尾摘录】${tailExcerpt(args.prevTail, 30) || '（无）'}`,
    `【连续性摘要】${headExcerpt(args.continuityText, 30) || '（无）'}`,
  ].join('\n');
}

/**
 * planner 全书蓝图任务段（入口 B）：每章一块行协议 + 负约束。
 * 世界观走独立 worldview 槽（budgets.outline.worldview），任务段只承载协议保证不被截断。
 */
export function renderOutlineTask(args: { bookTitle: string; chapterCount: number }): string {
  return [
    `【任务】为《${args.bookTitle}》拟全书蓝图，共 ${args.chapterCount} 章（第 1..${args.chapterCount} 章，每章一块，章号连续）。`,
    `【输出格式】每章以「# 章号」行开头，块内：`,
    `GOAL: 一句话本章目标`,
    `BEATS: 每行一条 2-4 节拍`,
    `HOOK: 结尾钩子一句`,
    `不要输出 JSON、markdown 代码块或任何解释；不要复述世界观原文；每块必须含 GOAL/BEATS/HOOK 三行。`,
  ].join('\n');
}

/** 三级大纲树任务段：行协议 + 滚动卡区间要求 + 负约束。协议行前置保证 task 槽预算内不被截断。 */
export function renderOutlineTreeTask(args: { bookTitle: string; chapterCount: number }): string {
  return [
    `【任务】为《${args.bookTitle}》拟三级大纲树：卷 → 阶段 → 滚动执行卡，全书共 ${args.chapterCount} 章。`,
    `【滚动卡要求】每卡覆盖一段连续章号（如 第1-4章），全部卡的区间须连续铺满第 1..${args.chapterCount} 章。`,
    `【输出格式】行协议，每行前缀必须是 VOLUME:/STAGE:/CARD:/BODY: 之一：`,
    `VOLUME: <卷题>`,
    `BODY: <卷级说明>`,
    `STAGE: <阶段题>`,
    `BODY: <阶段级说明>`,
    `CARD: 第<a>-<b>章 <卡题>`,
    `BODY: <该卡写作要点>`,
    `STAGE 挂最近一个 VOLUME 之下，CARD 挂最近一个 STAGE 之下；每卷至少一个阶段，每阶段至少一张卡；不要输出 JSON、markdown 代码块或任何解释。`,
  ].join('\n');
}

/** 已有三级树缩进单行摘要（suggest 注入防重复生成/保持上层延续）。 */
export function renderOutlineTreeBrief(tree: OutlineTreeDto): string {
  const lines: string[] = [];
  for (const v of tree.volumes) {
    lines.push(`卷${v.seq}: ${v.title}`);
    for (const s of v.stages) {
      lines.push(`  阶段${s.seq}: ${s.title}`);
      for (const c of s.cards) {
        const range = c.chapterFrom !== null && c.chapterTo !== null ? `第${c.chapterFrom}-${c.chapterTo}章 ` : '';
        lines.push(`    卡: ${range}${c.title}`);
      }
    }
  }
  return lines.join('\n');
}

/** outline-check 用卡安排清单（含章号区间的卡），body 为空时不带冒号。 */
export function renderOutlineCardSchedule(cards: OutlineCardDto[]): string {
  return cards
    .map((c) => {
      const range = c.chapterTo !== null ? `第${c.chapterFrom}-${c.chapterTo}章` : `第${c.chapterFrom}章起`;
      return c.body ? `${range} ${c.title}：${c.body}` : `${range} ${c.title}`;
    })
    .join('\n');
}

/** outline-check 任务段：近 3 章摘要 vs 卡安排语义复核，自由文本报告。 */
export function renderOutlineCheckTask(args: { summariesText: string; cardsText: string }): string {
  return [
    `【任务】对照「近 3 章摘要」与「大纲卡安排」，指出正文实际进展相对大纲安排的偏离：未按卡推进、章号跳跃、情节与卡安排冲突、节奏失衡。`,
    `【输出格式】直接输出复核报告（分条列出；完全贴合则输出「无偏离」），不要 JSON、markdown 代码块或任何解释。`,
    `【近 3 章摘要】`,
    args.summariesText,
    `【大纲卡安排】`,
    args.cardsText,
  ].join('\n');
}

/** 设定集精炼任务段（单次与每段 map 共用）：保留规则体系、约束条件与人物关系网，压到预算字数。 */
export function renderRefineTask(raw: string, budgetChars: number): string {
  return [
    '【任务】精炼下方设定集文本：保留规则体系、约束条件与人物关系网，合并语义重复项，不得新增设定。',
    `【输出要求】直接输出精炼正文，压到预算 ${budgetChars} 字以内，字数上限 ${budgetChars} 字，不要标题、解释或元信息。`,
    `【本段字数】${raw.length}`,
    '【原文】',
    raw,
  ].join('\n');
}

/** 设定集精炼合并任务段（reduce）：保留规则体系、约束条件与人物关系网，合并去重压到预算字数。 */
export function renderRefineReduceTask(chunkOutputs: string[], budgetChars: number): string {
  return [
    '【任务】合并下方分段精炼结果：保留规则体系、约束条件与人物关系网，合并去重，不得新增设定。',
    `【输出要求】直接输出合并后的正文，预算 ${budgetChars} 字以内，字数上限 ${budgetChars} 字，不要标题、解释或元信息。`,
    '【分段结果】',
    chunkOutputs.join('\n\n'),
  ].join('\n');
}

/** rewrite 前置唯一 LLM 分诊任务（蓝图 §⑤）：误报/句修/段修/结构四分诊，块序与输出格式文案为内容钉值禁改（DEC-2026-1203-09）。 */
export function renderTriageTask(input: { findings: Finding[]; l0FailedNames: string[]; continuityAnchor?: string }): string {
  const anchor =
    input.continuityAnchor !== undefined && input.continuityAnchor.length > TRIAGE_ANCHOR_BUDGET
      ? input.continuityAnchor.slice(-TRIAGE_ANCHOR_BUDGET)
      : input.continuityAnchor;
  return [
    `【分诊任务】`,
    `【审校发现】`,
    ...input.findings.map((f) => `- [${f.severity}]（${f.dimension}）引文：${f.quote}——${f.comment}`),
    `【机械门未过】${input.l0FailedNames.length > 0 ? input.l0FailedNames.join('、') : '（无）'}`,
    `【事实基线】${anchor !== undefined && anchor.length > 0 ? anchor : '（无）'}`,
    `【输出格式】VERDICT: false_positive|sentence|section|structure 一行；CONFIDENCE: 0-1 一行；NOTE: 一行理由。误报=所列问题不成立；句修=句级定点修复；段修=多段落改写；结构=事件链/章节结构问题需整章重写。`,
  ].join('\n');
}
