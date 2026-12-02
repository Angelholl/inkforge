# 卡 DG1：QC 正向核对表 + rewrite 正向修法（毛颖调研 #4+#6；写集=5 文件）

**根因：** 注入指令以禁令为主缺正向判据（research-maoying-vs-inkforge.md Q4#4/#6，蓝图 DEC-2026-1202-01「确定收益先落地」件）。本卡把 QC 从纯负向找茬升级为「负向+正向核对表」，rewrite 指令从纯禁令升级为「禁令+改写方向」。

**G0 三问（章程 §1①）：** 质量问=QC 输出含 positiveChecklist 四键读数、rewrite 指令含改写方向句（结构可测；盲评/收敛轮数归 owner 实测）；复杂度问=零新增用户旋钮（纯注入文本+additive 输出字段）；目标问=正文天花板·章结构，预期=QC 漏报降、rewrite 收敛轮数≤现行，止损=QC 误报率与现行持平不升。

**改动文件集（只准动这五个）：** `apps/server/src/pipeline/render.ts`（M）、`apps/server/src/pipeline/chapter.ts`（M）、`apps/server/test/prompts/contract.test.ts`（M）、`apps/server/test/pipeline/rewrite.test.ts`（M）、`apps/server/test/quality/gate.test.ts`（M）

**改法（行号=master 基线，编辑按内容锚为准）：**
1. render.ts renderQcTask（:88-108 区段）追加正向核对指令段（固定文本，禁改判据）：
```
【正向核对（逐项判 pass/fail，evidence 引原文不超过 20 字）】
- openingHook：开头 300 字内是否入戏（事件或张力直接开场）
- midTurn：章内是否有至少一次起伏（冲突升级或反转）
- endCliffhanger：章尾钩子是否改变下一章前提（新威胁/新信息/关系变化/未决抉择）
- payoff：本章是否有至少一次小爽点（反击/进展/揭示/情感回报）
```
并在 QC 输出格式说明中追加 additive 字段 `positiveChecklist: { openingHook|midTurn|endCliffhanger|payoff: {pass, evidence} }`。
2. render.ts 新导出 `renderPositiveFixHint(kind: string): string`——kind→正向修法句映射（kind 现行枚举以代码为准，下列为初稿按现行五禁令对齐）：cliche→「改为只属于本人物的具体反应（感官细节/习惯动作/语气癖），删通用描写」；echo→「改为推进新信息或新变化，删与前文重复处」；script→「展开成现场：动作+对话+感官，让读者看到而非被告知」；shrink/shrinkGuard→「砍静态描写与重复心理，保留推进剧情的句」；fewshot/fewShotGuard→「范例只取腔调与尺度，内容走本章自己的事」；未知 kind→空串。
3. chapter.ts rewrite taskInstruction 组装处（:394-405 区段）：top major finding 的既有禁令句后追加一句「改写方向：」+renderPositiveFixHint(kind)（每 finding 至多一条，仅 major 级）。
4. **门不消费（硬约束）**：quality/gate.ts decideGate 零改动、不读 positiveChecklist——gate.test.ts 加一条兼容钉：含/不含 positiveChecklist 字段的 QC 输入 → decideGate 输出逐字一致。
5. 先红后绿：contract.test.ts 新断言（QC prompt 含正向核对段+输出格式含 positiveChecklist）先红；rewrite.test.ts 新断言（major finding 的 taskInstruction 含「改写方向：」）先红；实现转绿。

**回归测试：** 基线 server 只增不减（当前 ≥859）；点名既有保护网全绿。

**验收命令（以下命令均在项目根目录执行）：** `pnpm --filter @inkforge/server typecheck`（零错）；`pnpm --filter @inkforge/server test`（全绿，基线只增不减）。

**约束：** 只 commit 不 push；commit 只 add 写集文件、永不 -A/--no-verify；提交信息 Conventional+中文，正文 `verify:` + `Refs: DEC-2026-1202-01`，UTF-8 走 `git commit -F`。读 >4KB 文件用 python C:/Users/57850/.zcode/tools/pointer_tools.py。非交互禁提问；files_touched 必须=写集且非空；不连主库；时间盒 4h；输出与提交信息禁引业务原文串。
