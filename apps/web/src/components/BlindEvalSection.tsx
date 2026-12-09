import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError, apiErrorText } from '../api/client';
import { Badge, Button } from './ui';
import { fieldLabel, inputNarrow, selectBase } from './Field';
import type { BlindEvalDto, RunDto } from '@inkforge/shared';

const HINT = '评分前甲乙与 run 的对应关系不可见（盲评）；两组结论分别裁决②③投入深度（蓝图 :74）';

/**
 * L6-C A/B 组一盲评载体（蓝图 :71-73）：折叠 Card 挂 BookDetailPage 尾部（rail 零新增，D-7 泄盲防护）。
 * 未评分行读面无 labelMap 键（服务端 redactBlind 字段级剔除）；评分一次定稿 409 守护；尺子版本 blind-r1 钉死。
 */
export default function BlindEvalSection({ bookId, runs }: { bookId: string; runs: RunDto[] }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [runAId, setRunAId] = useState('');
  const [runBId, setRunBId] = useState('');
  const [chapterNo, setChapterNo] = useState('1');
  const [createMsg, setCreateMsg] = useState('');
  // 每行评分草稿：{ overall, note } 两栏（甲/乙）
  const [drafts, setDrafts] = useState<Record<string, { 甲: { overall: string; note: string }; 乙: { overall: string; note: string } }>>({});
  const [rowMsgs, setRowMsgs] = useState<Record<string, string>>({});

  const evalsQuery = useQuery({
    queryKey: ['blind-evals', bookId],
    queryFn: () => api.listBlindEvals(bookId),
    enabled: open,
  });

  const doneRuns = runs.filter((r) => r.status === 'done');
  const runLabel = (r: RunDto) => `${r.id.slice(0, 8)}（章 ${r.chapterScope.from}-${r.chapterScope.to}，${r.status}）`;

  const create = async () => {
    setCreateMsg('');
    try {
      await api.createBlindEval(bookId, { runAId, runBId, chapterNo: Number(chapterNo) });
      setRunAId('');
      setRunBId('');
      await queryClient.invalidateQueries({ queryKey: ['blind-evals', bookId] });
    } catch (e) {
      setCreateMsg(`创建失败：${apiErrorText(e)}`);
    }
  };

  const submitScores = async (row: BlindEvalDto) => {
    const draft = drafts[row.id];
    setRowMsgs((m) => ({ ...m, [row.id]: '' }));
    try {
      await api.postBlindScores(row.id, {
        甲: { overall: Number(draft.甲.overall), ...(draft.甲.note ? { note: draft.甲.note } : {}) },
        乙: { overall: Number(draft.乙.overall), ...(draft.乙.note ? { note: draft.乙.note } : {}) },
      });
      await queryClient.invalidateQueries({ queryKey: ['blind-evals', bookId] });
    } catch (e) {
      // 评分一次定稿：409 文案显性回显（止损线守护）
      const text = e instanceof ApiError && e.status === 409 ? '该盲评已评分' : apiErrorText(e);
      setRowMsgs((m) => ({ ...m, [row.id]: `提交失败：${text}` }));
    }
  };

  const setDraft = (id: string, side: '甲' | '乙', key: 'overall' | 'note', value: string) => {
    setDrafts((d) => {
      const empty = { 甲: { overall: '', note: '' }, 乙: { overall: '', note: '' } };
      const prev = { ...empty, ...d[id] };
      return { ...d, [id]: { ...prev, [side]: { ...prev[side], [key]: value } } };
    });
  };

  return (
    <section className="rounded-card border border-line bg-surface">
      <button
        type="button"
        data-testid="blind-eval-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
      >
        <h2 className="text-base font-semibold text-ink">盲评（A/B 组一）</h2>
        <ChevronDown size={16} aria-hidden="true" className={`shrink-0 text-muted transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="space-y-4 border-t border-line p-4">
          <p className="text-xs text-muted">{HINT}</p>
          {/* 创建区：竖排全宽控件+标签置顶——治 w-64 双下拉在 340px 右栏 flex-wrap 乱折行 */}
          <div data-testid="blind-eval-create" className="space-y-3">
            <label className="block space-y-1">
              <span className={fieldLabel}>run 甲</span>
              <select aria-label="盲评 run 甲" className={`${selectBase} w-full`} value={runAId} onChange={(e) => setRunAId(e.target.value)}>
                <option value="">选择 done run…</option>
                {doneRuns.map((r) => (
                  <option key={r.id} value={r.id}>{runLabel(r)}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className={fieldLabel}>run 乙</span>
              <select aria-label="盲评 run 乙" className={`${selectBase} w-full`} value={runBId} onChange={(e) => setRunBId(e.target.value)}>
                <option value="">选择 done run…</option>
                {doneRuns.filter((r) => r.id !== runAId).map((r) => (
                  <option key={r.id} value={r.id}>{runLabel(r)}</option>
                ))}
              </select>
            </label>
            <div className="flex items-end gap-2">
              <label className="block space-y-1">
                <span className={fieldLabel}>章号</span>
                <input aria-label="盲评章号" className={`${inputNarrow} w-20`} type="number" min={1} value={chapterNo} onChange={(e) => setChapterNo(e.target.value)} />
              </label>
              <Button variant="quiet" tone="primary" disabled={!runAId || !runBId || runAId === runBId || !chapterNo} onClick={create}>
                创建盲评
              </Button>
            </div>
            {createMsg && <p className="text-sm text-danger">{createMsg}</p>}
          </div>
          <div data-testid="blind-eval-list" className="space-y-3">
            {(evalsQuery.data?.evals ?? []).length === 0 && <p className="text-sm text-muted">暂无盲评记录。</p>}
            {(evalsQuery.data?.evals ?? []).map((row) => (
              <div key={row.id} className="rounded-ctl border border-line p-3" data-testid="blind-eval-row">
                <div className="flex items-center gap-2 text-sm">
                  <span className="font-medium">章 {row.chapterNo}</span>
                  {row.scores ? <Badge tone="ok">已评分</Badge> : <Badge tone="muted">未评分</Badge>}
                  <span className="ml-auto text-xs text-muted">{row.createdAt.slice(0, 19).replace('T', ' ')}</span>
                </div>
                {row.scores ? (
                  <div className="mt-2 space-y-1 text-sm" data-testid="blind-eval-reveal">
                    <p>甲：{row.scores.甲.overall} 分{row.scores.甲.note ? `（${row.scores.甲.note}）` : ''} ↔ run {row.labelMap?.甲 === 'a' ? row.runAId.slice(0, 8) : row.runBId.slice(0, 8)}</p>
                    <p>乙：{row.scores.乙.overall} 分{row.scores.乙.note ? `（${row.scores.乙.note}）` : ''} ↔ run {row.labelMap?.甲 === 'a' ? row.runBId.slice(0, 8) : row.runAId.slice(0, 8)}</p>
                    <p className="text-xs text-muted">尺子版本：{row.scores.rulerVersion}</p>
                  </div>
                ) : (
                  <div className="mt-2 grid grid-cols-2 gap-3">
                    {(['甲', '乙'] as const).map((side) => (
                      <div key={side} className="space-y-1">
                        <p className="text-sm font-medium">{side}</p>
                        <input
                          aria-label={`${side} overall（1-10）`}
                          placeholder="overall（1-10）"
                          className={`${inputNarrow} w-full`}
                          type="number"
                          min={1}
                          max={10}
                          value={drafts[row.id]?.[side].overall ?? ''}
                          onChange={(e) => setDraft(row.id, side, 'overall', e.target.value)}
                        />
                        <input
                          aria-label={`${side} 备注`}
                          placeholder="备注（可空）"
                          className={`${inputNarrow} w-full`}
                          value={drafts[row.id]?.[side].note ?? ''}
                          onChange={(e) => setDraft(row.id, side, 'note', e.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                )}
                {!row.scores && (
                  <div className="mt-2">
                    <Button variant="quiet" tone="primary" disabled={!drafts[row.id]?.甲.overall || !drafts[row.id]?.乙.overall} onClick={() => submitScores(row)}>
                      提交评分
                    </Button>
                    {rowMsgs[row.id] && <p className="mt-1 text-sm text-danger">{rowMsgs[row.id]}</p>}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}