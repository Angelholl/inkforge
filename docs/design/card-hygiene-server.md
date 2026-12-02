# 执行卡 HY-SRV：卫生批 server 卡（deleteBook 清理/钉版收拢/source union/标题勘误）

## 根因

L1 批遗留 backlog 四小项（DEC-2026-1203-01 挂账+DEC-2026-1203-03 授权插空清），锚点全在 docs/design/research-hygiene-batch-1203.md（本卡权威规格，逐项 path:line）。

## 改动文件

- 修改 `apps/server/src/db/repositories/books.ts`（项⑤：deleteBook 清理清单 :402-415 追加 contract_versions/prompt_snapshots 两表子查询式 DELETE（仿 :402-404 形态，2 行））；
- 修改 `apps/server/src/http/routes.ts`（项⑥：tryCompileContract :877 三调用点 :891/:995/:1027 钉版样板收拢为单一写库辅助函数，20-30 行净变化；**注意与 W-A 五端点追加区无交叠，行号漂移以符号锚点定位**）；
- 修改 `apps/server/src/contract/types.ts`（项⑧：:73-81 `source: string` 收紧为 7 值 union `ContractSource`（取值集=调研报告⑧节 grep 全量清单），导出类型+替换参数类型）；
- 修改 `apps/server/test/db/open.test.ts`（项⑨：:38 首用例标题「user_version=13」勘误为现值——**以发放时树值填写**（G1-A/W-A 合入后=20），断言体 :40 起核对实值一致才改标题，断言值若不等先行停报）；
- 修改 `apps/server/test/db/books.test.ts` 或相邻仓库测试（项⑤回归：建书+写契约快照+deleteBook→两表零残留断言）。
- **写集红线：上述文件集之外零改动**（禁触 collect.ts/compile.ts——⑧ 类型收紧须两消费文件编译通过但不改动它们，字面量全兼容）。

## 改法

项⑤回归必带（行为变更=删书清理面扩大）；项⑥收拢=机械提取（三调用点行为零变化，既有钉版幂等断言跑绿为证）；项⑧=类型级收紧（tsc 即验证）；项⑨=标题字符串勘误（docs 级）。

## 先红后绿回归测试

项⑤新回归用例先红后绿；既有用例零改动零删除（open.test 标题字符串为唯一例外）；基线只增不减（+1）。

## 验收命令

以下命令均在项目根目录执行：

1. `pnpm lint` 零错；
2. `pnpm -C apps/server exec vitest run test/db/books.test.ts test/db/open.test.ts` 全绿（文件名以现树为准，books 仓库测试若在别处先 grep 定位）；
3. `pnpm typecheck` 零错；`pnpm -C apps/server exec vitest run` 全量绿总数只增；
4. `grep -n "contract_versions" apps/server/src/db/repositories/books.ts` ≥1（清理清单内）；`grep -n "ContractSource" apps/server/src/contract/types.ts` ≥1；
5. 提交（Conventional+中文描述+verify 行；只 commit 不 push）。

## 约束

- 时间盒 3h+1h；超盒停报；卡外问题即停待裁决；
- 大于 4KB 文件用 pointer_tools，禁整读；routes.ts 行号漂移以符号锚点（tryCompileContract/调用点上下文）定位；
- 永不 `git add -A`；永不 `--no-verify`；执行者自测视为未验证。
