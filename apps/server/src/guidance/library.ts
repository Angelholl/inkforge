import type { Database } from '../db/open';
import { OPERATOR_SEEDS, type OperatorCondition } from './seeds';

export interface OperatorRow {
  id: string;
  name: string;
  category: string;
  condition: OperatorCondition;
  positions: string[];
  phases: string[];
  template: string;
  params: Record<string, string>;
  qcItems: Array<{ key: string; text: string }>;
  source: string;
  lifecycle: string;
  reusable: boolean;
  minimalSafe: boolean;
}

interface OperatorLibRow {
  id: string;
  name: string;
  category: string;
  condition_json: string;
  positions_json: string;
  phases_json: string;
  template: string;
  params_json: string;
  qc_items_json: string;
  source: string;
  lifecycle: string;
  reusable: number;
  minimal_safe: number;
}

/** 种子幂等补种（INSERT OR IGNORE 保旧，ensureContractVersion 同式）+ 计数对账：补种后 COUNT < seeds.length 时
 *  console.warn（对账漂移显式化，禁静默；漂移仅可能来自历史行被手工删除，种子行 PK 恒在）。 */
export function ensureOperatorSeeds(db: Database): void {
  const insert = db.prepare(
    'INSERT OR IGNORE INTO operator_lib(id,name,category,condition_json,positions_json,phases_json,template,params_json,qc_items_json,source,lifecycle,reusable,minimal_safe,enabled,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  );
  const created = new Date().toISOString();
  const run = db.transaction(() => {
    for (const s of OPERATOR_SEEDS) {
      insert.run(
        s.id,
        s.name,
        s.category,
        JSON.stringify(s.condition),
        JSON.stringify(s.positions),
        JSON.stringify(s.phases),
        s.template,
        JSON.stringify(s.params),
        JSON.stringify(s.qcItems),
        s.source,
        s.lifecycle,
        s.reusable ? 1 : 0,
        s.minimalSafe ? 1 : 0,
        1,
        created,
      );
    }
  });
  run();
  const count = (db.prepare('SELECT COUNT(*) AS n FROM operator_lib').get() as { n: number }).n;
  if (count < OPERATOR_SEEDS.length) {
    console.warn(`[guidance] operator_lib 补种后 COUNT=${count} < seeds.length=${OPERATOR_SEEDS.length}（对账漂移，历史行可能被手工删除）`);
  }
}

function toRow(r: OperatorLibRow): OperatorRow {
  // JSON 列解析失败 throw 显式暴露脏行，禁 catch 兜底（行由 ensureOperatorSeeds 写入，形状受 seeds.test 守卫）
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    condition: JSON.parse(r.condition_json) as OperatorCondition,
    positions: JSON.parse(r.positions_json) as string[],
    phases: JSON.parse(r.phases_json) as string[],
    template: r.template,
    params: JSON.parse(r.params_json) as Record<string, string>,
    qcItems: JSON.parse(r.qc_items_json) as Array<{ key: string; text: string }>,
    source: r.source,
    lifecycle: r.lifecycle,
    reusable: r.reusable === 1,
    minimalSafe: r.minimal_safe === 1,
  };
}

/** 常规选配取数：enabled=1 且 minimal_safe=0，ORDER BY id ASC（选配确定序）。 */
export function listActiveOperators(db: Database): OperatorRow[] {
  return (db.prepare('SELECT * FROM operator_lib WHERE enabled = 1 AND minimal_safe = 0 ORDER BY id ASC').all() as unknown as OperatorLibRow[]).map(toRow);
}

/** 最小安全集取数：enabled=1 且 minimal_safe=1，ORDER BY id ASC。 */
export function listMinimalSafeOperators(db: Database): OperatorRow[] {
  return (db.prepare('SELECT * FROM operator_lib WHERE enabled = 1 AND minimal_safe = 1 ORDER BY id ASC').all() as unknown as OperatorLibRow[]).map(toRow);
}

// ── L2-C：章节指导解析入口（管线唯一消费点）──
import type { AppConfig } from '../config';
import type { CompiledGuidance, GuidanceOutcome } from './compiler';
import type { ContractBody } from '../contract/types';
import { compileGuidance } from './compiler';
import * as contractsRepo from '../db/repositories/contracts';

export type ChapterGuidanceOutcome =
  | { kind: 'off' }
  | { kind: 'shadow'; outcome: GuidanceOutcome }
  | { kind: 'skipped'; reason: 'no_contract_hash' | 'contract_row_missing' | 'contract_body_corrupt' }
  | { kind: 'compiled'; outcome: CompiledGuidance };

/** 双 flag 消费入口：off=零行为；shadow 主 off=只算不注入；主 on=契约钉版取数编译，缺席三态显式 skip（禁静默默认）。shadow 与主同开=主优先（章程 §5 影子开≠切流）。 */
export function resolveChapterGuidance(db: Database, config: AppConfig, input: { runRow: { contractHash?: string } | undefined; chapterNo: number }): ChapterGuidanceOutcome {
  if (config.l2Operator) {
    if (!input.runRow?.contractHash) return { kind: 'skipped', reason: 'no_contract_hash' };
    const row = contractsRepo.getContractVersionByHash(db, input.runRow.contractHash);
    if (!row) return { kind: 'skipped', reason: 'contract_row_missing' };
    let body: unknown;
    try {
      body = JSON.parse(row.bodyJson);
    } catch {
      return { kind: 'skipped', reason: 'contract_body_corrupt' }; // parse 抛错转显式 skip，非兜底
    }
    const contractBody = body as ContractBody;
    if (!contractBody || typeof contractBody !== 'object' || !('styleProfile' in contractBody) || !('voice' in contractBody)) {
      return { kind: 'skipped', reason: 'contract_body_corrupt' };
    }
    ensureOperatorSeeds(db);
    const outcome = compileGuidance({
        contractBody,
        chapterNo: input.chapterNo,
        step: 'draft',
        rows: listActiveOperators(db),
        fallbackRows: listMinimalSafeOperators(db),
      });
    if (outcome.kind === 'empty') throw new Error('[guidance] 选配与兜底均空：最小安全集种子缺失（ensureOperatorSeeds 守卫应不可达）'); // 显式暴露，非兜底
    return { kind: 'compiled', outcome };
  }
  if (config.l2OperatorShadow) {
    ensureOperatorSeeds(db);
    // shadow=只算不注入：body 同主路径（契约钉版），缺席=空 axes 占位（观测选配面；影子读数非条件真值消费）
    const row = input.runRow?.contractHash ? contractsRepo.getContractVersionByHash(db, input.runRow.contractHash) : undefined;
    let contractBody: ContractBody | undefined;
    if (row) {
      try {
        const parsed = JSON.parse(row.bodyJson) as ContractBody;
        if (parsed && typeof parsed === 'object' && 'styleProfile' in parsed && 'voice' in parsed) contractBody = parsed;
      } catch {
        /* 坏形=占位 */
      }
    }
    const shadowBody = contractBody ?? ({ schemaVersion: 1, styleProfile: { axes: {} }, voice: {} } as unknown as ContractBody);
    return { kind: 'shadow', outcome: compileGuidance({ contractBody: shadowBody, chapterNo: input.chapterNo, step: 'draft', rows: listActiveOperators(db), fallbackRows: listMinimalSafeOperators(db) }) };
  }
  return { kind: 'off' };
}
