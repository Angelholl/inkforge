# 调研：本地 provider 真实出字速率与长请求超时可行性（2026-11-30）

**结论先行：** 本地解码端到端实测 **27.3 / 36.1 / 41.4 tok/s**（iq3_s 档，切换后样本 n=3，均含 prefill），与 iq3_xxs 时代成批读数（19.8–50.3，中位约 29–32）同量级。据此：

- **600s 单次超时**可支撑输出约 **1.6–2.4 万 token**（按 27–40 tok/s）。
- 大纲树 N=200 预算 22,048 token → **贴边可行**：实测一条 22,306 token / 539s 的真实件就在 600s 内跑完；N≤150（约 17,048 token）约 490s，舒适。
- 蓝图 suggest / 仿写反推 N=200 预算 58,048 token → **固定 600s 不可达**，需 31–39 分钟；600s 实际只能支撑约 **55–60 章**。
- 续写回路（DEC-2026-1126-07）只解 maxOutput 顶格截断，**不解超时**——超时是 `AbortSignal.any` 硬掐（llm/anthropic.ts:34，per-call、无跨调用共享墙），触发不了续写。

## 证据

### iq3_s 时代（2026-11-25 起）直读——来自删书备份库
只读查询 `data/backups/85d606ef-*/…db` 的 run_steps（status='done'，含 started_at/ended_at/output_json.usage），三条全在 2026-11-28T17:09–17:36Z：

| 起→止 | step 面 | completionTokens | 耗时 | tok/s |
|---|---|---|---|---|
| 17:09:04 → 17:13:38 | draft（provider=local, end_turn） | 7,495 | 274.5s | **27.3** |
| 17:16:48 → 17:23:47 | rewrite round 1 | 15,101 | 418.8s | **36.1** |
| 17:27:20 → 17:36:19 | rewrite round 2 | 22,306 | 539.1s | **41.4** |

主开发库 `apps/server/data/inkforge.db` 的 runs/run_steps 为 0 行（历史书已删），故 iq3_s 直读只能取自备份库；n=3，且耗时含 prefill，属保守口径。

### iq3_xxs 时代成批样本（切换前）
- `docs/baseline/strata-baseline.json:6-7` — tokPerSec=29、首 token 11,324ms（2026-11-11）。
- `docs/baseline/hang-run-report-2026-11-12.txt:2-72` — 20 章挂机逐步表：最低 19.8（ch1 rewrite，2,587 tok/130.9s）、最高 40.0（ch9 rewrite），密集区 29–35。
- 备份库扫描另得 3 条 2026-11-17 读数：45.6 / 49.1 / 50.3 tok/s（rewrite，4,400–4,800 token）。

### 换算与口径
- `pipeline/budget.ts` 用 **4.0 token/字**；决策日志 DEC-2026-1126-06 记「中文 ≈3.3 token/字」——预算按 4.0 计属偏保守，方向安全。
- 模型切换留痕：DEC-2026-1126-09（decision-log.md:780-786）主生成模型自 2026-11-26 起为 iq3_s（n_ctx=393216）。
- 设定集精炼冒烟「约 23 分钟 / desc_len=2851 非截断」（decision-log.md:848）判定走本地（refiner 角色默认 local，config.ts:99/188；.env 云端三项为空），但它是 14 段 map+reduce 约 15 次串行调用、耗时大头在 40,475 字输入的 prefill，**不能反推纯解码速率**。
- worker 队列并发=1（app.ts:22）；suggest/refine 走 HTTP 内联不经队列，但与在飞 run 共享同一本地引擎，引擎侧串行解码会排队。

## 对计划的直接影响
计划 `docs/plans/2026-11-30-chaptercount-cap-200.md` 的钉值（树系数 25、蓝图/仿写系数 70 → 22,048 / 58,048 token）在本实测下：
- 大纲树：600s＋甜区 ≤150 **成立**，N=200 属零余量通过。
- 蓝图 suggest / 仿写反推：**固定超时接不住 cap 200**，需动态超时（按预算÷实测下限×安全系数）或把这两处的实际上限收在 ~60 章；否则「上限 200」只把快速 400 换成慢速超时。

## 未找到项与已试搜索词
- iq3_s 档逐 token 直测样本仅 3 条（n=3，偏少）；搜索 `tokPerSec|tok/s|分钟|耗时|completionTokens` 于 docs/ 与 data/*.json，除上表外均为切换前读数。
- 「22048 / 58048」无真实件运行读数（仅计划钉值）。
- 专门并发槽/限流件搜索 `queue|Semaphore|concurrenc|p-limit`，仅命中 worker 队列（并发=1，不覆盖 suggest 内联调用）。
