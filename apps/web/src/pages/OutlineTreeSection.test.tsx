import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import OutlineTreeSection from './OutlineTreeSection';

// jsdom 25 的 AbortSignal 无 any（真实三运行面均原生支持）：测试环境补最小实现，业务代码保持照抄
if (typeof AbortSignal.any !== 'function') {
  Object.assign(AbortSignal, {
    any(signals: AbortSignal[]): AbortSignal {
      const ac = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          ac.abort(s.reason);
          break;
        }
        s.addEventListener('abort', () => ac.abort(s.reason), { once: true });
      }
      return ac.signal;
    },
  });
}

function jsonResponse(data: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data, text: async () => JSON.stringify(data) };
}

type Call = { url: string; init?: RequestInit };
let calls: Call[] = [];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  calls = [];
});

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <OutlineTreeSection bookId="b1" />
    </QueryClientProvider>,
  );
}

function stubFetch(pendingSuggest = false) {
  return vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, init });
    if (u.endsWith('/outline-tree') && (!init?.method || init.method === 'GET')) return jsonResponse({ tree: null });
    if (u.endsWith('/outline-tree-suggest') && init?.method === 'POST') {
      if (pendingSuggest) return new Promise(() => {});
      return jsonResponse({ tree: { volumes: [] }, source: 'llm' });
    }
    return jsonResponse({});
  });
}

async function submitCount(value: string): Promise<void> {
  fireEvent.change(screen.getByLabelText('大纲总章数'), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: 'AI 生成大纲树' }));
  await waitFor(() => expect(calls.some((c) => c.url.endsWith('/outline-tree-suggest'))).toBe(true));
}

function suggestBody(): unknown {
  const call = calls.find((c) => c.url.endsWith('/outline-tree-suggest'))!;
  return JSON.parse(String(call.init?.body));
}

describe('OutlineTreeSection 章数上限 200 与取消（DEC-2026-1130-02）', () => {
  it('超上限钳制：输入 201 → 提交 body {chapterCount: 200}', async () => {
    vi.stubGlobal('fetch', stubFetch());
    renderSection();
    await submitCount('201');
    expect(suggestBody()).toEqual({ chapterCount: 200 });
  });

  it('51 放行（旧 HTML max=50 反向封顶解除）→ body {chapterCount: 51}', async () => {
    vi.stubGlobal('fetch', stubFetch());
    renderSection();
    await submitCount('51');
    expect(suggestBody()).toEqual({ chapterCount: 51 });
  });

  it('0 钳到下界 → body {chapterCount: 1}', async () => {
    vi.stubGlobal('fetch', stubFetch());
    renderSection();
    await submitCount('0');
    expect(suggestBody()).toEqual({ chapterCount: 1 });
  });

  it('signal 接线 + busy 中「取消生成」按钮', async () => {
    vi.stubGlobal('fetch', stubFetch(true));
    renderSection();
    await submitCount('12');
    const call = calls.find((c) => c.url.endsWith('/outline-tree-suggest'))!;
    expect(call.init?.signal instanceof AbortSignal).toBe(true);
    expect(screen.getByRole('button', { name: '取消生成' })).toBeTruthy();
  });
});
