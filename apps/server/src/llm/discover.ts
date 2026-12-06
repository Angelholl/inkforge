import type { LlmProtocol } from './presets';
import { ProviderError } from './types';

/** 模型发现结果：supported=false 表示端点不支持 /v1/models（UI 回退手填）。 */
export interface DiscoveredModels {
  supported: boolean;
  models: string[];
}

/**
 * 模型发现探针（S2-A）：GET ${baseUrl}/models（Anthropic 兼容形态）。
 * 一次性语义（D3''）：不 import retry/withRetry——超时/网络错→ProviderError network，不重试。
 * key 安全（D4''）：keyRef 只用于请求头，日志/错误文案零回传。
 */
export async function listModels(
  prof: { baseUrl: string; keyRef: string },
  timeoutMs = 10000,
  protocol: LlmProtocol = 'anthropic', // S4-D：缺省 anthropic=既有调用方零破坏（probe.ts 由 S4-T 补传）
): Promise<DiscoveredModels> {
  const url = `${prof.baseUrl.trim().replace(/\/+$/, '')}/models`;
  // S4-D：协议感知鉴权头——openai 兼容端点（DeepSeek/SiliconFlow）要求 Bearer
  const headers: Record<string, string> =
    protocol === 'openai'
      ? { 'content-type': 'application/json', Authorization: `Bearer ${prof.keyRef}` }
      : { 'x-api-key': prof.keyRef, 'anthropic-version': '2023-06-01' };
  let resp: Response;
  try {
    resp = await fetch(url, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error', // 钉死：拒绝跟随，key 不跨源重放（anthropic.ts 先例）
    });
  } catch (e) {
    // undici 网络层失败 cause（如 ECONNREFUSED）并入 message 才可定位（沿 anthropic.ts:89-91 先例）
    const cause = (e as { cause?: { code?: string; message?: string } } | null | undefined)?.cause;
    const detail = cause?.code ?? cause?.message;
    // S4-D 改写（注明）：前缀 anthropic network error: → 协议无关 models network error:
    throw new ProviderError(`models network error: ${(e as Error).message}${detail ? `（${detail}）` : ''}`, 'network');
  }
  if (resp.status === 404 || resp.status === 405) return { supported: false, models: [] }; // 端点不存在=回退手填
  if (!resp.ok) {
    const text = await resp.text().catch(() => '');
    throw new ProviderError(`anthropic http ${resp.status}: ${text.slice(0, 200)}`, 'other', resp.status);
  }
  // 2xx：Anthropic 形态 { data: [{ id }] } 或裸 string[]；解析不出 → 空列表
  let body: unknown;
  try {
    body = await resp.json();
  } catch {
    return { supported: true, models: [] };
  }
  const models = Array.isArray(body)
    ? body.filter((m): m is string => typeof m === 'string')
    : Array.isArray((body as { data?: unknown })?.data)
      ? ((body as { data: unknown[] }).data
          .map((m) => (typeof m === 'object' && m !== null ? (m as { id?: unknown }).id : undefined))
          .filter((m): m is string => typeof m === 'string'))
      : [];
  return { supported: true, models };
}
