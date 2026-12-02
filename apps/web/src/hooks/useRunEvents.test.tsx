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
