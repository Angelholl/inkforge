import { describe, it, vi, afterEach, expect } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import RunAsideCard from './RunAsideCard';
import type { RunDto } from '@inkforge/shared';
import { jsonResponse } from '../test/httpStubs';

class FakeEventSource {
  addEventListener(): void {}
  close(): void {}
  onerror: ((ev: unknown) => void) | null = null;
}
vi.stubGlobal('EventSource', FakeEventSource);
// 注意：afterEach 的 unstubAllGlobals 会移除上面模块级 stub，故每测试仍需在 installFetchStub 里重挂

const base = { bookId: 'b9', mode: 'continue', skipFailures: true, salvagePartial: true, maxRounds: 2, createdAt: '2026-11-19T00:00:00Z' } as const;
const runs: RunDto[] = [
  { ...base, id: 'r-run-act1', status: 'running', chapterScope: { from: 2, to: 2 } },
  { ...base, id: 'r-run-pau1', status: 'paused', chapterScope: { from: 3, to: 3 } },
  { ...base, id: 'r-run-done1', status: 'done', chapterScope: { from: 1, to: 1 } },
  { ...base, id: 'r-run-can1', status: 'cancelled', chapterScope: { from: 4, to: 6 } },
];

type Call = { url: string; init?: RequestInit };
const calls: Call[] = [];
let pauseStatus = 200;
function installFetchStub() {
  vi.stubGlobal('EventSource', FakeEventSource);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.endsWith('/pause') && pauseStatus !== 200) return jsonResponse({ error: 'run is done' }, pauseStatus);
      return jsonResponse({});
    }),
  );
}

function renderCard() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/books/b9']}>
        <Routes>
          <Route path="/books/:bookId" element={<RunAsideCard runs={runs} bookId="b9" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('RunAsideCard', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    calls.length = 0;
    pauseStatus = 200;
  });

  it('活动态行内联暂停/取消，paused 行出现继续', async () => {
    installFetchStub();
    renderCard();
    expect(screen.getAllByRole('button', { name: '暂停' }).length).toBe(1);
    expect(screen.getAllByRole('button', { name: '继续' }).length).toBe(1);
    expect(screen.getAllByRole('button', { name: '取消' }).length).toBe(2);
    expect(screen.getAllByRole('link', { name: '报表' }).length).toBe(4);
    fireEvent.click(screen.getAllByRole('button', { name: '暂停' })[0]);
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith('/api/runs/r-run-act1/pause') && c.init?.method === 'POST' && c.init?.body === '{}')).toBe(true),
    );
  });

  it('完成态行「查看第N章→」链接指向章节阅读页', () => {
    installFetchStub();
    renderCard();
    expect(screen.getByRole('link', { name: '查看第1章→' }).getAttribute('href')).toBe('/books/b9/chapters/1');
    expect(screen.getByRole('link', { name: '查看第4-6章→' }).getAttribute('href')).toBe('/books/b9/chapters/4');
  });

  it('双行结构：同一 run 的章节链接/重跑/报表收拢在同一个列表项内（不跨行拆散）', () => {
    installFetchStub();
    renderCard();
    const li = screen.getByRole('link', { name: '查看第1章→' }).closest('li');
    expect(li).toBeTruthy();
    const links = Array.from(li!.querySelectorAll('a')).map((a) => a.textContent);
    const btns = Array.from(li!.querySelectorAll('button')).map((b) => b.textContent);
    expect(links).toContain('报表');
    expect(btns.some((t) => t?.includes('重跑本章'))).toBe(true);
  });

  it('动作失败显示错误文案', async () => {
    installFetchStub();
    pauseStatus = 409;
    renderCard();
    fireEvent.click(screen.getAllByRole('button', { name: '暂停' })[0]);
    await screen.findByText('暂停失败：run is done');
  });
});

describe('RunAsideCard 产物展开', () => {
  const outVersions = {
    runId: 'r-run-out1',
    versions: [
      { versionId: 'v-2', chapterId: 'c1', chapterNo: 1, kind: 'final', wordCount: 8, content: '第二版正文内容。', isCurrent: true, createdAt: '2026-11-19T00:00:02Z' },
      { versionId: 'v-1', chapterId: 'c1', chapterNo: 1, kind: 'draft', wordCount: 7, content: '第一版正文内容。', isCurrent: false, createdAt: '2026-11-19T00:00:01Z' },
    ],
  };
  const doneRuns: RunDto[] = [{ ...base, id: 'r-run-out1', status: 'done', chapterScope: { from: 1, to: 1 } }];

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    calls.length = 0;
    pauseStatus = 200;
  });

  function installVersionsStub(versions: { runId: string; versions: unknown[] }) {
    installFetchStub();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/api/runs/r-run-out1/versions')) return jsonResponse(versions);
        return jsonResponse({});
      }),
    );
  }

  function renderDoneCard(rs: RunDto[]) {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b9']}>
          <Routes>
            <Route path="/books/:bookId" element={<RunAsideCard runs={rs} bookId="b9" />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('done 态点「产物」展开 run 版本正文；非 done 态无产物入口', async () => {
    installVersionsStub(outVersions);
    renderDoneCard(runs);
    expect(screen.queryByRole('button', { name: '产物' })).toBeNull();
    cleanup();
    renderDoneCard(doneRuns);
    fireEvent.click(screen.getByRole('button', { name: '产物' }));
    await screen.findByText('第二版正文内容。');
    await screen.findByText('第一版正文内容。');
    expect(screen.getByText('第1章 · final · 8字 · 当前')).toBeTruthy();
  });

  it('再点「收起产物」正文消失', async () => {
    installVersionsStub(outVersions);
    renderDoneCard(doneRuns);
    fireEvent.click(screen.getByRole('button', { name: '产物' }));
    await screen.findByText('第二版正文内容。');
    fireEvent.click(screen.getByRole('button', { name: '收起产物' }));
    expect(screen.queryByText('第二版正文内容。')).toBeNull();
  });

  it('空产物 run → 「该 run 没有产物版本」', async () => {
    installVersionsStub({ runId: 'r-run-out1', versions: [] });
    renderDoneCard(doneRuns);
    fireEvent.click(screen.getByRole('button', { name: '产物' }));
    await screen.findByText('该 run 没有产物版本');
  });
});

describe('rerun/adoptPartial 按钮组（RU-UI）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    calls.length = 0;
  });

  const terminalRuns: RunDto[] = [
    { ...base, id: 'r-run-f1', status: 'failed', chapterScope: { from: 2, to: 2 } },
  ];
  const doneRunsRu: RunDto[] = [
    { ...base, id: 'r-run-d1', status: 'done', chapterScope: { from: 1, to: 1 } },
  ];

  function renderRu(runsList: RunDto[]) {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b9']}>
          <Routes>
            <Route path="/books/:bookId" element={<RunAsideCard runs={runsList} bookId="b9" />} />
            <Route path="/runs/:runId" element={<div>RUN_PAGE</div>} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('TERMINAL 三态显示「重跑本章」；首击变「确认重跑？」再击执行并跳转新 run', async () => {
    installFetchStub();
    renderRu([...terminalRuns, ...doneRunsRu, { ...base, id: 'r-run-c2', status: 'cancelled', chapterScope: { from: 3, to: 3 } }]);
    expect(await screen.findAllByRole('button', { name: '重跑本章' })).toHaveLength(3);
    const btn = screen.getAllByRole('button', { name: '重跑本章' })[0];
    fireEvent.click(btn);
    expect(screen.getByRole('button', { name: '确认重跑？' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认重跑？' }));
    await waitFor(() => expect(screen.getByText('RUN_PAGE')).toBeTruthy());
    const rerunCalls = calls.filter((c) => c.url.includes('/rerun'));
    expect(rerunCalls).toHaveLength(1);
    expect(rerunCalls[0].url).toBe('/api/runs/r-run-f1/chapters/2/rerun');
  });

  it('failed 显示「采纳残稿」；done 不显示', async () => {
    installFetchStub();
    renderRu([...terminalRuns, ...doneRunsRu]);
    expect(await screen.findByRole('button', { name: '采纳残稿' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '采纳残稿' })).toHaveLength(1);
  });

  it('采纳残稿成功 → inline 提示「已存为草稿版本」且 invalidate book', async () => {
    installFetchStub();
    renderRu(terminalRuns);
    fireEvent.click(await screen.findByRole('button', { name: '采纳残稿' }));
    await screen.findByText('已存为草稿版本，去阅读页切换');
    expect(calls.some((c) => c.url.includes('/partial/adopt'))).toBe(true);
  });

  it('采纳残稿 404 → 提示「该章无残稿」', async () => {
    installFetchStub();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.includes('/partial/adopt')) return jsonResponse({ error: 'no partial output' }, 404);
        return jsonResponse({});
      }),
    );
    renderRu(terminalRuns);
    fireEvent.click(await screen.findByRole('button', { name: '采纳残稿' }));
    await screen.findByText('该章无残稿');
  });

  it('pending 期间双按钮 disabled（防重复触发）', async () => {
    installFetchStub();
    let resolveAdopt: (v: unknown) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.includes('/partial/adopt'))
          return new Promise((res) => {
            resolveAdopt = res;
          }) as unknown as Response;
        return jsonResponse({});
      }),
    );
    renderRu(terminalRuns);
    fireEvent.click(await screen.findByRole('button', { name: '采纳残稿' }));
    const adoptBtn = await screen.findByRole('button', { name: '采纳残稿' });
    const rerunBtn = screen.getByRole('button', { name: '重跑本章' });
    expect((adoptBtn as HTMLButtonElement).disabled).toBe(true);
    expect((rerunBtn as HTMLButtonElement).disabled).toBe(true);
    resolveAdopt(jsonResponse({ id: 'v1' }));
    await waitFor(() => expect((screen.getByRole('button', { name: '重跑本章' }) as HTMLButtonElement).disabled).toBe(false));
  });
});
