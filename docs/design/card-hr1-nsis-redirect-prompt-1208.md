# 卡：HR-1 NSIS 卸载器数据根指针提示（backlog 清理批/线1）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文（inkforge-installer.nsi 9854 行，务必指针读，用 grep 定位段落后摘读）。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；commit 正文含 verify: 验证结果 + Refs: DEC-2026-1207-03②。

## 根因

NSIS 卸载器对 DATA_ROOT_REDIRECT 指针零引用（`apps/desktop/src-tauri/nsis/inkforge-installer.nsi`，Section Uninstall :5401 仅删 $INSTDIR 文件清单）——数据根经指针搬迁后，卸载时外部根数据既不提示也不清理（HR-1，批 2 文档评审 critic 登记）。DEC-2026-1207-03② 裁决：卸载器检测到指针生效时**写提示让用户显式选择**外部根数据保留还是删除；不盲目跟随用户可编辑的指针文件递归删除。

## 锚点（调研确证：docs/design/research-hr1-hr2-anchors-1208.md §HR-1）

- 指针载体：`$INSTDIR\data\DATA_ROOT_REDIRECT` 文件（默认根=安装目录\data\，main.rs:78；指针不随迁、留默认根，main.rs:144/150）；内容=目标根绝对路径（main.rs:141 常量）。
- main.rs 严档语义（:261-295）：不存在→零漂移；trim 后空→无效；非绝对路径→无效；绝对路径→有效。卸载器「指针生效」判定镜像此语义（存在+trim 非空+绝对路径；不做试写探测——用户显式选择兜底）。
- 插入点：Section Uninstall（:5401）顶部，`CheckIfAppIsRunning`（:5405 附近）之后、Delete 行清单之前。
- 提示文本机制：自定义逻辑硬编码 MessageBox 中文文本（免语言文件改动）。
- 验证通道：makensis 本机可用（owner 装机先例）；模板需 ${PRODUCTNAME}/${MAINBINARYNAME} 等 define。

## 改动文件

1. `apps/desktop/src-tauri/nsis/inkforge-installer.nsi`：Section Uninstall 顶部插入 HR-1 块，逻辑钉死：
   - 指针路径 `$INSTDIR\data\DATA_ROOT_REDIRECT`；IfFileExists 不存在 → 跳过（零漂移现状）。
   - 存在 → FileOpen+FileRead 读内容入 Var → 去首尾空白（含 \r\n）→ trim 后空 / 非绝对路径（无盘符形态）/ 读取失败 → 视为「不生效」，跳过提示（无效指针不阻断卸载，维持现状行为）。
   - 有效绝对路径 → `MessageBox MB_YESNO|MB_ICONQUESTION` 硬编码中文提示，文本钉死：
     ```
     墨炉检测到数据根搬迁

     外部数据根： <target>

     是否删除外部数据根的数据？

     选「是」将递归删除该目录下全部数据（书籍/档案/生成记录等）；选「否」数据保留在磁盘。
     ```
   - IDYES → 防御守卫：target == $INSTDIR，或 target 为 $INSTDIR 祖先目录（带路径分隔符的字符串前缀比较）→ 跳过 RMDir（防指针指向安装目录/上级目录的灾难性删除；与 IDNO 语义一致=数据保留）；守卫过 → `RMDir /r "<target>"`。IDNO → 跳过（数据留盘）。
   - Var 声明按 NSIS 语法（段顶或脚本顶层，依模板惯例）。

## 改法

仅「生效」指针提示；RMDir /r 必在显式 IDYES + 守卫通过之后（DEC ②「用户显式选择」语义）；不动卸载段既有 Delete 行/CheckIfAppIsRunning/注册表清理。

## 先红后绿回归测试

NSIS 无 vitest 网。验证=makensis 语法编译通过：执行者定位 makensis（PATH 或 `C:\Program Files (x86)\NSIS\makensis.exe`），按模板头部要求构造 define 编译命令（${PRODUCTNAME}/${MAINBINARYNAME} 等最小集），编译输出落 `artifacts/hr1-nsis-compile/`。**编译失败=卡失败**。安装包行为实测延 owner（commit 信息注明「GUI/安装器未验证」）。

## 验收命令

```bash
grep -n "DATA_ROOT_REDIRECT" apps/desktop/src-tauri/nsis/inkforge-installer.nsi   # 应命中 HR-1 块
grep -n "Section Uninstall\|CheckIfAppIsRunning\|RMDir" apps/desktop/src-tauri/nsis/inkforge-installer.nsi
# 插入点须位于 Section Uninstall 内、CheckIfAppIsRunning 之后、Delete 行之前（pointer 摘读核对）
# makensis 编译验证命令（执行者按模板 define 要求构造，输出落 artifacts/）
```

## 约束

- 既有 Delete 行/CheckIfAppIsRunning/注册表清理段零改动。
- 不新增语言串（提示文本硬编码中文）。
- RMDir /r 必在显式 IDYES + 守卫通过之后——无例外。
- commit 信息注明「GUI/安装器未验证」。
- 只 commit 不 push。