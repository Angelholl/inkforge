# 卡 SG：shrinkGuardFix 下限 60%→85%（owner 拍板 DEC-2026-1202-09①；写集=chapter.ts+相关测试）

**根因：** 观测实证 rewrite 逐轮缩水——版本链 6647→5060→4045（两轮各砍 24%/20%，终稿 4045=原稿 60.8% 贴线过关）；60% 下限数学上允许单轮砍 40%。owner 2026-12-02 拍板「砍 40% 太多」→ 下限收紧至 85%。

**改动文件集：** `apps/server/src/pipeline/chapter.ts`（M）+ 测试文件（执行者全仓 grep 定位 60%/0.6/shrink 相关钉值，预期 rewrite.test.ts / stitch.test.ts / gate 相关测试中的若干处；files_touched 以实际 grep 命中为准，卡面给预期清单而非死清单——**允许合理偏差但须在回报列明每个命中文件的改动理由**）。

**改法：**
1. chapter.ts shrinkGuardFix 模板串（:429-431 区段）：`≥ 原草稿的 60%` → `≥ 原草稿的 85%`；`${Math.round(draftCharCount * 0.6)}` → `${Math.round(draftCharCount * 0.85)}`。
2. 全仓 grep `60%|0\.6|shrink` 定位其余关联点（若字数下限另有 gate 判定/降档逻辑用 0.6，同步改 0.85 并在回报列明）；**只改与 shrink 守卫语义相关的 60%，不碰无关的 60% 值**（如 budget 表中数值恰为 60 的、其他比例语义的）。
3. 先红后绿：先把测试中 shrink 相关钉值（守卫文案断言/下限数值断言/缩水触发用例）改按 85% 断言跑红，再改实现转绿。
4. 新增一条回归用例：draft 6647 字场景下 rewrite 产出 5000 字（75%）→ 现行守卫应拦（85% 下限 5649 字 < 5000 不满足）——断言守卫文案含「85%」与下限 5649。

**回归测试：** 基线 server 870 只增不减，全绿。

**验收命令（以下命令均在项目根目录执行）：** `pnpm --filter @inkforge/server typecheck`（零错）；`pnpm --filter @inkforge/server test`（全绿 ≥870）。

**约束：** 只 commit 不 push；commit 只 add 实际改动文件、永不 -A/--no-verify；提交信息 Conventional+中文，正文 `verify:` + `Refs: DEC-2026-1202-09`，UTF-8 走 `git commit -F`。读 >4KB 文件用 pointer_tools。非交互禁提问；不连主库；时间盒 2h；输出与提交信息禁引业务原文串。
