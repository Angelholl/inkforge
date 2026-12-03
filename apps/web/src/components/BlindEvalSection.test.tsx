import { describe, it, vi, afterEach, expect } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BlindEvalSection from './BlindEvalSection';
import type { BlindEvalDto, RunDto } from '@inkforge/shared';
import { jsonResponse } from '../test/httpStubs';

const base = { bookId: 'b9', mode: 'continue', skipFailures: true, salvagePartial: true, maxRounds: 2, createdAt: '2026-11-19T00:00:00Z' } as const;
const runs: RunDto[] = [
  { ...base, id: 'r-done-aaaa', status: 'done', chapterScope: { from: 1, to: 3 } },
  { ...base, id: 'r-done-bbbb', status: 'done', chapterScope: { from: 1, to: 3 } },
  { ...base, id: 'r-run-cccc', status: 'running', chapterScope: { from: 1, to: 3 } },
  { ...base, id: 'r-pau-dddd', status: 'paused', chapterScope: { from: 1, to: 3 } },
];

type Call = { url: string; init?: RequestInit };
const calls: Call[] = [];
// 可变盲评列表：POST 创建/评分后由测试手动推入模拟服务端状态迁移
let evals: BlindEvalDto[] = [];

function installFetchStub() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.endsWith('/api/books/b9/blind-evals') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { runAId: string; runBId: string; chapterNo: number };
        const row: BlindEvalDto = { id: 'be1', bookId: 'b9', chapterNo: body.chapterNo, runAId: body.runAId, runBId: body.runBId, createdAt: '2026-12-03T00:00:00Z' };
        evals.push(row);
        return jsonResponse(row, 201);
      }
      if (u.endsWith('/api/books/b9/blind-evals')) return jsonResponse({ evals });
      if (/^.*\/api\/blind-evals\/be1\/scores$/.test(u) && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { 甲: { overall: number; note?: string }; 乙: { overall: number; note?: string } };
        evals = evals.map((r) =>
          r.id === 'be1'
            ? { ...r, labelMap: { 甲: 'a' as const }, scores: { 甲: body.甲, 乙: body.乙, rulerVersion: 'blind-r1' }, scoredAt: '2026-12-03T01:00:00Z' }
            : r,
        );
        return jsonResponse(evals.find((r) => r.id === 'be1'));
      }
      return jsonResponse({});
    }),
  );
}

function renderSection() {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <BlindEvalSection bookId="b9" runs={runs} />
    </QueryClientProvider>,
  );
}

describe('BlindEvalSection（L6-C 盲评分区）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    calls.length = 0;
    evals = [];
  });

  it('新建区：run 下拉仅列 done 态；创建后列表新行未评分 Badge', async () => {
    installFetchStub();
    renderSection();
    // 折叠态不拉列表
    expect(calls.filter((c) => c.url.includes('blind-evals')).length).toBe(0);
    fireEvent.click(screen.getByTestId('blind-eval-toggle'));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/books/b9/blind-evals'))).toBe(true));
    const selects = [screen.getByLabelText('盲评 run 甲'), screen.getByLabelText('盲评 run 乙')] as HTMLSelectElement[];
    for (const sel of selects) {
      const opts = Array.from(sel.options).filter((o) => o.value !== '').map((o) => o.value);
      expect(opts).toEqual(['r-done-aaaa', 'r-done-bbbb']); // 仅 done 态，running/paused 不入列
    }
    fireEvent.change(selects[0], { target: { value: 'r-done-aaaa' } });
    fireEvent.change(selects[1], { target: { value: 'r-done-bbbb' } });
    fireEvent.click(screen.getByRole('button', { name: '创建盲评' }));
    await waitFor(() => expect(screen.getAllByTestId('blind-eval-row').length).toBe(1));
    expect(screen.getByText('未评分')).toBeTruthy();
    // 创建 body 端点/载荷逐键同
    const post = calls.find((c) => c.url.endsWith('/api/books/b9/blind-evals') && c.init?.method === 'POST');
    expect(JSON.parse(String(post?.init?.body))).toEqual({ runAId: 'r-done-aaaa', runBId: 'r-done-bbbb', chapterNo: 1 });
  });

  it('评分提交：两栏 1-10 输入+提交 → 揭示区显示甲乙↔run 对应+尺子版本', async () => {
    installFetchStub();
    evals = [{ id: 'be1', bookId: 'b9', chapterNo: 2, runAId: 'r-done-aaaa', runBId: 'r-done-bbbb', createdAt: '2026-12-03T00:00:00Z' }];
    renderSection();
    fireEvent.click(screen.getByTestId('blind-eval-toggle'));
    await waitFor(() => expect(screen.getAllByTestId('blind-eval-row').length).toBe(1));
    fireEvent.change(screen.getByLabelText('甲 overall（1-10）'), { target: { value: '8' } });
    fireEvent.change(screen.getByLabelText('乙 overall（1-10）'), { target: { value: '6' } });
    fireEvent.click(screen.getByRole('button', { name: '提交评分' }));
    await waitFor(() => expect(screen.getByTestId('blind-eval-reveal')).toBeTruthy());
    const reveal = screen.getByTestId('blind-eval-reveal').textContent ?? '';
    expect(reveal).toContain('甲：8 分');
    expect(reveal).toContain('↔ run r-done-a'); // labelMap 甲→a 揭示
    expect(reveal).toContain('尺子版本：blind-r1');
    const scorePost = calls.find((c) => c.url.endsWith('/api/blind-evals/be1/scores'));
    expect(JSON.parse(String(scorePost?.init?.body))).toEqual({ 甲: { overall: 8 }, 乙: { overall: 6 } });
  });
});
