# 卡 B2-05：H1=a 处置——迁移后擦除 config.json / inkforge.env key 字段（D-4-C 前置门）

> 批 2 | DEC-2026-1207-02 §1+补记重裁 6 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §6+§10 Task-05（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：Task-02b（R5+启动重写先行——`apps/server/src/index.ts` 同文件串行，**禁止与 02b 并行派发**）；可与 Task-03 并行（文件集无交集；并行闸 {05 ∥ 03}）。

**根因**：owner 拍板 H1=a——providers.json 经 DPAPI 加密迁移后擦除 config.json/inkforge.env 的 key 字段（明文残留消除；「config.json 只读」不变量 DEC-2026-1206-01 附加条件①开例外=owner 授权规则变更）。D-4-C 擦除前置门：密文须当前环境已验证可解，防新机误擦唯一可用 key。

**改动文件**：
- New `apps/server/src/llm/legacy-key-erase.ts`
- New `apps/server/test/llm/legacy-key-erase.test.ts`
- Modify `apps/server/src/index.ts`（`rewriteProvidersEncryptionAtStartup()` 之后挂擦除门一处；service only）

**擦除前置门（§6 D-4-C 三门，任一不满足→不擦+console.warn 留痕）**：
1. 磁盘读回 providers.json 成功且 schema 合法（`readProvidersFileDetailed` kind=ok）；
2. 所有非空 keyRef 带 `dpapi:v1:` 前缀；
3. 本进程对全部带前缀 keyRef 解密成功。
门检测用**磁盘真值**（现读，非内存缓存）。防反例：数据根整目录拷到新机→密文不可解但拷来的 config.json 明文 key 仍有效→「有前缀就擦」会毁唯一可用 key——门 3 必需。
**次序**：加密（迁移创建/R3 启动重写）→ R5 写后复核 → 读回确认（三门）→ 再擦。

**改法（先红后绿）**：
1. 红：门测试——假 FFI 注入「解密失败」→ `shouldEraseLegacyKeys()` 期望 false。红。
2. `shouldEraseLegacyKeys(): { erase: boolean; reason?: string }`——三门实现，任一不满足 false+reason 留痕；三门各有正反例。步骤 1 转绿。
3. `eraseLegacyKeyFields()`：config.json **raw JSON.parse**（不经 `apps/server/src/settings.ts` readSettingsFile 的 zod strip，保未知键）→ delete `STRATA_API_KEY`/`INKFORGE_CLOUD_API_KEY` → `writeSettingsFile(原对象)` 原子写（settings.ts:45-50 手法，写入对象不被 schema 过滤）；inkforge.env 逐行处理，删 `^\s*(STRATA_API_KEY|INKFORGE_CLOUD_API_KEY)\s*=` 行，注释/空行/其余键（含 `INKFORGE_MOCK=1`）逐字节保留 → tmp+rename 原子写；两文件缺失→各自跳过；parse 失败→留痕跳过（不擦）。单测绿。
4. index.ts 挂载（rewriteProvidersEncryptionAtStartup 之后）：门过→擦→console.log 留痕（`[key-erase] 已擦除 config.json/inkforge.env 明文 key 字段`）；门不过→warn 留痕不擦不阻断启动。**worker 不擦（R4 同款纪律）**。核对：grep 挂点唯一；集成冒烟（app.test 或手动 tmp 根）绿。
5. 幂等钉测：字段已不存在→no-op（可重复启动）。绿。

**先红后绿回归测试**：全条件满足→config.json/inkforge.env key 字段消失且**其余内容逐字节保留**（含未知键/注释/`INKFORGE_MOCK=1`）；前缀缺失→不擦；解密失败注入→不擦+留痕；providers.json 缺失/非法→不擦；零 profile（vacuous 全过）→擦 placeholder；幂等重跑；`grep -n "eraseLegacyKeyFields\|shouldEraseLegacyKeys" apps/server/src` 仅 legacy-key-erase.ts+index.ts。

**验收命令**（验证链硬序；全量读数三段式：落盘 file 2>&1+直取 `$?`+grep FAIL/×，L-20261206-03）：
```
pnpm --filter @inkforge/server typecheck
pnpm lint
pnpm --filter @inkforge/server test -- test/llm/legacy-key-erase.test.ts
pnpm --filter @inkforge/server test    # 全量基线只增不减（基线 2026-12-07 HEAD ccd2994：server 1244）
grep -n "\.keyRef" apps/server/src   # 集合不超计划 §1.6 八处
```

**约束**：不经 readSettingsFile 的 zod 通道读擦（丢未知键）；`routes.ts` PUT /api/settings 409（:2199-2202）零触碰（只读端点语义不变）；`apps/server/src/worker/main.ts` 零触碰；测试不指主库 `apps/server/data`、不用默认端口 8787/8788（L-20261206-02：env 先于启动+启动前断言 dataDir/端口非默认+启动-查杀-清理同脚本）；mock 仅认 env（INKFORGE_MOCK 不进任何文件通道）；**副作用登记不修**（验收核查项）：擦除后 POST /api/settings/test（routes.ts:2212 stored 兜底恒空，表单值/env 兜底仍在）与 GET /api/settings hasApiKey/hasCloudApiKey 恒 false——web 零消费者（计划 §1.1 核值 19），settings.test.ts:71-78 仅钉无文件例无冲突；debris 勿动；commit 前查 branch=master；index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`；无 GUI 变更。

**[DEPENDENCY-IMPACT] 登记**（补记重裁 6）：擦除使「旧 config.json 明文源长期保留」前提失效，影响 DEC-2026-1206-01 条件①与回滚清单④安全论证——「config.json 只读」不变量是否泛化=复议归 owner；本卡只执行不改日志（归档素材归 Task-06）。

**提交**：`feat(server): 迁移验证后擦除 config.json/inkforge.env 明文 key 字段（H1=a，D-4-C 前置门）`，正文 `verify:` + `Refs: DEC-2026-1207-02`

**停手条件**：验收不可满足 / 文件集被迫越界 / 计划外缺陷 → 停卡上报主审，不临场改设计。