# 卡：HR-2 legacy key 擦除扩域至旧 %APPDATA% 迁移源（backlog 清理批/线1）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；测试基线只增不减（server 1293 起）；commit 正文含 verify: 验证结果 + Refs: DEC-2026-1207-03③。

## 根因

H1=a 擦除（`apps/server/src/llm/legacy-key-erase.ts`，B2-05 产物）现仅擦**当前数据根** config.json/inkforge.env 的明文 key 字段（KEY_FIELDS=STRATA_API_KEY/INKFORGE_CLOUD_API_KEY，:14）。旧 `%APPDATA%\dev.inkforge.app\` 迁移源（main.rs:76 app_config_dir + :126「永不删旧」copy_contents）残留明文 key。DEC-2026-1207-03③ 裁决：擦除扩至旧迁移源——DPAPI 加密+D-4-C 三门验证通过后，旧目录 config.json/inkforge.env 明文 key 字段一并擦除；门/原子写/保未知键/幂等沿 D-4-C 同口径。

## 锚点（调研确证：docs/design/research-hr1-hr2-anchors-1208.md §HR-2）

- 现行结构：`shouldEraseLegacyKeys()`（:31-55）D-4-C 三门（providers.json kind=ok / 非空 keyRef 全带 dpapi:v1: 前缀 / 本进程全部解密成功）；`eraseLegacyKeyFields()`（:63-106）config.json raw parse 保未知键+delete 两字段+writeSettingsFile 原子写；inkforge.env 逐行删 key 行+其余逐字节保留+tmp/rename 原子写；缺失各自跳过；parse 失败留痕跳过；幂等 no-op。
- 挂载点：`apps/server/src/index.ts:21-31`（service only、worker 不擦=R4 纪律）：rewriteProvidersEncryptionAtStartup → shouldEraseLegacyKeys 门 → eraseLegacyKeyFields + 日志。
- 旧源路径：`process.env.APPDATA` + `\dev.inkforge.app`（identifier 与 tauri.conf.json:5 对齐）。
- 回退场景：main.rs:240/243 安装目录不可写→数据根回退=legacy_dir——此时当前根==旧源，须防同目录双重擦除。
- 既有测试：B2-05 定向 10 用例（测试文件实名以 `grep -rn "eraseLegacyKeyFields\|legacy-key-erase" apps/server/test --include=*.ts -l` 定位）。

## 改动文件

1. `apps/server/src/llm/legacy-key-erase.ts`：
   - 新增 `legacyAppDataDir(): string | null` = `process.env.APPDATA ? path.join(process.env.APPDATA, 'dev.inkforge.app') : null`（注释钉 identifier 出处 tauri.conf.json:5）。
   - 抽目录级擦除内部 helper `eraseKeyFieldsInDir(dir: string): { config: boolean; env: boolean }`——现行 config.json/inkforge.env 擦除逻辑**逐字复用**，路径参数化；现行 eraseLegacyKeyFields 主体改调该 helper。
   - `eraseLegacyKeyFields()` 扩为：当前数据根（configFilePath() 目录 + inkforgeEnvPath()）→ 再 legacyAppDataDir()（非 null 且与当前根**路径相等规范化比较（path.resolve）不等**才擦——回退场景跳过防双重擦除）；返回形状扩为 `{ erasedConfig, erasedEnv, erasedLegacyConfig, erasedLegacyEnv }`。
   - `shouldEraseLegacyKeys()` 三门**零改动**——扩域擦除沿同一门调用（DEC ③「三门验证通过后…一并擦除」）。
   - legacy 源两文件各自独立门（缺失各自跳过；parse 失败留痕跳过）——与当前根同口径。
2. `apps/server/src/index.ts:24-31`：日志行扩展覆盖 legacy 擦除结果（erasedLegacyConfig/erasedLegacyEnv 并入现有日志判定）；门结构/挂载点/service-only 纪律**零改动**。
3. 测试增补（既有 B2-05 测试文件内追加）：①legacy 目录有 key → 被擦（config+env 两文件）；②legacy 目录缺失 → 跳过零异常；③legacy==当前根（回退场景）→ 不双重擦除；④幂等（二次调用 no-op，字节不变）；⑤APPDATA 缺失 → 跳过+留痕。既有 10 用例保持绿。

## 改法

三门管总（当前根验证通过→当前根+legacy 源一并擦）；legacy 源全部文件操作沿当前根同口径（原子写 tmp+rename/raw parse 保未知键/逐行字节保留/幂等 no-op/缺失跳过/失败留痕不阻断）；回退场景路径相等跳过。

## 先红后绿回归测试

新 legacy 用例先红（现行代码不擦 legacy 源→断言失败），修复后绿；既有 10 定向用例保持绿；基线 server 1293→只增不减。

## 验收命令

```bash
pnpm --filter @inkforge/server test -- <既有 legacy-key-erase 测试文件实名>   # 定向红→绿
pnpm --filter @inkforge/server test   # 全量只增不减
pnpm typecheck
pnpm lint
grep -n "APPDATA" apps/server/src/llm/legacy-key-erase.ts   # 应命中 legacyAppDataDir
```

## 约束

- 门/原子写/保未知键/幂等/留痕沿 D-4-C 既有口径——不发明新机制。
- worker 不擦（R4 纪律）：挂载点 index.ts 结构零改动，仅日志行扩展。
- commit 信息注明「GUI 未验证」（擦除真实演练延 owner 批收口实测）。
- 只 commit 不 push。