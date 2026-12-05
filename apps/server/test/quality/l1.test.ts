import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config';
import { runL1Qc, verifyQuote } from '../../src/quality/l1';
import { createMockProvider } from '../../src/llm/mock';
import type { LlmProvider } from '../../src/llm/types';

const config = loadConfig({
  STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
  STRATA_API_KEY: 'strata',
  STRATA_MODEL: 'iq3_xxs',
});

const DRAFT = '他推开门。雨停了。庭院里的积水映着月光。少年穿过回廊来到书房。';

const GOOD_QC = `OVERALL: 7
---
SEVERITY: blocker
DIMENSION: 设定一致
QUOTE: 他推开门
COMMENT: 与连续性表冲突：上章末门已被封死
---
SEVERITY: major
DIMENSION: 节奏
QUOTE: 雨停了
COMMENT: 开篇收束过快
---
SEVERITY: minor
DIMENSION: 结尾钩子
QUOTE: 来到书房
COMMENT: 收尾平缓`;

describe('runL1Qc', () => {
  it('附录 D 文样 → findings 3 条、overall 7、repaired false', async () => {
    const p = createMockProvider({ qc: { text: GOOD_QC } });
    const r = await runL1Qc({ provider: p, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '前情', round: 0, chapterNo: 1 });
    expect(r.findings.length).toBe(3);
    expect(r.overall).toBe(7);
    expect(r.repaired).toBe(false);
    expect(r.invalidQuotes).toBe(0);
  });

  it('坏格式后修复重试一次 → repaired true 且 findings 正确', async () => {
    const p = createMockProvider({ qc: { sequence: [{ text: '坏格式输出' }, { repeat: { text: GOOD_QC } }] } });
    const r = await runL1Qc({ provider: p, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(r.repaired).toBe(true);
    expect(r.findings.length).toBe(3);
    expect(r.overall).toBe(7);
  });

  it('quote 不在 draft 中 → 丢弃该条且 invalidQuotes===1', async () => {
    const badQuote = GOOD_QC.replace('QUOTE: 他推开门', 'QUOTE: 这句话不在正文里出现');
    const p = createMockProvider({ qc: { text: badQuote } });
    const r = await runL1Qc({ provider: p, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(r.findings.length).toBe(2);
    expect(r.invalidQuotes).toBe(1);
  });

  it('quote 换行差异（双侧去空白核验）→ findings 保留、invalidQuotes===0（续写质量批 C）', async () => {
    const nlQuote = GOOD_QC.replace('QUOTE: 他推开门', 'QUOTE: 他推开\n门');
    const p = createMockProvider({ qc: { text: nlQuote } });
    const r = await runL1Qc({ provider: p, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(r.findings.length).toBe(3);
    expect(r.invalidQuotes).toBe(0);
  });

  it('verifyQuote 单元（续写质量批 C）', () => {
    expect(verifyQuote(DRAFT, '')).toBe(false);
    expect(verifyQuote('', '他推开门')).toBe(false);
    expect(verifyQuote(DRAFT, '他推开\n门')).toBe(true);
    expect(verifyQuote(DRAFT, '他推开门')).toBe(true);
  });

  it('invalidQuotes>0 → warnings 恰 1 条且含「1 条」（续写质量批 C）', async () => {
    const badQuote = GOOD_QC.replace('QUOTE: 他推开门', 'QUOTE: 这句话不在正文里出现');
    const p = createMockProvider({ qc: { text: badQuote } });
    const r = await runL1Qc({ provider: p, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(r.invalidQuotes).toBe(1);
    expect(r.warnings.length).toBe(1);
    expect(r.warnings[0]).toContain('1 条');
  });

  it('qc 请求携带输出协议与待审正文标记', async () => {
    const seen: string[] = [];
    const p = createMockProvider({ qc: { text: GOOD_QC } });
    const wrapper = { complete: async (req: Parameters<typeof p.complete>[0]) => { seen.push(req.user); return p.complete(req); } };
    await runL1Qc({ provider: wrapper, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(seen[0]).toContain('OVERALL');
    expect(seen[0]).toContain('SEVERITY:');
    expect(seen[0]).toContain('【待审正文开始】');
    expect(seen[0]).toContain('设定一致');
    expect(seen[0]).toContain('不要输出 JSON');
  });

  it('修复重试请求同样携带协议', async () => {
    const seen: string[] = [];
    const p = createMockProvider({ qc: { sequence: [{ text: '坏格式' }, { repeat: { text: GOOD_QC } }] } });
    const wrapper = { complete: async (req: Parameters<typeof p.complete>[0]) => { seen.push(req.user); return p.complete(req); } };
    await runL1Qc({ provider: wrapper, config }, { draft: DRAFT, blueprintText: '目标', continuityText: '', round: 0 });
    expect(seen[1]).toContain('OVERALL');
  });

  it('S0-C 用例2（bug③）：qc=cloud → 装配窗口/输出预算取 cloud 档（200000-8192-500 上限不超额、maxOutput 取 cloud）', async () => {
    const cloudConfig = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
      STRATA_API_KEY: 'strata',
      STRATA_MODEL: 'iq3_xxs',
      INKFORGE_CLOUD_BASE_URL: 'http://cloud.local',
      INKFORGE_CLOUD_API_KEY: 'ck',
      INKFORGE_CLOUD_MODEL: 'cloud-m',
      INKFORGE_ROLE_QC: 'cloud',
    });
    cloudConfig.providers.cloud!.maxOutput = 4096; // 手工钉异值区分 local 8192（红：旧行为恒 8192）
    const reqs: Array<Parameters<LlmProvider['complete']>[0]> = [];
    const p = createMockProvider({ qc: { text: GOOD_QC } });
    const wrapper = { complete: async (req: Parameters<typeof p.complete>[0]) => { reqs.push(req); return p.complete(req); } };
    const bigDraft = '他推开门。'.repeat(34000); // 306000 字：超 cloud 装配上限，触发截断
    await runL1Qc({ provider: wrapper, config: cloudConfig }, { draft: bigDraft, blueprintText: '目标', continuityText: '', round: 0 });
    expect(reqs[0].maxOutputTokens).toBe(4096);
    // 注：qc 各槽 budgetChars（400/6000/500/500）先于总预算截断，200000 窗下 qc 档位与 local 相同，
    // 装配窗口上限差异不可观——窗口可观测分档由用例5（8k→qc8k）钉死；本用例钉 maxOutput 按角色解析。
  });

  it('S0-C 用例5（bug③）：qc=cloud 8k 档（contextWindow 8000）→ qc8k 预算分档且 maxOutput 取 cloud', async () => {
    const cloudConfig = loadConfig({
      STRATA_BASE_URL: 'http://127.0.0.1:47831/v1',
      STRATA_API_KEY: 'strata',
      STRATA_MODEL: 'iq3_xxs',
      INKFORGE_CLOUD_BASE_URL: 'http://cloud.local',
      INKFORGE_CLOUD_API_KEY: 'ck',
      INKFORGE_CLOUD_MODEL: 'cloud-m',
      INKFORGE_ROLE_QC: 'cloud',
    });
    cloudConfig.providers.cloud!.contextWindow = 8000;
    cloudConfig.providers.cloud!.maxOutput = 2000;
    const reqs: Array<Parameters<LlmProvider['complete']>[0]> = [];
    const p = createMockProvider({ qc: { text: GOOD_QC } });
    const wrapper = { complete: async (req: Parameters<typeof p.complete>[0]) => { reqs.push(req); return p.complete(req); } };
    const longDraft = '他推开门。'.repeat(1200); // 6000 字：qc 档 draft 槽 6000 可全收；qc8k 档 draft 槽 3000 → 截半
    await runL1Qc({ provider: wrapper, config: cloudConfig }, { draft: longDraft, blueprintText: '目标', continuityText: '', round: 0 });
    expect(reqs[0].maxOutputTokens).toBe(2000); // 旧行为恒 local 8192（红）
    expect(reqs[0].system.length + reqs[0].user.length).toBeLessThanOrEqual(8000 - 2000 - 500); // 8k 装配上限（红：旧行为按 507596）
  });
});
