# 卡：cap200-D4 server 测试夹具收拢（DEC-2026-1130-02）

以下命令均在项目根目录执行。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

**前置：无**（与 D2 并行；纯重构）。**本卡 5 文件超「一卡一两文件」常规，理由：新建夹具与其四个消费者必须同卡才能跑通验证链。**

计划真值：docs/plans/2026-11-30-chaptercount-cap-200.md「追加清理批 D1–D4」表；评审依据＝Standards 轴判断题②（blueprintText 生成器与捕获式 harness 在测试间逐字重复）。

## 一、根因
C2 期间 `blueprintText(chapters)` 在 `test/http/outline.test.ts` 与 `test/imitation.test.ts` 各写一份，捕获式 provider/harness 工厂在 outline 与 outline-tree 两文件重复。上收到既有惯例目录 `apps/server/test/fixtures/`。

## 二、改动文件与改法
- Create `apps/server/test/fixtures/plannerHarness.ts`（**不带 .test 后缀**，免被 vitest 当套件收集），导出三件：
```ts
export function blueprintText(chapters: number): string;              // '# n / GOAL / BEATS / - 节拍 / HOOK' 块串，逐字照现有实现
export function makeCapturing(texts: string[]): { provider: LlmProvider; calls: CapturedReq[] }; // CapturedReq={maxOutputTokens:number;timeoutMs:number;signal?:AbortSignal}
export async function buildCapturingApp(blocks: number): Promise<FastifyInstance>;               // 独立 tmpdir 夹具库＋捕获式 plannerProvider，用例末 app.close()
```
- Modify 四测试文件改为 import 上述件、删本地重复实现：`test/http/outline.test.ts`、`test/http/outline-tree.test.ts`、`test/imitation.test.ts`、`test/http/imitation.test.ts`

## 三、断言改动
**零改动**——纯搬家。22 条既有断言（含 654000/2322000/22048/58048/2888/900000 钉值与 signal instanceof）必须原样绿；用例数不减。

## 四、验收命令
- `pnpm --filter @inkforge/server exec vitest run test/http/outline.test.ts test/http/outline-tree.test.ts test/imitation.test.ts test/http/imitation.test.ts` → 22/22 全绿
- `pnpm --filter @inkforge/server typecheck` → 零错误；`pnpm lint` → exit0

## 五、约束
只动上述文件；src/**（含 pipeline/budget.ts）禁改——那是 D3 的地盘。测试一律 mock provider＋临时目录夹具库，**禁碰 apps/server/data**。执行者只 commit 不 push；Conventional 前缀＋中文描述，正文 `verify:` ＋ `Refs: DEC-2026-1130-02`。永不 `--no-verify`、永不 `git add -A`。
