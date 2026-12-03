import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverSrc = path.resolve(here, '../../src');
const read = (p: string): string => fs.readFileSync(path.join(serverSrc, p), 'utf8');

/** 修订 R3 反向钉值：九默认值与源文件字面量互证（任一单边漂移即红）。
 *  形态逐字实证（Spec 评审收紧 2026-12-03：裸子串会被无关字面量满足，改锚上下文形态）：
 *  metrics.ts:38 `> 0.4`；l0.ts:231 `ratio < 0.35`；l0.ts:235 `tailRatio < 0.20`；
 *  l0.ts:301 `density >= 6`；l0.ts:140 `minLen = 15`；l0.ts:87 `ngrams(draft, 20)`；
 *  l0.ts:191 `targetChars * 0.2`；chapter.ts:400 `* 0.85`。行号漂移以形态锚为准。
 *  ④层绑定回落形态锚（2026-12-03 L4-A 联动；独立红线四锚不联动）。 */
describe('L1_GATE_PARAM_DEFAULTS 门参数镜像反向钉', () => {
  it('门参数镜像反向钉：九默认值与源文件字面量互证（任一单边漂移即红）', () => {
    const metrics = read('style/metrics.ts');
    const l0 = read('quality/l0.ts');
    const chapter = read('pipeline/chapter.ts');
    const defaults = read('contract/defaults.ts');

    expect(metrics).toContain('band = 0.4'); // styleDriftBand（默认参回落）

    expect(l0).toContain('ratio < 0.35'); // replayRatio 独立红线（不变）
    expect(l0).toContain('tailRatio < 0.20'); // tailReplayRatio 独立红线（不变）
    expect(l0).toContain('?.lengthBand ?? 0.2'); // lengthBand（回落字面）
    expect(l0).toContain('?.wordDensityPerKilo ?? 6'); // wordDensityPerKilo（回落字面）
    expect(l0).toContain('minLen = 15'); // plagiarismMinChars 独立红线（不变）
    expect(l0).toContain('ngrams(draft, 20)'); // echoNgramLen 独立红线（不变）

    expect(chapter).toContain('?.shrinkGuardFloor ?? 0.85'); // shrinkGuardFloor（回落字面）

    expect(defaults).toContain('styleDriftBand: 0.4');
    expect(defaults).toContain('replayRatio: 0.35');
    expect(defaults).toContain('tailReplayRatio: 0.2');
    expect(defaults).toContain('wordDensityPerKilo: 6.0');
    expect(defaults).toContain('shrinkGuardFloor: 0.85');
    expect(defaults).toContain('lengthBand: 0.2');
    expect(defaults).toContain('plagiarismMinChars: 15');
    expect(defaults).toContain('echoNgramLen: 20');
  });
});
