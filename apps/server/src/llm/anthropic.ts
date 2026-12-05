import { ProviderError, type CompletionRequest, type CompletionResult, type LlmProvider } from './types';
import { isFastFailNetworkError, isFastFailStatus, isTransientStatus, withRetry } from './retry';
import type { ProviderConfig } from '../config';

/** stop_reason（Anthropic 词汇）归一为管线判定词汇：max_tokens → length（stitch 回路判定依赖，Card-06）。 */
function normalizeFinishReason(stopReason: string | null | undefined): string {
  if (stopReason === 'max_tokens') return 'length';
  return stopReason ?? '';
}

/** redirect:'error' 的 undici 拒绝跟随错误（cause.message='unexpected redirect'，无 cause.code）→ 快速失败。 */
function isRedirectRejection(e: unknown): boolean {
  return (e as { cause?: { message?: unknown } } | null | undefined)?.cause?.message === 'unexpected redirect';
}

/** Strata 直连（Anthropic Messages 协议，DEC-2026-1111-03）。 */
export function createAnthropicProvider(cfg: ProviderConfig): LlmProvider {
  async function rawRequest(req: CompletionRequest, signal: AbortSignal): Promise<Response> {
    const body = {
      model: req.model ?? cfg.model,
      max_tokens: req.maxOutputTokens,
      system: req.system,
      messages: [{ role: 'user', content: req.user }],
      temperature: req.temperature,
      top_p: req.topP,
      stream: !!req.onDelta,
      // Card-07：思考模式强制开关（cfg.thinking 由 env INKFORGE_LLM_THINKING 挂载；未设=不注入零行为变化）。
      // Anthropic Messages 兼容形态：off → {type:'disabled'}；on → {type:'enabled', budget_tokens:4096}。
      // 探针结论（2026-12-02，Strata 本地端点 iq3_s）：off → 仅 text 块 out=7；on → thinking+text 块 out=92，注入字段生效。
      ...(cfg.thinking === 'off'
        ? { thinking: { type: 'disabled' } }
        : cfg.thinking === 'on'
          ? { thinking: { type: 'enabled', budget_tokens: 4096 } }
          : {}),
    };
    return fetch(`${cfg.baseURL}/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': cfg.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
      signal,
      redirect: 'error', // 钉死：拒绝跟随，key 不跨源重放
    });
  }

  async function complete(req: CompletionRequest): Promise<CompletionResult> {
    const signal = AbortSignal.any([req.signal ?? AbortSignal.timeout(2 ** 30), AbortSignal.timeout(req.timeoutMs)]);
    // S0-B：流式首增量跟踪——首增量已下发再中断，重试=文本重复，改为显式 stream_interrupted 失败
    let deltaSent = false;
    const streamReq: CompletionRequest = req.onDelta
      ? { ...req, onDelta: (t) => { deltaSent = true; req.onDelta!(t); } }
      : req;
    try {
      return await withRetry(async () => {
        if (signal.aborted) throw makeAbort();
        try {
          const resp = await rawRequest(req, signal);
          if (resp.ok) {
            return streamReq.onDelta ? await consumeStream(resp, streamReq) : await consumeJson(resp);
          }
          if (!isTransientStatus(resp.status)) {
            const text = await resp.text().catch(() => '');
            throw new ProviderError(`anthropic http ${resp.status}: ${text.slice(0, 200)}`, 'other', resp.status);
          }
          throw new ProviderError(`anthropic http ${resp.status}`, 'http_500', resp.status);
        } catch (e) {
          if (e instanceof ProviderError) throw e;
          if ((e as Error).name === 'AbortError' || (e as Error).name === 'TimeoutError') throw makeAbort(e as Error);
          throw e;
        }
      }, (e) => {
        if ((e as Error).name === 'AbortError' || (e as Error).name === 'TimeoutError') return false;
        if (e instanceof ProviderError && e.status !== undefined && isFastFailStatus(e.status)) return false;
        if (e instanceof ProviderError && e.status !== undefined && !isTransientStatus(e.status)) return false; // 非瞬态 HTTP 状态（400/404 等）不重试——沿旧 kind 'other' 立抛行为（S0-B 验收修正）
        if (isFastFailNetworkError(e)) return false;
        if (e instanceof ProviderError && e.kind === 'stream_interrupted') return false;
        if (deltaSent) return false; // 流式首增量后任何失败都不重试（重试=文本重复）
        if (isRedirectRejection(e)) return false; // redirect:'error' 拒绝跟随 → 不重试（key 不跨源重放）
        return true;
      });
    } catch (e) {
      if (e instanceof ProviderError) throw e;
      if ((e as Error).name === 'AbortError' || (e as Error).name === 'TimeoutError') throw makeAbort(e as Error);
      if (deltaSent) throw new ProviderError('流式首增量后失败，不自动重试', 'stream_interrupted');
      // undici 网络层失败只给笼统 "fetch failed"，把底层 cause（如 ECONNREFUSED）并入 message 才可定位（routes /api/settings/test 依赖）
      const cause = (e as { cause?: { code?: string; message?: string } } | null | undefined)?.cause;
      const detail = cause?.code ?? cause?.message;
      throw new ProviderError(`anthropic network error: ${(e as Error).message}${detail ? `（${detail}）` : ''}`, 'network');
    }
  }

  return { complete };
}

async function consumeJson(resp: Response): Promise<CompletionResult> {
  const data = (await resp.json()) as {
    content: Array<{ type: string; text: string }>;
    stop_reason: string | null;
    usage: { input_tokens: number; output_tokens: number };
  };
  return {
    text: data.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join(''),
    usage: { promptTokens: data.usage.input_tokens, completionTokens: data.usage.output_tokens },
    finishReason: normalizeFinishReason(data.stop_reason),
  };
}

interface SseEvent {
  event: string;
  data: string;
}

async function* readSse(resp: Response): AsyncGenerator<SseEvent> {
  const body = resp.body;
  if (!body) throw new ProviderError('empty stream body', 'other');
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk as Uint8Array, { stream: true });
    const blocks = buffer.split(/\n\n/);
    buffer = blocks.pop() ?? '';
    for (const block of blocks) {
      let event = 'message';
      const dataLines: string[] = [];
      for (const line of block.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length > 0) yield { event, data: dataLines.join('\n') };
    }
  }
}

async function consumeStream(resp: Response, req: CompletionRequest): Promise<CompletionResult> {
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason = '';
  for await (const evt of readSse(resp)) {
    if (evt.event === 'message_start') {
      const msg = JSON.parse(evt.data) as { message?: { usage?: { input_tokens?: number } } };
      promptTokens = msg.message?.usage?.input_tokens ?? 0;
    } else if (evt.event === 'content_block_delta') {
      const delta = JSON.parse(evt.data) as { delta?: { type?: string; text?: string } };
      if (delta.delta?.type === 'text_delta' && delta.delta.text) {
        text += delta.delta.text;
        req.onDelta?.(delta.delta.text);
      }
    } else if (evt.event === 'message_delta') {
      const d = JSON.parse(evt.data) as { delta?: { stop_reason?: string }; usage?: { output_tokens?: number } };
      completionTokens = d.usage?.output_tokens ?? completionTokens;
      finishReason = normalizeFinishReason(d.delta?.stop_reason) || finishReason;
    } else if (evt.event === 'error') {
      // S0-B：SSE error 事件显式失败（现状被忽略=截断文本可当成功，critic 风险 #8）
      throw new ProviderError('SSE error 事件：' + evt.data.slice(0, 200), 'stream_interrupted');
    } else if (evt.event === 'message_stop') {
      break;
    }
  }
  return { text, usage: { promptTokens, completionTokens }, finishReason };
}

function makeAbort(origin?: Error): Error {
  const e = new Error(origin?.message ?? 'This operation was aborted');
  e.name = 'AbortError';
  return e;
}
