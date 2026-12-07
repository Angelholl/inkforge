import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SettingsPage from './SettingsPage';
import { jsonResponse } from '../test/httpStubs';

/** S1-D：GET /api/profiles 契约桩（两 profile：p1 有 key / p2 无 key），roles 默认绑 p1。 */
const profilesResponse = {
  profiles: [
    {
      id: 'p1',
      presetId: 'strata',
      label: 'Strata 主力',
      protocol: 'anthropic',
      baseUrl: 'https://api.example.com/v1',
      model: 'gpt-test',
      hasKey: true,
    },
    {
      id: 'p2',
      label: 'LM Studio',
      protocol: 'anthropic',
      baseUrl: 'http://127.0.0.1:1234/api/v0',
      model: 'local-model',
      hasKey: false,
    },
  ],
  roles: { defaultProfileId: 'p1' },
  configVersion: 3,
  configPath: 'C:/inkforge/config.toml',
};

/** 桩按「URL + method」双条件分路：质量分区走 /api/settings/quality，词表分区走 /api/landing-words，profiles/roles 走 S1-D 契约形状。 */
function stubFetch() {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const quality = url.endsWith('/api/settings/quality');
    if (quality && init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: false });
    if (quality) return jsonResponse({ scoreThreshold: 8, isDefault: true });
    const lw = url.endsWith('/api/landing-words');
    if (lw && init?.method === 'PUT') return jsonResponse({ saved: true, counts: { h: 1, l: 1 }, sections: ['H', 'L'] });
    if (lw)
      return jsonResponse({ text: '[H]\n玉佩光\n[L]\n窗棂摇\n', counts: { h: 1, l: 1 }, sections: ['H', 'L'], path: 'C:/users/lw.txt' });
    const profiles = url.includes('/api/profiles') || url.endsWith('/api/roles');
    if (profiles && init?.method === 'POST') return jsonResponse({ id: 'p-new', label: 'x', protocol: 'anthropic', baseUrl: '', model: '', hasKey: true }, 201);
    if (profiles && init?.method === 'PUT') return jsonResponse({ id: 'p1', label: 'Strata 主力', protocol: 'anthropic', baseUrl: 'https://api.example.com/v1', model: 'gpt-test', hasKey: true });
    if (profiles && init?.method === 'DELETE') return jsonResponse({ ok: true });
    return jsonResponse(profilesResponse);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function renderPage() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('SettingsPage', () => {
  it('渲染 profile 列表；key 输入 type=password 零回显；mock 开关已彻底删除（回归 owner 拍板）', async () => {
    stubFetch();
    renderPage();

    const rows = await waitFor(() => {
      const els = screen.getAllByTestId('profile-row');
      expect(els).toHaveLength(2);
      return els;
    });
    expect(within(rows[0]).getByText('Strata 主力')).toBeTruthy();
    expect(within(rows[1]).getByText('LM Studio')).toBeTruthy();
    expect(within(rows[0]).getByText('key 已保存')).toBeTruthy();
    expect(within(rows[1]).getByText('key 未保存')).toBeTruthy();
    fireEvent.click(screen.getByText('新建 profile'));
    expect(screen.getByLabelText('API Key')).toBeTruthy();
    expect(screen.getByLabelText('模型名')).toBeTruthy();
    expect(screen.getByPlaceholderText('已保存（留空=不修改）')).toBeTruthy();
    expect(screen.queryByLabelText('启用 mock 模式')).toBeNull();
  });

  it('设置页不再含蒸馏分区与风格档案表单', async () => {
    stubFetch();
    renderPage();

    await waitFor(() => expect(screen.getAllByTestId('profile-row')).toHaveLength(2));
    expect(screen.queryByLabelText('蒸馏模板')).toBeNull();
    expect(screen.queryByText('风格档案')).toBeNull();
    expect(screen.queryByPlaceholderText('档案名称')).toBeNull();
  });

  it('保存 profile 期间保存钮 aria-busy="true"、disabled，可见文本仍为「保存」', async () => {
    let resolvePost!: () => void;
    const postPromise = new Promise<void>((resolve) => {
      resolvePost = resolve;
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/settings/quality')) {
          return jsonResponse(
            init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
          );
        }
        if (url.endsWith('/api/landing-words')) {
          return jsonResponse({ text: '', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
        }
        if (url.endsWith('/api/profiles')) {
          if (init?.method === 'POST') {
            await postPromise;
            return jsonResponse({ id: 'p-new', label: 'x', protocol: 'anthropic', baseUrl: '', model: '', hasKey: true }, 201);
          }
          return jsonResponse(profilesResponse);
        }
        return jsonResponse(profilesResponse);
      }),
    );
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    const btn = await waitFor(() => {
      const b = screen.getByRole('button', { name: '保存' }) as HTMLButtonElement;
      expect(b.getAttribute('aria-busy')).toBe('true');
      return b;
    });
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('保存');

    resolvePost();
    await waitFor(() => expect(screen.getByText(/已保存（配置版本 v/)).toBeTruthy());
  });

  it('质量分区：读回阈值 8，改 9 保存即 PUT /api/settings/quality 且提示不含「重启」', async () => {
    const fetchMock = stubFetch();
    renderPage();

    const input = await waitFor(() => {
      const el = screen.getByLabelText('入库分阈值 OVERALL（1-10，默认 8.0）') as HTMLInputElement;
      expect(el.value).toBe('8');
      return el;
    });
    fireEvent.change(input, { target: { value: '9' } });
    fireEvent.click(screen.getByRole('button', { name: '保存质量设置' }));

    const okMsg = await waitFor(() => screen.getByText(/已保存：每个 run 的章节管线开始时读取新阈值/));
    expect(okMsg.textContent).not.toContain('重启');
    const putCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PUT' && String(call[0]).endsWith('/api/settings/quality'),
    );
    expect(putCall).toBeTruthy();
    expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ scoreThreshold: 9 });
    expect(screen.queryByText(/重启/)).toBeNull();
  });

  it('落地分级词表分区：GET 渲染摘要与生效路径，编辑保存 PUT /api/landing-words', async () => {
    const fetchMock = stubFetch();
    renderPage();

    const ta = await waitFor(() => {
      const el = screen.getByLabelText('落地分级词表') as HTMLTextAreaElement;
      expect(el.value).toContain('玉佩光');
      return el;
    });
    expect(screen.getByText(/H 池 1 词 · L 池 1 词/)).toBeTruthy();
    expect(screen.getByText(/生效文件：C:\/users\/lw\.txt/)).toBeTruthy();

    fireEvent.change(ta, { target: { value: '[H]\n玉佩光\n铜镜光\n[L]\n窗棂摇\n' } });
    fireEvent.click(screen.getByRole('button', { name: '保存词表' }));

    await waitFor(() => expect(screen.getByText(/已保存：下一次生成/)).toBeTruthy());
    const putCall = fetchMock.mock.calls.find(
      (call) => call[1]?.method === 'PUT' && String(call[0]).endsWith('/api/landing-words'),
    );
    expect(putCall).toBeTruthy();
    expect(JSON.parse(String(putCall?.[1]?.body))).toEqual({ text: '[H]\n玉佩光\n铜镜光\n[L]\n窗棂摇\n' });
  });

  it('落地分级词表空池 → 「闸门不判定」提示；H 判=L∪H 说明常驻', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const lw = url.endsWith('/api/landing-words');
        if (lw && init?.method === 'PUT') return jsonResponse({ saved: true, counts: { h: 0, l: 0 }, sections: ['H', 'L'] });
        if (lw) return jsonResponse({ text: '# 空\n[H]\n[L]\n', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
        if (url.endsWith('/api/settings/quality')) {
          return jsonResponse(
            init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
          );
        }
        if (init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: true });
        return jsonResponse(profilesResponse);
      }),
    );
    renderPage();

    await waitFor(() => expect(screen.getByText(/落地闸门不判定/)).toBeTruthy());
    expect(screen.getByText(/H 档命中=L 词∪H 词/)).toBeTruthy();
  });

  it('落地分级词表保存 400 → 服务端 error 文案进提示区', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const lw = url.endsWith('/api/landing-words');
        if (lw && init?.method === 'PUT') return jsonResponse({ error: '第 2 行节头格式非法（应为 [X] 形态，如 [H]/[L]/[调情]）' }, 400);
        if (lw) return jsonResponse({ text: '', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
        if (url.endsWith('/api/settings/quality')) {
          return jsonResponse(
            init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
          );
        }
        if (init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: true });
        return jsonResponse(profilesResponse);
      }),
    );
    renderPage();

    const ta = await waitFor(() => screen.getByLabelText('落地分级词表') as HTMLTextAreaElement);
    fireEvent.change(ta, { target: { value: '# 注\n[H\n甲\n' } });
    fireEvent.click(screen.getByRole('button', { name: '保存词表' }));

    await waitFor(() => expect(screen.getByText(/节头格式非法/)).toBeTruthy());
  });

  it('测试连接：POST /api/settings/test（草稿值），成功显示 连接成功（模型 …）', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/settings/test')) return jsonResponse({ ok: true, model: 'stub-model' });
      if (url.endsWith('/api/settings/quality')) {
        return jsonResponse(
          init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
        );
      }
      if (url.endsWith('/api/landing-words')) {
        return jsonResponse({ text: '', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
      }
      if (init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: true });
      return jsonResponse(profilesResponse);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.change(screen.getByLabelText('端点地址'), { target: { value: 'https://api.example.com/v1' } });
    fireEvent.change(screen.getByLabelText('模型名'), { target: { value: 'gpt-test' } });
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));

    await waitFor(() => expect(screen.getByText('连接成功（模型 stub-model）')).toBeTruthy());
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST');
    expect(postCall?.[0]).toBe('/api/settings/test');
    expect(JSON.parse(String(postCall?.[1]?.body))).toEqual({
      strataBaseUrl: 'https://api.example.com/v1',
      strataModel: 'gpt-test',
    });
  });

  it('测试连接失败 → 502 响应体 error 文案原样进错误区', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith('/api/settings/test')) {
          return jsonResponse({ error: '连接失败：anthropic http 404: {"error":"model not found"}' }, 502);
        }
        if (url.endsWith('/api/settings/quality')) {
          return jsonResponse(
            init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
          );
        }
        if (url.endsWith('/api/landing-words')) {
          return jsonResponse({ text: '', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
        }
        if (init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: true });
        return jsonResponse(profilesResponse);
      }),
    );
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.click(screen.getByRole('button', { name: '测试连接' }));

    await waitFor(() =>
      expect(screen.getByText(/连接失败：anthropic http 404/)).toBeTruthy(),
    );
  });
});

// L6-B → owner 12-07 反馈②：「重构开关（只读观测）」分区隐藏（对用户无法理解）——钉隐藏态+flags 端点零调用（原 16 项渲染验收锚随分区移除，git 史可复原）
describe('SettingsPage 重构开关分区（已隐藏，owner 12-07）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('重构开关分区不再渲染，且不再调用 /api/refactor/flags', async () => {
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/refactor/flags')) return jsonResponse({ flags: { l5Triage: true } });
      if (url.endsWith('/api/settings/quality')) {
        return jsonResponse(init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true });
      }
      if (url.endsWith('/api/landing-words')) {
        return jsonResponse({ text: '', counts: { h: 0, l: 0 }, sections: ['H', 'L'], path: 'x' });
      }
      if (init?.method === 'PUT') return jsonResponse({ saved: true, restartRequired: true });
      return jsonResponse(profilesResponse);
    });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    await waitFor(() => expect(screen.getAllByTestId('profile-row')).toHaveLength(2));
    expect(screen.queryByText('重构开关（只读观测）')).toBeNull();
    expect(screen.queryByText('l5Triage')).toBeNull();
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes('/api/refactor/flags'))).toHaveLength(0);
  });
});

// S1-D：profile 管理界面（CRUD/绑定/掩码/409/503 呈现）——测试全走 fetch stub，契约=S1-C Produces
describe('SettingsPage profile 管理面（S1-D）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  function stubFetchWithProfiles(over?: {
    profilesStatus?: number;
    deleteStatus?: number;
    rolesStatus?: number;
    models?: { status: number; body: unknown }; // S2-A：/api/profiles/:id/models 分路（缺省=supported:true 两模型）
    layerTest?: { status: number; body: unknown }; // S2-B：/api/profiles/:id/test 分路（缺省=两层 ok 数据）
    configVersion?: number; // S3-B：GET /api/profiles 的 configVersion 覆盖（缺省 3）
    runtimeConfig?: { serviceConfigVersion: number; workerConfigVersion: number | null }; // S3-B：GET /api/runtime-config 分路（缺省不 stub=状态区版本行不渲染）
  }) {
    return vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/settings/quality')) {
        return jsonResponse(
          init?.method === 'PUT' ? { saved: true, restartRequired: false } : { scoreThreshold: 8, isDefault: true },
        );
      }
      if (url.endsWith('/api/landing-words')) {
        return jsonResponse(
          init?.method === 'PUT'
            ? { saved: true, counts: { h: 1, l: 1 }, sections: ['H', 'L'] }
            : { text: '[H]\n玉佩光\n[L]\n窗棂摇\n', counts: { h: 1, l: 1 }, sections: ['H', 'L'], path: 'C:/users/lw.txt' },
        );
      }
      // S2-B 双层测试分路：须在通用 /api/profiles 分路之前
      if (url.includes('/api/profiles/') && url.endsWith('/test')) {
        const t = over?.layerTest;
        return t
          ? jsonResponse(t.body, t.status)
          : jsonResponse({ probe: { ok: true, detail: 'GET /models 200（2 个模型）' }, realTest: { ok: true, detail: 'chat ok：你好', latencyMs: 42 } });
      }
      // S2-A 模型发现分路：须在通用 /api/profiles 分路之前
      if (url.includes('/api/profiles/') && url.endsWith('/models')) {
        const m = over?.models;
        return m ? jsonResponse(m.body, m.status) : jsonResponse({ supported: true, models: ['model-a', 'model-b'] });
      }
      if (url.includes('/api/profiles')) {
        // S3-B（D-S3B-1）：POST/PUT 响应恒带 effective:'next_chapter'（对齐 server 四写端点实态，S3-A R1）
        if (init?.method === 'POST')
          return jsonResponse({ id: 'p-new', label: 'x', protocol: 'anthropic', baseUrl: '', model: '', hasKey: true, effective: 'next_chapter' }, 201);
        if (init?.method === 'PUT')
          return jsonResponse({ id: 'p1', label: 'Strata 主力', protocol: 'anthropic', baseUrl: 'https://api.example.com/v1', model: 'gpt-test', hasKey: true, effective: 'next_chapter' });
        if (init?.method === 'DELETE') {
          if (over?.deleteStatus === 409) return jsonResponse({ error: '该 profile 被角色绑定引用，请先解绑' }, 409);
          return jsonResponse({ ok: true });
        }
        return jsonResponse({ ...profilesResponse, ...(over?.configVersion != null ? { configVersion: over.configVersion } : {}) }, over?.profilesStatus ?? 200);
      }
      if (url.endsWith('/api/roles')) {
        if (over?.rolesStatus === 400) return jsonResponse({ error: '禁止同一本地运行时多模型分流：qc 槽与默认 profile 的 baseUrl 相同而 model 不同（Q3）' }, 400);
        return jsonResponse({ roles: profilesResponse.roles, configVersion: 4, effective: 'next_chapter' });
      }
      if (url.endsWith('/api/runtime-config') && over?.runtimeConfig) return jsonResponse(over.runtimeConfig);
      return jsonResponse(profilesResponse);
    });
  }

  it('新建：填表提交 → POST /api/profiles 请求体含 presetId/model/baseUrl、key 字段名为 keyRef', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.change(screen.getByLabelText('预设'), { target: { value: 'lm-studio' } });
    fireEvent.change(screen.getByLabelText('端点地址'), { target: { value: 'http://127.0.0.1:1234/api/v0' } });
    fireEvent.change(screen.getByLabelText('模型名'), { target: { value: 'qwen-local' } });
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'sk-new-key' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    // S3-B（D-S3B-1 同步改写）：stub 响应恒带 effective → 新 toast 文案
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v/)).toBeTruthy());
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST' && String(call[0]).endsWith('/api/profiles'));
    expect(postCall).toBeTruthy();
    const body = JSON.parse(String(postCall?.[1]?.body));
    expect(body.presetId).toBe('lm-studio');
    expect(body.model).toBe('qwen-local');
    expect(body.baseUrl).toBe('http://127.0.0.1:1234/api/v0');
    expect(body.keyRef).toBe('sk-new-key');
    // 界面任何位置不回显已存 key 明文
    expect(screen.queryByText('sk-new-key')).toBeNull();
  });

  it('新建表单含「取消」按钮 → 点击关闭表单（owner 12-07 反馈①：新建后无取消出口）', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    expect(screen.getByRole('button', { name: '保存' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: '保存' })).toBeNull());
    expect(screen.queryByLabelText('API Key')).toBeNull();
  });

  it('编辑表单「取消」同样关闭（退出不必保存）', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: '保存' })).toBeNull());
  });

  it('编辑留空 key → PUT 请求体无 keyRef 键（只写语义钉死）', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    // S3-B（D-S3B-1 同步改写）：stub 响应恒带 effective → 新 toast 文案
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v/)).toBeTruthy());
    const putCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'PUT' && String(call[0]).endsWith('/api/profiles/p1'));
    expect(putCall).toBeTruthy();
    expect(Object.keys(JSON.parse(String(putCall?.[1]?.body)))).not.toContain('keyRef');
  });

  it('删除被引用 → stub 409 → toast 文本含「被角色绑定引用」', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles({ deleteStatus: 409 }));
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '删除' }))[0]);
    await waitFor(() => expect(screen.getByText(/被角色绑定引用/)).toBeTruthy());
  });

  it('Q3 违规 400 → 错误行渲染服务端 error 原文（含「禁止同一本地运行时多模型分流」）', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles({ rolesStatus: 400 }));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: '保存绑定' }));
    await waitFor(() => expect(screen.getByText(/禁止同一本地运行时多模型分流/)).toBeTruthy());
  });

  it('绑定区：qc 覆盖第二 profile → PUT /api/roles 请求体 overrides.qc.profileId 正确', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.change(await screen.findByLabelText('qc 覆盖 profile'), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: '保存绑定' }));

    // S3-B（D-S3B-1 同步改写）：PUT roles 响应恒带 effective → 新 toast 文案（configVersion 4）
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v4）/)).toBeTruthy());
    const putCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'PUT' && String(call[0]).endsWith('/api/roles'));
    expect(putCall).toBeTruthy();
    const body = JSON.parse(String(putCall?.[1]?.body));
    expect(body.defaultProfileId).toBe('p1');
    expect(body.overrides.qc.profileId).toBe('p2');
  });

  it('S4-P：openai 协议可选（S4 启用，disabled 与「未实现」提示移除）', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    const opt = screen.getByRole('option', { name: 'openai' }) as HTMLOptionElement;
    expect(opt.disabled).toBe(false);
    expect(screen.queryByText('未实现，S4 排期')).toBeNull();
  });

  it('新建选 lm-studio 预设 → label 输入预填「LM Studio」，提交 body 含 label', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.change(screen.getByLabelText('预设'), { target: { value: 'lm-studio' } });
    expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('LM Studio');
    fireEvent.change(screen.getByLabelText('模型名'), { target: { value: 'qwen-local' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    // S3-B（D-S3B-1 同步改写）：stub 响应恒带 effective → 新 toast 文案
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v/)).toBeTruthy());
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST' && String(call[0]).endsWith('/api/profiles'));
    expect(JSON.parse(String(postCall?.[1]?.body)).label).toBe('LM Studio');
  });

  it('手动改 label 为自定义值 → 提交 body 反映修改值（预设切换不再覆盖手动值）', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.change(screen.getByLabelText('预设'), { target: { value: 'lm-studio' } });
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '我的本地模型' } });
    fireEvent.change(screen.getByLabelText('模型名'), { target: { value: 'qwen-local' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    // S3-B（D-S3B-1 同步改写）：stub 响应恒带 effective → 新 toast 文案
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v/)).toBeTruthy());
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST' && String(call[0]).endsWith('/api/profiles'));
    expect(JSON.parse(String(postCall?.[1]?.body)).label).toBe('我的本地模型');
  });

  it('S4-P：预设下拉含四行 OpenAI 预设；选 deepseek → baseUrl 回填 https://api.deepseek.com、protocol 回填 openai', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    const presetSelect = screen.getByLabelText('预设') as HTMLSelectElement;
    for (const id of ['deepseek', 'ollama', 'siliconflow', 'openai-compatible']) {
      expect(Array.from(presetSelect.options).some((o) => o.value === id), `下拉缺 ${id}`).toBe(true);
    }
    fireEvent.change(presetSelect, { target: { value: 'deepseek' } });
    expect((screen.getByLabelText('端点地址') as HTMLInputElement).value).toBe('https://api.deepseek.com');
    expect((screen.getByLabelText('协议') as HTMLSelectElement).value).toBe('openai');
  });

  it('列表行 label 列非空渲染（两行各有 label 文本）', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    const rows = await waitFor(() => {
      const els = screen.getAllByTestId('profile-row');
      expect(els).toHaveLength(2);
      return els;
    });
    for (const row of rows) {
      const label = row.querySelector('span')?.textContent ?? '';
      expect(label.trim().length).toBeGreaterThan(0);
    }
    expect(within(rows[0]).getByText('Strata 主力')).toBeTruthy();
    expect(within(rows[1]).getByText('LM Studio')).toBeTruthy();
  });

  it('新建未触预设未填名称 → 提交 body label 回落当前预设 label（custom→「自定义」，空 label 路径杜绝）', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    fireEvent.change(screen.getByLabelText('模型名'), { target: { value: 'm1' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    // S3-B（D-S3B-1 同步改写）：stub 响应恒带 effective → 新 toast 文案
    await waitFor(() => expect(screen.getByText(/已保存，下一章开始生效（配置版本 v/)).toBeTruthy());
    const postCall = fetchMock.mock.calls.find((call) => call[1]?.method === 'POST' && String(call[0]).endsWith('/api/profiles'));
    expect(JSON.parse(String(postCall?.[1]?.body)).label).toBe('自定义');
  });

  it('渲染：GET /api/profiles stub 两 profile → 列表两行，key 列显示 hasKey 徽标而非明文', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    const rows = await waitFor(() => {
      const els = screen.getAllByTestId('profile-row');
      expect(els).toHaveLength(2);
      return els;
    });
    expect(within(rows[0]).getByText('Strata 主力')).toBeTruthy();
    expect(within(rows[1]).getByText('LM Studio')).toBeTruthy();
    // hasKey 徽标语义：有 key=「key 已保存」徽标，无 key=「key 未保存」；界面零 key 明文回显
    expect(within(rows[0]).getByText('key 已保存')).toBeTruthy();
    expect(within(rows[1]).getByText('key 未保存')).toBeTruthy();
    fireEvent.click(screen.getByText('新建 profile'));
    const keyInput = screen.getByLabelText('API Key') as HTMLInputElement;
    expect(keyInput.type).toBe('password');
    expect(keyInput.value).toBe('');
  });

  // S2-A 模型发现（用例8）：编辑态获取模型列表——不支持分支→行内提示回退手填
  it('S2-A 用例8：编辑态点获取模型列表 stub supported:false → 行内提示「该端点不支持模型发现，请手动填写」，model 仍为手填 input', async () => {
    const fetchMock = stubFetchWithProfiles({ models: { status: 200, body: { supported: false, models: [] } } });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '获取模型列表' }));

    expect(await screen.findByText('该端点不支持模型发现，请手动填写')).toBeTruthy();
    const modelInput = screen.getByLabelText('模型名');
    expect(modelInput.tagName).toBe('INPUT'); // 手填保留
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/profiles/p1/models'));
    expect(call).toBeTruthy();
  });

  // S2-A（用例8补，净增）：成功分支→model 字段变下拉且默认选中首项
  it('S2-A 用例8补：编辑态获取模型列表成功 → model 字段变下拉（options=列表）', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '获取模型列表' }));

    await waitFor(() => expect(screen.getByLabelText('模型名').tagName).toBe('SELECT'));
    const select = screen.getByLabelText('模型名') as HTMLSelectElement;
    const options = Array.from(select.options).map((o) => o.value);
    expect(options).toEqual(['model-a', 'model-b']);
    expect(select.value).toBe('model-a');
  });

  // S2-A（用例9，D7''）：新建态按钮不可用+提示在场
  it('S2-A 用例9：新建态「获取模型列表」按钮 disabled 且提示「保存 profile 后可编辑获取模型列表」在场', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    const btn = screen.getByRole('button', { name: '获取模型列表' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('保存 profile 后可编辑获取模型列表')).toBeTruthy();
  });

  // S2-A（补，净增）：编辑态获取失败（502）→ formError 显示服务端 error 原文
  it('S2-A 补：编辑态获取模型列表 502 → formError 显示服务端 error 原文', async () => {
    const fetchMock = stubFetchWithProfiles({ models: { status: 502, body: { error: 'anthropic http 502' } } });
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '获取模型列表' }));

    expect(await screen.findByText(/anthropic http 502/)).toBeTruthy();
  });

  // S2-B（用例9）：编辑态双层测试 stub 200 两层 ok → 探活/真测两行（ok 徽标 + detail + 延迟）渲染，请求打 /api/profiles/p1/test
  it('S2-B 用例9：编辑态测试 Profile 连接成功 → 探活/真测两行 ok 徽标+detail+延迟渲染', async () => {
    const fetchMock = stubFetchWithProfiles();
    vi.stubGlobal('fetch', fetchMock);
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '测试 Profile 连接' }));

    const probeBadge = await screen.findByText('探活');
    expect(probeBadge.className).toContain('text-ok');
    expect(screen.getByText('GET /models 200（2 个模型）')).toBeTruthy();
    expect(screen.getByText('真测').className).toContain('text-ok');
    expect(screen.getByText(/chat ok：你好（延迟 42ms）/)).toBeTruthy();
    const call = fetchMock.mock.calls.find((c) => String(c[0]).endsWith('/api/profiles/p1/test') && c[1]?.method === 'POST');
    expect(call).toBeTruthy();
    expect(String(call?.[1]?.body)).toBe('{}');
  });

  // S2-B（用例9 补，净增）：真测失败层 → danger 徽标（探活仍 ok）
  it('S2-B 用例9 补：真测失败层 → danger 徽标渲染失败 detail', async () => {
    vi.stubGlobal(
      'fetch',
      stubFetchWithProfiles({
        layerTest: {
          status: 200,
          body: {
            probe: { ok: true, detail: 'GET /models 200（1 个模型）' },
            realTest: { ok: false, detail: 'anthropic http 401: unauthorized', latencyMs: 17 },
          },
        },
      }),
    );
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '测试 Profile 连接' }));

    expect(await screen.findByText(/anthropic http 401/)).toBeTruthy();
    expect(screen.getByText('探活').className).toContain('text-ok');
    expect(screen.getByText('真测').className).toContain('text-danger');
  });

  // S2-B（用例10，D2B）：新建态「测试 Profile 连接」按钮 disabled
  it('S2-B 用例10：新建态「测试 Profile 连接」按钮 disabled 且提示在场', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles());
    renderPage();

    fireEvent.click(await screen.findByText('新建 profile'));
    const btn = screen.getByRole('button', { name: '测试 Profile 连接' }) as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    expect(screen.getByText('保存 profile 后可测试 Profile 连接')).toBeTruthy();
  });

  // S3-B（计划用例1，D-S3B-1/2）：保存响应 effective==='next_chapter' → 新 toast 文案（含「下一章开始生效」与「v2」）
  it('S3-B 用例1：保存响应 effective===next_chapter → toast 含「下一章开始生效」与「v2」', async () => {
      vi.stubGlobal(
      'fetch',
      stubFetchWithProfiles({ configVersion: 2, runtimeConfig: { serviceConfigVersion: 2, workerConfigVersion: null } }),
    );
    renderPage();

    fireEvent.click((await screen.findAllByRole('button', { name: '编辑' }))[0]);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(screen.getByText(/下一章开始生效/)).toBeTruthy());
    expect(screen.getByText(/已保存，下一章开始生效（配置版本 v2）/)).toBeTruthy();
  });

  // S3-B（计划用例2）：两进程版本一致（3/3）→ 渲染「服务 v3 · worker v3」且无徽标
  it('S3-B 用例2：runtime-config stub 3/3 → 渲染「服务 v3 · worker v3」无徽标', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles({ runtimeConfig: { serviceConfigVersion: 3, workerConfigVersion: 3 } }));
    renderPage();

    expect(await screen.findByText(/服务 v3 · worker v3/)).toBeTruthy();
    expect(screen.queryByText('两进程版本不一致，等待下一章边界对齐')).toBeNull();
  });

  // S3-B（计划用例3）：两值不等（3/2）→ 黄色徽标「两进程版本不一致，等待下一章边界对齐」
  it('S3-B 用例3：runtime-config stub 3/2 → 徽标「两进程版本不一致，等待下一章边界对齐」', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles({ runtimeConfig: { serviceConfigVersion: 3, workerConfigVersion: 2 } }));
    renderPage();

    expect(await screen.findByText(/服务 v3 · worker v2/)).toBeTruthy();
    const badge = await screen.findByText('两进程版本不一致，等待下一章边界对齐');
    expect(badge.className).toContain('text-warn');
  });

  // S3-B（主审补，D-S3B-3）：workerConfigVersion=null → 「worker v—」渲染且无徽标
  it('S3-B 用例4：runtime-config stub worker null → 「worker v—」渲染且无徽标', async () => {
    vi.stubGlobal('fetch', stubFetchWithProfiles({ runtimeConfig: { serviceConfigVersion: 3, workerConfigVersion: null } }));
    renderPage();

    expect(await screen.findByText(/服务 v3 · worker v—/)).toBeTruthy();
    expect(screen.queryByText('两进程版本不一致，等待下一章边界对齐')).toBeNull();
  });
});

// —— B2-03：key 需重输徽标（keyUnavailable 跨机降级 UX；自足 stub，既有例零改动只增）——
describe('SettingsPage profile key 需重输徽标（B2-03）', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  /** 自足 stub：只钉 GET /api/profiles 行形状（keyUnavailable 三态）；其余端点沿文件级 stub catch-all 语义。 */
  function stubWithKeyRows(rows: Record<string, unknown>[]) {
    const fallback = {
      profiles: rows,
      roles: { defaultProfileId: (rows[0] as { id?: string } | undefined)?.id ?? '' },
      configVersion: 3,
      configPath: 'C:/inkforge/providers.json',
    };
    return vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith('/api/settings/quality')) return jsonResponse({ scoreThreshold: 8, isDefault: true });
      if (url.endsWith('/api/landing-words'))
        return jsonResponse({ text: '[H]\n玉佩光\n[L]\n窗棂摇\n', counts: { h: 1, l: 1 }, sections: ['H', 'L'], path: 'C:/users/lw.txt' });
      const profiles = url.includes('/api/profiles') || url.endsWith('/api/roles');
      if (profiles && init?.method === 'POST') return jsonResponse({ id: 'p-new', label: 'x', protocol: 'anthropic', baseUrl: '', model: '', hasKey: true }, 201);
      if (profiles && init?.method === 'PUT') return jsonResponse({ id: 'p1', label: 'x', protocol: 'anthropic', baseUrl: '', model: '', hasKey: true });
      if (profiles && init?.method === 'DELETE') return jsonResponse({ ok: true });
      return jsonResponse(fallback);
    });
  }

  it('keyUnavailable 行 → warn 徽标「key 需重输」+ title=reason；优先于 hasKey；正常行不受影响', async () => {
    vi.stubGlobal(
      'fetch',
      stubWithKeyRows([
        { id: 'p_dead', label: '死机档', protocol: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'm-dead', hasKey: false, keyUnavailable: true, keyUnavailableReason: '加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key' },
        { id: 'p_ghost', label: '幽灵优先', protocol: 'openai', baseUrl: 'http://127.0.0.1:8/v1', model: 'm-ghost', hasKey: true, keyUnavailable: true, keyUnavailableReason: 'DPAPI 不可达（系统层），请重启应用或联系支持' },
        { id: 'p_ok', label: '正常行', protocol: 'anthropic', baseUrl: 'https://api.example.com/v1', model: 'gpt-test', hasKey: true },
      ]),
    );
    renderPage();

    // keyUnavailable 优先于 hasKey：p_ghost 虽 hasKey:true 仍「key 需重输」
    const badges = await screen.findAllByText('key 需重输');
    expect(badges).toHaveLength(2);
    // warn 徽标（沿 S3-B 用例 3 同口径：text-warn 类）
    expect(badges[0]!.className).toContain('text-warn');
    // 正常行不受影响：「key 已保存」在位
    expect(screen.getByText('key 已保存')).toBeTruthy();
    // title=reason（tooltip 承载 R8 文案）
    expect(screen.getByTitle('加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key')).toBeTruthy();
    expect(screen.getByTitle('DPAPI 不可达（系统层），请重启应用或联系支持')).toBeTruthy();
  });

  it('keyUnavailable 无 reason → title=兜底文案「换机或换用户后加密密钥不可解，请重新输入」', async () => {
    vi.stubGlobal(
      'fetch',
      stubWithKeyRows([
        { id: 'p_noreason', label: '无因行', protocol: 'openai', baseUrl: 'http://127.0.0.1:7/v1', model: 'm-nr', hasKey: false, keyUnavailable: true },
      ]),
    );
    renderPage();

    const badge = await screen.findByText('key 需重输');
    expect(badge.className).toContain('text-warn');
    expect(screen.getByTitle('换机或换用户后加密密钥不可解，请重新输入')).toBeTruthy();
  });
});
