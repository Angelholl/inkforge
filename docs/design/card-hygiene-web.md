# 执行卡 HY-WEB：卫生批 web 卡（死代码/轮询前缀/错误结构化/覆盖/夹具共享）

## 根因

存量 web backlog 六小项（DEC-2026-1120-07+1127+1203-03 授权插空清），锚点全在 docs/design/research-hygiene-batch-1203.md（本卡权威规格，逐项 path:line）。

## 改动文件

- 修改 `apps/web/src/hooks/useRunEvents.ts`（项①：删 37-38 死代码过滤+43 `void steps`，注释保持 38 行现行描述）；
- 修改 `apps/web/src/pages/RunPage.tsx`（项②：:29 回退轮询补 API_BASE 前缀，1 行；项③：:23 `→ 404` 消息嗅探改结构化判定）；
- 修改 `apps/web/src/api/client.ts`（项③：错误抛出改带 `status` 属性的 ApiError（:95 注释同步格式说明）——结构化真值源）；
- 修改 `apps/web/src/fusionGate.ts`（项⑪：:69-72 409 正则判类改 `err.status === 409 && err.body?.reason === 'stale-fingerprint'`，STALE_GATE_MESSAGE 单一来源保持）；
- 新增 `apps/web/src/hooks/useRunEvents.test.tsx`（项④：FakeEventSource 触发 onerror→GET 探测 404→notFound 置位，仿 RunPage.test.tsx :8 手法，40-60 行）；
- 新增 `apps/web/src/test/httpStubs.ts`（项⑦：导出 jsonResponse 共享）；
- 修改 12 个测试文件（项⑦清单见调研报告⑦节：各删本地 jsonResponse 定义改 import）；
- 修改 `apps/web/src/pages/RunPage.test.tsx`（项②回归：轮询 fetch URL 含 API_BASE；项③回归：404 结构化路径）+`FusionGateDialog.test.tsx`（项⑪回归：:239-241 stub 形态同步）。
- **写集红线：上述文件集之外零改动**（web 侧生产代码仅 hooks/useRunEvents.ts、pages/RunPage.tsx、api/client.ts、fusionGate.ts 四文件）。

## 改法

项③⑪合并为一次 client.ts 错误结构化（ApiError 带 status+body），RunPage/fusionGate 两消费点改判定；消息格式注释同步。行为变更=②⑪（带回归）；新增测试=③④；删改/共享=①⑦（全量跑绿豁免专项）。

## 先红后绿回归测试

- 项②回归：轮询 URL 含 API_BASE 断言；项③回归：ApiError 404 路径；项⑪回归：409 stale 整句替换用例保留改写 stub；项④=新增覆盖本体；
- 12 文件夹具共享化后 web 全量测试跑绿=行为零变化证明；基线只增不减（新增 hooks 测试）。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/web exec vitest run src/hooks/useRunEvents.test.tsx src/pages/RunPage.test.tsx src/components/FusionGateDialog.test.tsx` 全绿；
3. `pnpm typecheck` 零错；`pnpm -C apps/web exec vitest run` 全量绿；
4. `grep -rn "function jsonResponse" apps/web/src --include="*.test.tsx" | wc -l` ≤1（唯一来源=httpStubs 定义处不在 test 后缀内则为 0）；`grep -n "→ 404" apps/web/src/pages/RunPage.tsx` = 0；
5. 提交信息注明「GUI 未验证（主审黑盒待跑）」；只 commit 不 push。

## 约束

- 时间盒 4h+1h；超盒停报；卡外问题即停待裁决；12 文件机械替换不得顺手改任何断言；
- 大于 4KB 文件用 pointer_tools，禁整读；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
