import type { StyleAxis, StyleDimension, StyleTermDto } from '@inkforge/shared';

export interface GateParams {
  styleDriftBand: number; // 现行字面 0.4（style/metrics.ts:38）
  replayRatio: number; // 0.35（quality/l0.ts:231）
  tailReplayRatio: number; // 0.20（quality/l0.ts:235）
  wordDensityPerKilo: number; // 6.0（quality/l0.ts:297-302）
  shrinkGuardFloor: number; // 0.85（pipeline/chapter.ts:384/:423、l0 shrink_guard）
  lengthBand: number; // 0.2（quality/l0.ts:191）
  plagiarismMinChars: number; // 15（quality/l0.ts:140）
  echoNgramLen: number; // 20（quality/l0.ts:85-89）
  budgetProfile: 'draft' | 'draft8k'; // pickBudgetProfile(config.providers.local.contextWindow)（config.ts:163-165）
}

export interface ContractSources {
  bookId: string;
  compileChapterNo: number; // run 级编译取 chapterScope.from；重放按此同值重采
  description: string; // books.description
  style: {
    // loadStyleBundle → mergeStyleProfiles(bundle, compileChapterNo) 产物（style/merge.ts:168/:178）
    primaryProfileId: string;
    auxProfileIds: string[];
    dimsSource: Record<string, string>;
    rulesText: string;
    dims: Record<StyleDimension, string>;
    axes: Partial<Record<StyleAxis, number>>;
    metricsJson: string; // merged.primaryMetricsJson 原文（voice 解析输入 + provenance hash）
    terms: StyleTermDto[];
    freqTerms: StyleTermDto[];
    sampleIds: string[]; // merged.samples 的 id 列表（样本文本不入契约；档案行 version+1 不可变、新蒸馏新 id，漂移必经 id 传导）
  };
  landingWords: { h: string[]; l: string[] }; // ParsedLandingWords 池快照（quality/landing-words.ts:7-11，sections 不入）
  styleFewshotOn: boolean; // books.style_fewshot_on
  gateParams: GateParams;
}

export interface ContractBody {
  schemaVersion: 1;
  sources: {
    bookId: string;
    compileChapterNo: number;
    descriptionSha256: string;
    style: {
      primaryProfileId: string;
      auxProfileIds: string[];
      dimsSource: Record<string, string>;
      sampleIds: string[];
      metricsSha256: string;
    };
    landingWordsSha256: string;
  };
  styleProfile: {
    rulesText: string;
    dims: Record<StyleDimension, string>;
    axes: Partial<Record<StyleAxis, number>>;
    terms: StyleTermDto[];
    freqTerms: StyleTermDto[];
  };
  voice: { medianSentenceLen: number; p90SentenceLen: number; dialogueRatio: number; uniqueCharRatio: number }; // StyleMetrics 目标向量（style/metrics.ts:1-6 四键序）
  fewshot: { enabled: boolean };
  landingWords: { h: string[]; l: string[] };
  gateParams: GateParams;
  priority: { derived: string[]; independent: string[] };
  operatorInput: Record<string, never>; // ②层预留空槽，本批恒 {}
}

export interface ContractCompilation {
  hash: string;
  bodyJson: string;
  body: ContractBody;
}

/** 契约源取值集（HY-SRV 项⑧：collect.ts/compile.ts 抛点字面量全量收紧，宽 string 退役）。 */
export type ContractSource = 'book' | 'description' | 'style' | 'style.rulesText' | 'style.dims' | 'voice' | 'landingWords';

export class ContractSourceError extends Error {
  constructor(
    public readonly source: ContractSource,
    message?: string,
  ) {
    super(message ?? `contract source missing/invalid: ${source}`);
    this.name = 'ContractSourceError';
  }
}
