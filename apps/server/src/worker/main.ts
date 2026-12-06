import fs from 'node:fs';
import path from 'node:path';
import { migrate } from '../db/migrate';
import { openDb } from '../db/open';
import { acquireLock } from '../singleinstance';
import { takeoverStaleSteps } from '../db/repositories/runs';
import { runQueueLoop } from './queue';
import type { AppConfig } from '../config';
import type { LlmProvider } from '../llm/types';
import type { PipelineRole, RoleProviders } from '../pipeline/chapter';

/** S0-C（bug②）：按角色构造 provider 表——生产 worker 与测试共用同一注入语义（S3-A 双进程测试复用）。
 *  create 可选（测试注入 mock）；缺省 mock 开关优先，否则按 resolveRole(config, role).protocol 建 anthropic/openai（S4-F）。
 *  非 mock 时注入 labels（mock 分支缺省 → roleLabel() 回 'local'，现状一致）。 */
export async function buildRoleProviders(config: AppConfig, create?: (role: PipelineRole) => LlmProvider): Promise<RoleProviders> {
  const { resolveRole } = await import('../llm/resolve');
  const { createDefaultMockProvider } = await import('../llm/mock');
  const { createAnthropicProvider } = await import('../llm/anthropic');
  const { createOpenAiProvider } = await import('../llm/openai'); // S4-F：openai 分支（动态 import 沿既有手法破 queue↔main 静态环）
  const mk = (role: PipelineRole): LlmProvider => {
    if (create) return create(role);
    if (config.mock) return createDefaultMockProvider();
    const rr = resolveRole(config, role);
    return rr.protocol === 'openai' ? createOpenAiProvider(rr.provider) : createAnthropicProvider(rr.provider);
  };
  const providers: RoleProviders = {
    drafter: mk('drafter'),
    qc: mk('qc'),
    rewriter: mk('rewriter'),
    summarizer: mk('summarizer'),
  };
  if (!config.mock) {
    // S1-B 起 label=`${profileId}:${model}`（RoleProviders.labels 已同步放宽 string，无需 cast）
    const label = (role: PipelineRole) => resolveRole(config, role).label;
    providers.labels = {
      drafter: label('drafter'),
      qc: label('qc'),
      rewriter: label('rewriter'),
      summarizer: label('summarizer'),
    };
  }
  return providers;
}

/** worker 入口：acquireLock(worker 锁) → openDb+migrate → 写 worker.pid → ready → 循环（T17 接管前空转）。 */
async function main(): Promise<void> {
  const dataDir = process.env.INKFORGE_DATA_DIR ?? 'data';
  const lock = acquireLock(dataDir, 'worker.lock');
  try {
    const db = openDb(path.join(dataDir, 'inkforge.db'));
    migrate(db);
    const taken = takeoverStaleSteps(db, 30000); // 接管死亡 worker 的 inflight 步
    if (taken > 0) console.log('[worker] takeover stale steps:', taken);
    fs.writeFileSync(path.join(dataDir, 'worker.pid'), String(process.pid));
    if (typeof process.send === 'function') process.send({ type: 'ready' });
    if (process.env.INKFORGE_WORKER_EXIT_ZERO === '1') {
      process.exit(0);
    }
    const { loadConfig } = await import('../config');
    const config = loadConfig(process.env);
    const providers = await buildRoleProviders(config);
    await runQueueLoop({ db, provider: providers.drafter, providers, config, emit: (e) => { if (typeof process.send === 'function') process.send(e); } }); // IPC 上行（S4-E2）
  } catch (e) {
    console.error('[worker] fatal:', (e as Error).message);
    process.exit(1);
  } finally {
    void lock;
  }
}

// 模块被 import（测试复用 buildRoleProviders）时不启动 main；仅作为入口直接运行时才启动
if (process.env.INKFORGE_TEST_NO_MAIN !== '1') void main();
