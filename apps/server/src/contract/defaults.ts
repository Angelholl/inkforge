import type { GateParams } from './types';

/** 门参数默认值镜像：与现行硬编码字面量逐值核对（④层消费时改单一真值源接线，本批 L1 只携带不消费）。
 *  【改动本值须同步④层接线卡】反向钉值测试 test/contract/defaults-pin.test.ts 会对源文件字面量互证，单边漂移即红。 */
export const L1_GATE_PARAM_DEFAULTS: Omit<GateParams, 'budgetProfile'> = {
  styleDriftBand: 0.4,
  replayRatio: 0.35,
  tailReplayRatio: 0.2,
  wordDensityPerKilo: 6.0,
  shrinkGuardFloor: 0.85,
  lengthBand: 0.2,
  plagiarismMinChars: 15,
  echoNgramLen: 20,
};
