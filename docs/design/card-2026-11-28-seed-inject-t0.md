# 卡 T0：mergeSeedIntoBlueprint 补 bannedTopics 合并（F2）

**执行通道：** opencode/hy4-flash-free（限时窗 DEC-2026-11-18-01）
**计划真值：** docs/plans/2026-11-28-seed-planner-inject.md 任务 T0（阅读大于 4KB 文件用 pointerize/read_pointer/read_diff_only，禁止整读全文：`python C:/Users/57850/.zcode/tools/pointer_tools.py`）

## ① 根因与问题

owner 实测反馈：蓝图编辑区「基于已有草稿扩展」未按用户手写内容扩写。已实证根因链之一：`apps/server/src/http/routes.ts:461` 把解析出的 `seed.bannedTopics` 传进 `mergeSeedIntoBlueprint`，但 `apps/server/src/http/blueprint-merge.ts` 的 `mergeSeedIntoBlueprint`（:7-19）函数体无一行消费该字段（:6 注释「bannedTopics 不在合并范围保持 model 侧」）——用户在禁写话题栏填写的内容在合并阶段被静默丢弃。

## ② 改动文件（仅限以下两个）

- Modify `apps/server/src/http/blueprint-merge.ts`
- Modify `apps/server/test/http/blueprint-merge.test.ts`

## ③ 改法

1. `mergeSeedIntoBlueprint` 补 `bannedTopics` 合并分支：seed 条目置前 + 模型条目 trim 全等去重追加（与既有 beats/mustHaveBeats 合并同构）；同步更新 :6 注释。
2. 测试改写+新增：改写现钉「bannedTopics 保持 model 侧」那例（约 :29-30）为新语义（改写非删，基线只增不减）；新增 1 例 seed∪model 去重用例。注意：模型侧 `parseBlueprint` 恒产 `bannedTopics: []`（apps/server/src/llm/plainproto.ts:209），并集语义测试须用 mock 注入非空 model 侧，或只测 seed 非空分支——二选一在测试里写清。
3. 先红后绿：先改/增测试跑出红，再实现分支跑绿。

## ④ 验收命令（以下命令均在项目根目录执行）

```bash
npx vitest run apps/server/test/http/blueprint-merge.test.ts
npm run typecheck -w apps/server
npx eslint apps/server/src/http/blueprint-merge.ts apps/server/test/http/blueprint-merge.test.ts
```

## ⑤ 约束

- 红线：只 commit 不 push；卡外问题即停待裁决，不得顺手改。
- 本卡不连主库、不读写任何书籍正文数据；测试 fixture 一律中性自造字符串，禁引任何作品原文。
- 测试基线只增不减：server 全量 `npx vitest run apps/server` 开卡先数基线、收卡比对（改动测试=改写不算减）。
- 与 T1 串行（T1 的路由级集成例依赖本卡新合并语义）；与 T2（web 卡）文件集天然互斥。
