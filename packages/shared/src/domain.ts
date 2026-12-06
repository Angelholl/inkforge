export const CHAPTER_KINDS = ['original', 'draft', 'revised', 'final', 'manual_edit'] as const;

export const DIMENSIONS = [
  '设定一致',
  '人物一致',
  '情节推进',
  '文风贴合',
  '节奏',
  '结尾钩子',
  '重复度',
] as const;

export type ChapterKind = (typeof CHAPTER_KINDS)[number];

export type RunStatus = 'queued' | 'running' | 'paused' | 'cancelled' | 'done' | 'failed';

export type StepName = 'draft' | 'qc' | 'rewrite' | 'summarize' | 'finalize' | 'refine';

export type StepStatus = 'queued' | 'inflight' | 'done' | 'failed' | 'skipped';

export type ChapterStatus = 'planned' | 'drafting' | 'in_qc' | 'needs_human' | 'done';

export interface BeatRequirement {
  text: string;
  keywords: string[];
  /** 落地分级（DEC-2026-1120-10）：apply/落地格来源写入；缺省=常规必含节拍（beat_coverage 行为零改动） */
  grade?: 'H' | 'L';
  /** 条目来源（DEC-2026-1122-01）：mandate=书级落地策略合成，l0 最小牙放宽仅对此生效；缺省=旧条目（卡源），JSON.parse 往返透传 */
  source?: 'card' | 'mandate';
}

export interface ChapterBlueprint {
  goal: string;
  beats: string[];
  mustHaveBeats: BeatRequirement[];
  bannedTopics: string[];
}

export interface Finding {
  dimension: string;
  severity: 'blocker' | 'major' | 'minor';
  quote: string;
  comment: string;
}

export type RunEvent =
  | { type: 'run.status'; runId: string; status: RunStatus; ts: string }
  | {
      type: 'step.status';
      runId: string;
      chapterNo: number;
      step: StepName;
      attempt: number;
      status: StepStatus;
      ts: string;
    }
  | { type: 'step.delta'; runId: string; chapterNo: number; step: StepName; text: string; ts: string }
  | { type: 'run.notice'; runId: string; code: 'guidance_minimal_safe' | 'guidance_skipped' | 'guidance_shadow' | 'supply_skipped' | 'supply_shadow' | 'gate_params_skipped' | 'gate_params_shadow' | 'supply_manual' | 'triage_skipped' | 'triage_false_positive' | 'triage_shadow' | 'config_hot_reload_invalid'; message: string; ts: string }; // ③层供给收缩两 code+⑤层 supply_manual+⑤层分诊三 code（附加式，web 非穷举消费零破坏；docs/plans/2026-12-03-l3-supply-l4-loop.md、2026-12-03-l5-l6-plan.md）| S4-E1 追加 'config_hot_reload_invalid'：章边界热载校验失败保留旧份时发射（queue.ts processRun）
