import { z } from 'zod';
import type { StepName } from '@inkforge/shared';
import { readSettingsFile } from './settings';
import { readProvidersFile, migrateLegacyToProviders, deriveLegacyProviders } from './llm/providers-file';
import type { ProvidersFile } from './llm/providers-file';

export type RoleName = 'planner' | 'drafter' | 'qc' | 'rewriter' | 'summarizer' | 'refiner';

export interface ProviderConfig {
  name: 'local' | 'cloud';
  baseURL: string;
  apiKey: string;
  model: string;
  contextWindow: number;
  maxOutput: number;
  supportsJsonSchema: boolean;
  /** Card-07：思考模式强制开关（env INKFORGE_LLM_THINKING，on/off；缺省=不注入字段维持现状）。 */
  thinking?: 'on' | 'off';
}

interface DraftBudgets {
  hardRules: number;
  worldview: number;
  characters: number;
  styleRules: number;
  styleDims: number;
  freqTerms: number; // DEC-2026-1125-03①：高频词常注槽（draft/rewrite 600、8k 档 0）
  methodSlot?: number; // DEC-2026-1202-01：常驻方法论槽（默认档 800、8k 档 0；可选，缺省 0=不产槽，同 prev2Tail 口径）
  operator?: number; // ②层指导槽（L2-OPERATOR）：draft 档 400、8k 档 0；可选，缺省 0=不产槽（同 methodSlot/prev2Tail 口径）
  blueprint: number;
  continuity: number;
  prevTail: number;
  prev2Tail?: number; // DEC-2026-1202-03：次前章锚（可选，缺省 0=不产槽；draft8k 显式 0 守卫）
  fewShot: number;
  task: number;
}

export interface CompactBudgets {
  hardRules: number;
  contractPrefix: number; // 契约稳定前缀（styleRules 1000+styleDims 1600+freqTerms 600 现行三槽合计=3200）
  task: number;
  prevTail: number;   // DEC-2026-1202-03 维持 4000 勿改
  prev2Tail: number;  // DEC-2026-1202-03 维持 500 勿改
  operator?: number;  // L2 operator 槽联动（guidanceActive 时 400）
}

const BUDGETS_DRAFT_COMPACT: CompactBudgets = {
  hardRules: 500,
  contractPrefix: 3200,
  task: 1200,
  prevTail: 4000,  // DEC-2026-1202-03：维持前章 4000 不回退（勿改）
  prev2Tail: 500,  // DEC-2026-1202-03：次前章尾 500（勿改）
  operator: 400,   // L2 同开时 operator 槽（OPERATOR_SLOT_BUDGET 同值）
};

interface QcBudgets {
  hardRules: number;
  draft: number;
  blueprint: number;
  continuity: number;
}

interface RewriteBudgets {
  hardRules: number;
  styleRules: number;
  styleDims: number;
  freqTerms: number; // DEC-2026-1125-03①
  fewShot: number;
  original: number;
  findings: number;
  factBaseline: number;
  task: number;
  memory?: number; // ④层作者记忆槽（L4-MEM）：可选，缺省 0=不产槽（同 methodSlot 口径）
}

interface PlannerBudgets {
  hardRules: number;
  continuity: number;
  prevTail: number;
  task: number;
}

interface OutlineBudgets {
  hardRules: number;
  worldview: number;
  characters: number;
  outline: number;
  task: number;
}

export interface AppConfig {
  port: number;
  dataDir: string;
  mock: boolean;
  providers: { local: ProviderConfig; cloud?: ProviderConfig };
  roles: Record<RoleName, { provider: 'local' | 'cloud'; model: string }>;
  /** S1-A：profile 真值源（providers.json 解析/迁移产物）；providers/roles 为其兼容桥投影。 */
  llm: ProvidersFile;
  budgets: {
    draft: DraftBudgets;
    draftDigest: DraftBudgets; // L1 二阶段 #1（WDIGEST）摘要重排档：仅 worldview/task/blueprint 三键改动
    draftCompact: CompactBudgets; // ③层 compact 三件预装预算档（合计 9800；draftDigest 先例同款顶层追加）
    draft8k: DraftBudgets;
    qc: QcBudgets;
    qc8k: QcBudgets;
    rewrite: RewriteBudgets;
    planner: PlannerBudgets;
    outline: OutlineBudgets;
  };
  quality: { targetChars: number; scoreThreshold: number; minGain: number; maxRounds: number };
  timeouts: Record<Exclude<StepName, 'finalize'>, number>;
  refactor: { l1Contract: boolean; l1ContractShadow: boolean };
  wdigest: boolean; // L1 二阶段 #1（WDIGEST）：顶层字段非 refactor 组——保 config.test refactor toEqual 全字面断言零改动（D6）
  l2Operator: boolean; // 重构②算子注入开关（顶层字段先例同 wdigest/D6）
  l2OperatorShadow: boolean; // 重构②影子开关（只计算选配+事件留痕，不注入不收编）
  l3Supply: boolean; // 重构③供给收缩开关（顶层字段先例同 wdigest/D6）
  l3SupplyShadow: boolean; // 重构③影子开关（只算 compact 槽集+读数，不注入）
  l4GateBind: boolean; // 重构④门参数契约绑定开关（顶层字段先例同 wdigest/D6）
  l4GateBindShadow: boolean; // 重构④影子开关（与 L1_GATE_PARAM_DEFAULTS 差分留痕，不切流）
  l4Mem: boolean; // 重构④作者记忆开关（顶层字段先例同 wdigest/D6）
  l4MemShadow: boolean; // 重构④影子开关（只构建记忆块+读数留痕，不注入不切流）
  l4Telem: boolean; // 重构④归因遥测开关：on → attribution_log 写入+对账+报告端点出数（无 _SHADOW——遥测无正文交付面无切流语义，见计划偏离申报 D-2）
  l5QcReal: boolean; // 重构⑤审校实时查询开关（顶层字段先例同 wdigest/D6）
  l5QcRealShadow: boolean; // 重构⑤影子开关：只双取+qcSupplyShadow 读数，不改输入源
  l5Triage: boolean; // 重构⑤分诊开关：on → gate.rewrite 分支先经 LLM 四分诊（回退规则门；顶层字段先例同 wdigest/D6）
  l5TriageShadow: boolean; // 重构⑤影子开关：只跑分诊+triageShadow 读数，不消费（影子开≠切流）
  /** 往期 run 自动清理窗口（小时）：owner 令 2026-12-09（范围A全删/168h/磁盘动机/存量仅宽限期）；缺省 168=7 天，0=关闭清理。顶层字段先例同 wdigest（不进 refactor 组，保 config.test refactor 全字面断言零改动）。 */
  runRetentionHours: number;
  /** 整库快照全局上限（份）：owner 令 2026-12-09 磁盘动机；缺省 10=跨书留最近 10 份，0=关闭（仅 per-family retain）。顶层字段先例同 wdigest。 */
  backupSnapshotCap: number;
}

const envSchema = z.object({
  // S1-A：STRATA_*/CLOUD_* 改 optional——缺值不再抛错（零 profile 可启动）；env 兜底仅活在 providers.json 迁移瞬间
  STRATA_BASE_URL: z.string().min(1).optional(),
  STRATA_API_KEY: z.string().min(1).optional(),
  STRATA_MODEL: z.string().min(1).optional(),
  INKFORGE_PORT: z.coerce.number().int().positive().default(8787),
  INKFORGE_DATA_DIR: z.string().default('data'),
  INKFORGE_MOCK: z.string().default('0'),
  INKFORGE_RUN_RETENTION_HOURS: z.coerce.number().int().min(0).default(168), // 往期 run 自动清理窗口（小时）：缺省 168=7 天，0=关闭（owner 令 2026-12-09；min(0) 非 positive，使 0 合法表关闭）
  INKFORGE_BACKUP_SNAPSHOT_CAP: z.coerce.number().int().min(0).default(10), // 整库快照全局上限（份）：owner 令 2026-12-09 磁盘动机；缺省留最近 10，0=关闭（仅 per-family retain）
  INKFORGE_CLOUD_BASE_URL: z.string().optional(),
  INKFORGE_CLOUD_API_KEY: z.string().optional(),
  INKFORGE_CLOUD_MODEL: z.string().optional(),
  INKFORGE_ROLE_PLANNER: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_ROLE_DRAFTER: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_ROLE_QC: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_ROLE_REWRITER: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_ROLE_SUMMARIZER: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_ROLE_REFINER: z.enum(['local', 'cloud']).default('local'),
  INKFORGE_LLM_THINKING: z.enum(['on', 'off']).optional(), // Card-07：缺省（unset）=零行为变化
  INKFORGE_TEST_HEARTBEAT_MS: z.string().optional(),
  INKFORGE_SUPERVISOR_BACKOFF_MS: z.string().optional(),
  INKFORGE_REFACTOR_L1_CONTRACT: z.enum(['on', 'off']).default('off'), // 重构①契约层钉版开关（缺省 off=零编译零行为变化）
  INKFORGE_REFACTOR_L1_CONTRACT_SHADOW: z.enum(['on', 'off']).default('off'), // 重构①影子快照开关（独立于钉版；影子开≠切流）
  INKFORGE_REFACTOR_L2_OPERATOR: z.enum(['on', 'off']).default('off'), // 重构②指导层算子注入开关（缺省 off=零行为变化；docs/plans/2026-12-03-l2-operators.md）
  INKFORGE_REFACTOR_L2_OPERATOR_SHADOW: z.enum(['on', 'off']).default('off'), // 重构②影子开关（只计算选配+事件留痕，不注入不收编；影子开≠切流）
  INKFORGE_REFACTOR_L1_WDIGEST: z.enum(['on', 'off']).default('off'), // L1 二阶段 #1：worldview 槽摘要化开关（缺省 off=零行为变化；docs/plans/2026-12-03-l1-wdigest.md）
  INKFORGE_REFACTOR_L3_SUPPLY: z.enum(['on', 'off']).default('off'), // 重构③供给收缩开关：on 且契约在场 → draft 装配走 compact 三件预装（缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）
  INKFORGE_REFACTOR_L3_SUPPLY_SHADOW: z.enum(['on', 'off']).default('off'), // 重构③影子开关：只算 compact 槽集+读数，不注入（影子开≠切流）
  INKFORGE_REFACTOR_L4_GATEBIND: z.enum(['on', 'off']).default('off'), // 重构④门参数契约绑定开关：on 且契约在场 → l0/shrinkGuard 四派生项从契约出件（缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）
  INKFORGE_REFACTOR_L4_GATEBIND_SHADOW: z.enum(['on', 'off']).default('off'), // 重构④影子开关：四派生项与 L1_GATE_PARAM_DEFAULTS 差分留痕，不注入（影子开≠切流）
  INKFORGE_REFACTOR_L4_MEM: z.enum(['on', 'off']).default('off'), // 重构④作者记忆开关：on → rewrite（targeted）注入作者记忆槽（原任务+原稿尾+累计 findings；缺省 off=零行为变化；docs/plans/2026-12-03-l3-supply-l4-loop.md）
  INKFORGE_REFACTOR_L4_MEM_SHADOW: z.enum(['on', 'off']).default('off'), // 重构④影子开关：只构建记忆块+memShadow 读数留痕，不注入（影子开≠切流）
  INKFORGE_REFACTOR_L4_TELEM: z.enum(['on', 'off']).default('off'), // 重构④归因遥测开关：on → attribution_log 写入+对账+报告端点出数（无 _SHADOW——遥测无正文交付面无切流语义，见计划偏离申报 D-2）
  INKFORGE_REFACTOR_L5_QCREAL: z.enum(['on', 'off']).default('off'), // 重构⑤审校实时查询开关：on → qc 输入锚走 ContextService 实时查询+供给降级链（缺省 off=零行为变化；docs/plans/2026-12-03-l5-l6-plan.md）
  INKFORGE_REFACTOR_L5_QCREAL_SHADOW: z.enum(['on', 'off']).default('off'), // 重构⑤影子开关：只双取+qcSupplyShadow 读数，不改输入源（影子开≠切流）
  INKFORGE_REFACTOR_L5_TRIAGE: z.enum(['on', 'off']).default('off'), // 重构⑤分诊开关：on → gate.rewrite 分支先经 LLM 四分诊（误报跳过/句修段修 targeted/结构 full；低置信/超时/解析失败回退规则门；缺省 off=零行为变化；docs/plans/2026-12-03-l5-l6-plan.md）
  INKFORGE_REFACTOR_L5_TRIAGE_SHADOW: z.enum(['on', 'off']).default('off'), // 重构⑤影子开关：只跑分诊+triageShadow 读数，不消费（影子开≠切流）
});

// DEC-2026-1120-04① 设定集导入「完全加载」扩槽：local contextWindow=524288、总预算≈515k 字符，
// 现槽合计≈10k，扩容余量巨大且只对长设定内容生效（短设定按实际长度取用），溢出收缩逻辑不会触发。
const BUDGETS_DRAFT: DraftBudgets = {
  hardRules: 500,
  // 64K 上下文参考：长章 ~15000 字 / 短章 ≤16000 字；worldview 常数保持 20000，供日后调参。
  worldview: 20000, // DEC-2026-1121-01：16000→20000（owner 令，长设定集余量不足）
  characters: 8000,
  styleRules: 1000,
  styleDims: 1600,
  freqTerms: 600, // DEC-2026-1125-03①
  methodSlot: 800,
  operator: 400, // ②层 volatile 短句槽（契约×位置选配，OPERATOR_SLOT_BUDGET 同值） // DEC-2026-1202-01：常驻方法论槽，注入 beat-pacing 要点（毛颖调研 #3）
  blueprint: 1000,
  continuity: 2500,
  prevTail: 4000, // 续写质量批（owner 2026-12-01 拍板）：对齐 planner :150 prevTail 4000 tail——取证 T2：ch6 全文 5947 字仅 ~1/4 入窗，声线/承接供给过薄
  prev2Tail: 500, // DEC-2026-1202-03（owner 2026-12-02 拍板）：维持前章 4000 不回退，追加次前章尾 500 补跨章衔接锚
  fewShot: 5000, // Task-06（DEC-2026-1201-01）：席位 3→6×窗口 800 → 预算 2500→5000（算术自检 6×(5+800)+术语表≤66≈4896<5000 无截断）
  task: 1200, // Task-07（DEC-2026-1201-01）：铁则块加尺度行+高频词块后算术 ≈882<1200 无截断
};

// L1 二阶段 #1（WDIGEST）预算重排档：worldview 20000→3000（摘要 ≤2000 字+余量），省出预算给 task 1200→3000、blueprint 1000→3000
// （毛颖调研 #1「扩到 3000+」；首轮灰度候选值，观测后可调）。仅动三键=单变量灰度归因（章程 G2② 不混归因），其余九键与 BUDGETS_DRAFT 逐值同。
const BUDGETS_DRAFT_DIGEST: DraftBudgets = {
  hardRules: 500,
  worldview: 3000,
  characters: 8000,
  styleRules: 1000,
  styleDims: 1600,
  freqTerms: 600,
  methodSlot: 800,
  blueprint: 3000,
  continuity: 2500,
  prevTail: 4000,
  prev2Tail: 500,
  fewShot: 5000,
  task: 3000,
};

const BUDGETS_DRAFT_8K: DraftBudgets = {
  hardRules: 300,
  worldview: 200,
  characters: 0,
  styleRules: 0,
  styleDims: 0,
  freqTerms: 0, // DEC-2026-1125-03①：低配档与 fewShot 同族关闭（预算 0=槽内容被截空）
  methodSlot: 0,
  operator: 0, // ②层低配档关闭（预算 0=不产槽） // DEC-2026-1202-01：低配档关闭（预算 0=不产槽）
  blueprint: 500,
  continuity: 1000,
  prevTail: 800,
  prev2Tail: 0, // 8K 窗约束不动（同 Card-03 口径：低配档不吃锚增量）
  fewShot: 1000,
  task: 200,
};

const BUDGETS_QC: QcBudgets = { hardRules: 400, draft: 6000, blueprint: 500, continuity: 500 };
const BUDGETS_QC_8K: QcBudgets = { hardRules: 300, draft: 3000, blueprint: 300, continuity: 200 };
const BUDGETS_REWRITE: RewriteBudgets = {
  hardRules: 500,
  styleRules: 400,
  styleDims: 1600, // DEC-2026-1122-03①：targeted 补画像与样本槽，预算对齐 draft（:106/:110）
  freqTerms: 600, // DEC-2026-1125-03①
  fewShot: 5000, // Task-06（DEC-2026-1201-01）：与 draft 槽同步扩容（对齐注释 :140）
  original: 6000,
  findings: 800,
  factBaseline: 1000,
  task: 1200, // Task-07（DEC-2026-1201-01）：与 draft 槽同步扩容
  memory: 800, // ④层作者记忆（原任务 200+原稿尾 400+累计 findings 贪心）
};
// task 800：协议行占 ~210，世界观走独立 2000 槽（DEC-2026-1125-03）
// DEC-2026-1130-01 A 卡：continuity 3000（planner 摘要窗口 6）、prevTail 4000 keep tail（章尾承接）
const BUDGETS_PLANNER: PlannerBudgets = { hardRules: 300, continuity: 3000, prevTail: 4000, task: 800 };
// DEC-2026-1120-04① 同步扩槽（blueprint-suggest / outline-tree-suggest 槽）
const BUDGETS_OUTLINE: OutlineBudgets = { hardRules: 300, worldview: 20000, characters: 8000, outline: 8000, task: 600 }; // worldview 20000：DEC-2026-1121-01

export function pickBudgetProfile(contextWindow: number): 'draft' | 'draft8k' {
  return contextWindow <= 8192 ? 'draft8k' : 'draft';
}

export function loadConfig(env: NodeJS.ProcessEnv): AppConfig {
  const merged = { ...env, ...readSettingsFile() };
  const e = envSchema.parse(merged);
  // S1-A：providers.json 为解析新真值（文件压过 env，DEC-2026-1112-02）；缺失时迁移一次（env STRATA_* 兜底仅活在迁移瞬间）
  const existingPf = readProvidersFile();
  const pf = existingPf ?? migrateLegacyToProviders(env).file;
  const migrationMoment = existingPf === null;
  // 旧 env 投影（迁移瞬间兜底窗口 + INKFORGE_LLM_THINKING 沿用，Card-07 机制不动）
  const legacyLocal: ProviderConfig = {
    name: 'local',
    baseURL: e.STRATA_BASE_URL ?? '',
    apiKey: e.STRATA_API_KEY ?? '',
    model: e.STRATA_MODEL ?? '',
    contextWindow: 524288,
    maxOutput: 8192,
    supportsJsonSchema: false,
    ...(e.INKFORGE_LLM_THINKING ? { thinking: e.INKFORGE_LLM_THINKING } : {}),
  };
  let legacyCloud: ProviderConfig | undefined;
  if (e.INKFORGE_CLOUD_BASE_URL && e.INKFORGE_CLOUD_API_KEY && e.INKFORGE_CLOUD_MODEL) {
    legacyCloud = {
      name: 'cloud',
      baseURL: e.INKFORGE_CLOUD_BASE_URL,
      apiKey: e.INKFORGE_CLOUD_API_KEY,
      model: e.INKFORGE_CLOUD_MODEL,
      contextWindow: 200000,
      maxOutput: 8192,
      supportsJsonSchema: true,
      ...(e.INKFORGE_LLM_THINKING ? { thinking: e.INKFORGE_LLM_THINKING } : {}),
    };
  }
  // 兼容桥：profile 真值 → 旧 providers/roles 形状（S0 消费面零改动）
  const derived = deriveLegacyProviders(pf, { local: legacyLocal, cloud: legacyCloud, thinking: e.INKFORGE_LLM_THINKING });
  const local = derived.local;
  let cloud = derived.cloud;
  if (!cloud && migrationMoment) cloud = legacyCloud; // env 兜底仅活在迁移瞬间
  // roles：文件 override 优先；无 override 沿用 INKFORGE_ROLE_* env 路由（S0 兼容红线，语义同旧 roleRoute）
  const ROLE_NAMES = ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'] as const;
  const roleEnv = {
    planner: e.INKFORGE_ROLE_PLANNER,
    drafter: e.INKFORGE_ROLE_DRAFTER,
    qc: e.INKFORGE_ROLE_QC,
    rewriter: e.INKFORGE_ROLE_REWRITER,
    summarizer: e.INKFORGE_ROLE_SUMMARIZER,
    refiner: e.INKFORGE_ROLE_REFINER,
  };
  const roles = {} as Record<RoleName, { provider: 'local' | 'cloud'; model: string }>;
  for (const role of ROLE_NAMES) {
    const ov = pf.roles.overrides?.[role];
    if (ov) {
      roles[role] = derived.roles[role];
      continue;
    }
    const route = roleEnv[role];
    roles[role] = { provider: route, model: route === 'cloud' && cloud ? cloud.model : local.model };
  }
  return {
    port: e.INKFORGE_PORT,
    dataDir: e.INKFORGE_DATA_DIR,
    mock: e.INKFORGE_MOCK === '1',
    runRetentionHours: e.INKFORGE_RUN_RETENTION_HOURS,
    backupSnapshotCap: e.INKFORGE_BACKUP_SNAPSHOT_CAP,
    providers: { local, ...(cloud ? { cloud } : {}) },
    roles,
    llm: pf,
    budgets: {
      draft: BUDGETS_DRAFT,
      draftDigest: BUDGETS_DRAFT_DIGEST,
      draftCompact: BUDGETS_DRAFT_COMPACT,
      draft8k: BUDGETS_DRAFT_8K,
      qc: BUDGETS_QC,
      qc8k: BUDGETS_QC_8K,
      rewrite: BUDGETS_REWRITE,
      planner: BUDGETS_PLANNER,
      outline: BUDGETS_OUTLINE,
    },
    quality: { targetChars: 3000, scoreThreshold: 8.0, minGain: 0.05, maxRounds: 2 },
    timeouts: { draft: 3600000, qc: 900000, rewrite: 3600000, summarize: 1200000, refine: 180000 },
    refactor: {
      l1Contract: e.INKFORGE_REFACTOR_L1_CONTRACT === 'on',
      l1ContractShadow: e.INKFORGE_REFACTOR_L1_CONTRACT_SHADOW === 'on',
    },
    wdigest: e.INKFORGE_REFACTOR_L1_WDIGEST === 'on',
    l2Operator: e.INKFORGE_REFACTOR_L2_OPERATOR === 'on',
    l2OperatorShadow: e.INKFORGE_REFACTOR_L2_OPERATOR_SHADOW === 'on',
    l3Supply: e.INKFORGE_REFACTOR_L3_SUPPLY === 'on',
    l3SupplyShadow: e.INKFORGE_REFACTOR_L3_SUPPLY_SHADOW === 'on',
    l4GateBind: e.INKFORGE_REFACTOR_L4_GATEBIND === 'on',
    l4GateBindShadow: e.INKFORGE_REFACTOR_L4_GATEBIND_SHADOW === 'on',
    l4Mem: e.INKFORGE_REFACTOR_L4_MEM === 'on',
    l4MemShadow: e.INKFORGE_REFACTOR_L4_MEM_SHADOW === 'on',
    l4Telem: e.INKFORGE_REFACTOR_L4_TELEM === 'on',
    l5QcReal: e.INKFORGE_REFACTOR_L5_QCREAL === 'on',
    l5QcRealShadow: e.INKFORGE_REFACTOR_L5_QCREAL_SHADOW === 'on',
    l5Triage: e.INKFORGE_REFACTOR_L5_TRIAGE === 'on',
    l5TriageShadow: e.INKFORGE_REFACTOR_L5_TRIAGE_SHADOW === 'on',
  };
}
