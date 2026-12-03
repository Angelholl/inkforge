import { createHash } from 'node:crypto';
import type { Database } from '../db/open';
import type { Finding } from '@inkforge/shared';
import type { L0Report } from './l0';
import type { GateDecision } from './gate';

/**
 * L4-C 归因遥测（蓝图 §④：报警→契约维度标签→版本留痕→人读报告；禁自动调参=表无任何参数写回消费方）。
 * 写入唯一入口=管线 qc 门点（appendAttributionRows，flag INKFORGE_L4_TELEM 守卫，缺省 off=零写入零行为变化）；
 * 幂等锚=UNIQUE(version_id,alarm,label,anchor_key)+INSERT OR IGNORE（resume 重跑保旧，0019 同向）；
 * 对账=gate 行计数守恒（D-7）；报告=纯函数 markdown，只出数无写回。
 */

/** label 映射（计划 Task-C3 D-6 表钉死；执行者禁改键值）：
 *  gateParams.*=派生自契约 / independent.*=独立红线（禁契约消费）/ n/a=机制项 */
const L0_LABELS: Record<string, string> = {
  length: 'gateParams.lengthBand',
  word_density: 'gateParams.wordDensityPerKilo',
  style_drift: 'gateParams.styleDriftBand',
  shrink_guard: 'gateParams.shrinkGuardFloor',
  replay_ngram: 'independent.replay',
  tail_replay: 'independent.tailReplay',
  echo_20gram: 'independent.echo',
  intra_echo_20gram: 'independent.echo',
  plagiarism_ngram: 'independent.plagiarism',
  cliche: 'n/a',
  beat_coverage: 'n/a',
  script_consistency: 'n/a',
  continuity_facts: 'continuity',
};

const L1_LABELS: Record<string, string> = {
  文风贴合: 'styleProfile',
  节奏: 'styleProfile.axes.节奏',
  重复度: 'independent',
  设定一致: 'continuity',
  人物一致: 'continuity',
  情节推进: 'blueprint',
  结尾钩子: 'blueprint',
};

/** l0 hardFail 名单（l0.ts:330 同式表：severity hard/soft 判据） */
const L0_HARD_FAIL_NAMES: readonly string[] = ['length', 'cliche', 'replay_ngram', 'tail_replay', 'echo_20gram', 'plagiarism_ngram', 'beat_coverage', 'continuity_facts', 'script_consistency', 'shrink_guard', 'intra_echo_20gram'];

export function mapL0CheckLabel(name: string): string {
  return L0_LABELS[name] ?? 'n/a';
}

export function mapFindingLabel(dimension: string): string {
  return L1_LABELS[dimension] ?? 'n/a';
}

/** quote sha256 前 16 字（critic HIGH_RISK 修法①：同维度多 findings 防撞锚吞行；sha256 hex 先例=contract/compile.ts 同式 createHash） */
function quoteAnchor(dimension: string, quote: string): string {
  const digest = createHash('sha256').update(quote).digest('hex').slice(0, 16);
  return `${dimension}#${digest}`;
}

function insertRow(
  db: Database,
  row: { runId: string; bookId: string; chapterId?: string; chapterNo?: number; versionId: string; contractHash?: string; alarm: 'l0_check' | 'l1_finding' | 'gate'; label: string; dimension: string; severity?: string | null; detailsJson?: string; anchorKey: string },
): void {
  db.prepare(
    `INSERT OR IGNORE INTO attribution_log(id, run_id, book_id, chapter_id, chapter_no, version_id, contract_hash, alarm, label, dimension, severity, details_json, created_at, anchor_key)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  ).run(
    `${row.versionId}:${row.alarm}:${row.label}:${row.anchorKey}`,
    row.runId,
    row.bookId,
    row.chapterId ?? null,
    row.chapterNo ?? null,
    row.versionId,
    row.contractHash ?? null,
    row.alarm,
    row.label,
    // dimension 恒写原值（空串兜底，禁 NULL——NULL 不参与 UNIQUE 判重）
    row.dimension,
    row.severity ?? null,
    row.detailsJson ?? null,
    new Date().toISOString(),
    row.anchorKey,
  );
}

/** qc 门点写入（flag on 调用）：l0 失败项+l1 findings+gate 恰 1 行；OR IGNORE 幂等；旁路容错返回 telemError（writePromptSnapshot 先例——遥测失败禁炸管线）。 */
export function appendAttributionRows(
  db: Database,
  input: { runId: string; bookId: string; chapterId: string; chapterNo: number; versionId: string; contractHash?: string; l0: L0Report; l1: { findings: Finding[] }; gate: GateDecision },
): { telemError?: string } {
  try {
    for (const check of input.l0.checks) {
      if (check.pass) continue;
      const dimension = check.name;
      insertRow(db, {
        runId: input.runId,
        bookId: input.bookId,
        chapterId: input.chapterId,
        chapterNo: input.chapterNo,
        versionId: input.versionId,
        contractHash: input.contractHash,
        alarm: 'l0_check',
        label: mapL0CheckLabel(dimension),
        dimension,
        severity: L0_HARD_FAIL_NAMES.includes(dimension) ? 'hard' : 'soft',
        detailsJson: JSON.stringify({ details: check.details }),
        anchorKey: dimension, // l0/gate 行=dimension 原值
      });
    }
    for (const f of input.l1.findings) {
      insertRow(db, {
        runId: input.runId,
        bookId: input.bookId,
        chapterId: input.chapterId,
        chapterNo: input.chapterNo,
        versionId: input.versionId,
        contractHash: input.contractHash,
        alarm: 'l1_finding',
        label: mapFindingLabel(f.dimension),
        dimension: f.dimension,
        severity: f.severity,
        detailsJson: JSON.stringify({ quote: f.quote, comment: f.comment }),
        anchorKey: quoteAnchor(f.dimension, f.quote), // l1_finding 行=dimension||'#'||quote sha256 前 16 字
      });
    }
    insertRow(db, {
      runId: input.runId,
      bookId: input.bookId,
      chapterId: input.chapterId,
      chapterNo: input.chapterNo,
      versionId: input.versionId,
      contractHash: input.contractHash,
      alarm: 'gate',
      label: `gate.${input.gate.action}`,
      dimension: '',
      severity: null,
      detailsJson: JSON.stringify({ reasons: input.gate.reasons }),
      anchorKey: '', // gate 行 dimension=空串
    });
    return {};
  } catch (e) {
    return { telemError: (e as Error).message };
  }
}

/** run 尾对账（D-7 gate 行计数守恒）：漂移>0 console.warn 显式化（禁静默禁手工修数）。 */
export function runAttributionReconcile(db: Database, runId: string): void {
  const gateRows = (db.prepare("SELECT COUNT(*) AS n FROM attribution_log WHERE alarm='gate' AND run_id=?").get(runId) as { n: number }).n;
  const qcDone = (db.prepare("SELECT COUNT(*) AS n FROM run_steps WHERE run_id=? AND step='qc' AND status='done'").get(runId) as { n: number }).n;
  if (gateRows !== qcDone) {
    console.warn(`[attribution-reconcile] gate 行计数漂移：attribution_log=${gateRows} vs done qc 步数=${qcDone}（runId=${runId}）——按失败矩阵「迁移错」行人工处置，禁手工修数`);
  }
}

export interface AttributionRow {
  alarm: string;
  label: string;
  dimension: string;
  severity: string | null;
  chapterNo: number | null;
  createdAt: string;
}

export function listAttributionByRun(db: Database, runId: string): AttributionRow[] {
  return db
    .prepare('SELECT alarm, label, dimension, severity, chapter_no, created_at FROM attribution_log WHERE run_id=? ORDER BY created_at, id')
    .all(runId)
    .map((r) => {
      const row = r as { alarm: string; label: string; dimension: string; severity: string | null; chapter_no: number | null; created_at: string };
      return { alarm: row.alarm, label: row.label, dimension: row.dimension, severity: row.severity, chapterNo: row.chapter_no, createdAt: row.created_at };
    });
}

/** 人读报告（markdown：标题/run 元信息+契约 hash+分组计数表+label TopN+明细行；只读无写回）。 */
export function renderAttributionReport(rows: AttributionRow[], meta: { runId: string; contractHash?: string; generatedAt: string }): string {
  const lines: string[] = [];
  lines.push('## 归因报告');
  lines.push('');
  lines.push(`- runId: ${meta.runId}`);
  lines.push(`- 契约 hash: ${meta.contractHash ?? '（缺席）'}`);
  lines.push(`- 生成时间: ${meta.generatedAt}`);
  if (rows.length === 0) {
    lines.push('');
    lines.push('无归因行（flag off 或该 run 未产生质量事件）');
    return lines.join('\n');
  }
  lines.push('');
  lines.push('### 分组计数');
  lines.push('');
  lines.push('| alarm | 行数 |');
  lines.push('| --- | --- |');
  const byAlarm = new Map<string, number>();
  for (const r of rows) byAlarm.set(r.alarm, (byAlarm.get(r.alarm) ?? 0) + 1);
  for (const [alarm, n] of [...byAlarm.entries()].sort()) lines.push(`| ${alarm} | ${n} |`);
  lines.push('');
  lines.push('### label TopN');
  lines.push('');
  const byLabel = new Map<string, number>();
  for (const r of rows) byLabel.set(r.label, (byLabel.get(r.label) ?? 0) + 1);
  const top = [...byLabel.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  for (const [label, n] of top) lines.push(`- ${label}: ${n}`);
  lines.push('');
  lines.push('### 明细行');
  lines.push('');
  for (const r of rows) {
    const dim = r.dimension ? ` dimension=${r.dimension}` : '';
    const sev = r.severity ? ` severity=${r.severity}` : '';
    const chap = r.chapterNo !== null ? ` chapterNo=${r.chapterNo}` : '';
    lines.push(`- [${r.createdAt}] ${r.alarm} label=${r.label}${dim}${sev}${chap}`);
  }
  return lines.join('\n');
}
