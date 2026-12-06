import { useEffect, useState } from 'react';
import { api, apiErrorText } from '../api/client';
import ProfilesPanel from '../components/ProfilesPanel';
import { Badge, Button } from '../components/ui';
import { fieldLabel, numberBase, textareaBase } from '../components/Field';
import { SectionHeader } from '../components/Section';

/** 设置页（S1-D 重构为 profile 管理面：列表/编辑/绑定/状态见 ProfilesPanel）；质量/落地分级词表/flag 观测区块逐字节保留。 */
export default function SettingsPage() {
  const [scoreThreshold, setScoreThreshold] = useState('8');
  const [qualityMsg, setQualityMsg] = useState('');
  const [lwText, setLwText] = useState('');
  const [lwCounts, setLwCounts] = useState({ h: 0, l: 0 });
  const [lwSections, setLwSections] = useState<string[]>([]);
  const [lwPath, setLwPath] = useState('');
  const [lwSaving, setLwSaving] = useState(false);
  const [lwMsg, setLwMsg] = useState('');
  // L6-B flag 观测面（只读非控制）：30s 轮询，16 布尔 Badge 展示，无任何写回控件
  const [flags, setFlags] = useState<Record<string, boolean> | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api
        .getRefactorFlags()
        .then((r) => {
          if (!cancelled) setFlags(r.flags ?? null);
        })
        .catch(() => {
          /* 服务未连：保持空显示 */
        });
    };
    load();
    const t = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .getQuality()
      .then((q) => {
        if (!cancelled) setScoreThreshold(String(q.scoreThreshold));
      })
      .catch(() => {
        /* 服务未连：保持默认显示，保存时再报错 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // 落地分级词表（DEC-2026-1122-02）：GET 载入实际生效词表；保存写用户文件，下一次生成 run 生效
  useEffect(() => {
    let cancelled = false;
    api
      .getLandingWords()
      .then((lw) => {
        if (cancelled) return;
        setLwText(lw.text);
        setLwCounts(lw.counts);
        setLwSections(lw.sections);
        setLwPath(lw.path);
      })
      .catch(() => {
        /* 服务未连：保持空显示，保存时再报错 */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const saveQuality = async (): Promise<void> => {
    setQualityMsg('');
    const v = Number(scoreThreshold);
    if (!Number.isFinite(v) || v < 1 || v > 10) {
      setQualityMsg('阈值须为 1-10 之间的数字');
      return;
    }
    try {
      await api.putQuality(v);
      setQualityMsg('已保存：每个 run 的章节管线开始时读取新阈值；进行中的 run 不受影响。');
    } catch (e) {
      setQualityMsg(apiErrorText(e));
    }
  };

  const saveLw = async (): Promise<void> => {
    setLwSaving(true);
    setLwMsg('');
    try {
      const r = await api.putLandingWords(lwText);
      setLwCounts(r.counts);
      setLwSections(r.sections);
      setLwMsg('已保存：下一次生成 run 生效；进行中 run 不受影响。');
    } catch (e) {
      setLwMsg(apiErrorText(e));
    } finally {
      setLwSaving(false);
    }
  };

  return (
    <main className="mx-auto max-w-2xl px-8 py-8">
      <h1 className="text-xl font-semibold">设置</h1>
      <ProfilesPanel />
      <section className="mt-8">
        <SectionHeader title="质量" size="lg" />
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="settings-score-threshold" className={fieldLabel}>
              入库分阈值 OVERALL（1-10，默认 8.0）
            </label>
            <input
              id="settings-score-threshold"
              type="number"
              min={1}
              max={10}
              step={0.5}
              className={numberBase}
              value={scoreThreshold}
              onChange={(e) => setScoreThreshold(e.target.value)}
            />
          </div>
          <p className="text-xs text-muted">
            保存即时生效：每个 run 的章节管线开始时读取；进行中的 run 不受影响。低于阈值触发重写（轮数未满时）；上一轮增益
            &lt;5% 即停（同分即停）。
          </p>
          <Button type="button" variant="primary" onClick={() => void saveQuality()}>
            保存质量设置
          </Button>
        </div>
        {qualityMsg && <p className="mt-2 text-sm text-ok">{qualityMsg}</p>}
      </section>
      <section className="mt-8">
        <SectionHeader title="落地分级词表" size="lg" />
        <div className="mt-3 space-y-3">
          <label htmlFor="settings-landing-words" className={fieldLabel}>
            落地分级词表
          </label>
          <textarea
            id="settings-landing-words"
            rows={10}
            className={textareaBase}
            value={lwText}
            onChange={(e) => setLwText(e.target.value)}
          />
          <p className="text-xs text-muted">
            [H]/[L] 分节，每行一词；# 注释与空行跳过；其它 [X] 节=识别不入库。H 池 {lwCounts.h} 词 · L 池 {lwCounts.l} 词 · 其它节：
            {lwSections.filter((s) => s !== 'H' && s !== 'L').join('、') || '无'}
            {lwCounts.h === 0 && lwCounts.l === 0 && '　词表为空：落地闸门不判定（放行）'}
          </p>
          <p className="text-xs text-muted">
            判定时 H 档命中=L 词∪H 词；保存后下一次生成 run 生效，进行中 run 不受影响。生效文件：{lwPath || '…'}
          </p>
          <Button type="button" variant="primary" loading={lwSaving} onClick={() => void saveLw()}>
            保存词表
          </Button>
        </div>
        {lwMsg && <p className="mt-2 text-sm text-ok">{lwMsg}</p>}
      </section>
      <section className="mt-8">
        <SectionHeader title="重构开关（只读观测）" size="lg" />
        <div className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs">
          {flags
            ? Object.entries(flags).map(([k, v]) => (
                <div key={k} className="flex items-center gap-2">
                  <span className="font-mono">{k}</span>
                  <Badge tone={v ? 'ok' : 'muted'}>{v ? 'on' : 'off'}</Badge>
                </div>
              ))
            : <p className="col-span-2 text-muted">服务未连接</p>}
        </div>
        <p className="mt-2 text-xs text-muted">只读观测面：开关由环境变量控制，本页零写回。</p>
      </section>
    </main>
  );
}
