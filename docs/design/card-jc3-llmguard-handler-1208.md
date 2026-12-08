# 卡：JC#3 llmGuard 收敛 Fastify setErrorHandler（backlog 清理批/线3-卡3）

**以下命令均在项目根目录执行。**

**指针令：** 执行中读取大于 4KB 的文件或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文（routes.ts 数千行，务必指针读）。

**硬规：** 只 commit 不 push；`git add -A` 禁止（精确文件清单）；卡外问题即停待裁决；测试基线只增不减（server 1293 起）；commit 正文含 verify: 验证结果 + Refs: backlog JC#3。**本卡属核心路由重构卡型——串行执行，禁与他卡并行。**

## 根因

`apps/server/src/http/routes.ts` 12 处 try/catch 重复 `if (llmGuard(reply, e)) return;`（llmGuard 定义 :136-142：NoProfileError → 503 `{error: e.message}`）。backlog JC#3 建议 Fastify setErrorHandler 一次映射消除。调研确证（docs/design/research-backlog-refactor-anchors-1208.md §JC#3）：
- 全仓无 setErrorHandler；`app.ts:33-58` buildApp 是唯一实例化点（Fastify v5，`Fastify({ logger: false })`）。
- NoProfileError 真值源 `apps/server/src/llm/resolve.ts:6`（extends Error，无 code 字段，message 固定「未配置模型接入：请先在设置页添加 profile」:51）。
- 12 处调用点 catch 的非 guard 兜底**不一致**：7 处 `throw e`（:223/:540/:566/:627/:822/:886/:941，落默认 500）；2 处 502{error,reason}（:459 refine/:1942 summarize）；1 处 502{error}（:1502 analyze）；1 处 degraded 200（:1781 fusion-gate `{rows:[],degraded:true,degradeReason}`）；1 处 warnings 降级 201（:423 settings-import/apply）。
- 唯一 llmGuard 行为测试=`test/http/api.test.ts:170-211`（零 profile 503，响应体 `{ error: '未配置模型接入：请先在设置页添加 profile' }`）。

## 改动文件

1. `apps/server/src/app.ts`：buildApp 内追加 `app.setErrorHandler(...)`：
   - NoProfileError → `reply.code(503).send({ error: error.message })`（响应体形状契约与 api.test.ts:202-210 同形）。
   - 非 NoProfileError → **逐字复刻 Fastify v5 默认 handler 行为**。执行者必须先实证：写一次性探针（最小 Fastify 实例 + 两个路由分别 throw `Error('x')` 与带 statusCode=400 的 error，用 inject 捕获默认响应形态），按实测形态实现复刻。**禁凭记忆写默认形态。** 探针脚本用完即删（不入 commit）。
2. `apps/server/src/http/routes.ts`：
   - 删 llmGuard 定义（:136-142）与 NoProfileError import 若不再直接引用（handler 侧需要 import——落 app.ts）。
   - 7 处纯 throw e 站点（:222/:539/:565/:626/:821/:885/:940 各 catch）：仅删 llmGuard 行，`throw e` 保留（NoProfileError 冒泡至全局 handler→503；其他错误仍走默认→行为等价）。
   - 5 处特殊站点：llmGuard 行改 `if (e instanceof NoProfileError) throw e;`——:423（warnings 兜底保留）/:458（502 refine 保留）/:1501（502 analyze 保留）/:1780（degraded 200 保留）/:1941（502 summarize 保留）。
3. 测试增补（`apps/server/test/http/` 下，沿现有布局；可在 api.test.ts 追加或新建文件）：**六类错误形态各至少一条断言**——400 校验失败 / 500 未捕获 throw / 503 零 profile（既有 :170-211 已覆盖则不重复）/ 502 refine 失败 / degraded 200 fusion-gate / warnings 201 settings-import。特征化钉迁移前后响应形状逐字节一致。

## 改法

setErrorHandler 系实例级——app.ts 唯一注册点。迁移原则=各站点「非 NoProfileError 兜底行为」逐字保留，只把 NoProfileError 路径全局收敛到 503。各站点行为等价性以特征化测试钉死。

## 先红后绿回归测试

特征化先行：迁移前写/确认六类形态测试（缺的补，有的跑绿留证）；迁移后同套全绿 + 全量只增不减。既有主网=api.test.ts:170-211。

## 验收命令

```bash
pnpm --filter @inkforge/server test -- test/http/api.test.ts   # 定向
pnpm --filter @inkforge/server test   # 全量只增不减
pnpm typecheck
pnpm lint
grep -n "llmGuard" apps/server/src/http/routes.ts              # 应零命中
grep -n "setErrorHandler" apps/server/src/app.ts                # 应一处
```

## 约束

- **零行为改变是硬门**——任何端点错误响应形状变化=卡失败。
- Fastify v5 默认形态复刻若实证不可靠（形态依赖内部细节/无法逐字复现）→ **停报待裁决**，不得自行降级。降级方案（主模型预裁）：保留 llmGuard 原样，JC#3 按「评估不采纳」收口并留痕理由。
- routes.ts 系核心路由文件——本卡串行执行。
- 只 commit 不 push。