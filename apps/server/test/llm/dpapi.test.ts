import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decryptKey,
  encryptKey,
  injectDpapiFfiForTest,
  isEncryptedKeyRef,
  type DpapiFfi,
} from '../../src/llm/dpapi';

// 卡 B2-01：DPAPI 加密原语模块回归测试（先红后绿；真 DPAPI 例仅平台门 skipIf，规约 9）。
const PREFIX = 'dpapi:v1:';
const SRC_PATH = fileURLToPath(new URL('../../src/llm/dpapi.ts', import.meta.url));

afterEach(() => {
  injectDpapiFfiForTest(null);
  vi.restoreAllMocks();
});

/** 临时改写 process.platform（模块调用期读取，mock 后恢复原描述符）。 */
function withPlatform<T>(platform: string, fn: () => T): T {
  const desc = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value: platform, configurable: true, writable: true });
  try {
    return fn();
  } finally {
    if (desc) Object.defineProperty(process, 'platform', desc);
  }
}

const fail = (code: number) => ({ ok: false as const, code });

/**
 * MARK 前缀假 FFI：unprotect 只认 MARK 开头的「密文」（哨兵往返可成功），其余一律失败
 * → 触发 R8「密文与当前环境不匹配」分支（规约 8 第二类）。
 */
function markFfi(failCode: number): DpapiFfi {
  const MARK = Buffer.from('MARK');
  return {
    protect: (plain) => ({ ok: true, data: Buffer.concat([MARK, plain]) }),
    unprotect: (data) =>
      data.subarray(0, 4).equals(MARK) ? { ok: true, data: data.subarray(4) } : fail(failCode),
  };
}

function b64Ref(content: Buffer | string): string {
  return PREFIX + Buffer.from(content).toString('base64');
}

/** 断言解密失败结果对象：reason 非空且含错误码或映射文案，且零明文子串。 */
function expectDecryptFailed(r: { ok: true; plain: string } | { ok: false; reason: string }, secret?: string): string {
  if (r.ok) throw new Error('期望 ok:false，实际 ok:true');
  expect(r.reason.length).toBeGreaterThan(0);
  expect(r.reason).toMatch(/错误码|密文无效|参数无效|DPAPI|不匹配|不可达/);
  if (secret) expect(r.reason).not.toContain(secret);
  return r.reason;
}

describe('dpapi 导出面与透传语义（全平台）', () => {
  it('encryptKey 空串 → 空串', () => {
    expect(encryptKey('')).toBe('');
  });

  it('isEncryptedKeyRef 前缀判定', () => {
    expect(isEncryptedKeyRef(PREFIX + 'abc')).toBe(true);
    expect(isEncryptedKeyRef('sk-plain')).toBe(false);
    expect(isEncryptedKeyRef('')).toBe(false);
    expect(isEncryptedKeyRef('dpapi:v2:abc')).toBe(false);
  });

  it('decryptKey 非前缀恒透传（全平台，不触 FFI）', () => {
    expect(decryptKey('sk-plain')).toEqual({ ok: true, plain: 'sk-plain' });
    expect(decryptKey('')).toEqual({ ok: true, plain: '' });
    expect(decryptKey('dpapi:v2:legacy')).toEqual({ ok: true, plain: 'dpapi:v2:legacy' });
  });
});

describe('win32 门与注入假 FFI（确定性分支）', () => {
  it('非 win32：encryptKey 返回原样明文 + console.warn', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    withPlatform('linux', () => {
      expect(encryptKey('sk-secret-abc')).toBe('sk-secret-abc');
    });
    expect(warn).toHaveBeenCalled();
  });

  it('非 win32：decryptKey 非前缀 ok / 前缀 ok:false', () => {
    withPlatform('linux', () => {
      expect(decryptKey('sk-plain')).toEqual({ ok: true, plain: 'sk-plain' });
      const r = decryptKey(b64Ref('anything'));
      if (r.ok) throw new Error('非 win32 前缀 ref 应 ok:false');
      expect(r.reason).toContain('非 Windows');
    });
  });

  it('win32：encrypt 失败 = 硬失败抛错（不静默降级，规约 9），reason 零 key 子串', () => {
    const ffi: DpapiFfi = {
      protect: () => fail(13),
      unprotect: () => fail(13),
    };
    withPlatform('win32', () => {
      injectDpapiFfiForTest(() => ffi);
      expect(() => encryptKey('sk-topsecret')).toThrow(/密文无效或熵不匹配/);
    });
  });

  it('win32：decrypt 失败（自检也失败）→ R8「DPAPI 不可达」+ 错误码', () => {
    const ffi: DpapiFfi = {
      protect: () => fail(87),
      unprotect: () => fail(87),
    };
    withPlatform('win32', () => {
      injectDpapiFfiForTest(() => ffi);
      const reason = expectDecryptFailed(decryptKey(b64Ref('junk-cipher')), 'sk-topsecret');
      expect(reason).toContain('DPAPI 不可达');
      expect(reason).toContain('错误码 87');
    });
  });

  it('win32：R8 自检成功 → 「密文与当前环境不匹配（换机或换用户）」', () => {
    withPlatform('win32', () => {
      injectDpapiFfiForTest(() => markFfi(13));
      const reason = expectDecryptFailed(decryptKey(b64Ref('foreign-cipher')));
      expect(reason).toContain('换机或换用户');
      expect(reason).toContain('错误码 13');
    });
  });

  it('R8 分类结果进程内缓存：自检仅首次失败执行（规约 8）', () => {
    let protectCalls = 0;
    const ffi: DpapiFfi = {
      protect: () => {
        protectCalls += 1;
        return fail(87);
      },
      unprotect: () => fail(87),
    };
    withPlatform('win32', () => {
      injectDpapiFfiForTest(() => ffi);
      const ref = b64Ref('junk-cipher');
      const r1 = decryptKey(ref);
      const r2 = decryptKey(ref);
      if (r1.ok || r2.ok) throw new Error('两次都应失败');
      expect(r1.reason).toBe(r2.reason);
      expect(protectCalls).toBe(1);
    });
  });

  it('垃圾 base64 → ok:false（reason 非空）', () => {
    const ffi: DpapiFfi = {
      protect: () => fail(87),
      unprotect: () => fail(87),
    };
    withPlatform('win32', () => {
      injectDpapiFfiForTest(() => ffi);
      expectDecryptFailed(decryptKey(PREFIX + '###not-base64###'));
      expectDecryptFailed(decryptKey(PREFIX));
    });
  });
});

describe('真 DPAPI 往返（仅 win32，规约 9：win32 上失败 = FAIL 非 skip）', () => {
  const tmpDirs: string[] = [];
  const mkTmp = (tag: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dpapi-b201-' + tag + '-'));
    tmpDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    for (const dir of tmpDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(process.platform !== 'win32')('真往返：前缀、零明文子串、decrypt 相等、两次产物不同', () => {
    const plain = 'sk-test-123';
    const c1 = encryptKey(plain);
    const c2 = encryptKey(plain);
    expect(c1.startsWith(PREFIX)).toBe(true);
    expect(c1).not.toContain(plain);
    expect(c2).not.toContain(plain);
    // 记录性钉测：DPAPI 随机盐 → 同明文两次产物不同（服务 D-4-B 依据）。
    expect(c1).not.toBe(c2);
    const r1 = decryptKey(c1);
    const r2 = decryptKey(c2);
    if (!r1.ok || !r2.ok) throw new Error('真 DPAPI 往返失败: ' + (r1.ok ? (r2.ok ? 'r2 异常' : r2.reason) : r1.reason));
    expect(r1.plain).toBe(plain);
    expect(r2.plain).toBe(plain);
  });

  it.skipIf(process.platform !== 'win32')('跨目录解密：tmpA 加密 → 密文移 tmpB → decrypt 成功（§8 搬迁相容）', () => {
    const plain = 'sk-migrate-跨目录-secret';
    const cipher = encryptKey(plain);
    const dirA = mkTmp('a');
    const dirB = mkTmp('b');
    const fileA = path.join(dirA, 'key.ref');
    const fileB = path.join(dirB, 'key.ref');
    fs.writeFileSync(fileA, cipher, 'utf8');
    fs.copyFileSync(fileA, fileB); // 模拟数据根搬迁：路径变化不影响解密（blob 绑 user SID+machine，不含路径）
    const moved = fs.readFileSync(fileB, 'utf8');
    const r = decryptKey(moved);
    if (!r.ok) throw new Error('跨目录解密失败: ' + r.reason);
    expect(r.plain).toBe(plain);
  });

  it.skipIf(process.platform !== 'win32')('验收①零拷贝视图扰动：≥2000 次堆扰动后密文逐字节相等且可解（抓 use-after-free）', () => {
    const longSecret = 'sk-live-' + 'A1b2C3d4'.repeat(640); // ~5KB 明文
    const c = encryptKey(longSecret);
    const snapshot = Buffer.from(c, 'utf8');
    for (let i = 0; i < 2000; i += 1) {
      const v = 'sk-perturb-' + i + '-' + 'x'.repeat(i % 64);
      const e = encryptKey(v);
      const d = decryptKey(e);
      if (!d.ok || d.plain !== v) throw new Error('扰动循环解密失败 at ' + i);
    }
    expect(Buffer.from(c, 'utf8').equals(snapshot)).toBe(true);
    const r = decryptKey(c);
    if (!r.ok) throw new Error('扰动后解密失败: ' + r.reason);
    expect(r.plain).toBe(longSecret);
  });

  it('验收②出参钉测：源码含 koffi.decode、不含 view 类零拷贝 API（规约 5）', () => {
    const src = fs.readFileSync(SRC_PATH, 'utf8');
    expect(src).toContain('koffi.decode');
    expect(src).not.toContain('koffi.view');
  });

  it.skipIf(process.platform !== 'win32')(
    '验收③LocalFree 泄漏压测：≥10⁴ 次加解密，末段 2000 次 RSS 增量 <2MB 且末段增幅 < 首段增幅',
    () => {
      // 预热 500 次（JIT/GC 稳态），再正式 10⁴ 次分段采样。
      for (let i = 0; i < 500; i += 1) {
        const e = encryptKey('sk-warm-' + i);
        if (!decryptKey(e).ok) throw new Error('预热失败 at ' + i);
      }
      const rss0 = process.memoryUsage().rss;
      let rssMid = 0;
      for (let i = 0; i < 10_000; i += 1) {
        const e = encryptKey('sk-leak-' + i);
        const d = decryptKey(e);
        if (!d.ok) throw new Error('压测解密失败 at ' + i);
        if (i === 7_999) rssMid = process.memoryUsage().rss;
      }
      const rssEnd = process.memoryUsage().rss;
      const firstSeg = rssMid - rss0; // 首段 8000 次
      const lastSeg = rssEnd - rssMid; // 末段 2000 次
      console.info('[dpapi leak] rss0=%d mid=%d end=%d firstSeg(8000)=%d lastSeg(2000)=%d', rss0, rssMid, rssEnd, firstSeg, lastSeg);
      expect(lastSeg).toBeLessThan(2 * 1024 * 1024); // 卡面硬线：末段增量 <2MB（漏 LocalFree≈364B/次会破线）
      // 趋势断言（卡面：CI 波动大允许放宽阈值但保留趋势）：首段可测时，末段增幅 < 首段增幅。
      if (firstSeg > 0) expect(lastSeg).toBeLessThan(firstSeg);
    },
    180_000,
  );

  it.skipIf(process.platform !== 'win32')(
    '验收④模糊测试：≥10⁵ 随机 blob（16-64 字节、前缀/非前缀混合）全部返回结果对象、不崩、<60s',
    () => {
      const t0 = Date.now();
      for (let i = 0; i < 100_000; i += 1) {
        const len = 16 + (i % 49); // 16-64 字节
        const blob = Buffer.allocUnsafe(len);
        for (let j = 0; j < len; j += 1) blob[j] = (Math.random() * 256) | 0;
        const ref = i % 2 === 0 ? PREFIX + blob.toString('base64') : blob.toString('base64');
        const r = decryptKey(ref);
        if (typeof r !== 'object' || r === null || !('ok' in r)) throw new Error('非法返回对象 at ' + i);
      }
      const elapsed = Date.now() - t0;
      console.info('[dpapi fuzz] 100000 blobs elapsed=%dms', elapsed);
      expect(elapsed).toBeLessThan(60_000);
    },
    180_000,
  );

  it.skipIf(process.platform !== 'win32')('验收⑥错误码：截断/翻转/垃圾 blob 失败 reason 非空且含错误码或映射文案', () => {
    const secret = 'sk-test-123';
    const cipher = encryptKey(secret);
    const b64 = cipher.slice(PREFIX.length);

    // 截断
    const truncated = PREFIX + b64.slice(0, Math.floor(b64.length * 0.6));
    expectDecryptFailed(decryptKey(truncated), secret);

    // 翻转首字节
    const raw = Buffer.from(b64, 'base64');
    raw[0] = raw[0] ^ 0xff;
    expectDecryptFailed(decryptKey(PREFIX + raw.toString('base64')), secret);

    // 垃圾 blob（随机 40 字节）
    const garbage = Buffer.alloc(40);
    for (let j = 0; j < 40; j += 1) garbage[j] = (Math.random() * 256) | 0;
    expectDecryptFailed(decryptKey(PREFIX + garbage.toString('base64')), secret);

    // 错熵/无熵无法经公共 API 构造（熵为模块内钉死常量）——由上方注入假 FFI 用例覆盖 code 13/87 映射。
  });
});
