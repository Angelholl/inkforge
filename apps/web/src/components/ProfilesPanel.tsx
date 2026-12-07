import { useEffect, useState } from 'react';
import {
  api,
  apiErrorText,
  type LayeredTestResult,
  type LlmProfileView,
  type LlmProfileOverrides,
  type LlmProtocol,
  type LlmRoleBindings,
  type LlmRoleName,
  type ProfilesResponse,
  type RuntimeConfigDto,
} from '../api/client';
import { Badge, Button } from './ui';
import { fieldLabel, inputBase, numberBase, selectBase } from './Field';
import { SectionHeader } from './Section';

// 预设镜像常量（与 apps/server/src/llm/presets.ts 同步；钉值=S1-A presets.ts 实读转录，改动须双侧同步）
const PRESETS = [
  { id: 'strata', label: 'Strata', protocol: 'anthropic' as const, defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'lm-studio', label: 'LM Studio', protocol: 'anthropic' as const, defaultBaseUrl: 'http://127.0.0.1:1234/api/v0', defaultModel: '', defaultContextWindow: 524288, defaultMaxOutput: 8192 },
  { id: 'custom', label: '自定义', protocol: 'anthropic' as const, defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 },
  { id: 'deepseek', label: 'DeepSeek', protocol: 'openai' as const, defaultBaseUrl: 'https://api.deepseek.com', defaultModel: '', defaultContextWindow: 65536, defaultMaxOutput: 8192 },
  { id: 'ollama', label: 'Ollama', protocol: 'openai' as const, defaultBaseUrl: 'http://127.0.0.1:11434/v1', defaultModel: '', defaultContextWindow: 8192, defaultMaxOutput: 4096 },
  { id: 'siliconflow', label: 'SiliconFlow', protocol: 'openai' as const, defaultBaseUrl: 'https://api.siliconflow.cn/v1', defaultModel: '', defaultContextWindow: 32768, defaultMaxOutput: 8192 },
  { id: 'openai-compatible', label: 'OpenAI 兼容', protocol: 'openai' as const, defaultBaseUrl: '', defaultModel: '', defaultContextWindow: 200000, defaultMaxOutput: 8192 },
];

const ROLE_NAMES: LlmRoleName[] = ['planner', 'drafter', 'qc', 'rewriter', 'summarizer', 'refiner'];
const ROLE_LABELS: Record<LlmRoleName, string> = {
  planner: 'planner（规划）',
  drafter: 'drafter（起草）',
  qc: 'qc（质检）',
  rewriter: 'rewriter（改写）',
  summarizer: 'summarizer（摘要）',
  refiner: 'refiner（精修）',
};

/** 编辑表单草稿（overrides 五字段一律字符串，留空=预设默认） */
interface ProfileDraft {
  id: string | null; // null=新建
  presetId: string;
  label: string;
  protocol: LlmProtocol;
  baseUrl: string;
  key: string; // 只写：非空才进 keyRef；编辑留空=不改
  model: string;
  contextWindow: string;
  maxOutput: string;
  timeoutMs: string;
  temperature: string;
  topP: string;
}

function emptyDraft(): ProfileDraft {
  return {
    id: null,
    presetId: 'custom',
    label: '',
    protocol: 'anthropic',
    baseUrl: '',
    key: '',
    model: '',
    contextWindow: '',
    maxOutput: '',
    timeoutMs: '',
    temperature: '',
    topP: '',
  };
}

function draftFromProfile(p: LlmProfileView): ProfileDraft {
  const o: LlmProfileOverrides = p.overrides ?? {};
  return {
    id: p.id,
    presetId: p.presetId ?? 'custom',
    label: p.label,
    protocol: p.protocol,
    baseUrl: p.baseUrl,
    key: '', // 已存 key 零回显：留空=不修改
    model: p.model,
    contextWindow: o.contextWindow != null ? String(o.contextWindow) : '',
    maxOutput: o.maxOutput != null ? String(o.maxOutput) : '',
    timeoutMs: o.timeoutMs != null ? String(o.timeoutMs) : '',
    temperature: o.temperature != null ? String(o.temperature) : '',
    topP: o.topP != null ? String(o.topP) : '',
  };
}

/** overrides 五字段草稿 → 契约体；全空则整体缺省（留空=预设默认） */
function buildOverrides(d: ProfileDraft): LlmProfileOverrides | undefined {
  const num = (s: string) => (s.trim() === '' ? undefined : Number(s));
  const o: LlmProfileOverrides = {
    contextWindow: num(d.contextWindow),
    maxOutput: num(d.maxOutput),
    timeoutMs: num(d.timeoutMs),
    temperature: num(d.temperature),
    topP: num(d.topP),
  };
  if (Object.values(o).every((v) => v === undefined)) return undefined;
  return o;
}

/**
 * Profile 管理面板（S1-D）：三区=列表+编辑表单 / 角色绑定 / 状态。
 * key 只写语义：输入框 type=password + 占位「已保存（留空=不修改）」，界面零回显已存 key 明文，日志不打印 keyRef。
 */
export default function ProfilesPanel() {
  const [data, setData] = useState<ProfilesResponse | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft | null>(null);
  const [formError, setFormError] = useState('');
  const [toast, setToast] = useState('');
  const [saving, setSaving] = useState(false);
  const [rolesSaving, setRolesSaving] = useState(false);
  const [rolesError, setRolesError] = useState('');
  // label 预填联动（GUI 走查①d 修复）：切预设即置值；用户手动改过 label 后预设切换不再自动覆盖
  const [labelTouched, setLabelTouched] = useState(false);
  const [roles, setRoles] = useState<LlmRoleBindings>({ defaultProfileId: '' });
  // 连接测试（owner 12-01 令保留）：草稿值直接打真连接，不改配置
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState('');
  const [testError, setTestError] = useState('');

  // S2-A 模型发现：编辑态拉取模型列表（supported=false 或空列表→行内提示回退手填）
  const [fetchingModels, setFetchingModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoverMsg, setDiscoverMsg] = useState('');

  // S2-B 双层连接测试：编辑态 draft.id 对应已存 profile，探活/真测两层结果展示（D2B 双按钮并存，与既有「测试连接」互不相干）
  const [layerTesting, setLayerTesting] = useState(false);
  const [layerResult, setLayerResult] = useState<LayeredTestResult | null>(null);
  const [layerError, setLayerError] = useState('');

  // S3-B：两进程配置版本对账（GET /api/runtime-config）——30s 轮询沿 SettingsPage flag 观测面既有手法；组件卸载 clearInterval（清理纪律）
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfigDto | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      api
        .getRuntimeConfig()
        .then((r) => {
          if (!cancelled) setRuntimeConfig(r);
        })
        .catch(() => {
          /* 服务未连：保持空显示（版本行不渲染） */
        });
    };
    load();
    const t = setInterval(load, 30000);
    return () => {
      cancelled = true;
      clearInterval(t); // 轮询清理纪律：卸载即停
    };
  }, []);

  const reload = async (): Promise<ProfilesResponse | null> => {
    try {
      const r = await api.getProfiles();
      setData(r);
      setRoles(r.roles);
      setLoadError(false);
      return r;
    } catch {
      setLoadError(true);
      return null;
    }
  };

  useEffect(() => {
    let cancelled = false;
    api
      .getProfiles()
      .then((r) => {
        if (cancelled) return;
        setData(r);
        setRoles(r.roles);
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const startCreate = () => {
    setFormError('');
    setToast('');
    setLabelTouched(false);
    setDiscoveredModels([]);
    setDiscoverMsg('');
    setLayerResult(null);
    setLayerError('');
    setTestMsg(''); // 同族防泄漏（取消按钮配套）：重开表单不带旧测试结果
    setTestError('');
    setDraft(emptyDraft());
  };

  const startEdit = (p: LlmProfileView) => {
    setFormError('');
    setToast('');
    setLabelTouched(true); // 编辑既有 profile：label=既有值，预设切换不覆盖
    setDiscoveredModels([]);
    setDiscoverMsg('');
    setLayerResult(null);
    setLayerError('');
    setTestMsg(''); // 同族防泄漏：重开表单不带旧测试结果
    setTestError('');
    setDraft(draftFromProfile(p));
  };

  // owner 12-07 反馈①：表单无退出出口——取消=关表单并清空表单相关状态（列表数据零触碰）
  const cancelForm = (): void => {
    setDraft(null);
    setFormError('');
    setToast('');
    setTestMsg('');
    setTestError('');
    setDiscoverMsg('');
    setDiscoveredModels([]);
    setLayerResult(null);
    setLayerError('');
  };

  const saveProfile = async (): Promise<void> => {
    if (!draft) return;
    setSaving(true);
    setFormError('');
    setToast('');
    const base = {
      presetId: draft.presetId,
      // label 空值回落（主审直修，GUI 走查①d 同族残留）：未触预设未填名称→当前预设 label，杜绝 UI 侧空 label 路径
      label: draft.label.trim() || PRESETS.find((p) => p.id === draft.presetId)?.label || draft.presetId,
      protocol: draft.protocol,
      baseUrl: draft.baseUrl.trim(),
      model: draft.model.trim(),
      overrides: buildOverrides(draft),
    };
    try {
      // S3-B（D-S3B-2）：保存响应带 effective 才判热生效；缺失/异值理论不发生，旧文案兜底
      const saved =
        draft.id == null
          ? await api.createProfile({ ...base, ...(draft.key.trim() ? { keyRef: draft.key.trim() } : {}) })
          : await api.updateProfile(draft.id, { ...base, ...(draft.key.trim() ? { keyRef: draft.key.trim() } : {}) }); // keyRef 只写三态：undefined=不改 / ''=清除
      const r = await reload();
      setToast(
        saved.effective === 'next_chapter'
          ? `已保存，下一章开始生效（配置版本 v${r?.configVersion ?? '?'}）`
          : `已保存（配置版本 v${r?.configVersion ?? '?'}）`,
      );
      setDraft(null);
    } catch (e) {
      setFormError(apiErrorText(e));
    } finally {
      setSaving(false);
    }
  };

  const deleteProfile = async (id: string): Promise<void> => {
    setToast('');
    setFormError('');
    try {
      await api.deleteProfile(id);
      const r = await reload();
      setToast(`已删除（配置版本 v${r?.configVersion ?? '?'}）`);
    } catch (e) {
      setToast(apiErrorText(e)); // 409 服务端 error 原文进 toast
    }
  };

  const saveRoles = async (): Promise<void> => {
    setRolesSaving(true);
    setRolesError('');
    setToast('');
    const overrides: LlmRoleBindings['overrides'] = {};
    for (const role of ROLE_NAMES) {
      const profileId = roles.overrides?.[role]?.profileId;
      const model = roles.overrides?.[role]?.model;
      if (profileId || model) overrides[role] = { ...(profileId ? { profileId } : {}), ...(model ? { model } : {}) };
    }
    try {
      const r = await api.putRoles({ defaultProfileId: roles.defaultProfileId, overrides });
      setRoles(r.roles);
      const fresh = await reload();
      // S3-B（D-S3B-2）：effective==='next_chapter' → 新文案；缺失/异值旧文案兜底
      setToast(
        r.effective === 'next_chapter'
          ? `已保存，下一章开始生效（配置版本 v${r.configVersion ?? fresh?.configVersion ?? '?'}）`
          : `已保存（配置版本 v${r.configVersion ?? fresh?.configVersion ?? '?'}）`,
      );
    } catch (e) {
      setRolesError(apiErrorText(e)); // Q3 违规 400：服务端 error 原文进错误行
    } finally {
      setRolesSaving(false);
    }
  };

  const testConnection = async (): Promise<void> => {
    if (!draft) return;
    setTesting(true);
    setTestMsg('');
    setTestError('');
    try {
      const r = await api.testSettingsConnection({
        strataBaseUrl: draft.baseUrl,
        strataModel: draft.model,
        strataApiKey: draft.key.trim() || undefined,
      });
      setTestMsg(`连接成功（模型 ${r.model}）`);
    } catch (e) {
      setTestError(apiErrorText(e));
    } finally {
      setTesting(false);
    }
  };

  // S2-A：获取模型列表（编辑态；新建态按钮不可用，D7''）
  const fetchModels = async (): Promise<void> => {
    if (!draft?.id) return;
    setFetchingModels(true);
    setDiscoverMsg('');
    setFormError('');
    try {
      const r = await api.getProfileModels(draft.id);
      if (r.supported && r.models.length > 0) {
        setDiscoveredModels(r.models);
        if (!r.models.includes(draft.model)) setDraft({ ...draft, model: r.models[0]! });
      } else {
        setDiscoveredModels([]);
        setDiscoverMsg('该端点不支持模型发现，请手动填写');
      }
    } catch (e) {
      setFormError(apiErrorText(e)); // 502 等：服务端 error 原文进 formError 行
    } finally {
      setFetchingModels(false);
    }
  };

  // S2-B：双层连接测试（仅编辑态 draft.id 非空；loading 支撑长挂 ~190s，D2B）
  const runLayerTest = async (): Promise<void> => {
    if (!draft?.id) return;
    setLayerTesting(true);
    setLayerResult(null);
    setLayerError('');
    try {
      setLayerResult(await api.testProfileConnection(draft.id));
    } catch (e) {
      setLayerError(apiErrorText(e)); // 404/502 兜底：服务端 error 原文进错误行
    } finally {
      setLayerTesting(false);
    }
  };

  const setRole = (role: LlmRoleName, patch: { profileId?: string; model?: string }) => {
    setRoles((prev) => ({
      ...prev,
      overrides: {
        ...prev.overrides,
        [role]: { ...prev.overrides?.[role], ...patch },
      },
    }));
  };

  const profiles = data?.profiles ?? [];

  return (
    <section className="mt-6">
      <SectionHeader title="模型接入（profiles）" size="lg" />
      {loadError && (
        <p className="mt-4 rounded-card border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn">服务未连接</p>
      )}
      {!loadError && profiles.length === 0 && (
        <p className="mt-4 rounded-card border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn">
          未配置模型接入：LLM 功能页将返回 503，请先新建 profile 并绑定默认。
        </p>
      )}

      {/* 区 1：Profile 列表 */}
      <div className="mt-4 space-y-2">
        {profiles.map((p) => (
          <div key={p.id} data-testid="profile-row" className="flex items-center gap-3 rounded-card border border-line bg-surface px-3 py-2 text-sm">
            <span className="font-medium text-ink">{p.label}</span>
            <Badge tone="info">{p.protocol}</Badge>
            <span className="text-muted">{p.model}</span>
            <span className="truncate text-muted">{p.baseUrl || '（无端点）'}</span>
            {/* B2-03 三态：keyUnavailable 优先（跨机降级，warn+tooltip 承载 R8 文案或兜底）；重输路径=编辑表单 PUT 三态（undefined=不改/''=清除） */}
            {p.keyUnavailable ? (
              <span title={p.keyUnavailableReason ?? '换机或换用户后加密密钥不可解，请重新输入'}>
                <Badge tone="warn">key 需重输</Badge>
              </span>
            ) : p.hasKey ? (
              <Badge tone="ok">key 已保存</Badge>
            ) : (
              <Badge tone="muted">key 未保存</Badge>
            )}
            <span className="ml-auto flex gap-2">
              <Button type="button" size="sm" onClick={() => startEdit(p)}>
                编辑
              </Button>
              <Button type="button" size="sm" variant="danger" onClick={() => void deleteProfile(p.id)}>
                删除
              </Button>
            </span>
          </div>
        ))}
      </div>
      <div className="mt-3">
        <Button type="button" variant="primary" onClick={startCreate}>
          新建 profile
        </Button>
      </div>

      {/* 编辑表单 */}
      {draft && (
        <form
          className="mt-4 space-y-4 rounded-card border border-line bg-surface p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void saveProfile();
          }}
        >
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-label" className={fieldLabel}>
              名称
            </label>
            <input
              id="profile-label"
              className={inputBase}
              value={draft.label}
              onChange={(e) => {
                setLabelTouched(true);
                setDraft({ ...draft, label: e.target.value });
              }}
              placeholder="profile 名称"
            />
          </div>
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-preset" className={fieldLabel}>
              预设
            </label>
            <select
              id="profile-preset"
              className={selectBase}
              value={draft.presetId}
              onChange={(e) => {
                const preset = PRESETS.find((p) => p.id === e.target.value);
                setDraft({
                  ...draft,
                  presetId: e.target.value,
                  ...(preset ? { ...(labelTouched ? {} : { label: preset.label }) } : {}),
                  ...(preset ? { protocol: preset.protocol } : {}),
                  ...(preset?.defaultBaseUrl ? { baseUrl: preset.defaultBaseUrl } : {}),
                });
              }}
            >
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-protocol" className={fieldLabel}>
              协议
            </label>
            <span>
              <select
                id="profile-protocol"
                className={selectBase}
                value={draft.protocol}
                onChange={(e) => setDraft({ ...draft, protocol: e.target.value as LlmProtocol })}
              >
                <option value="anthropic">anthropic</option>
                <option value="openai">openai</option>
              </select>
            </span>
          </div>
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-base-url" className={fieldLabel}>
              端点地址
            </label>
            <input
              id="profile-base-url"
              className={inputBase}
              value={draft.baseUrl}
              onChange={(e) => setDraft({ ...draft, baseUrl: e.target.value })}
              placeholder="https://api.example.com/v1"
            />
          </div>
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-api-key" className={fieldLabel}>
              API Key
            </label>
            <input
              id="profile-api-key"
              type="password"
              className={inputBase}
              value={draft.key}
              onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              placeholder="已保存（留空=不修改）"
            />
          </div>
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="profile-model" className={fieldLabel}>
              模型名
            </label>
            {discoveredModels.length > 0 ? (
              <select
                id="profile-model"
                className={selectBase}
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
              >
                {discoveredModels.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="profile-model"
                className={inputBase}
                value={draft.model}
                onChange={(e) => setDraft({ ...draft, model: e.target.value })}
                placeholder="模型名称"
              />
            )}
          </div>
          <fieldset className="space-y-3">
            <legend className={fieldLabel}>能力覆盖（留空=预设默认）</legend>
            <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
              <label htmlFor="profile-ctx" className={fieldLabel}>
                上下文窗口
              </label>
              <input
                id="profile-ctx"
                type="number"
                className={numberBase}
                value={draft.contextWindow}
                onChange={(e) => setDraft({ ...draft, contextWindow: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
              <label htmlFor="profile-max-output" className={fieldLabel}>
                最大输出
              </label>
              <input
                id="profile-max-output"
                type="number"
                className={numberBase}
                value={draft.maxOutput}
                onChange={(e) => setDraft({ ...draft, maxOutput: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
              <label htmlFor="profile-timeout" className={fieldLabel}>
                超时（毫秒）
              </label>
              <input
                id="profile-timeout"
                type="number"
                className={numberBase}
                value={draft.timeoutMs}
                onChange={(e) => setDraft({ ...draft, timeoutMs: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
              <label htmlFor="profile-temperature" className={fieldLabel}>
                temperature
              </label>
              <input
                id="profile-temperature"
                type="number"
                step="0.1"
                className={numberBase}
                value={draft.temperature}
                onChange={(e) => setDraft({ ...draft, temperature: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
              <label htmlFor="profile-top-p" className={fieldLabel}>
                topP
              </label>
              <input
                id="profile-top-p"
                type="number"
                step="0.1"
                className={numberBase}
                value={draft.topP}
                onChange={(e) => setDraft({ ...draft, topP: e.target.value })}
              />
            </div>
          </fieldset>
          {formError && (
            <p role="alert" className="text-sm text-danger">
              {formError}
            </p>
          )}
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" loading={saving}>
              保存
            </Button>
            {/* owner 12-07 反馈①：取消出口（新建/编辑态同用） */}
            <Button type="button" variant="secondary" onClick={cancelForm}>
              取消
            </Button>
            <Button type="button" variant="secondary" loading={testing} onClick={() => void testConnection()}>
              测试连接
            </Button>
            {/* S2-A 模型发现：编辑态可用（draft.id 非空）；新建态不可用+提示（D7''） */}
            <Button
              type="button"
              variant="secondary"
              loading={fetchingModels}
              disabled={draft.id == null}
              onClick={() => void fetchModels()}
            >
              获取模型列表
            </Button>
            {/* S2-B 双层连接测试：仅编辑态（draft.id 非空）可用；loading 支撑长挂（探活 10s+真测 180s，最坏 ~190s，D2B） */}
            <Button
              type="button"
              variant="secondary"
              loading={layerTesting}
              disabled={draft.id == null}
              onClick={() => void runLayerTest()}
            >
              测试 Profile 连接
            </Button>
          </div>
          {draft.id == null && <p className="text-sm text-muted">保存 profile 后可编辑获取模型列表</p>}
          {draft.id == null && <p className="text-sm text-muted">保存 profile 后可测试 Profile 连接</p>}
          {discoverMsg && <p className="text-sm text-muted">{discoverMsg}</p>}
          {testMsg && <p className="text-sm text-ok">{testMsg}</p>}
          {testError && <p className="text-sm text-danger">{testError}</p>}
          {/* S2-B 两层结果展示：探活行 + 真测行（ok/danger 徽标 + detail + 延迟） */}
          {layerResult && (
            <div className="space-y-1 rounded-card border border-line px-3 py-2 text-sm">
              <p className="flex items-center gap-2">
                <Badge tone={layerResult.probe.ok ? 'ok' : 'danger'}>探活</Badge>
                <span>{layerResult.probe.detail}</span>
              </p>
              <p className="flex items-center gap-2">
                <Badge tone={layerResult.realTest.ok ? 'ok' : 'danger'}>真测</Badge>
                <span>
                  {layerResult.realTest.detail}（延迟 {layerResult.realTest.latencyMs}ms）
                </span>
              </p>
            </div>
          )}
          {layerError && <p className="text-sm text-danger">{layerError}</p>}
        </form>
      )}

      {/* 区 2：角色绑定 */}
      <div className="mt-8">
        <SectionHeader title="角色绑定" size="lg" />
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-[160px_minmax(0,1fr)] items-center gap-3">
            <label htmlFor="roles-default" className={fieldLabel}>
              默认 profile
            </label>
            <select
              id="roles-default"
              className={selectBase}
              value={roles.defaultProfileId}
              onChange={(e) => setRoles({ ...roles, defaultProfileId: e.target.value })}
            >
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          {ROLE_NAMES.map((role) => (
            <div key={role} className="grid grid-cols-[160px_minmax(0,1fr)_120px] items-center gap-3">
              <label htmlFor={`roles-${role}-profile`} className={fieldLabel}>
                {ROLE_LABELS[role]}
              </label>
              <select
                id={`roles-${role}-profile`}
                aria-label={`${role} 覆盖 profile`}
                className={selectBase}
                value={roles.overrides?.[role]?.profileId ?? ''}
                onChange={(e) => setRole(role, { profileId: e.target.value || undefined })}
              >
                <option value="">跟随默认</option>
                {profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
              <input
                aria-label={`${role} 覆盖模型`}
                className={inputBase}
                value={roles.overrides?.[role]?.model ?? ''}
                onChange={(e) => setRole(role, { model: e.target.value || undefined })}
                placeholder="覆盖模型（留空=profile.model）"
              />
            </div>
          ))}
          {rolesError && (
            <p role="alert" className="text-sm text-danger">
              {rolesError}
            </p>
          )}
          <Button type="button" variant="primary" loading={rolesSaving} onClick={() => void saveRoles()}>
            保存绑定
          </Button>
        </div>
      </div>

      {/* 区 3：状态区 */}
      <div className="mt-8">
        <SectionHeader title="状态" size="lg" />
        <p className="mt-2 text-xs text-muted">配置文件：{data?.configPath || '…'}</p>
        {/* S3-B：运行时配置版本行（30s 轮询对账）；workerConfigVersion=null=worker 未热载过 → 「worker v—」不加徽标（D-S3B-3：暂无数据≠确认不一致） */}
        {runtimeConfig && (
          <p className="mt-1 flex items-center gap-2 text-xs text-muted">
            <span>
              运行时配置版本：服务 v{runtimeConfig.serviceConfigVersion} · worker v
              {runtimeConfig.workerConfigVersion ?? '—'}
            </span>
            {runtimeConfig.workerConfigVersion !== null &&
              runtimeConfig.serviceConfigVersion !== runtimeConfig.workerConfigVersion && (
                <Badge tone="warn">两进程版本不一致，等待下一章边界对齐</Badge>
              )}
          </p>
        )}
      </div>

      {toast && <p className="mt-4 text-sm text-ok">{toast}</p>}
    </section>
  );
}
