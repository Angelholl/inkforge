import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { buildApp } from '../../src/app';
import { createDefaultMockProvider } from '../../src/llm/mock';

/**
 * JC#3 特征化测试（setErrorHandler 迁移前钉死）：非 NoProfileError 的 500 默认形态。
 * 500 默认形态=Fastify v5.12.8 默认 handler 序列化形状 {statusCode, error, message}
 * （探针实证复刻逻辑 16 案字节一致——迁移后 handler 复刻须保此形态不变）。
 * 其余五类形态既有网已覆盖，本文件只补 500 缺口：
 * 400 校验（66 处断言）/ 503 零 profile（api.test.ts:170-211）/ 502 refine（settings-import.test.ts:450+）/
 * degraded 200（fusion-gate.test.ts:112 provider 抛错场景）/ warnings 201（character-instantiate.test.ts:43+）。
 */

const LEGAL_ENV = {
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
};

describe('JC#3 错误形态特征化：非 NoProfileError → 500 默认形态', () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  let bookId: string;
  const savedC = process.env.INKFORGE_CONFIG_FILE;
  const savedP = process.env.INKFORGE_PROVIDERS_FILE;

  beforeAll(async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'inkforge-jc3-500-'));
    process.env.INKFORGE_CONFIG_FILE = path.join(dir, 'config.json');
    process.env.INKFORGE_PROVIDERS_FILE = path.join(dir, 'providers.json');
    // STRATA_* legacy 迁移 → resolveRole 过（或 mock 豁免）；plannerProvider 注入缝接管实际调用
    const config = loadConfig({ ...LEGAL_ENV, INKFORGE_DATA_DIR: dir });
    const throwingPlanner = { ...createDefaultMockProvider(), complete: async () => { throw new Error('boom'); } };
    app = await buildApp({ config, provider: createDefaultMockProvider(), plannerProvider: throwingPlanner });
    const created = await app.inject({ method: 'POST', url: '/api/books', payload: { title: 'JC#3 500 形态书' } });
    expect(created.statusCode).toBe(201);
    bookId = (created.json() as { id: string }).id;
  });

  afterAll(async () => {
    await app.close();
    if (savedC === undefined) delete process.env.INKFORGE_CONFIG_FILE;
    else process.env.INKFORGE_CONFIG_FILE = savedC;
    if (savedP === undefined) delete process.env.INKFORGE_PROVIDERS_FILE;
    else process.env.INKFORGE_PROVIDERS_FILE = savedP;
  });

  it('planner complete 抛通用错误 → 500 {statusCode:500, error:"Internal Server Error", message:"boom"}', async () => {
    const r = await app.inject({ method: 'POST', url: `/api/books/${bookId}/blueprint-suggest`, payload: { chapterNo: 1 } });
    expect(r.statusCode).toBe(500);
    expect(r.json()).toEqual({ statusCode: 500, error: 'Internal Server Error', message: 'boom' });
  });
});
