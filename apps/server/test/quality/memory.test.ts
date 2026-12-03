import { describe, expect, it } from 'vitest';
import { buildAuthorMemory } from '../../src/quality/memory';
import type { Finding } from '@inkforge/shared';

const LONG_TASK = '首'.repeat(300);
const LONG_DRAFT = '稿'.repeat(600);

function f(severity: Finding['severity'], dimension: string, quote: string, comment = '评语'): Finding {
  return { dimension, severity, quote, comment };
}

describe('buildAuthorMemory（L4-B Task-B2 记忆块构建）', () => {
  it('三节齐：表头+【首轮任务】头 200+【首轮草稿结尾】尾 400+【累计问题】行序 blocker→major→minor', () => {
    const findings = [
      f('minor', '文风贴合', '小引文一'),
      f('blocker', '设定一致', '大引文二'),
      f('major', '节奏', '中引文三'),
    ];
    const m = buildAuthorMemory({ originalTask: LONG_TASK, originalDraft: LONG_DRAFT, findings });
    expect(m.kind).toBe('built');
    expect(m.block.startsWith('【作者记忆】\n【首轮任务】\n')).toBe(true);
    expect(m.block).toContain('【首轮任务】\n' + '首'.repeat(200)); // head 200，300 长截断
    expect(m.block).not.toContain('首'.repeat(201));
    expect(m.block).toContain('【首轮草稿结尾】\n' + '稿'.repeat(400)); // tail 400
    expect(m.block).not.toContain('稿'.repeat(401));
    // 行序 blocker→major→minor，行文本钉值
    const rows = m.block.split('【累计问题】\n')[1].split('\n');
    expect(rows).toEqual([
      '- [blocker]（设定一致）大引文二',
      '- [major]（节奏）中引文三',
      '- [minor]（文风贴合）小引文一',
    ]);
    expect(m.sections).toEqual({ task: true, draft: true, findings: 3 });
    expect(m.totalChars).toBe(m.block.length);
  });

  it('缺任务：originalTask 缺席 → task 节缺，余节照常 built', () => {
    const m = buildAuthorMemory({ originalDraft: '结尾草稿', findings: [f('major', '节奏', '引文')] });
    expect(m.kind).toBe('built');
    expect(m.block).not.toContain('【首轮任务】');
    expect(m.block).toContain('【首轮草稿结尾】');
    expect(m.block).toContain('- [major]（节奏）引文');
    expect(m.sections).toEqual({ task: false, draft: true, findings: 1 });
  });

  it('预算贪心：长 findings 列表 → 块 ≤800 且至少收 1 行；全占满时 findings=0 行合法且 kind=built', () => {
    const many = Array.from({ length: 40 }, (_, i) => f(i % 2 === 0 ? 'major' : 'minor', `维度${i}`, `引文内容第${i}条用来撑长度测试`));
    const m = buildAuthorMemory({ originalTask: '短任务', originalDraft: '短稿', findings: many });
    expect(m.kind).toBe('built');
    expect(m.block.length).toBeLessThanOrEqual(800);
    expect(m.sections.findings).toBeGreaterThanOrEqual(1);
    expect(m.sections.findings).toBeLessThanOrEqual(6);
    // 全占满：小预算下 task+draft 已超预算 → findings 0 行合法
    const full = buildAuthorMemory({ originalTask: '任'.repeat(300), originalDraft: '稿'.repeat(400), findings: many }, 100);
    expect(full.kind).toBe('built');
    expect(full.sections.findings).toBe(0);
    expect(full.block).not.toContain('【累计问题】');
  });

  it('去重上限：同 dimension+quote 跨轮重复去重；>6 行截 6', () => {
    const findings = [
      f('major', '节奏', '重复引文'),
      f('major', '节奏', '重复引文'), // 同 dimension+quote 去重
      ...Array.from({ length: 6 }, (_, i) => f('minor', `维${i}`, `独引${i}`)),
    ];
    const m = buildAuthorMemory({ findings });
    expect(m.kind).toBe('built');
    expect(m.sections.findings).toBe(6); // 7 条唯一 → 截 6
    expect(m.block.split('- [minor]').length - 1).toBe(5);
    expect(m.block.split('- [major]').length - 1).toBe(1); // 重复引文只 1 行
  });

  it('全空 → {kind:"empty"}；sections 计数正确', () => {
    const m = buildAuthorMemory({ findings: [] });
    expect(m).toEqual({ kind: 'empty', block: '', sections: { task: false, draft: false, findings: 0 }, totalChars: 0 });
    const m2 = buildAuthorMemory({ originalTask: '', originalDraft: '', findings: [] });
    expect(m2.kind).toBe('empty');
  });
});
