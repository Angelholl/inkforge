#!/usr/bin/env node
// Card-05 [EV] harness — structured readings only, no prose echoes.
// Usage: node scripts/eval/continuation-ab.mjs --db <isolated-db> --chapter <N> --label <A|B|BASE> [--markers <file>]
// Style split/dialgue calibers align with apps/server/src/style/metrics.ts (sentence split /[。！？；\n]+/, quoted spans).
// SCENE_MARKERS: built-in fixed neutral list (plan INFO_GAP: original probe table not in repo; --markers file overrides).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';

const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : undefined; };
const dbPath = arg('db');
const chapterNo = Number(arg('chapter'));
const label = arg('label') || '?';
if (!dbPath || !Number.isInteger(chapterNo)) { console.error('need --db and --chapter'); process.exit(2); }

const SCENE_MARKERS = [
  '此时', '此刻', '与此同时', '入夜', '深夜', '翌日', '次日', '傍晚', '清晨', '午后', '黄昏',
  '天亮', '当晚', '是夜', '另一边', '再说', '且说', '不多时', '片刻后', '转眼', '三日后',
  '数日后', '半月后', '时光飞逝',
];
const markers = arg('markers') ? fs.readFileSync(arg('markers'), 'utf8').split(/\r?\n/).filter(Boolean) : SCENE_MARKERS;

const db = new DatabaseSync(dbPath);
const ch = db.prepare('select id,current_version_id from chapters where chapter_no=?').get(chapterNo);
if (!ch) { console.error(`chapter ${chapterNo} not found`); process.exit(2); }
const ver = db.prepare('select content,word_count,params_json from chapter_versions where id=?').get(ch.current_version_id);
if (!ver || !ver.content) { console.error(`no current version content for ch${chapterNo}`); process.exit(2); }
const text = ver.content;
const params = (() => { try { return JSON.parse(ver.params_json || '{}'); } catch { return {}; } })();

// ---- helpers (caliber notes in report) ----
const countChars = (s) => s.replace(/\s/g, '').length;
const sentences = text.split(/[。！？；\n]+/).map((s) => s.trim()).filter(Boolean);
const lens = sentences.map((s) => s.length).sort((a, b) => a - b);
const mean = lens.reduce((a, b) => a + b, 0) / (lens.length || 1);
const median = lens.length ? (lens.length % 2 ? lens[(lens.length - 1) / 2] : (lens[lens.length / 2 - 1] + lens[lens.length / 2]) / 2) : 0;
const sigma = Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / (lens.length || 1));
const shortPct = (lens.filter((l) => l <= 10).length / (lens.length || 1)) * 100;
const longPct = (lens.filter((l) => l >= 50).length / (lens.length || 1)) * 100;

const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
const quoteRe = /[“"]([^”"]*)[”"]/g;
const dialogueParas = paras.filter((p) => { quoteRe.lastIndex = 0; return quoteRe.test(p); });
const dialParaPct = (dialogueParas.length / (paras.length || 1)) * 100;
const avgParaLen = paras.reduce((a, p) => a + countChars(p), 0) / (paras.length || 1);
// char-based dialogue ratio (metrics.ts caliber)
const totalChars = countChars(text);
let quotedChars = 0; for (const m of text.matchAll(quoteRe)) quotedChars += m[1].length;
const dialCharRatio = totalChars ? quotedChars / totalChars : 0;

// narrative layer = text minus quoted spans
const narrative = text.replace(/[“"][^”"]*[”"]/g, '');
const nChars = countChars(narrative);
const perKw = (n) => (nChars ? ((narrative.split(n).length - 1) / nChars) * 1000 : 0);
const wo = perKw('我'); const ta = perKw('他') + perKw('她');

const punct = {}; for (const p of ['。', '！', '？', '…']) punct[p] = ((text.split(p).length - 1) / totalChars) * 100;
let markerHits = 0; for (const m of markers) markerHits += text.split(m).length - 1;
const markerDensity = totalChars ? (markerHits / totalChars) * 1000 : 0;

// ---- output ----
console.log(`### row ch${chapterNo} [${label}]`);
console.log('| 句长 均/中位/σ | ≤10字% | ≥50字% | 人称 我/千 他+她/千（叙述层） | 对话占比%(段) | 对话占比%(字,metrics.ts口径) | 均段长 | 场景线索/千 | 标点每百 。！？… |');
console.log('|---|---|---|---|---|---|---|---|---|');
console.log(`| ${mean.toFixed(1)}/${median.toFixed(1)}/${sigma.toFixed(1)} | ${shortPct.toFixed(0)} | ${longPct.toFixed(0)} | ${wo.toFixed(1)}/${ta.toFixed(1)} | ${dialParaPct.toFixed(0)} | ${(dialCharRatio * 100).toFixed(0)} | ${avgParaLen.toFixed(0)} | ${markerDensity.toFixed(2)} | ${punct['。'].toFixed(1)}/${punct['！'].toFixed(1)}/${punct['？'].toFixed(1)}/${punct['…'].toFixed(1)} |`);
console.log(`入库: word_count=${ver.word_count} finishReason=${params.finishReason ?? '-'} stitchSegments=${params.stitchSegments ?? '-'} expandSegments=${params.expandSegments ?? '-'} degraded=${params.degraded ?? '-'}`);

// QC chain + throughput for runs that produced this chapter (skip if none)
const runIds = db.prepare("select distinct run_id from chapter_versions where chapter_id=? and run_id is not null").all(chapterNo ? ch.id : -1).map((r) => r.run_id);
if (runIds.length) {
  console.log('| run | step | attempt | dur_s | completionTokens | tok/s |');
  console.log('|---|---|---|---|---|---|');
  for (const rid of runIds) {
    const r8 = String(rid).slice(0, 8);
    for (const st of db.prepare('select step,attempt,started_at,ended_at,output_json from run_steps where run_id=? order by started_at').all(rid)) {
      let usage = null; try { usage = JSON.parse(st.output_json || '{}')?.usage ?? null; } catch { /* output_json 缺损按无 usage 处理 */ }
      const dur = st.started_at && st.ended_at ? (new Date(st.ended_at) - new Date(st.started_at)) / 1000 : null;
      const ct = usage?.completionTokens ?? null;
      console.log(`| ${r8} | ${st.step} | ${st.attempt} | ${dur == null ? '-' : dur.toFixed(0)} | ${ct ?? '-'} | ${dur && ct ? (ct / dur).toFixed(1) : '-'} |`);
    }
  }
  console.log('| run | round | gate.action | gate.reasons(≤24ch) | L0 hardFail | softMajors | failed_checks | L1 overall | invalidQuotes |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  for (const rid of runIds) {
    const r8 = String(rid).slice(0, 8);
    for (const st of db.prepare("select attempt,output_json from run_steps where run_id=? and step='qc' order by started_at").all(rid)) {
      let j; try { j = JSON.parse(st.output_json || '{}'); } catch { continue; }
      const mask = (s) => (typeof s === 'string' && s.length <= 24 ? s : '[TEXT]');
      const failed = (j.l0?.checks ?? []).filter((c) => !c.pass).map((c) => c.name).join(',');
      console.log(`| ${r8} | ${j.rewrite_round ?? mask(st.attempt)} | ${mask(j.gate?.action)} | ${(j.gate?.reasons ?? []).map(mask).join(';') || '-'} | ${j.l0?.hardFail} | ${j.l0?.softMajors} | ${failed || '-'} | ${j.l1?.overall} | ${j.l1?.invalidQuotes} |`);
    }
  }
}
