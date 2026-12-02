# 执行卡 Card-07 [THINK]：LLM 调用思考模式强制开关

以下命令均在项目根目录执行。背景：docs/design/research-ab-confound-check.md（A/B 臂思考态不一致混淆定档；管线请求体字段集固定于 anthropic.ts:12-20，零思考控制）。

## 改法
anthropic 客户端请求体加可选思考控制参数：env `INKFORGE_LLM_THINKING`（值 on/off/unset，默认 unset=维持现状零行为变化）；显式设置时在请求体注入对应字段（Anthropic 兼容端点通用形态：`thinking: {type:'disabled'|'enabled', budget_tokens:...}` 或 chat_template_kwargs——以仓内既有 anthropic 兼容调用形态与 LM Studio/Anthropic 兼容层可接受字段为准，先探针验证生效再定字段）。config.ts 挂到 llm 段。

## 生效验证（卡内必做）
单步探针（mock 或对本地端点一次小调用）：off 时响应无思考段且 completion tokens 显著低于 on；若端点不认注入字段（行为不翻转），在测试与注释中如实记录「本端点不支持请求级思考控制」，不要伪装生效。

## 验收命令
pnpm -C apps/server typecheck && pnpm -C apps/server exec vitest run（当前基线 850/91，只增不减）

## 约束
默认 unset 零行为变化（回归测试钉默认态）；只 commit 不 push；改动面=anthropic.ts+config.ts+测试；提交信息注明「GUI 未验证」；超卡即停。
