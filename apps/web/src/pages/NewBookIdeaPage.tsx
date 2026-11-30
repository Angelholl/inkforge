import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client';
import { startRunWithGate, type GateMount, type GateView } from '../fusionGate';
import FusionGateDialog from '../components/FusionGateDialog';
import SettingsImportPanel, { type SettingsImportApplied } from '../components/SettingsImportPanel';
import { CHAPTER_COUNT_HINT_BIG, clampChapterCount, renderBlueprintText, type OutlineItemDto } from '@inkforge/shared';
import { Button } from '../components/ui';
import { checkboxBase, inputBase, inputNarrow, textareaBase } from '../components/Field';

type Step = 'setup' | 'review' | 'launch';

/**
 * 入口 B 生成模式三步向导（docs/plans/2026-11-14-entry-b-generate-mode.md）：
 * ①书名 + 世界观 + 剧情大纲 + 人物卡 + 章节数 → 建书并一次生成全书蓝图（行协议分块）；
 * ②蓝图审阅（逐章采用/编辑）→ 批量 PUT 蓝图；③发起 generate run（1..N）。
 */
export default function NewBookIdeaPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>('setup');
  const [title, setTitle] = useState('');
  const [worldview, setWorldview] = useState('');
  const [outlineText, setOutlineText] = useState('');
  const [cards, setCards] = useState<Array<{ name: string; setting: string }>>([]);
  const [chapterCount, setChapterCount] = useState(8);
  const abortRef = useRef<AbortController | null>(null);
  const [bookId, setBookId] = useState('');
  const [items, setItems] = useState<OutlineItemDto[]>([]);
  const [adopted, setAdopted] = useState<Set<number>>(new Set());
  const [editing, setEditing] = useState<number | null>(null);
  const [titles, setTitles] = useState<Record<number, string>>({});
  const [chars, setChars] = useState<Record<number, number>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 生成前融合门（Task-05）：入口 B 的 launch 同法接入（startFn=createRun+navigate 闭包）
  const [gate, setGate] = useState<GateView | null>(null);
  const gateMount = useMemo<GateMount>(
    () => ({
      show: setGate,
      patch: (part) => setGate((prev) => (prev ? { ...prev, ...part } : prev)),
      hide: () => setGate(null),
    }),
    [],
  );

  // 设定集导入接线（DEC-2026-1120-04 拍板③）：含章级大纲 → 跳过 LLM 直接进蓝图审阅；否则设定已入库，按章节数走现有建议
  const onImportApplied = async ({ result, draft }: SettingsImportApplied) => {
    setError('');
    setBookId(result.bookId);
    if (draft.outlineItems.length > 0) {
      setItems(draft.outlineItems);
      setTitles(Object.fromEntries(Object.entries(draft.chapterTitles).map(([k, v]) => [Number(k), v])));
      setAdopted(new Set(draft.outlineItems.map((o) => o.chapterNo)));
      setStep('review');
      return;
    }
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const r = await api.suggestOutline(result.bookId, { chapterCount: clampChapterCount(chapterCount, 8) }, ac.signal);
      setItems(r.outline);
      setAdopted(new Set(r.outline.map((o) => o.chapterNo)));
      setStep('review');
    } catch (e) {
      if (ac.signal.aborted) return; // 页面级取消静默（DEC-2026-1130-02）
      setError(`蓝图生成失败：${(e as Error).message}\n设定已导入，可到书详情页手填蓝图后从书架发起生成。`);
    } finally {
      setBusy(false);
    }
  };

  const start = async () => {
    setError('');
    if (!title.trim()) {
      setError('请填写书名');
      return;
    }
    setBusy(true);
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      // 空可选字段不进 body（保持建书请求最小形）；人物卡设定文本按 {"设定": text} 包裹入库
      const characters = cards
        .filter((c) => c.name.trim())
        .map((c) => ({ name: c.name.trim(), baseSetting: c.setting.trim() ? JSON.stringify({ 设定: c.setting.trim() }) : '{}' }));
      const book = await api.createBook({
        title: title.trim(),
        description: worldview.trim(),
        ...(outlineText.trim() ? { outline: outlineText.trim() } : {}),
        ...(characters.length > 0 ? { characters } : {}),
      });
      setBookId(book.id);
      const r = await api.suggestOutline(book.id, { chapterCount: clampChapterCount(chapterCount, 8) }, ac.signal);
      setItems(r.outline);
      setAdopted(new Set(r.outline.map((o) => o.chapterNo)));
      setStep('review');
    } catch (e) {
      if (ac.signal.aborted) return; // 页面级取消静默（DEC-2026-1130-02）
      setError(`蓝图生成失败：${(e as Error).message}\n可到书详情页手填蓝图后从书架发起生成。`);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (n: number) => {
    setAdopted((prev) => {
      const next = new Set(prev);
      if (next.has(n)) next.delete(n);
      else next.add(n);
      return next;
    });
  };

  const saveAndContinue = async () => {
    setError('');
    setBusy(true);
    try {
      for (const it of items.filter((i) => adopted.has(i.chapterNo))) {
        await api.putBlueprint(bookId, it.chapterNo, {
          title: (titles[it.chapterNo] ?? '').trim() || `第${it.chapterNo}章`,
          blueprintText: renderBlueprintText(it.blueprint),
          targetChars: Math.max(500, Math.trunc(chars[it.chapterNo] ?? 3000) || 3000),
        });
      }
      setStep('launch');
    } catch (e) {
      setError(`蓝图保存失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const launch = async () => {
    setError('');
    setBusy(true);
    try {
      // startFn 必须是「发 run」闭包：confirm 200 后才在此真正 createRun+navigate（不得预发）
      await startRunWithGate(
        bookId,
        async () => {
          const toChapter = items.length > 0 ? items[items.length - 1].chapterNo : chapterCount;
          const r = await api.createRun({ bookId, mode: 'generate', fromChapter: 1, toChapter });
          navigate(`/runs/${r.runId}`);
        },
        gateMount,
      );
    } catch (e) {
      setError(`发起生成失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto max-w-3xl px-8 py-8">
      <h1 className="text-xl font-semibold">新书</h1>
      <p className="mt-1 text-sm text-muted">① 设定 → ② 蓝图审阅 → ③ 发起生成（全新成书，生成模式注入风格档案）</p>
      {error && <p className="mt-4 whitespace-pre-line rounded-card border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>}

      {step === 'setup' && (
        <div className="mt-6 space-y-3">
          {/* 设定集直接导入（DEC-2026-1120-04）：建书后接线进审阅或建议流程 */}
          <div className="border-b border-line pb-4">
            <p className="text-sm font-medium">已有设定集？直接导入（自动建书 + 写入世界观 / 大纲 / 人物卡 / 伏笔 + 文风档案）</p>
            <div className="mt-3">
              <SettingsImportPanel onApplied={(a) => void onImportApplied(a)} />
            </div>
          </div>
          <input
            className={inputBase}
            placeholder="书名"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
          <textarea
            className={textareaBase}
            rows={8}
            placeholder="世界观 / 规则（越具体越好）"
            value={worldview}
            onChange={(e) => setWorldview(e.target.value)}
          />
          <textarea
            className={textareaBase}
            rows={4}
            placeholder="全书剧情大纲（可选）：分卷 / 关键转折 / 结局走向"
            value={outlineText}
            onChange={(e) => setOutlineText(e.target.value)}
          />
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">人物卡</span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setCards((prev) => [...prev, { name: '', setting: '' }])}
              >
                添加人物
              </Button>
            </div>
            {cards.map((c, i) => (
              <div key={i} className="rounded-card border border-line bg-surface px-3 py-2">
                <div className="flex items-center gap-2">
                  <input
                    className={`${inputNarrow} w-40`}
                    placeholder="姓名"
                    aria-label={`人物卡姓名${i + 1}`}
                    value={c.name}
                    onChange={(e) =>
                      setCards((prev) => prev.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))
                    }
                  />
                  <Button
                    variant="quiet"
                    tone="danger"
                    size="sm"
                    className="ml-auto"
                    onClick={() => setCards((prev) => prev.filter((_, k) => k !== i))}
                  >
                    移除
                  </Button>
                </div>
                <textarea
                  className={`${textareaBase} mt-1`}
                  rows={2}
                  placeholder="人物设定（身份 / 性格 / 目标…）"
                  aria-label={`人物卡设定${i + 1}`}
                  value={c.setting}
                  onChange={(e) =>
                    setCards((prev) => prev.map((x, k) => (k === i ? { ...x, setting: e.target.value } : x)))
                  }
                />
              </div>
            ))}
          </div>
          <div className="flex items-center gap-2">
            <label htmlFor="new-book-chapter-count" className="text-sm">
              章节数
            </label>
            <input
              id="new-book-chapter-count"
              className={`${inputNarrow} w-24`}
              type="number"
              min={1}
              max={200}
              value={chapterCount}
              onChange={(e) => setChapterCount(Number(e.target.value) || 1)}
            />
            <span className="text-xs text-muted">{CHAPTER_COUNT_HINT_BIG}</span>
          </div>
          <Button
            variant="primary"
            disabled={busy}
            onClick={() => void start()}
          >
            建书并生成蓝图
          </Button>
          {busy && (
            <Button variant="secondary" onClick={() => abortRef.current?.abort()}>
              取消生成
            </Button>
          )}
          {busy && <p className="text-sm text-muted">蓝图勾画中…约需数分钟</p>}
        </div>
      )}

      {step === 'review' && (
        <div className="mt-6">
          <div className="space-y-3">
            {items.map((it) => (
              <div key={it.chapterNo} className="rounded-card border border-line bg-surface px-4 py-3">
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    className={checkboxBase}
                    aria-label={`采用第${it.chapterNo}章`}
                    checked={adopted.has(it.chapterNo)}
                    onChange={() => toggle(it.chapterNo)}
                  />
                  <span className="font-medium">第{it.chapterNo}章</span>
                  <span className="min-w-0 truncate text-sm">{it.blueprint.goal}</span>
                  <Button
                    variant="quiet"
                    tone="primary"
                    size="sm"
                    className="ml-auto"
                    onClick={() => setEditing(editing === it.chapterNo ? null : it.chapterNo)}
                  >
                    {editing === it.chapterNo ? '收起' : '编辑'}
                  </Button>
                </div>
                <ul className="mt-1 list-disc pl-6 text-sm text-muted">
                  {it.blueprint.beats.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
                {editing === it.chapterNo && (
                  <div className="mt-2 space-y-2">
                    <input
                      className={inputBase}
                      aria-label={`第${it.chapterNo}章标题`}
                      placeholder={`第${it.chapterNo}章`}
                      onChange={(e) => setTitles((prev) => ({ ...prev, [it.chapterNo]: e.target.value }))}
                    />
                    <input
                      className={`${inputNarrow} w-32`}
                      type="number"
                      min={500}
                      step={100}
                      aria-label={`第${it.chapterNo}章目标字数`}
                      onChange={(e) => setChars((prev) => ({ ...prev, [it.chapterNo]: Number(e.target.value) }))}
                    />
                    <pre className="mt-2 rounded-ctl border border-line bg-bg px-3 py-2 font-mono text-xs">
                      {JSON.stringify(it.blueprint, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            ))}
          </div>
          <Button
            variant="primary"
            className="mt-4"
            disabled={busy || adopted.size === 0}
            onClick={() => void saveAndContinue()}
          >
            保存蓝图并继续（{adopted.size}/{items.length} 章）
          </Button>
        </div>
      )}

      {step === 'launch' && (
        <div className="mt-6">
          <p className="text-sm text-ink">
            将从第 1 章生成到第 {items.length > 0 ? items[items.length - 1].chapterNo : chapterCount} 章。生成前可到书详情页绑定风格档案（生成模式注入）。
          </p>
          <Button
            variant="primary"
            className="mt-3"
            disabled={busy}
            onClick={() => void launch()}
          >
            发起生成（1..{items.length > 0 ? items[items.length - 1].chapterNo : chapterCount}）
          </Button>
        </div>
      )}
      {gate && <FusionGateDialog {...gate} />}
    </main>
  );
}
