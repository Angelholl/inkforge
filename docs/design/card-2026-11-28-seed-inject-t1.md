# 卡 T1：seedText 注入 planner prompt 独立槽（F1 主根因）

**执行通道：** opencode/hy4-flash-free（限时窗 DEC-2026-11-18-01）
**计划真值：** docs/plans/2026-11-28-seed-planner-inject.md 任务 T1（阅读大于 4KB 文件用 pointerize/read_pointer/read_diff_only，禁止整读全文：`python C:/Users/57850/.zcode/tools/pointer_tools.py`）

## ① 根因与问题

owner 实测反馈：蓝图编辑区「基于已有草稿扩展」未按用户手写内容扩写，AI 自编全新场景。已实证主根因：`apps/server/src/http/routes.ts:530-541` 的 planner 注入槽清单（hardRules/continuity/imitation/plot/spectrum/outlineCard/worldview/prevTail/draftText/task）**没有 seed 槽**——seedText 路径下用户四栏内容（goal/beats/mustHaveBeats/bannedTopics）零进 planner prompt，planner 拿到空任务全编新节拍。对照先例：draftText 散文通道 :526-528 有注入槽（措辞「请保留其情节走向与要点」）+ 预算 3000 head 截断 + 超限 warning（:564）。

## ② 改动文件（仅限以下三个）

- Modify `apps/server/src/http/routes.ts`
- Modify `apps/server/test/http/blueprint-suggest.test.ts`
- Modify `apps/server/test/http/blueprint-text.test.ts`（新增 1 例路由级集成）

## ③ 改法（六处钉死改动，精确值以计划真值为准）

1. 新增局部函数 `renderSeedBrief`：用户原文用「用户原文开始/用户原文结束」围栏包裹；指令措辞**软化钉死**：「覆盖用户场景要点，可合并相近场景；新增节拍仅限衔接」——不得写「逐条/逐场景必须对应」（防 BEATS 上限截断→502）。
2. suggest 路由体接线：seedText 解析成功非空时构造 seedBrief 传入 core。
3. `suggestBlueprintCore` 签名加可选末参 `seedBrief: string | undefined`；批量端点两参调用对可选参数天然兼容，无需改。
4. slots 在 draftText 槽（:539）与 task 槽（:540）之间插独立 `seedText` 槽，预算 3000、head 截断，沿用 assembler 既有机制。
5. 超 3000 截断 warning：逐字文案仿 draftText 先例（:564），全角标点。
6. 测试 4+1 例（先红后绿）：①mock planner 断言 user prompt 含围栏包裹的 seed 四字段+软化指令文本；②8 节拍长 seed 不触发 BEATS 超限/502 行为可接受；③owner 原景复现——散文整段落 goal 栏时注入槽含该段；④超 3000 截断 warning 出现；⑤blueprint-text.test.ts 路由级集成例（seedText 全链路含 T0 合并语义）。

## ④ 验收命令（以下命令均在项目根目录执行）

```bash
pnpm --filter ./apps/server exec vitest run test/http/blueprint-suggest.test.ts test/http/blueprint-text.test.ts
pnpm --filter ./apps/server run typecheck
npx eslint apps/server/src/http/routes.ts
```

（工程管理为 pnpm；vitest 路径相对 apps/server 包目录。）

## ⑤ 约束

- 红线：只 commit 不 push；卡外问题即停待裁决，不得顺手改。
- 本卡不连主库、不读写任何书籍正文数据；测试 fixture 一律中性自造字符串，禁引任何作品原文。
- 测试基线只增不减：server 全量 `npx vitest run apps/server` 开卡先数基线、收卡比对。
- 全局槽预算（config.ts:114/:118 等）不动；shared 零改动。
- 前置依赖：T0 已合入（集成例依赖新合并语义）——严格串行 T0→T1。
