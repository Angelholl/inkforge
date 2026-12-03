import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRunEvents } from '../hooks/useRunEvents';
import { api, ApiError, API_BASE } from '../api/client';
import { Badge, Button, Card, isInflightStatus, runStatusTone } from '../components/ui';
import { DataTable, dataTableCell, dataTableCellMono, dataTableCellNum, dataTableRow, dataTableHead, dataTableHeadCell } from '../components/DataTable';
import type { RunDto, RunStepDto } from '@inkforge/shared';

/** 运行详情（DEC-2026-1118-02）：DataTable 化（黑行线清零）+ 炉火呼吸点（机器在烧）+ Badge 统一状态语言。 */
export default function RunPage() {
  const { runId = '' } = useParams();
  const queryClient = useQueryClient();
  const live = useRunEvents(runId || null);
  const { data: fetched, error: fetchError } = useQuery({
    queryKey: ['run', runId],
    queryFn: () => api.getRun(runId),
    enabled: !!runId && !live.run,
  });
  const run: RunDto | null = live.run ?? fetched ?? null;
  const steps = live.run ? live.steps : (fetched?.steps ?? []);
  const [msg, setMsg] = useState('');
  // RU-UI：按钮组状态门（研究 :53 实证原无条件渲染系待修点）——暂停仅 running/继续仅 paused/取消仅 ACTIVE；TERMINAL 加两击确认重跑
  const [confirmRerun, setConfirmRerun] = useState(false);
  const doRerun = async () => {
    if (!run) return;
    if (!confirmRerun) {
      setConfirmRerun(true); // 首击=武装确认
      window.setTimeout(() => setConfirmRerun(false), 3000); // 3s 复原
      return;
    }
    setConfirmRerun(false);
    try {
      const res = await api.rerunChapter(run.id, run.chapterScope.from);
      setMsg(`已创建重跑 run ${res.runId.slice(0, 8)}`);
    } catch (e) {
      setMsg(`重跑失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // 404 优雅降级（卡②）：详情 GET 404 或 SSE 探测 404 → 停止一切重连/轮询，渲染「运行不存在」
  const notFound = live.notFound || fetchError instanceof ApiError && fetchError.status === 404; // HY-WEB 项③：结构化判定取代消息嗅探

  // L6-B 拍板卡（蓝图 :67 答拍板）：pending=steps 扫 outputJson.guidancePending 减已答项；只记决策零参数写回（:82）
  const pendingItems = steps
    .map((s) => ({ step: s, pending: (s.outputJson as { guidancePending?: { code: string; ts: string } } | undefined)?.guidancePending }))
    .filter((x): x is { step: RunStepDto; pending: { code: string; ts: string } } => !!x.pending);
  const { data: decisionsData } = useQuery({
    queryKey: ['decisions', runId],
    queryFn: () => api.listDecisions(runId),
    enabled: !!runId,
  });
  const answered = decisionsData?.decisions ?? [];
  const answeredCodes = new Set(answered.map((d) => d.code));
  const openPending = pendingItems.filter((x) => !answeredCodes.has(x.pending.code));
  const postDecision = async (choice: 'keep_minimal' | 'switch_profile') => {
    try {
      await api.postDecision(runId, { code: 'guidance_minimal_safe', choice });
      await queryClient.invalidateQueries({ queryKey: ['decisions', runId] });
    } catch (e) {
      setMsg(`拍板提交失败：${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // L6-B 归因报告折叠区（只读出数，零写回控件）
  const [showAttrib, setShowAttrib] = useState(false);
  const { data: attr } = useQuery({
    queryKey: ['attribution', runId],
    queryFn: () => api.getAttribution(runId),
    enabled: !!runId && showAttrib,
  });

  // 步状态在 SSE 下与 DB 行不同步时回退轮询
  useEffect(() => {
    if (live.connected || notFound) return;
    const t = setInterval(() => {
      if (runId) void fetch(`${API_BASE}/api/runs/${runId}`).then(() => undefined).catch(() => undefined); // HY-WEB 项②：补 API_BASE 前缀（非代理环境原打到页面自身域名）
    }, 3000);
    return () => clearInterval(t);
  }, [live.connected, notFound, runId]);

  if (notFound && !run) {
    return (
      <main className="mx-auto max-w-6xl px-8 py-8">
        <h1 className="text-xl font-semibold">运行 {runId}</h1>
        <p className="mt-2 text-sm text-muted">运行不存在（可能已被删书级联清除）</p>
        <p className="mt-2 text-sm">
          <Link className="text-primary-strong hover:underline" to="/books">
            返回书架 →
          </Link>
        </p>
      </main>
    );
  }

  if (!run) {
    return (
      <main className="mx-auto max-w-6xl px-8 py-8">
        <h1 className="text-xl font-semibold">运行 {runId}</h1>
        <p className="mt-2 text-sm text-muted">加载中…</p>
      </main>
    );
  }

  const terminal = ['done', 'cancelled', 'failed'].includes(run.status);

  return (
    <main className="mx-auto max-w-6xl px-8 py-8">
      <h1 className="flex items-center gap-3 text-xl font-semibold">
        <span>
          运行 <span className="font-mono text-sm text-muted">{run.id.slice(0, 8)}</span>
        </span>
        <Badge tone={runStatusTone(run.status)}>{run.status}</Badge>
        {isInflightStatus(run.status) && <span className="ember-dot bg-accent" aria-label="运行中" />}
      </h1>
      <p className="mt-1 text-sm text-muted">
        SSE {live.connected ? '已连接' : '未连接（3s 重连）'} · 章节范围 {run.chapterScope.from}-{run.chapterScope.to} ·{' '}
        <Link className="text-primary-strong hover:underline" to={`/runs/${run.id}/dashboard`}>
          仪表盘 →
        </Link>
      </p>
      <div className="mt-4 flex gap-2">
        {run.status === 'running' && (
          <Button onClick={() => api.pauseRun(run.id).then(() => setMsg('已请求暂停'))}>
            暂停
          </Button>
        )}
        {run.status === 'paused' && (
          <Button onClick={() => api.resumeRun(run.id).then(() => setMsg('已请求继续'))}>
            继续
          </Button>
        )}
        {['queued', 'running', 'paused'].includes(run.status) && (
          <Button variant="danger" onClick={() => api.cancelRun(run.id).then(() => setMsg('已请求取消'))}>
            取消
          </Button>
        )}
        {terminal && (
          <Button variant={confirmRerun ? 'danger' : 'secondary'} onClick={() => void doRerun()}>
            {confirmRerun ? '确认重跑？' : '重跑本章'}
          </Button>
        )}
      </div>
      {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
      <DataTable className="mt-6">
        <thead>
          <tr className={dataTableHead}>
            <th className={dataTableHeadCell}>步</th>
            <th className={dataTableHeadCell}>轮</th>
            <th className={dataTableHeadCell}>状态</th>
            <th className={dataTableHeadCell}>错误</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {steps.map((s) => (
            <tr key={`${s.step}-${s.attempt}-${s.id}`} className={dataTableRow}>
              <td className={dataTableCellMono}>{s.step}</td>
              <td className={dataTableCellNum}>{s.attempt}</td>
              <td className={dataTableCell}>
                <span className="inline-flex items-center gap-2">
                  <Badge tone={runStatusTone(s.status)}>{s.status}</Badge>
                  {isInflightStatus(s.status) && <span className="ember-dot bg-accent" aria-hidden="true" />}
                </span>
              </td>
              <td className={`${dataTableCell} text-xs text-danger`}>{s.error ?? ''}</td>
              <td className={dataTableCell}>{!terminal && <span className="text-xs text-faint">…</span>}</td>
            </tr>
          ))}
          </tbody>
        </DataTable>
      {live.notices.length > 0 && (
        <div className="mt-4 space-y-1">
          {live.notices.map((n, i) => (
            <p key={`${n.ts}-${i}`} className="text-sm text-warn">
              ⚠ [{n.code}] {n.message}
            </p>
          ))}
        </div>
      )}
      {(openPending.length > 0 || answered.length > 0) && (
        <Card className="mt-6 space-y-3 p-4">
          <h2 className="font-semibold">拍板</h2>
          {openPending.map((x) => (
            <div key={`${x.step.id}-${x.pending.code}`} className="space-y-2">
              <p className="text-sm text-muted">
                {x.pending.code} · {x.pending.ts}
              </p>
              <div className="flex gap-2">
                <Button variant="secondary" onClick={() => void postDecision('keep_minimal')}>
                  沿用通用最小安全集（指导供给维持现状）
                </Button>
                <Button variant="primary" onClick={() => void postDecision('switch_profile')}>
                  转去补充风格档案并重编译契约（跳转蒸馏页）
                </Button>
              </div>
            </div>
          ))}
          {answered.map((d) => (
            <p key={d.id} className="text-sm text-muted">
              已拍板：{d.choice} · {d.createdAt}
            </p>
          ))}
        </Card>
      )}
      <Card className="mt-6 space-y-3 p-4">
        <Button variant="quiet" onClick={() => setShowAttrib((v) => !v)}>
          {showAttrib ? '收起归因报告' : '归因报告'}
        </Button>
        {showAttrib &&
          (attr?.enabled ? (
            <div className="space-y-2">
              <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded-card bg-surface p-3 text-xs">{attr.report}</pre>
              <p className="text-xs text-muted">参数调整请走设置页/阅读页——报告只出数无写回</p>
              <p className="text-xs">
                <Link className="text-primary-strong hover:underline" to="/settings">
                  设置页 →
                </Link>{' '}
                <Link className="text-primary-strong hover:underline" to={`/books/${run.bookId}/chapters/${run.chapterScope.from}`}>
                  阅读页 →
                </Link>
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted">遥测未开启（INKFORGE_REFACTOR_L4_TELEM=off）</p>
          ))}
      </Card>
    </main>
  );
}
