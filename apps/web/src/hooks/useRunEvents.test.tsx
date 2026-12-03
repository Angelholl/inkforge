import { describe, it, vi, afterEach, expect } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { useRunEvents } from './useRunEvents';

// HY-WEB 项④：SSE-404 探测分支覆盖本体——FakeEventSource 触发 onerror → GET 探测 404 → notFound 置位停机
class FakeEventSource {
  static last: FakeEventSource | null = null;
  constructor() {
    FakeEventSource.last = this;
  }
  addEventListener(): void {}
  close(): void {}
  onerror: ((ev: unknown) => void) | null = null;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function HookProbe() {
  const { notFound, connected } = useRunEvents('r-probe');
  return (
    <div>
      <span data-testid="nf">{String(notFound)}</span>
      <span data-testid="conn">{String(connected)}</span>
      {notFound && <span>运行不存在</span>}
    </div>
  );
}

describe('useRunEvents SSE-404 探测分支（HY-WEB 项④）', () => {
  it('onerror → GET 探测 404 → notFound 置位且不重连', async () => {
    vi.stubGlobal('EventSource', FakeEventSource);
    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      expect(String(url)).toBe('/api/runs/r-probe'); // 探测走 API_BASE 前缀（dev 下 API_BASE 为空串）
      return { status: 404, ok: false };
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<HookProbe />);
    expect(screen.getByTestId('nf').textContent).toBe('false');
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBeNull());
    FakeEventSource.last!.onerror?.({});
    await waitFor(() => expect(screen.getByTestId('nf').textContent).toBe('true'));
    expect(screen.getByText('运行不存在')).toBeTruthy();
    const probeCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes('/api/runs/r-probe')).length;
    expect(probeCalls).toBe(1); // 404 停机：不发起第二次探测/重连
  });

  it('onerror → 探测 200 → 3s 后重连（非 404 不降级）', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('EventSource', FakeEventSource);
    const fetchMock = vi.fn(async () => ({ status: 200, ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    render(<HookProbe />);
    await vi.waitFor(() => expect(FakeEventSource.last).not.toBeNull());
    FakeEventSource.last!.onerror?.({});
    expect(screen.getByTestId('nf').textContent).toBe('false');
    await vi.advanceTimersByTimeAsync(3000);
    expect(fetchMock).toHaveBeenCalled(); // 探测
    expect(screen.getByTestId('nf').textContent).toBe('false');
    vi.useRealTimers();
  });
});

// L6-B：run.notice 事件 → notices 追加且不覆盖既有 state
class EmittingEventSource {
  static last: EmittingEventSource | null = null;
  private handlers = new Map<string, (ev: unknown) => void>();
  constructor() {
    EmittingEventSource.last = this;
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

describe('useRunEvents run.notice 收集（L6-B）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('run.notice 事件 → notices 追加且不覆盖既有 state', async () => {
    vi.stubGlobal('EventSource', EmittingEventSource);
    vi.stubGlobal('fetch', vi.fn(async () => ({ status: 200, ok: true })));
    function NoticeProbe() {
      const { notices, connected } = useRunEvents('r-notice');
      return (
        <div>
          <span data-testid="conn">{String(connected)}</span>
          <span data-testid="count">{notices.length}</span>
          {notices.map((n, i) => (
            <span key={i} data-testid={`notice-${i}`}>
              {n.code}:{n.message}
            </span>
          ))}
        </div>
      );
    }
    render(<NoticeProbe />);
    await vi.waitFor(() => expect(EmittingEventSource.last).not.toBeNull());
    const es = EmittingEventSource.last!;
    es.emit('snapshot', { run: { id: 'r-notice', status: 'running' }, steps: [] });
    es.emit('run.notice', { type: 'run.notice', runId: 'r-notice', code: 'supply_manual', message: '第一条', ts: 't1' });
    es.emit('run.notice', { type: 'run.notice', runId: 'r-notice', code: 'guidance_minimal_safe', message: '第二条', ts: 't2' });
    await vi.waitFor(() => expect(screen.getByTestId('count').textContent).toBe('2'));
    expect(screen.getByTestId('notice-0').textContent).toBe('supply_manual:第一条');
    expect(screen.getByTestId('notice-1').textContent).toBe('guidance_minimal_safe:第二条');
    expect(screen.getByTestId('conn').textContent).toBe('true'); // notices 追加未破坏既有 state
  });
});
