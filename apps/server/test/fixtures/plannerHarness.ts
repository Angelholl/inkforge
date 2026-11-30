import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app';
import { loadConfig } from '../../src/config';
import { openDb } from '../../src/db/open';
import { createMockProvider } from '../../src/llm/mock';
import type { CompletionRequest, LlmProvider } from '../../src/llm/types';

// DEC-2026-1130-02：程序化生成 N 块蓝图文本，outline / imitation 两侧共用一份。
export function blueprintText(chapters: number): string {
  return Array.from(
    { length: chapters },
    (_, i) => `# ${i + 1}\nGOAL: 第${i + 1}章目标\nBEATS:\n- 节拍一\n- 节拍二\nHOOK: 钩子${i + 1}`,
  ).join('\n');
}

/** 捕获式外传请求的精简形状（预算 / 超时 / signal 断言用）。 */
export interface CapturedReq {
  maxOutputTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
}

// DEC-2026-1130-02：按调用序返回 texts，并按序收集外传请求。
export function makeCapturing(texts: string[]): { provider: LlmProvider; calls: CapturedReq[] } {
  const calls: CapturedReq[] = [];
  let i = 0;
  const provider: LlmProvider = {
    complete: async (req) => {
      calls.push({ maxOutputTokens: req.maxOutputTokens, timeoutMs: req.timeoutMs, signal: req.signal });
      return { text: texts[i++], usage: { promptTokens: 0, completionTokens: 0 }, finishReason: 'stop' };
    },
  };
  return { provider, calls };
}

/** buildCapturingApp 的 planner 外传请求（完整 CompletionRequest，含 meta），供预算钉值断言读取。 */
export const capturedRequests: CompletionRequest[] = [];

// DEC-2026-1130-02：独立 tmpdir 夹具库 ＋ 捕获式 plannerProvider；用例末 app.close() 一并清库。
export async function buildCapturingApp(blocks: number): Promise<FastifyInstance> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-planner-harness-'));
  const config = loadConfig({
    STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
    STRATA_API_KEY: 'strata',
    STRATA_MODEL: 'iq3_xxs',
    INKFORGE_DATA_DIR: dir,
  });
  const db = openDb(path.join(config.dataDir, 'inkforge.db'));
  const plannerProvider: LlmProvider = {
    complete: async (req) => {
      capturedRequests.push(req);
      return {
        text: blueprintText(blocks),
        usage: { promptTokens: 0, completionTokens: 0 },
        finishReason: 'stop',
      };
    },
  };
  const app = await buildApp({
    config,
    provider: createMockProvider({ summarize: { text: 'harness' } }),
    summarizerProvider: createMockProvider({ summarize: { text: 'harness' } }),
    plannerProvider,
    db,
    inlineQueue: true,
  });
  app.addHook('onClose', async () => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* Windows 锁瞬态 */
    }
  });
  return app;
}
