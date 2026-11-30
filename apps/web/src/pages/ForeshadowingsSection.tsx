import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';
import { Button, Badge } from '../components/ui';
import { CardHeader } from '../components/Section';
import { inputNarrow } from '../components/Field';
import type { ForeshadowingDto } from '@inkforge/shared';

/** 伏笔分区（三小件 C2）：列表（埋设章/状态/回收章）+ 新增 + 标记回收（回收章可选，可直接点击）+ 删除。 */
export default function ForeshadowingsSection({ bookId }: { bookId: string }) {
  const { data, refetch } = useQuery({ queryKey: ['foreshadowings', bookId], queryFn: () => api.listForeshadowings(bookId), refetchInterval: 5000 });
  const rows = Array.isArray(data) ? data : [];
  const [description, setDescription] = useState('');
  const [plantedCh, setPlantedCh] = useState(1);
  const [resolveCh, setResolveCh] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  // L2 两步确认：记录待确认删除的伏笔；取消/成功后收簇
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);

  const add = async (): Promise<void> => {
    if (!description.trim()) {
      setMsg('伏笔描述不能为空');
      return;
    }
    setBusy(true);
    try {
      await api.createForeshadowing(bookId, { description: description.trim(), plantedCh });
      setDescription('');
      setMsg('伏笔已登记');
      void refetch();
    } catch (e) {
      setMsg(`登记失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const resolve = async (f: ForeshadowingDto): Promise<void> => {
    // DEC-2026-1201：回收章可选——不填也可直接点击标记回收，落真实 resolved 标记
    const ch = resolveCh[f.id];
    setBusy(true);
    try {
      await api.updateForeshadowing(bookId, f.id, ch ? { status: 'resolved', resolvedCh: ch } : { status: 'resolved' });
      setMsg(`伏笔「${f.description}」已回收${ch ? `（第${ch}章）` : ''}`);
      void refetch();
    } catch (e) {
      setMsg(`回收失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (f: ForeshadowingDto): Promise<void> => {
    setBusy(true);
    try {
      await api.deleteForeshadowing(bookId, f.id);
      setConfirmingDeleteId(null);
      setMsg(`伏笔「${f.description}」已删除`);
      void refetch();
    } catch (e) {
      setMsg(`删除失败：${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-card border border-line bg-surface">
      <CardHeader title="伏笔" />
      <div className="p-4">
        <ul className="space-y-1">
          {rows.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-ctl border border-line px-3 py-2 text-sm">
              <Badge tone={f.status === 'resolved' ? 'ok' : f.status === 'advanced' ? 'info' : 'muted'}>{f.status}</Badge>
              <span className="font-medium">{f.description}</span>
              <span className="text-muted tabular-nums">
                埋设于第{f.plantedCh}章{f.status === 'resolved' ? (f.resolvedCh ? ` · 回收于第${f.resolvedCh}章` : ' · 已回收') : ''}
              </span>
              {f.status !== 'resolved' && (
                <>
                  <input
                    type="number"
                    min={1}
                    aria-label={`回收章-${f.description}`}
                    placeholder="回收章"
                    className={`${inputNarrow} w-16`}
                    value={resolveCh[f.id] ?? ''}
                    onChange={(e) => setResolveCh({ ...resolveCh, [f.id]: Number(e.target.value) })}
                  />
                  <Button variant="quiet" tone="primary" size="sm" disabled={busy} onClick={() => void resolve(f)}>
                    标记回收
                  </Button>
                </>
              )}
              {confirmingDeleteId === f.id ? (
                <>
                  <span className="text-danger text-xs">该伏笔记录将删除，不可恢复。</span>
                  <Button variant="danger" solid size="sm" disabled={busy} onClick={() => void remove(f)}>
                    确认删除
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => setConfirmingDeleteId(null)}>
                    取消
                  </Button>
                </>
              ) : (
                <Button variant="quiet" tone="danger" size="sm" className="ml-auto" disabled={busy} onClick={() => setConfirmingDeleteId(f.id)}>
                  删除
                </Button>
              )}
            </li>
          ))}
          {rows.length === 0 && <li className="text-sm text-muted">暂无伏笔登记。</li>}
        </ul>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm">
          <input
            className={`${inputNarrow} min-w-0 flex-1`}
            placeholder="伏笔描述（如：师父留下的铜牌来历）"
            aria-label="伏笔描述"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          <label className="flex items-center gap-1.5 text-xs text-muted">
            埋设章
            <input
              type="number"
              min={1}
              aria-label="埋设章号"
              className={`${inputNarrow} w-16`}
              value={plantedCh}
              onChange={(e) => setPlantedCh(Number(e.target.value))}
            />
          </label>
          <Button variant="secondary" size="sm" disabled={busy} onClick={() => void add()}>
            登记伏笔
          </Button>
        </div>
        {msg && <p className="mt-2 text-sm text-muted">{msg}</p>}
      </div>
    </section>
  );
}
