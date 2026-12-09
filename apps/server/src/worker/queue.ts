import type { RunEvent } from '@inkforge/shared';
import type { Database } from '../db/open';
import type { AppConfig } from '../config';
import type { LlmProvider } from '../llm/types';
import { backupBook, maybePruneSnapshots } from '../db/backup';
import { getRun, resumePoint, updateRunStatus, takeoverStaleSteps } from '../db/repositories/runs';
import { getChapter, setChapterStatus } from '../db/repositories/chapters';
import { runChapterPipeline, type RoleProviders } from '../pipeline/chapter';
import { loadHotReload } from '../llm/providers-file';
import { maybeRunDailyReconcile } from '../contract/reconcile';
import { maybeRunPrune } from '../db/repositories/runCleanup';
import { ensureMandateBeat } from '../pipeline/mandate';
import { runPolishChapter } from '../pipeline/polish';
import { keepSystemAwake } from '../power';

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export interface QueueDeps {
  db: Database;
  provider: LlmProvider;
  /** S0-C 角色路由透传（缺省=管线内全角色回落 provider，向后兼容） */
  providers?: RoleProviders;
  config: AppConfig;
  emit: (e: RunEvent) => void; // S4-E1：never → RunEvent（R2 挂账接线；E2 消费此类型）
}

/**
 * concurrency=1 队列：取最早 queued/running run → backupBook → 逐章顺序执行（章内复用 resumePoint）。
 * pause：run.status='paused' → 当前章完成后退出（不 abort 当前请求）；/resume 置 queued 后继续。
 * cancel：轮询到 cancelled → abort 当前章 → run cancelled，剩余章节无 step 行。
 * 章失败（provider 重试耗尽）→ 章 needs_human → run failed，停止续跑后续章（E 防护，owner 2026-12-01 拍板：堵死一律停，skipFailures 不再消费）。
 */
export async function runQueueLoop(deps: QueueDeps, signal?: AbortSignal): Promise<void> {
  const { db } = deps;
  const staleMs = Number(process.env.INKFORGE_STALE_MS ?? 30000);
  for (;;) {
    if (signal?.aborted) return;
    takeoverStaleSteps(db, staleMs); // 周期性接管死亡 worker 的 inflight 步
    maybeRunDailyReconcile(db, deps.config); // G1 每日对账（D4：DB day 锚+60s 节流；内部吞错）
    maybeRunPrune(db, deps.config); // 往期 run 自动清理（owner 令 2026-12-09：60s 节流+终态白名单+未评分盲评豁免+VACUUM；内部吞错）
    maybePruneSnapshots(`${deps.config.dataDir}/backups`, deps.config.backupSnapshotCap); // 整库快照全局帽（owner 令 2026-12-09 磁盘动机：10min 节流+吞错）
    const row = db
      .prepare("SELECT id FROM runs WHERE status IN ('queued','running') ORDER BY created_at, rowid LIMIT 1")
      .get() as { id: string } | undefined;
    if (!row) {
      await sleep(500);
      continue;
    }
    await processRun(deps, row.id);
  }
}

async function processRun(deps: QueueDeps, runId: string): Promise<void> {
  const { db, provider, config } = deps;
  const run = getRun(db, runId)!;
  if (run.status === 'queued') {
    backupBook(db, run.bookId, `${config.dataDir}/backups/${run.bookId}`);
    updateRunStatus(db, runId, 'running', { startedAt: new Date().toISOString() });
  }
  const ac = new AbortController();
  // cancel 轮询：服务侧把 run 置 cancelled → 本地 abort 当前章（pause 不 abort）
  const poll = setInterval(() => {
    const cur = getRun(db, runId);
    if (!cur || cur.status === 'cancelled') ac.abort();
  }, 400);
  keepSystemAwake(true); // 活跃章阻止睡眠
  try {
    for (let no = run.chapterScope.from; no <= run.chapterScope.to; no++) {
      if (ac.signal.aborted) break;
      // S3-A 章边界热载（mock 不热载 D-S3-2；读改写同步无 await；停链行 D-S3-1 现值零触碰）
      if (!config.mock) {
        const hr = loadHotReload(config.llm);
        if (hr.changed) {
          config.llm = hr.file; // 章边界整体替换=章内不变
          if (deps.providers) {
            // D-S3-3：worker 注入缝路径重建（动态 import 避免静态环 queue↔main 触发入口副作用）
            const { buildRoleProviders } = await import('./main');
            deps.providers = await buildRoleProviders(config);
          }
          // D-S3-4：app_meta upsert（settings.ts writeScoreThreshold 同手法），键名钉死
          db.prepare("INSERT INTO app_meta(key, value) VALUES('worker_config_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
            String(hr.file.configVersion),
          );
        } else if (hr.invalid) {
          console.error('[queue] 配置热载无效，保留上一份有效配置：' + hr.invalid); // 运维日志留痕保留
          deps.emit({ type: 'run.notice', runId, code: 'config_hot_reload_invalid', message: hr.invalid, ts: new Date().toISOString() }); // S4-E1：R2 挂账接线（修正旧计划 :889 不可编译片段）
        }
      }
      const chapter = getChapter(db, run.bookId, no);
      if (!chapter || !chapter.blueprint) continue;
      if (run.kind === 'polish') {
        // 批量校对（B10）：按 kind 分支，无 resumePoint 概念（本章一遍三 pass）
        try {
          await runPolishChapter({ db, provider, config, emit: () => {}, ...(deps.providers ? { providers: deps.providers } : {}) }, { runId, bookId: run.bookId, chapterNo: no, signal: ac.signal });
        } catch (e) {
          const aborted = ac.signal.aborted || (e as Error).name === 'AbortError';
          if (aborted) break;
          setChapterStatus(db, chapter.id, 'needs_human');
          // E 防护（owner 2026-12-01 拍板）：堵死一律停，skipFailures 不再消费（字段保留，DB/GUI 兼容）
          updateRunStatus(db, runId, 'failed', { endedAt: new Date().toISOString(), error: `章 ${no} 异常堵死：${(e as Error).message}` });
          return;
        }
        const curPolish = getRun(db, runId)!;
        if (curPolish.status === 'paused' || curPolish.status === 'cancelled') break;
        continue;
      }
      const resume = resumePoint(db, runId, chapter.id);
      if (!resume) continue; // 本章已完成
      ensureMandateBeat(db, run.bookId, no); // polish run 已在上方按 kind 分支 continue，此处仅 pipeline 路径到达（DEC-2026-1122-01）
      let outcome: Awaited<ReturnType<typeof runChapterPipeline>> | undefined;
      try {
        outcome = await runChapterPipeline({ db, provider, providers: deps.providers, config, emit: () => {} }, { runId, bookId: run.bookId, chapterNo: no, signal: ac.signal, resumeFrom: resume });
      } catch (e) {
        const aborted = ac.signal.aborted || (e as Error).name === 'AbortError';
        if (aborted) break;
        // E 防护（owner 2026-12-01 拍板）：堵死一律停，skipFailures 不再消费（字段保留，DB/GUI 兼容）
        setChapterStatus(db, chapter.id, 'needs_human');
        updateRunStatus(db, runId, 'failed', { endedAt: new Date().toISOString(), error: `章 ${no} 异常堵死：${(e as Error).message}` });
        return;
      }
      // 纵深防御：E 后管线不再产 needs_human，此判兜底（真实堵死路径=上方 catch）
      const chRow = getChapter(db, run.bookId, no)!;
      if (outcome.status === 'needs_human' || chRow.status === 'needs_human') {
        updateRunStatus(db, runId, 'failed', { endedAt: new Date().toISOString(), error: `章 ${no} 堵死（needs_human），停止续跑后续章` });
        return;
      }
      const cur = getRun(db, runId)!;
      if (cur.status === 'paused' || cur.status === 'cancelled') break;
    }
    const cur = getRun(db, runId)!;
    if (cur.status === 'running') {
      updateRunStatus(db, runId, 'done', { endedAt: new Date().toISOString() });
    }
  } finally {
    clearInterval(poll);
    keepSystemAwake(false); // 空闲恢复
  }
}
