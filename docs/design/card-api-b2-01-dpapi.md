# 卡 B2-01：DPAPI 加密原语模块（koffi FFI crypt32.dll）——批 2 链首卡

> 批 2（DPAPI key 静止加密 + 数据根可搬迁）| DEC-2026-1207-01/02 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §3+§10 Task-01（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：无（链首，可即刻开工）。与 `card-api-b2-04-dataroot.md` 同树并行（文件集零交集）。

**根因**：D-1 终版裁决（DEC-2026-1207-01 §2 + DEC-2026-1207-02 补记重裁 1）= koffi FFI 进程内直调 crypt32.dll CryptProtectData/CryptUnprotectData（CurrentUser + 常量熵，`dpapi:v1:<b64>` 自描述）；现状仓库零 DPAPI 代码；koffi FFI 先例=`apps/server/src/power.ts:14-32`（injectKoffiForTest 注入门绕 ESM mock 不能 vi.mock / win32 门 / try-catch 降级）。打包闭包已含原生件（`apps/server/scripts/build-dist.mjs:30` EXTERNALS + :132-161 optionalDependencies BFS staging；`apps/desktop/src-tauri/tauri.conf.json:34-42` resources 整目录打包）。

**改动文件**（全部新增，零触碰既有文件）：
- New `apps/server/src/llm/dpapi.ts`
- New `apps/server/test/llm/dpapi.test.ts`

**FFI 实现规约（九条，硬约束，逐条有验收）**：
1. 加载：crypt32 按 **System32 绝对路径** `koffi.load('C:\\Windows\\System32\\crypt32.dll')`——crypt32 不在 KnownDLLs，按名加载先搜应用目录/PATH（DLL 劫持面）；kernel32 沿 power.ts 按名（KnownDLLs 成员）。
2. BOOL 声明 `'int'`：Win32 BOOL 4 字节而 koffi `bool` 仅 1 字节——CryptProtectData/CryptUnprotectData 返回类型 `'int'`，`!== 0` 判成功。
3. DATA_BLOB struct `{ cbData: uint32(4 字节), pbData: pointer }`；entropy 传常量 DATA_BLOB；`CRYPTPROTECT_UI_FORBIDDEN(0x1)` flag；pvReserved/pPromptStruct 传 NULL。
4. ppszDataDescr 传 NULL（DEC-2026-1207-01 §2 裁定，免 out 指针管理）；若 spike 证伪 NULL 可用→回退 out 指针+LocalFree，卡内记录。
5. 出参拷贝用 `koffi.decode()`，**规约禁用 `koffi.view()`**：`pDataOut.pbData` 必须 decode 成 Buffer 拷贝后再 `LocalFree`（kernel32）。critic 实证：`Buffer.from(koffi.view())`+LocalFree=use-after-free，2000 次中 1776 次字节被改写。
6. 错误码显式 GetLastError：`koffi.errno()` 恒 0 不可用——BOOL 失败后同线程紧接 kernel32 `GetLastError()` 取码；reason 走人话映射（如 13/ERROR_INVALID_DATA→「密文无效或熵不匹配」），零 key 子串。
7. 常量熵钉死不可变：模块内硬编码字节串常量（非秘密，D-3 诚实声明），绑 `dpapi:v1:` 前缀版本——改熵=升前缀版本另批另议。
8. R8 解密失败分类：首次解密失败现做一次「加密→解密已知哨兵串」往返自检；自检失败=「DPAPI 不可达」，成功=「密文与当前环境不匹配（换机或换用户）」；分类结果进程内缓存。
9. win32 DPAPI 不可用=硬失败非 skip：非 win32 平台允许 skipIf；win32 上 crypt32 加载失败或真 DPAPI 往返失败=测试 FAIL（取代旧「skip+mark」表述，补记重裁在后）。

**改法**：
1. **spike（≤15 分钟）**：按规约 1-5 建 `dpapi.ts` 最小往返——System32 绝对路径 load crypt32、DATA_BLOB struct、两函数返回 `'int'`、常量熵、UI_FORBIDDEN、ppszDataDescr=NULL、出参 decode 后 LocalFree。核对：临时断言 encrypt→decrypt 相等。**跨进程核验**：spawn node/tsx 子进程执行 decryptKey（argv 传 b64）成功，子进程 stdout 明文与父进程相等（证 CurrentUser 跨进程语义）。**spike 失败=停卡上报，走 PowerShell 回退重评（D-1 逃生门），本卡作废不合并。**
2. **正式导出面**（沿 power.ts 手法）：`encryptKey(plain: string): string`（''→''；非空→`dpapi:v1:<b64>`）、`decryptKey(ref): { ok: true; plain } | { ok: false; reason }`（非前缀恒 ok 透传——全平台；前缀→DPAPI）、`isEncryptedKeyRef(s): boolean`、`injectDpapiFfiForTest(loader)` 注入门（power.ts:14-16 同款，require 绕 ESM 不能 vi.mock）。核对：typecheck 过。
3. **win32 门**：非 win32 `encryptKey` 返回原样明文+console.warn、`decryptKey` 非前缀 ok/前缀 ok:false；win32 上 DPAPI 不可用=错误对象（不静默降级）。核对：门分支单测绿。
4. **错误码+reason**：显式 GetLastError（规约 6）→人话映射表；零 key 子串、零 console 明文。核对：错熵/垃圾 blob 的 reason 断言。
5. **R8 分类**（规约 8）：两类 reason 单测可区分（注入假 FFI）。

**先红后绿回归测试**（真 DPAPI 例 `describe.skipIf(process.platform !== 'win32')`——仅平台门允许 skip）：
- 真 DPAPI 往返：`encryptKey('sk-test-123')` → 前缀 `dpapi:v1:`、输出不含 `sk-test-123` 子串、decrypt 相等；两次 encrypt 同明文产物不同（记录性钉测，服务 D-4-B 依据）。
- 跨目录解密：encrypt 于 tmpA、密文移 tmpB、decrypt 成功（§8 搬迁相容断言，Task-04 交叉引用）。
- 验收①零拷贝视图扰动比对：`const c = encryptKey(longSecret)` 存副本 → 循环 ≥2000 次对其他值加解密扰动堆 → `c` 与副本逐字节相等且 decrypt(c)===原明文（抓 use-after-free；坏写法实测 1776/2000 改写）。
- 验收②出参钉测：读 `dpapi.ts` 源码断言含 `koffi.decode`、不含 `koffi.view`。
- 验收③LocalFree 泄漏压测：≥10⁴ 次 encrypt+decrypt（每次 decode+LocalFree），分段采样 `process.memoryUsage().rss`——末段（如末 2000 次）增量 < 2MB（漏 LocalFree≈364B/次，10⁴ 次≈+3.6MB 会破线）；CI 波动大允许放宽阈值但保留「末段增幅 < 首段增幅」趋势断言。
- 验收④模糊测试：≥10⁵ 个随机 blob（16-64 字节、前缀/非前缀混合）→ decryptKey 全部返回结果对象、进程不崩、预算 <60s。
- 验收⑥错误码：错熵/无熵/截断/翻转/垃圾 blob 解密失败 reason 非空且含错误码或映射文案。
- 注入假 FFI：加/解失败路径、非 win32 门、非前缀透传、垃圾 base64→ok:false、R8 两类自检分支。

**验收命令**（验证链硬序：静态检查→定向测试→全量测试→冒烟→安全深扫比基线；任一环失败即停）：
```
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test -- test/llm/dpapi.test.ts
pnpm --filter @inkforge/server test    # 全量基线只增不减（基线 2026-12-07 HEAD ccd2994：server 1244 全绿）
node apps/server/scripts/build-dist.mjs
# 验收⑤ stage 产物断言：存在 apps/desktop/src-tauri/resources/server/node_modules/@koromix/koffi-win32-x64/win32_x64/koffi.node（实际子路径以 build-dist staging 输出为准，卡内记录）
grep -n "koffi.view" apps/server/src/llm/dpapi.ts   # 零命中
grep -n "\.keyRef" apps/server/src                  # 集合不超计划 §1.6 八处（本卡纯新增应零增量）
```
全量读数三段式（L-20261206-03）：落盘 file 2>&1 + 直取 `$?` + grep FAIL/×——管道后 `$?`=末命令退出码会掩盖红；计数行仅辅证。

**约束**：纯新增零触碰既有文件；禁新增 npm 依赖；明文/密钥零日志零错误串；熵常量钉死（改动=升前缀版本另批）；错误 reason 人话化不含 key 子串；不碰主库 `apps/server/data`；工作树既有 debris 勿动（`nil`、`.zcode/`、`gui-test-screenshots/`、`tmp-smoke/`、`docs/plans/2026-12-03-l5-l6-plan.md` 改动）；同树有并行卡——commit 遇 index.lock 等 5-10s 重试（至多 3 次）绝不删锁；amend/reset 前必 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步：secret 扫描→Conventional 前缀+中文描述（`verify:`+`Refs:`）→三查，永不 `--no-verify`、永不 `git add -A`；本卡无 GUI 变更，提交信息无需 GUI 标注行。

**提交**：`feat(server): DPAPI 加密原语模块（koffi crypt32，含跨进程/泄漏/模糊测试）`，正文 `verify:` 验证结果 + `Refs: DEC-2026-1207-01/02`

**停手条件**：spike 失败 / 验收不可满足 / 文件集被迫越界 → 停卡上报主审，不临场改设计。