import { describe, expect, it } from 'vitest';
import { PipelineSupplyGuard } from '../../src/pipeline/qcsupply';
import type { SupplyAnchor } from '../../src/context/service';

function ok(kind: SupplyAnchor['kind']): () => SupplyAnchor {
  return () => ({ kind, text: `${kind}-text`, origin: 'test.origin', fetchedAt: new Date().toISOString() });
}
function bad(): () => SupplyAnchor {
  return () => {
    throw new Error('boom');
  };
}

describe('⑤层供给降级链调用方守卫（L5-A Task-A4）', () => {
  it('查询成功：record+lastGood 缓存，fetch 返回 anchor 且 lastGoodUsed=false', () => {
    const g = new PipelineSupplyGuard();
    const r = g.fetch('blueprint', ok('blueprint'));
    expect(r.anchor?.text).toBe('blueprint-text');
    expect(r.lastGoodUsed).toBe(false);
    expect(r.level).toBe('none');
    expect(g.snapshot().failureRate).toBe(0);
  });

  it('失败降级：q 抛错 → level 推进 cache 级回 lastGood（lastGoodUsed=true）', () => {
    const g = new PipelineSupplyGuard();
    g.fetch('blueprint', ok('blueprint')); // 首查成功入 lastGood
    const r = g.fetch('blueprint', bad()); // 二查抛错 → 降级 cache 级回缓存
    expect(r.lastGoodUsed).toBe(true);
    expect(r.level).toBe('cache');
    expect(r.anchor?.text).toBe('blueprint-text');
  });

  it('cache 亦败（首查即败无 lastGood）→ escalate 至 manual、anchor=undefined、manualNoticed=true；consumeManual 后 false', () => {
    const g = new PipelineSupplyGuard();
    const r = g.fetch('continuity', bad()); // 首查即败：cache 无 lastGood → digest 无源直跳 → manual
    expect(r.anchor).toBeUndefined();
    expect(r.level).toBe('manual');
    expect(r.lastGoodUsed).toBe(false);
    expect(g.manualNoticed()).toBe(true);
    g.consumeManual('continuity');
    expect(g.manualNoticed()).toBe(false);
  });

  it('snapshot：failureRate=失败数/窗口、toolOverThreshold 透传（3 次失败注入→true）', () => {
    const g = new PipelineSupplyGuard();
    g.fetch('blueprint', bad());
    g.fetch('blueprint', bad());
    g.fetch('blueprint', bad());
    const s = g.snapshot();
    expect(s.failureRate).toBe(1); // 窗口 3 条全失败
    expect(s.toolOverThreshold).toBe(true); // 工具失败 ≥3 次（章程 §2:23）
    expect(s.level).toBe('manual');
  });

  it('连续成功恢复：manual 后新成功查询 level 不回落（escalate 链 manual 终态恒 manual，service.ts:191 语义）', () => {
    const g = new PipelineSupplyGuard();
    g.fetch('blueprint', bad()); // → manual
    expect(g.snapshot().level).toBe('manual');
    const r = g.fetch('blueprint', ok('blueprint')); // 新成功
    expect(r.anchor?.text).toBe('blueprint-text');
    expect(r.level).toBe('manual'); // 终态不回落
    expect(g.snapshot().level).toBe('manual');
  });
});
