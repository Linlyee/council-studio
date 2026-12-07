import { useMemo, useState } from 'react';
import {
  Cpu,
  Plus,
  Activity,
  Pencil,
  Trash2,
  ShieldCheck,
  CheckCircle2,
  XCircle,
  Loader2,
  KeyRound,
  Lock,
} from 'lucide-react';
import type {
  ModelProviderDTO,
  ProbeProviderResult,
  ProviderType,
} from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { providersApi } from '../lib/api';
import { formatLatency, parseFiniteNumber, PROVIDER_TYPE_META } from '../lib/format';
import { ModalDrawer } from './ui/ModalDrawer';
import { LiquidSwitch, OpticalSelect } from './ui/OpticalControls';
import { ConfirmDialog } from './windowing';

interface QuickVendorPreset {
  label: string;
  name: string;
  providerType: Exclude<ProviderType, 'demo_simulator'>;
  baseUrl: string;
  modelName: string;
  isReasoning?: boolean;
  concurrencyLimit: number;
}

const VENDOR_PRESETS: QuickVendorPreset[] = [
  {
    label: 'OpenAI',
    name: 'OpenAI GPT-4o',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o',
    concurrencyLimit: 4,
  },
  {
    label: 'DeepSeek',
    name: 'DeepSeek Reasoner (R1)',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    modelName: 'deepseek-reasoner',
    isReasoning: true,
    concurrencyLimit: 3,
  },
  {
    label: 'Anthropic',
    name: 'Claude 3.7 Sonnet',
    providerType: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    modelName: 'claude-3-7-sonnet-latest',
    concurrencyLimit: 3,
  },
  {
    label: 'Gemini',
    name: 'Gemini 2.5 Pro',
    providerType: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelName: 'gemini-2.5-pro',
    isReasoning: true,
    concurrencyLimit: 4,
  },
  {
    label: 'OpenRouter',
    name: 'OpenRouter 聚合路由',
    providerType: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelName: 'anthropic/claude-3.7-sonnet',
    concurrencyLimit: 4,
  },
  {
    label: 'Ollama 本地',
    name: '本地 Ollama (Qwen)',
    providerType: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelName: 'qwen2.5:14b',
    concurrencyLimit: 1,
  },
];

export function ApiHubView() {
  const providers = useStudioStore((s) => s.providers);
  const roles = useStudioStore((s) => s.roles);
  const refreshProviders = useStudioStore((s) => s.refreshProviders);
  const refreshRoles = useStudioStore((s) => s.refreshRoles);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<ModelProviderDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [testingInModal, setTestingInModal] = useState(false);
  const [modalProbeResult, setModalProbeResult] = useState<ProbeProviderResult | null>(null);
  const [probingId, setProbingId] = useState<string | null>(null);
  const [deletingProvider, setDeletingProvider] = useState<ModelProviderDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [probeResults, setProbeResults] = useState<
    Record<string, ProbeProviderResult>
  >({});

  // 统计每个端点当前被多少角色绑定
  const usageCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of roles) {
      if (r.defaultProviderId) {
        map.set(r.defaultProviderId, (map.get(r.defaultProviderId) ?? 0) + 1);
      }
      if (r.fallbackProviderId && r.fallbackProviderId !== r.defaultProviderId) {
        map.set(r.fallbackProviderId, (map.get(r.fallbackProviderId) ?? 0) + 1);
      }
    }
    return map;
  }, [roles]);

  // 表单状态
  const [name, setName] = useState('');
  const [providerType, setProviderType] =
    useState<Exclude<ProviderType, 'demo_simulator'>>('openai_compatible');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [apiKey, setApiKey] = useState('');
  const [modelName, setModelName] = useState('');
  const [temperature, setTemperature] = useState('0.6');
  const [maxTokens, setMaxTokens] = useState('2048');
  const [contextWindow, setContextWindow] = useState('128000');
  const [concurrencyLimit, setConcurrencyLimit] = useState('3');
  const [isReasoning, setIsReasoning] = useState(false);
  const [supportsJsonSchema, setSupportsJsonSchema] = useState(true);
  const [stripThinkTags, setStripThinkTags] = useState(true);

  const globalProviders = useMemo(
    () => providers.filter((p) => p.scope === 'global'),
    [providers],
  );
  const privateProviders = useMemo(
    () => providers.filter((p) => p.scope === 'role_private'),
    [providers],
  );

  const applyVendorPreset = (preset: QuickVendorPreset) => {
    setName(preset.name);
    setProviderType(preset.providerType);
    setBaseUrl(preset.baseUrl);
    setModelName(preset.modelName);
    setIsReasoning(Boolean(preset.isReasoning));
    setConcurrencyLimit(String(preset.concurrencyLimit));
  };

  const openCreate = (preset?: QuickVendorPreset) => {
    setEditing(null);
    setModalProbeResult(null);
    setApiKey('');
    setTemperature('0.6');
    setMaxTokens('2048');
    setContextWindow('128000');
    setSupportsJsonSchema(true);
    setStripThinkTags(true);
    if (preset) {
      applyVendorPreset(preset);
    } else {
      setName('');
      setProviderType('openai_compatible');
      setBaseUrl('https://api.openai.com/v1');
      setModelName('');
      setIsReasoning(false);
      setConcurrencyLimit('3');
    }
    setDrawerOpen(true);
  };

  const openEdit = (p: ModelProviderDTO) => {
    if (p.providerType === 'demo_simulator') {
      pushToast({ tone: 'info', title: '内置演示引擎无需配置 API Key' });
      return;
    }
    setEditing(p);
    setModalProbeResult(null);
    setName(p.name);
    setProviderType(p.providerType);
    setBaseUrl(p.baseUrl);
    setApiKey('');
    setModelName(p.modelName);
    setTemperature(String(p.defaultParams.temperature ?? 0.6));
    setMaxTokens(String(p.defaultParams.maxTokens ?? 2048));
    setContextWindow(String(p.capabilities.contextWindow ?? 128000));
    setConcurrencyLimit(String(p.concurrencyLimit ?? 3));
    setIsReasoning(Boolean(p.capabilities.isReasoning));
    setSupportsJsonSchema(p.capabilities.supportsJsonSchema !== false);
    setStripThinkTags(p.capabilities.stripThinkTags !== false);
    setDrawerOpen(true);
  };

  const handleSave = async () => {
    if (!name.trim() || !modelName.trim()) {
      pushToast({ tone: 'warning', title: '请填写配置名称与 Model ID' });
      return;
    }
    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        providerType,
        baseUrl: baseUrl.trim(),
        modelName: modelName.trim(),
        concurrencyLimit: Math.round(
          parseFiniteNumber(concurrencyLimit, 3, { min: 1, max: 16 }),
        ),
        defaultParams: {
          temperature: parseFiniteNumber(temperature, 0.6, { min: 0, max: 2 }),
          maxTokens: Math.round(parseFiniteNumber(maxTokens, 2048, { min: 64 })),
        },
        capabilities: {
          isReasoning,
          supportsJsonSchema,
          stripThinkTags,
          contextWindow: Math.round(
            parseFiniteNumber(contextWindow, 128000, { min: 1024 }),
          ),
        },
      };

      if (editing) {
        await providersApi.update(editing.id, {
          ...payload,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        });
        pushToast({ tone: 'success', title: `模型端点「${name.trim()}」已更新` });
      } else {
        await providersApi.create({
          ...payload,
          scope: 'global',
          apiKey: apiKey.trim() || undefined,
        });
        pushToast({ tone: 'success', title: `已新增模型端点「${name.trim()}」` });
      }
      setDrawerOpen(false);
      await Promise.all([refreshProviders(), refreshRoles()]);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存 API 配置失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleProbe = async (p: ModelProviderDTO) => {
    setProbingId(p.id);
    try {
      const res = await providersApi.probe(p.id);
      setProbeResults((prev) => ({ ...prev, [p.id]: res }));
      if (res.ok) {
        pushToast({
          tone: 'success',
          title: `连通测试通过 · ${formatLatency(res.latencyMs)}`,
          description: res.sampleText ? `返回：${res.sampleText.slice(0, 60)}` : p.modelName,
        });
      } else {
        pushToast({
          tone: 'error',
          title: `连通失败 (${res.errorCode || 'ERROR'})`,
          description: res.errorMessage || '请核对 Base URL、API Key 与 Model ID',
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '体检请求失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setProbingId(null);
    }
  };

  const buildPayload = () => ({
    name: name.trim(),
    providerType,
    baseUrl: baseUrl.trim(),
    modelName: modelName.trim(),
    concurrencyLimit: Math.round(
      parseFiniteNumber(concurrencyLimit, 3, { min: 1, max: 16 }),
    ),
    defaultParams: {
      temperature: parseFiniteNumber(temperature, 0.6, { min: 0, max: 2 }),
      maxTokens: Math.round(parseFiniteNumber(maxTokens, 2048, { min: 128 })),
    },
    capabilities: {
      isReasoning,
      supportsJsonSchema,
      stripThinkTags,
      contextWindow: Math.round(
        parseFiniteNumber(contextWindow, 128000, { min: 4096 }),
      ),
    },
  });

  const handleSaveAndProbeInModal = async () => {
    if (!name.trim() || !modelName.trim()) {
      pushToast({ tone: 'warning', title: '请先填写端点别名与 Model ID 再测试连通' });
      return;
    }
    setTestingInModal(true);
    setModalProbeResult(null);
    try {
      const common = buildPayload();
      let saved: ModelProviderDTO;
      if (editing) {
        saved = await providersApi.update(editing.id, {
          ...common,
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
        });
      } else {
        saved = await providersApi.create({
          ...common,
          scope: 'global',
          apiKey: apiKey.trim() || undefined,
        });
        setEditing(saved);
        setApiKey('');
      }
      await Promise.all([refreshProviders(), refreshRoles()]);
      const res = await providersApi.probe(saved.id);
      setModalProbeResult(res);
      setProbeResults((prev) => ({ ...prev, [saved.id]: res }));
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存并测试连通失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setTestingInModal(false);
    }
  };

  const handleDelete = (p: ModelProviderDTO) => {
    if (p.providerType === 'demo_simulator') return;
    setDeletingProvider(p);
  };

  const confirmDeleteProvider = async () => {
    if (!deletingProvider) return;
    setDeletingBusy(true);
    try {
      await providersApi.remove(deletingProvider.id);
      const removedName = deletingProvider.name;
      setDeletingProvider(null);
      await Promise.all([refreshProviders(), refreshRoles()]);
      pushToast({ tone: 'info', title: `已删除模型配置「${removedName}」` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  const renderProviderCard = (p: ModelProviderDTO) => {
    const meta = PROVIDER_TYPE_META[p.providerType];
    const probe = probeResults[p.id];
    const isDemo = p.providerType === 'demo_simulator';
    const boundRoleCount = usageCountMap.get(p.id) ?? 0;

    return (
      <article
        key={p.id}
        className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4"
      >
        <div className="space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm font-semibold text-slate-900 truncate">
                  {p.name}
                </h3>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${meta.badgeClass}`}
                >
                  {meta.label}
                </span>
                {p.scope === 'role_private' ? (
                  <span className="px-2 py-0.5 rounded-md text-[10px] font-medium bg-amber-50 text-amber-800 border border-amber-200">
                    角色私有
                  </span>
                ) : null}
              </div>
              <div className="mt-1.5 font-mono text-xs text-blue-700 font-medium truncate">
                {p.modelName}
              </div>
            </div>

            {!isDemo ? (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => openEdit(p)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50"
                  title="编辑"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(p)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                  title="删除"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : null}
          </div>

          <div className="rounded-xl bg-[#FAFBFD] border border-slate-900/6 px-3 py-2 space-y-1 text-[11px] font-mono">
            <div className="flex items-center justify-between gap-2 text-slate-500">
              <span className="truncate">{p.baseUrl || '(默认官方端点)'}</span>
            </div>
            <div className="flex items-center justify-between gap-2 text-slate-600">
              <span className="inline-flex items-center gap-1">
                <KeyRound className="w-3 h-3 text-slate-400" />
                {isDemo
                  ? '无需 API Key'
                  : p.hasApiKey
                    ? p.keyPreview || '已加密存储'
                    : '未设置 Key（适用于本地 Ollama）'}
              </span>
              <span className="text-slate-400 tabular-nums">
                并发 {p.concurrencyLimit}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[10.5px]">
            {p.capabilities.isReasoning ? (
              <span className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/80">
                Reasoning 思考链
              </span>
            ) : null}
            {p.capabilities.supportsJsonSchema !== false ? (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                JSON 结构化
              </span>
            ) : null}
            {p.capabilities.stripThinkTags !== false ? (
              <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600">
                自动剥离 &lt;think&gt;
              </span>
            ) : null}
          </div>

          {/* 连通性体检结果 */}
          {probe ? (
            <div
              className={`rounded-xl px-3 py-2 text-[11.5px] border flex items-start gap-2 ${
                probe.ok
                  ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50/80 border-rose-200 text-rose-800'
              }`}
            >
              {probe.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-medium font-mono tabular-nums">
                  {probe.ok
                    ? `连通正常 · 首字延迟 ${formatLatency(probe.latencyMs)}`
                    : `体检失败 · ${probe.errorCode || 'ERR'}`}
                </div>
                {probe.errorMessage ? (
                  <div className="text-[11px] opacity-90 break-all mt-0.5">
                    {probe.errorMessage}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 text-[10.5px] text-slate-400">
            <span className="inline-flex items-center gap-1 shrink-0">
              <Lock className="w-3 h-3" />
              AES-256
            </span>
            <span className="text-slate-200">·</span>
            <span className={boundRoleCount > 0 ? 'text-slate-600 font-medium' : 'text-slate-400'}>
              {boundRoleCount > 0 ? `被 ${boundRoleCount} 位角色使用` : '暂未被角色绑定'}
            </span>
          </div>
          <button
            type="button"
            disabled={probingId === p.id}
            onClick={() => void handleProbe(p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white text-xs font-medium transition-colors"
          >
            {probingId === p.id ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Activity className="w-3.5 h-3.5" />
            )}
            一键连通体检
          </button>
        </div>
      </article>
    );
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB]">
      <div className="max-w-6xl mx-auto px-6 py-7 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight flex items-center gap-2">
              <Cpu className="w-5 h-5 text-blue-600" />
              <span>模型与 API 中枢</span>
              <span className="text-sm font-mono font-normal text-slate-400">
                Model &amp; API Hub
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              统一代理 OpenAI 兼容 / DeepSeek / OpenRouter / Ollama / Anthropic / Gemini；所有密钥在后端加密落盘，绝不暴露至浏览器。
            </p>
          </div>
          <button
            type="button"
            onClick={() => openCreate()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-blue-600 text-white text-xs font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            接入新模型 API
          </button>
        </header>

        {/* 快速添加主流厂商预填条 */}
        <div className="surface-card-subtle rounded-2xl p-4 flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">
            快速接入模板：
          </span>
          {VENDOR_PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              onClick={() => openCreate(preset)}
              className="px-3 py-1.5 rounded-lg bg-[#FAFBFD] hover:bg-blue-50 border border-slate-900/8 hover:border-blue-300 text-xs font-medium text-slate-700 hover:text-blue-700 transition-colors"
            >
              + {preset.label}
            </button>
          ))}
        </div>

        {/* 全局连接池 */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              全局模型连接池 · Global Pool ({globalProviders.length})
            </h2>
            <span className="text-[11px] text-slate-400 flex items-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
              同 Key 并发限流 + SSRF 校验已自动启用
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {globalProviders.map(renderProviderCard)}
          </div>
        </section>

        {/* 角色专属私有 API */}
        {privateProviders.length > 0 ? (
          <section className="space-y-3 pt-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              角色专属私有端点 · Role Private ({privateProviders.length})
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {privateProviders.map(renderProviderCard)}
            </div>
          </section>
        ) : null}
      </div>

      {/* 新增 / 编辑模型可拖拽弹窗（底栏内置「测试连通」直测反馈，无需关窗绕步） */}
      <ModalDrawer
        open={drawerOpen}
        onClose={() => {
          setDrawerOpen(false);
          setModalProbeResult(null);
        }}
        title={editing ? `编辑模型配置 · ${editing.name}` : '接入新模型 API'}
        subtitle="支持任意 OpenAI 兼容中转站、本地 Ollama、Anthropic 及 Google Gemini"
        widthClass="max-w-lg"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <button
              type="button"
              disabled={testingInModal || saving}
              onClick={() => void handleSaveAndProbeInModal()}
              className="tactile-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 disabled:opacity-50 text-slate-700 text-xs font-medium"
            >
              {testingInModal ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
              ) : (
                <Activity className="w-3.5 h-3.5 text-blue-600" />
              )}
              <span>测试连通</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  setModalProbeResult(null);
                }}
                className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                disabled={saving || testingInModal}
                onClick={() => void handleSave()}
                className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                保存配置
              </button>
            </div>
          </div>
        }
      >
        <div className="space-y-4">
          {modalProbeResult ? (
            <div
              className={`rounded-xl px-3.5 py-2.5 text-xs border flex items-start gap-2 animate-subtle-in ${
                modalProbeResult.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              {modalProbeResult.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="font-semibold font-mono">
                  {modalProbeResult.ok
                    ? `配置已保存且连通正常 · 首字延迟 ${formatLatency(modalProbeResult.latencyMs)}`
                    : `连通测试失败 · ${modalProbeResult.errorCode || 'ERR'}`}
                </div>
                {modalProbeResult.errorMessage ? (
                  <div className="text-[11px] opacity-90 mt-0.5 break-all">
                    {modalProbeResult.errorMessage}
                  </div>
                ) : modalProbeResult.sampleText ? (
                  <div className="text-[11px] opacity-90 mt-0.5 truncate">
                    返回样本：{modalProbeResult.sampleText}
                  </div>
                ) : null}
              </div>
            </div>
          ) : null}

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              端点别名 *
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：DeepSeek-官方 / Claude-中转A"
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                协议类型 *
              </label>
              <OpticalSelect<Exclude<ProviderType, 'demo_simulator'>>
                value={providerType}
                onChange={(t) => {
                  setProviderType(t);
                  setBaseUrl(PROVIDER_TYPE_META[t].defaultBaseUrl);
                }}
                className="w-full"
                ariaLabel="协议类型"
                options={[
                  { value: 'openai_compatible', label: 'OpenAI 兼容 (DeepSeek/Ollama)' },
                  { value: 'anthropic', label: 'Anthropic Claude' },
                  { value: 'gemini', label: 'Google Gemini' },
                ]}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                Model ID *
              </label>
              <input
                type="text"
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="gpt-4o / deepseek-reasoner"
                className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs font-mono outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              Base URL
            </label>
            <input
              type="text"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.openai.com/v1"
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs font-mono outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              API Key {editing ? '（留空表示保留原加密密钥不变）' : '（本地 Ollama 可留空）'}
            </label>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={editing?.hasApiKey ? `当前已保存：${editing.keyPreview}` : 'sk-...'}
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs font-mono outline-none focus:border-blue-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Temperature
              </label>
              <input
                type="number"
                step="0.1"
                value={temperature}
                onChange={(e) => setTemperature(e.target.value)}
                className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Max Tokens
              </label>
              <input
                type="number"
                value={maxTokens}
                onChange={(e) => setMaxTokens(e.target.value)}
                className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                并发上限
              </label>
              <input
                type="number"
                min="1"
                max="16"
                value={concurrencyLimit}
                onChange={(e) => setConcurrencyLimit(e.target.value)}
                className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                上下文窗口
              </label>
              <input
                type="number"
                value={contextWindow}
                onChange={(e) => setContextWindow(e.target.value)}
                className="w-full rounded-lg bg-white border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
              />
            </div>
          </div>

          <div className="rounded-xl bg-white border border-slate-900/10 p-3.5 space-y-2">
            <div className="text-xs font-semibold text-slate-700">模型能力标识</div>
            <div className="space-y-2">
              <LiquidSwitch
                checked={isReasoning}
                onChange={setIsReasoning}
                label="推理思考链模型 (o1 / o3 / DeepSeek-R1)"
                className="w-full justify-between !bg-[#FAFBFD] hover:!bg-white"
              />
              <LiquidSwitch
                checked={supportsJsonSchema}
                onChange={setSupportsJsonSchema}
                label="支持 JSON 结构化输出"
                className="w-full justify-between !bg-[#FAFBFD] hover:!bg-white"
              />
              <LiquidSwitch
                checked={stripThinkTags}
                onChange={setStripThinkTags}
                label="自动剥离 <think> 思考链标签"
                className="w-full justify-between !bg-[#FAFBFD] hover:!bg-white"
              />
            </div>
          </div>
        </div>
      </ModalDrawer>

      <ConfirmDialog
        open={deletingProvider !== null}
        title={deletingProvider ? `删除模型配置「${deletingProvider.name}」？` : '确认删除模型配置？'}
        description={
          deletingProvider && (usageCountMap.get(deletingProvider.id) ?? 0) > 0
            ? `注意：该端点当前正被 ${usageCountMap.get(deletingProvider.id)} 位角色使用，删除后对应角色将回退至内置演示引擎。`
            : '删除后将同步销毁服务端加密存储的 API 密钥，不可恢复。'
        }
        confirmLabel="确认删除"
        cancelLabel="取消"
        danger
        busy={deletingBusy}
        onConfirm={confirmDeleteProvider}
        onCancel={() => setDeletingProvider(null)}
      />
    </div>
  );
}
