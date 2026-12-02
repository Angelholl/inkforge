# 执行卡 Card-06 [FIX]：stitch 回路 finishReason 对齐修复

以下命令均在项目根目录执行。根因证据：docs/design/research-ab-confound-check.md 异常成因链节。

## 根因与改法
顶格续写回路自上线起从未触发：pipeline 判 `finishReason==='length'`（chapter.ts:91 一带），而 Anthropic 客户端透传 `stop_reason` 映射值为 `'max_tokens'`（anthropic.ts:75）。修法：finishReason 判定对齐（在客户端映射层归一为 'length'，或在判定处双值兼容——按最小改动面择一，全仓 grep finishReason 找齐所有判定点一并处理）。先红后绿：回归测试用 max_tokens 值断言 stitch 触发。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C apps/server exec vitest run（当前基线 848/91，只增不减）

## 约束
只 commit 不 push；改动面最小（客户端映射或判定点+回归测试）；提交信息注明「GUI 未验证」；超卡即停。
