# 执行卡 Card-01 [D+E]：续写回路风格槽 + needs_human 降档止损

以下命令均在项目根目录执行。唯一任务真值=docs/plans/2026-12-01-continuation-quality.md 的 Card-01 节（步骤/签名/测试迁移清单以计划为准，本卡为入口）。背景与根因见 docs/design/research-continuation-quality-samples.md、research-continuation-pipeline.md。

## 根因与改法
- D：stitch/expand 回路裸回灌（render.ts renderStitchContinuation/renderExpandContinuation，调用点 chapter.ts:302/310/456）致续段文风漂移——新增 renderContinuationStyleBlock（只带规则/词表行，禁带原文样本防 15 字 plagiarism 误触），两签名加可选参，三调用点传入。
- E（owner 拍板=降档入库+标记）：gate 收口 needs_human → 降档入库（版本 params.degraded 标记，章状态恒 done）；queue.ts:84-96 防护——管线 outcome 被忽略静默续跑、catch 路径 skipFailures 跳过堵死章，两处按计划改造。

## 步骤
按计划文档 Card-01 节 checkbox 串执行（先红后绿：每项改动先写失败测试再实现；约 15 处 needs_human 断言迁移清单在计划内）。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C apps/server test（基线只增不减）&& pnpm -C packages/shared typecheck

## 约束
只 commit 不 push；Conventional 前缀+中文描述；只改计划列出的文件集（prompts/render.ts、pipeline/chapter.ts、worker/queue.ts+计划列出的测试文件）；提交信息注明「GUI 未验证」；超卡即停。
