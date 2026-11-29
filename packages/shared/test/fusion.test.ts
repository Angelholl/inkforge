import { describe, expect, it } from 'vitest';
import { DIM_SOURCE_COEXIST, DIM_SOURCE_NONE } from '../src/api';
import type { StyleBindingDto, StyleBindBody } from '../src/api';
import type { FusionAClassRowDto, FusionGateConfirmBody, FusionGateConfirmResult, FusionGateReportDto, FusionTensionDto, TensionRowDto } from '../src/fusion';

/**
 * weights 退役（DEC-2026-1129-01④）后的共享类型面钉值：
 * 原 nudgeWeights 七例随函数退役删除，以融合契约（fusion.ts + api.ts 风格面）编译级钉值承接，
 * 运行时语义钉值在 server 侧 merge/tension/fusion-gate 三处测试文件。
 */
describe('shared/fusion 类型面（weights 退役后）', () => {
  it('TensionRowDto：lever 收窄 dim|none、dim 行五键结构、占比行归 none 无 profileId', () => {
    // 编译级钉：以下对象若键集/字面量漂移即 typecheck 失败
    const dimRow = {
      entry: '描写密度',
      mdSide: '甲侧',
      profileSide: '乙侧',
      nature: '拉扯',
      suggestion: '偏向档案',
      lever: 'dim',
      dim: '尺度',
    } satisfies TensionRowDto;
    const noneRow = {
      entry: '场景推进',
      mdSide: '甲侧',
      profileSide: '乙侧',
      nature: '冗余',
      suggestion: '保持现状',
      lever: 'none',
    } satisfies TensionRowDto;
    expect(dimRow.lever).toBe('dim');
    expect(noneRow.lever).toBe('none');
    expect('profileId' in noneRow).toBe(false);
    expect('profileName' in noneRow).toBe(false);
  });

  it('FusionGateConfirmBody.styleBinding：恰三键（primary/aux/dimsSource），无 weights', () => {
    const body: FusionGateConfirmBody = {
      styleBinding: {
        primaryProfileId: 'p-main',
        auxProfileIds: ['p-aux'],
        dimsSource: { 对白: 'p-aux' },
      },
    };
    expect(Object.keys(body.styleBinding!).sort()).toEqual(['auxProfileIds', 'dimsSource', 'primaryProfileId']);
  });
});

describe('shared/api 风格绑定契约面（weights 退役后）', () => {
  it('StyleBindBody：legacy 单绑形态与新多绑形态均无 weights', () => {
    const legacy: StyleBindBody = { profileId: 'p1' };
    const modern: StyleBindBody = {
      primaryProfileId: 'p-main',
      auxProfileIds: ['p-aux'],
      dimsSource: { 对白: DIM_SOURCE_COEXIST },
    };
    const unbind: StyleBindBody = { profileId: null };
    expect('weights' in legacy).toBe(false);
    expect('weights' in modern).toBe(false);
    expect(unbind.profileId).toBeNull();
    expect(modern.dimsSource?.['对白']).toBe('__coexist__');
  });

  it('StyleBindingDto：三键必填 + legacySplits 读时诊断可选，无 weights 键', () => {
    const dto: StyleBindingDto = {
      primaryProfileId: 'p-main',
      auxProfileIds: ['p-aux'],
      dimsSource: { 对白: 'p-aux' },
    };
    expect(Object.keys(dto).sort()).toEqual(['auxProfileIds', 'dimsSource', 'primaryProfileId']);
    const withSplits: StyleBindingDto = { ...dto, legacySplits: { 对白: '诊断文本' } };
    expect(withSplits.legacySplits?.['对白']).toContain('诊断');
  });

  it('FusionGateReportDto.binding：七要素 + profileNames，styleBinding 无 weights', () => {
    const report: FusionGateReportDto = {
      action: 'show',
      fingerprint: 'fp',
      aClass: [],
      previewDescription: '剥后预览',
      headWindowWarn: false,
      hasArchive: true,
      binding: {
        styleBinding: { primaryProfileId: 'p-main', auxProfileIds: [], dimsSource: {} },
        styleFewshotOn: true,
        snapshotPresent: true,
        plotProfileId: null,
        spectrumProfileId: null,
        imitationProfileId: null,
        profileNames: { 'p-main': '主档案' },
      },
    };
    expect(Object.keys(report.binding).sort()).toEqual(
      ['imitationProfileId', 'plotProfileId', 'profileNames', 'snapshotPresent', 'styleBinding', 'styleFewshotOn', 'spectrumProfileId'].sort(),
    );
    expect('weights' in report.binding.styleBinding!).toBe(false);
    expect('landingMandateJson' in report.binding).toBe(false);
  });

  it('FusionTensionDto / FusionGateConfirmResult / FusionAClassRowDto：键集钉值', () => {
    const tension: FusionTensionDto = { rows: [], degraded: true, degradeReason: '无对照面' };
    expect(Object.keys(tension).sort()).toEqual(['degradeReason', 'degraded', 'rows']);
    const result: FusionGateConfirmResult = {
      results: {
        description: 'skipped',
        styleBinding: 'applied',
        plotProfileId: 'skipped',
        spectrumProfileId: 'skipped',
        imitationProfileId: 'skipped',
        suppressed: false,
        fingerprintStored: true,
      },
      fingerprint: 'fp',
    };
    expect(Object.keys(result.results).sort()).toEqual(
      ['description', 'fingerprintStored', 'imitationProfileId', 'plotProfileId', 'spectr' + 'umProfileId', 'styleBinding', 'suppressed'].sort(),
    );
    const aRow: FusionAClassRowDto = {
      heading: '残留片段',
      verdict: 'fully-carried',
      removable: true,
      preset: 'strip',
      strippableLines: [],
      residualLines: [],
    };
    expect(aRow.verdict).toBe('fully-carried');
  });

  it('DIM_SOURCE 哨兵字面量钉值（消费方闸口依赖）', () => {
    expect(DIM_SOURCE_COEXIST).toBe('__coexist__');
    expect(DIM_SOURCE_NONE).toBe('__none__');
  });

  it('FusionGateConfirmBody：fingerprint/suppress optional 形态钉值（旧客户端兼容键保留）', () => {
    const minimal: FusionGateConfirmBody = {};
    const full: FusionGateConfirmBody = {
      description: '剥后文本',
      fingerprint: 'fp-hex',
      suppress: true,
      plotProfileId: null,
      spectrumProfileId: null,
      imitationProfileId: null,
    };
    expect(minimal.styleBinding).toBeUndefined();
    expect(full.fingerprint).toBe('fp-hex');
    expect(full.suppress).toBe(true);
    expect(full.plotProfileId).toBeNull();
  });
});
