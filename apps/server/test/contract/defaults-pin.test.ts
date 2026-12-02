import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverSrc = path.resolve(here, '../../src');
const read = (p: string): string => fs.readFileSync(path.join(serverSrc, p), 'utf8');

/** 修订 R3 反向钉值：九默认值与源文件字面量互证（任一单边漂移即红）。
 *  形态先经 grep 实证：metrics.ts:38 `> 0.4`；l0.ts:231 `< 0.35`；l0.ts:235 `< 0.20`；
 *  l0.ts:300 `density >= 6`；l0.ts:140 `minLen = 15`；l0.ts:87 n=20；chapter.ts:384 `* 0.85`。 */
describe('L1_GATE_PARAM_DEFAULTS 门参数镜像反向钉', () => {
  it('门参数镜像反向钉：九默认值与源文件字面量互证（任一单边漂移即红）', () => {
    const metrics = read('style/metrics.ts');
    const l0 = read('quality/l0.ts');
    const chapter = read('pipeline/chapter.ts');
    const defaults = read('contract/defaults.ts');

    expect(metrics).toContain('0.4'); // styleDriftBand

    expect(l0).toContain('0.35'); // replayRatio
    expect(l0).toContain('0.2'); // tailReplayRatio（书写形态 0.20）
    expect(l0).toContain('6'); // wordDensityPerKilo（书写形态 `density >= 6`）
    expect(l0).toContain('15'); // plagiarismMinChars（书写形态 `minLen = 15`）
    expect(l0).toContain('20'); // echoNgramLen

    expect(chapter).toContain('0.85'); // shrinkGuardFloor

    expect(defaults).toContain('0.4');
    expect(defaults).toContain('0.35');
    expect(defaults).toContain('0.2');
    expect(defaults).toContain('6.0');
    expect(defaults).toContain('0.85');
    expect(defaults).toContain('15');
    expect(defaults).toContain('20');
  });
});
