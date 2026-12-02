# 调研卡 R-HY：卫生批锚点调研（DEC-2026-1203-03 第 7 项插空清）

## ① 调研问题与范围

背景：无人值守期卫生批=存量 backlog 小卡集合，主审拆 1-3 张执行卡需要逐项锚点。来源：web backlog 存量四项（DEC-2026-1120-07 记忆）+L1 契约批 backlog 六项（DEC-2026-1203-01 挂账清单）+融合门可读性批 409 挂账+outline-tree 批 L0 重复票卡面。

调研问题（逐项给 path:line 现状证据+改动面估计）：

1. **web 四项**：①useRunEvents `void steps` 死代码+注释漂移（apps/web/src hooks 文件）；②RunPage 回退轮询相对路径无效（fetch 丢响应——定位回退分支）；③`→ 404` 错误消息嗅探应结构化 status（错误处理点清单）；④SSE-404 探测分支零测试覆盖（补测试的挂点+现有测试形态）。
2. **L1 批六项**：⑤deleteBook 补 contract_versions/prompt_snapshots 两新表清理（deleteBook 现有清理清单 path:line，两新表外键形态）；⑥routes 钉版样板三处收拢（tryCompileContract 三调用点重复形态，收拢方向）；⑦测试夹具共享化（四文件复制的夹具清单与共享落点建议）；⑧ContractSourceError source union（types.ts 现状与收紧方案）；⑨open.test.ts 首用例标题陈旧（写 13 实 18——定位该用例）；⑩draft 侧 pickBudgetProfile 接线（W1 计划已裁本批不接线——确认该挂账表述的现状锚点即可，不深查）。
3. **409 判类文案正则**：融合门 confirm 陈旧指纹 409 的判类文案正则挂账（fusion-gate 可读性批遗留——grep 409/指纹相关文案判断点，现状与建议）。
4. **L0 重复票卡面**：docs/design/ 下 L0 augment 重复票卡面文件定位（owner 已裁删除——找到文件名即可，勿删，主审执行）。
5. **拆卡建议输入**：全部十项按文件集聚类（server/web 分组、互斥性）与体量估计（行数级），供主审拆 1-3 张卡（web 卡一张/server 卡一张为预期形态）；每项给测试建议（哪些带回归、哪些 docs/注释级豁免）。

## ② 只读约束

禁止改动工作树任何代码文件（含卡面文件——L0 卡面只定位不删）。产出报告落盘 `docs/design/research-hygiene-batch-1203.md`。读取大于 4KB 的文件用 Read offset/limit 分段，禁整读。

## ③ 报告结构

结论先行+证据（path:line 摘录）+未找到项与已试搜索词。按①逐项作答，每项一句话现状+改动面+测试建议。

## ④ 验收命令（以下命令均在项目根目录执行）

- `grep -rn "void steps" apps/web/src --include="*.ts*" | head -5` —— web①锚点
- `grep -n "deleteBook" apps/server/src/db/repositories/books.ts | head -3` —— ⑤锚点
- `grep -rn "tryCompileContract" apps/server/src --include="*.ts" | head -6` —— ⑥三调用点
- `ls docs/design/ | grep -i "l0\|augment"` —— L0 卡面定位
