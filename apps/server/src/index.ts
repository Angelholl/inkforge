import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { buildApp } from './app';
import { loadConfig } from './config';
import { acquireLock, SingleInstanceError } from './singleinstance';
import { spawnWorkerSupervisor, isRunEvent, type SupervisorHandle } from './worker/supervisor';
import { createDefaultMockProvider } from './llm/mock';
import { createAnthropicProvider } from './llm/anthropic';
import * as providersFile from './llm/providers-file';
import { eraseLegacyKeyFields, shouldEraseLegacyKeys } from './llm/legacy-key-erase';

const WORKER_ENTRY = process.env.INKFORGE_WORKER_ENTRY ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'worker/main.ts');

const port = Number(process.env.INKFORGE_PORT ?? 8787);
let supervisor: SupervisorHandle | null = null;
let lock: { release(): void } | null = null;

async function main(): Promise<void> {
  const config = loadConfig(process.env); // 缺值不再抛错：零 profile 可启动（providers.json 迁移/兜底，见 llm/providers-file.ts）
  // R3/R4：service 启动 v1→v2 加密重写（幂等；全已前缀零字节变化；worker 不挂）
  providersFile.rewriteProvidersEncryptionAtStartup();
  // H1=a（Task-05）+ HR-2 扩域（DEC-2026-1207-03③）：D-4-C 三门过 → 擦 config.json/inkforge.env 明文 key 字段（含旧 %APPDATA% 迁移源）；门不过 warn 不擦不阻断启动（worker 不擦——R4 同款纪律）
  const eraseGate = shouldEraseLegacyKeys();
  if (eraseGate.erase) {
    const erased = eraseLegacyKeyFields();
    if (erased.erasedConfig || erased.erasedEnv) {
      console.log('[key-erase] 已擦除 config.json/inkforge.env 明文 key 字段');
    }
    if (erased.erasedLegacyConfig || erased.erasedLegacyEnv) {
      console.log('[key-erase] 已擦除旧 %APPDATA% 迁移源明文 key 字段（HR-2 扩域）');
    }
  } else {
    console.warn('[key-erase] D-4-C 擦除前置门未过，legacy 明文 key 未擦除：', eraseGate.reason);
  }
  try {
    lock = acquireLock(config.dataDir);
  } catch (e) {
    if (e instanceof SingleInstanceError) {
      console.log('another instance holds lock, exiting');
      process.exit(0);
    }
    throw e;
  }
  const bus = new EventEmitter();
  supervisor = spawnWorkerSupervisor({
    entryPath: WORKER_ENTRY,
    env: process.env,
    onMessage: (m) => { if (isRunEvent(m)) bus.emit(m.runId, m); }, // S4-E2：跨进程事件桥（仅上行，worker 不订阅下行）
  });
  const provider = config.mock ? createDefaultMockProvider() : createAnthropicProvider(config.providers.local);
  const app = await buildApp({ config, provider, bus });
  await app.listen({ port, host: '127.0.0.1' });
  console.log(`[inkforge] service on http://127.0.0.1:${port} (mock=${config.mock})`);

  const shutdown = async () => {
    await supervisor?.stop();
    lock?.release();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('[inkforge] fatal:', (e as Error).message);
  process.exit(1);
});
