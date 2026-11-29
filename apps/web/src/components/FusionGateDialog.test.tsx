import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import FusionGateDialog from './FusionGateDialog';
import { STALE_GATE_MESSAGE } from '../fusionGate';
import type { FusionGateConfirmBody, FusionGateReportDto, FusionTensionDto } from '@inkforge/shared';

/** Task-05 钉值夹具：A 类两行（可剥 strip / 不可剥）+ 绑定快照 + 三 planner 行 + fewshot + 档案名映射。 */
const report: FusionGateReportDto = {
  action: 'show',
  fingerprint: 'fp-test',
  aClass: [
    {
      heading: '文风节',
      verdict: 'fully-carried',
      preset: 'strip',
      removable: true,
      strippableLines: ['油腻台词'],
      residualLines: [],
    },
    {
      heading: '硬约束',
      verdict: 'not-carried',
      preset: 'keep',
      removable: false,
      strippableLines: [],
      residualLines: [],
    },
  ],
  previewDescription: '剥后世界观文本',
  headWindowWarn: false,
  hasArchive: true,
  binding: {
    styleBinding: { primaryProfileId: 'sp1', auxProfileIds: ['sp2'], dimsSource: { 结构与节奏: 'sp1', 尺度: 'sp1' } },
    styleFewshotOn: true,
    snapshotPresent: true,
    plotProfileId: 'pp1',
    spectrumProfileId: null,
    imitationProfileId: 'ip1',
    profileNames: { sp1: '示例主档案', sp2: '示例辅档案', pp1: '示例剧情档案', ip1: '示例仿写档案' },
  },
};

const tension: FusionTensionDto = {
  degraded: false,
  rows: [
    { entry: '尺度冲突', mdSide: '尺度直白', profileSide: '尺度含蓄', nature: '拉扯', suggestion: '偏向档案', lever: 'dim', dim: '尺度' },
    // 占比行随 weights 退役归 none（DEC-2026-1129-01④）：行保留呈现冲突，无把手
    { entry: '配比冲突', mdSide: '主线偏多', profileSide: '辅线偏多', nature: '拉扯', suggestion: '偏向档案', lever: 'none' },
    { entry: '孤例', mdSide: '去油腻', profileSide: '露骨密度', nature: '缺口', suggestion: '偏向 MD', lever: 'none' },
  ],
};

function renderDialog(overrides: Partial<ComponentProps<typeof FusionGateDialog>> = {}) {
  const onConfirm = vi.fn<(body: FusionGateConfirmBody) => void>();
  const onCancel = vi.fn<() => void>();
  const result = render(
    <FusionGateDialog
      report={report}
      tension={tension}
      analyzing={false}
      busy={false}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...overrides}
    />,
  );
  return { ...result, onConfirm, onCancel };
}

afterEach(() => {
  cleanup();
});

describe('FusionGateDialog（Task-05 门组件）', () => {
  it('show 报告 → 三段行渲染钉值（A 类预设勾选态/planner 附注文案/fewshot 只读无控件）', () => {
    const { container } = renderDialog();

    // A 类：preset=strip 且可剥 → 移除片段控件预置勾选
    expect((screen.getByLabelText('移除片段：文风节') as HTMLInputElement).checked).toBe(true);
    // planner 三行附注文案钉值
    expect(screen.getByText('这里只决定"写大纲"时参考什么；成文风格由上面的文风配方决定，正文写法仍以大纲卡为准。')).toBeTruthy();
    // planner 行只给作为参考/不作为参考（radio），无剥 MD 假选项
    expect(screen.getByLabelText('剧情档案：作为参考')).toBeTruthy();
    expect(screen.getByLabelText('剧情档案：不作为参考')).toBeTruthy();
    // fewshot 只读展示：文案在场且无对应输入控件
    expect(screen.getByText(/文风示例注入：开（这里只能看/)).toBeTruthy();
    expect(screen.queryByLabelText(/文风示例注入/)).toBeNull();
    // 逐段自由取舍指引在场（张力 none 行也带同款面板指路 → 改多处匹配）
    expect(screen.getAllByText(/世界观与剧情大纲/).length).toBeGreaterThan(0);
    // 底部 checkbox aria-label 钉值
    expect(screen.getByLabelText('以后生成前不再弹这个确认（参考资料一有变动还会再提醒）')).toBeTruthy();
    // 张力行只读展示
    expect(screen.getByText(/去油腻/)).toBeTruthy();
    expect(container.querySelector('[role="dialog"]')).toBeTruthy();
  });

  it('tension.degraded=true → 横幅「这次没有做正文与档案的冲突对照（不影响生成）」；analyzing → 加载位', () => {
    renderDialog({ tension: { rows: [], degraded: true, degradeReason: 'timeout' }, analyzing: false });
    expect(screen.getByText('这次没有做正文与档案的冲突对照（不影响生成）')).toBeTruthy();

    cleanup();
    renderDialog({ analyzing: true });
    expect(screen.getByText(/正在对照正文与档案/)).toBeTruthy();
  });

  it('error → 门内 role=alert 错误行渲染，确认按钮仍在（主审直修③：失败保持打开可重试）', () => {
    renderDialog({ error: 'profile not found: p-x' });
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText(/保存失败：/)).toBeTruthy();
    expect(screen.getByText(/profile not found: p-x/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认并开始生成' })).toBeTruthy();
  });

  it('勾「不再提示」+确认 → onConfirm body 钉 { suppress: true, ...裁决 }', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('以后生成前不再弹这个确认（参考资料一有变动还会再提醒）'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    const body = onConfirm.mock.calls[0][0];
    expect(body.suppress).toBe(true);
    // A 类可剥行预置 strip → description 唯一来源 = report.previewDescription
    expect(body.description).toBe('剥后世界观文本');
    // planner 三键 string|null 按快照落
    expect(body.plotProfileId).toBe('pp1');
    expect(body.spectrumProfileId).toBeNull();
    expect(body.imitationProfileId).toBe('ip1');
    expect(body.fingerprint).toBe('fp-test');
  });

  it('不可剥行（removable=false）→ 移除片段控件禁用', () => {
    renderDialog();
    const el = screen.getByLabelText('移除片段：硬约束') as HTMLInputElement;
    expect(el.disabled).toBe(true);
  });

  it('取消 → onConfirm 未调用（取消零写）', () => {
    const { onConfirm, onCancel } = renderDialog();
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('把可剥行改回「保持」→ 不传 description 键（不启剥）', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('移除片段：文风节'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    const body = onConfirm.mock.calls[0][0];
    expect('description' in body).toBe(false);
  });

  it('档案名替代 UUID：主辅名行/均分说明/维度 select 均显示档案名且 title=完整 id', () => {
    const { container } = renderDialog();
    expect(container.textContent).toContain('主参考《示例主档案》＋辅助《示例辅档案》');
    // 主审直修⑤（Spec 半做）：《名》要 title=完整 id（卡 B Produces 钉死）；占比滑条随退役删除后仅名行携带
    expect(screen.getAllByTitle('sp1').length).toBeGreaterThanOrEqual(1);
    // 比例区随 weights 退役删除（DEC-2026-1129-01④）：均分说明在场、无占比滑条
    expect(container.textContent).toContain('各档案占比恒按绑定档案数均分');
    expect(screen.queryByLabelText(/占比：/)).toBeNull();
    expect(screen.queryByLabelText('文风调整：调整各档案占比')).toBeNull();

    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    expect(screen.getByLabelText('跟随：结构与节奏')).toBeTruthy();
    const select = screen.getByLabelText('跟随：结构与节奏') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      '示例主档案',
      '示例辅档案',
      '共存（各档案拼接）',
      '不采用档案风格（按正文走）',
    ]);
  });

  it('legacySplits 在场：六组逐维 label + 旧结构分裂灰字 + 哨兵项共存', () => {
    const dimsSource = {
      语言与描写: 'sp1',
      特色词汇: 'sp1',
      结构与节奏: 'sp1',
      情感基调: 'sp1',
      尺度: 'sp1',
      叙述方式: 'sp1',
    };
    renderDialog({
      report: {
        ...report,
        binding: {
          ...report.binding,
          styleBinding: {
            ...report.binding.styleBinding!,
            dimsSource,
            legacySplits: { 叙述方式: '旧结构里这一组原本分开跟随档案（写作特点/视角），重蒸该档案后可再分开' },
          },
        },
      },
    });
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    for (const dim of ['语言与描写', '特色词汇', '结构与节奏', '情感基调', '尺度', '叙述方式']) {
      expect(screen.getByLabelText(`跟随：${dim}`)).toBeTruthy();
    }
    expect(screen.getByText(/重蒸该档案后可再分开/)).toBeTruthy();
    // 哨兵项与六组共存（TL-4 口径）
    const select = screen.getByLabelText('跟随：语言与描写') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
      '示例主档案',
      '示例辅档案',
      '共存（各档案拼接）',
      '不采用档案风格（按正文走）',
    ]);
  });

  it('profileNames 缺失 → 回落 id 前 8 位灰字', () => {
    const { container } = renderDialog({ report: { ...report, binding: { ...report.binding, profileNames: {} } } });
    expect(container.textContent).toContain('主参考《sp1》＋辅助《sp2》');
    const els = screen.getAllByTitle('sp1');
    expect(els.some((el) => el.textContent === '《sp1》' && el.className.includes('text-muted'))).toBe(true);
  });

  it('未绑定行 radio 禁用', () => {
    renderDialog({ report: { ...report, binding: { ...report.binding, spectrumProfileId: null } } });
    expect(screen.getByText('未绑定光谱档案')).toBeTruthy();
    expect((screen.getByLabelText('光谱档案：作为参考') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('光谱档案：不作为参考') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByLabelText('剧情档案：作为参考') as HTMLInputElement).disabled).toBe(false);
    expect((screen.getByLabelText('仿写档案：作为参考') as HTMLInputElement).disabled).toBe(false);
  });

  it('二选：无剥 MD 假选项、无占比调整项；选 dims → styleBinding 三键提交', () => {
    const { onConfirm } = renderDialog({ report: { ...report, aClass: [] } });
    expect(screen.queryByText('剥 MD 文本')).toBeNull();
    expect(screen.getByLabelText('文风调整：保持现状')).toBeTruthy();
    expect(screen.getByLabelText('文风调整：逐维度选跟随哪本档案')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    const body = onConfirm.mock.calls[0][0];
    expect('description' in body).toBe(false);
    expect(Object.keys(body.styleBinding!).sort()).toEqual(['auxProfileIds', 'dimsSource', 'primaryProfileId']);
    expect(body.fingerprint).toBe('fp-test');
  });

  it('409 stale 文案整句替换，无前缀', () => {
    renderDialog({ error: STALE_GATE_MESSAGE });
    expect(screen.getByText('这本书的参考资料刚在别处被改动，本次确认的内容已经过期。请点取消，再重新点生成，门会刷新。')).toBeTruthy();
    expect(screen.queryByText(/保存失败：/)).toBeNull();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByRole('button', { name: '确认并开始生成' })).toBeTruthy();
  });

  it('planner 行显示《名》', () => {
    renderDialog();
    expect(screen.getByText('《示例剧情档案》')).toBeTruthy();
    expect(screen.getByText('《示例仿写档案》')).toBeTruthy();
    expect(screen.getByText('未绑定光谱档案')).toBeTruthy();
  });

  // ===== 主审直修（卡 FG-B 验收期四处小缺陷，先红后绿）=====

  it('主审直修①：无辅档时不出现悬空的「＋辅助」', () => {
    const { container } = renderDialog({
      report: {
        ...report,
        binding: { ...report.binding, styleBinding: { primaryProfileId: 'sp1', auxProfileIds: [], dimsSource: {} } },
      },
    });
    expect(container.textContent).toContain('主参考《示例主档案》');
    expect(container.textContent).not.toContain('＋辅助');
  });

  it('主审直修③：张力区块标题与行侧标签一并白话（原「张力对照/MD 侧/档案侧」）', () => {
    renderDialog();
    expect(screen.getByText('正文与档案的冲突对照')).toBeTruthy();
    expect(screen.getByText(/正文里：去油腻/)).toBeTruthy();
    expect(screen.getByText(/档案里：露骨密度/)).toBeTruthy();
    expect(screen.queryByText(/MD 侧/)).toBeNull();
    expect(screen.queryByText(/^张力对照$/)).toBeNull();
  });

  it('主审直修④：文首窗口提示白话（原「不参与剥节」）', () => {
    renderDialog({ report: { ...report, headWindowWarn: true } });
    expect(screen.getByText('正文开头若干行受保护，勾选移除也不会动它们，请留意。')).toBeTruthy();
    expect(screen.queryByText(/剥节/)).toBeNull();
  });

  // ===== TL-4：张力行把手（dim 行二选；占比行随 weights 退役归 none，DEC-2026-1129-01④）=====

  const allNoneTension: FusionTensionDto = {
    degraded: false,
    rows: [
      { entry: '孤例甲', mdSide: '甲正文', profileSide: '甲档案', nature: '缺口', suggestion: '无', lever: 'none' },
      { entry: '孤例乙', mdSide: '乙正文', profileSide: '乙档案', nature: '缺口', suggestion: '无', lever: 'none' },
    ],
  };

  it('C2a dim 行「偏正文」→ dimsSource[dim]=__none__，配方区 styleChoice 仍保持现状', () => {
    const { onConfirm } = renderDialog();
    const radio = screen.getByLabelText('冲突裁决：尺度冲突：偏正文') as HTMLInputElement;
    fireEvent.click(radio);
    expect(radio.checked).toBe(true);
    expect((screen.getByLabelText('文风调整：保持现状') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    expect(onConfirm.mock.calls[0][0].styleBinding?.dimsSource['尺度']).toBe('__none__');
  });

  it('C2b dim 行「偏档案」→ 下拉默认主档 id，改名后写 dimsSource', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏档案'));
    const select = screen.getByLabelText('冲突档案：尺度冲突') as HTMLSelectElement;
    expect(select.value).toBe('sp1');
    fireEvent.change(select, { target: { value: 'sp2' } });
    // 行写入非快照值 → 与配方区共用 dimsSource，核对提交体
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    expect(onConfirm.mock.calls[0][0].styleBinding?.dimsSource['尺度']).toBe('sp2');
  });

  it('C2c dim 行「偏正文」后再点「不动」→ 还原施加前值（sp1）', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏正文'));
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：不动'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    // 差异归零 → 不带 styleBinding（服务端沿用快照）
    expect('styleBinding' in onConfirm.mock.calls[0][0]).toBe(false);

    cleanup();
    const r2 = renderDialog();
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏正文'));
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：不动'));
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    expect(r2.onConfirm.mock.calls[0][0].styleBinding?.dimsSource['尺度']).toBe('sp1');
  });

  it('C2d 占比行归 none（weights 退役）：无三选控件、无 profileId 泄漏、门外指引灰字（DEC-2026-1129-01④）', () => {
    renderDialog();
    expect(screen.queryByLabelText('冲突裁决：配比冲突：不动')).toBeNull();
    expect(screen.queryByLabelText('冲突裁决：配比冲突：偏正文')).toBeNull();
    expect(screen.queryByLabelText('冲突裁决：配比冲突：偏档案')).toBeNull();
    // 行照常呈现冲突两侧与建议
    expect(screen.getByText(/正文里：主线偏多/)).toBeTruthy();
    expect(screen.getByText(/档案里：辅线偏多/)).toBeTruthy();
    // none 行统一门外指引
    expect(screen.getAllByText(/这条门里没有对应旋钮/).length).toBeGreaterThanOrEqual(2);
  });

  it('P-1 无绑定书 + dim 行 → 按 none 类渲染（无从组 styleBinding 即无把手）', () => {
    renderDialog({
      report: { ...report, binding: { ...report.binding, styleBinding: null } },
    });
    expect(screen.queryByLabelText('冲突裁决：尺度冲突：偏正文')).toBeNull();
    expect(screen.queryByLabelText('冲突裁决：尺度冲突：偏档案')).toBeNull();
    expect(screen.getAllByText(/这条门里没有对应旋钮/).length).toBe(3); // 三行全 none 类
  });

  it('无绑定书文风配方区：未绑定文案 + 无二选 radio + fewshot 照常只读', () => {
    renderDialog({
      report: { ...report, binding: { ...report.binding, styleBinding: null } },
    });
    expect(screen.getByText('这本书还没绑定文风档案，生成时不会参考文风档案。')).toBeTruthy();
    expect(screen.queryByLabelText('文风调整：保持现状')).toBeNull();
    expect(screen.queryByLabelText('文风调整：逐维度选跟随哪本档案')).toBeNull();
    expect(screen.getByText(/文风示例注入：开/)).toBeTruthy();
  });

  it('dim 行偏正文后再切偏档案 → __none__ 被覆盖写（先写哨兵再写档案 id，中间态不残留）', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏正文'));
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏档案'));
    // 偏档案默认写主档（=快照值，差异归零）；改选 sp2 使最终态可观测
    const select = screen.getByLabelText('冲突档案：尺度冲突') as HTMLSelectElement;
    fireEvent.change(select, { target: { value: 'sp2' } });
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    expect(onConfirm.mock.calls[0][0].styleBinding?.dimsSource['尺度']).toBe('sp2');
    expect(onConfirm.mock.calls[0][0].styleBinding?.dimsSource['结构与节奏']).toBe('sp1'); // 其余维不受牵连
  });

  it('busy 时张力行三选与二选 radio 全禁用', () => {
    renderDialog({ busy: true });
    for (const label of ['不动', '偏正文', '偏档案']) {
      expect((screen.getByLabelText(`冲突裁决：尺度冲突：${label}`) as HTMLInputElement).disabled).toBe(true);
    }
    expect((screen.getByLabelText('文风调整：保持现状') as HTMLInputElement).disabled).toBe(true);
  });

  it('C2g none 行无控件 + 门外指引灰字', () => {
    renderDialog();
    expect(screen.queryByLabelText('冲突裁决：孤例：不动')).toBeNull();
    // 占比行归 none 后两行（孤例+配比冲突）均带同款指引
    expect(screen.getAllByText(/这条门里没有对应旋钮：要去顶部导航「蒸馏」页的「风格档案」区改档案/).length).toBe(2);
  });

  it('C2h 汇总行两态：仅 dim 行计 M（占比/孤例均 none）', () => {
    renderDialog();
    expect(screen.getByText('本次 3 条冲突里，1 条可以在门里直接裁决。')).toBeTruthy();
    cleanup();
    renderDialog({ tension: allNoneTension });
    expect(screen.getByText('本次 2 条冲突都只能在门外解决（改文风档案或改正文）。')).toBeTruthy();
  });

  it('C2i 常驻说明行在场（永久 + 风格档案面板指路）', () => {
    const { container } = renderDialog();
    expect(screen.getByText(/选「偏正文」=该维度以后不再采用档案风格/)).toBeTruthy();
    expect(container.textContent).toContain('永久');
    expect(container.textContent).toContain('书详情页「风格」节的「风格档案」面板');
  });

  it('C2j 仅张力行改动 → styleBinding 恰三键（无 weights 键，DEC-2026-1129-01④）', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('冲突裁决：尺度冲突：偏正文'));
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    const body = onConfirm.mock.calls[0][0];
    const sb = body.styleBinding!;
    expect(Object.keys(sb).sort()).toEqual(['auxProfileIds', 'dimsSource', 'primaryProfileId']);
    expect('weights' in sb).toBe(false);
    expect(sb.dimsSource['尺度']).toBe('__none__');
    expect(body.fingerprint).toBe('fp-test');
  });

  // ===== 共存选项回填（DEC-2026-1129-02）：门内逐维度下拉与书详情高级设置同口径 =====

  it('共存选项 1：门内逐维度下拉出现「共存」选项 + 白话提示行（≥2 绑定档案）', () => {
    renderDialog();
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    const select = screen.getByLabelText('跟随：结构与节奏') as HTMLSelectElement;
    expect(Array.from(select.options).some((o) => o.value === '__coexist__')).toBe(true);
    expect(screen.getByText(/共存＝该维文本按绑定序（主→辅）拼接各勾选档案的非空文本/)).toBeTruthy();
  });

  it('共存选项 2：选「共存」确认 → confirm body 该维=__coexist__（服务端 schema 已白名单哨兵）', () => {
    const { onConfirm } = renderDialog();
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    fireEvent.change(screen.getByLabelText('跟随：结构与节奏'), { target: { value: '__coexist__' } });
    fireEvent.click(screen.getByRole('button', { name: '确认并开始生成' }));
    const sb = onConfirm.mock.calls[0][0].styleBinding!;
    expect(sb.dimsSource['结构与节奏']).toBe('__coexist__');
    expect(sb.dimsSource['尺度']).toBe('sp1'); // 其余维不受牵连
  });

  it('共存选项 3：存量哨兵回显不悬空：dimsSource 已=__coexist__ 的维下拉选中共存而非空白', () => {
    renderDialog({
      report: {
        ...report,
        binding: {
          ...report.binding,
          styleBinding: { ...report.binding.styleBinding!, dimsSource: { 结构与节奏: '__coexist__', 尺度: 'sp1' } },
        },
      },
    });
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    const select = screen.getByLabelText('跟随：结构与节奏') as HTMLSelectElement;
    expect(select.value).toBe('__coexist__');
    // 单档案 + 存量哨兵的兜底口径：哨兵值在场即渲染共存选项（防悬空空白）
    expect(Array.from(select.options).some((o) => o.value === '__coexist__')).toBe(true);
  });

  it('共存选项 4：单档案无哨兵 → 不渲染共存选项（与书详情口径一致）', () => {
    renderDialog({
      report: {
        ...report,
        binding: {
          ...report.binding,
          styleBinding: { primaryProfileId: 'sp1', auxProfileIds: [], dimsSource: { 结构与节奏: 'sp1' } },
        },
      },
    });
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    const select = screen.getByLabelText('跟随：结构与节奏') as HTMLSelectElement;
    expect(Array.from(select.options).some((o) => o.value === '__coexist__')).toBe(false);
    expect(screen.queryByText(/共存＝该维文本按绑定序/)).toBeNull();
  });

  it('共存选项 5：单档案+存量哨兵 → 兜底支单独生效，共存选项在场且回显不空白（评审补钉）', () => {
    renderDialog({
      report: {
        ...report,
        binding: {
          ...report.binding,
          styleBinding: { primaryProfileId: 'sp1', auxProfileIds: [], dimsSource: { 结构与节奏: '__coexist__' } },
        },
      },
    });
    fireEvent.click(screen.getByLabelText('文风调整：逐维度选跟随哪本档案'));
    const select = screen.getByLabelText('跟随：结构与节奏') as HTMLSelectElement;
    expect(Array.from(select.options).some((o) => o.value === '__coexist__')).toBe(true);
    expect(select.value).toBe('__coexist__');
    expect(screen.getByText(/共存＝该维文本按绑定序/)).toBeTruthy();
  });
});
