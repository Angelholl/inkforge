import { ProviderError, type CompletionRequest, type CompletionResult, type LlmProvider } from './types';
import { isFastFailNetworkError, isFastFailStatus, isRedirectRejection, isTransientStatus, withRetry } from './retry';
import { readSse } from './anthropic';
import type { ProviderConfig } from '../config';

/** OpenAI 兼容端点（DeepSeek/Ollama/SiliconFlow 等，DEC-2026-1206-02 Q1）。 */
export function createOpenAiProvider(cfg: ProviderConfig): LlmProvider {
  async function rawRequest(req: CompletionRequest, signal: AbortSignal): Promise<Response> {
    const body: Record<string, unknown> = {
      model: req.model ?? cfg.model,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
      max_tokens: req.maxOutputTokens,
      temperature: req.temperature,
      top_p: req.topP,
      stream: !!req.onDelta,
    };
    if (req.onDelta) body.stream_options = { include_usage: true }; // D2：DeepSeek/SiliconFlow 末 chunk 带 usage，Ollama 忽略未知键
    return fetch(`${cfg.baseURL}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${cfg.apiKey}`,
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
            throw new ProviderError(`openai http ${resp.status}: ${text.slice(0, 200)}`, 'other', resp.status);
          }
          throw new ProviderError(`openai http ${resp.status}`, 'http_500', resp.status);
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
      throw new ProviderError(`openai network error: ${(e as Error).message}${detail ? `（${detail}）` : ''}`, 'network');
    }
  }

  return { complete };
}

async function consumeJson(resp: Response): Promise<CompletionResult> {
  const data = (await resp.json()) as {
    choices: Array<{ message: { content: string | null }; finish_reason: string | null }>;
    usage: { prompt_tokens: number; completion_tokens: number };
  };
  return {
    text: data.choices[0]?.message.content ?? '',
    usage: { promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0 },
    finishReason: data.choices[0]?.finish_reason ?? '',
  };
}

async function consumeStream(resp: Response, req: CompletionRequest): Promise<CompletionResult> {
  let text = '';
  let promptTokens = 0;
  let completionTokens = 0;
  let finishReason = '';
  for await (const evt of readSse(resp)) {
    if (evt.data === '[DONE]') break;
    const chunk = JSON.parse(evt.data) as {
      choices?: Array<{ delta?: { content?: string | null }; finish_reason?: string | null }>;
      usage?: { prompt_tokens: number; completion_tokens: number } | null;
      error?: { message?: string };
    };
    // 流式错误帧显式失败（对齐 anthropic :159-161 语义：截断文本可当成功是 critic 风险）
    if (chunk.error !== undefined && chunk.error !== null) {
      throw new ProviderError('openai SSE error：' + JSON.stringify(chunk.error).slice(0, 200), 'stream_interrupted');
    }
    const choice = chunk.choices?.[0];
    if (choice?.delta?.content) {
      text += choice.delta.content;
      req.onDelta?.(choice.delta.content);
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
    if (chunk.usage) {
      promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
      completionTokens = chunk.usage.completion_tokens ?? completionTokens;
    }
  }
  return { text, usage: { promptTokens, completionTokens }, finishReason };
}

function makeAbort(origin?: Error): Error {
  const e = new Error(origin?.message ?? 'This operation was aborted');
  e.name = 'AbortError';
  return e;
}
