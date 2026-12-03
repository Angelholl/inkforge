import { escalate, SupplyQueryGuard, type DegradeLevel, type SupplyAnchor, type SupplyKind } from '../context/service';

// ── 重构⑤供给降级链调用方义务（docs/plans/2026-12-03-l5-l6-plan.md D-3）──
// 组合不修改 service.ts 的 SupplyQueryGuard（L3-A 产物零触碰）。实例=单章管线作用域（chapter.ts 管线头构造一次）。

export interface SupplyFetchResult { anchor: SupplyAnchor | undefined; level: DegradeLevel; lastGoodUsed: boolean }
export interface SupplyGuardSnapshot { level: DegradeLevel; failureRate: number; toolOverThreshold: boolean }

/** 单章管线作用域守卫调用方（D-1 降级链义务）：查询成功→record(true)+lastGood 缓存；失败→record(false)+escalate 推进，
 *  cache 级回 lastGood、digest 级（qc 侧无 digest 源）再 escalate、manual 级返 undefined+manualNoticed 置位。 */
export class PipelineSupplyGuard {
  private guard = new SupplyQueryGuard();
  private level: DegradeLevel = this.guard.level();
  private lastGood = new Map<SupplyKind, SupplyAnchor>();
  private manualPending = false;

  fetch(kind: SupplyKind, q: () => SupplyAnchor | undefined): SupplyFetchResult {
    try {
      const a = q();
      if (a === undefined) throw new Error(`supply fetch ${kind}: undefined anchor`); // 供给缺失=失败（降级链语义，非兜底）
      this.guard.record(true);
      this.lastGood.set(kind, a);
      return { anchor: a, level: this.level, lastGoodUsed: false };
    } catch {
      this.guard.record(false);
      this.guard.noteToolFailure();
      this.level = escalate(this.level);
      while (this.level !== 'manual' && !(this.level === 'cache' && this.lastGood.has(kind))) {
        this.level = escalate(this.level); // cache 无 lastGood / digest 级（qc 侧 continuity/blueprint 无 digest 源）直跳推进
      }
      if (this.level === 'cache' && this.lastGood.has(kind)) {
        return { anchor: this.lastGood.get(kind)!, level: this.level, lastGoodUsed: true };
      }
      if (this.level === 'manual') this.manualPending = true;
      return { anchor: undefined, level: this.level, lastGoodUsed: false };
    }
  }

  /** manual 已触发未消费的 notice 义务（消费后由调用方 emit）。 */
  manualNoticed(): boolean {
    return this.manualPending;
  }

  /** 调用方 emit notice 后消账。 */
  consumeManual(kind: SupplyKind): void {
    void kind;
    this.manualPending = false;
  }

  /** 影子读数（qcSupplyShadow 落点）。 */
  snapshot(): SupplyGuardSnapshot {
    return { level: this.level, failureRate: this.guard.failureRate(), toolOverThreshold: this.guard.toolOverThreshold() };
  }
}
