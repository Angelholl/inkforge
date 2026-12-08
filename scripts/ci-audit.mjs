// CI 发版审计门（基线钉住式）——v0.3.0 首发，CI run 48041786215 Audit 段红后立。
// HAZARD: advisory 库是移动靶——本钉值沿 release-inventory.mjs 纪律：禁随手改数，重录须留注释为证。
// 背景：依赖面自 v0.2.6 零变更（pnpm-lock.yaml 未动），但 advisory 库新增发布 6 条
// （1 low / 4 moderate / 1 high，全经 @fastify/static>glob 传递）→ `pnpm audit --prod` 自带退出码 1
// 致整段红（0.2.6 时代零 advisory 退出码 0 侥幸绿——门语义从未区分「零漏洞」与「退出码」）。
// 本门 = 只拦「新增」：基线集合外 advisory 出现、或任一 severity 计数超基线 → FAIL；
// 基线项消失（被修复/撤回）仅 WARN 提示重录。
// v0.3.0 首录（2026-12-08，本地与 CI run 48041786215 六条逐位一致）：
//   high=GHSA-cf2h-pxjq-68xw（minimatch）
//   moderate=GHSA-qxr8-q827-836c（glob）/ GHSA-c859-jr93-m5j4（minimatch）/ GHSA-hqmv-qgp3-jx75（minimatch）/ GHSA-c6wh-w8c3-cv3g（glob）
//   low=GHSA-3924-r96c-gp9w（minimatch）
//   high minimatch 项已呈报 owner 裁「存量不碰」（沿 S0-S3 验收 audit 基线口径）。
import { spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const BASELINE_IDS = new Set([
  'GHSA-cf2h-pxjq-68xw',
  'GHSA-qxr8-q827-836c',
  'GHSA-c859-jr93-m5j4',
  'GHSA-hqmv-qgp3-jx75',
  'GHSA-3924-r96c-gp9w',
  'GHSA-c6wh-w8c3-cv3g',
]);
const BASELINE_COUNTS = { info: 0, low: 1, moderate: 4, high: 1, critical: 0 };

// 官方 registry 有 audit 端点（npmmirror 无）；CI 默认 registry 即 npmjs，显式传保本地同跑。
function runAuditJson() {
  const r = spawnSync('pnpm audit --prod --json --registry=https://registry.npmjs.org', {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    shell: true,
  });
  return r.stdout ?? '';
}

let audit = null;
for (let attempt = 1; attempt <= 2 && !audit; attempt++) {
  let parsed = null;
  try {
    parsed = JSON.parse(runAuditJson());
  } catch {
    parsed = null;
  }
  if (parsed && parsed.metadata && parsed.metadata.vulnerabilities) {
    audit = parsed;
    break;
  }
  if (attempt === 1) {
    console.log('[ci-audit] 首次解析失败（端点抖动？），15s 后重试（沿原步骤 sleep 15 语义）');
    await delay(15000);
  }
}
if (!audit) {
  console.error('CI_AUDIT_FAIL: pnpm audit --json 输出不可解析（端点/网络）');
  process.exit(1);
}

const counts = audit.metadata.vulnerabilities;
const advs = Object.values(audit.advisories ?? {});
const currentIds = advs.map((v) => v.github_advisory_id).filter(Boolean);
const newIds = currentIds.filter((id) => !BASELINE_IDS.has(id));
const exceeded = Object.keys(BASELINE_COUNTS).filter((k) => (counts[k] ?? 0) > BASELINE_COUNTS[k]);
const disappeared = [...BASELINE_IDS].filter((id) => !currentIds.includes(id));

console.log(`[ci-audit] counts=${JSON.stringify(counts)} advisories=${advs.length}`);
if (disappeared.length) {
  console.log(`[ci-audit] WARN 基线项消失（被修复/撤回？沿 inventory 纪律重录钉值）: ${disappeared.join(', ')}`);
}
if (newIds.length || exceeded.length) {
  console.error(
    `CI_AUDIT_FAIL 新增=${JSON.stringify(newIds)} 超基线=${JSON.stringify(exceeded.map((k) => `${k}:${counts[k] ?? 0}>${BASELINE_COUNTS[k]}`))}`,
  );
  process.exit(1);
}
console.log('[ci-audit] PASS 基线内（零新增）');