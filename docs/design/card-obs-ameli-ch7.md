# SH 观测卡：阿美第七章墨炉重跑 × 毛颖定稿账同尺对照（确定收益快照观测，G2 门输入）

**目的：** 确定收益（methodSlot+正向核对表+正向修法）落地后的产出侧对照读数——隔离库重跑阿美书第七章，以 owner 句级尺 `_cal2.ps1` 跑同尺读数，对照毛颖第七章定稿账（真值=J:\创作\_derived\续写素材登记.md §F：8356 字/情色句占比 32.9%/感叹号 6.91‰/气口 22.0‰/引号 126 配平/叙述段均长 55.4 字）。毛颖侧读数直接引用台账（owner 主编独立复核过），不重跑。

## 步骤

1. **隔离库副本（仓库外）**：python sqlite3 backup（`mode=ro` 源）或 better-sqlite3 `.backup` 把 `apps/server/data/inkforge.db` 复制到 scratch 隔离目录（**禁止放仓库内**，如 `C:/Users/57850/.zcode/cli/tmp/inkforge-obs/`）；副本含 settings（Strata 端点配置随副本走）。主库与 dev 8787 全程零接触。
2. **独立端口起服务**：`INKFORGE_DATA_DIR=<scratch副本目录> INKFORGE_PORT=8791 pnpm --filter @inkforge/server start` 后台起（worker 自动拉起；起前探 8791 空闲；启动口径可先读 `scripts/eval/continuation-ab.mjs` 照抄其隔离实例做法，>4KB 用 pointer_tools read_pointer）。
3. **重跑第七章**：参照 continuation-ab.mjs 的实际调用方式（同书同章 generate；书 id=30eeb376-dd1a-4b1f-a85e-63206858927a，章号 7；maxRounds 口径照脚本）——注意该章已有正文版本，确认 API 的重跑语义（rerun/重新生成参数）后再发；生成走 Strata API（副本 settings）。
4. **轮询 run 终态**：每 60s 查一次，done 即止；**60 分钟未终态=停报**（回报卡在哪步+最后状态），不杀进程不重发。
5. **导出正文**：从副本库读第七章最新 version 正文写 scratch 文件（`ameli-ch7-rerun.txt`，UTF-8）。
6. **同尺读数**：`powershell -NoProfile -ExecutionPolicy Bypass -File "J:\创作\_derived\_cal2.ps1" "<导出文件路径>"`（参数形态先看脚本头注释适配；若脚本按管道/多参数设计，照其口径喂）。
7. **报告落盘** `docs/design/obs-ameli-ch7-ab.md`：纯数字——墨炉读数表+毛颖定稿账对照表（五项逐一对）+run 概况（时长/轮数/rewrite 触发次）+口径说明。**零正文零引文**（同 SH 纪律：词表级敏感串零出现）。
8. **收尾**：杀 8791 服务进程；副本目录保留（scratch 内，不删）；临时脚本移出仓库。

## 纪律

- 全程敏感正文不回传：报告只含数字/状态/路径；导出正文文件留 scratch 不进任何回报。
- dev 8787 与主库零写入；副本库随便写（它就是用来被 run 写的）。
- Strata API 生成失败/超时：回报失败原因（含 HTTP 状态/报错原文脱敏），不重试超过 2 次。

## 验收命令（以下命令均在项目根目录执行）

- 报告存在且含五项对照表（字数/情色句占比/感叹号‰/气口‰/引号配平）+run 概况+口径说明；
- `git status --short` 仓库内仅新增报告一个文件；
- scratch 副本目录存在且 8791 端口已释放。

**时间盒：90 分钟**（生成慢，显式放长；超盒停报）。
