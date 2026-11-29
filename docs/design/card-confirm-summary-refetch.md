# 卡：摘要确认落库后刷新人物卡列表（单点修 bug）

> 以下命令均在项目根目录执行（相对路径命令）。改动文件集=本文所列两文件，超出即停回退。

## 一、根因（已由主审完成代码级调研，勿再重查）

- 现象：补摘要/续写流程弹「未匹配处理」→ 点「确认落库」后，新建人物卡**已入库**（服务端 `apps/server/src/pipeline/summarize.ts` 的 `commitSummarize`→`createCharacter` 正常落库），但页面「人物卡」区不显示；**退出书库重新进入**（组件重挂载、query 重新 fetch）才出现。
- 根因：`apps/web/src/pages/BookDetailPage.tsx` 的 `confirmSummary`（约 718-731 行）成功分支只调 `void refetch()`（book query），**未调 `refetchCharacters()`**；而 characters query（约 338-341 行）**无 `refetchInterval` 轮询兜底**（对照：book 4s、foreshadowings 5s 有轮询），缓存不失效 → UI 不刷新。
- 同页正常样本（差异即证据）：人物卡增/删/改六处接线（约 516/626/641/652/680/690 行）操作成功后均调 `void refetchCharacters()`；`confirmSummary` 是唯一改人物数据却漏刷人物列表的接线点。

## 二、改动文件

1. `apps/web/src/pages/BookDetailPage.tsx` — 修一行
2. `apps/web/src/pages/BookDetailPage.test.tsx` — 新增回归测试一条（基线只增不减）

## 三、改法

`confirmSummary` 的 try 块内，`await api.summarizeCommit(...)` 成功后的 `void refetch();`（约 726 行）之后补一行：

```ts
void refetchCharacters();
```

只做这一处修复。禁止顺手改：foreshadowings query（已有 5s 轮询兜底）不动、不加轮询、不重构其他接线点。

## 四、先红后绿回归测试

1. 新用例（放 `apps/web/src/pages/BookDetailPage.test.tsx`，复用文件内既有摘要流程 mock 模板：`/chapters/\d+/summarize` POST 与 `/summarize/commit` POST 的 fetch mock、「补摘要」按钮→弹窗→确认落库路径，约 207-219/360/397 行附近有现成样例）：
   - characters GET（`/api/books/b1/characters`）初始返回固定 fixture；
   - 触发补摘要→弹窗→点「确认落库」→ commit mock 返回 `{ ok: true }`；
   - **断言：commit POST 之后存在新的 GET `/api/books/b1/characters`**（利用 calls 数组有序：commit POST 的 index 之后出现 characters GET；挂载初次的 characters GET index 必须小于 commit index，确保是"再次拉取"）。
2. 红绿序：先写测试跑一次（当前代码下 commit 后无第二次 characters GET）确认**红**，再落第三节一行修复跑**绿**。红绿结果都要在回报中留痕（命令+关键输出行）。

## 五、验收命令（依次执行，任一失败即停）

```bash
pnpm --filter @inkforge/web typecheck
pnpm lint
pnpm --filter @inkforge/web test -- BookDetailPage
pnpm --filter @inkforge/web test
```

## 六、约束

- 只 commit 不 push；提交信息 Conventional 前缀+中文描述（例：`fix(web): 摘要确认落库后刷新人物卡列表（回归随修）`）。
- 不连主库：测试全部走 mock fetch，禁止起 dev server、禁止读写 `apps/server/data`。
- 指针令：读取大于 4KB 的文件（本文两目标文件均超）或查看改动，用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁止整读文件全文。
- 回归测试基线只增不减；不得删除/改弱既有用例。
