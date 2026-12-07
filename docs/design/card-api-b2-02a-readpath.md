# 卡 B2-02a：providers.json 读路径解密（keyState + R8 + 内存明文不变量）

> 批 2 | DEC-2026-1207-01/02 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §4.2/§4.3+§10 Task-02a（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：Task-01（`apps/server/src/llm/dpapi.ts` 的 `decryptKey`/`isEncryptedKeyRef`/`injectDpapiFfiForTest` 已落地）。与 02b 同文件——**禁止与 02b 并行派发**。

**根因**：keyRef 明文落盘（`apps/server/src/llm/providers-file.ts:10,:17,:55`——注释「字段名预留加密引用槽」/`LlmProfile.keyRef: string`/zod `keyRef: z.string()`）；D-4 终版读侧=前缀判定+解密+keyErrors/diskKeyRefs 带出；D-5 降级语义（解密失败 profile 内存 keyRef=''，不触发 loadHotReload invalid）。`schemaVersion` 保持 `z.literal(1)`（providers-file.ts:61）**零改动**——版本语义由 `dpapi:v1:` 前缀承载。

**改动文件**：
- Modify `apps/server/src/llm/providers-file.ts`
- Modify `apps/server/test/llm/providers-file.test.ts`（只增）

**新增导出面（签名钉死）**：
- `readProvidersFileWithKeyState(p?): { file: ProvidersFile; keyErrors: Record<profileId, reason>; diskKeyRefs: Record<profileId, { disk: string; plain: string; ok: boolean }> }`
- `readProvidersFileDetailed(p?): { kind: 'ok'; file } | { kind: 'missing' } | { kind: 'invalid'; reason: string }`（三态基元，本卡只建判定；改名留证动作归 02b）
- 旧 `readProvidersFile` 改为上述两者的包装：`readProvidersFileDetailed` ok→file、其余→null；WithKeyState 丢 keyErrors/diskKeyRefs——**外部返回形状 `ProvidersFile | null` 不变，调用方零破坏**（调用方锚点：`apps/server/src/config.ts:250-252`、`apps/server/src/worker/main.ts:60`、`providers-file.ts:132-139` loadHotReload）。

**读侧语义（计划 §4.2）**：
- parse 后逐 profile：`isEncryptedKeyRef(keyRef)` 前缀命中→`decryptKey`；ok→内存 keyRef=明文、diskKeyRefs 记 `{disk: 原串, plain, ok: true}`；!ok→内存 keyRef=`''`、diskKeyRefs 记 `{disk: 原串, plain: '', ok: false}`、keyErrors[profileId]=R8 分类文案（mismatch→「加密密钥无法解密：可能换了电脑或 Windows 用户，请重新输入 key」；unreachable→「DPAPI 不可达（系统层），请重启应用或联系支持」）。
- 非前缀明文（v1 惰性未迁）→原样入内存（disk=disk=原串）。
- 解密随读发生（每 profile 一次进程内 CryptUnprotectData，亚毫秒级）；不做 mtime 缓存（§12 不做清单）。
- 本卡**不写盘**（写路径归 02b）；`loadHotReload`（:132-139）语义钉测零改动——解密失败文件 changed 按 configVersion 照常、invalid 空。

**改法（先红后绿）**：
1. 红：新例——构造 `keyRef: 'dpapi:v1:<假 b64>'` 文件 + `injectDpapiFfiForTest(假 FFI)`（假 FFI=透明 base64 映射，跨平台确定语义）→ 跑 `readProvidersFile` → 红（现无解密逻辑，返回原串）。核对：红。
2. `readProvidersFileWithKeyState` 实现绿；`readProvidersFile` 改包装。核对：步骤 1 转绿；内存 keyRef=明文断言过。
3. `readProvidersFileDetailed` 三态基元——`readProvidersFile`/WithKeyState 均经它。核对：三态单测绿。
4. 解密失败降级：!ok→内存 ''+keyErrors[R8 文案]+其余 profile 不受影响；loadHotReload 两钉测（零改动预期，测试钉死）。核对：新例绿。
5. 热路径回归：既有 providers-file/routing/resolve/config 测试全绿。核对：全绿基线只增。

**先红后绿回归测试**：v2 密文读→明文内存；解密失败→''+keyErrors+隔离（其余 profile 不受影响）；WithKeyState 形状钉测；非前缀透传（v1 惰性）；loadHotReload 两钉测；`readProvidersFileDetailed` 三态（ok/missing/invalid）各一例。

**验收命令**（验证链硬序；全量读数三段式：落盘 file 2>&1+直取 `$?`+grep FAIL/×，L-20261206-03）：
```
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test -- test/llm/providers-file.test.ts test/llm/routing.test.ts test/llm/resolve.test.ts test/config.test.ts
pnpm --filter @inkforge/server test    # 全量基线只增不减（基线 2026-12-07 HEAD ccd2994：server 1244）
grep -n "\.keyRef" apps/server/src   # 集合不超计划 §1.6 八处（5 直读点 resolve.ts:60/providers-file.ts:284/probe.ts:49/discover.ts:24-25/routes.ts:2386 + 2 写点 routes.ts:2328/:2353），禁新增
```

**约束**：禁改 5 直读点/2 写点（内存态 keyRef 恒=明文，加解密收敛在本文件 I/O 边界）；keyErrors reason 零 key 子串；本卡不写盘；`readProvidersFile` 外部形状不变；schemaVersion literal(1)（:61）零触碰；`loadHotReload` 永不写盘；不碰主库 `apps/server/data`；debris 勿动（`nil`、`.zcode/`、`gui-test-screenshots/`、`tmp-smoke/`、`docs/plans/2026-12-03-l5-l6-plan.md`）；commit 遇 index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`；无 GUI 变更。

**提交**：`feat(server): providers.json 读路径解密+keyState（dpapi:v1: 前缀自描述，schemaVersion 保持 1）`，正文 `verify:` + `Refs: DEC-2026-1207-01/02`

**停手条件**：验收不可满足 / 文件集被迫越界 / 发现计划外缺陷 → 停卡上报主审，不临场改设计。