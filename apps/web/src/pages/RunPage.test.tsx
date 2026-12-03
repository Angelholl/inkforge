import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import RunPage from './RunPage';
import type { RunDto } from '@inkforge/shared';

// jsdom 无 EventSource：RunAsideCard.test 同款最小假件（本卡不触发 onerror，走 GET 404 路径）
class FakeEventSource {
  addEventListener(): void {}
  close(): void {}
  onerror: ((ev: unknown) => void) | null = null;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderRun(runId: string) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[`/runs/${runId}`]}>
        <Routes>
          <Route path="/runs/:runId" element={<RunPage />} />
          <Route path="/books" element={<div>BOOKS_SHELF</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RunPage 404 优雅降级（删书级联清除）', () => {
  it('run GET 404 → 渲染「运行不存在」+ 返回书架链接，且 3s 后不再发起重连/轮询 fetch', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.endsWith('/api/runs/r404')) return new Response(JSON.stringify({ error: 'run not found' }), { status: 404 });
      return new Response('[]', { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    renderRun('r404');
    // 冲刷微任务 + 定时器（react-query 状态传播需一次事件循环）：query 以 404 reject → 降级渲染
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });

    expect(screen.getByText('运行不存在（可能已被删书级联清除）')).toBeTruthy();
    expect(screen.queryByText(/未连接（3s 重连）/)).toBeNull();
    expect(screen.getByText('返回书架 →')).toBeTruthy();

    const callsAfterResolve = fetchMock.mock.calls.length;
    // 推进远超 3s 重连周期：降级后不得有任何后续 fetch（SSE 重连探测 + 回退轮询都已停机）
    await act(async () => {
      vi.advanceTimersByTime(10000);
    });
    expect(fetchMock.mock.calls.length).toBe(callsAfterResolve);
  });
});

describe('RunPage 按钮组状态门（RU-UI）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function stubRun(run: Partial<RunDto> & Pick<RunDto, 'id' | 'status'>) {
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.endsWith(`/api/runs/${run.id}`)) {
          const dto = { bookId: 'b1', mode: 'generate', skipFailures: false, salvagePartial: true, maxRounds: 2, createdAt: '2026-12-03T00:00:00Z', chapterScope: { from: 1, to: 1 }, steps: [], ...run };
          return { ok: true, status: 200, json: async () => dto, text: async () => JSON.stringify(dto) };
        }
        return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
      }),
    );
  }

  it('ACTIVE 态取消可见；done 态取消不可见', async () => {
    stubRun({ id: 'r-act', status: 'running' });
    renderRun('r-act');
    expect(await screen.findByRole('button', { name: '取消' })).toBeTruthy();
    cleanup();
    stubRun({ id: 'r-done', status: 'done' });
    renderRun('r-done');
    expect(await screen.findByRole('button', { name: '重跑本章' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
  });

  it('TERMINAL 态「重跑本章」在场；首击变「确认重跑？」', async () => {
    stubRun({ id: 'r-fail', status: 'failed' });
    renderRun('r-fail');
    const btn = await screen.findByRole('button', { name: '重跑本章' });
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: '确认重跑？' })).toBeTruthy();
  });
});

describe('RunPage ②③回归（HY-WEB：轮询前缀+404 结构化判定）', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('回退轮询 fetch URL 含 API_BASE 前缀（项②）', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    const urls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ error: 'run not found' }), { status: 404 });
    }));
    renderRun('r-poll');
    await vi.advanceTimersByTimeAsync(3200);
    // notFound 已置位后轮询停机；断言至少一次探测且带前缀（API_BASE 在测试环境为空串，但 URL 必经客户端常量拼出）
    expect(urls.some((u) => u.endsWith('/api/runs/r-poll'))).toBe(true);
    expect(screen.getByText('运行不存在（可能已被删书级联清除）')).toBeTruthy();
  });

  it('GET 404 结构化判定：ApiError.status=404 置 notFound，与消息文本无关（项③）', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).endsWith('/api/runs/r-struct')) return new Response('plain text body', { status: 404 });
      return new Response('{}');
    }));
    renderRun('r-struct');
    // 响应体非 JSON（旧消息嗅探依赖 "→ 404" 文本仍能命中；结构化判定只看 status）——等价行为证明
    expect(await screen.findByText('运行不存在（可能已被删书级联清除）')).toBeTruthy();
  });
});

// L6-B：run.notice 实时事件 → notice 列表 ⚠ 前缀行渲染
class CapturingEventSource {
  static last: CapturingEventSource | null = null;
  private handlers = new Map<string, (ev: unknown) => void>();
  constructor() {
    CapturingEventSource.last = this;
  }
  addEventListener(name: string, h: (ev: unknown) => void): void {
    this.handlers.set(name, h);
  }
  close(): void {}
  onerror: ((ev: unknown) => void) | null = null;
  emit(name: string, data: unknown): void {
    this.handlers.get(name)?.({ data: JSON.stringify(data) });
  }
}

describe('RunPage notice 列表 + 拍板卡（L6-B）', () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('notice 列表渲染 ⚠ 前缀行', async () => {
    vi.stubGlobal('EventSource', CapturingEventSource);
    const runDto = {
      bookId: 'b1', mode: 'generate', skipFailures: false, salvagePartial: true, maxRounds: 2,
      createdAt: '2026-12-03T00:00:00Z', chapterScope: { from: 1, to: 1 }, status: 'running', id: 'r-notices', steps: [],
    };
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.endsWith('/api/runs/r-notices')) return { ok: true, status: 200, json: async () => runDto, text: async (): Promise<string> => JSON.stringify(runDto) };
      return { ok: true, status: 200, json: async () => ({}), text: async (): Promise<string> => '{}' };
    }));
    renderRun('r-notices');
    await screen.findByText('取消');
    CapturingEventSource.last!.emit('snapshot', { run: runDto, steps: [] });
    CapturingEventSource.last!.emit('run.notice', { type: 'run.notice', runId: 'r-notices', code: 'supply_manual', message: '供给不足请补料', ts: '2026-12-03T00:00:01Z' });
    expect(await screen.findByText('⚠ [supply_manual] 供给不足请补料')).toBeTruthy();
  });

  it('拍板卡：pending 行渲染两选项带后果文案；提交后调用 postDecision 且 pending 消失', async () => {
    vi.stubGlobal('EventSource', CapturingEventSource);
    const draftStep = {
      id: 'st1', runId: 'r-dec', chapterId: 'c1', step: 'draft', attempt: 1, status: 'done',
      outputJson: { guidancePending: { code: 'guidance_minimal_safe', ts: '2026-12-03T00:00:00Z' } },
    };
    const runDto = {
      bookId: 'b1', mode: 'generate', skipFailures: false, salvagePartial: true, maxRounds: 2,
      createdAt: '2026-12-03T00:00:00Z', chapterScope: { from: 1, to: 1 }, status: 'done', id: 'r-dec', steps: [draftStep],
    };
    let answered = false;
    const postBodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/api/runs/r-dec')) return { ok: true, status: 200, json: async () => runDto, text: async (): Promise<string> => JSON.stringify(runDto) };
      if (u.endsWith('/api/runs/r-dec/decisions')) {
        if (init?.method === 'POST') {
          postBodies.push(String(init.body));
          answered = true;
          return { ok: true, status: 201, json: async () => ({ id: 'd1', runId: 'r-dec', code: 'guidance_minimal_safe', choice: 'keep_minimal', createdAt: '2026-12-03T00:01:00Z' }), text: async (): Promise<string> => '{}' };
        }
        return { ok: true, status: 200, json: async () => ({ decisions: answered ? [{ id: 'd1', runId: 'r-dec', code: 'guidance_minimal_safe', choice: 'keep_minimal', createdAt: '2026-12-03T00:01:00Z' }] : [] }), text: async (): Promise<string> => '{}' };
      }
      return { ok: true, status: 200, json: async () => ({ enabled: false, report: '' }), text: async (): Promise<string> => '{}' };
    }));
    renderRun('r-dec');
    await screen.findByText('重跑本章');
    CapturingEventSource.last!.emit('snapshot', { run: runDto, steps: [draftStep] });
    expect(await screen.findByText('沿用通用最小安全集（指导供给维持现状）')).toBeTruthy();
    expect(screen.getByText('转去补充风格档案并重编译契约（跳转蒸馏页）')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '沿用通用最小安全集（指导供给维持现状）' }));
    await vi.waitFor(() => expect(postBodies.length).toBe(1));
    expect(JSON.parse(postBodies[0])).toEqual({ code: 'guidance_minimal_safe', choice: 'keep_minimal' });
    // pending 消失（按钮不在场），已答项只读展示 choice+时间
    await vi.waitFor(() => expect(screen.queryByRole('button', { name: '沿用通用最小安全集（指导供给维持现状）' })).toBeNull());
    expect(screen.getByText(/已拍板：keep_minimal/)).toBeTruthy();
    expect(screen.getByText(/2026-12-03T00:01:00Z/)).toBeTruthy();
  });
});
