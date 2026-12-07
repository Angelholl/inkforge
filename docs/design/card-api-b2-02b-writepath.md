# 卡 B2-02b：写路径加密 + R5 写后复核 + D-4-A ENOENT-only + R3/R4 启动重写

> 批 2 | DEC-2026-1207-01/02 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §4.4/§4.5/§4.6+§10 Task-02b（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：Task-02a（读侧 keyState/detailed 基元已落地）。**与 02a 同文件——禁止与 02a 并行派发**；与 Task-03 可并行（并行闸 {02b ∥ 03}）。

**根因**：写侧加密落盘+防不可逆——D-4-A 覆写唯一密文（`config.ts:251` readProvidersFile 出 null 任何原因→`providers-file.ts:263-269` migrate presence check 再 null→buildMigrationFile→writeProvidersFileAtomic 覆写；H1=a 擦除后覆写非法 providers.json=不可逆丢失）/ R5 坏密文「不 throw 但算错」/ D-4-B 写空串毁 key；既有 v1 明文文件无迁移加密口（R3）；重写须限 service 路径（R4，避 PUT /api/profiles lost-update 竞态）。

**改动文件**：
- Modify `apps/server/src/llm/providers-file.ts`
- Modify `apps/server/src/index.ts`（`:18` loadConfig 后挂 `rewriteProvidersEncryptionAtStartup()` 一处）
- Modify `apps/server/test/llm/providers-file.test.ts`（只增）
- Modify `apps/server/test/app.test.ts`（如启动钩子需集成钉测，只增；不增也可）

**写侧签名与四分支（§4.4，`writeProvidersFileAtomic(f, diskKeyRefs?)` 逐 profile）**：无参=全部明文加密（迁移/新建语义），有参=D-4-B 原串贯穿。**写点调用方（`routes.ts:2328`/`:2353`）签名零变化。**
1. diskKeyRefs[id] 存在且 `ok: true` 且内存 keyRef === plain（用户未碰 key）→ **写 disk 原串逐字节不变**；
2. diskKeyRefs[id] 存在且 `ok: false` 且内存 keyRef === '' → **写 disk 原串**（不可解密密文上清除=无操作）；
3. diskKeyRefs[id] 存在且内存 keyRef ≠ plain → 3a 真换：`encryptKey(新值)` 落新密文；3b 真清：落 `''`；
4. 无 diskKeyRefs[id]（新建 profile/迁移构建）→ 非空则加密、空则空。

预期输入输出示例：磁盘串 `dpapi:v1:AAA…`（可解密为 `sk-test`），mutate 仅改 label `a`→`b` → 落盘该 profile keyRef 字段仍为 `dpapi:v1:AAA…` 逐字节相等，全文件 diff=label+configVersion 两处；mutate 换 key 为 `sk-new` → 落盘 `dpapi:v1:BBB…`（≠AAA，可解密为 `sk-new`）。依据：同一明文两次加密产物不同（Task-01 记录性钉测），「重复读写无漂移」自相矛盾——v1 草稿该测试已删。

**R5 写后复核（§4.5）**：写 `<p>.tmp` 后、rename 前，重解析 tmp 内容，对每个带前缀 keyRef 解密并与期望明文比对；任一不符 → 删 tmp + throw（rename 不发生，原文件字节无损）。调用方语义：mutate=返回错误串（端点 400 语义既有 `providers-file.ts:190-205`，原文件无损）；迁移=writeError+内存态（沿 :268-273 先例）；启动重写=warn 留痕下次重试。仅当本次发生加密时复核（全空 key 文件跳过，零开销）。

**D-4-A（§4.3，`migrateLegacyToProviders` 用 detailed）**：
- `missing`（ENOENT）→ 照旧迁移；
- `invalid`（文件存在但手改坏/截断/瞬时共享冲突 :104-107）→ **不覆写**：改名 `providers.json.corrupted-<epochMs>` 留证 → 返回 `{ file: emptyProvidersFile(), migrated: false, corruptedRenamed: true, ... }` + console.error 留痕 → 照常启动（空文件内存态；改名失败如仍被占用→不改名不写、内存态启动+留痕）；
- `loadHotReload`（:132-139）**永不改名不写**（既有 invalid 保留旧份语义天然满足，零改动）。

**R3/R4（§4.6）**：新增 `rewriteProvidersEncryptionAtStartup(): void`——readProvidersFileDetailed→ok 且存在非前缀非空 keyRef→按 §4.4 加密+R5 复核写；**全部已前缀→幂等 no-op（文件字节零变化）**；失败→console.warn 留痕、文件不动、下次启动重试。**仅 `index.ts:18` loadConfig 之后调用（service 启动路径）**；worker 的 loadConfig（`worker/main.ts:60`）不含此钩子。挂点次序：main() 内 = loadConfig → rewriteProvidersEncryptionAtStartup →（H1 擦除门归 Task-05 挂载）。worker 首启 migrate-创建（文件缺失时）=现状既有行为非新增。

**改法（先红后绿）**：
1. 红：D-4-B 原串贯穿——假 FFI 下 v2 文件 mutate 仅改 label → 期望落盘 keyRef 逐字节=改前原串。红。
2. `writeProvidersFileAtomic(f, diskKeyRefs?)` 四分支 + 加密时 R5。步骤 1 转绿；R5 注入坏密文例绿。
3. `mutateProvidersFile` 内部改 WithKeyState 读+传 diskKeyRefs；加密 throw→返回错误串（读回比对原文件字节不变）。
4. D-4-A detailed 三分支+改名失败例（invalid 手写坏 JSON：原串文件变名存在、无 providers.json 覆写、MigrationOutcome.file 为空文件；非 ENOENT 读失败 vi.mock node:fs 抛 EACCES：不写盘）。
5. R3/R4 启动重写：v1 明文文件→钩子→落盘全前缀；重跑→文件字节零变化；失败→warn 文件不动。
6. 迁移创建路径：buildMigrationFile 产物（明文）→ writeProvidersFileAtomic 无参加密+R5；迁移例落盘全前缀+可解。

**先红后绿回归测试**（基线只增不减）：D-4-B 四分支各一例（含上面输入输出示例）；R5 坏密文中止（tmp 不存在+原文件字节不变）；D-4-A 三态+改名失败；启动重写幂等；热载既有例全绿；落盘文件全文不含明文 key 子串。

**验收命令**（验证链硬序；全量读数三段式：落盘 file 2>&1+直取 `$?`+grep FAIL/×，L-20261206-03）：
```
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test    # 全量，基线只增不减（基线 2026-12-07 HEAD ccd2994：server 1244）
grep -n "\.keyRef" apps/server/src   # 集合不超计划 §1.6 八处（5 直读点 resolve.ts:60/providers-file.ts:284/probe.ts:49/discover.ts:24-25/routes.ts:2386 + 2 写点 routes.ts:2328/:2353）
grep -n "rewriteProvidersEncryptionAtStartup\|eraseLegacyKeyFields" apps/server/src   # 前者仅 2 命中=providers-file.ts 定义+index.ts 调用（worker/main.ts 零命中）；后者本卡 0 命中（归 Task-05）
```

**约束**：禁改 5 直读点/2 写点调用方；schemaVersion literal(1)（`providers-file.ts:61`）零触碰；禁新增明文导出通道；`loadHotReload` 永不写盘；文件权限不降级；`apps/server/src/worker/main.ts` 零触碰；不碰主库 `apps/server/data`；debris 勿动（`nil`、`.zcode/`、`gui-test-screenshots/`、`tmp-smoke/`、`docs/plans/2026-12-03-l5-l6-plan.md`）；commit 前查 `git branch --show-current`=master（L-20261020-04）；index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`；无 GUI 变更。

**提交**：`feat(server): 写路径加密+写后复核+ENOENT-only 迁移+service 启动 v1→v2 重写`，正文 `verify:` + `Refs: DEC-2026-1207-01/02`

**停手条件**：验收不可满足 / 文件集被迫越界 / 计划外缺陷 → 停卡上报主审，不临场改设计。