const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([429, 500, 502, 503, 504, 529]); // 现值沿用=零行为变化
export const FAST_FAIL_STATUSES: ReadonlySet<number> = new Set([401, 403]);
export const MAX_RETRIES = 2;

const FAST_FAIL_NETWORK_CODES: ReadonlySet<string> = new Set(['ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'ETIMEDOUT']);

export function isTransientStatus(status: number): boolean {
  return TRANSIENT_STATUSES.has(status);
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
