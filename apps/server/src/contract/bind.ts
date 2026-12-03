import type { Database } from '../db/open';
import type { AppConfig } from '../config';
import { L1_GATE_PARAM_DEFAULTS } from './defaults';
import * as contractsRepo from '../db/repositories/contracts';

/** 派生自契约四项（defaults.ts notation 白名单）；独立红线四项结构性不在场=禁消费的落地形态。 */
export interface BoundGateParams {
  styleDriftBand: number;
  lengthBand: number;
  wordDensityPerKilo: number;
  shrinkGuardFloor: number;
}

export type GateBindOutcome =
  | { kind: 'off' }
  | { kind: 'shadow'; bound: BoundGateParams; diffs: Array<{ key: keyof BoundGateParams; contract: number; current: number }> }
  | { kind: 'skipped'; reason: 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' }
  | { kind: 'bound'; bound: BoundGateParams };

const DERIVED_KEYS = ['styleDriftBand', 'lengthBand', 'wordDensityPerKilo', 'shrinkGuardFloor'] as const;

/** 派生四键守卫：全为有限正数才出件；任一键缺/坏 → undefined（上层显式 skip，禁默认值替代）。 */
function extractDerived(gateParams: unknown): BoundGateParams | undefined {
  if (!gateParams || typeof gateParams !== 'object') return undefined;
  const rec = gateParams as Record<string, unknown>;
  const out: Partial<BoundGateParams> = {};
  for (const k of DERIVED_KEYS) {
    const v = rec[k];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return undefined;
    out[k] = v;
  }
  return out as BoundGateParams;
}

/** 双 flag 消费入口（resolveChapterGuidance 先例同构）：主 on=契约 gateParams 四派生项出件；shadow=与 L1_GATE_PARAM_DEFAULTS 差分；主 on 缺席三态显式 skip（禁静默默认）。 */
export function resolveBoundGateParams(db: Database, config: AppConfig, runRow: { contractHash?: string } | undefined): GateBindOutcome {
  if (!config.l4GateBind && !config.l4GateBindShadow) return { kind: 'off' };
  const defaultsDerived = extractDerived(L1_GATE_PARAM_DEFAULTS)!;
  const shadowAbsent = (): GateBindOutcome => ({ kind: 'shadow', bound: defaultsDerived, diffs: [] }); // shadow 缺席=defaults 占位（影子读数非条件真值消费，guidance shadow 先例同构）：无差分不出件
  if (!runRow?.contractHash) return config.l4GateBind ? { kind: 'skipped', reason: 'no_contract_hash' } : shadowAbsent();
  const row = contractsRepo.getContractVersionByHash(db, runRow.contractHash);
  if (!row) return config.l4GateBind ? { kind: 'skipped', reason: 'contract_row_missing' } : shadowAbsent();
  let body: unknown;
  try {
    body = JSON.parse(row.bodyJson);
  } catch {
    return config.l4GateBind ? { kind: 'skipped', reason: 'contract_body_corrupt' } : shadowAbsent(); // parse 抛错：主 on 转显式 skip 非兜底；shadow 占位
  }
  const derived = extractDerived((body as { gateParams?: unknown } | undefined)?.gateParams);
  if (!derived) return config.l4GateBind ? { kind: 'skipped', reason: 'contract_body_corrupt' } : shadowAbsent();
  if (config.l4GateBind) return { kind: 'bound', bound: derived }; // 主 on 优先（shadow 与主同开=主优先）
  const diffs = DERIVED_KEYS.filter((k) => derived[k] !== L1_GATE_PARAM_DEFAULTS[k]).map((k) => ({ key: k, contract: derived[k], current: L1_GATE_PARAM_DEFAULTS[k] }));
  return { kind: 'shadow', bound: derived, diffs };
}
