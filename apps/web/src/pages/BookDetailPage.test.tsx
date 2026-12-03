import { render, screen, cleanup, waitFor, fireEvent, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import BookDetailPage from './BookDetailPage';
import type { SummaryCommitBody, SummaryGenerateResultDto } from '@inkforge/shared';
import { jsonResponse } from '../test/httpStubs';

// 回归：original 章须有「补摘要」按钮（手动触发，零自动模型调用——DEC-2026-1113-05 第 3 条）
const book = {
  id: 'b1',
  title: '测试书',
  description: '旧世界观',
  outline: '旧大纲',
  createdAt: '2026-11-13T00:00:00Z',
  updatedAt: '2026-11-13T00:00:00Z',
  chapters: [
    {
      id: 'c1',
      bookId: 'b1',
      chapterNo: 1,
      title: '第一章',
      isOriginal: true,
      blueprint: null,
      targetChars: 2500,
      status: 'done',
      createdAt: '2026-11-13T00:00:00Z',
    },
    {
      id: 'c2',
      bookId: 'b1',
      chapterNo: 2,
      title: '第二章',
      isOriginal: false,
      blueprint: null,
      targetChars: 3000,
      status: 'planned',
      createdAt: '2026-11-13T00:00:00Z',
    },
  ],
  runs: [],
};

type Call = { url: string; init?: RequestInit };
const calls: Call[] = [];
// Task-05 随迁：默认直通（pass）；新增顺序断言例置 show 验证 confirm→run 顺序。
let gateMode: 'pass' | 'show' = 'pass';
let confirmFails = false; // 主审直修③：confirm 失败门保持打开用例
const GATE_SHOW_REPORT = {
  action: 'show',
  fingerprint: 'fp-test',
  aClass: [],
  previewDescription: '剥后世界观文本',
  headWindowWarn: false,
  hasArchive: true,
  binding: {
    styleBinding: null,
    styleFewshotOn: false,
    snapshotPresent: false,
    plotProfileId: null,
    spectrumProfileId: null,
    imitationProfileId: null,
    profileNames: {},
  },
};


const CHARACTER_FIXTURE = [{ id: 'k1', name: '张三', baseSetting: '{"身份":"主角"}', offlineFromChapter: null }];

// 每测试自装 stub（afterEach unstubAllGlobals 会移除模块级 stub，第二个测试会裸奔）
function installFetchStub() {
  let characters = [...CHARACTER_FIXTURE];
  // book 可变副本：PUT blueprint 后章行入列（发起续写预检章蓝图存在）
  let bookState = { ...book, chapters: book.chapters.map((c) => ({ ...c, blueprint: null as null | Record<string, string> })) };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.endsWith('/api/books/b1/characters')) {
        if (init?.method === 'POST') return jsonResponse({ id: 'k2', name: '李四', baseSetting: '{"设定":"反派"}', offlineFromChapter: null }, 201);
        return jsonResponse(characters);
      }
      const del = u.match(/\/api\/books\/b1\/characters\/([^/]+)$/);
      if (del && init?.method === 'DELETE') {
        characters = characters.filter((c) => c.id !== del[1]);
        return jsonResponse({}, 204);
      }
      if (del && init?.method === 'PUT') {
        // 0009 下线/恢复：patch 合并回读
        const patch = JSON.parse(String(init.body)) as Record<string, unknown>;
        const idx = characters.findIndex((c) => c.id === del[1]);
        if (idx < 0) return jsonResponse({ error: 'not found' }, 404);
        characters[idx] = { ...characters[idx], ...patch } as (typeof characters)[number];
        return jsonResponse(characters[idx]);
      }
      if (u.endsWith('/blueprint-suggest/batch') && init?.method === 'POST') return jsonResponse({ generated: 1, failed: 0, items: [{ chapterNo: 1, ok: true }] }); // R-F5-3
      if (u.includes('/blueprint-suggest')) {
        return jsonResponse({ blueprint: { goal: '建议目标：入城遇阻', beats: ['守卫盘查'], mustHaveBeats: [], bannedTopics: [] }, source: 'llm' });
      }
      if (u.endsWith('/description-suggest') && init?.method === 'POST') return jsonResponse({ description: '归纳文本甲' });
      const bpPut = u.match(/\/api\/books\/b1\/chapters\/(\d+)\/blueprint\/text$/);
      if (bpPut && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { title: string; blueprintText: Record<string, string>; targetChars?: number };
        const no = Number(bpPut[1]);
        const ch = { id: `c-new-${no}`, bookId: 'b1', chapterNo: no, title: body.title, isOriginal: false, blueprint: body.blueprintText, targetChars: body.targetChars ?? 3000, status: 'planned', createdAt: '2026-11-13T00:00:00Z' };
        bookState = { ...bookState, chapters: [...bookState.chapters.filter((c) => c.chapterNo !== no), ch].sort((a, b) => a.chapterNo - b.chapterNo) };
        return jsonResponse(ch, 201);
      }
      // 删章（DEC-2026-1120-02）：DELETE 后从 book 副本移除该章（模拟服务端硬删+refetch）
      const chDel = u.match(/\/api\/books\/b1\/chapters\/(\d+)$/);
      if (chDel && init?.method === 'DELETE') {
        const no = Number(chDel[1]);
        bookState = { ...bookState, chapters: bookState.chapters.filter((c) => c.chapterNo !== no) };
        return jsonResponse({ ok: true });
      }
      // Task-05 随迁：门端点 stub（直通形态保持既有 run 端点断言真实命中）
      if (u.endsWith('/fusion-gate/confirm') && init?.method === 'POST')
        return confirmFails ? jsonResponse({ error: 'profile not found: 不存在' }, 400) : jsonResponse({ results: {}, fingerprint: 'fp-test' });
      if (u.endsWith('/fusion-gate/analyze') && init?.method === 'POST') return jsonResponse({ rows: [], degraded: false });
      if (u.endsWith('/fusion-gate')) return jsonResponse(gateMode === 'pass' ? { action: 'pass', fingerprint: 'fp-test' } : GATE_SHOW_REPORT);
      if (u.endsWith('/api/runs') && init?.method === 'POST') return jsonResponse({ runId: 'r1234567890' }, 202);
      if (u.includes('/api/books/b1/meta')) return jsonResponse({ ...bookState, description: '旧世界观', outline: '旧大纲' });
      if (u.includes('/api/books/b1')) {
        return { ok: true, status: 200, json: async () => bookState, text: async () => JSON.stringify(bookState) };
      }
      return { ok: true, status: 200, json: async () => ({}), text: async () => '{}' };
    }),
  );
}

/** 风格绑定/解绑/开关专用桩：bound 与 fewshot 可变，PUT 后 GET 回读新值（模拟服务端绑定默认开语义 + refetch）。 */
function installStyleStub() {
  let bound: string | null = null;
  let fewshot = false;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      calls.push({ url: u, init });
      if (u.endsWith('/api/books/b1/style-fewshot') && init?.method === 'PUT') {
        fewshot = Boolean((JSON.parse(String(init.body)) as { on: boolean }).on);
        return jsonResponse({ ok: true, styleFewshotOn: fewshot });
      }
      if (u.endsWith('/api/books/b1/style') && init?.method === 'PUT') {
        // body 双形态：多选 {primaryProfileId} 与 legacy {profileId}
        const parsed = JSON.parse(String(init.body)) as { profileId?: string | null; primaryProfileId?: string };
        bound = parsed.profileId ?? parsed.primaryProfileId ?? null;
        fewshot = bound !== null; // 绑定/重绑置 1、解绑置 0（DEC-2026-1122-03③ 服务端语义）
        return jsonResponse({ ok: true, styleProfileId: bound });
      }
      if (u.endsWith('/api/style-profiles')) {
        return jsonResponse([{ id: 'sp1', name: '测试档案', version: 1, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:x' }]);
      }
      // 分支顺序敏感：人物卡列表也在 /api/books/b1 前缀下，必须先回数组，否则 (characters ?? []).map 炸
      if (u.endsWith('/api/books/b1/characters')) return jsonResponse([]);
      if (u.includes('/api/books/b1')) return jsonResponse({ ...book, styleProfileId: bound, styleFewshotOn: fewshot });
      return jsonResponse({});
    }),
  );
}

installFetchStub();

// T6 接线专用桩：generate 走延迟 Promise（卡内硬步骤 ≥3s 走通在途态），commit 独立计数；
// 伏笔列表走既有 listForeshadowings（不新增服务端端点）。
const FORESHADOW_FIXTURE = [
  { id: 'f1', bookId: 'b1', description: '密信落款人身份', plantedCh: 3, advancedJson: '{}', status: 'resolved' },
  { id: 'f2', bookId: 'b1', description: '断剑的来历', plantedCh: 2, advancedJson: '{}', status: 'open' },
];
const SUMMARY_RESULT: SummaryGenerateResultDto = {
  baseVersionId: 'v-1',
  summary: '第一章摘要',
  beats: ['初入城', '遇阻'],
  openThreads: [
    '[resolved] 密信落款人身份',
    '[planted] 夜行人的面具',
    '[planted] 断剑的来历',
    '[advanced] 失踪的账本',
  ],
  characterDeltas: [
    { name: '张三', stateJson: '{"伤":"轻"}' },
    { name: '李四', stateJson: '{"伤":"重"}' },
  ],
};

function installSummarizeStub(opts: { delayMs?: number; reject?: boolean; bothOriginal?: boolean } = {}) {
  installFetchStub();
  const baseFetch = globalThis.fetch;
  let genCount = 0;
  let commitCount = 0;
  let commitBody: SummaryCommitBody | null = null;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.endsWith('/api/books/b1') && opts.bothOriginal) {
        return jsonResponse({ ...book, chapters: book.chapters.map((c) => ({ ...c, isOriginal: true })) });
      }
      if (u.endsWith('/api/books/b1/foreshadowings')) return jsonResponse(FORESHADOW_FIXTURE);
      if (/\/chapters\/\d+\/summarize$/.test(u) && init?.method === 'POST') {
        genCount += 1;
        if (opts.delayMs) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(resolve, opts.delayMs);
            init.signal?.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
          });
        }
        if (init?.signal?.aborted) throw new Error('aborted');
        if (opts.reject) return jsonResponse({ error: '模型不可用' }, 500);
        return jsonResponse(SUMMARY_RESULT);
      }
      if (u.endsWith('/summarize/commit') && init?.method === 'POST') {
        commitCount += 1;
        commitBody = JSON.parse(String(init.body)) as SummaryCommitBody;
        return jsonResponse({ ok: true });
      }
      return baseFetch(url, init);
    }),
  );
  return { genCount: () => genCount, commitCount: () => commitCount, commitBody: () => commitBody };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  calls.length = 0;
  gateMode = 'pass';
  confirmFails = false;
});

function setInput(sel: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = sel instanceof HTMLTextAreaElement ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(sel, value);
  sel.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('BookDetailPage', () => {
  it('original 章渲染「补摘要」按钮且仅 original 章可见', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
  });

  it('在途 aria-busy 不可点、再点其他章被忽略', async () => {
    const stub = installSummarizeStub({ delayMs: 150, bothOriginal: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(2));
    const [ch1, ch2] = screen.getAllByRole('button', { name: '补摘要' });
    fireEvent.click(ch1);
    await waitFor(() => expect(ch1.getAttribute('aria-busy')).toBe('true'));
    expect((ch1 as HTMLButtonElement).disabled).toBe(true);
    expect((ch2 as HTMLButtonElement).disabled).toBe(true);
    expect(stub.genCount()).toBe(1);
    fireEvent.click(ch2);
    expect(stub.genCount()).toBe(1);
  });

  it('弹窗各段渲染断言（页面接线后）', async () => {
    installSummarizeStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    expect(within(dialog).getByLabelText('摘要（可编辑）').tagName).toBe('TEXTAREA');
    expect(within(dialog).getByText('BEATS').closest('details')).toBeTruthy();
    const boxes = within(dialog).getAllByRole('checkbox');
    expect(boxes.length).toBe(4);
    for (const cb of boxes) expect((cb as HTMLInputElement).checked).toBe(true);
    for (const text of [
      '将回收：密信落款人身份（第3章埋）',
      '将新埋：夜行人的面具',
      '已存在同名伏笔，不会重复埋',
      '待裁决：未命中既有伏笔，见「未匹配处理」',
      '将更新人物「张三」状态（与前章浅合并）',
      '待裁决：档案无此名，见「未匹配处理」',
    ]) {
      expect(within(dialog).getByText(text)).toBeTruthy();
    }
    expect(within(dialog).getByRole('heading', { name: '未匹配处理' })).toBeTruthy();
    expect(within(dialog).getByLabelText('未匹配人物：李四')).toBeTruthy();
    expect(within(dialog).getByLabelText('未匹配伏笔：[advanced] 失踪的账本')).toBeTruthy();
  });

  it('第五段裁决 link → commit 载荷带 unmatchedCharacters', async () => {
    const stub = installSummarizeStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    const charSelect = await waitFor(() => within(dialog).getByLabelText('未匹配人物：李四'));
    fireEvent.change(charSelect, { target: { value: 'link' } });
    fireEvent.click(within(dialog).getByRole('button', { name: '确认落库' }));
    await waitFor(() => expect(stub.commitCount()).toBe(1));
    const body = stub.commitBody()!;
    expect(body.unmatchedCharacters).toEqual([{ name: '李四', action: 'link', characterId: 'k1' }]);
    expect(body.states.find((s) => s.name === '李四')?.include).toBe(false);
  });

  it('摘要确认落库后再次拉取人物卡列表（commit POST 之后出现 characters GET）', async () => {
    installFetchStub(); // characters GET 固定返回 CHARACTER_FIXTURE，并统一记入 calls
    const baseFetch = globalThis.fetch;
    let commitCount = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/api/books/b1/foreshadowings')) return jsonResponse(FORESHADOW_FIXTURE);
        if (/\/chapters\/\d+\/summarize$/.test(u) && init?.method === 'POST') return jsonResponse(SUMMARY_RESULT);
        if (u.endsWith('/summarize/commit') && init?.method === 'POST') {
          commitCount += 1;
          calls.push({ url: u, init }); // commit POST 也入 calls，供有序断言取 index
          return jsonResponse({ ok: true });
        }
        return baseFetch(url, init);
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    // 挂载初次的 characters GET（固定 fixture）必须先于 commit
    await waitFor(() => {
      expect(calls.some((c) => c.url.endsWith('/api/books/b1/characters') && c.init?.method !== 'POST')).toBe(true);
    });
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    fireEvent.click(within(dialog).getByRole('button', { name: '确认落库' }));
    await waitFor(() => expect(commitCount).toBe(1));
    const commitIdx = calls.findIndex((c) => c.url.endsWith('/summarize/commit') && c.init?.method === 'POST');
    expect(commitIdx).toBeGreaterThanOrEqual(0);
    const initialCharacterIdx = calls.findIndex(
      (c) => c.url.endsWith('/api/books/b1/characters') && c.init?.method !== 'POST',
    );
    expect(initialCharacterIdx).toBeLessThan(commitIdx);
    // 断言：commit POST 之后出现新的 characters GET（再次拉取，非挂载初次）
    await waitFor(() => {
      expect(
        calls
          .slice(commitIdx + 1)
          .some((c) => c.url.endsWith('/api/books/b1/characters') && c.init?.method !== 'POST'),
      ).toBe(true);
    });
  });

  it('alias 命中显示为命中并保留 checkbox', async () => {
    installFetchStub();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/api/books/b1/characters')) {
          return jsonResponse([
            { id: 'k1', name: '张三', baseSetting: '{"身份":"主角"}', offlineFromChapter: null, aliases: ['张郎'] },
          ]);
        }
        if (u.endsWith('/api/books/b1/foreshadowings')) return jsonResponse(FORESHADOW_FIXTURE);
        if (/\/chapters\/\d+\/summarize$/.test(u) && init?.method === 'POST') {
          return jsonResponse({
            ...SUMMARY_RESULT,
            characterDeltas: [
              { name: '张郎', stateJson: '{"伤":"轻"}' },
              { name: '李四', stateJson: '{"伤":"重"}' },
            ],
          });
        }
        if (u.endsWith('/summarize/commit') && init?.method === 'POST') return jsonResponse({ ok: true });
        return baseFetch(url, init);
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    await waitFor(() => expect(within(dialog).getByText('将更新人物「张郎」状态（与前章浅合并）')).toBeTruthy());
    expect((within(dialog).getByLabelText('STATE：张郎') as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).queryByLabelText('未匹配人物：张郎')).toBeNull();
    expect(within(dialog).getByLabelText('未匹配人物：李四')).toBeTruthy();
  });

  it('无标签 THREADS 行进第五段', async () => {
    installFetchStub();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith('/api/books/b1/characters')) return jsonResponse(CHARACTER_FIXTURE);
        if (u.endsWith('/api/books/b1/foreshadowings')) return jsonResponse(FORESHADOW_FIXTURE);
        if (/\/chapters\/\d+\/summarize$/.test(u) && init?.method === 'POST') {
          return jsonResponse({
            ...SUMMARY_RESULT,
            openThreads: [...SUMMARY_RESULT.openThreads, '夜行人的真实身份'],
          });
        }
        if (u.endsWith('/summarize/commit') && init?.method === 'POST') return jsonResponse({ ok: true });
        return baseFetch(url, init);
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    const dialog = await waitFor(() => screen.getByRole('dialog'));
    await waitFor(() => expect(within(dialog).getByText('待裁决：无标签行，见「未匹配处理」')).toBeTruthy());
    expect(within(dialog).getByLabelText('未匹配伏笔：夜行人的真实身份')).toBeTruthy();
  });

  it('失败文案出现在按钮旁 msg 行', async () => {
    installSummarizeStub({ reject: true });
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    await waitFor(() => expect(screen.getByText('摘要失败：模型不可用')).toBeTruthy());
  });

  it('延迟 mock（generate ≥3s）走通在途态：点击→秒数→取消→再点→确认落库', async () => {
    const opts = { delayMs: 3100 };
    const stub = installSummarizeStub(opts);
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole('button', { name: '补摘要' }).length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    await waitFor(
      () => expect(within(screen.getByRole('dialog')).getByText('正在生成摘要… 已等待 1s')).toBeTruthy(),
      { timeout: 2500 },
    );
    // ≥3s mock 走完：generate 返回后弹窗转可编辑态（busy 解除），此刻取消不调 commit
    await waitFor(
      () => expect((within(screen.getByRole('dialog')).getByLabelText('摘要（可编辑）') as HTMLTextAreaElement).disabled).toBe(false),
      { timeout: 5000 },
    );
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(stub.commitCount()).toBe(0);
    opts.delayMs = 0;
    fireEvent.click(screen.getByRole('button', { name: '补摘要' }));
    await waitFor(() => expect(within(screen.getByRole('dialog')).getByLabelText('摘要（可编辑）')).toBeTruthy());
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '确认落库' }));
    await waitFor(() => expect(stub.commitCount()).toBe(1));
    expect(screen.getByText('第1章摘要已生成')).toBeTruthy();
  });

  it('导出区说明行：保存位置说明可见（D3 澄清）', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('导出文件保存到本机 data/exports/，不自动下载')).toBeTruthy());
  });

  it('书详情：保存设定调用 PUT meta 且人物卡增删可见', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const worldArea = await waitFor(() => {
      const el = screen.getByLabelText('世界观') as HTMLTextAreaElement;
      expect(el.value).toBe('旧世界观');
      return el;
    });

    setInput(worldArea, '新世界观文本');
    setInput(screen.getByLabelText('剧情大纲') as HTMLTextAreaElement, '第一卷：崛起');
    fireEvent.click(screen.getByRole('button', { name: '保存设定' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/books/b1/meta') && c.init?.method === 'PUT')).toBe(true));
    const metaPut = calls.find((c) => c.url.endsWith('/api/books/b1/meta'));
    expect(JSON.parse(String((metaPut!.init as RequestInit).body))).toEqual({
      description: '新世界观文本',
      outline: '第一卷：崛起',
    });

    await waitFor(() => expect(screen.getByText('张三')).toBeTruthy());
    setInput(screen.getByLabelText('新卡姓名') as HTMLInputElement, '李四');
    setInput(screen.getByLabelText('新卡设定') as HTMLTextAreaElement, '反派');
    fireEvent.click(screen.getByRole('button', { name: '添加人物' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/api/books/b1/characters') && c.init?.method === 'POST')).toBe(true));
    const cardPost = calls.find((c) => c.url.endsWith('/api/books/b1/characters') && c.init?.method === 'POST');
    expect(JSON.parse(String((cardPost!.init as RequestInit).body))).toEqual({
      name: '李四',
      baseSetting: '{"设定":"反派"}',
    });

    fireEvent.click(screen.getAllByRole('button', { name: '删除' })[0]);
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() =>
      expect(calls.some((c) => /\/api\/books\/b1\/characters\/k1$/.test(c.url) && c.init?.method === 'DELETE')).toBe(true),
    );
  });

  it('人物卡删除：展开 L2 确认簇且取消不发 DELETE', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('张三')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    expect(screen.getByText('该人物卡及其历史状态将一并删除，不可恢复。')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() =>
      expect(screen.queryByText('该人物卡及其历史状态将一并删除，不可恢复。')).toBeNull(),
    );
    expect(calls.some((c) => c.init?.method === 'DELETE')).toBe(false);
  });

  it('人物卡删除：确认后发出 DELETE 且该行消失', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('张三')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: '删除' }));
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() =>
      expect(calls.some((c) => /\/api\/books\/b1\/characters\/k1$/.test(c.url) && c.init?.method === 'DELETE')).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText('张三')).toBeNull());
  });

  it('质量轮数 select：默认 2；改 1 后整书生成 body 带 maxRounds:1，改 3 后行内生成带 maxRounds:3', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const sel = (await screen.findByLabelText('质量轮数')) as HTMLSelectElement;
    expect(sel.value).toBe('2');

    fireEvent.change(sel, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '整书生成' }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith('/api/books/b1/generate-all') && c.init?.method === 'POST')).toBe(true),
    );
    const allCall = calls.find((c) => c.url.endsWith('/api/books/b1/generate-all'));
    expect(JSON.parse(String((allCall!.init as RequestInit).body))).toEqual({ maxRounds: 1 });

    fireEvent.change(sel, { target: { value: '3' } });
    fireEvent.click(screen.getAllByRole('button', { name: '生成' })[0]);
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith('/api/books/b1/chapters/1/generate') && c.init?.method === 'POST')).toBe(true),
    );
    const oneCall = calls.find((c) => c.url.endsWith('/api/books/b1/chapters/1/generate'));
    expect(JSON.parse(String((oneCall!.init as RequestInit).body))).toEqual({ maxRounds: 3 });
  });

  it('融合门：show → confirm 200 后才发 run（fetch 调用顺序断言，非 200/取消不发 run）', async () => {
    gateMode = 'show';
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 点整书生成 → 门 show（直通不成立）→ 对话框出现，此时尚未发 run
    fireEvent.click(await screen.findByRole('button', { name: '整书生成' }));
    await screen.findByRole('button', { name: '确认并开始生成' });
    expect(calls.some((c) => c.url.endsWith('/generate-all'))).toBe(false);

    // 确认 → confirm 200 → 才发起 run
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/generate-all'))).toBe(true));
    const confirmIdx = calls.findIndex((c) => c.url.endsWith('/fusion-gate/confirm'));
    const runIdx = calls.findIndex((c) => c.url.endsWith('/generate-all'));
    expect(confirmIdx).toBeGreaterThanOrEqual(0);
    expect(runIdx).toBeGreaterThan(confirmIdx);
  });

  it('融合门：confirm 失败 → 门保持打开+门内 alert 回显、不发 run；重试成功才发（主审直修③）', async () => {
    gateMode = 'show';
    confirmFails = true;
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '整书生成' }));
    await screen.findByRole('button', { name: '确认并开始生成' });
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    await screen.findByRole('alert');
    expect(screen.getByRole('button', { name: '确认并开始生成' })).toBeTruthy(); // 门仍开着，裁决不丢
    expect(calls.some((c) => c.url.endsWith('/generate-all'))).toBe(false);

    confirmFails = false; // 就地重试
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    await waitFor(() => expect(calls.some((c) => c.url.endsWith('/generate-all'))).toBe(true));
  });

  it('落地策略下拉渲染当前值：book.landingMandate=cadence/N=2 → 值为 cadence-2', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/api/books/b1/characters')) return jsonResponse([]);
        if (u.includes('/api/books/b1')) {
          return jsonResponse({ ...book, landingMandate: { mode: 'cadence', heavyEveryN: 2 } });
        }
        return jsonResponse({});
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const sel = (await screen.findByLabelText('落地策略')) as HTMLSelectElement;
    await waitFor(() => expect(sel.value).toBe('cadence-2'));
  });

  it('基于已有草稿扩展把四栏作 seedText，默认按钮不带 seed', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const goalInput = (await screen.findByLabelText('蓝图目标')) as HTMLInputElement;
    fireEvent.change(goalInput, { target: { value: '夜探旧宅' } });
    const beatsArea = screen.getByLabelText('节拍（每行一条）') as HTMLTextAreaElement;
    fireEvent.change(beatsArea, { target: { value: '手写节拍甲' } });
    fireEvent.click(screen.getByRole('button', { name: '基于已有草稿扩展' }));
    await waitFor(() => {
      const post = calls.filter((c) => c.url.includes('/blueprint-suggest')).at(-1)!;
      const body = JSON.parse(String(post.init?.body));
      expect(body.seedText).toEqual({ goal: '夜探旧宅', beats: '手写节拍甲', mustHaveBeats: '', bannedTopics: '' });
    });
    // 默认「AI 建议蓝图」不传 seed/seedText（保持现状行为）
    fireEvent.click(screen.getByRole('button', { name: 'AI 建议蓝图' }));
    await waitFor(() => {
      const post = calls.filter((c) => c.url.includes('/blueprint-suggest')).at(-1)!;
      const body = JSON.parse(String(post.init?.body));
      expect(body.seed).toBeUndefined();
      expect(body.seedText).toBeUndefined();
    });
  });

  describe('F3：蓝图 goal 栏粘贴防呆提示', () => {
    const HINT = '检测到多行或超长粘贴：将合并为单行。场景序列请逐行填入下方「节拍」栏，本栏建议只留一句话目标。';

    const renderGoalInput = async () => {
      installFetchStub();
      render(
        <QueryClientProvider client={new QueryClient()}>
          <MemoryRouter initialEntries={['/books/b1']}>
            <Routes>
              <Route path="/books/:bookId" element={<BookDetailPage />} />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );
      return (await screen.findByLabelText('蓝图目标')) as HTMLInputElement;
    };

    it('goal 粘贴含换行文本→防呆提示出现', async () => {
      const goalInput = await renderGoalInput();
      fireEvent.paste(goalInput, { clipboardData: { getData: () => '第一行\n第二行' } });
      expect(screen.getByTestId('goal-paste-hint').textContent).toBe(HINT);
    });

    it('goal 粘贴超 200 字单行→提示出现', async () => {
      const goalInput = await renderGoalInput();
      fireEvent.paste(goalInput, { clipboardData: { getData: () => '甲'.repeat(200) } });
      expect(screen.getByTestId('goal-paste-hint').textContent).toBe(HINT);
    });

    it('goal 粘贴短单行→无提示', async () => {
      const goalInput = await renderGoalInput();
      fireEvent.paste(goalInput, { clipboardData: { getData: () => '一句话目标' } });
      expect(screen.queryByTestId('goal-paste-hint')).toBeNull();
    });
  });

  it('BR：必含节拍栏带轻标记行点扩展→seedText 原文透传不发 draftText', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const mustHaveArea = (await screen.findByLabelText('必含节拍（每行一条）')) as HTMLTextAreaElement;
    fireEvent.change(mustHaveArea, { target: { value: '[H] 玄关冲突 | 铜锁，门槛' } });
    fireEvent.click(screen.getByRole('button', { name: '基于已有草稿扩展' }));
    await waitFor(() => {
      const post = calls.filter((c) => c.url.includes('/blueprint-suggest')).at(-1)!;
      const body = JSON.parse(String(post.init?.body));
      expect(body.seedText.mustHaveBeats).toBe('[H] 玄关冲突 | 铜锁，门槛');
      expect(Object.keys(body)).not.toContain('draftText');
    });
    await waitFor(() => expect((screen.getByLabelText('蓝图目标') as HTMLInputElement).value).toContain('建议目标'));
    expect(await screen.findByText(/已按草稿扩展/)).toBeTruthy();
  });

  it('BR：空草稿点扩展 → 就地提示不发请求', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const goalInput = (await screen.findByLabelText('蓝图目标')) as HTMLInputElement;
    fireEvent.change(goalInput, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('节拍（每行一条）') as HTMLTextAreaElement, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('必含节拍（每行一条）') as HTMLTextAreaElement, { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('禁写话题（每行一条）') as HTMLTextAreaElement, { target: { value: '' } });
    const before = calls.filter((c) => c.url.includes('/blueprint-suggest')).length;
    fireEvent.click(screen.getByRole('button', { name: '基于已有草稿扩展' }));
    expect(calls.filter((c) => c.url.includes('/blueprint-suggest')).length).toBe(before);
    expect(screen.getByText(/蓝图草稿为空/)).toBeTruthy();
  });

  it('一键批量蓝图建议：无待生成章节时禁用+title（R-F5-3）', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL) => {
        const u = String(url);
        if (u.includes('/characters')) return jsonResponse([]); // 人物卡查询须先于 books/b1 分支，否则被吞成对象炸 .map
        if (u.includes('/api/books/b1')) return jsonResponse({ ...book, chapters: [{ ...book.chapters[0], blueprint: { goal: 'x', beats: [], mustHaveBeats: [], bannedTopics: [] } }] });
        return jsonResponse([]);
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const btn = await screen.findByRole('button', { name: '一键批量蓝图建议' });
    // 先等数据落定（本章全有蓝图→计数 0），禁用态断言才不空转——用本文件既有「世界观」门等查询完成
    await waitFor(() => expect((screen.getByLabelText('世界观') as HTMLTextAreaElement).value).toBe('旧世界观'));
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(btn.getAttribute('title')).toBe('当前书没有待生成蓝图的章节');
  });

  it('一键批量蓝图建议：点击后进度文案含「已生成」并刷新列表（R-F5-3）', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const btn = await screen.findByRole('button', { name: '一键批量蓝图建议' });
    // 数据加载前按钮天然禁用（book=undefined→计数 0），断言须等查询落定——同文件既有「世界观」门等查询完成
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false)); // 夹具第一章 blueprint=null → 待生成 ≥1
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByText(/已生成/)).toBeTruthy());
  });

  it('未绑定光谱→实例化人物卡按钮禁用+指引不静默隐藏（R-F2-4）', async () => {
    installFetchStub(); // 夹具书 spectrumProfileId=null
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect((screen.getByLabelText('世界观') as HTMLTextAreaElement).value).toBe('旧世界观'));
    const btn = screen.getByRole('button', { name: '实例化人物卡' });
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/请先在上方绑定人物光谱档案/)).toBeTruthy();
  });


  it('切到「分级制每2章重」→ PUT /meta body 钉 landingMandate:{mode:\'cadence\',heavyEveryN:2}', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // 等 book 数据落定，避免 4s 轮询/初值同步与本次变更竞争
    await waitFor(() => expect((screen.getByLabelText('世界观') as HTMLTextAreaElement).value).toBe('旧世界观'));
    const sel = (await screen.findByLabelText('落地策略')) as HTMLSelectElement;
    fireEvent.change(sel, { target: { value: 'cadence-2' } });
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith('/api/books/b1/meta') && c.init?.method === 'PUT')).toBe(true),
    );
    const metaPut = calls.find((c) => c.url.endsWith('/api/books/b1/meta') && c.init?.method === 'PUT')!;
    expect(JSON.parse(String((metaPut.init as RequestInit).body))).toEqual({
      landingMandate: { mode: 'cadence', heavyEveryN: 2 },
    });
  });

  it('删章：确认门文案 → 确认删发 DELETE /chapters/2 → 行消失（DEC-2026-1120-02）', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('第2章 第二章'); // 行首 span 为碎文本节点：第/2/章 /第二章
    fireEvent.click(screen.getAllByRole('button', { name: '删除章节' })[1]);
    expect(screen.getByText(/永久移除该章全部版本、摘要与运行步/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() =>
      expect(calls.some((c) => c.url.endsWith('/api/books/b1/chapters/2') && c.init?.method === 'DELETE')).toBe(true),
    );
    await waitFor(() => expect(screen.queryByText('第2章 第二章')).toBeNull());
    expect(screen.getByText(/第2章已删除/)).toBeTruthy();
  });

  it('删章：取消回落不调用 DELETE', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await screen.findByText('第2章 第二章');
    fireEvent.click(screen.getAllByRole('button', { name: '删除章节' })[1]);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(screen.queryByText(/永久移除该章全部版本/)).toBeNull();
    expect(calls.some((c) => /\/api\/books\/b1\/chapters\/\d+$/.test(c.url) && c.init?.method === 'DELETE')).toBe(false);
  });

  const stylePage = (): void => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('解绑不再被短路（回归缺陷⑦）：先绑 sp1 再点「解绑」→ PUT /style body {profileId:null}', async () => {
    installStyleStub();
    stylePage();
    const cb = (await screen.findByLabelText('风格档案勾选-测试档案')) as HTMLInputElement;
    expect(cb.checked).toBe(false);
    fireEvent.click(cb);
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.endsWith('/api/books/b1/style') &&
            c.init?.method === 'PUT' &&
            JSON.parse(String(c.init?.body)).primaryProfileId === 'sp1',
        ),
      ).toBe(true),
    );
    // refetch 回读绑定态（styleProfileId=sp1）后仍可解绑：解绑必须真发出去（缺陷⑦）
    fireEvent.click(screen.getByRole('button', { name: '解绑' }));
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.endsWith('/api/books/b1/style') &&
            c.init?.method === 'PUT' &&
            JSON.parse(String(c.init?.body)).profileId === null,
        ),
      ).toBe(true),
    );
    expect(await screen.findByText(/风格档案已解绑/)).toBeTruthy();
  });

  it('逐书文风示例开关：绑定后出现 checkbox，勾选发 PUT style-fewshot {on:true} 并回读 checked', async () => {
    installStyleStub();
    stylePage();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-测试档案'));
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    const cb = await waitFor(() => {
      const el = screen.queryByLabelText('文风示例注入');
      expect(el).toBeTruthy();
      return el as HTMLInputElement;
    });
    expect(cb.checked).toBe(true); // 绑定默认开（DEC-2026-1122-03③ 服务端语义）
    expect(await screen.findByText(/新绑定\/重绑默认开启/)).toBeTruthy();

    fireEvent.click(cb); // 初始已勾选 → 点击即关闭
    await waitFor(() =>
      expect(
        calls.some(
          (c) =>
            c.url.endsWith('/api/books/b1/style-fewshot') &&
            c.init?.method === 'PUT' &&
            JSON.parse(String(c.init?.body)).on === false,
        ),
      ).toBe(true),
    );
    await waitFor(() => expect((screen.getByLabelText('文风示例注入') as HTMLInputElement).checked).toBe(false));
    expect(await screen.findByText('文风示例注入已关闭')).toBeTruthy();
  });

  it('绑定成功 toast 显性化默认开启（DEC-2026-1122-03③）', async () => {
    installStyleStub();
    stylePage();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-测试档案'));
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    expect(await screen.findByText('风格档案已绑定；文风示例注入已默认开启（可手动关闭）')).toBeTruthy();
  });

  it('蓝图编辑区（owner 反馈②④）：章号默认接续末章；字数随章号同步；AI 建议蓝图回填；保存透传 targetChars', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // 章号默认 = 末章(2)+1 = 3；下一章无章行 → 字数默认 3000
    const chNoInput = (await screen.findByLabelText('章号')) as HTMLInputElement;
    await waitFor(() => expect(chNoInput.value).toBe('3'));
    // 字数随章号同步是 chNo 变更后的下一轮 effect（本用例章号切换段同型断言均已 waitFor）：同步断言会捕中间帧致偶发 flake
    await waitFor(() => expect((screen.getByLabelText('本章目标字数') as HTMLInputElement).value).toBe('3000'));

    // 切到第 1 章 → 字数同步该章 targetChars=2500
    fireEvent.change(chNoInput, { target: { value: '1' } });
    await waitFor(() => expect((screen.getByLabelText('本章目标字数') as HTMLInputElement).value).toBe('2500'));

    // AI 建议蓝图 → 回填四栏
    fireEvent.change(chNoInput, { target: { value: '3' } });
    fireEvent.click(await screen.findByRole('button', { name: 'AI 建议蓝图' }));
    await waitFor(() => {
      const el = screen.getByLabelText('蓝图目标') as HTMLInputElement;
      expect(el.value).toContain('建议目标');
    });

    // 手改字数后保存 → PUT body 带 targetChars
    fireEvent.change(screen.getByLabelText('本章目标字数'), { target: { value: '2800' } });
    fireEvent.click(screen.getByRole('button', { name: '保存蓝图' }));
    const bpPut = await waitFor(() => {
      const c = calls.find((c) => /\/chapters\/3\/blueprint\/text$/.test(c.url) && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    const bpBody = JSON.parse(String(bpPut.init?.body));
    expect(bpBody.targetChars).toBe(2800);
    expect(bpBody.blueprintText.goal).toContain('建议目标');
    expect(bpBody.blueprintText.beats).toBe('守卫盘查');
  });

  it('发起续写（owner 反馈②④）：未保存蓝图先拦截提示；保存后 mode=continue 透传 maxRounds', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /发起续写/ }));
    await waitFor(() => expect(screen.getByText(/还没有蓝图/)).toBeTruthy());
    expect(calls.some((c) => c.url.endsWith('/api/runs'))).toBe(false);

    // 填蓝图 → 保存（stub 把章 3 入列）→ 发起续写
    setInput(screen.getByLabelText('蓝图目标') as HTMLInputElement, '入城遇阻');
    setInput(screen.getByLabelText('节拍（每行一条）') as HTMLTextAreaElement, '守卫盘查');
    fireEvent.click(screen.getByRole('button', { name: '保存蓝图' }));
    fireEvent.click(await screen.findByRole('button', { name: /发起续写/ }));
    const runCall = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/runs') && c.init?.method === 'POST');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(runCall.init?.body))).toMatchObject({
      bookId: 'b1',
      fromChapter: 3,
      toChapter: 3,
      mode: 'continue',
      maxRounds: 2,
    });
  });

  it('发起续写成功提示含「查看运行面板→」链接，href 指向 /runs/:runId（C 方案①）', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const goalInput = (await screen.findByLabelText('蓝图目标')) as HTMLInputElement;
    // 等章号 effect（末章+1）生效，避免「保存蓝图」落到第 1 章（既有 :414-447 测试靠前置守卫等待躲过此时序）
    await screen.findByDisplayValue('3');
    setInput(goalInput, '入城遇阻');
    setInput(screen.getByLabelText('节拍（每行一条）') as HTMLTextAreaElement, '守卫盘查');
    fireEvent.click(screen.getByRole('button', { name: '保存蓝图' }));
    fireEvent.click(await screen.findByRole('button', { name: /发起续写/ }));
    const link = await screen.findByText('查看运行面板→');
    expect(link.closest('a')!.getAttribute('href')).toBe('/runs/r1234567890');
    expect(screen.getByText(/续写已入队 run r1234567/)).toBeTruthy();
    expect(screen.queryByText(/进度见右侧/)).toBeNull();
  });

  it('保存失败：400 行级报错原文展示', async () => {
    installFetchStub();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.includes('/blueprint/text') && init?.method === 'PUT')
          return jsonResponse({ error: '必含节拍第 1 行缺少关键词，格式：[H] 正文 | 关键词1，关键词2' }, 400);
        return baseFetch(url, init);
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const goalInput = (await screen.findByLabelText('蓝图目标')) as HTMLInputElement;
    setInput(goalInput, '入城遇阻');
    setInput(screen.getByLabelText('节拍（每行一条）') as HTMLTextAreaElement, '守卫盘查');
    fireEvent.click(screen.getByRole('button', { name: '保存蓝图' }));
    expect(await screen.findByText(/保存失败：必含节拍第 1 行缺少关键词/)).toBeTruthy();
  });

  it('人物下线（0009 专用控件）：章号默认下一章，下线发 PUT offlineFromChapter；徽标回显+恢复在场发 null', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByText('张三')).toBeTruthy());

    const chInput = screen.getByLabelText('下线章号-张三') as HTMLInputElement;
    expect(chInput.value).toBe('3'); // 默认下一章
    fireEvent.change(chInput, { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: '下线' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => /\/characters\/k1$/.test(c.url) && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ offlineFromChapter: 5 });

    // stub 回读 → 徽标与恢复钮出现
    fireEvent.click(await screen.findByRole('button', { name: '恢复在场' }));
    const revivePut = await waitFor(() => {
      const list = calls.filter((c) => /\/characters\/k1$/.test(c.url) && c.init?.method === 'PUT');
      expect(list.length).toBeGreaterThanOrEqual(2);
      return list[list.length - 1]!;
    });
    expect(JSON.parse(String(revivePut.init?.body))).toEqual({ offlineFromChapter: null });
    await waitFor(() => expect(screen.getByLabelText('下线章号-张三')).toBeTruthy());
  });

  /** BR-2 双绑定条专用桩：列表端点返档案，PUT 回写绑定态供 refetch 回显。 */
  function installProfileBindStub(opts: { plotProfileId?: string | null; spectrumProfileId?: string | null } = {}) {
    let plotBound = opts.plotProfileId ?? null;
    let spectrumBound = opts.spectrumProfileId ?? null;
    const plotProfiles = [{ id: 'pp1', name: '剧情甲', sourcePath: 'x', structure: [], createdAt: '2026-11-13T08:00:00Z' }];
    const spectrumProfiles = [{ id: 'sp1', name: '光谱乙', sourcePath: 'x', structure: [], createdAt: '2026-11-13T08:00:00Z' }];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/api/books/b1/plot') && init?.method === 'PUT') {
          plotBound = (JSON.parse(String(init.body)) as { profileId: string | null }).profileId;
          return jsonResponse({ ok: true, plotProfileId: plotBound });
        }
        if (u.endsWith('/api/books/b1/spectrum') && init?.method === 'PUT') {
          spectrumBound = (JSON.parse(String(init.body)) as { profileId: string | null }).profileId;
          return jsonResponse({ ok: true, spectrumProfileId: spectrumBound });
        }
        if (u.endsWith('/api/plot-profiles')) return jsonResponse(plotProfiles);
        if (u.endsWith('/api/spectrum-profiles')) return jsonResponse(spectrumProfiles);
        if (u.endsWith('/api/books/b1/characters')) return jsonResponse([]);
        if (u.includes('/api/books/b1')) return jsonResponse({ ...book, plotProfileId: plotBound, spectrumProfileId: spectrumBound });
        return jsonResponse({});
      }),
    );
  }

  const renderBindPage = (): void => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  };

  it('BR：剧情绑定条——选择档案保存 → PUT /api/books/b1/plot {profileId}，消息+当前绑定回显', async () => {
    installProfileBindStub();
    renderBindPage();
    const sel = (await screen.findByLabelText('剧情档案绑定')) as HTMLSelectElement;
    await waitFor(() => expect(Array.from(sel.options).some((o) => o.value === 'pp1')).toBe(true));
    fireEvent.change(sel, { target: { value: 'pp1' } });
    fireEvent.click(within(sel.parentElement!).getByText('保存绑定'));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/plot') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: 'pp1' });
    expect(await screen.findByText(/剧情档案已绑定/)).toBeTruthy();
    expect(await screen.findByText('当前绑定：剧情甲')).toBeTruthy();
  });

  it('BR：光谱绑定条——保存 → PUT /api/books/b1/spectrum {profileId}，人物卡分区顶部可见', async () => {
    installProfileBindStub();
    renderBindPage();
    const sel = (await screen.findByLabelText('人物光谱档案绑定')) as HTMLSelectElement;
    await waitFor(() => expect(Array.from(sel.options).some((o) => o.value === 'sp1')).toBe(true));
    const sec = document.getElementById('sec-characters')!;
    expect(sec.contains(sel)).toBe(true);
    expect(sel.compareDocumentPosition(sec.querySelector('ul')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(sel, { target: { value: 'sp1' } });
    fireEvent.click(within(sel.parentElement!).getByText('保存绑定'));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/spectrum') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: 'sp1' });
    expect(await screen.findByText(/人物光谱档案已绑定/)).toBeTruthy();
  });

  it('BR：绑定条解绑 → PUT {profileId:null}；已绑书回显当前档案名', async () => {
    installProfileBindStub({ plotProfileId: 'pp1' });
    renderBindPage();
    const sel = (await screen.findByLabelText('剧情档案绑定')) as HTMLSelectElement;
    expect(await screen.findByText('当前绑定：剧情甲')).toBeTruthy();
    fireEvent.change(sel, { target: { value: '' } });
    fireEvent.click(within(sel.parentElement!).getByText('解绑'));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/plot') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: null });
    expect(await screen.findByText(/剧情档案已解绑/)).toBeTruthy();
  });

  it('BR：仿写绑定条——选择档案保存 → PUT /api/books/b1/imitation {profileId}，消息+当前绑定回显', async () => {
    let imitationBound: string | null = null;
    const imitationProfiles = [{ id: 'ip1', name: '拆解甲', version: 1, sourcePath: 'x', createdAt: '2026-11-13T08:00:00Z' }];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/api/books/b1/imitation') && init?.method === 'PUT') {
          imitationBound = (JSON.parse(String(init.body)) as { profileId: string | null }).profileId;
          return jsonResponse({ ok: true, imitationProfileId: imitationBound });
        }
        if (u.endsWith('/api/imitation-profiles')) return jsonResponse(imitationProfiles);
        if (u.endsWith('/api/books/b1/characters')) return jsonResponse([]);
        if (u.includes('/api/books/b1')) return jsonResponse({ ...book, imitationProfileId: imitationBound });
        return jsonResponse({});
      }),
    );
    renderBindPage();
    const sel = (await screen.findByLabelText('仿写档案绑定')) as HTMLSelectElement;
    await waitFor(() => expect(Array.from(sel.options).some((o) => o.value === 'ip1')).toBe(true));
    expect(within(sel.parentElement!).getByText('未绑定')).toBeTruthy();
    fireEvent.change(sel, { target: { value: 'ip1' } });
    fireEvent.click(within(sel.parentElement!).getByText('保存绑定'));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/imitation') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: 'ip1' });
    expect(await screen.findByText(/仿写档案已绑定/)).toBeTruthy();
    expect(await screen.findByText('当前绑定：拆解甲')).toBeTruthy();
  });
});

describe('蓝图校验门 warnings 展示（DEC-2026-1130-01 B 卡）', () => {
  // 沿本文件 fetch mock 先例：复用通用桩，仅覆盖 blueprint-suggest 响应
  const installWarningsStub = (warnings?: string[]) => {
    installFetchStub();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).includes('/blueprint-suggest')) {
          calls.push({ url: String(url), init });
          return jsonResponse({
            blueprint: { goal: '建议目标：入城遇阻', beats: ['守卫盘查'], mustHaveBeats: [], bannedTopics: [] },
            source: 'llm',
            ...(warnings ? { warnings } : {}),
          });
        }
        return baseFetch(url, init);
      }),
    );
  };

  const renderAndSuggest = async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'AI 建议蓝图' }));
  };

  it('warnings 存在 → 成功消息拼接「校验提示：...」且提示可见', async () => {
    installWarningsStub(['蓝图提及 张三 不在人物卡名单']);
    await renderAndSuggest();
    const message = await screen.findByText(/校验提示：蓝图提及 张三 不在人物卡名单/);
    expect(message.textContent).toContain('已填入第');
  });

  it('无 warnings 键 → 仅基础文案，无「校验提示」', async () => {
    installWarningsStub();
    await renderAndSuggest();
    expect(await screen.findByText(/已填入第 \d+ 章蓝图建议，可编辑后点「保存蓝图」/)).toBeTruthy();
    expect(screen.queryByText(/校验提示/)).toBeNull();
  });
});

describe('StyleBindPanel（风格多选绑定面板）', () => {
  const BIND_PROFILES = [
    { id: 'p1', name: '风格A', version: 1, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:p1' },
    { id: 'p2', name: '风格B', version: 2, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:p2' },
    { id: 'p3', name: '风格C', version: 1, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:p3' },
    { id: 'p4', name: '风格D', version: 1, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:p4' },
    { id: 'p5', name: '风格E', version: 1, createdAt: '2026-11-13T08:00:00Z', metrics: {}, sourcePath: 'inline:p5' },
  ];

  function installBindStub(opts: { bookOverride?: Record<string, unknown>; firstFrameUndefined?: boolean }) {
    let served = false;
    const base = { ...book, styleProfileId: null, styleFewshotOn: false, styleBinding: null };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        const u = String(url);
        calls.push({ url: u, init });
        if (u.endsWith('/api/books/b1/style') && init?.method === 'PUT') {
          return jsonResponse({ ok: true, styleProfileId: 'p1' });
        }
        if (u.endsWith('/api/style-profiles')) return jsonResponse(BIND_PROFILES);
        if (u.endsWith('/api/books/b1/characters')) return jsonResponse([]);
        if (u.includes('/api/books/b1')) {
          // 首帧 undefined 次帧真书：验「书加载完成才挂载面板」（critic 2.4）
          if (opts.firstFrameUndefined && !served) {
            served = true;
            return jsonResponse(undefined);
          }
          return jsonResponse({ ...base, ...opts.bookOverride });
        }
        return jsonResponse({});
      }),
    );
  }

  function renderPanel(): void {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('风格多选面板：勾 2 档案保存 → PUT body 为 1 主 1 辅 + 六键 dimsSource，恰三键无 weights（DEC-2026-1129-01④）', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格B'));
    expect((screen.getByLabelText('基准档案') as HTMLSelectElement).value).toBe('p1');
    // 比例区随 weights 退役删除：均分说明在场、无比例输入
    expect(screen.getByText(/六轴画像与范例取样恒按绑定档案数均分/)).toBeTruthy();
    expect(screen.queryByLabelText('比例-风格A')).toBeNull();
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    fireEvent.change(screen.getByLabelText('维度来源-语言与描写'), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({
      primaryProfileId: 'p1',
      auxProfileIds: ['p2'],
      dimsSource: { 语言与描写: 'p2', 特色词汇: 'p1', 结构与节奏: 'p1', 情感基调: 'p1', 尺度: 'p1', 叙述方式: 'p1' },
    });
  });

  it('高级设置共存选项（DEC-2026-1118-03）：勾 2 档案时六维各追加「共存」，选共存保存 → 该维=__coexist__；单档案不出现', async () => {
    installBindStub({});
    renderPanel();
    // 单档案：无共存选项
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    expect(screen.queryByRole('option', { name: /共存/ })).toBeNull();
    // 勾第 2 档案：六维各出现一个「共存」选项（DEC-2026-1122-03④ 七→八）
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格B'));
    expect(screen.getAllByRole('option', { name: /共存/ })).toHaveLength(6);
    fireEvent.change(screen.getByLabelText('维度来源-特色词汇'), { target: { value: '__coexist__' } });
    expect((screen.getByLabelText('维度来源-特色词汇') as HTMLSelectElement).value).toBe('__coexist__');
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    const body = JSON.parse(String(put.init?.body)) as { dimsSource: Record<string, string> };
    expect(body.dimsSource['特色词汇']).toBe('__coexist__');
    expect(body.dimsSource['语言与描写']).toBe('p1'); // 其余维不受影响
  });

  it('高级设置「不采用档案风格」选项（DEC-2026-1124-04）：单档案也在（六维各一），选存 → 该维=__none__；其余维不受影响', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    // 无条件渲染：单档案也在，六维各一个「不采用」选项
    expect(screen.getAllByRole('option', { name: /不采用档案风格/ })).toHaveLength(6);
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格B'));
    fireEvent.change(screen.getByLabelText('维度来源-特色词汇'), { target: { value: '__none__' } });
    expect((screen.getByLabelText('维度来源-特色词汇') as HTMLSelectElement).value).toBe('__none__');
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    const body = JSON.parse(String(put.init?.body)) as { dimsSource: Record<string, string> };
    expect(body.dimsSource['特色词汇']).toBe('__none__');
    expect(body.dimsSource['语言与描写']).toBe('p1'); // 其余维不受影响
  });

  it('哨兵回填（DEC-2026-1124-04）：styleBinding.dimsSource 带 __none__ → 高级设置下拉显示该项（非主档/空白）', async () => {
    installBindStub({
      bookOverride: {
        styleProfileId: 'p1',
        styleFewshotOn: false,
        styleBinding: { primaryProfileId: 'p1', auxProfileIds: ['p2'], dimsSource: { 特色词汇: '__none__' } },
      },
    });
    renderPanel();
    await screen.findByLabelText('风格档案勾选-风格A');
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    expect((screen.getByLabelText('维度来源-特色词汇') as HTMLSelectElement).value).toBe('__none__');
  });

  it('legacySplits 在场：高级设置显六组维度下拉 + 旧结构分裂灰字提示', async () => {
    installBindStub({
      bookOverride: {
        styleProfileId: 'p1',
        styleFewshotOn: false,
        styleBinding: {
          primaryProfileId: 'p1',
          auxProfileIds: [],
          dimsSource: {},
          legacySplits: { 叙述方式: '旧结构里这一组原本分开跟随档案（写作特点/视角），重蒸该档案后可再分开' },
        },
      },
    });
    renderPanel();
    await screen.findByLabelText('风格档案勾选-风格A');
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    expect(screen.getByLabelText('维度来源-语言与描写')).toBeTruthy();
    expect(screen.getByLabelText('维度来源-特色词汇')).toBeTruthy();
    expect(screen.getByLabelText('维度来源-结构与节奏')).toBeTruthy();
    expect(screen.getByLabelText('维度来源-情感基调')).toBeTruthy();
    expect(screen.getByLabelText('维度来源-尺度')).toBeTruthy();
    expect(screen.getByLabelText('维度来源-叙述方式')).toBeTruthy();
    expect(screen.getByText(/重蒸该档案后可再分开/)).toBeTruthy();
  });

  it('legacySplits 缺省：高级设置不渲染旧结构分裂灰字提示', async () => {
    installBindStub({
      bookOverride: {
        styleProfileId: 'p1',
        styleFewshotOn: false,
        styleBinding: { primaryProfileId: 'p1', auxProfileIds: [], dimsSource: {} },
      },
    });
    renderPanel();
    await screen.findByLabelText('风格档案勾选-风格A');
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    expect(screen.getByLabelText('维度来源-语言与描写')).toBeTruthy();
    expect(screen.queryByText(/重蒸该档案后可再分开/)).toBeNull();
  });

  it('上限 4：第 5 个档案勾选框 disabled；解绑发 {profileId:null}', async () => {
    installBindStub({});
    renderPanel();
    for (const name of ['风格A', '风格B', '风格C', '风格D']) {
      fireEvent.click(await screen.findByLabelText(`风格档案勾选-${name}`));
    }
    const fifth = screen.getByLabelText('风格档案勾选-风格E') as HTMLInputElement;
    expect(fifth.disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '解绑' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: null });
  });

  it('已绑书初值渲染：binding 非空 → 勾选/基准档案/六维值全部落对（legacy 提示在场）', async () => {
    installBindStub({
      firstFrameUndefined: true,
      bookOverride: {
        styleProfileId: 'p1',
        styleFewshotOn: false,
        styleBinding: { primaryProfileId: 'p1', auxProfileIds: ['p2'], dimsSource: { 语言与描写: 'p2' } },
      },
    });
    renderPanel();
    await waitFor(() => expect(calls.some((c) => c.url.includes('/api/books/b1') && !c.url.includes('characters'))).toBe(true));
    // 首帧 book undefined：面板不得挂载（critic 2.4 挂载时机）
    expect(screen.queryByLabelText('基准档案')).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: '刷新' }));
    await waitFor(() => expect((screen.getByLabelText('基准档案') as HTMLSelectElement).value).toBe('p1'));
    expect((screen.getByLabelText('风格档案勾选-风格A') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('风格档案勾选-风格B') as HTMLInputElement).checked).toBe(true);
    // 旧绑定回显：无比例区（weights 退役），高级设置维度来源按快照回显
    expect(screen.queryByText('旧绑定：按贡献维数计权（保持原行为）')).toBeNull();
    expect(screen.queryByLabelText('比例-风格A')).toBeNull();
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    expect((screen.getByLabelText('维度来源-语言与描写') as HTMLSelectElement).value).toBe('p2');
    expect((screen.getByLabelText('维度来源-结构与节奏') as HTMLSelectElement).value).toBe('p1');
    expect((screen.getByRole('button', { name: '保存绑定' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('勾 3 档保存 → body 恰三键、无 weights 键（均分语义服务端承接，DEC-2026-1129-01④）', async () => {
    installBindStub({});
    renderPanel();
    for (const name of ['风格A', '风格B', '风格C']) {
      fireEvent.click(await screen.findByLabelText(`风格档案勾选-${name}`));
    }
    expect(screen.queryByLabelText('比例-风格A')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({
      primaryProfileId: 'p1',
      auxProfileIds: ['p2', 'p3'],
      dimsSource: { 语言与描写: 'p1', 特色词汇: 'p1', 结构与节奏: 'p1', 情感基调: 'p1', 尺度: 'p1', 叙述方式: 'p1' },
    });
  });

  it('绑定回显兼容：dimsSource 有值档案回显勾选与基准，保存 body 三键无 weights', async () => {
    installBindStub({
      bookOverride: {
        styleProfileId: 'p1',
        styleFewshotOn: false,
        styleBinding: { primaryProfileId: 'p1', auxProfileIds: ['p2'], dimsSource: { 语言与描写: 'p2' } },
      },
    });
    renderPanel();
    expect((await screen.findByLabelText('风格档案勾选-风格A') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('风格档案勾选-风格B') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格C'));
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    // toEqual 三键精确形态即证无 weights 键
    expect(JSON.parse(String(put.init?.body))).toEqual({
      primaryProfileId: 'p1',
      auxProfileIds: ['p2', 'p3'],
      dimsSource: { 语言与描写: 'p2', 特色词汇: 'p1', 结构与节奏: 'p1', 情感基调: 'p1', 尺度: 'p1', 叙述方式: 'p1' },
    });
  });

  it('勾满 4 档上限：第 5 档禁勾，保存 body aux 恰 3 档', async () => {
    installBindStub({});
    renderPanel();
    for (const name of ['风格A', '风格B', '风格C', '风格D']) {
      fireEvent.click(await screen.findByLabelText(`风格档案勾选-${name}`));
    }
    expect((screen.getByLabelText('风格档案勾选-风格E') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    const body = JSON.parse(String(put.init?.body)) as { primaryProfileId: string; auxProfileIds: string[]; weights?: unknown };
    expect(body.primaryProfileId).toBe('p1');
    expect(body.auxProfileIds).toHaveLength(3);
    expect('weights' in body).toBe(false);
  });

  it('单档案保存：无比例区、body 恰三键', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    expect(screen.queryByLabelText('比例-风格A')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({
      primaryProfileId: 'p1',
      auxProfileIds: [],
      dimsSource: { 语言与描写: 'p1', 特色词汇: 'p1', 结构与节奏: 'p1', 情感基调: 'p1', 尺度: 'p1', 叙述方式: 'p1' },
    });
  });

  it('解绑按钮：PUT body 恰 {profileId:null}（无 weights 键）', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    fireEvent.click(screen.getByRole('button', { name: '解绑' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    expect(JSON.parse(String(put.init?.body))).toEqual({ profileId: null });
  });

  it('零勾选时保存按钮禁用（critic 2.4 防空 primary 400）；勾选后启用', async () => {
    installBindStub({});
    renderPanel();
    const save = () => screen.getByRole('button', { name: '保存绑定' }) as HTMLButtonElement;
    expect(((await screen.findByRole('button', { name: '保存绑定' })) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    expect(save().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格A')); // 失勾回零
    expect(save().disabled).toBe(true);
  });

  it('基准档案 select 选项序=主先辅后：勾选顺序无关，主档恒首位', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格B'));
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格A'));
    // B 先勾暂为主，A 后勾为辅
    expect((screen.getByLabelText('基准档案') as HTMLSelectElement).value).toBe('p2');
    const options = Array.from((screen.getByLabelText('基准档案') as HTMLSelectElement).options).map((o) => o.value);
    expect(options.filter((v) => v !== '')).toEqual(['p2', 'p1']);
  });

  it('换基准档案：未 touched 维键跟随重映射，touched 维保持（critic 2.4 语义钉）', async () => {
    installBindStub({});
    renderPanel();
    fireEvent.click(await screen.findByLabelText('风格档案勾选-风格A'));
    fireEvent.click(screen.getByLabelText('风格档案勾选-风格B'));
    (screen.getByText('高级设置').closest('details') as HTMLDetailsElement).open = true;
    // touched 语言与描写 → p2；其余缺省=主（p1）
    fireEvent.change(screen.getByLabelText('维度来源-语言与描写'), { target: { value: 'p2' } });
    fireEvent.change(screen.getByLabelText('基准档案'), { target: { value: 'p2' } });
    expect((screen.getByLabelText('维度来源-语言与描写') as HTMLSelectElement).value).toBe('p2'); // touched 保持
    expect((screen.getByLabelText('维度来源-特色词汇') as HTMLSelectElement).value).toBe('p2'); // 未 touched 跟随新主
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));
    const put = await waitFor(() => {
      const c = calls.find((c) => c.url.endsWith('/api/books/b1/style') && c.init?.method === 'PUT');
      expect(c).toBeTruthy();
      return c!;
    });
    const body = JSON.parse(String(put.init?.body)) as { dimsSource: Record<string, string> };
    expect(body.dimsSource['语言与描写']).toBe('p2');
    expect(body.dimsSource['特色词汇']).toBe('p2');
    expect(body.dimsSource['结构与节奏']).toBe('p2');
  });
});

describe('AI 归纳世界观按钮 + dirty 覆盖确认门（DEC-2026-1130-01 C 卡）', () => {
  afterEach(() => { vi.restoreAllMocks(); });

  function renderPage() {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }
  const worldArea = () => screen.getByLabelText('世界观') as HTMLTextAreaElement;
  const aiButton = () => screen.getByRole('button', { name: 'AI 归纳' });

  it('① 直填：点 AI 归纳 → 编辑区变归纳文本、消息提示保存、不发 /meta PUT', async () => {
    installFetchStub();
    renderPage();
    await waitFor(() => expect(worldArea().value).toBe('旧世界观'));
    fireEvent.click(aiButton());
    await waitFor(() => expect(worldArea().value).toBe('归纳文本甲'));
    expect(screen.getByText(/AI 归纳完成.*保存设定/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/api/books/b1/meta') && c.init?.method === 'PUT')).toBe(false);
  });

  it('② dirty 确认放行：confirm(true) → confirm 被调 1 次、编辑区变归纳文本', async () => {
    installFetchStub();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    await waitFor(() => expect(worldArea().value).toBe('旧世界观'));
    setInput(worldArea(), '手写内容');
    fireEvent.click(aiButton());
    await waitFor(() => expect(worldArea().value).toBe('归纳文本甲'));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(confirmSpy).toHaveBeenCalledWith('世界观编辑区已有未保存内容，AI 归纳将覆盖当前文本，确定继续？');
  });

  it('③ dirty 确认拦截：confirm(false) → 编辑区仍手写内容、未发 suggest 请求', async () => {
    installFetchStub();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderPage();
    await waitFor(() => expect(worldArea().value).toBe('旧世界观'));
    setInput(worldArea(), '手写内容');
    fireEvent.click(aiButton());
    await waitFor(() => expect(confirmSpy).toHaveBeenCalledTimes(1));
    expect(worldArea().value).toBe('手写内容');
    expect(calls.some((c) => c.url.endsWith('/description-suggest'))).toBe(false);
  });
});

describe('章节摘要展示面（T3-UI）', () => {
  const SUMMARY_FIXTURE = [{ chapterNo: 1, summary: '第一章摘要正文', beats: ['进镇', '遇阻'], openThreads: ['夜行人的面具'] }];

  function installSummariesStub(items: typeof SUMMARY_FIXTURE) {
    installFetchStub();
    const baseFetch = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
        if (String(url).endsWith('/api/books/b1/summaries')) return jsonResponse(items);
        return baseFetch(url, init);
      }),
    );
  }

  function renderPage() {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
  }

  it('有摘要章节行显示「有摘要」徽标', async () => {
    installSummariesStub(SUMMARY_FIXTURE);
    renderPage();
    expect(await screen.findByText('有摘要')).toBeTruthy();
  });

  it('点「查看」展开只读面板：摘要全文 + beats + openThreads', async () => {
    installSummariesStub(SUMMARY_FIXTURE);
    renderPage();
    const views = await screen.findAllByRole('button', { name: '查看' });
    fireEvent.click(views[0]);
    expect(await screen.findByText('第一章摘要正文')).toBeTruthy();
    expect(screen.getByText('进镇')).toBeTruthy();
    expect(screen.getByText('遇阻')).toBeTruthy();
    expect(screen.getByText('夜行人的面具')).toBeTruthy();
  });

  it('无摘要不显徽标；点「查看」显示无摘要空态', async () => {
    installSummariesStub([]);
    renderPage();
    await screen.findAllByRole('button', { name: '查看' }); // 等行渲染（行标题被多元素拆分，文本锚不可用）
    expect(screen.queryByText('有摘要')).toBeNull();
    const views = await screen.findAllByRole('button', { name: '查看' });
    fireEvent.click(views[0]);
    expect(await screen.findByText('无摘要')).toBeTruthy();
  });
});

// L6-C 盲评分区挂载（折叠 Card 挂页面尾部；rail 零新增=App.test 既有 RailLink 断言即锚）
describe('盲评分区挂载（L6-C）', () => {
  it('盲评分区标题在场；展开前不拉 blind-evals 列表', async () => {
    installFetchStub();
    render(
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={['/books/b1']}>
          <Routes>
            <Route path="/books/:bookId" element={<BookDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const toggle = await screen.findByTestId('blind-eval-toggle');
    expect(toggle.textContent).toContain('盲评（A/B 组一）');
    // 折叠态（aria-expanded=false）不占列表、不发列表请求
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(calls.some((c) => c.url.includes('blind-evals'))).toBe(false);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.getAttribute('aria-expanded')).toBe('true'));
    expect(screen.getByLabelText('盲评 run 甲')).toBeTruthy();
  });
});
