import { createAnthropicProvider } from './anthropic';
import { createOpenAiProvider } from './openai';
import { listModels } from './discover';
import { getPreset } from './presets';
import { ProviderError } from './types';
import type { LlmProfile } from './providers-file';
import type { ProviderConfig } from '../config';

/** 卡 S2-B 钉值：轻探活短超时（不涉及模型加载） / 真测长超时（>84.9s 冷启动先例 + 余量；不得沿用 10s）。 */
export const PROBE_TIMEOUT_MS = 10000;
export const REALTEST_TIMEOUT_MS = 180000;

export interface LayeredTestResult {
  probe: { ok: boolean; detail: string }; // detail：'GET /models 200（N 个模型）' / '404（不支持发现，不影响连通）' 等
  realTest: { ok: boolean; detail: string; latencyMs: number }; // detail：成功含回包内容标记；失败含 cause.code/message
}

/**
 * 双层连接测试（卡 S2-B）：层1 listModels 轻探活（D3B 分流：network=不通短路；任意 HTTP 状态=可达即通）+
 * 层2 createAnthropicProvider().complete() 极小 chat 真测（REALTEST_TIMEOUT_MS 总预算，D4B）。
 * 真测失败是数据不是异常：testProfile 不 throw（D5B）；detail 文案零 key（keyRef 只进请求头）。
 */
export async function testProfile(prof: LlmProfile): Promise<LayeredTestResult> {
  // ── 层1 探活（PROBE_TIMEOUT_MS，零 retry——listModels 自身一次性语义）──
  let probe: LayeredTestResult['probe'];
  try {
    const disc = await listModels(prof, PROBE_TIMEOUT_MS, prof.protocol);
    probe = disc.supported
      ? { ok: true, detail: `GET /models 200（${disc.models.length} 个模型）` }
      : { ok: true, detail: '404（不支持发现，不影响连通）' };
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'network') {
      // 超时/网络错 → 连通不成立，短路不发 chat（用例4）
      return {
        probe: { ok: false, detail: e.message },
        realTest: { ok: false, detail: 'skip（探活未通过）', latencyMs: 0 },
      };
    }
    // kind 'other' 带任何 HTTP status（401/403 等）→ 端点可达=连通成立（D3B）；key 问题由真测层暴露
    const status = e instanceof ProviderError && e.status !== undefined ? e.status : '?';
    probe = { ok: true, detail: `GET /models ${status}（可达）` };
  }

  // ── 层2 真测（极小 chat；投影沿 resolve.ts provider 投影先例，name 钉 'local'）──
  const preset = getPreset(prof.presetId);
  const cfg: ProviderConfig = {
    name: 'local',
    baseURL: prof.baseUrl,
    apiKey: prof.keyRef,
    model: prof.model,
    contextWindow: prof.overrides?.contextWindow ?? preset.defaultContextWindow,
    maxOutput: prof.overrides?.maxOutput ?? preset.defaultMaxOutput,
    supportsJsonSchema: false, // 全仓零消费方（S1-B 钉 false）
  };
  // S4-T：层2 按协议分支——openai 走 /chat/completions（S4-O），缺省 anthropic 零漂移
  const provider = prof.protocol === 'openai' ? createOpenAiProvider(cfg) : createAnthropicProvider(cfg);
  const started = Date.now();
  try {
    const r = await provider.complete({
      system: 'ping',
      user: 'ping',
      temperature: 0,
      topP: 1,
      maxOutputTokens: 1,
      timeoutMs: REALTEST_TIMEOUT_MS,
      meta: { step: 'draft' },
    });
    return {
      probe,
      realTest: { ok: true, detail: `chat ok：${r.text.slice(0, 50)}`, latencyMs: Date.now() - started },
    };
  } catch (e) {
    // ProviderError 任何 kind → 数据形态失败，不 throw（D5B）；message 含 cause.code（如 anthropic http 401）
    const detail = e instanceof Error ? e.message : '真测失败';
    return { probe, realTest: { ok: false, detail, latencyMs: Date.now() - started } };
  }
}
