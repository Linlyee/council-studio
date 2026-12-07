import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  ArrowUpRight,
  Cpu,
  ShieldCheck,
  Users,
  Zap,
  Scale,
  Crown,
  Check,
  Loader2,
  SlidersHorizontal,
  PauseCircle,
  Repeat,
  ListChecks,
  Plus,
  X,
  ChevronDown,
} from 'lucide-react';
import {
  PRESET_META,
  ROLE_TYPE_META,
  type CreateRoomTaskInput,
  type CustomTaskPriority,
  type OrchestrationMode,
  type PresetType,
} from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { roomsApi } from '../lib/api';
import {
  formatCompactProviderLabel,
  getPartnerPalette,
  getRolePalette,
  isPartnerPmRole,
} from '../lib/format';
import { CharacterAvatarBadge, resolveCharacterAppearance } from './office';
import { LiquidSwitch, OpticalSelect, type OpticalSelectOption } from './ui/OpticalControls';

interface DraftAgendaItem {
  id: string;
  title: string;
  description: string;
  priority: CustomTaskPriority;
}

const SAMPLE_PROMPTS: Array<{ label: string; preset: PresetType; text: string }> = [
  {
    label: 'B站深度科技视频策划',
    preset: 'short_video_script',
    text: '我想做一期 8 分钟深度科技视频，主题是“个人电脑本地部署大模型的真实踩坑与省钱方案”，请各位顶尖合伙人围桌共创，敲定反常识切入点、分镜结构与高留存开场钩子。',
  },
  {
    label: '公众号长文爆款策划',
    preset: 'article_longform',
    text: '准备写一篇面向独立开发者和产品经理的深度长文：《为什么 90% 的多 Agent 演示惊艳但落地翻车？》，请围桌打磨核心论点、结构大纲、批判盲区和禁区约束。',
  },
  {
    label: '小红书高转化图文包',
    preset: 'xiaohongshu_note',
    text: '策划一组面向职场效率人群的小红书图文，介绍如何用顶尖 AI 合伙人圆桌共创替代单次提问做方案决策，敲定封面大字、6 页信息卡骨架与防 AI 味指南。',
  },
];

const AGENDA_TEMPLATE_CHIPS: Array<{
  title: string;
  description: string;
  priority: CustomTaskPriority;
}> = [
  {
    title: '竞品对比拆解',
    description: '列出 3 个同类标杆案例的核心卖点、短板与差异化切入机会',
    priority: 'P1',
  },
  {
    title: '前 3 秒爆款钩子',
    description: '给出 3 版反常识开场钩子与对应留存话术，挑出最强一版',
    priority: 'P0',
  },
  {
    title: '极端反例压测',
    description: '模拟最挑剔受众的 3 个灵魂质疑，提前准备硬核反证与避坑边界',
    priority: 'P1',
  },
  {
    title: '可落地执行排期',
    description: '将最终共识拆解为可执行的步骤清单、素材准备项与验收标准',
    priority: 'P2',
  },
];

const ROUND_OPTIONS: Array<OpticalSelectOption<'1' | '2' | '3'>> = [
  { value: '1', label: '1 轮快推', badge: 'Fast', description: '单轮并行发散即刻汇总' },
  { value: '2', label: '2 轮演进', badge: '推荐', description: '首轮发散 + 次轮交锋升版' },
  { value: '3', label: '3 轮深磨', badge: 'Deep', description: '三轮深度压测打磨定稿' },
];

const PRIORITY_OPTIONS: Array<OpticalSelectOption<CustomTaskPriority>> = [
  { value: 'P0', label: 'P0 关键', description: '必须写入核心方案' },
  { value: 'P1', label: 'P1 重要', description: '优先执行并合入白板' },
  { value: 'P2', label: 'P2 补充', description: '作为延展议程完善细节' },
];

let draftAgendaSeq = 0;

export function QuickSparkView() {
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const settings = useStudioStore((s) => s.settings);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const openRoom = useStudioStore((s) => s.openRoom);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const pushToast = useStudioStore((s) => s.pushToast);

  const partnerRoles = useMemo(
    () => roles.filter((r) => isPartnerPmRole(r)),
    [roles],
  );
  const legacyRoles = useMemo(
    () => roles.filter((r) => !isPartnerPmRole(r)),
    [roles],
  );

  const [prompt, setPrompt] = useState('');
  const [selectedRoleIds, setSelectedRoleIds] = useState<string[]>(() => {
    const partners = roles.filter((r) => isPartnerPmRole(r));
    if (partners.length >= 2) return partners.slice(0, 4).map((r) => r.id);
    return roles.slice(0, 4).map((r) => r.id);
  });
  const hasAutoSelectedRef = useRef<boolean>(selectedRoleIds.length > 0);
  const [orchestrationMode, setOrchestrationMode] =
    useState<OrchestrationMode>('partner_roundtable');
  const [roleViewScope, setRoleViewScope] = useState<'partners' | 'all'>(() =>
    roles.some((r) => isPartnerPmRole(r)) ? 'partners' : 'all',
  );
  const [outputPreset, setOutputPreset] = useState<PresetType>('generic_brief');
  const [roundtableRounds, setRoundtableRounds] = useState<number>(2);
  const [pauseBetweenRounds, setPauseBetweenRounds] = useState<boolean>(false);
  const [requirePlanApproval, setRequirePlanApproval] = useState<boolean>(true);
  const [submitting, setSubmitting] = useState(false);

  // V4/V5：开会前预设自定义议程（可选）+ 可关闭 Demo 提示条
  const [demoBannerDismissed, setDemoBannerDismissed] = useState(false);
  const [agendaOpen, setAgendaOpen] = useState(false);
  const [draftTasks, setDraftTasks] = useState<DraftAgendaItem[]>([]);
  const [customTitle, setCustomTitle] = useState('');
  const [customPriority, setCustomPriority] = useState<CustomTaskPriority>('P1');

  // 首次异步加载完 roles 时自动默认勾选 4 位平级顶尖合伙人（切回首页时已由 useState 首帧同步选好）
  useEffect(() => {
    if (roles.length === 0 || hasAutoSelectedRef.current) return;
    hasAutoSelectedRef.current = true;
    if (partnerRoles.length >= 2) {
      setSelectedRoleIds(partnerRoles.slice(0, 4).map((r) => r.id));
      setRoleViewScope('partners');
    } else {
      setSelectedRoleIds(roles.slice(0, 4).map((r) => r.id));
      setRoleViewScope('all');
    }
  }, [roles, partnerRoles]);

  useEffect(() => {
    if (settings) {
      setRequirePlanApproval(settings.defaultRequirePlanApproval);
    }
  }, [settings]);

  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  const presetOptions = useMemo<Array<OpticalSelectOption<PresetType>>>(
    () =>
      (Object.keys(PRESET_META) as PresetType[]).map((key) => ({
        value: key,
        label: PRESET_META[key].label,
        description: PRESET_META[key].description,
      })),
    [],
  );

  const displayedRoles = useMemo(() => {
    if (roleViewScope === 'partners' && partnerRoles.length > 0) {
      return partnerRoles;
    }
    return roles;
  }, [roleViewScope, partnerRoles, roles]);

  const selectedRoles = useMemo(
    () => roles.filter((r) => selectedRoleIds.includes(r.id)),
    [roles, selectedRoleIds],
  );

  const allUsingDemo = useMemo(() => {
    if (selectedRoles.length === 0) return true;
    return selectedRoles.every((r) => {
      const p =
        r.defaultProvider ??
        (r.defaultProviderId ? providerMap.get(r.defaultProviderId) : null);
      return !p || p.providerType === 'demo_simulator';
    });
  }, [selectedRoles, providerMap]);

  const toggleRole = (roleId: string) => {
    setSelectedRoleIds((prev) =>
      prev.includes(roleId)
        ? prev.filter((id) => id !== roleId)
        : [...prev, roleId],
    );
  };

  const toggleTemplateTask = (tpl: (typeof AGENDA_TEMPLATE_CHIPS)[number]) => {
    setDraftTasks((prev) => {
      const exists = prev.find((t) => t.title === tpl.title);
      if (exists) {
        return prev.filter((t) => t.id !== exists.id);
      }
      draftAgendaSeq += 1;
      return [
        ...prev,
        {
          id: `draft_agenda_${draftAgendaSeq}`,
          title: tpl.title,
          description: tpl.description,
          priority: tpl.priority,
        },
      ];
    });
  };

  const handleAddCustomAgenda = () => {
    const clean = customTitle.trim();
    if (!clean) return;
    draftAgendaSeq += 1;
    setDraftTasks((prev) => [
      ...prev,
      {
        id: `draft_agenda_${draftAgendaSeq}`,
        title: clean,
        description: '',
        priority: customPriority,
      },
    ]);
    setCustomTitle('');
    setAgendaOpen(true);
  };

  const removeDraftTask = (id: string) => {
    setDraftTasks((prev) => prev.filter((t) => t.id !== id));
  };

  // 统一协作模式与默认阵容切换（无冗余刷屏 Toast，模式与阵容一次联动到位）
  const selectOrchestrationMode = (mode: OrchestrationMode) => {
    setOrchestrationMode(mode);
    if (roles.length === 0) return;

    if (mode === 'partner_roundtable') {
      const pick =
        partnerRoles.length >= 2
          ? partnerRoles.slice(0, 4).map((r) => r.id)
          : roles.slice(0, 4).map((r) => r.id);
      setSelectedRoleIds(pick);
      if (partnerRoles.length > 0) setRoleViewScope('partners');
    } else if (mode === 'delegated_council') {
      const pool = legacyRoles.length >= 2 ? legacyRoles : roles;
      setSelectedRoleIds(pool.slice(0, 4).map((r) => r.id));
      setRoleViewScope('all');
    } else {
      const specialist =
        roles.find((r) => r.roleType === 'specialist') ?? roles[0];
      const critic =
        roles.find((r) => r.roleType === 'critic') ??
        partnerRoles[partnerRoles.length - 1] ??
        roles[1] ??
        roles[0];
      const synth = roles.find((r) => r.roleType === 'synthesizer');
      const ids = Array.from(
        new Set([specialist?.id, critic?.id, synth?.id].filter(Boolean) as string[]),
      );
      setSelectedRoleIds(ids);
      setRoleViewScope('all');
    }
  };

  const handleLaunch = async () => {
    const trimmed = prompt.trim();
    if (!trimmed) {
      pushToast({ tone: 'warning', title: '请先输入一句讨论议题' });
      return;
    }
    if (selectedRoleIds.length < 1) {
      pushToast({ tone: 'warning', title: '请至少选择 1 位参会合伙人/角色' });
      return;
    }

    setSubmitting(true);
    try {
      const modRole =
        selectedRoles.find((r) => r.roleType === 'moderator') ?? selectedRoles[0];
      const synthRole =
        selectedRoles.find((r) => r.roleType === 'synthesizer') ??
        selectedRoles[selectedRoles.length - 1];

      const initialTasks: CreateRoomTaskInput[] | undefined =
        draftTasks.length > 0
          ? draftTasks.map((t, idx) => ({
              title: t.title,
              description: t.description || undefined,
              priority: t.priority,
              origin: 'human_custom',
              sortOrder: idx,
            }))
          : undefined;

      const detail = await roomsApi.create({
        projectId: null,
        title: trimmed.length > 34 ? `${trimmed.slice(0, 34)}…` : trimmed,
        orchestrationMode,
        roleIds: selectedRoleIds,
        moderatorRoleId: modRole?.id ?? null,
        synthesizerRoleId: synthRole?.id ?? null,
        config: {
          outputPreset,
          requirePlanApproval,
          roundtableRounds,
          pauseBetweenRounds,
          maxDebateRounds: settings?.defaultMaxDebateRounds ?? 1,
          maxBudgetUsd: settings?.defaultMaxBudgetUsd ?? 1.5,
        },
        initialPrompt: trimmed,
        initialTasks,
      });

      if (initialTasks && initialTasks.length > 0) {
        pushToast({
          tone: 'success',
          title: `已携带 ${initialTasks.length} 项自定义议程开会`,
          description: '在工作台「任务议程」中可一键派活，或直接拖拽到 3D 小人身上执行',
        });
      }

      void refreshRooms();
      await openRoom(detail.room.id);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '启动讨论失败',
        description: err instanceof Error ? err.message : '请检查服务状态后重试',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const isRoundtable = orchestrationMode === 'partner_roundtable';

  return (
    <div className="h-full overflow-y-auto drafting-grid-bg">
      <div className="max-w-4xl mx-auto px-6 py-4 space-y-3">
        {/* 顶部开箱即用轻提示条（支持随时关闭，保持桌面净空） */}
        {allUsingDemo && !demoBannerDismissed ? (
          <div className="surface-card-subtle rounded-xl px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 bg-white/90">
            <div className="flex items-center gap-2 min-w-0">
              <span className="w-6 h-6 rounded-lg bg-sky-50 border border-sky-200/80 text-sky-600 flex items-center justify-center shrink-0">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
              <div className="text-[11.5px] text-slate-600 leading-5">
                <span className="font-semibold text-slate-900">内置演示模式：</span>
                可直接发一句话体验 3D 工作室全流程，或配置真实大模型 API。
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('providers')}
                className="tactile-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11.5px] font-medium text-blue-700 bg-blue-50 hover:bg-blue-100/80 border border-blue-200/70 transition-colors"
              >
                <Cpu className="w-3.5 h-3.5" />
                配置 API
              </button>
              <button
                type="button"
                onClick={() => setDemoBannerDismissed(true)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
                aria-label="隐藏演示提示"
                title="隐藏提示"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ) : null}

        {/* 标题区 */}
        <header className="text-center space-y-1">
          <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-white border border-slate-900/8 shadow-2xs text-[10.5px] font-medium text-slate-600">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-600" />
            <span>快速议事 · Quick Spark</span>
            <span className="text-slate-300">|</span>
            <span className="font-mono text-[10px] text-slate-500">3D Partner Studio</span>
          </div>
          <h1 className="text-xl sm:text-[23px] font-semibold text-slate-900 tracking-tight leading-snug">
            发一句话，召集顶尖 AI 合伙人围桌共创方案
          </h1>
          <p className="text-xs sm:text-[12.5px] text-slate-500 max-w-2xl mx-auto">
            全员平级全局视角 → 3D 空间办公室实时交锋 → 自定义任务拖拽派活 → 直达{' '}
            <span className="text-slate-700 font-medium">Antigravity</span> 创作接稿
          </p>
        </header>

        {/* 唯一权威协作模式切换（自动联动推荐阵容，杜绝与底部模式分段器重复割裂） */}
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => selectOrchestrationMode('partner_roundtable')}
            className={`tactile-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-semibold transition-colors ${
              isRoundtable
                ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                : 'bg-white text-slate-700 border-slate-900/10 hover:border-blue-400'
            }`}
          >
            <Crown className="w-3.5 h-3.5" />
            <span>顶尖合伙人圆桌</span>
          </button>
          <button
            type="button"
            onClick={() => selectOrchestrationMode('delegated_council')}
            className={`tactile-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-colors ${
              orchestrationMode === 'delegated_council'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-900/10 hover:border-slate-400'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-blue-500" />
            <span>全员自主分工</span>
          </button>
          <button
            type="button"
            onClick={() => selectOrchestrationMode('parallel_brainstorm')}
            className={`tactile-btn inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border text-xs font-medium transition-colors ${
              orchestrationMode === 'parallel_brainstorm'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-900/10 hover:border-amber-400'
            }`}
          >
            <Scale className="w-3.5 h-3.5 text-amber-500" />
            <span>极速红蓝对抗</span>
          </button>
        </div>

        {/* 主指令舱 */}
        <section className="surface-card rounded-2xl p-4 space-y-3">
          {/* 文本输入区 */}
          <div className="relative">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleLaunch();
                }
              }}
              rows={3}
              placeholder="输入你想让顶尖合伙人团队共创的选题、产品决策或创作目标（Ctrl+Enter 直接召开圆桌会议）..."
              className="w-full resize-none rounded-xl bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 focus:ring-4 focus:ring-blue-500/10 outline-none px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 leading-relaxed transition-colors"
            />
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-slate-400">试试示例：</span>
              {SAMPLE_PROMPTS.map((sample) => (
                <button
                  key={sample.label}
                  type="button"
                  onClick={() => {
                    setPrompt(sample.text);
                    setOutputPreset(sample.preset);
                  }}
                  className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-100/90 hover:bg-blue-50 hover:text-blue-700 text-slate-600 border border-slate-200/80 hover:border-blue-200 transition-colors"
                >
                  {sample.label}
                </button>
              ))}
            </div>
          </div>

          {/* 参会合伙人/角色点选网格 */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Users className="w-3.5 h-3.5 text-slate-500" />
                <span>选择入席合伙人 / 角色与对应模型</span>
                <span className="font-mono text-[11px] font-normal text-slate-400 tabular-nums">
                  已选 {selectedRoleIds.length}
                </span>
              </div>

              <div className="flex items-center gap-2">
                {partnerRoles.length > 0 ? (
                  <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F4F9] border border-slate-900/6 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setRoleViewScope('partners')}
                      className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
                        roleViewScope === 'partners'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      顶尖合伙人 ({partnerRoles.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setRoleViewScope('all')}
                      className={`px-2 py-0.5 rounded-md font-medium transition-colors ${
                        roleViewScope === 'all'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      全部角色 ({roles.length})
                    </button>
                  </div>
                ) : null}

                <button
                  type="button"
                  onClick={() => setActiveTab('roles')}
                  className="text-[11px] text-blue-600 hover:text-blue-700 font-medium"
                >
                  管理角色与独立 API →
                </button>
              </div>
            </div>

            {displayedRoles.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-3.5 text-center text-xs text-slate-500">
                正在加载角色配置，或请前往「角色工坊」创建新角色。
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {displayedRoles.map((role, idx) => {
                  const selected = selectedRoleIds.includes(role.id);
                  const isPartner = isPartnerPmRole(role);
                  const palette = isPartner
                    ? getPartnerPalette(role.id, idx)
                    : getRolePalette(role.roleType);
                  const provider =
                    role.defaultProvider ??
                    (role.defaultProviderId
                      ? providerMap.get(role.defaultProviderId)
                      : null);
                  const appearance = resolveCharacterAppearance(
                    role.id,
                    role.avatar,
                    role.roleType,
                  );

                  return (
                    <button
                      key={role.id}
                      type="button"
                      onClick={() => toggleRole(role.id)}
                      className={`tactile-btn text-left rounded-xl px-3 py-1.5 border transition-colors flex items-center gap-2.5 ${
                        selected
                          ? 'bg-white border-blue-500/70 ring-2 ring-blue-500/12 shadow-2xs'
                          : 'bg-[#FAFBFD] border-slate-900/8 hover:border-slate-300 opacity-80 hover:opacity-100'
                      }`}
                    >
                      <span
                        className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center shrink-0 border transition-colors ${
                          selected
                            ? 'bg-blue-600 border-blue-600 shadow-2xs'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {selected ? (
                          <Check className="w-3 h-3 text-white" strokeWidth={3} />
                        ) : null}
                      </span>

                      <CharacterAvatarBadge
                        appearance={appearance}
                        size={46}
                        ringColor={selected ? appearance.accentColor : undefined}
                        className="shrink-0"
                      />

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-[12.5px] font-semibold text-slate-900 truncate">
                            {role.name}
                          </span>
                          <span
                            className={`text-[10px] px-1.5 py-0.5 rounded border shrink-0 ${palette.bg} ${palette.text} ${palette.border}`}
                          >
                            {isPartner
                              ? '顶尖 PM'
                              : ROLE_TYPE_META[role.roleType]?.badgeText ?? role.roleType}
                          </span>
                        </div>
                        {role.tagline ? (
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {role.tagline}
                          </div>
                        ) : null}
                        <div
                          className="mt-1 flex items-center gap-1.5 text-[10px] font-mono text-slate-500"
                          title={
                            provider
                              ? `${provider.name} · ${provider.modelName}`
                              : '未绑定模型（将用默认引擎）'
                          }
                        >
                          <Cpu className="w-3 h-3 text-slate-400 shrink-0" />
                          <span className="truncate">
                            {provider
                              ? formatCompactProviderLabel(provider.name, provider.modelName)
                              : '默认演示引擎'}
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 底部清爽参数栏（去掉与顶部重复的 3 态编排模式分段器） */}
          <div className="pt-3 border-t border-slate-900/8 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {/* 输出体裁光学选择器 */}
              <OpticalSelect<PresetType>
                value={outputPreset}
                options={presetOptions}
                onChange={(val) => setOutputPreset(val)}
                prefixIcon={<SlidersHorizontal className="w-3.5 h-3.5" />}
                menuWidthClass="min-w-[232px]"
                ariaLabel="下游交付体裁模板"
              />

              {/* 模式专属控制项（全光学组件，零原生表单） */}
              {isRoundtable ? (
                <>
                  <OpticalSelect<'1' | '2' | '3'>
                    value={String(roundtableRounds) as '1' | '2' | '3'}
                    options={ROUND_OPTIONS}
                    onChange={(val) => setRoundtableRounds(Number(val))}
                    prefixIcon={<Repeat className="w-3.5 h-3.5 text-blue-600" />}
                    menuWidthClass="min-w-[200px]"
                    ariaLabel="圆桌演进轮数"
                  />

                  <LiquidSwitch
                    checked={pauseBetweenRounds}
                    onChange={setPauseBetweenRounds}
                    icon={<PauseCircle className="w-3.5 h-3.5 text-amber-600" />}
                    label="每轮暂停等我插话"
                  />
                </>
              ) : (
                <LiquidSwitch
                  checked={requirePlanApproval}
                  onChange={setRequirePlanApproval}
                  icon={<ShieldCheck className="w-3.5 h-3.5 text-amber-600" />}
                  label="先审分工再执行"
                />
              )}
            </div>

            <button
              type="button"
              disabled={submitting || !prompt.trim() || selectedRoleIds.length === 0}
              onClick={() => void handleLaunch()}
              className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-blue-600 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-semibold shadow-sm transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  正在召集入席...
                </>
              ) : (
                <>
                  <span>{isRoundtable ? '召开合伙人圆桌' : '发起协同讨论'}</span>
                  <ArrowUpRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </section>

        {/* V4：紧凑可折叠「开会前预设自定义议程（可选）」轻条（取代原底部 3 张说明卡） */}
        <section className="surface-card-subtle rounded-2xl px-3.5 py-2.5 bg-white/88 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => setAgendaOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-slate-800 hover:text-blue-700 transition-colors"
              >
                <ListChecks className="w-3.5 h-3.5 text-blue-600" />
                <span>预设议程任务 (可选)</span>
                {draftTasks.length > 0 ? (
                  <span className="font-mono text-[10px] px-1.5 py-0.2 rounded-full bg-blue-600 text-white tabular-nums">
                    {draftTasks.length}
                  </span>
                ) : null}
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                    agendaOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              <span className="text-slate-200 hidden sm:inline">|</span>

              {/* 4 套一键议程模板芯片 */}
              <div className="flex flex-wrap items-center gap-1">
                {AGENDA_TEMPLATE_CHIPS.map((tpl) => {
                  const picked = draftTasks.some((t) => t.title === tpl.title);
                  return (
                    <button
                      key={tpl.title}
                      type="button"
                      onClick={() => toggleTemplateTask(tpl)}
                      className={`tactile-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border transition-colors ${
                        picked
                          ? 'bg-blue-50 text-blue-700 border-blue-300'
                          : 'bg-[#F8FAFC] text-slate-600 border-slate-200/80 hover:border-blue-300 hover:text-blue-700'
                      }`}
                    >
                      {picked ? (
                        <Check className="w-2.5 h-2.5" strokeWidth={2.8} />
                      ) : (
                        <Plus className="w-2.5 h-2.5 text-slate-400" />
                      )}
                      <span>{tpl.title}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 已选议程芯片预览（即便收起输入行也能清晰看见已预置项） */}
          {draftTasks.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
              {draftTasks.map((task) => (
                <span
                  key={task.id}
                  className="inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-lg bg-white border border-slate-900/10 text-[11px] text-slate-700 shadow-2xs"
                >
                  <span
                    className={`font-mono text-[9.5px] font-semibold px-1 rounded ${
                      task.priority === 'P0'
                        ? 'bg-rose-50 text-rose-700'
                        : task.priority === 'P1'
                          ? 'bg-amber-50 text-amber-700'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {task.priority}
                  </span>
                  <span className="max-w-[200px] truncate font-medium">{task.title}</span>
                  <button
                    type="button"
                    onClick={() => removeDraftTask(task.id)}
                    className="p-0.5 rounded hover:bg-slate-100 text-slate-400 hover:text-rose-600"
                    aria-label={`移除议程 ${task.title}`}
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          ) : null}

          {/* 展开的手工添加自定义议程行 */}
          {agendaOpen ? (
            <div className="pt-1.5 border-t border-slate-900/6 flex flex-wrap items-center gap-1.5">
              <OpticalSelect<CustomTaskPriority>
                value={customPriority}
                options={PRIORITY_OPTIONS}
                onChange={setCustomPriority}
                size="xs"
                menuWidthClass="min-w-[168px]"
                ariaLabel="自定义议程优先级"
              />
              <input
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCustomAgenda();
                  }
                }}
                placeholder="输入开会后要派给 3D 小人的专项任务，如：深挖 3 个数据反证..."
                className="flex-1 min-w-[200px] rounded-lg bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-2.5 py-1 text-xs text-slate-800 placeholder:text-slate-400"
              />
              <button
                type="button"
                disabled={!customTitle.trim()}
                onClick={handleAddCustomAgenda}
                className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-900 hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 text-white text-[11px] font-semibold transition-colors"
              >
                <Plus className="w-3 h-3" />
                加入议程
              </button>
            </div>
          ) : null}
        </section>
      </div>
    </div>
  );
}
