# 执行卡 RU-UI：rerun/adoptPartial 运行卡按钮组（有 API 无 UI 补齐）

## 根因

DEC-2026-1119-01 批落了 rerunChapter/adoptPartial 后端 API，web 仅 client.ts 封装（:239-240/:262-263）零组件调用——失败/中断 run 无重跑与残稿采纳入口。owner 2026-12-03 裁无人值守补 UI 卡。权威规格=docs/design/research-rerun-adopt-ui.md。

## 改动文件

- 修改 `apps/web/src/components/RunAsideCard.tsx`（TERMINAL 分支 :63-67：加「重跑本章」按钮（done/failed/cancelled 三态显示；**两击确认模式**=首击变「确认重跑？」再击执行、blur/3s 复原，零新组件防误触——后端 rerun 无幂等锁）+加「采纳残稿」按钮（**仅 failed|cancelled** 显示，单击直接执行）；rerun 成功→`invalidateQueries(['book', bookId])`+跳转 `/runs/{newId}`（runAction :16-24 先例）；adoptPartial 成功→inline 提示「已存为草稿版本，去阅读页切换」+invalidate 同键；404→提示「该章无残稿」；mutation pending 期间双按钮 disabled（防重复触发））；
- 修改 `apps/web/src/pages/RunPage.tsx`（:74-84 按钮组补状态门：暂停仅 running/继续仅 paused/取消仅 ACTIVE——研究 :53 实证现无条件渲染系待修点，顺带修（同文件同语义族）；TERMINAL 态加「重跑本章」同 RunAsideCard 两击确认模式）；
- 修改 `apps/web/src/components/RunAsideCard.test.tsx`（新增 4-5 it：TERMINAL 显示重跑/两击确认调用 api.rerunChapter 断言参数与跳转/failed 显示采纳残稿/done 不显示采纳残稿/404 提示文案/pending disabled）；
- 修改 `apps/web/src/pages/RunPage.test.tsx`（新增 2 it：ACTIVE 态取消可见 done 态取消不可见/TERMINAL 重跑在场）。
- **写集红线：上述四文件之外零改动**（client.ts 封装已存在零改；后端零触碰——rerun 无幂等锁的加固属后端独立卡，本批不做，UI 层以 pending-disabled+两击确认缓解）。

## 改法

语义边界：resume=同 run 断点续跑（仅 paused，「继续」既有按钮），rerun=新建 run 重来（仅 TERMINAL）——入口按状态互斥防误触；adoptPartial=残稿另存 draft 版本（`params.salvaged=true`，不动 current 指针），非破坏性 hence 无确认弹窗、成功提示引导去阅读页。

## 先红后绿回归测试

新增 6-7 it 先红后绿；既有用例零改动零删除（RunAsideCard/RunPage 既有测试若因按钮组状态门破断言，按行为变更语义修订并在提交信息列明——此为唯一例外，逐处列明不可静默）；基线只增不减。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/web exec vitest run src/components/RunAsideCard.test.tsx src/pages/RunPage.test.tsx` 全绿；
3. `pnpm typecheck` 零错；`pnpm -C apps/web exec vitest run` 全量绿只增；
4. `grep -n "rerunChapter\|adoptPartial" apps/web/src/components/RunAsideCard.tsx apps/web/src/pages/RunPage.tsx` ≥4；
5. 提交信息注明「GUI 未验证（主审黑盒待跑）」+行为变更例外清单；只 commit 不 push。

## 约束

- 时间盒 4h+1h；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
