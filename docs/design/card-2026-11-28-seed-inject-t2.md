# 卡 T2：蓝图 goal 栏粘贴防呆提示（F3）

**执行通道：** opencode/hy4-flash-free（限时窗 DEC-2026-11-18-01）
**计划真值：** docs/plans/2026-11-28-seed-planner-inject.md 任务 T2（阅读大于 4KB 文件用 pointerize/read_pointer/read_diff_only，禁止整读全文：`python C:/Users/57850/.zcode/tools/pointer_tools.py`）

## ① 根因与问题

owner 实测把整段散文贴进蓝图四栏的「蓝图目标(goal)」栏。goal 为单行 input，多行粘贴被浏览器剥换行挤成一行且无任何提示——用户难以察觉内容形态与栏位语义不匹配。F1（seedText 注入 planner 独立槽）已让贴进 goal 的内容对 planner 可见，本卡纯补 UX 防呆：**仅前端非阻断提示**，不改后端解析/合并语义、不改 shared、不动 C0 计划决策钉值 2（goal 仍单行 input）。

## ② 改动文件（仅限以下两个）

- Modify `apps/web/src/pages/BookDetailPage.tsx`
- Modify `apps/web/src/pages/BookDetailPage.test.tsx`

## ③ 改法（钉死值）

1. goal input 加 `onPaste` handler：`e.clipboardData.getData('text')` 结果**含 `\n` 或 length ≥ 200** 时置提示 state 为真。
2. 条件渲染提示行挂在 goal 栏下方，`data-testid="goal-paste-hint"`，文案逐字：
   `检测到多行或超长粘贴：将合并为单行。场景序列请逐行填入下方「节拍」栏，本栏建议只留一句话目标。`
3. 消失时机：goal input `blur` 或其值发生 `input` 变更即收（state 置假）。
4. 非阻断：不影响粘贴默认行为（不 preventDefault）。
5. 测试 3 例（先红后绿，fireEvent.paste 注入 clipboardData）：
   - `goal 粘贴含换行文本→防呆提示出现`：getData 返 `'第一行\n第二行'` → `getByTestId('goal-paste-hint')` 在场且文案逐字；
   - `goal 粘贴超 200 字单行→提示出现`：getData 返 `'甲'.repeat(200)` → hint 在场；
   - `goal 粘贴短单行→无提示`：getData 返 `'一句话目标'` → `queryByTestId('goal-paste-hint')` 为 null。

## ④ 验收命令（以下命令均在项目根目录执行；工程管理为 pnpm，vitest 路径相对 apps/web 包目录）

```bash
pnpm --filter @inkforge/web exec vitest run src/pages/BookDetailPage.test.tsx
pnpm --filter @inkforge/web exec vitest run
pnpm -w typecheck
npx eslint apps/web/src/pages/BookDetailPage.tsx apps/web/src/pages/BookDetailPage.test.tsx
```

## ⑤ 约束

- 红线：只 commit 不 push；卡外问题即停待裁决，不得顺手改。
- 测试夹具中性自造字符串，禁引任何作品原文。
- 测试基线只增不减：web 全量开卡先数基线、收卡比对（本卡预期 +3）。
- 提交信息正文注明「GUI 未验证（主审收口黑盒）」。
- 后端（apps/server）与 shared（packages/shared）零改动；与 T1 文件集天然互斥。
