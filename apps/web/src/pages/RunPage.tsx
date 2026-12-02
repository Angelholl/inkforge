import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useRunEvents } from '../hooks/useRunEvents';
import { api, ApiError, API_BASE } from '../api/client';
import { Badge, Button, isInflightStatus, runStatusTone } from '../components/ui';
import { DataTable, dataTableCell, dataTableCellMono, dataTableCellNum, dataTableRow, dataTableHead, dataTableHeadCell } from '../components/DataTable';
import type { RunDto } from '@inkforge/shared';

/** 运行详情（DEC-2026-1118-02）：DataTable 化（黑行线清零）+ 炉火呼吸点（机器在烧）+ Badge 统一状态语言。 */
export default function RunPage() {
  const { runId = '' } = useParams();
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
    </main>
  );
}
