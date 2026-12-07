# 卡 B2-04：数据根搬迁——壳侧 DATA_ROOT_REDIRECT 指针（Rust，R9/R10 fail-stop·严档）

> 批 2 | DEC-2026-1207-02（D-6=i）| 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §8+§10 Task-04（计划 v2 已提交 `ccd2994`）；**裁断点 1=严档覆写计划 §8 第 3 步**（见下）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决，不顺手修卡外任何东西。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：无硬依赖，全程并行（与 Node 侧文件集零交集）。

**裁断点 1=严档（派发口径，主模型裁 2026-12-07）**：指针文件存在但解不出有效可达绝对根（**含相对路径/垃圾内容**）→ fail-stop 拒启。理由=合 R9/R10「不静默换根」、杜绝「用户本意重定向但写错→应用静默用默认根→数据看似丢失」。owner 认可审毕但未单独确认此点——**本卡按计划 §8 解析序第 3 步的严档变体执行**（计划原文该步为 planner 默认「无效忽略+notes+默认根」）；若 owner 要改回「忽略+notes」仅改本卡一行（裁断域归 owner，执行者不得擅自选择）。

**根因**：owner 裁 D-6=i 数据/exe 分离为真实部署场景（exe 升级/重装不动数据；案 ii 整体搬家驳回）；现状仅整体搬家（`apps/desktop/src-tauri/src/main.rs:210-256` choose_data_root）；R9/R10 要求指针异常不静默换根。

**改动文件**（单文件）：
- Modify `apps/desktop/src-tauri/src/main.rs`（dataroot 模块常量+skip_name+choose_data_root+spawn_service release 分支+测试）

**指针机制（§8）**：`exe_dir\data\DATA_ROOT_REDIRECT` 文件（常量名 `DATA_ROOT_REDIRECT`），内容=目标根**绝对路径**（禁相对防 cwd 混淆）。**指针自身不随迁**：`skip_name`（main.rs:123-138，现有 pid/lock/标记/shell.log/.write-test/*.stale 清单）追加 `DATA_ROOT_REDIRECT`；指针留在默认根、目标根不回写指针。

**choose_data_root 解析序（严档版；main.rs:210 扩展，签名改 `Result<(PathBuf, Vec<String>), String>`，Err=fail-stop 原因；默认根判定后、迁移判定前读指针）**：
1. 指针文件不存在 → 既有逻辑零漂移（默认根+互锁/迁移照现状 main.rs:213-251）；
2. 存在且 trim 后为空 → **fail-stop**（R10：用户配置意图明确但未完成，不静默换根）；
3. 存在且非空但无法解析为有效绝对路径（相对/垃圾）→ **fail-stop（严档，取代计划 §8 第 3 步 planner 默认「无效忽略+notes+默认根」）**；
4. 有效绝对路径：目标目录存在且试写通过 → **采纳目标根**，后续互锁标记（MARKER_NEW :224-227 / MARKER_LEGACY :228-238）/has_migratable_content/copy_contents（:160-189，永不删源 :180-183）迁移逻辑全部以目标根为 new_root 走同一套；
5. 绝对路径但目标不可达/不可写 → **fail-stop**（R9：有效但目标不可达→不静默换根）。

**fail-stop 动作（§8）**：`spawn_service` release 分支（main.rs:89-104）拿到 Err → `log_line` 留痕（main.rs:141-150 先例，无控制台壳唯一可观测通道；尽力落 exe_dir\data）→ 壳不 spawn service、`std::process::exit(非零)`（windows_subsystem=windows 无控制台，用户可见=应用未启动+log 可查）。MessageBox 弹窗=不做清单（§12.9），不做。

**留痕**：log_line 每次指针采纳/fail-stop 落一行（严档下无「无效忽略」分支）。

**env 注入链零改动**：main.rs:98-100 以 choose_data_root 返回根注入三 env（LANDING_WORDS_USER_PATH/DATA_DIR/CONFIG_FILE 同根）——返回根即全链根；注释钉+测试断言三 env 同根。

**DPAPI × 搬迁相容**：blob 绑 user SID+machine+entropy、不绑路径——注释钉「blob 不绑路径」+交叉引用 Task-01（卡 B2-01）跨目录用例结果。

**改法（先红后绿）**：
1. 红：Rust 测试先行——①`DATA_ROOT_REDIRECT` 存在+目标根可写 → 返回目标根；②目标不可写 → Err（fail-stop）；③指针空内容 → Err；④指针相对路径/垃圾 → Err（严档）；⑤指针不随迁（skip_name）。红（现无指针逻辑）。
2. 常量 `pub const DATA_ROOT_REDIRECT: &str = "DATA_ROOT_REDIRECT";` + skip_name 追加（main.rs:123-138）。编译过。
3. choose_data_root 签名改 `Result<(PathBuf, Vec<String>), String>`，解析序按上述五步。步骤 1 全转绿。
4. spawn_service release 分支适配 Err：log_line 留痕→不 spawn→exit 非零。fail-stop 单测断言 Err 文案；编译过。
5. log_line 留痕断言含指针事件行。
6. env 注入链零改动说明钉注释（main.rs:98-100）。
7. DPAPI 跨目录相容注释钉。

**先红后绿回归测试**：Rust 新例 ≥5（生效/目标不可写 fail-stop/空指针 fail-stop/相对路径垃圾 fail-stop/skip 自身）；既有 dataroot Sandbox 单测（main.rs:258-344+ 先例，fresh/migration/half-copy 等）零漂移全绿。

**验收命令**（验证链硬序）：
```
cd apps/desktop/src-tauri && cargo test
cargo check --release   # 零警告
```

**约束**：release 态路径 cfg 门沿用（`#[cfg(any(not(debug_assertions), test))]` main.rs:116）；指针仅绝对路径语义；**不动 Node 侧任何文件**；copy_contents 永不删源语义不破（main.rs:180-183 先例）；fail-stop 仅壳侧退出、不碰数据文件；`DEFAULT_ENV_TEMPLATE`（main.rs:20-30，含 STRATA_API_KEY=placeholder 行，仅 release）零触碰；debris 勿动；commit 前查 branch=master；index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`；无 GUI 变更（Rust 壳，GUI 标注行=无 GUI 变更）。

**提交**：`feat(desktop): DATA_ROOT_REDIRECT 数据根搬迁指针（fail-stop）`，正文 `verify:` + `Refs: DEC-2026-1207-02`

**停手条件**：验收不可满足 / 文件集被迫越界 / 计划外缺陷 → 停卡上报主审，不临场改设计。