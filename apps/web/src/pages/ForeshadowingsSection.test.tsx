import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ForeshadowingsSection from './ForeshadowingsSection';

const ROW = {
  id: 'f1',
  bookId: 'b1',
  description: '铜牌的来历',
  plantedCh: 2,
  advancedJson: '[]',
  status: 'open' as const,
};

function jsonResponse(data: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data, text: async () => JSON.stringify(data) };
}

let rows: unknown[] = [ROW];
const calls: Array<{ url: string; init?: RequestInit }> = [];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  rows = [ROW];
  calls.length = 0;
});

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ForeshadowingsSection bookId="b1" />
    </QueryClientProvider>,
  );
}

describe('ForeshadowingsSection（C2）', () => {
  it('列表渲染埋设/状态；登记走 POST；回收带章号走 PUT resolved；删除走 DELETE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/foreshadowings') && (!init?.method || init.method === 'GET')) return jsonResponse(rows);
        if (u.endsWith('/foreshadowings') && init?.method === 'POST') {
          rows = [...rows, { id: 'f2', bookId: 'b1', description: JSON.parse(String(init.body)).description, plantedCh: 3, advancedJson: '[]', status: 'open' }];
          return jsonResponse({ id: 'f2', status: 'open' }, 201);
        }
        if (u.includes('/foreshadowings/') && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body));
          // DEC-2026-1201：resolved 无回收章亦可（不再 400）；就地更新该行，保留 POST 新增行供删除步骤用
          const id = u.split('/').pop();
          rows = rows.map((r) => ((r as { id: string }).id === id ? { ...(r as object), status: body.status, resolvedCh: body.resolvedCh } : r));
          return jsonResponse(rows.find((r) => (r as { id: string }).id === id));
        }
        if (u.includes('/foreshadowings/') && init?.method === 'DELETE') return jsonResponse({ ok: true });
        return jsonResponse({});
      }),
    );
    renderSection();

    await waitFor(() => expect(screen.getByText('铜牌的来历')).toBeTruthy());
    expect(screen.getByText(/埋设于第2章/)).toBeTruthy();
    expect(screen.getByText('open')).toBeTruthy();

    // 登记
    fireEvent.change(screen.getByLabelText('伏笔描述'), { target: { value: '师父的临别赠语' } });
    fireEvent.click(screen.getByRole('button', { name: '登记伏笔' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/foreshadowings') && c.init?.method === 'POST')).toBe(true));
    await waitFor(() => expect(screen.getByText('师父的临别赠语')).toBeTruthy());

    // 回收（填章号路径）：PUT resolved+ch，显示「埋设于第2章 · 回收于第7章」
    fireEvent.change(screen.getByLabelText('回收章-铜牌的来历'), { target: { value: '7' } });
    fireEvent.click(screen.getAllByRole('button', { name: '标记回收' })[0]);
    await waitFor(() => {
      const put = calls.find((c) => c.init?.method === 'PUT');
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put!.init!.body))).toEqual({ status: 'resolved', resolvedCh: 7 });
    });
    await waitFor(() => expect(screen.getByText(/埋设于第2章\s*·\s*回收于第7章/)).toBeTruthy());

    // 删除（L2 两步确认：删除→确认删除→DELETE）——用 POST 新增行 f2，避免动到刚回收的 f1
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(true));
  });

  it('直接点击标记回收（不填回收章）：PUT 仅带 status=resolved，显示「埋设于第2章 · 已回收」（DEC-2026-1201）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/foreshadowings') && (!init?.method || init.method === 'GET')) return jsonResponse(rows);
        if (u.includes('/foreshadowings/') && init?.method === 'PUT') {
          const body = JSON.parse(String(init.body));
          expect(body.resolvedCh).toBeUndefined(); // 不填章也应被接受，不再拦截/400
          rows = [{ ...ROW, status: body.status }];
          return jsonResponse(rows[0]);
        }
        return jsonResponse({});
      }),
    );
    renderSection();

    await waitFor(() => expect(screen.getByText('铜牌的来历')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: '标记回收' })[0]);
    await waitFor(() => {
      const put = calls.find((c) => c.init?.method === 'PUT');
      expect(put).toBeTruthy();
      expect(JSON.parse(String(put!.init!.body))).toEqual({ status: 'resolved' });
    });
    // refetch 刷新后行落真实 resolved，无章号显示「已回收」
    await waitFor(() => expect(screen.getByText(/埋设于第2章\s*·\s*已回收/)).toBeTruthy());
  });

  it('删除升 L2：点取消收簇且未发 DELETE', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/foreshadowings') && (!init?.method || init.method === 'GET')) return jsonResponse(rows);
        if (u.includes('/foreshadowings/') && init?.method === 'DELETE') return jsonResponse({ ok: true });
        return jsonResponse({});
      }),
    );
    renderSection();

    await waitFor(() => expect(screen.getByText('铜牌的来历')).toBeTruthy());
    expect(screen.queryByText('该伏笔记录将删除，不可恢复。')).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]);
    expect(screen.getByText('该伏笔记录将删除，不可恢复。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByText('该伏笔记录将删除，不可恢复。')).toBeNull();
    expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(false);
  });

  it('删除升 L2：点确认删除发出 DELETE 且行消失', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/foreshadowings') && (!init?.method || init.method === 'GET')) return jsonResponse(rows);
        if (u.includes('/foreshadowings/') && init?.method === 'DELETE') {
          rows = rows.filter((r) => (r as typeof ROW).id !== 'f1');
          return jsonResponse({ ok: true });
        }
        return jsonResponse({});
      }),
    );
    renderSection();

    await waitFor(() => expect(screen.getByText('铜牌的来历')).toBeTruthy());
    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(true));
    await waitFor(() => expect(screen.queryByText('铜牌的来历')).toBeNull());
  });
});
