# 调研：HR-1/HR-2 锚点与 DEC-2026-1207-03 裁决原文

日期：2026-12-08。来源：主审兜底亲执（子代理通道故障）。

## DEC-2026-1207-03 裁决原文（docs/decision-log.md:1438 起，逐字摘录关键段）

**② HR-1 = 卸载器提示让用户选择**：
> 卸载器在卸载时若检测到指针生效，**写提示让用户显式选择**外部根数据保留还是删除；不盲目跟随用户可编辑的指针文件递归删除（critic HR-1 风险顾虑以「用户显式选择」语义保住）。落地=后续 NSIS 卡（未派）；实施前「卸载不清理外部根、数据留盘」现状行为维持（文档 A2.4 诚实声明不变）。

**③ HR-2 = 擦除扩域**：
> H1 擦除范围扩至旧 `%APPDATA%` 迁移源——DPAPI 加密+D-4-C 三门验证通过后，旧目录（`%APPDATA%\dev.inkforge.app\`）config.json/inkforge.env 明文 key 字段一并擦除（消残留面）。落地=后续卡（legacy-key-erase.ts 扩域，门/原子写/保未知键/幂等沿 D-4-C 同口径；未派）；实施前擦除范围仍仅当前数据根（文档 A1 诚实声明不变）。

**补记（第④项落裁）**：「config.json 只读」不变量调整为可变；HR-2 擦除扩域由此规则内化，未来写入面不再以该不变量为由逐次呈报。既有擦除护栏（D-4-C 三门/原子写/保未知键/幂等/留痕）保留为工程实践。

## HR-1 锚点（NSIS 卸载器）

- **指针载体**：`DATA_ROOT_REDIRECT` 文件，位于**默认数据根**（=安装目录\data\，main.rs:78「数据根=安装目录\data\ 扁平放置」）；内容=目标根**绝对路径**（禁相对防 cwd 混淆）；指针自身不随迁（skip_name，main.rs:150）、留在默认根、目标根不回写（main.rs:144）。常量：main.rs:141 `pub const DATA_ROOT_REDIRECT: &str = "DATA_ROOT_REDIRECT"`。
- **严档解析五步**（main.rs:261-295 resolve_redirect_root）：①不存在→Ok(None) 零漂移；②trim 后空→Err 拒启（R10）；③非空但非绝对路径→Err 拒启（严档）；④有效绝对路径且目标存在+试写通过→Ok(Some)；⑤目标不可达/不可写→Err（R9）。DEC ②「指针生效」语义对照=存在+非空+绝对路径（卸载器场景不做试写，RMDir 前用户显式选择兜底）。
- **NSIS 现状**：`apps/desktop/src-tauri/nsis/inkforge-installer.nsi`（9854 行）——`Function un.onInit` :5381、`Section Uninstall` :5401。卸载段现状：NSIS_HOOK_PREUNINSTALL 宏→`CheckIfAppIsRunning "$INSTDIR\${MAINBINARYNAME}.exe"`→Delete 行清单（app exe/resources/迁移 SQL/node_modules，0018-0023 用 `$INSTDIR` 显式形态、0006-0017 缺前缀系历史残留=backlog #11 cosmetic）→（后段注册表清理）。**零 DATA_ROOT_REDIRECT 引用、零外部数据根交互**——卸载不清理外部根（现状行为，DEC ② 确认实施前维持）。
- **插入点**：Section Uninstall 顶部，CheckIfAppIsRunning 之后、Delete 行之前（外部根数据独立于 $INSTDIR，提示先行不影响后续文件删除）。
- **提示文本机制**：模板标准页用 `$(uninstallApp)` 等语言串；自定义逻辑可硬编码 MessageBox 文本（免语言文件改动）。
- **验证通道**：makensis 本机可用（owner 装机先例「桌面端 makensis 直编译装机 D:/inkforge」，tauri build 缺 rc.exe 故直编译）；模板需 ${PRODUCTNAME}/${MAINBINARYNAME} 等 define——编译验证命令由执行者按模板头部要求构造，输出落 artifacts/。apps/desktop/scripts/stamp-nsi.mjs 为版本戳脚本（非编译脚本）。

## HR-2 锚点（擦除扩域）

- **现行擦除**（apps/server/src/llm/legacy-key-erase.ts，105 行，B2-05 产物）：
  - `KEY_FIELDS = ['STRATA_API_KEY', 'INKFORGE_CLOUD_API_KEY']`（:14）。
  - `inkforgeEnvPath()`（:20-22）= configFilePath() 同目录 inkforge.env。
  - `shouldEraseLegacyKeys()`（:31-55）D-4-C 三门（磁盘真值现读）：①readProvidersFileDetailed kind=ok；②所有非空 keyRef 带 dpapi:v1: 前缀；③本进程全部带前缀 keyRef 解密成功。任一不满足→不擦+reason。
  - `eraseLegacyKeyFields()`（:63-106）：config.json raw JSON.parse 保未知键→delete 两 key 字段→writeSettingsFile 原子写；inkforge.env 逐行删 `^\s*(STRATA_API_KEY|INKFORGE_CLOUD_API_KEY)\s*=` 行、其余逐字节保留→tmp+rename 原子写。两文件缺失各自跳过；parse 失败留痕跳过；幂等（字段已不存在→no-op 不重写）。返回 {erasedConfig, erasedEnv}。
- **挂载点**（apps/server/src/index.ts:21-31，service only、worker 不擦=R4 纪律）：`rewriteProvidersEncryptionAtStartup()`（:22）→ `shouldEraseLegacyKeys()`（:24）→ 门过则 `eraseLegacyKeyFields()`（:26）+ 日志；门不过 warn 不阻断。
- **旧 %APPDATA% 迁移源**：main.rs:76 `legacy_dir = app.path().app_config_dir()`（Tauri identifier=`dev.inkforge.app`，tauri.conf.json:5 → %APPDATA%\dev.inkforge.app\）；main.rs:126「一次性迁移：旧 %APPDATA%\dev.inkforge.app 内容扁平拷入（幂等可续跑、**永不删旧**）」——源残留 config.json/inkforge.env 明文 key 即 HR-2 擦除对象。main.rs:178 copy_contents(src,dst,flatten_data)；:325 `copy_contents(legacy_dir, &new_root, true)`。
- **回退场景**（main.rs:240/243）：安装目录不可写→数据根回退=legacy_dir（%APPDATA%）——此时「当前数据根」==「旧迁移源」，扩域擦除须防同目录双重擦除（幂等可保，但路径相等判断更净）。
- **server 侧路径解析**：`process.env.APPDATA` + '\dev.inkforge.app'（Windows 恒有 APPDATA；非 Windows/缺失→跳过扩域+留痕）。identifier 字符串与 tauri.conf.json:5 对齐（注释钉出处）。
- **测试基线**：B2-05 验收=定向 10/10（legacy-key-erase 测试文件在 apps/server/test/llm/ 下，执行者以 grep 定位实名）；全量 1293/133。

## 验收命令

```bash
grep -n "DATA_ROOT_REDIRECT\|Section Uninstall\|CheckIfAppIsRunning" apps/desktop/src-tauri/nsis/inkforge-installer.nsi
grep -n "legacy-key-erase\|eraseLegacyKeyFields\|shouldEraseLegacyKeys" apps/server/src/index.ts
grep -rn "legacy-key-erase\|legacyKeyErase" apps/server/test --include=*.ts -l   # 既有测试文件实名
grep -n "identifier" apps/desktop/src-tauri/tauri.conf.json
```