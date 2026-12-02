import type { GateParams } from './types';

/** 门参数默认值镜像：与现行硬编码字面量逐值核对（④层消费时改单一真值源接线，本批 L1 只携带不消费）。
 *  【改动本值须同步④层接线卡】反向钉值测试 test/contract/defaults-pin.test.ts 会对源文件字面量互证，单边漂移即红。
 *  【独立红线 notation（Standards 评审 2026-12-03）】replayRatio/tailReplayRatio/plagiarismMinChars/echoNgramLen
 *  四项系 blueprint §①「独立于契约」红线参数的现行值镜像（echo/replay/plagiarism 绝对红线）——本批入 body
 *  仅为观测留痕，④层**严禁从契约消费这四项**（契约错则红线跟着错=共源失效；独立红线恒赢，冲突时以
 *  l0.ts 现行硬编码为准）。派生自契约者仅 styleDriftBand/lengthBand/wordDensityPerKilo/shrinkGuardFloor。 */
export const L1_GATE_PARAM_DEFAULTS: Omit<GateParams, 'budgetProfile'> = {
  styleDriftBand: 0.4, // 派生自契约（style_drift 阈值）
  replayRatio: 0.35, // 独立红线镜像，④层禁消费
  tailReplayRatio: 0.2, // 独立红线镜像，④层禁消费
  wordDensityPerKilo: 6.0, // 派生自契约（词表密度软门）
  shrinkGuardFloor: 0.85, // 派生自契约（rewrite 字数守卫）
  lengthBand: 0.2, // 派生自契约（字数带 ±20%）
  plagiarismMinChars: 15, // 独立红线镜像，④层禁消费
  echoNgramLen: 20, // 独立红线镜像，④层禁消费
};
