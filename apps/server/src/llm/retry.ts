const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const FAST_FAIL_STATUSES: ReadonlySet<number> = new Set([401, 403]);
export const MAX_RETRIES = 2;

const FAST_FAIL_NETWORK_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT']);

/** 瞬态判定（S4-R0 扩容，沿旧计划 :221 挂账）：408 超时 + 429 限流 + 全 5xx（500-599）。 */
export function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}

/** redirect:'error' 的 undici 拒绝跟随错误（Node v24.21.0 实测：TypeError('fetch failed')，
 *  cause.message='unexpected redirect'，无 cause.code——DEC-2026-1206-04 结案）→ 快速失败。
 *  形态以 anthropic.test 既有 redirect 用例 + retry.test 单测钉死；Node 升级若改 undici 错误形态，单测即哨兵。 */
export function isRedirectRejection(e: unknown): boolean {
  return (e as { cause?: { message?: unknown } } | null | undefined)?.cause?.message === 'unexpected redirect';
}

export function isFastFailStatus(status: number): boolean {
  return FAST_FAIL_STATUSES.has(status);
}

/** fetch 网络层错误且 cause.code ∈ {ECONNREFUSED, ECONNRESET, ENOTFOUND, ETIMEDOUT} → 连接拒绝类，快速失败 */
export function isFastFailNetworkError(e: unknown): boolean {
  const cause = (e as { cause?: { code?: unknown } } | null | undefined)?.cause;
  return typeof cause?.code === 'string' && FAST_FAIL_NETWORK_CODES.has(cause.code);
}

export function retryDelayMs(attempt: number): number {
  return 500 * 2 ** attempt + Math.floor(Math.random() * 250);
}

/** attempt 0..MAX_RETRIES 共 3 次；!isRetryable(e) 直接抛；间隔 retryDelayMs(attempt)；耗尽抛最后错误 */
export async function withRetry<T>(
  fn: (attempt: number) => Promise<T>,
  isRetryable: (e: unknown) => boolean,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      return await fn(attempt);
    } catch (e) {
      lastError = e;
      if (!isRetryable(e)) throw e;
    }
    if (attempt < MAX_RETRIES) await sleep(retryDelayMs(attempt));
  }
  throw lastError;
}
