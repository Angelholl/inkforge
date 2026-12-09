import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRunEvents } from '../hooks/useRunEvents';
import { api, ApiError, apiErrorText } from '../api/client';
import { Badge, Button, Console, isInflightStatus, runStatusTone, type ConsoleLine } from './ui';
import { CardHeader } from './Section';
import type { RunDto, RunStepDto } from '@inkforge/shared';

const ACTIVE = new Set(['queued', 'running', 'paused']);
const TERMINAL = new Set(['done', 'failed', 'cancelled']);

/** 详情页 aside 运行控制卡（D2）：runs 列表（状态徽标+内联操作/章节链接+报表）+ 最新 run 的深色控制台（useRunEvents 五分色日志）。 */
export default function RunAsideCard({ runs, bookId }: { runs: RunDto[]; bookId: string }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [actionMsg, setActionMsg] = useState('');
  const [noticeMsg, setNoticeMsg] = useState('');
  // RU-UI：rerun 无后端幂等锁——UI 层两击确认+pending-disabled 缓解防误触/防重复
  const [busy, setBusy] = useState(false);
  const [confirmRerunId, setConfirmRerunId] = useState<string | null>(null);
  const confirmTimer = useRef<number | null>(null);
  const resetConfirm = () => {
    setConfirmRerunId(null);
    if (confirmTimer.current !== null) {
      clearTimeout(confirmTimer.current);
      confirmTimer.current = null;
    }
  };
  const armConfirm = (runId: string) => {
    if (confirmTimer.current !== null) clearTimeout(confirmTimer.current);
    setConfirmRerunId(runId);
    confirmTimer.current = window.setTimeout(resetConfirm, 3000); // 3s 复原
  };
  const runAction = async (runId: string, kind: 'pauseRun' | 'resumeRun' | 'cancelRun', label: string) => {
    try {
      await api[kind](runId);
      setActionMsg('');
      await queryClient.invalidateQueries({ queryKey: ['book', bookId] });
    } catch (e) {
      setActionMsg(`${label}失败：${apiErrorText(e)}`);
    }
  };
  const rerunChapter = async (r: RunDto) => {
    if (confirmRerunId !== r.id) {
      armConfirm(r.id); // 首击=武装确认
      return;
    }
    resetConfirm();
    setBusy(true);
    setActionMsg('');
    setNoticeMsg('');
    try {
      const res = await api.rerunChapter(r.id, r.chapterScope.from);
      await queryClient.invalidateQueries({ queryKey: ['book', bookId] });
      navigate(`/runs/${res.runId}`);
    } catch (e) {
      setActionMsg(`重跑失败：${apiErrorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const adoptPartial = async (r: RunDto) => {
    setBusy(true);
    setActionMsg('');
    setNoticeMsg('');
    try {
      await api.adoptPartial(r.id, r.chapterScope.from);
      setNoticeMsg('已存为草稿版本，去阅读页切换');
      await queryClient.invalidateQueries({ queryKey: ['book', bookId] });
    } catch (e) {
      // 404 判类收拢为 ApiError.status（backlog 清账项 4 残留）；文案两分支不变
      setActionMsg(e instanceof ApiError && e.status === 404 ? '该章无残稿' : `采纳失败：${apiErrorText(e)}`);
    } finally {
      setBusy(false);
    }
  };
  const latest = runs.find((r) => ACTIVE.has(r.status)) ?? runs[0];
  const live = useRunEvents(latest?.id ?? null);
  const lines = [
    ...consoleLines(live.run?.status, live.steps),
    // L6-B notice 行：run.notice 仅实时可见（快照不含），dim 色收尾
    ...live.notices.map((n) => ({ text: `[notice] ${n.code}: ${n.message}`, tone: 'dim' as const })),
  ];
  const [showOutput, setShowOutput] = useState(false);
  const { data: runVersions } = useQuery({
    queryKey: ['run-versions', latest?.id],
    queryFn: () => api.getRunVersions(latest!.id),
    enabled: showOutput && latest?.status === 'done',
  });
  // T3-UI：展示面写侧失效点②——pipeline 落章摘要后 run done 即刷（confirm 弹窗路径由 BookDetailPage confirmSummary 承接）
  useEffect(() => {
    if (latest?.status === 'done') void queryClient.invalidateQueries({ queryKey: ['summaries', bookId] });
  }, [latest?.status, queryClient, bookId]);

  return (
    <section className="rounded-card border border-line bg-surface">
      <CardHeader title="运行" />
      <div className="space-y-3 p-4">
        <ul className="space-y-2 text-xs">
          {runs.slice(0, 6).map((r) => (
            <li key={r.id} className="space-y-1.5 border-b border-line pb-2.5 last:border-b-0 last:pb-0">
              {/* 身份行：状态徽标 + run id + 报表（右对齐）——三元素在 340px 右栏内宽裕，不再挤压 */}
              <div className="flex items-center gap-2">
                <Badge tone={runStatusTone(r.status)}>{r.status}</Badge>
                <span className="font-mono text-faint">{r.id.slice(0, 8)}</span>
                <Link to={`/runs/${r.id}/dashboard`} className="ml-auto shrink-0 text-primary-strong hover:underline">
                  报表
                </Link>
              </div>
              {/* 动作行：可换行分组——治单行六元素 nowrap 溢出逐字竖排 */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(r.status === 'queued' || r.status === 'running') && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => void runAction(r.id, 'pauseRun', '暂停')}>
                      暂停
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void runAction(r.id, 'cancelRun', '取消')}>
                      取消
                    </Button>
                  </>
                )}
                {r.status === 'paused' && (
                  <>
                    <Button size="sm" variant="secondary" onClick={() => void runAction(r.id, 'resumeRun', '继续')}>
                      继续
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => void runAction(r.id, 'cancelRun', '取消')}>
                      取消
                    </Button>
                  </>
                )}
                {TERMINAL.has(r.status) && (
                  <>
                    <Link to={`/books/${bookId}/chapters/${r.chapterScope.from}`} className="text-primary-strong hover:underline">
                      {r.chapterScope.from === r.chapterScope.to ? `查看第${r.chapterScope.from}章→` : `查看第${r.chapterScope.from}-${r.chapterScope.to}章→`}
                    </Link>
                    <Button
                      size="sm"
                      variant={confirmRerunId === r.id ? 'danger' : 'secondary'}
                      disabled={busy}
                      onClick={() => void rerunChapter(r)}
                      onBlur={confirmRerunId === r.id ? resetConfirm : undefined}
                    >
                      {confirmRerunId === r.id ? '确认重跑？' : '重跑本章'}
                    </Button>
                    {(r.status === 'failed' || r.status === 'cancelled') && (
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void adoptPartial(r)}>
                        采纳残稿
                      </Button>
                    )}
                  </>
                )}
              </div>
            </li>
          ))}
          {runs.length === 0 && <li className="text-faint">尚无运行记录</li>}
        </ul>
        {actionMsg && <p className="text-xs text-danger">{actionMsg}</p>}
        {noticeMsg && <p className="text-xs text-muted">{noticeMsg}</p>}
        <div>
          <div className="mb-1 flex items-center gap-2 text-xs text-muted">
            控制台
            <span className={`inline-block h-1.5 w-1.5 rounded-full ${live.connected ? 'bg-ok' : 'bg-faint'}`} />
            {latest ? `run ${latest.id.slice(0, 8)}` : '无活动 run'}
            {latest && isInflightStatus(latest.status) && <span className="ember-dot bg-accent" aria-label="运行中" />}
          </div>
          <Console lines={lines} className="max-h-72" />
        </div>
        {latest?.status === 'done' && (
          <div>
            <Button size="sm" variant="quiet" onClick={() => setShowOutput((v) => !v)}>
              {showOutput ? '收起产物' : '产物'}
            </Button>
            {showOutput && (
              <div className="mt-2 space-y-2">
                {(runVersions?.versions ?? []).length === 0 && <p className="text-xs text-faint">该 run 没有产物版本</p>}
                {(runVersions?.versions ?? []).map((v) => (
                  <div key={v.versionId} className="rounded-ctl border border-line bg-surface p-2">
                    <p className="text-xs text-muted">
                      第{v.chapterNo}章 · {v.kind} · {v.wordCount}字{v.isCurrent ? ' · 当前' : ''}
                    </p>
                    <div className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap text-xs">{v.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

/** steps → 控制台行（五分色：done=ok inflight=warn failed=error 其余=dim）。 */
function consoleLines(runStatus: string | undefined, steps: RunStepDto[]): ConsoleLine[] {
  const lines: ConsoleLine[] = [];
  if (runStatus) {
    lines.push({
      text: `$ run status: ${runStatus}`,
      tone: runStatus === 'failed' ? 'error' : runStatus === 'done' ? 'ok' : 'warn',
    });
  }
  for (const s of steps) {
    const tone = s.status === 'failed' ? 'error' : s.status === 'done' ? 'ok' : s.status === 'inflight' ? 'warn' : 'dim';
    lines.push({ text: `  step ${s.step} #${s.attempt} → ${s.status}`, tone });
  }
  return lines;
}