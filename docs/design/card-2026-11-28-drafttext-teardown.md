# 卡 T3：draftText 死通道裁撤（DEC-2026-1128-02 owner 拍板）

**执行通道：** opencode/hy4-flash-free（限时窗 DEC-2026-11-18-01）
**计划真值：** docs/decision-log.md DEC-2026-1128-02 条目（本卡即单卡全规格，无独立计划文档）；占用面盘点=code-reader 2026-11-28 报告（行号以开卡现场为准，漂移±5 行内自行对齐）。

## ① 根因与问题

前端四栏文本化后，`POST /api/books/:bookId/blueprint-suggest` 的 `draftText` 字段（整篇散文草稿→planner 注入）仅 API 可达成死通道，且与 F1 seedText 注入槽语义重叠。owner 拍板裁撤（DEC-2026-1128-02）。zod schema 非 strict：删除键后，仍带 draftText 的请求被静默剥键、200 正常走 seedText——**拆除不动语义，不加 .strict()**（会误伤其他未知键容忍）。

## ② 改动文件（仅限以下四个）

- Modify `apps/server/src/http/routes.ts`
- Modify `packages/shared/src/api.ts`
- Modify `apps/server/test/http/blueprint-suggest.test.ts`
- Modify `apps/web/src/pages/BookDetailPage.test.tsx`

## ③ 改法（六处删除+一处类型清理+测试）

1. routes.ts `blueprintSuggestSchema`（约 :66）：删除 `draftText: z.string().min(1).max(20000).optional()` 一键；seed/seedText 零改动。
2. routes.ts 单章路由调用（约 :484）：`suggestBlueprintCore(bookId, body.chapterNo, seed, body.draftText, seedBrief)` → `suggestBlueprintCore(bookId, body.chapterNo, seed, seedBrief)`。
3. routes.ts core 签名（约 :508）：`draftText?: string` 参数删除，`seedBrief` 前移为第 4 参（批量端点两参调用零改动）。
4. routes.ts brief 构造（约 :546-548）：`draftTextBrief` 整块删除（含「【散文草稿】用户已为本章写好草稿…」措辞）。
5. routes.ts slots（约 :559）：draftText 槽行删除；seedText 槽（F1）与 warning（约 :585 散文草稿超 3000 行）中前者保留、后者删除。
6. packages/shared/src/api.ts（约 :246-249）：`BlueprintSuggestBody.draftText?: string` 字段删除，注释中凡提及 draftText 的短语一并清掉不留悬空引用（最终注释只描述现存 seed/seedText 字段）。
7. blueprint-suggest.test.ts：删除两整用例——「draftText 进 schema 且注入 planner user；空串 400」（约 :103-113）、「draftText 超 3000 head 截断 + warning」（约 :115-124）；约 :313 起 F1 describe 用例零改动（其 `not.toContain('【散文草稿】')` 断言恒真保留）。
8. blueprint-suggest.test.ts **新增 1 例**（并入 F1 describe 或新 describe 均可）钉剥键兼容：
   payload `{ chapterNo: 9, draftText: '整篇散文草稿不应被注入', seedText: { goal: '一句话目标' } }` → 断言 200；末次 planner `req.user` 含 `【用户蓝图草稿】` 与 `一句话目标`、**不含** `【散文草稿】` 与 `整篇散文草稿不应被注入`；`blueprint.goal === '一句话目标'`。用例名：`draftText 死通道：同发请求被 zod 剥键、仅 seedText 槽生效（DEC-2026-1128-02）`。
9. BookDetailPage.test.tsx（约 :765）：`expect(body.draftText).toBeUndefined()` → `expect(Object.keys(body)).not.toContain('draftText')`（原写法在 shared 类型删字段后编译不过）；该用例标题若含「不发 draftText」措辞保留即可。

## ④ 验收命令（以下命令均在项目根目录执行；pnpm 工程，vitest 路径相对各包目录）

```bash
pnpm --filter ./apps/server exec vitest run test/http/blueprint-suggest.test.ts test/http/blueprint-batch.test.ts test/http/blueprint-text.test.ts
pnpm --filter @inkforge/shared exec vitest run
pnpm --filter @inkforge/web exec vitest run src/pages/BookDetailPage.test.tsx
pnpm -w typecheck
npx eslint apps/server/src/http/routes.ts packages/shared/src/api.ts apps/server/test/http/blueprint-suggest.test.ts apps/web/src/pages/BookDetailPage.test.tsx
```

## ⑤ 红线与约束

- 只 commit 不 push；卡外问题即停待裁决，不得顺手改。
- **同名不同物勿动**：apps/web `DistillProfilesShell.tsx`/`PlotProfilesSection.tsx`/`SpectrumProfilesSection.tsx` 内 `draftText` 是蒸馏页本地草稿框变量，与本通道无关，零改动；`apps/web/dist/` 为构建产物勿手改。
- 历史卡文档（card-br5/br6、json-textify-c0/c1/c2、seed-inject-t1）不改，由 DEC-2026-1128-02 声明取代。
- 基线变化如实记录：server 722→721（删 2 增 1）、web 234→234（断言改写数量不变）、shared 34→34——本批系 owner 拍板删死通道，净 -1 属裁决内特例，verify 行写明。
- 提交信息：`refactor(server,shared): blueprint-suggest 裁撤 draftText 死通道（zod 剥键兼容+同发用例钉值）`，正文 `verify: server 全量 <实测> 例/web 全量 <实测> 例/typecheck 零错/eslint 零告警；GUI 未涉及（仅测试断言改写）` + `Refs: DEC-2026-1128-02`。禁 --no-verify、禁 git add -A。不连主库、fixture 中性自造。
