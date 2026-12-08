import fs from 'node:fs';
import path from 'node:path';
import type { EventEmitter } from 'node:events';
import Fastify, { type FastifyInstance } from 'fastify';
import { NoProfileError } from './llm/resolve';
import { migrate } from './db/migrate';
import { openDb, type Database } from './db/open';
import { registerRoutes, type RouteState } from './http/routes';
import { failStaleDistillJobs } from './style/distill-job';
import { runQueueLoop } from './worker/queue';
import type { AppConfig } from './config';
import type { LlmProvider } from './llm/types';

export interface BuildAppOptions {
  config?: AppConfig;
  provider?: LlmProvider;
  /** planner 角色注入缝（测试注 mock；缺省走 createRoleProvider(config,'planner')） */
  plannerProvider?: LlmProvider;
  /** summarizer 角色注入缝（风格蒸馏 HTTP 端点测试注 mock；缺省走 createRoleProvider(config,'summarizer')） */
  summarizerProvider?: LlmProvider;
  /** refiner 角色注入缝（设定集精炼 HTTP 端点测试注 mock；缺省走 createRoleProvider(config,'refiner')） */
  refinerProvider?: LlmProvider;
  db?: Database;
  /** true=服务进程内跑并发=1 队列（测试/单进程模式）；生产由 worker 子进程跑 */
  inlineQueue?: boolean;
  /** S4-E2：SSE 事件总线注入缝（index.ts 传跨进程桥 bus；缺省内部新建） */
  bus?: EventEmitter;
}

/**
 * 构建 Fastify 应用。无 config/provider/db 时仅挂 health（T00 最小形态）；
 * 齐备时挂全部 REST/SSE 路由（T14）。
 */
export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  // JC#3（backlog）：NoProfileError → 503 全局收敛——消除 routes.ts llmGuard 12 处重复 try/catch 站点。
  // 其余错误逐字复刻 Fastify v5.12.8 默认 handler 形态（状态码规则 [400,599] + reply.send(error) 序列化；
  // 探针实证 16 案含字符串状态码/headers/同步 throw/Promise reject 字节一致——零行为改变）。
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof NoProfileError) {
      reply.code(503).send({ error: error.message }); // 响应体形状契约=原 llmGuard（api.test.ts 零 profile 503 断言钉死）
      return;
    }
    const res = reply.raw;
    let statusCode = res.statusCode;
    statusCode = statusCode >= 400 && statusCode <= 599 ? statusCode : 500;
    // error != null 守卫沿 fastify 5.12.8 setErrorHeaders 原样（评审修正：throw null 边角不偏离默认 handler）
    const e = error as (Error & { headers?: unknown; statusCode?: unknown; status?: unknown }) | null;
    if (e != null) {
      if (e.headers !== undefined) reply.headers(e.headers as Record<string, string>);
      if ((e.statusCode as number) >= 400 && (e.statusCode as number) <= 599) statusCode = e.statusCode as number;
      else if ((e.status as number) >= 400 && (e.status as number) <= 599) statusCode = e.status as number;
    }
    reply.code(statusCode).send(error);
  });
  app.get('/api/health', async () => ({ ok: true, version: '0.3.0' }));
  if (!opts.config || !opts.provider) return app;

  const db = opts.db ?? openDb(path.join(opts.config.dataDir, 'inkforge.db'));
  migrate(db);
  failStaleDistillJobs(db); // 蒸馏 job 是进程内异步：重启即失败，别让轮询端点挂着 running
  const state: RouteState = {
    db,
    config: opts.config,
    provider: opts.provider,
    plannerProvider: opts.plannerProvider,
    summarizerProvider: opts.summarizerProvider,
    refinerProvider: opts.refinerProvider,
    bus: opts.bus ?? new (await import('node:events')).EventEmitter(), // S4-E2：可注入
    runAborts: new Map(),
  };
  await registerRoutes(app, state);
  if (opts.inlineQueue) {
    const queueAbort = new AbortController();
    app.addHook('onClose', async () => queueAbort.abort());
    void runQueueLoop({ db, provider: opts.provider, config: opts.config, emit: () => {} }, queueAbort.signal);
  }
  void fs.existsSync;
  return app;
}
