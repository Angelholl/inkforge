import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * DPAPI 加密原语模块（卡 B2-01 / DEC-2026-1207-01/02）。
 *
 * koffi FFI 进程内直调 crypt32.dll CryptProtectData/CryptUnprotectData
 * （CurrentUser + 常量熵），密文格式 dpapi:v1:<base64(DATA_BLOB)> 自描述。
 * FFI 九条规约见 docs/design/card-api-b2-01-dpapi.md；注入门沿 power.ts:14-16 手法
 * （require 绕 ESM，不能 vi.mock）。
 */

/** 密文自描述前缀（D-4 终版）；改熵=升前缀版本另批另议（规约 7）。 */
const DPAPI_PREFIX = 'dpapi:v1:';

/**
 * 常量熵（规约 7）：模块内硬编码字节串常量，绑 dpapi:v1: 前缀版本。
 * 非秘密（D-3 诚实声明）：DPAPI 本身绑 user SID+machine，熵只防同机同用户粗粒度读取。
 */
const ENTROPY = Buffer.from('dpapi:v1:inkforge-key-entropy', 'utf8');

/** CryptProtectData dwFlags：禁 UI 弹窗（规约 3）。 */
const CRYPTPROTECT_UI_FORBIDDEN = 0x1;

/** R8 解密失败分类自检哨兵串（规约 8）；绝不落盘、绝不进日志。 */
const R8_SENTINEL = 'inkforge-dpapi-selfcheck-sentinel';

/** FFI 边界结果：成功带数据，失败带 Win32 错误码（规约 6）。 */
export interface DpapiFfi {
  protect(plain: Buffer): { ok: true; data: Buffer } | { ok: false; code: number };
  unprotect(cipher: Buffer): { ok: true; data: Buffer } | { ok: false; code: number };
}

export type DpapiFfiLoader = () => DpapiFfi;

let ffiLoader: DpapiFfiLoader | null = null;
let cachedRealFfi: DpapiFfi | null = null;
/** R8 分类进程内缓存（规约 8：首次解密失败后缓存，后续失败直接复用）。 */
let r8Classification: 'unreachable' | 'mismatch' | null = null;

/** 测试注入（require 绕过 ESM mock，不能 vi.mock；沿 power.ts:14-16 手法）。 */
export function injectDpapiFfiForTest(loader: DpapiFfiLoader | null): void {
  ffiLoader = loader;
  // 注入更换 FFI 环境：R8 分类缓存即过期，必须复位（测试隔离）。
  r8Classification = null;
}

function getFfi(): DpapiFfi {
  if (ffiLoader) return ffiLoader();
  if (!cachedRealFfi) cachedRealFfi = createRealFfi();
  return cachedRealFfi;
}

// ---------------------------------------------------------------------------
// 真 FFI（koffi → crypt32.dll / kernel32.dll）
// ---------------------------------------------------------------------------

type DpapiCall = (
  pDataIn: bigint,
  szDataDescr: null,
  pOptionalEntropy: bigint,
  pvReserved: null,
  pPromptStruct: null,
  dwFlags: number,
  pDataOut: bigint,
) => number;

interface KoffiLib {
  func(conv: string, name: string, ret: string, args: readonly string[]): (...args: unknown[]) => unknown;
}

interface KoffiModule {
  load(name: string): KoffiLib;
  struct(name: string, fields: Record<string, string>): unknown;
  alloc(type: unknown, count: number): bigint;
  encode(ref: bigint, type: unknown, value: Record<string, unknown>): void;
  decode(ref: bigint, type: unknown, len?: number): unknown;
}

function createRealFfi(): DpapiFfi {
  const koffi = require('koffi') as KoffiModule;
  // 规约 1：crypt32 不在 KnownDLLs，按 System32 绝对路径 load（按名加载先搜应用目录/PATH，DLL 劫持面）；
  // kernel32 为 KnownDLLs 成员，按名 load（沿 power.ts）。
  const crypt32 = koffi.load('C:\\Windows\\System32\\crypt32.dll');
  const kernel32 = koffi.load('kernel32.dll');
  // 规约 3：DATA_BLOB { cbData: uint32, pbData: pointer }（命名 struct 后可用 'DATA_BLOB *' 做参数类型）。
  const DATA_BLOB = koffi.struct('DATA_BLOB', { cbData: 'uint32', pbData: 'void *' });
  // 规约 2：Win32 BOOL 4 字节而 koffi bool 仅 1 字节——返回类型必须声明 'int'，!== 0 判成功。
  const sig: readonly string[] = [
    'DATA_BLOB *', // pDataIn
    'void *', // szDataDescr（规约 4：传 NULL，DEC-2026-1207-01 §2 裁定）
    'DATA_BLOB *', // pOptionalEntropy（常量熵）
    'void *', // pvReserved（NULL）
    'void *', // pPromptStruct（NULL）
    'uint32', // dwFlags
    'DATA_BLOB *', // pDataOut
  ];
  const CryptProtectData = crypt32.func('__stdcall', 'CryptProtectData', 'int', sig) as unknown as DpapiCall;
  const CryptUnprotectData = crypt32.func('__stdcall', 'CryptUnprotectData', 'int', sig) as unknown as DpapiCall;
  const LocalFree = kernel32.func('__stdcall', 'LocalFree', 'void *', ['void *']) as unknown as (hMem: bigint) => unknown;
  // 规约 6：koffi.errno() 恒 0 不可用——BOOL 失败后同线程紧接 GetLastError() 取码。
  const GetLastError = kernel32.func('__stdcall', 'GetLastError', 'int32', []) as unknown as () => number;

  function makeBlob(data: Buffer): bigint {
    const blob = koffi.alloc(DATA_BLOB, 1);
    // koffi.encode 可直接把 Node Buffer 塞进 void* 字段（自动取地址）；data 在调用期间保持存活。
    koffi.encode(blob, DATA_BLOB, { cbData: data.length, pbData: data });
    return blob;
  }

  function callDpapi(fn: DpapiCall, data: Buffer): { ok: true; data: Buffer } | { ok: false; code: number } {
    const inBlob = makeBlob(data);
    const entBlob = makeBlob(ENTROPY);
    const outBlob = koffi.alloc(DATA_BLOB, 1);
    const ok = fn(inBlob, null, entBlob, null, null, CRYPTPROTECT_UI_FORBIDDEN, outBlob);
    if (ok === 0) {
      return { ok: false, code: GetLastError() };
    }
    // 规约 5：出参必须 koffi.decode() 成 Buffer 拷贝后再 LocalFree——
    // view 类零拷贝 API 规约禁用（零拷贝视图 + LocalFree 组合 = use-after-free，critic 实证 1776/2000 改写）。
    const out = koffi.decode(outBlob, DATA_BLOB) as { cbData: number; pbData: bigint };
    try {
      const raw = koffi.decode(out.pbData, 'uint8', out.cbData);
      return { ok: true, data: Buffer.isBuffer(raw) ? raw : Buffer.from(raw as Uint8Array) };
    } finally {
      LocalFree(out.pbData);
    }
  }

  return {
    protect: (plain) => callDpapi(CryptProtectData, plain),
    unprotect: (cipher) => callDpapi(CryptUnprotectData, cipher),
  };
}

// ---------------------------------------------------------------------------
// 错误码人话映射（规约 6：零 key 子串）
// ---------------------------------------------------------------------------

const WIN32_ERROR_TEXT: Record<number, string> = {
  5: '拒绝访问',
  13: '密文无效或熵不匹配',
  87: '参数无效（密文损坏或格式错误）',
};

function mapWin32Error(code: number): string {
  return WIN32_ERROR_TEXT[code] ?? '未映射的 Win32 错误';
}

// ---------------------------------------------------------------------------
// R8 解密失败分类（规约 8）
// ---------------------------------------------------------------------------

function runR8SelfCheck(): boolean {
  try {
    const ffi = getFfi();
    const enc = ffi.protect(Buffer.from(R8_SENTINEL, 'utf8'));
    if (!enc.ok) return false;
    const dec = ffi.unprotect(enc.data);
    return dec.ok && dec.data.toString('utf8') === R8_SENTINEL;
  } catch {
    return false;
  }
}

function classifyDecryptFailure(code: number): string {
  if (r8Classification === null) {
    // 首次解密失败：现做一次「加密→解密已知哨兵串」往返自检；分类结果进程内缓存。
    r8Classification = runR8SelfCheck() ? 'mismatch' : 'unreachable';
  }
  const detail =
    r8Classification === 'unreachable'
      ? 'DPAPI 不可达（系统加密服务不可用）'
      : '密文与当前环境不匹配（换机或换用户）';
  return detail + '（错误码 ' + code + '：' + mapWin32Error(code) + '）';
}

// ---------------------------------------------------------------------------
// 公共导出面（卡面改法 2）
// ---------------------------------------------------------------------------

/** 是否 DPAPI 密文引用（dpapi:v1: 前缀自描述）。 */
export function isEncryptedKeyRef(s: string): boolean {
  return s.startsWith(DPAPI_PREFIX);
}

/**
 * 加密 key 明文 → dpapi:v1:<base64>。空串 → 空串（「未配置」语义）。
 * 非 win32：返回原样明文 + console.warn（平台门，改法 3）。
 * win32 DPAPI 不可用 = 抛错硬失败，不静默降级（规约 9）。
 */
export function encryptKey(plain: string): string {
  if (plain === '') return '';
  if (process.platform !== 'win32') {
    console.warn('[dpapi] 非 Windows 平台：DPAPI 不可用，key 按原样存储');
    return plain;
  }
  const res = getFfi().protect(Buffer.from(plain, 'utf8'));
  if (!res.ok) {
    // 硬失败；错误串零明文/key 子串（约束）。
    throw new Error('DPAPI 加密失败：' + mapWin32Error(res.code) + '（错误码 ' + res.code + '）');
  }
  return DPAPI_PREFIX + res.data.toString('base64');
}

/**
 * 解密 key 引用。非前缀恒 ok 透传（全平台，兼容历史明文）；
 * 前缀 → DPAPI；失败返回 { ok:false, reason }（人话 + 错误码，零 key 子串）。
 */
export function decryptKey(ref: string): { ok: true; plain: string } | { ok: false; reason: string } {
  if (!isEncryptedKeyRef(ref)) return { ok: true, plain: ref };
  if (process.platform !== 'win32') {
    return { ok: false, reason: 'DPAPI 不可用：非 Windows 平台' };
  }
  try {
    const cipher = Buffer.from(ref.slice(DPAPI_PREFIX.length), 'base64');
    const res = getFfi().unprotect(cipher);
    if (!res.ok) return { ok: false, reason: classifyDecryptFailure(res.code) };
    return { ok: true, plain: res.data.toString('utf8') };
  } catch (e) {
    // crypt32 加载失败等 = DPAPI 不可达（硬信号，不静默降级）；错误串零明文/key 子串。
    return { ok: false, reason: 'DPAPI 不可达：' + (e as Error).message };
  }
}
