import { describe, expect, it } from 'vitest';
import type { Finding } from '@inkforge/shared';
import { renderTriageTask } from '../../src/prompts/render';

const finding = (over: Partial<Finding> = {}): Finding => ({
  dimension: 'plot',
  severity: 'major',
  quote: '引文示例',
  comment: '评论示例',
  ...over,
});

describe('renderTriageTask', () => {
  it('renderTriageTask 块序钉值：五表头依次在场且顺序正确；findings 全量含 minor 行', () => {
    const out = renderTriageTask({
      findings: [finding({ severity: 'minor' }), finding()],
      l0FailedNames: ['机械门A', '机械门B'],
      continuityAnchor: '锚文本',
    });
    const order = [
      out.indexOf('【分诊任务】'),
      out.indexOf('【审校发现】'),
      out.indexOf('【机械门未过】'),
      out.indexOf('【事实基线】'),
      out.indexOf('【输出格式】'),
    ];
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(out).toContain('- [minor]（plot）引文：引文示例——评论示例');
    expect(out).toContain('机械门A、机械门B');
    expect(out).toContain('VERDICT: false_positive|sentence|section|structure');
  });

  it('锚截断：>1500 字 continuityAnchor 取尾 1500；缺席输出（无）', () => {
    const long = 'a'.repeat(2000);
    const out = renderTriageTask({ findings: [], l0FailedNames: [], continuityAnchor: long });
    const seg = out.slice(out.indexOf('【事实基线】'));
    expect(seg).toContain('a'.repeat(1500));
    expect(seg).not.toContain('a'.repeat(1501));
    const absent = renderTriageTask({ findings: [], l0FailedNames: [] });
    expect(absent).toContain('【事实基线】（无）');
  });
});
