import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FAST_FAIL_STATUSES,
  MAX_RETRIES,
  TRANSIENT_STATUSES,
  isFastFailNetworkError,
  isFastFailStatus,
  isTransientStatus,
  retryDelayMs,
  withRetry,
} from '../../src/llm/retry';
import { ProviderError } from '../../src/llm/types';

describe('retry 纯函数', () => {
  it('TRANSIENT_STATUSES 现值逐字沿用 {429,500,502,503,504,529}', () => {
    expect([...TRANSIENT_STATUSES].sort((a, b) => a - b)).toEqual([429, 500, 502, 503, 504, 529]);
    expect(isTransientStatus(429)).toBe(true);
    expect(isTransientStatus(408)).toBe(false);
    expect(isTransientStatus(401)).toBe(false);
  });

  it('FAST_FAIL_STATUSES = {401,403}', () => {
    expect([...FAST_FAIL_STATUSES].sort((a, b) => a - b)).toEqual([401, 403]);
    expect(isFastFailStatus(401)).toBe(true);
    expect(isFastFailStatus(403)).toBe(true);
    expect(isFastFailStatus(500)).toBe(false);
  });

  it('isFastFailNetworkError：cause.code ∈ 连接拒绝类 → true；其他 → false', () => {
    const mk = (code: string) => Object.assign(new Error('net'), { cause: { code } });
    expect(isFastFailNetworkError(mk('ECONNREFUSED'))).toBe(true);
    expect(isFastFailNetworkError(mk('ECONNRESET'))).toBe(true);
    expect(isFastFailNetworkError(mk('ENOTFOUND'))).toBe(true);
    expect(isFastFailNetworkError(mk('ETIMEDOUT'))).toBe(true);
    expect(isFastFailNetworkError(mk('EAGAIN'))).toBe(false);
    expect(isFastFailNetworkError(new Error('plain'))).toBe(false);
    expect(isFastFailNetworkError(undefined)).toBe(false);
  });

  it('retryDelayMs：attempt0∈[500,750]、attempt1∈[1000,1250]（random 边界）', () => {
    const rnd = Math.random;
    Math.random = () => 0;
    expect(retryDelayMs(0)).toBe(500);
    expect(retryDelayMs(1)).toBe(1000);
    Math.random = () => 0.999;
    expect(retryDelayMs(0)).toBe(500 + 249);
    expect(retryDelayMs(1)).toBe(1000 + 249);
    Math.random = rnd;
  });
});

describe('withRetry', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('MAX_RETRIES=2 → 共 3 次尝试', () => {
    expect(MAX_RETRIES).toBe(2);
  });

  it('瞬态错误：重试至 3 次后抛最后错误', async () => {
    let attempts = 0;
    const p = withRetry(
      async () => {
        attempts++;
        throw new ProviderError('http 500', 'http_500', 500);
      },
      (e) => isTransientStatus((e as ProviderError).status ?? 0),
    );
    const state = p.catch(() => {});
    await vi.advanceTimersByTimeAsync(1500); // 500..750 + 余量
    await vi.advanceTimersByTimeAsync(3000); // 1000..1250 + 余量
    await state;
    expect(attempts).toBe(3);
  });

  it('isRetryable=true → 重试耗尽（共 3 次）后抛', async () => {
    let attempts = 0;
    const p = withRetry(
      async () => {
        attempts++;
        throw new ProviderError('nope', 'other', 401);
      },
      () => true,
    );
    const state = p.catch(() => {});
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(3000);
    await state;
    expect(attempts).toBe(3);
  });

  it('isRetryable=false → 直接抛第一次错误（共 1 次）', async () => {
    let attempts = 0;
    await expect(
      withRetry(
        async () => {
          attempts++;
          throw new ProviderError('fast fail', 'other', 401);
        },
        () => false,
      ),
    ).rejects.toMatchObject({ status: 401 });
    expect(attempts).toBe(1);
  });

  it('重试间隔走 retryDelayMs（attempt 间隔 ≥ 500/1000）', async () => {
    const stamps: number[] = [];
    const p = withRetry(
      async () => {
        stamps.push(vi.getMockedSystemTime()?.getTime() ?? Date.now());
        throw new Error('x');
      },
      () => true,
    );
    const done = p.catch(() => {});
    await vi.advanceTimersByTimeAsync(1500);
    await vi.advanceTimersByTimeAsync(3000);
    await done;
    expect(stamps.length).toBe(3);
    expect(stamps[1]! - stamps[0]!).toBeGreaterThanOrEqual(500);
    expect(stamps[2]! - stamps[1]!).toBeGreaterThanOrEqual(1000);
  });
});
