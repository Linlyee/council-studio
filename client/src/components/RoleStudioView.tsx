import { useMemo, useState } from 'react';
import {
  Users,
  Plus,
  Pencil,
  Trash2,
  Cpu,
  KeyRound,
  Shield,
  Loader2,
  Sparkles,
  Crown,
} from 'lucide-react';
import {
  ROLE_TYPE_META,
  type InlinePrivateProviderInput,
  type ProviderType,
  type RoleDTO,
  type RoleType,
  type RunStage,
} from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { rolesApi } from '../lib/api';
import {
  formatCompactProviderLabel,
  getPartnerPalette,
  getRolePalette,
  isPartnerPmRole,
  parseFiniteNumber,
  PROVIDER_TYPE_META,
} from '../lib/format';
import { ModalDrawer } from './ui/ModalDrawer';
import { OpticalSelect } from './ui/OpticalControls';
import { ConfirmDialog } from './windowing';
import {
  CHARACTER_PRESETS,
  CharacterAvatarBadge,
  resolveCharacterAppearance,
  type CharacterAppearanceId,
} from './office';

function stripMarkdownPreview(raw: string): string {
  return (raw || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/^[-*+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALL_STAGES: Array<{ id: RunStage; label: string }> = [
  { id: 'ROUNDTABLE_PITCH', label: '围桌提案' },
  { id: 'ROUNDTABLE_DEBATE', label: '圆桌交锋' },
  { id: 'INTAKE', label: '破题分工' },
  { id: 'EXECUTE', label: '并行执行' },
  { id: 'CROSS_REVIEW', label: '红队挑刺' },
  { id: 'SYNTHESIZE', label: '终审定稿' },
];

const ANTI_SYCOPHANCY_SNIPPETS = [
  {
    label: '+ 结论前置格式',
    text: '\n请务必在首行用 `> 核心结论：...` 一句话概括核心判断，随后展开结构化论据。',
  },
  {
    label: '+ 禁止商业互吹',
    text: '\n严禁客套赞美或复述他人已有观点；评审时必须至少指出 1 处具体逻辑漏洞或落地风险并给出可替代方案。',
  },
  {
    label: '+ 精炼控字约束',
    text: '\n单次发言控制在 400 字以内，优先使用要点列表，避免空泛正确的套话。',
  },
];

export function RoleStudioView() {
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const refreshRoles = useStudioStore((s) => s.refreshRoles);
  const refreshProviders = useStudioStore((s) => s.refreshProviders);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [filterType, setFilterType] = useState<RoleType | 'all' | 'partner_pm'>('all');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingRole, setEditingRole] = useState<RoleDTO | null>(null);
  const [saving, setSaving] = useState(false);
  const [deletingRole, setDeletingRole] = useState<RoleDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);
  const [quickSwitchingRoleId, setQuickSwitchingRoleId] = useState<string | null>(null);

  // 表单字段
  const [name, setName] = useState('');
  const [avatarId, setAvatarId] = useState<CharacterAppearanceId>('partner_lin');
  const [tagline, setTagline] = useState('');
  const [roleType, setRoleType] = useState<RoleType>('specialist');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [capabilitiesText, setCapabilitiesText] = useState('');
  const [activeStages, setActiveStages] = useState<RunStage[]>(['EXECUTE']);

  // API 绑定双模式：global 连接池 vs private 此角色专属私有 API
  const [bindingMode, setBindingMode] = useState<'global' | 'private'>('global');
  const [defaultProviderId, setDefaultProviderId] = useState<string>('');
  const [fallbackProviderId, setFallbackProviderId] = useState<string>('');

  // 专属私有 API 内联表单
  const [privType, setPrivType] =
    useState<Exclude<ProviderType, 'demo_simulator'>>('openai_compatible');
  const [privBaseUrl, setPrivBaseUrl] = useState('https://api.openai.com/v1');
  const [privApiKey, setPrivApiKey] = useState('');
  const [privModelName, setPrivModelName] = useState('');
  const [privTemperature, setPrivTemperature] = useState('0.6');
  const [privMaxTokens, setPrivMaxTokens] = useState('2048');

  const globalProviders = useMemo(
    () => providers.filter((p) => p.scope === 'global'),
    [providers],
  );
  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  const partnerCount = useMemo(
    () => roles.filter((r) => isPartnerPmRole(r)).length,
    [roles],
  );

  const filteredRoles = useMemo(() => {
    if (filterType === 'all') return roles;
    if (filterType === 'partner_pm') return roles.filter((r) => isPartnerPmRole(r));
    return roles.filter((r) => r.roleType === filterType);
  }, [roles, filterType]);

  const applyRoleTemplate = (tpl: 'partner' | 'specialist' | 'critic') => {
    if (tpl === 'partner') {
      setAvatarId('director_emerald');
      setTagline('顶尖全栈项目经理 · 全局共创合伙人');
      setRoleType('specialist');
      setSystemPrompt(
        '你是一名独立、完整、平级的顶尖项目经理（Principal PM），而非被拆活的执行工具人。\n你始终站在项目全局视角思考整套方案：既能提出完整有锋芒的整体主张，也会认真聆听同桌合伙人的方案，敢于指出硬伤、吸收他人精华，并在需要时主动与同桌某位合伙人内部自然协商把细节打磨到极致。',
      );
      setCapabilitiesText('partner_pm, 全局策略, 方案共创, 逻辑打磨');
      setActiveStages(['ROUNDTABLE_PITCH', 'ROUNDTABLE_DEBATE', 'EXECUTE', 'SYNTHESIZE']);
    } else if (tpl === 'critic') {
      setAvatarId('analyst_indigo');
      setTagline('红队压力测试专家 · 专门挑出方案盲区');
      setRoleType('critic');
      setSystemPrompt(
        '你是一名极其严谨的红队批判者与受众代表。\n严禁客套赞美或复述他人已有观点；每次评审必须至少指出 2 处真实逻辑硬伤、数据缺口或落地风险，并给出可直接替换的修正建议。',
      );
      setCapabilitiesText('风险压测, 反例质疑, 事实核查, 逻辑纠偏');
      setActiveStages(['ROUNDTABLE_DEBATE', 'CROSS_REVIEW']);
    } else {
      setAvatarId('exec_slate');
      setTagline('资深领域策略专家 · 深度破题与案例洞察');
      setRoleType('specialist');
      setSystemPrompt(
        '你是一名资深行业策略专家，擅长从用户痛点与可执行路径出发给出有锋芒的判断。\n请务必在首行用一句话概括核心主张，随后给出可落地的结构化论据与案例，禁止空泛套话。',
      );
      setCapabilitiesText('策略拆解, 案例洞察, 结构设计');
      setActiveStages(['ROUNDTABLE_PITCH', 'EXECUTE']);
    }
  };

  const openCreatePartnerDrawer = () => {
    setEditingRole(null);
    setName('');
    applyRoleTemplate('partner');
    setBindingMode('global');
    setDefaultProviderId(globalProviders[0]?.id ?? '');
    setFallbackProviderId('');
    setPrivType('openai_compatible');
    setPrivBaseUrl('https://api.openai.com/v1');
    setPrivApiKey('');
    setPrivModelName('');
    setPrivTemperature('0.6');
    setPrivMaxTokens('2048');
    setDrawerOpen(true);
  };

  const handleQuickSwitchProvider = async (role: RoleDTO, newProviderId: string) => {
    if (!newProviderId || newProviderId === role.defaultProviderId) return;
    setQuickSwitchingRoleId(role.id);
    try {
      await rolesApi.update(role.id, { defaultProviderId: newProviderId });
      await refreshRoles();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '切换角色默认模型失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setQuickSwitchingRoleId(null);
    }
  };

  const openEditDrawer = (role: RoleDTO) => {
    setEditingRole(role);
    setName(role.name);
    setAvatarId(resolveCharacterAppearance(role.id, role.avatar, role.roleType).id);
    setTagline(role.tagline);
    setRoleType(role.roleType);
    setSystemPrompt(role.systemPrompt);
    setCapabilitiesText(role.capabilities.join(', '));
    setActiveStages(role.activeStages.length > 0 ? role.activeStages : ['EXECUTE']);

    const bound =
      role.defaultProvider ??
      (role.defaultProviderId ? providerMap.get(role.defaultProviderId) : null);

    if (bound && bound.scope === 'role_private' && bound.providerType !== 'demo_simulator') {
      setBindingMode('private');
      setPrivType(bound.providerType);
      setPrivBaseUrl(bound.baseUrl);
      setPrivApiKey(''); // 安全起见不回填明文 Key，留空保留原密钥
      setPrivModelName(bound.modelName);
      setPrivTemperature(String(bound.defaultParams.temperature ?? 0.6));
      setPrivMaxTokens(String(bound.defaultParams.maxTokens ?? 2048));
      setDefaultProviderId(bound.id);
    } else {
      setBindingMode('global');
      setDefaultProviderId(role.defaultProviderId ?? globalProviders[0]?.id ?? '');
      setPrivType('openai_compatible');
      setPrivBaseUrl('https://api.openai.com/v1');
      setPrivApiKey('');
      setPrivModelName('');
    }
    setFallbackProviderId(role.fallbackProviderId ?? '');
    setDrawerOpen(true);
  };

  const toggleStage = (st: RunStage) => {
    setActiveStages((prev) =>
      prev.includes(st) ? prev.filter((x) => x !== st) : [...prev, st],
    );
  };

  const handleSave = async () => {
    if (!name.trim() || !systemPrompt.trim()) {
      pushToast({ tone: 'warning', title: '请填写角色名称与 System Prompt' });
      return;
    }

    const capabilities = capabilitiesText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);

    let inlinePrivateProvider: InlinePrivateProviderInput | undefined;
    if (bindingMode === 'private') {
      if (!privModelName.trim()) {
        pushToast({ tone: 'warning', title: '专属 API 模式需填写 Model ID' });
        return;
      }
      inlinePrivateProvider = {
        name: `${name.trim()} · 专属模型`,
        providerType: privType,
        baseUrl: privBaseUrl.trim() || undefined,
        apiKey: privApiKey.trim() || undefined,
        modelName: privModelName.trim(),
        defaultParams: {
          temperature: parseFiniteNumber(privTemperature, 0.6, { min: 0, max: 2 }),
          maxTokens: Math.round(parseFiniteNumber(privMaxTokens, 2048, { min: 64 })),
        },
      };
    }

    const resolvedGlobalProviderId = globalProviders.some(
      (p) => p.id === defaultProviderId,
    )
      ? defaultProviderId
      : (globalProviders[0]?.id ?? null);

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        avatar: avatarId,
        tagline: tagline.trim(),
        roleType,
        systemPrompt: systemPrompt.trim(),
        capabilities,
        activeStages: activeStages.length > 0 ? activeStages : (['EXECUTE'] as RunStage[]),
        defaultProviderId:
          bindingMode === 'global' ? resolvedGlobalProviderId : undefined,
        fallbackProviderId: fallbackProviderId || null,
        inlinePrivateProvider,
      };

      if (editingRole) {
        await rolesApi.update(editingRole.id, payload);
        pushToast({ tone: 'success', title: `角色「${name.trim()}」已更新` });
      } else {
        await rolesApi.create(payload);
        pushToast({ tone: 'success', title: `已创建角色「${name.trim()}」` });
      }
      setDrawerOpen(false);
      await Promise.all([refreshRoles(), refreshProviders()]);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存角色失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (role: RoleDTO) => {
    if (role.isPreset) {
      pushToast({
        tone: 'warning',
        title: '内置预置角色不可删除',
        description: '你可以直接编辑其 System Prompt 或改绑其他真实模型 API',
      });
      return;
    }
    setDeletingRole(role);
  };

  const confirmDeleteRole = async () => {
    if (!deletingRole) return;
    setDeletingBusy(true);
    try {
      await rolesApi.remove(deletingRole.id);
      const removedName = deletingRole.name;
      setDeletingRole(null);
      await Promise.all([refreshRoles(), refreshProviders()]);
      pushToast({ tone: 'info', title: `已删除角色「${removedName}」` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除角色失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB]">
      <div className="max-w-6xl mx-auto px-6 py-7 space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600" />
              <span>角色工坊</span>
              <span className="text-sm font-mono font-normal text-slate-400">
                Role Studio
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              自由塑造多模型圆桌智囊团成员：支持绑定全局模型池，或为每个角色单独配置加密私有 API。
            </p>
          </div>
          <button
            type="button"
            onClick={openCreatePartnerDrawer}
            className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-blue-600 text-white text-xs font-semibold shadow-xs transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            新建角色
          </button>
        </header>

        {/* 职能筛选条 */}
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'all', label: `全部角色 (${roles.length})` },
              { id: 'partner_pm', label: `顶尖合伙人 PM (${partnerCount})` },
              { id: 'moderator', label: '主持人 / 编排' },
              { id: 'specialist', label: '领域专家' },
              { id: 'critic', label: '红队批判者' },
              { id: 'synthesizer', label: '终审主编' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setFilterType(item.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                filterType === item.id
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-900/10 hover:border-slate-300'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        {/* 角色卡片网格 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredRoles.map((role, idx) => {
            const isPartner = isPartnerPmRole(role);
            const palette = isPartner
              ? getPartnerPalette(role.id, idx)
              : getRolePalette(role.roleType);
            const provider =
              role.defaultProvider ??
              (role.defaultProviderId ? providerMap.get(role.defaultProviderId) : null);
            const isPrivateApi = provider?.scope === 'role_private';
            const appearance = resolveCharacterAppearance(
              role.id,
              role.avatar,
              role.roleType,
            );

            return (
              <article
                key={role.id}
                className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-blue-300/70 transition-all"
              >
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <CharacterAvatarBadge
                        appearance={appearance}
                        size={52}
                        ringColor={appearance.accentColor}
                        className="shrink-0"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {role.name}
                          </h3>
                          {isPartner ? (
                            <span
                              className={`inline-flex items-center gap-1 text-[10.5px] px-2 py-0.5 rounded-md border font-semibold ${palette.bg} ${palette.text} ${palette.border}`}
                            >
                              <Crown className="w-2.5 h-2.5" />
                              顶尖合伙人 PM
                            </span>
                          ) : (
                            <span
                              className={`text-[10.5px] px-2 py-0.5 rounded-md border font-medium ${palette.bg} ${palette.text} ${palette.border}`}
                            >
                              {ROLE_TYPE_META[role.roleType]?.label ?? role.roleType}
                            </span>
                          )}
                          {role.isPreset ? (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500 font-mono">
                              PRESET
                            </span>
                          ) : null}
                        </div>
                        {role.tagline ? (
                          <p className="text-xs text-slate-500 mt-1">{role.tagline}</p>
                        ) : null}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditDrawer(role)}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                        title="编辑角色与模型绑定"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {!role.isPreset ? (
                        <button
                          type="button"
                          onClick={() => void handleDelete(role)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                          title="删除角色"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* System Prompt 纯文本预览（自动剥离未解析 Markdown 符号） */}
                  <div className="rounded-xl bg-[#FAFBFD] border border-slate-900/6 px-3 py-2.5 text-[11.5px] text-slate-600 line-clamp-3 leading-5">
                    {stripMarkdownPreview(role.systemPrompt)}
                  </div>

                  {/* 擅长标签 */}
                  {role.capabilities.length > 0 ? (
                    <div className="flex flex-wrap gap-1.5">
                      {role.capabilities.map((cap, idx) => (
                        <span
                          key={idx}
                          className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10.5px]"
                        >
                          {cap}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>

                {/* 底部模型绑定条：全局池角色支持原地快捷切默认模型，零折腾 */}
                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  {isPrivateApi ? (
                    <>
                      <div className="flex items-center gap-2 min-w-0">
                        <KeyRound className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span
                          className="font-mono text-[11.5px] text-slate-700 truncate"
                          title={provider ? `${provider.name} · ${provider.modelName}` : undefined}
                        >
                          {provider
                            ? formatCompactProviderLabel(provider.name, provider.modelName)
                            : '未指定模型'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditDrawer(role)}
                        className="px-2 py-0.5 rounded-full bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-medium shrink-0 transition-colors"
                      >
                        专属私有 API
                      </button>
                    </>
                  ) : (
                    <div className="flex items-center justify-between gap-2 w-full min-w-0">
                      <span className="text-[11px] text-slate-400 shrink-0">默认模型</span>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {quickSwitchingRoleId === role.id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600 shrink-0" />
                        ) : null}
                        <OpticalSelect
                          value={role.defaultProviderId ?? globalProviders[0]?.id ?? ''}
                          onChange={(val) => void handleQuickSwitchProvider(role, val)}
                          size="xs"
                          align="right"
                          disabled={quickSwitchingRoleId === role.id || globalProviders.length === 0}
                          prefixIcon={<Cpu className="w-3 h-3 text-blue-600" />}
                          ariaLabel={`切换 ${role.name} 默认模型`}
                          options={globalProviders.map((p) => ({
                            value: p.id,
                            label: formatCompactProviderLabel(p.name, p.modelName),
                            description: `${p.name} · ${p.modelName}`,
                          }))}
                        />
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* 新建 / 编辑角色抽屉 */}
      <ModalDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingRole ? `编辑角色 · ${editingRole.name}` : '创建新角色 · New Role'}
        subtitle="自定义人设、防互吹约束与绑定模型，支持为此角色配置独立加密 API"
        widthClass="max-w-xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              保存角色
            </button>
          </>
        }
      >
        <div className="space-y-4">
          {!editingRole ? (
            <div className="rounded-xl bg-white border border-slate-900/8 p-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-600">快速套用身份模板</span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => applyRoleTemplate('partner')}
                  className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-semibold"
                >
                  <Crown className="w-3 h-3" />
                  顶尖合伙人 PM
                </button>
                <button
                  type="button"
                  onClick={() => applyRoleTemplate('specialist')}
                  className="tactile-btn px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium"
                >
                  领域策略专家
                </button>
                <button
                  type="button"
                  onClick={() => applyRoleTemplate('critic')}
                  className="tactile-btn px-2.5 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 text-amber-800 text-[11px] font-medium"
                >
                  红队批判者
                </button>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                角色名称 *
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：爆款标题破壁手"
                className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-sm outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                职能定位 *
              </label>
              <OpticalSelect<RoleType>
                value={roleType}
                onChange={setRoleType}
                className="w-full"
                ariaLabel="职能定位"
                options={(Object.keys(ROLE_TYPE_META) as RoleType[]).map((k) => ({
                  value: k,
                  label: ROLE_TYPE_META[k].label,
                  badge: ROLE_TYPE_META[k].enLabel,
                }))}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              一句话简介 (Tagline)
            </label>
            <input
              type="text"
              value={tagline}
              onChange={(e) => setTagline(e.target.value)}
              placeholder="例如：专攻反常识切入角度与高点击开场钩子"
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs outline-none focus:border-blue-500"
            />
          </div>

          {/* 职场小人形象 8 选 1 可视化选择器 */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                职场小人形象 · Office Character (8 选 1)
              </label>
              <span className="text-[10.5px] text-slate-400">
                同步应用于 3D 工作室与讨论流头像
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {CHARACTER_PRESETS.map((preset) => {
                const picked = avatarId === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => setAvatarId(preset.id)}
                    className={`rounded-xl px-2 py-2 border text-center transition-colors flex flex-col items-center gap-1 ${
                      picked
                        ? 'bg-blue-50/85 border-blue-500 ring-2 ring-blue-500/15'
                        : 'bg-white border-slate-900/10 hover:border-slate-300'
                    }`}
                  >
                    <CharacterAvatarBadge
                      appearance={preset}
                      size={60}
                      ringColor={picked ? preset.accentColor : undefined}
                    />
                    <div className="text-[11px] font-semibold text-slate-900 truncate w-full">
                      {preset.label}
                    </div>
                    <div className="text-[9.5px] text-slate-500 truncate w-full">
                      {preset.styleHint}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              擅长任务标签（逗号分隔，供主持人智能分工）
            </label>
            <input
              type="text"
              value={capabilitiesText}
              onChange={(e) => setCapabilitiesText(e.target.value)}
              placeholder="选题破题, 钩子设计, 竞品对比"
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs outline-none focus:border-blue-500"
            />
          </div>

          {/* 参与阶段勾选 */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              默认参与协作阶段
            </label>
            <div className="flex flex-wrap gap-2">
              {ALL_STAGES.map((st) => {
                const on = activeStages.includes(st.id);
                return (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => toggleStage(st.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                      on
                        ? 'bg-blue-50 text-blue-700 border-blue-300'
                        : 'bg-white text-slate-500 border-slate-200'
                    }`}
                  >
                    {st.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* System Prompt */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-semibold text-slate-700">
                System Prompt *
              </label>
              <span className="text-[10.5px] text-slate-400">支持快捷追加约束</span>
            </div>
            <textarea
              rows={5}
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2.5 text-xs font-mono leading-relaxed outline-none focus:border-blue-500"
            />
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {ANTI_SYCOPHANCY_SNIPPETS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  onClick={() => setSystemPrompt((prev) => prev + s.text)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-100 hover:bg-blue-50 text-slate-600 hover:text-blue-700 text-[10.5px] font-medium transition-colors"
                >
                  <Sparkles className="w-3 h-3" />
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* 模型与 API 绑定双模式 */}
          <div className="pt-3 border-t border-slate-200/80 space-y-3">
            <label className="block text-xs font-semibold text-slate-800">
              绑定模型与 API 配置
            </label>
            <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[#F1F4F9] border border-slate-900/6">
              <button
                type="button"
                onClick={() => {
                  setBindingMode('global');
                  if (!globalProviders.some((p) => p.id === defaultProviderId)) {
                    setDefaultProviderId(globalProviders[0]?.id ?? '');
                  }
                }}
                className={`py-1.5 rounded-lg text-xs font-medium transition-all ${
                  bindingMode === 'global'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                从全局 API 中枢选用
              </button>
              <button
                type="button"
                onClick={() => setBindingMode('private')}
                className={`py-1.5 rounded-lg text-xs font-medium transition-all ${
                  bindingMode === 'private'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                为此角色配置专属私有 API
              </button>
            </div>

            {bindingMode === 'global' ? (
              <div className="space-y-3 rounded-xl bg-white border border-slate-900/10 p-3.5">
                <div>
                  <label className="block text-[11.5px] font-medium text-slate-600 mb-1">
                    主用模型端点
                  </label>
                  <OpticalSelect
                    value={defaultProviderId}
                    onChange={setDefaultProviderId}
                    className="w-full"
                    ariaLabel="主用模型端点"
                    options={globalProviders.map((p) => ({
                      value: p.id,
                      label: p.name,
                      description: p.modelName,
                    }))}
                  />
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-slate-600 mb-1">
                    备用降级模型（可选 Fallback）
                  </label>
                  <OpticalSelect
                    value={fallbackProviderId}
                    onChange={setFallbackProviderId}
                    className="w-full"
                    ariaLabel="备用降级模型"
                    options={[
                      { value: '', label: '不设置备用模型' },
                      ...globalProviders.map((p) => ({
                        value: p.id,
                        label: p.name,
                        description: p.modelName,
                      })),
                    ]}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 rounded-xl bg-white border border-amber-200/90 p-3.5">
                <div className="flex items-center gap-1.5 text-[11px] text-amber-800 bg-amber-50 px-2.5 py-1.5 rounded-lg">
                  <Shield className="w-3.5 h-3.5 shrink-0" />
                  <span>专属密钥将在服务端通过 AES-256-GCM 独立加密入库，前端永不明文回显。</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      接口协议
                    </label>
                    <OpticalSelect<Exclude<ProviderType, 'demo_simulator'>>
                      value={privType}
                      onChange={(t) => {
                        setPrivType(t);
                        setPrivBaseUrl(PROVIDER_TYPE_META[t].defaultBaseUrl);
                        if (!privModelName) {
                          setPrivModelName(PROVIDER_TYPE_META[t].sampleModel);
                        }
                      }}
                      className="w-full"
                      ariaLabel="接口协议"
                      options={[
                        { value: 'openai_compatible', label: 'OpenAI 兼容 / DeepSeek / Ollama' },
                        { value: 'anthropic', label: 'Anthropic Claude' },
                        { value: 'gemini', label: 'Google Gemini' },
                      ]}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Model ID *
                    </label>
                    <input
                      type="text"
                      value={privModelName}
                      onChange={(e) => setPrivModelName(e.target.value)}
                      placeholder="如 deepseek-reasoner / claude-3-7-sonnet"
                      className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Base URL
                  </label>
                  <input
                    type="text"
                    value={privBaseUrl}
                    onChange={(e) => setPrivBaseUrl(e.target.value)}
                    placeholder="https://api.openai.com/v1"
                    className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    API Key {editingRole ? '（留空表示保留已加密密钥不变）' : ''}
                  </label>
                  <input
                    type="password"
                    value={privApiKey}
                    onChange={(e) => setPrivApiKey(e.target.value)}
                    placeholder="sk-..."
                    className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none focus:border-blue-500"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Temperature
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0"
                      max="2"
                      value={privTemperature}
                      onChange={(e) => setPrivTemperature(e.target.value)}
                      className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-600 mb-1">
                      Max Tokens
                    </label>
                    <input
                      type="number"
                      step="256"
                      value={privMaxTokens}
                      onChange={(e) => setPrivMaxTokens(e.target.value)}
                      className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs font-mono outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </ModalDrawer>

      <ConfirmDialog
        open={deletingRole !== null}
        title={deletingRole ? `删除角色「${deletingRole.name}」？` : '确认删除角色？'}
        description="删除后该角色将从角色工坊移除，其已绑定的私有加密密钥也会一并清理。"
        confirmLabel="确认删除"
        cancelLabel="取消"
        danger
        busy={deletingBusy}
        onConfirm={confirmDeleteRole}
        onCancel={() => setDeletingRole(null)}
      />
    </div>
  );
}
