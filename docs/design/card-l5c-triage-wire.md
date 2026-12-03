# Card-L5-C 分诊管线接线（唯一 LLM 分诊点）+ flag

以下命令均在项目根目录执行（相对路径）。计划真值=docs/plans/2026-12-03-l5-l6-plan.md 之「Card-L5-C」节（逐字同源，冲突以计划为准）+**R6 修正（DEC-2026-1203-09）两处须照改**：①用例 2 断言对象=「**currentVersion（受检版）** params.triageOverride 在场」（禁断言 best 版——skip 即 break 时 currentVersion 即 best 候选，但 needs_human/shrinkGuard 介入可分叉，注释按此写）；②测试夹具显式钉 `INKFORGE_REFACTOR_L4_MEM=off`（LEGAL_ENV 缺省即满足，卡面写明防 sequence 次序耦合）。

## 根因

蓝图 §⑤（refactor-blueprint-2026-12-02.md:64-65）「rewrite 前置唯一 LLM 分诊点」四分诊（误报/句修/段修/结构）；分诊失败不计轮次；低置信/超时/解析失败**回退规则门现行判定**（:82 禁无回退自动处理——chooseRewriteMode 零触碰）。分诊走 qc 角色（D-2，零新旋钮），误报 skip+记账 `params.triageOverride`（setVersionParams merge-patch 先例同构）。

## 改动文件

- 修改 `apps/server/src/config.ts`（双 flag L5_TRIAGE/_SHADOW）
- 修改 `packages/shared/src/domain.ts`（三 code：triage_skipped/triage_false_positive/triage_shadow）
- 修改 `apps/server/src/pipeline/chapter.ts`（gate.rewrite 分支插入 resolveChapterTriage+mode 分流+skip break+影读数）
- 新增 `apps/server/test/pipeline/triage-wire.test.ts`（6 it，含 R6 修正）
- 修改 `apps/server/test/config.test.ts`（仅追加）

rewrite.ts/gate.ts **零触碰**（chooseRewriteMode 现行判定恒为回退路径；git diff 空=准入证明）。

## 改法

按计划 Task-C1→C3 钉值逐字实现。关键钉值：
- resolveChapterTriage 局部 async 函数：off 态返回哨兵 `{kind:'off'}` 零调用零消费；主/影 on 组装 renderTriageTask（continuityAnchor 经 supplyGuard.fetch）→ roleProvider('qc').complete（temperature 0.2/topP 0.9/maxOutputTokens 512/meta step 'qc'）→ parse→resolve；catch → triageFallbackFromError
- mode 分流：skip→setVersionParams 记账+break（退出循环 finalize 照常）；targeted/full 覆写 mode；off/fallback 恒走规则门
- 影优先级：主影同开=主优先消费 verdict，影读数键照落；skip 场景影读数落 qc finishStep、非 skip 落 rewrite finishStep
- 行为零变化宪法：两 flag 缺省 off；off 路径事件/步表/rewrite user 与合入前逐字节一致（it-6 零变更锚，且 capturing 证明分诊调用零发生）

## 先红后绿回归测试

先落 triage-wire.test 证红（接线不存在）→ 实现转绿；it-3/it-4 回退路径与 off 对照逐字节=回退兜底回归锚。

## 验收命令（验证链硬序）

1. `pnpm lint` 绿
2. 定向：`pnpm -C apps/server exec vitest run test/pipeline/triage-wire.test.ts test/config.test.ts` 全绿（≥7 新 it）
3. `pnpm typecheck` 全仓绿
4. 全量 vitest 绿，总数 ≥ 1052（基线 1046 只增不减）；`git diff --stat` 既有测试仅 config.test 追加
5. `pnpm deadcode`：L5-B 登记的 TriageVerdictKind 临时告警本卡应消（消费面落地）；oxc-parser 崩溃挂账同前
6. 冒烟：`INKFORGE_MOCK=1 INKFORGE_REFACTOR_L5_TRIAGE=on INKFORGE_DATA_DIR=<临时目录> pnpm dev:server` 起 run → 默认 mock qc 文样非分诊格式 → parse_failed 回退 → notice(triage_skipped) 且管线完成（**回退兜底即冒烟锚**）；全 flag off 重启零 notice

## 约束

- **commit 前 git status 逐一核对写集 staged（memory.ts untracked 漏网先例 af84190）**
- 执行者只 commit 不 push；卡外问题停报勿越界
- chapter.ts 热文件：落码前读现行态，行号漂移以字面锚（gate.rewrite 注释/rounds++/chooseRewriteMode 调用行）为准
- 大文件用指针工具（python C:/Users/57850/.zcode/tools/pointer_tools.py），禁整读
- notice 文案/输出格式为内容钉值禁改字面
