# 卡：C1 weights 退役——删字段、混合档案恒按绑定全集均分（DEC-2026-1129-01④）

以下命令均在项目根目录执行（执行者 cwd=仓库根）。

## 一、背景与根因

owner 拍板（DEC-2026-1129-01④，docs/decision-log.md:928）：融合比例 weights 字段整套退役，只保留高级设置的每维 dimsSource；混合档案默认按绑定档案全集均分。存量快照比例 nuance 丢失不可逆=owner 已接受。连带退役：legacy「贡献维数计权」双分支、Σ=100 校验、张力行 lever:'weights' 落点（占比= 行归 none：比例恒均分、无单档旋钮）。DEC-2026-1117-05 对应条款由主审以执行留痕补记修正（非本卡工作）。

## 二、改动文件与改法

行号为 2026-11-29 实测锚点，以语义定位为准。大文件（>4KB）读取用 `python C:/Users/57850/.zcode/tools/pointer_tools.py` 的 pointerize/read_pointer/read_diff_only，禁整读全文。

### shared 类型面
1. `packages/shared/src/fusion.ts`
   - :26-30 `TensionRowDto`：lever 联合收窄为 `'dim' | 'none'`；注释改「落点两类：dim=该维改跟随档案 / none=门外无旋钮（占比=类落点随 weights 退役归 none，DEC-2026-1129-01④）」；`profileId` 字段（仅 weights 行映射用）删除。
   - :68 `FusionGateConfirmBody.styleBinding.weights` 字段删除（styleBinding 剩 primary/aux/dimsSource 三键）。
   - :96-115 `nudgeWeights` 函数整体删除（含 export）。
2. `packages/shared/src/api.ts`
   - :342-343 `StyleBindBody.weights?` 删。
   - :349-350 `StyleBindingDto.weights` 删，注释改「混合档案恒按绑定全集均分（DEC-2026-1129-01④），无比例字段」。

### server schema/routes
3. `apps/server/src/http/schemas.ts`
   - :86 weights 行删；:88-90 superRefine 触发条件移除 `v.weights !== undefined`（其余三键保留）。
   - :128-139 规则 8 整块删除。
   - :395 weights 行删；:414-423 对应 refine 规则块删。
   - zod strip 模式静默剥未知键（先例=draftText 裁撤 8b9b9c8）：旧客户端带 weights 提交=200 且按均分落库，用测试钉住。
4. `apps/server/src/http/routes.ts`
   - :371 绑定对象去 `weights: {}` 键。
   - :938 注释更新；:943 weights 提取行删；:959 透传删；:961 实参去 weights。
   - :1399-1403 张力行 weights 映射块整体删除（`profileName` 字段已不存在；该处 map 可简化为直接透传 rest）。

### server fusion/pipeline/repo/migration
5. `apps/server/src/fusion/apply.ts`
   - :23 `ConfirmDecisions.styleBinding.weights` 删；:62 解构去 weights；:77 `buildStyleBundle` 实参去 weights；:79 `setBookStyleBinding` 实参去 weights。
6. `apps/server/src/fusion/fingerprint.ts`：:11 注释改「（含 dimsSource；比例字段已退役 DEC-2026-1129-01④）」。
7. `apps/server/src/fusion/tension.ts`
   - :23 `TensionRow.lever` 收窄 `'dim' | 'none'`；`profileName` 字段删。
   - :101-104 `占比=` 分支改 `return { lever: 'none' };`（行仍解析、冲突照常呈现，仅无把手）。
8. `apps/server/src/db/repositories/books.ts`
   - :140-141 `StyleBinding.weights` 字段删，注释改均分语义。
   - :160 `weightsJson` 行删；:161-167 与 :169-176 两条 INSERT 去 weights_json 列与绑定值。
   - :186 SELECT 去 weights_json；:195 返回对象去 weights 键。
9. 新建 `apps/server/src/db/migrations/0017_drop_style_weights.sql`：
   ```sql
   -- 0017：weights 退役（DEC-2026-1129-01④）：删 book_style_profiles.weights_json。
   -- 存量比例语义不可逆退役（30/30/40→均分），owner 已接受；回滚=重建列（数据不可恢复）。
   ALTER TABLE book_style_profiles DROP COLUMN weights_json;
   ```
10. `apps/server/src/style/merge.ts`
    - :53 `StyleBundleV2.weights?` 删；:51-52 注释改「比例字段已退役（DEC-2026-1129-01④），旧快照残留键被 parse 剥弃、合并恒均分」。`mergeVersion` 不动（注释已明示其非合并语义闸）。
    - `buildStyleBundle`（:84 起）参数与写入面去 weights。
    - 步骤 3（:236-252）useWeights/legacy 双分支整段替换为：
      ```ts
      // DEC-2026-1129-01④：混合档案恒按绑定档案全集均分；legacy 贡献维数计权与 Σ=100 加权路径整套退役
      const weights = new Map<string, number>();
      for (const id of ids) weights.set(id, 1);
      ```
      步骤 4 六轴加权、步骤 7 席位分配**不动**（等权自动=平均/均席，余数平手由既有 sort 稳定性保绑定序）。
11. `apps/server/src/pipeline/chapter.ts`：:136 回落绑定对象去 `weights: {}` 键。

### web
12. `apps/web/src/components/FusionGateDialog.tsx`
    - :27 `StyleChoice` 收窄 `'keep' | 'dims'`。
    - :59/:62 weights state 删；:66 weightsBefore 删；:68 legacyWeights 判定删。
    - :90-97 weightsDirty 判定与提交体 weights 删（styleBinding 改三键）。
    - 配方区比例输入 UI 块整删；张力行 weights 分支（:126-153 区内 lever==='weights' 相关）删，占比= 行按既有 none 类渲染；`nudgeWeights` import 删。
13. `apps/web/src/pages/BookDetailPage.tsx`
    - :139 `normalizeWeights` 导出函数删。
    - :189 绑定类型去 weights；:203-206 rawWeights/weightsTouched state 删；:215 重置逻辑删；:269-271 提交体 weights 块删；比例输入区 UI 删。
14. `apps/web/src/api/client.ts`：无直接 weights 引用，随 shared 类型编译通过即可，不单独改。

## 三、先红后绿回归测试

基线：server 721 / web 234 / shared 34，**只增不减**（退役用例删除须以新钉值用例补足并净增）。

先红（改前跑新用例应失败）→ 改 → 后绿。新用例清单：

- `apps/server/test/style/merge.test.ts`：①三档案绑定（无任何比例信息）→ 六轴=各档案值的 round(平均)、席位=SAMPLE_QUOTA 按绑定序均分；②构造带旧 weights 残留键的快照 JSON → 合并结果与①完全一致（dead key 钉）。删除：原加权/legacy 双分支用例。
- `apps/server/test/db/repositories.test.ts`：①迁移后 `PRAGMA table_info(book_style_profiles)` 不含 weights_json；②setBookStyleBinding→getBookStyleBinding roundtrip 返回对象无 weights 键、dimsSource 完整保真。
- `apps/server/test/http/style.test.ts`：①PUT 绑定 body 带 `weights: {主:60,辅:40}` → 200、zod 剥键、回读绑定行为=均分；②不带 weights 正常绑；③legacy `{profileId: 字符串}` 形态照旧 200。删除：Σ=100 400 用例。
- `apps/server/test/http/fusion-gate.test.ts`：①confirm body.styleBinding 带 weights → 剥键成功落库；②占比= 张力行响应 lever='none' 且无 profileId；③指纹断言更新（StyleBinding 无 weights 键后指纹值必变属预期——pinned 值随实测更新并注明）。
- `apps/server/test/fusion/tension.test.ts`：占比= 落点解析 → `{ lever: 'none' }`。
- `apps/server/test/fusion/fingerprint.test.ts`：pinned 哈希更新（预期变化）。
- `packages/shared/test/fusion.test.ts`：nudgeWeights 用例删除；类型面编译钉（如 `const r: TensionRowDto = { lever: 'none', ... }` 形态断言如既有风格允许）。
- `apps/web/src/components/FusionGateDialog.test.tsx` / `apps/web/src/pages/BookDetailPage.test.tsx`：比例输入区/配方区用例删除；新增「无比例输入区渲染」「占比= 行按 none 类渲染」钉值用例。

## 四、验收命令

静态→定向→全量：

```bash
pnpm --filter @inkforge/shared typecheck && pnpm --filter @inkforge/server typecheck && pnpm --filter @inkforge/web typecheck
pnpm --filter @inkforge/shared test
pnpm --filter @inkforge/server test -- --run test/style/merge.test.ts test/db/repositories.test.ts test/http/style.test.ts test/http/fusion-gate.test.ts test/fusion/tension.test.ts test/fusion/fingerprint.test.ts
pnpm --filter @inkforge/web test
pnpm --filter @inkforge/server test
```

全绿 + 测试总数 server>721 / web>234 / shared>34 为过。

## 五、约束（红线）

1. **不连主库**：禁止打开/查询/写入 apps/server/data/ 下任何真实数据库文件；测试一律内存库走 migrate 全量。
2. **输出与提交正文禁引任何小说原文**（本项目含敏感内容，执行面只触代码）。
3. **只 commit 不 push**；Conventional 前缀+中文描述。
4. 提交信息注明「GUI 未实测」。
5. 卡外文件不动；发现卡外问题即停，回报待裁决。
