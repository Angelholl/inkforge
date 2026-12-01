import { describe, expect, it } from 'vitest';
import { pickFewShotAndHeldOut, pickFewShotSamples } from '../../src/style/sample';

// Task-06（DEC-2026-1201-01）：默认窗口 400→800 钉值。此处周期性合成文本安全（滑窗取样不经 n-gram 门）。
describe('few-shot 采样默认窗口扩容', () => {
  const text = '甲乙丙丁戊己庚辛'.repeat(250); // 2000 字

  it('pickFewShotAndHeldOut count=4：每段长度 ∈ [200, 800]（默认 maxChars=800）', () => {
    const { fewShot } = pickFewShotAndHeldOut(text, { count: 4 });
    expect(fewShot.length).toBe(4);
    for (const seg of fewShot) {
      expect(seg.length).toBeLessThanOrEqual(800);
      expect(seg.length).toBeGreaterThanOrEqual(200);
    }
  });

  it('pickFewShotSamples count=3：每段 ≤800 字（默认 maxChars=800）', () => {
    const segs = pickFewShotSamples(text, { count: 3 });
    expect(segs.length).toBe(3);
    for (const seg of segs) expect(seg.length).toBeLessThanOrEqual(800);
  });
});
