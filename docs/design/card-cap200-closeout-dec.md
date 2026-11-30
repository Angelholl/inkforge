# 卡：cap200-C4 收口（DEC-2026-1130-02 归档＋批次验证链）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**前置：C1–C3 全部合入本地 master。** 本卡独占 `docs/`；**只写 DEC 条目，不改任何源码或测试**。执行者＝主审（收口验证不得由被验的执行者自证）。

## 一、要归档的决策（正文必含七条）
落点：`docs/decision-log.md`，紧接 :963 的 DEC-2026-1130-01；**DEC-2026-1130-02 已核空闲**。

1. chapterCount 上限 **50→200**，三处对齐（schemas.ts:166 / routes.ts:68 / schemas.ts:207），单一真值源＝shared `CHAPTER_COUNT_CAP`。
2. 三个调用点接 `estimateOutputBudget`（DEC-2026-1126-06 helper）：树系数 25、蓝图与仿写反推系数 70，钉实测上沿；`totalBudget` 反推式改用动态 outputBudget（行为零变化，防小窗口 provider 触底）。
3. **超时分档（实测校准后定）**：大纲树固定 **600s＋UI 甜区 ≤150**；蓝图 suggest 与仿写反推段走**动态** `clamp(ceil(budget/30)*1200, floor, 2_400_000)`（蓝图下限 600_000、仿写下限 900_000）；仿写结构/文风两调保持 4096＋900s。
4. **实测依据**：本地端到端 27.3 / 36.1 / 41.4 tok/s（iq3_s，n=3，含 prefill，删书备份库 85d606ef 直读）；真实件一条 22,306 token / 539s——即树 N=200 属零余量通过、N≤150 舒适。详见 docs/design/research-2026-11-30-planner-tokens-per-sec.md。
5. 取消与前端墙：三端点 `abortOnDisconnect`→provider signal 贯通；前端 `withTimeout` 安全网 **4,800,000 / 9,600,000 ms**（最坏串行总和之上，服务端先掐）；三入口经 `clampChapterCount`＋甜区文案，解除 `Math.min(50)` 反向封顶；默认值 12/8/12 不动。
6. 单卡 50 章／全局 300 章上限（decision-log:502）**不改代码**——200 章书需 ≥4 张滚动卡覆盖，属输入形态约束，UI 甜区提示已含。
7. 关联 Refs：DEC-2026-1126-06（helper）、DEC-2026-1130-01；计划真值 docs/plans/2026-11-30-chaptercount-cap-200.md。

## 二、批次验证链（硬序，任一环失败即停）
`pnpm lint` → `pnpm --filter @inkforge/shared test && pnpm --filter @inkforge/server test && pnpm --filter @inkforge/web test` → `pnpm typecheck` → `pnpm build:web` → 冒烟（dev 8787 `GET /api/health` 200）→ `pnpm audit --prod` **比基线零新增**才放行。

## 三、GUI 黑盒（web-gui-tester，目验前先调 lessons；隔离测试书，勿连主库）
①大纲树输 201 → 提示「章数已按 200 章处理」＋span「上限 200 · 600s 内甜区 ≤150 章」可见；②新书蓝图生成中「取消生成」可点、界面复位，span 显 BIG 文案；③仿写输 300 → 拆解按 200 章发起。提交信息注明「GUI 已验证」。

## 四、收尾
code-review（本批 ≥3 文件触发，与提交三查合并）→ 修正 → 提交五步（secret 扫描→commit→三查→push 前远程核对→push 后 ls-remote 复核）。**push 与否听 owner**：C1–C3 各卡只 commit。
