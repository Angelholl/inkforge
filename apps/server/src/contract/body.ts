import type { Database } from '../db/open';
import * as contractsRepo from '../db/repositories/contracts';

/**
 * 契约 body 共享取数原语（JC#1：双 flag 消费入口 guidance/library、contract/bind、context/compact
 * 三处取数链同构收口——hash→取行→parse→形状校验→三态判别）。
 * 只共享取数链；flag 判定/outcome 映射/副作用留各 resolver（零行为改变，特征化测试钉死）。
 */

export type ContractBodyResult =
  | { kind: 'no_hash' } /** contractHash 空/缺失 */
  | { kind: 'row_missing' } /** getContractVersionByHash 未命中 */
  | { kind: 'corrupt' } /** JSON.parse 失败，或 validate(body) !== true */
  | { kind: 'ok'; body: unknown };

/** 标准形状校验器：styleProfile+voice 双键在场（library/compact 现行内联校验同源，JC#1 收编）。 */
export function hasContractBodyShape(body: unknown): boolean {
  return !!body && typeof body === 'object' && 'styleProfile' in (body as object) && 'voice' in (body as object);
}

/**
 * 契约 body 取数：hash 空→no_hash；行缺→row_missing；parse 失败或 validate 非真→corrupt；否则 ok{body}。
 * validate 缺省=仅 parse 成功（bind.ts 以 gateParams 四键守卫作 validate）。
 */
export function resolveContractBody(
  db: Database,
  contractHash: string | null | undefined,
  validate?: (body: unknown) => boolean,
): ContractBodyResult {
  if (!contractHash) return { kind: 'no_hash' };
  const row = contractsRepo.getContractVersionByHash(db, contractHash);
  if (!row) return { kind: 'row_missing' };
  let body: unknown;
  try {
    body = JSON.parse(row.bodyJson);
  } catch {
    return { kind: 'corrupt' }; // parse 抛错转 corrupt，由调用端映射显式 skip（非兜底）
  }
  if (validate && !validate(body)) return { kind: 'corrupt' };
  return { kind: 'ok', body };
}

/** 非 ok 三态（评审修正 JC#1：bind/library/compact 三站点逐字重复收口）。 */
export type FailedContractBody = Exclude<ContractBodyResult, { kind: 'ok' }>;

/** 结果→skip 原因全映射（纯函数零行为改变；body.test 钉死）。 */
export function contractSkipReason(res: FailedContractBody): 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' {
  return res.kind === 'no_hash' ? 'no_contract_hash' : res.kind === 'row_missing' ? 'contract_row_missing' : 'contract_body_corrupt';
}
