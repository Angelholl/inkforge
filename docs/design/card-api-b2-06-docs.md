# 卡 B2-06：文档收口 + 搬迁操作指引 + 换机指引 + 归档素材

> 批 2 | DEC-2026-1207-01/02 | 设计源：`docs/plans/2026-12-07-batch2-dpapi-dataroot.md` §10 Task-06（计划 v2 已提交 `ccd2994`）
> 以下验收命令均在项目根目录执行（相对路径）。执行者只 commit 不 push；卡外问题即停待裁决。
> 指针令：执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py`（pointerize/read_pointer/read_diff_only），禁止整读文件全文。

**依赖**：Task-02b/03/04/05 全部落地后收口。

**根因**：D-4 终版语义、D-6=i 用户操作、§9 换机指引、H1=a [DEPENDENCY-IMPACT] 须落文档；decision-log 归档动作归主模型（本卡只出素材）。

**改动文件**：
- Modify/New `docs/` 用户文档（README 或 docs/ 搬迁/换机节，执行时按仓库布局定名）
- **文件集排除 `docs/decision-log.md`**（零触碰，归档动作归主模型）

**改法**：
1. **搬迁三步操作**（退出应用 → 移动数据目录到新根 → 在 exe 旁 `data\` 写指针文件 `DATA_ROOT_REDIRECT`（内容=目标根绝对路径）→ 重启）+ fail-stop 行为说明（指针异常=空/相对路径/垃圾/目标不可达 → 应用不启动+log 位置 exe_dir\data）——**按严档语义写**（裁断点 1=主模型裁严档，owner 未单独确认）。
2. **换机指引**：拷数据目录到新机 + 逐 profile 重输 key；providers.json 的 baseUrl/model/label/roles 全存活，仅 key 需重输（重输路径=既有 PUT /api/profiles/:id 三态）；明示新机不会误擦 config.json key——D-4-C 门保护（换机拷贝场景密文不可解→门 3 必不满足→不擦）。
3. **DPAPI 安全边界**：CurrentUser+常量熵；blob 绑 user SID+machine+entropy 不绑路径（同机换目录密文仍可解）；「常量熵非秘密」诚实声明（D-3）；H2 语义措辞按定案——「H2 触发器消除（旧版读 v2=密文当 key→401，但配置存活可编辑），根因由 D-4-A 另行封堵」。
4. **归档素材段**（交主模型，不入 decision-log）：H1=a 执行结果 + [DEPENDENCY-IMPACT]「config.json 只读」不变量泛化复议提请 + 回滚清单④影响说明。
5. **装机端到端演练清单**（owner 真实测试域）：演练隔离按 L-20261206-02（env 先于启动+启动前断言 dataDir/端口非默认+启动-查杀-清理同脚本；不指主库 `apps/server/data`；不用默认端口 8787/8788）；mock 仅认 env（INKFORGE_MOCK 不写文件通道）。

**回归测试**：无代码；验收=文档评审（主模型+critic）。

**验收命令**：无（评审制）。

**约束**：不写代码；`docs/decision-log.md` 零触碰；debris 勿动（`nil`、`.zcode/`、`gui-test-screenshots/`、`tmp-smoke/`、`docs/plans/2026-12-03-l5-l6-plan.md` 改动）；commit 前查 branch=master；index.lock 等待重试不删锁；amend/reset 前 `git log -1` 复核 HEAD 归属（L-20261207-01）；提交五步，永不 `--no-verify`、永不 `git add -A`；无 GUI 变更。

**提交**：`docs: 批 2 搬迁/换机指引与安全边界收口`，正文 `verify:` + `Refs: DEC-2026-1207-01/02`

**停手条件**：文档与已落地代码行为冲突 → 停卡上报主审（以实现真值为准修订文档措辞须报告），不临场改设计。