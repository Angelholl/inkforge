# 卡 DG2：methodSlot 方法论槽（毛颖调研 #3；写集=5 文件）

**根因：** draft 注入「怎么写」的正向方法论缺失（research-maoying-vs-inkforge.md Q4#3——墨炉常驻=设定供给，毛颖常驻=创作纪律）。本卡新增常驻方法论槽注入 beat-pacing 要点。#1 worldview 摘要化不在本卡（归①契约层）。

**G0 三问（章程 §1①）：** 质量问=A/B 五维读数（句切分/对话占比等）改前改后对照（主审卡外跑 continuation-ab.mjs）；复杂度问=零新增用户旋钮（常驻槽无开关）；目标问=正文天花板·节拍/钩子，预期=五维对照改善，止损=字数带不破、tok/s 退化≤20%。

**改动文件集（只准动这五个）：** `apps/server/src/pipeline/methodology.ts`（A）、`apps/server/src/context/assembler.ts`（M）、`apps/server/src/config.ts`（M）、`apps/server/test/context/assembler.test.ts`（M）、`apps/server/test/config.test.ts`（M）

**改法（行号=master 基线，编辑按内容锚为准）：**
1. 新建 methodology.ts：导出 `METHOD_SLOT_TEXT` 常量与 `renderMethodSlot(): string`，文本逐字照抄：
```
【本章写法要点】
- 节拍：目标→冲突→收获的小环推进，章内至少一次起伏（冲突升级或反转）。
- 开头：300 字内入戏——事件或张力直接开场，不做设定铺陈。
- 爽点：至少一次小爽点（反击/进展/揭示/情感回报任一形态）。
- 钩子：章尾留改变下一章前提的钩子（新威胁/新信息/关系变化/未决抉择任一），禁空悬。
- 对话与动作推动剧情：关键信息走现场，少长独白与静态心理铺陈。
- 灌水警报：不重复已交代信息，不写无关场景；拿不准的展开宁可保守后移。
```
2. config.ts DraftBudgets 加 `methodSlot`：默认档 800、draft8k 档 0（:126-139 区段风格族全零同口径）。
3. assembler.ts draftSlots：新 methodSlot 槽（预算取 budgets.methodSlot；预算 0 不产槽——prev2Tail :107 守卫同款）；槽位插在正向风格族（styleDims/styleRules/freqTerms）之后、blueprint 槽之前；slotReport 计入该槽。
4. 先红后绿：assembler.test.ts 槽序钉测试更新（新序含 methodSlot）+两新用例（methodSlot 槽产出 METHOD_SLOT_TEXT；预算 0 不产槽）先红，实现转绿；config.test.ts 预算钉值补 methodSlot 800/0。

**回归测试：** 基线 server 只增不减（当前 ≥859）；点名既有装配保护网（槽位序/tail 截断/预算守卫）全绿。

**验收命令（以下命令均在项目根目录执行）：** `pnpm --filter @inkforge/server typecheck`（零错）；`pnpm --filter @inkforge/server test`（全绿，基线只增不减）。

**约束：** 只 commit 不 push；commit 只 add 写集文件、永不 -A/--no-verify；提交信息 Conventional+中文，正文 `verify:` + `Refs: DEC-2026-1202-01`，UTF-8 走 `git commit -F`。读 >4KB 文件用 python C:/Users/57850/.zcode/tools/pointer_tools.py。非交互禁提问；files_touched 必须=写集且非空；不连主库；时间盒 4h；输出与提交信息禁引业务原文串。
