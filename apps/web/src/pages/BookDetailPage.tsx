import { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { RefreshCw } from 'lucide-react';
import { api, apiErrorText } from '../api/client';
import { startRunWithGate, type GateMount, type GateView } from '../fusionGate';
import FusionGateDialog from '../components/FusionGateDialog';
import SummaryConfirmDialog from '../components/SummaryConfirmDialog';
import OutlineTreeSection from './OutlineTreeSection';
import ForeshadowingsSection from './ForeshadowingsSection';
import RunAsideCard from '../components/RunAsideCard';
import BlindEvalSection from '../components/BlindEvalSection';
import ProfileBindBar from '../components/ProfileBindBar';
import { EmptyState } from '../components/EmptyState';
import { Badge, Button, Chip } from '../components/ui';
import { CardHeader } from '../components/Section';
import { checkboxBase, inputNarrow, selectBase, textareaBase } from '../components/Field';

/** 书详情七节锚点（DEC-2026-1118-02 D4 锚点分区）：纯文本 <a>（禁节名 aria-label，防与表单 label 撞车）。 */
const SECTIONS = [
  { id: 'sec-worldview', label: '设定' },
  { id: 'sec-outline-tree', label: '大纲' },
  { id: 'sec-foreshadowing', label: '伏笔' },
  { id: 'sec-characters', label: '人物卡' },
  { id: 'sec-style', label: '风格' },
  { id: 'sec-chapters', label: '章节' },
  { id: 'sec-blueprint', label: '蓝图' },
] as const;

/** 落地策略三态（DEC-2026-1122-01 Task-04）：off=关 / cadence-2=分级制每2章重 / cadence-custom=自定义N。 */
type MandateChoice = 'off' | 'cadence-2' | 'cadence-custom';

/** 锚点条滚动跟随（评议员 R4：禁 IntersectionObserver——jsdom 无此 API；scroll 监听+rAF 节流）。 */
function useActiveSection(enabled: boolean): string {
  const [active, setActive] = useState<string>(SECTIONS[0].id);
  useEffect(() => {
    if (!enabled) return;
    let raf = 0;
    const onScroll = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const doc = document.documentElement;
        if (window.innerHeight + window.scrollY >= doc.scrollHeight - 4) {
          setActive(SECTIONS[SECTIONS.length - 1].id);
          return;
        }
        let current: string = SECTIONS[0].id;
        for (const s of SECTIONS) {
          const el = document.getElementById(s.id);
          if (el && el.getBoundingClientRect().top <= 96) current = s.id;
        }
        setActive(current);
      });
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', onScroll);
    };
  }, [enabled]);
  return active;
}
import { DIM_SOURCE_COEXIST, DIM_SOURCE_NONE, STYLE_DIMENSIONS, collapseWhitespace, BRACKET_TAG_RE, renderBlueprintText } from '@inkforge/shared';
import type { BlueprintSuggestBody, BlueprintTextFields, CharacterDto, CharacterInstantiateDraftDto, ExportFormat, ForeshadowingDto, StyleBindBody, StyleProfileDto, SummaryCommitBody, SummaryGenerateResultDto } from '@inkforge/shared';

/** T6 单在途槽位：generate 起步即占位（result 先空稿），完成后换成真实结果；abort 用于取消。 */
type GenState = {
  chapterNo: number;
  result: SummaryGenerateResultDto;
  abort: AbortController;
  startedAt: number;
};
const EMPTY_GENERATE_RESULT: SummaryGenerateResultDto = { baseVersionId: '', summary: '', beats: [], openThreads: [], characterDeltas: [] };

/**
 * T6 生效标注：generate 的 THREADS/STATE 与页面既有伏笔/人物列表本地比对（D2 含已回收），
 * 六类文案逐字照计划 T5 节，传给 SummaryConfirmDialog.annotations；不新增服务端端点。
 */
function buildSummaryAnnotations(
  result: SummaryGenerateResultDto,
  foreshadowings: ForeshadowingDto[],
  characters: CharacterDto[],
): {
  threads: Record<string, string>;
  states: Record<string, string>;
  unmatched: { characters: string[]; threads: string[]; cards: Array<{ id: string; name: string }> };
} {
  const byDesc = new Map(foreshadowings.map((f) => [collapseWhitespace(f.description), f]));
  const threads: Record<string, string> = {};
  const unmatchedThreads: string[] = [];
  for (const raw of result.openThreads) {
    const m = BRACKET_TAG_RE.exec(raw);
    if (!m) {
      threads[raw] = '待裁决：无标签行，见「未匹配处理」';
      if (!unmatchedThreads.includes(raw)) unmatchedThreads.push(raw);
      continue;
    }
    const [, tag, desc] = m;
    const hit = byDesc.get(collapseWhitespace(desc));
    if (hit && (tag === 'resolved' || tag === 'advanced')) {
      threads[raw] = `将回收：${desc}（第${hit.plantedCh}章埋）`;
    } else if (!hit && tag === 'planted') {
      threads[raw] = `将新埋：${desc}`;
    } else if (hit && tag === 'planted') {
      threads[raw] = '已存在同名伏笔，不会重复埋';
    } else {
      threads[raw] = '待裁决：未命中既有伏笔，见「未匹配处理」';
      if (!unmatchedThreads.includes(raw)) unmatchedThreads.push(raw);
    }
  }
  const names = new Set(characters.map((c) => c.name));
  const aliasSet = new Set(characters.flatMap((c) => c.aliases ?? []));
  const states: Record<string, string> = {};
  const unmatchedCharacters: string[] = [];
  for (const d of result.characterDeltas) {
    if (names.has(d.name) || aliasSet.has(d.name)) {
      states[d.name] = `将更新人物「${d.name}」状态（与前章浅合并）`;
    } else {
      states[d.name] = '待裁决：档案无此名，见「未匹配处理」';
      if (!unmatchedCharacters.includes(d.name)) unmatchedCharacters.push(d.name);
    }
  }
  return {
    threads,
    states,
    unmatched: {
      characters: unmatchedCharacters,
      threads: unmatchedThreads,
      cards: characters.map((c) => ({ id: c.id, name: c.name })),
    },
  };
}

/**
 * 多选绑定 body 构造（DEC-2026-1120-07 抽出共享，防 StyleBindPanel 与建档向导 NewBookPage 两处漂移）：
 * checked 首位=主档（primaryProfileId），其余=auxProfileIds；dimsSource 未显式指定时七键全归主档
 * （与下方 StyleBindPanel save 的 dims[d]||primary 缺省语义一致，两处注释互指）。
 */
export function buildStyleBindBody(checked: string[], dimsSource?: Record<string, string>): StyleBindBody {
  const primary = checked[0] ?? '';
  return {
    primaryProfileId: primary,
    auxProfileIds: checked.slice(1),
    dimsSource: dimsSource ?? Object.fromEntries(STYLE_DIMENSIONS.map((d) => [d, primary])),
  };
}

/** 风格绑定面板（多选融合）：档案勾选（上限 4）+ 基准档案 + 维度来源收进高级设置；比例调整随 weights 退役删除（DEC-2026-1129-01④，六轴与范例取样恒按绑定档案数均分）。保存经 onBind 发多选 body，解绑发 {profileId:null}。 */
function StyleBindPanel({
  binding,
  profiles,
  onBind,
}: {
  binding: { primaryProfileId: string; auxProfileIds: string[]; dimsSource: Record<string, string>; legacySplits?: Record<string, string> } | null;
  profiles: StyleProfileDto[];
  onBind: (body: StyleBindBody) => void;
}) {
  // 初值由 props.binding 归一（null → 空）；面板只在书加载完成后挂载 + key 重建，首帧不会捕 null
  const [checked, setChecked] = useState<string[]>(() => (binding ? [binding.primaryProfileId, ...binding.auxProfileIds] : []));
  const [primary, setPrimary] = useState<string>(() => binding?.primaryProfileId ?? '');
  const [dims, setDims] = useState<Record<string, string>>(() => {
    const base: Record<string, string> = {};
    for (const d of STYLE_DIMENSIONS) base[d] = binding?.dimsSource?.[d] ?? binding?.primaryProfileId ?? '';
    return base;
  });
  // 用户显式改过的维度键：换基准档案时这些键不跟随重映射
  const [touched, setTouched] = useState<Set<string>>(() => new Set());

  const profileOf = (id: string) => profiles.find((p) => p.id === id);
  // 主+已勾辅（主排首）＝维度 select 的选项序
  const ordered = [primary, ...checked.filter((id) => id !== primary)].filter(Boolean);

  const toggle = (p: StyleProfileDto) => {
    if (checked.includes(p.id)) {
      // 失勾：主失勾回落 checked[0]；dims 中失勾档案的键回落主
      const next = checked.filter((id) => id !== p.id);
      const np = primary === p.id ? (next[0] ?? '') : primary;
      setChecked(next);
      setPrimary(np);
      setDims((prev) => {
        const out = { ...prev };
        // 共存键在余下档案 <2 时回落新主（单档案无共存语义，select 也不再渲染该选项）
        for (const d of STYLE_DIMENSIONS) if (out[d] === p.id || (out[d] === primary && !touched.has(d)) || (out[d] === DIM_SOURCE_COEXIST && next.length < 2)) out[d] = np;
        return out;
      });
    } else {
      if (checked.length >= 4) return; // 上限 4（1 主 + 3 辅）
      const next = [...checked, p.id];
      setChecked(next);
      if (!primary) {
        setPrimary(p.id);
        setDims((prev) => {
          const out = { ...prev };
          for (const d of STYLE_DIMENSIONS) if (!touched.has(d) && !out[d]) out[d] = p.id;
          return out;
        });
      }
    }
  };

  const changePrimary = (v: string) => {
    setPrimary(v);
    // 换主重映射：值===旧主且未 touched 的键改指新主（否则七键初值永远指旧主，critic 2.4）；比例成员未变不重算（N5）
    setDims((prev) => {
      const out = { ...prev };
      for (const d of STYLE_DIMENSIONS) if (!touched.has(d) && out[d] === primary) out[d] = v;
      return out;
    });
  };

  const save = () => {
    // dims 补齐七键：未显式改的键 = 主（缺省语义与 buildStyleBindBody 的 fallback 一致，两处互指防漂移）
    const dimsSource: Record<string, string> = {};
    for (const d of STYLE_DIMENSIONS) dimsSource[d] = dims[d] || primary;
    const ids = [primary, ...checked.filter((id) => id !== primary)].filter(Boolean);
    const body: StyleBindBody = buildStyleBindBody(ids, dimsSource);
    onBind(body);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {profiles.map((p) => {
          const isOn = checked.includes(p.id);
          const full = !isOn && checked.length >= 4;
          return (
            <label key={p.id} className="flex items-center gap-1.5 text-sm" title={full ? '最多绑定 4 个（1 主 + 3 辅）' : undefined}>
              <input
                type="checkbox"
                className={checkboxBase}
                aria-label={`风格档案勾选-${p.name}`}
                checked={isOn}
                disabled={full}
                onChange={() => toggle(p)}
              />
              {p.name}（v{p.version}）
            </label>
          );
        })}
      </div>
      <select
        aria-label="基准档案"
        title="规则全量、声线锚、画像默认归属归基准档案"
        className={`${selectBase} w-56`}
        value={primary}
        onChange={(e) => changePrimary(e.target.value)}
      >
        {primary === '' && <option value="">（未选基准档案）</option>}
        {checked.map((id) => {
          const p = profileOf(id);
          if (!p) return null;
          return (
            <option key={id} value={id}>
              {p.name}（v{p.version}）
            </option>
          );
        })}
      </select>
      {checked.length >= 2 && (
        <p className="w-full text-xs text-faint">六轴画像与范例取样恒按绑定档案数均分，不单独调配比；规则与术语始终为基准全量+辅去重补充，画像各维文本按高级设置取源。</p>
      )}
      <details className="w-full">
        <summary className="cursor-pointer text-sm">高级设置</summary>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {STYLE_DIMENSIONS.map((d) => (
            <label key={d} className="flex items-center gap-1 text-sm">
              {d}
              <select
                aria-label={`维度来源-${d}`}
                className={`${selectBase} w-44`}
                value={dims[d] ?? ''}
                onChange={(e) => {
                  setDims({ ...dims, [d]: e.target.value });
                  setTouched(new Set(touched).add(d));
                }}
              >
                {ordered.map((id) => {
                  const p = profileOf(id);
                  if (!p) return null;
                  return (
                    <option key={id} value={id}>
                      {p.name}（v{p.version}）
                    </option>
                  );
                })}
                {ordered.length >= 2 && <option value={DIM_SOURCE_COEXIST}>共存（各档案拼接）</option>}
                <option value={DIM_SOURCE_NONE}>不采用档案风格（按正文走）</option>
              </select>
            </label>
          ))}
          {Object.entries(binding?.legacySplits ?? {}).map(([dim, text]) => (
            <p key={dim} className="mt-1 w-full text-xs text-faint">{dim}：{text}</p>
          ))}
          <p className="mt-1 w-full text-xs text-faint">共存＝该维文本按绑定序（主→辅）拼接各勾选档案的非空文本，重复段去重。不采用＝该维不注入任何档案画像，按正文与设定写。</p>
        </div>
      </details>
      {/* 无主或零勾选禁用保存：防发 primaryProfileId:'' 吃 400（critic 2.4） */}
      <Button variant="primary" disabled={!primary || checked.length === 0} onClick={save}>
        保存绑定
      </Button>
      <Button variant="secondary" onClick={() => onBind({ profileId: null })}>
        解绑
      </Button>
    </div>
  );
}

/** 人物卡设定展示：baseSetting JSON 逐 entry 拼行，非法 JSON 显示原文，'{}' 显示占位。 */
function settingPreview(baseSetting: string): string {
  const raw = (baseSetting ?? '').trim();
  if (!raw || raw === '{}') return '（无设定）';
  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
      const flat = Object.entries(obj)
        .map(([k, v]) => `${k}: ${String(v)}`)
        .join('；');
      return flat || '（无设定）';
    }
  } catch {
    /* 原文展示 */
  }
  return raw;
}

/** 编辑态预填：与展示一致的展平文本（无设定 → 空串）；保存按 {"设定": text} 包裹约定回写。 */
function settingRawText(baseSetting: string): string {
  const p = settingPreview(baseSetting);
  return p === '（无设定）' ? '' : p;
}

export default function BookDetailPage() {
  const { bookId = '' } = useParams();
  const queryClient = useQueryClient();
  const { data: book, refetch } = useQuery({ queryKey: ['book', bookId], queryFn: () => api.getBook(bookId), refetchInterval: 4000 });
  const { data: profiles } = useQuery({ queryKey: ['style-profiles'], queryFn: api.listStyleProfiles, refetchInterval: 5000 });
  const { data: plotProfiles } = useQuery({ queryKey: ['plot-profiles'], queryFn: api.listPlotProfiles, refetchInterval: 5000 });
  const { data: spectrumProfiles } = useQuery({ queryKey: ['spectrum-profiles'], queryFn: api.listSpectrumProfiles, refetchInterval: 5000 });
  const { data: imitationProfiles } = useQuery({ queryKey: ['imitation-profiles'], queryFn: api.listImitationProfiles, refetchInterval: 5000 });
  const { data: characters, refetch: refetchCharacters } = useQuery({
    queryKey: ['characters', bookId],
    queryFn: () => api.listCharacters(bookId),
  });
  // T6 标注比对源：沿用既有伏笔端点（与伏笔区共享 query key），不新增服务端端点。
  const { data: foreshadowings } = useQuery({
    queryKey: ['foreshadowings', bookId],
    queryFn: () => api.listForeshadowings(bookId),
    refetchInterval: 5000,
  });
  // 章节摘要只读展示面（T3-UI）：无轮询——写侧两处失效点（confirmSummary 成功回调+RunAsideCard run done）
  const { data: summaries } = useQuery({ queryKey: ['summaries', bookId], queryFn: () => api.listSummaries(bookId) });
  const summariesByCh = useMemo(() => new Map((Array.isArray(summaries) ? summaries : []).map((s) => [s.chapterNo, s])), [summaries]);
  const [summaryOpenCh, setSummaryOpenCh] = useState<number | null>(null);
  const [bpFields, setBpFields] = useState<BlueprintTextFields>({ goal: '', beats: '', mustHaveBeats: '', bannedTopics: '' });
  // DEC-2026-1130-03：用户原始草稿快照——扩展永远从快照出发，不被上一轮 AI 输出回喂覆盖
  const userSeedRef = useRef<BlueprintTextFields | null>(null);
  // F3：goal 为单行 input，多行/超长粘贴会被浏览器挤成一行——给非阻断提示，blur/手改即收
  const [goalPasteHint, setGoalPasteHint] = useState(false);
  const [chapterNo, setChapterNo] = useState(1);
  // B3：本页一枚 select 统管本页三个生成入口（单章/整书/行内），默认 2 = 服务端默认
  const [maxRounds, setMaxRounds] = useState(2);
  // 落地策略（DEC-2026-1122-01 Task-04）：三态初值由 book.landingMandate 同步一次（防 4s 轮询覆盖用户未落库的编辑）
  const [mandateChoice, setMandateChoice] = useState<MandateChoice>('off');
  const [mandateN, setMandateN] = useState(2);
  const mandateSyncedRef = useRef(false);
  // 蓝图编辑区（owner 反馈②④）：章号默认接续末章；字数随章号同步（防 4s 轮询覆盖编辑，仅章号变化时重置）
  const [targetChars, setTargetChars] = useState(3000);
  const [suggesting, setSuggesting] = useState(false);
  const chapterNoInitRef = useRef(false);
  const targetCharsSyncRef = useRef(-1);
  // 人物下线（0009）：每卡行内章号草稿（默认下一章）
  const [offlineDraft, setOfflineDraft] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');
  // T6 补摘要：generate → 弹窗编辑确认 → commit，全页单在途（gen 非空即锁全部按钮）。
  const [gen, setGen] = useState<GenState | null>(null);
  const [committing, setCommitting] = useState(false);
  const [queuedRunId, setQueuedRunId] = useState('');
  const [worldText, setWorldText] = useState('');
  const [describing, setDescribing] = useState(false); // DEC-2026-1130-01 C 卡：AI 归纳在途
  const [outlineText, setOutlineText] = useState('');
  const [newCardName, setNewCardName] = useState('');
  const [newCardSetting, setNewCardSetting] = useState('');
  const [editingCard, setEditingCard] = useState<{ id: string; name: string; setting: string } | null>(null);
  // L2 两步确认：记录待确认删除的人物卡；取消/成功后收簇
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  // 删章（DEC-2026-1120-02）：章节行三态确认门（沿人物卡/版本删除先例）
  const [confirmingDeleteChapter, setConfirmingDeleteChapter] = useState<number | null>(null);
  const [deletingChapter, setDeletingChapter] = useState(false);
  // 生成前融合门（Task-05）：5 接入点统一走 startRunWithGate；宿主只渲染门，不含引擎逻辑
  const [gate, setGate] = useState<GateView | null>(null);
  const gateMount = useMemo<GateMount>(
    () => ({
      show: setGate,
      patch: (part) => setGate((prev) => (prev ? { ...prev, ...part } : prev)),
      hide: () => setGate(null),
    }),
    [],
  );
  const runWithGate = (startFn: () => Promise<void>) => {
    void startRunWithGate(bookId, startFn, gateMount).catch((e: unknown) => setMsg(`融合门失败：${(e as Error).message}`));
  };
  // book 每 4s 轮询；世界观/大纲编辑态只在首次加载同步一次，避免轮询覆盖未保存的编辑
  const metaSyncedRef = useRef(false);

  useEffect(() => {
    if (book && !metaSyncedRef.current) {
      setWorldText(book.description);
      setOutlineText(book.outline);
      metaSyncedRef.current = true;
    }
  }, [book]);

  // 落地策略初值：null/off→off；heavyEveryN===2→cadence-2；其余→custom（沿 meta 同步一次的纪律）
  useEffect(() => {
    if (!book || mandateSyncedRef.current) return;
    const m = book.landingMandate;
    if (!m || m.mode === 'off') setMandateChoice('off');
    else if (m.heavyEveryN === 2) setMandateChoice('cadence-2');
    else {
      setMandateChoice('cadence-custom');
      setMandateN(m.heavyEveryN ?? 3);
    }
    mandateSyncedRef.current = true;
  }, [book]);

  useEffect(() => {
    if (book && book.chapters.length > 0 && Object.values(bpFields).every((v) => v.trim() === '')) {
      const ch = book.chapters.find((c) => c.chapterNo === chapterNo) ?? book.chapters[0];
      if (ch.blueprint) {
        const fields = renderBlueprintText(ch.blueprint);
        setBpFields(fields);
        userSeedRef.current = fields; // 用户自己的草稿=扩展基准
      }
    }
  }, [book, chapterNo, bpFields]);

  // 章号默认接续末章（只初始化一次，不覆盖用户手改）
  useEffect(() => {
    if (book && !chapterNoInitRef.current) {
      const maxNo = book.chapters.reduce((m, c) => Math.max(m, c.chapterNo), 0);
      setChapterNo(maxNo + 1);
      chapterNoInitRef.current = true;
    }
  }, [book]);

  // 字数随章号同步：章号没变就不重置（轮询 book 引用常变，防覆盖用户编辑中的字数）
  useEffect(() => {
    if (book && targetCharsSyncRef.current !== chapterNo) {
      const ch = book.chapters.find((c) => c.chapterNo === chapterNo);
      setTargetChars(ch?.targetChars ?? 3000);
      targetCharsSyncRef.current = chapterNo;
    }
  }, [book, chapterNo]);

  const nextChapterNo = book ? book.chapters.reduce((m, c) => Math.max(m, c.chapterNo), 0) + 1 : 1;

  const saveBlueprint = async () => {
    try {
      const ch = book?.chapters.find((c) => c.chapterNo === chapterNo);
      const r = await api.putBlueprint(bookId, chapterNo, {
        title: ch?.title || `第${chapterNo}章`,
        blueprintText: bpFields,
        targetChars,
      });
      setMsg(`蓝图已保存：${r.title}（目标 ${targetChars} 字）`);
      void refetch();
    } catch (e) {
      setMsg(`保存失败：${apiErrorText(e)}`);
    }
  };

  const suggest = async (opts?: { useSeed?: boolean }) => {
    setMsg('');
    let body: BlueprintSuggestBody = { chapterNo };
    if (opts?.useSeed) {
      if (Object.values(bpFields).every((v) => v.trim() === '')) { setMsg('蓝图草稿为空：请先填写蓝图目标或各行内容'); return; }
      body = { chapterNo, seedText: userSeedRef.current ?? bpFields };
    }
    setSuggesting(true);
    try {
      const r = await api.suggestBlueprint(bookId, body);
      setBpFields(renderBlueprintText(r.blueprint));
      // DEC-2026-1130-01 B 卡：校验门 warnings 降级呈现——不阻断、不改落库行为
      const baseMsg = opts?.useSeed ? `已按草稿扩展为第 ${chapterNo} 章蓝图，可编辑后点「保存蓝图」` : `已填入第 ${chapterNo} 章蓝图建议，可编辑后点「保存蓝图」`;
      setMsg(r.warnings?.length ? `${baseMsg}；校验提示：${r.warnings.join('；')}` : baseMsg);
    } catch (e) {
      setMsg(`AI 建议失败：${apiErrorText(e)}（可在下方分栏直接手填）`);
    } finally {
      setSuggesting(false);
    }
  };

  const [batchBusy, setBatchBusy] = useState(false); // FB-F5-2（DEC-2026-1125-03）：批量蓝图建议进行中
  const pendingBlueprintCount = book?.chapters.filter((c) => !c.blueprint).length ?? 0;
  const batchBlueprint = async () => {
    setBatchBusy(true);
    try {
      const r = await api.batchBlueprintSuggest(bookId);
      setMsg(`批量蓝图建议：已生成 ${r.generated} / ${r.generated + r.failed} 章${r.failed > 0 ? `（失败 ${r.failed}）` : ''}`);
      void refetch();
    } catch (e) {
      setMsg(`批量蓝图建议失败：${apiErrorText(e)}`);
    } finally {
      setBatchBusy(false);
    }
  };

  const [instBusy, setInstBusy] = useState(false); // FB-F2-3（DEC-2026-1125-03）：实例化人物卡——未绑定=禁用+指引，不静默隐藏
  const [instDraft, setInstDraft] = useState<CharacterInstantiateDraftDto | null>(null);
  const openInstantiate = async () => {
    if (!book?.spectrumProfileId) return;
    setInstBusy(true);
    try {
      setInstDraft(await api.instantiateCharacters(bookId));
    } catch (e) {
      setMsg(`实例化失败：${apiErrorText(e)}`);
    } finally {
      setInstBusy(false);
    }
  };
  const saveInstantiateDraft = async () => {
    if (!instDraft) return;
    for (const c of instDraft.cards) {
      try {
        await api.createCharacter(bookId, { name: c.name, baseSetting: c.baseSetting }); // 逐张走既有端点，409 语义不动（计划红线）
      } catch (e) {
        setMsg(`保存「${c.name}」失败：${apiErrorText(e)}`);
      }
    }
    setInstDraft(null);
    void refetchCharacters();
  };

  const startContinue = async () => {
    setMsg('');
    setQueuedRunId('');
    const ch = book?.chapters.find((c) => c.chapterNo === chapterNo);
    if (!ch?.blueprint) {
      setMsg(`第 ${chapterNo} 章还没有蓝图：请先「保存蓝图」（或用 AI 建议生成）再发起续写`);
      return;
    }
    try {
      const r = await api.createRun({ bookId, fromChapter: chapterNo, toChapter: chapterNo, mode: 'continue', maxRounds });
      setMsg(`续写已入队 run ${r.runId.slice(0, 8)}`);
      setQueuedRunId(r.runId);
    } catch (e) {
      setMsg(`发起续写失败：${apiErrorText(e)}`);
    }
  };

  const generate = async () => {
    const r = await api.generateChapter(bookId, chapterNo, maxRounds);
    setMsg(`已入队 run ${r.runId}`);
  };

  const generateAll = async () => {
    const r = await api.generateAll(bookId, maxRounds);
    setMsg(`整书已入队 run ${r.runId}`);
  };

  const bindStyle = async (body: StyleBindBody): Promise<void> => {
    try {
      await api.bindStyle(bookId, body);
      // 解绑必须真发出去（缺陷⑦）：文案分两条；保存成功显性化 fewshot 默认开，不静默
      setMsg(body.profileId === null ? '风格档案已解绑（persona 快照一并清除）' : '风格档案已绑定；文风示例注入已默认开启（可手动关闭）');
      void refetch();
    } catch (e) {
      setMsg(`绑定失败：${(e as Error).message}`);
    }
  };

  const bindPlotProfile = async (profileId: string | null): Promise<void> => {
    try {
      await api.bindPlot(bookId, profileId);
      setMsg(profileId === null ? '剧情档案已解绑' : '剧情档案已绑定；AI 建议蓝图时将注入该剧情参考');
      void refetch();
    } catch (e) {
      setMsg(`剧情档案绑定失败：${apiErrorText(e)}`);
    }
  };

  const bindSpectrumProfile = async (profileId: string | null): Promise<void> => {
    try {
      await api.bindSpectrum(bookId, profileId);
      setMsg(profileId === null ? '人物光谱档案已解绑' : '人物光谱档案已绑定；AI 建议蓝图时将注入该人物光谱参考');
      void refetch();
    } catch (e) {
      setMsg(`人物光谱档案绑定失败：${apiErrorText(e)}`);
    }
  };

  const bindImitationProfile = async (profileId: string | null): Promise<void> => {
    try {
      await api.bindImitation(bookId, profileId);
      setMsg(profileId === null ? '仿写档案已解绑' : '仿写档案已绑定；AI 建议蓝图时将注入该结构拆解');
      void refetch();
    } catch (e) {
      setMsg(`仿写档案绑定失败：${apiErrorText(e)}`);
    }
  };

  // DEC-2026-1130-01 C 卡：AI 归纳世界观——dirty→确认门→只填编辑区、不自动落库；保存仍走「保存设定」。
  const suggestDescription = async () => {
    const dirty = worldText.trim() !== '' && worldText !== (book?.description ?? '');
    if (dirty && !window.confirm('世界观编辑区已有未保存内容，AI 归纳将覆盖当前文本，确定继续？')) return;
    setDescribing(true);
    try {
      const r = await api.descriptionSuggest(bookId);
      setWorldText(r.description);
      setMsg('AI 归纳完成：已填入编辑区，请检查后点「保存设定」落库');
    } catch (e) {
      setMsg(`AI 归纳失败：${apiErrorText(e)}`);
    } finally {
      setDescribing(false);
    }
  };

  const saveMeta = async () => {
    try {
      await api.putBookMeta(bookId, { description: worldText, outline: outlineText });
      setMsg('设定已保存');
      void refetch();
    } catch (e) {
      setMsg(`设定保存失败：${(e as Error).message}`);
    }
  };

  // 落地策略变更即单独 PUT meta（off 发 {mode:'off'}；不与 saveMeta 的 description/outline 合批，互不覆盖）
  const saveMandate = async (choice: MandateChoice, n: number) => {
    try {
      if (choice === 'off') {
        await api.putBookMeta(bookId, { landingMandate: { mode: 'off' } });
        setMsg('落地策略已保存：关闭');
      } else {
        const heavyEveryN = choice === 'cadence-2' ? 2 : n;
        await api.putBookMeta(bookId, { landingMandate: { mode: 'cadence', heavyEveryN } });
        setMsg(`落地策略已保存：分级制每${heavyEveryN}章一重`);
      }
    } catch (e) {
      setMsg(`落地策略保存失败：${apiErrorText(e)}`);
    }
  };

  const addCard = async () => {
    if (!newCardName.trim()) {
      setMsg('人物卡姓名不能为空');
      return;
    }
    try {
      await api.createCharacter(bookId, {
        name: newCardName.trim(),
        baseSetting: newCardSetting.trim() ? JSON.stringify({ 设定: newCardSetting.trim() }) : '{}',
      });
      setNewCardName('');
      setNewCardSetting('');
      setMsg('人物卡已添加');
      void refetchCharacters();
    } catch (e) {
      setMsg(`添加失败：${(e as Error).message}`);
    }
  };

  const saveCard = async () => {
    if (!editingCard) return;
    try {
      await api.updateCharacter(bookId, editingCard.id, {
        name: editingCard.name.trim(),
        baseSetting: editingCard.setting.trim() ? JSON.stringify({ 设定: editingCard.setting.trim() }) : '{}',
      });
      setEditingCard(null);
      setMsg('人物卡已保存');
      void refetchCharacters();
    } catch (e) {
      setMsg(`保存失败：${(e as Error).message}`);
    }
  };

  const removeCard = async (card: CharacterDto) => {
    try {
      await api.deleteCharacter(bookId, card.id);
      setConfirmingDeleteId(null);
      setMsg(`人物卡「${card.name}」已删除`);
      void refetchCharacters();
    } catch (e) {
      setMsg(`删除失败：${(e as Error).message}`);
    }
  };

  // 删章（DEC-2026-1120-02）：服务端按依赖序清理版本/运行步/摘要/人物状态（runs 头保留），删前自动留 -predelete- 快照
  const removeChapter = async (chapterNo: number): Promise<void> => {
    setDeletingChapter(true);
    try {
      await api.deleteChapter(bookId, chapterNo);
      setConfirmingDeleteChapter(null);
      setMsg(`第${chapterNo}章已删除（删前快照已留 -predelete-；可在「蓝图编辑」重存蓝图重生成）`);
      void refetch();
    } catch (e) {
      setMsg(`删除失败：${apiErrorText(e)}`);
      setConfirmingDeleteChapter(null);
    } finally {
      setDeletingChapter(false);
    }
  };

  // 人物下线（0009）：第 N 章起不再以在场身份注入写手；连续性快照带「已下线」防复活
  const offlineCard = async (card: CharacterDto) => {
    const ch = offlineDraft[card.id] ?? nextChapterNo;
    try {
      await api.updateCharacter(bookId, card.id, { offlineFromChapter: ch });
      setMsg(`人物「${card.name}」已设为第 ${ch} 章起下线`);
      void refetchCharacters();
    } catch (e) {
      setMsg(`下线失败：${apiErrorText(e)}`);
    }
  };

  const reviveCard = async (card: CharacterDto) => {
    try {
      await api.updateCharacter(bookId, card.id, { offlineFromChapter: null });
      setMsg(`人物「${card.name}」已恢复在场`);
      void refetchCharacters();
    } catch (e) {
      setMsg(`恢复失败：${apiErrorText(e)}`);
    }
  };

  const summarize = async (chapterNo: number) => {
    if (gen !== null) return; // 单在途：再点其他章直接忽略，不触发第二次 generate
    setMsg('');
    const abort = new AbortController();
    const startedAt = Date.now();
    setGen({ chapterNo, result: EMPTY_GENERATE_RESULT, abort, startedAt });
    try {
      const result = await api.summarizeGenerate(bookId, chapterNo, abort.signal);
      setGen((prev) => (prev?.abort === abort ? { ...prev, result } : prev));
    } catch (e) {
      if (abort.signal.aborted) return; // 取消不报错、不落 msg
      setGen(null);
      setMsg(`摘要失败：${apiErrorText(e)}`);
    }
  };

  const cancelSummary = () => {
    if (!gen) return;
    gen.abort.abort();
    setGen(null); // 不调 commit；服务端断连由 T3 signal 承接
  };

  const confirmSummary = async (body: SummaryCommitBody) => {
    if (!gen || committing || gen.result.baseVersionId === '') return;
    const current = gen;
    setCommitting(true);
    try {
      await api.summarizeCommit(bookId, current.chapterNo, body);
      setGen(null);
      setMsg(`第${current.chapterNo}章摘要已生成`);
      void refetch();
      void refetchCharacters();
      void queryClient.invalidateQueries({ queryKey: ['summaries', bookId] }); // T3-UI：展示面写侧失效点①
    } catch (e) {
      setMsg(`摘要失败：${apiErrorText(e)}`);
    } finally {
      setCommitting(false);
    }
  };

  const [exportFormat, setExportFormat] = useState<ExportFormat>('txt');
  const exportNow = async () => {
    try {
      const r = await api.exportBook(bookId, exportFormat);
      setMsg(`已导出 ${r.files.length} 个文件（${exportFormat}）`);
    } catch (e) {
      setMsg(`导出失败：${(e as Error).message}`);
    }
  };

  const doneCount = (book?.chapters ?? []).filter((c) => c.status === 'done').length;
  const activeSec = useActiveSection(Boolean(book));
  // T5 接线：一次算好标注与未匹配数组，弹窗两 prop 同源于此（confirmSummary/取消/在途零改动）。
  const summaryAnnotations = gen
    ? buildSummaryAnnotations(
        gen.result,
        Array.isArray(foreshadowings) ? foreshadowings : [],
        Array.isArray(characters) ? characters : [],
      )
    : null;
  return (
    <main className="mx-auto max-w-6xl px-8 py-8">
      <Link to="/" className="text-sm text-muted hover:text-ink">
        ← 书架
      </Link>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <h1 className="font-display text-[22px] font-semibold">{book?.title ?? '…'}</h1>
        {/* 详情 chip 条（D2） */}
        <Chip active>章节 {book?.chapters.length ?? 0}</Chip>
        <Chip active={doneCount > 0}>完成 {doneCount}</Chip>
        {book?.styleProfileId && (
          <Chip active>
            已绑定 {(book.styleBinding?.auxProfileIds.length ?? 0) + 1} 个（主：
            {(Array.isArray(profiles) ? profiles : []).find((p) => p.id === book.styleProfileId)?.name ?? book.styleProfileId}）
          </Chip>
        )}
        {book?.imitationProfileId && <Chip active>仿写已绑</Chip>}
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button variant="primary" onClick={() => runWithGate(generateAll)}>
          整书生成
        </Button>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          质量轮数
          <select
            aria-label="质量轮数"
            className={`${selectBase} w-24`}
            value={maxRounds}
            onChange={(e) => setMaxRounds(Number(e.target.value))}
          >
            <option value={1}>1 轮</option>
            <option value={2}>2 轮</option>
            <option value={3}>3 轮</option>
          </select>
        </label>
        <label className="flex items-center gap-1.5 text-xs text-muted">
          落地策略
          <select
            aria-label="落地策略"
            className={`${selectBase} w-32`}
            value={mandateChoice}
            onChange={(e) => {
              const choice = e.target.value as MandateChoice;
              setMandateChoice(choice);
              void saveMandate(choice, mandateN);
            }}
          >
            <option value="off">关</option>
            <option value="cadence-2">分级制每2章重</option>
            <option value="cadence-custom">自定义N</option>
          </select>
        </label>
        {mandateChoice === 'cadence-custom' && (
          <label className="flex items-center gap-1.5 text-xs text-muted">
            <input
              type="number"
              aria-label="每N章一重"
              className={inputNarrow}
              min={2}
              max={50}
              value={mandateN}
              onChange={(e) => {
                const raw = Number(e.target.value);
                const n = Number.isInteger(raw) ? Math.max(2, Math.min(50, raw)) : 2;
                setMandateN(n);
                void saveMandate('cadence-custom', n);
              }}
            />
          </label>
        )}
        <Button
          variant="quiet"
          iconOnly
          aria-label="刷新"
          title="刷新"
          onClick={() => void refetch()}
        >
          <RefreshCw size={16} strokeWidth={1.8} aria-hidden="true" />
        </Button>
        <span className="ml-auto inline-flex items-center gap-2">
          <select
            aria-label="导出格式"
            className={`${selectBase} w-40`}
            value={exportFormat}
            onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
          >
            <option value="chapters-md">分章 Markdown</option>
            <option value="combined-md">全书合并</option>
            <option value="txt">分章 TXT</option>
          </select>
          <Button variant="secondary" onClick={() => void exportNow()}>
            导出
          </Button>
        </span>
        <span className="w-full text-xs text-faint">导出文件保存到本机 data/exports/，不自动下载</span>
      </div>
      {/* 锚点条（D4）：sticky 跟随，纯文本 <a>；祖先链无 overflow-hidden/auto */}
      <nav aria-label="页面分区" className="sticky top-0 z-10 -mx-8 mt-4 flex flex-wrap items-center gap-1 border-b border-line bg-bg/85 px-8 py-2 backdrop-blur">
        {SECTIONS.map((s) => (
          <a
            key={s.id}
            href={`#${s.id}`}
            className={`rounded-full px-2.5 py-1 text-xs transition-colors ${
              activeSec === s.id ? 'bg-primary-soft font-medium text-primary-strong' : 'text-muted hover:text-ink'
            }`}
          >
            {s.label}
          </a>
        ))}
      </nav>
      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="min-w-0 space-y-6">

      <section id="sec-worldview" className="scroll-mt-16 rounded-card border border-line bg-surface">
        <CardHeader title="世界观与剧情大纲" />
        <div className="space-y-2 p-4">
          <textarea
            className={textareaBase}
            rows={6}
            aria-label="世界观"
            placeholder="世界观 / 规则（越具体越好）"
            value={worldText}
            onChange={(e) => setWorldText(e.target.value)}
          />
          <textarea
            className={textareaBase}
            rows={4}
            aria-label="剧情大纲"
            placeholder="全书剧情大纲（可选）：分卷 / 关键转折 / 结局走向"
            value={outlineText}
            onChange={(e) => setOutlineText(e.target.value)}
          />
          <ProfileBindBar
            label="剧情档案"
            profiles={Array.isArray(plotProfiles) ? plotProfiles : []}
            boundId={book?.plotProfileId ?? null}
            onBind={(id) => void bindPlotProfile(id)}
          />
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => void saveMeta()}>
              保存设定
            </Button>
            <Button variant="secondary" disabled={describing} onClick={() => void suggestDescription()}>
              AI 归纳
            </Button>
          </div>
        </div>
      </section>

      <div id="sec-outline-tree" className="scroll-mt-16">
        {bookId && <OutlineTreeSection bookId={bookId} />}
      </div>

      <div id="sec-foreshadowing" className="scroll-mt-16">
        {bookId && <ForeshadowingsSection bookId={bookId} />}
      </div>

      <section id="sec-characters" className="scroll-mt-16 rounded-card border border-line bg-surface">
        <CardHeader title="人物卡" />
        <div className="p-4">
          <ProfileBindBar
            label="人物光谱档案"
            profiles={Array.isArray(spectrumProfiles) ? spectrumProfiles : []}
            boundId={book?.spectrumProfileId ?? null}
            onBind={(id) => void bindSpectrumProfile(id)}
          />
          <ul className="space-y-2">
            {(characters ?? []).map((c) => (
              <li key={c.id} className="rounded-ctl border border-line px-3 py-2 text-sm">
                {editingCard?.id === c.id ? (
                  <div className="space-y-1">
                    <input
                      className={`${inputNarrow} w-40`}
                      aria-label="编辑姓名"
                      value={editingCard.name}
                      onChange={(e) => setEditingCard({ ...editingCard, name: e.target.value })}
                    />
                    <textarea
                      className={textareaBase}
                      rows={2}
                      aria-label="编辑设定"
                      value={editingCard.setting}
                      onChange={(e) => setEditingCard({ ...editingCard, setting: e.target.value })}
                    />
                    <div className="flex gap-2">
                      <Button variant="primary" size="sm" onClick={() => void saveCard()}>
                        保存
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setEditingCard(null)}>
                        取消
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-start gap-2">
                    <span className="font-medium">{c.name}</span>
                    <span className="min-w-0 flex-1 text-muted">{settingPreview(c.baseSetting)}</span>
                    {c.offlineFromChapter != null && <Badge tone="muted">第{c.offlineFromChapter}章起下线</Badge>}
                    {confirmingDeleteId === c.id ? (
                      <>
                        <span className="text-danger text-xs">该人物卡及其历史状态将一并删除，不可恢复。</span>
                        <Button variant="danger" size="sm" solid onClick={() => void removeCard(c)}>
                          确认删除
                        </Button>
                        <Button variant="secondary" size="sm" onClick={() => setConfirmingDeleteId(null)}>
                          取消
                        </Button>
                      </>
                    ) : (
                      <>
                        <Button
                          variant="quiet"
                          tone="primary"
                          size="sm"
                          onClick={() =>
                            setEditingCard({ id: c.id, name: c.name, setting: settingRawText(c.baseSetting) })
                          }
                        >
                          编辑
                        </Button>
                        {c.offlineFromChapter == null ? (
                          <>
                            <input
                              type="number"
                              min={1}
                              aria-label={`下线章号-${c.name}`}
                              title="从第几章起该角色退场"
                              className={`${inputNarrow} w-16`}
                              value={offlineDraft[c.id] ?? nextChapterNo}
                              onChange={(e) =>
                                setOfflineDraft({ ...offlineDraft, [c.id]: Number(e.target.value) || nextChapterNo })
                              }
                            />
                            <Button variant="quiet" tone="danger" size="sm" onClick={() => void offlineCard(c)}>
                              下线
                            </Button>
                          </>
                        ) : (
                          <Button variant="quiet" tone="primary" size="sm" onClick={() => void reviveCard(c)}>
                            恢复在场
                          </Button>
                        )}
                        <Button variant="quiet" tone="danger" size="sm" onClick={() => setConfirmingDeleteId(c.id)}>
                          删除
                        </Button>
                      </>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          <div className="mt-3 space-y-2 border-t border-line pt-3">
            <input
              className={`${inputNarrow} w-40`}
              placeholder="姓名"
              aria-label="新卡姓名"
              value={newCardName}
              onChange={(e) => setNewCardName(e.target.value)}
            />
            <textarea
              className={textareaBase}
              rows={2}
              placeholder="人物设定（身份 / 性格 / 目标…）"
              aria-label="新卡设定"
              value={newCardSetting}
              onChange={(e) => setNewCardSetting(e.target.value)}
            />
            <Button variant="secondary" size="sm" onClick={() => void addCard()}>
              添加人物
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={instBusy}
              disabled={!book?.spectrumProfileId}
              aria-describedby={!book?.spectrumProfileId ? 'instantiate-hint' : undefined}
              onClick={() => void openInstantiate()}
            >
              实例化人物卡
            </Button>
            {!book?.spectrumProfileId && (
              <span id="instantiate-hint" className="text-xs text-faint">请先在上方绑定人物光谱档案</span>
            )}
          </div>
          {instDraft && (
            <div className="mt-3 border-t border-line pt-2">
              {instDraft.warnings.length > 0 && (
                <ul role="alert" className="mb-2 text-xs text-muted">
                  {instDraft.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              )}
              {instDraft.cards.map((c, i) => (
                <div key={i} className="mb-2 flex items-start gap-2">
                  <input className={textareaBase} aria-label={`实例化姓名${i + 1}`} value={c.name} onChange={(e) => setInstDraft({ ...instDraft, cards: instDraft.cards.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} />
                  <textarea className={textareaBase} rows={2} aria-label={`实例化设定${i + 1}`} value={c.baseSetting} onChange={(e) => setInstDraft({ ...instDraft, cards: instDraft.cards.map((x, j) => (j === i ? { ...x, baseSetting: e.target.value } : x)) })} />
                </div>
              ))}
              <div className="flex gap-2">
                <Button variant="primary" size="sm" onClick={() => void saveInstantiateDraft()}>
                  确认入库
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setInstDraft(null)}>
                  取消
                </Button>
              </div>
            </div>
          )}
        </div>
      </section>

      <section id="sec-style" className="scroll-mt-16 rounded-card border border-line bg-surface">
        <CardHeader title="风格档案" />
        <div className="p-4">
          {/* 书加载完成才挂载 + 换书 key 重建（critic 2.4）：防 useState 初值首帧捕 null 永不重算 */}
          {book ? (
            <StyleBindPanel
              key={book.id}
              binding={book.styleBinding ?? null}
              profiles={Array.isArray(profiles) ? profiles : []}
              onBind={(body) => void bindStyle(body)}
            />
          ) : null}
          <p className="mt-2 text-xs text-faint">续写也注入混合风格：前文腔调优先，文风档案作质感参照。</p>
          {book?.styleProfileId && (
            <div className="mt-2 border-t border-line pt-2">
              <label htmlFor="book-style-fewshot" className="flex items-center gap-2 text-sm font-medium">
                <input
                  id="book-style-fewshot"
                  type="checkbox"
                  className={checkboxBase}
                  checked={book.styleFewshotOn}
                  onChange={(e) => {
                    const next = e.target.checked;
                    void api
                      .setBookFewshot(bookId, next)
                      .then((r) => {
                        setMsg(r.styleFewshotOn ? '文风示例注入已开启' : '文风示例注入已关闭');
                        void refetch();
                      })
                      .catch((err: unknown) => setMsg(apiErrorText(err)));
                  }}
                />
                文风示例注入
              </label>
              <p className="mt-1 text-xs text-faint">
                新绑定/重绑默认开启；关闭后不向写手注入范文片段；抄用检测仍以绑定样本为参考，不随开关关闭。
              </p>
            </div>
          )}
          <div className="mt-2 border-t border-line pt-2">
            <ProfileBindBar
              label="仿写档案"
              profiles={Array.isArray(imitationProfiles) ? imitationProfiles : []}
              boundId={book?.imitationProfileId ?? null}
              onBind={(id) => void bindImitationProfile(id)}
            />
          </div>
        </div>
      </section>

      <section id="sec-chapters" className="scroll-mt-16 rounded-card border border-line bg-surface">
        <CardHeader title="章节" />
        <ul className="space-y-1 p-4">
          {(book?.chapters ?? []).map((c) => {
            const chapterSummary = summariesByCh.get(c.chapterNo);
            const summaryOpen = summaryOpenCh === c.chapterNo;
            return (
            <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-ctl border border-line px-3 py-2">
              <span>
                第{c.chapterNo}章 {c.title}
              </span>
              <Badge tone={c.status === 'done' ? 'ok' : c.status === 'needs_human' ? 'warn' : 'muted'}>{c.status}</Badge>
              {chapterSummary && <Badge tone="info">有摘要</Badge>}
              {c.isOriginal && (
                <Button
                  variant="quiet"
                  tone="primary"
                  size="sm"
                  disabled={gen !== null}
                  loading={gen?.chapterNo === c.chapterNo}
                  onClick={() => void summarize(c.chapterNo)}
                >
                  补摘要
                </Button>
              )}
              <Button
                variant="quiet"
                tone="primary"
                size="sm"
                onClick={() => setSummaryOpenCh(summaryOpen ? null : c.chapterNo)}
              >
                {summaryOpen ? '收起' : '查看'}
              </Button>
              {summaryOpen && (
                <div className="w-full space-y-2 border-t border-line pt-2">
                  {chapterSummary ? (
                    <>
                      <div className="max-h-64 overflow-auto whitespace-pre-wrap text-xs">{chapterSummary.summary}</div>
                      <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                        <span>节拍：</span>
                        {chapterSummary.beats.length === 0 ? (
                          <span className="text-faint">无</span>
                        ) : (
                          chapterSummary.beats.map((b) => (
                            <Chip key={b}>{b}</Chip>
                          ))
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1 text-xs text-muted">
                        <span>伏笔线：</span>
                        {chapterSummary.openThreads.length === 0 ? (
                          <span className="text-faint">无</span>
                        ) : (
                          chapterSummary.openThreads.map((t) => (
                            <Chip key={t}>{t}</Chip>
                          ))
                        )}
                      </div>
                    </>
                  ) : (
                    <EmptyState title="无摘要" hint="点「补摘要」为该章生成摘要" className="py-4" />
                  )}
                </div>
              )}
              <Button
                variant="quiet"
                tone="primary"
                size="sm"
                className="ml-auto"
                onClick={() =>
                  runWithGate(() => api.generateChapter(bookId, c.chapterNo, maxRounds).then(() => setMsg(`第${c.chapterNo}章已入队`)))
                }
              >
                生成
              </Button>
              <Link
                className="inline-flex h-8 items-center gap-1.5 rounded-ctl border border-line bg-surface px-3 text-xs text-ink transition-colors hover:bg-bg"
                to={`/books/${bookId}/chapters/${c.chapterNo}`}
              >
                阅读
              </Link>
              {confirmingDeleteChapter === c.chapterNo ? (
                <>
                  <span className="text-danger text-xs">
                    删除将从磁盘永久移除该章全部版本、摘要与运行步，不可恢复（删前自动留 -predelete- 快照，同书保留最近 3 份）；可在「蓝图编辑」重存蓝图重生成。
                  </span>
                  <Button variant="danger" size="sm" solid loading={deletingChapter} onClick={() => void removeChapter(c.chapterNo)}>
                    确认删除
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setConfirmingDeleteChapter(null)}>
                    取消
                  </Button>
                </>
              ) : (
                <Button variant="quiet" tone="danger" size="sm" aria-label="删除章节" onClick={() => setConfirmingDeleteChapter(c.chapterNo)}>
                  删除
                </Button>
              )}
            </li>
            );
          })}
        </ul>
      </section>

      <section id="sec-blueprint" className="scroll-mt-16 rounded-card border border-line bg-surface">
        <CardHeader title="蓝图编辑" action={<span className="text-xs text-faint">QC 按目标字数 ±10% 校验</span>} />
        <div className="p-4">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-muted">
              章号
              <input
                type="number"
                min={1}
                className={`${inputNarrow} w-20`}
                value={chapterNo}
                onChange={(e) => setChapterNo(Number(e.target.value) || 1)}
              />
            </label>
            <label className="flex items-center gap-1.5 text-xs text-muted">
              字数
              <input
                type="number"
                min={500}
                step={100}
                aria-label="本章目标字数"
                className={`${inputNarrow} w-24`}
                value={targetChars}
                onChange={(e) => setTargetChars(Number(e.target.value) || 3000)}
              />
            </label>
            <Button variant="secondary" loading={suggesting} onClick={() => void suggest()}>
              AI 建议蓝图
            </Button>
            <Button variant="secondary" loading={suggesting} onClick={() => void suggest({ useSeed: true })}>
              基于已有草稿扩展
            </Button>
            <Button
              variant="secondary"
              loading={batchBusy}
              disabled={pendingBlueprintCount === 0}
              title={pendingBlueprintCount === 0 ? '当前书没有待生成蓝图的章节' : undefined}
              onClick={() => void batchBlueprint()}
            >
              一键批量蓝图建议
            </Button>
            <Button variant="primary" onClick={saveBlueprint}>
              保存蓝图
            </Button>
            <Button variant="secondary" onClick={() => runWithGate(generate)}>
              生成本章
            </Button>
            <Button variant="primary" onClick={() => runWithGate(startContinue)}>
              发起续写（第{chapterNo}章）
            </Button>
          </div>
          <p className="mt-2 text-xs text-faint">
            下一章续写：章号默认接续末章 → 「AI 建议蓝图」或手填各栏 → 「保存蓝图」→ 「发起续写」（取前文锚点声线；「生成本章」则按蓝图全新生成）。
            字数=本章目标字数，QC 按其 ±10% 校验。
          </p>
          <div className="mt-2 space-y-2">
            <input
              aria-label="蓝图目标"
              placeholder="本章一句话目标"
              value={bpFields.goal}
              onChange={(e) => {
                setGoalPasteHint(false);
                const next = { ...bpFields, goal: e.target.value };
                userSeedRef.current = next; // 用户编辑即最新意志
                setBpFields(next);
              }}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text');
                if (text.includes('\n') || text.length >= 200) setGoalPasteHint(true);
              }}
              onBlur={() => setGoalPasteHint(false)}
            />
            {goalPasteHint && (
              <p data-testid="goal-paste-hint" className="mt-1 text-xs text-muted">
                检测到多行或超长粘贴：将合并为单行。场景序列请逐行填入下方「节拍」栏，本栏建议只留一句话目标。
              </p>
            )}
            <textarea aria-label="节拍（每行一条）" className={`${textareaBase} h-32 font-mono text-xs`} placeholder="每行一条节拍" value={bpFields.beats} onChange={(e) => { const next = { ...bpFields, beats: e.target.value }; userSeedRef.current = next; setBpFields(next); }} />
            <textarea aria-label="必含节拍（每行一条）" className={`${textareaBase} h-32 font-mono text-xs`} placeholder="每行一条：[H] 正文 | 关键词1，关键词2（[H]/[L] 可省略，关键词必填）" value={bpFields.mustHaveBeats} onChange={(e) => { const next = { ...bpFields, mustHaveBeats: e.target.value }; userSeedRef.current = next; setBpFields(next); }} />
            <textarea aria-label="禁写话题（每行一条）" className={`${textareaBase} h-20 font-mono text-xs`} placeholder="每行一条禁写话题" value={bpFields.bannedTopics} onChange={(e) => { const next = { ...bpFields, bannedTopics: e.target.value }; userSeedRef.current = next; setBpFields(next); }} />
          </div>
          {msg && (
            <p className="mt-2 text-sm text-muted">
              {msg}
              {queuedRunId && (
                <Link className="ml-1 text-primary-strong hover:underline" to={`/runs/${queuedRunId}`}>
                  查看运行面板→
                </Link>
              )}
            </p>
          )}
        </div>
      </section>
        </div>
        <aside className="space-y-4 lg:sticky lg:top-6">
          <RunAsideCard runs={book?.runs ?? []} bookId={bookId} />
          <BlindEvalSection bookId={bookId} runs={book?.runs ?? []} />
        </aside>
      </div>
      {gen && summaryAnnotations && (
        <SummaryConfirmDialog
          open
          chapterNo={gen.chapterNo}
          result={gen.result}
          annotations={summaryAnnotations}
          unmatched={summaryAnnotations.unmatched}
          busy={committing || gen.result.baseVersionId === ''}
          startedAt={gen.startedAt}
          onCancel={cancelSummary}
          onConfirmed={(body) => confirmSummary(body)}
        />
      )}
      {gate && <FusionGateDialog {...gate} />}
    </main>
  );
}
