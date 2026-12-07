import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Pencil,
  Plus,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  XCircle,
  Zap,
} from 'lucide-react';
import type {
  CreateModelProviderInput,
  ModelProviderDTO,
  ProbeProviderResult,
  ProviderType,
  RoleDTO,
  RoleType,
  UpdateModelProviderInput,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { providersApi, rolesApi } from '../../lib/api';
import {
  formatCompactModelName,
  formatLatency,
  parseFiniteNumber,
} from '../../lib/format';
import {
  CHARACTER_PRESETS,
  CharacterAvatarBadge,
  resolveCharacterAppearance,
  type CharacterAppearanceId,
} from '../office';
import {
  LiquidSwitch,
  OpticalSelect,
  type OpticalSelectOption,
} from '../ui/OpticalControls';
import { ConfirmDialog, DraggableWindow } from '../windowing';

type ModalTab = 'team' | 'models';

const ROLE_IDENTITY_OPTIONS: Array<OpticalSelectOption<RoleType>> = [
  {
    value: 'specialist',
    label: '创意与执行伙伴',
    description: '出点子、写细节、做调研与落地细化',
  },
  {
    value: 'critic',
    label: '挑刺把关人',
    description: '直率找漏洞、帮团队避坑、倒逼方案更扎实',
  },
  {
    value: 'moderator',
    label: '节奏与大方向官',
    description: '定切入角度、梳理节奏、引导大家聊到点子上',
  },
  {
    value: 'synthesizer',
    label: '收口定稿伙伴',
    description: '汇总分歧、去芜存菁、整理成可执行成稿',
  },
];

const ROLE_TYPE_WARM_LABEL: Record<RoleType, { label: string; cls: string }> = {
  moderator: {
    label: '大方向',
    cls: 'bg-blue-50/90 text-blue-700 border-blue-200/70',
  },
  specialist: {
    label: '深挖执行',
    cls: 'bg-amber-50/90 text-amber-800 border-amber-200/80',
  },
  critic: {
    label: '挑刺把关',
    cls: 'bg-rose-50/90 text-rose-700 border-rose-200/70',
  },
  synthesizer: {
    label: '收口定稿',
    cls: 'bg-emerald-50/90 text-emerald-700 border-emerald-200/70',
  },
};

const ROLE_PROMPT_TEMPLATES: Array<{
  label: string;
  roleType: RoleType;
  tagline: string;
  prompt: string;
}> = [
  {
    label: '懂用户的产品伙伴',
    roleType: 'specialist',
    tagline: '总能站在真实用户视角讲人话',
    prompt:
      '你是团队里最懂真实用户的伙伴。说话直接、接地气、像朋友围坐聊天，不用官腔和空洞套话。每次讨论都会先问“用户第一眼会不会买单”，给出具体可落地的改动建议。',
  },
  {
    label: '毒舌但靠谱的挑刺官',
    roleType: 'critic',
    tagline: '爱唱反调，专挑大家忽略的硬伤',
    prompt:
      '你是团队里的把关人，直率犀利但对事不对人。专门指出方案里最容易翻车、自嗨或成本太高的地方，并且每次挑刺都会顺手给出一个更稳妥的替代思路。',
  },
  {
    label: '重落地的实干派',
    roleType: 'synthesizer',
    tagline: '擅长把发散想法收拢成一步步行动清单',
    prompt:
      '你是团队里最靠谱的实干派。擅长在大家脑暴发散后，用清晰平实的口语把核心取舍捋顺，明确第一步做什么、边界在哪，让方案拿出去马上能用。',
  },
];

const PROVIDER_TYPE_OPTIONS: Array<OpticalSelectOption<Exclude<ProviderType, 'demo_simulator'>>> = [
  {
    value: 'openai_compatible',
    label: 'OpenAI 兼容接口',
    description: '适用于 OpenAI、DeepSeek、OpenRouter、Ollama 等',
  },
  {
    value: 'anthropic',
    label: 'Anthropic Claude',
    description: '原生 Messages 接口（Claude 3.5 / 3.7 / 4）',
  },
  {
    value: 'gemini',
    label: 'Google Gemini',
    description: '原生 Gemini GenerateContent 接口',
  },
];

interface VendorPreset {
  id: string;
  label: string;
  hint: string;
  name: string;
  providerType: Exclude<ProviderType, 'demo_simulator'>;
  baseUrl: string;
  modelName: string;
  isReasoning?: boolean;
}

const VENDOR_PRESETS: VendorPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    hint: 'GPT-4o',
    name: 'OpenAI GPT-4o',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    hint: 'deepseek-chat',
    name: 'DeepSeek V3',
    providerType: 'openai_compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    modelName: 'deepseek-chat',
  },
  {
    id: 'claude',
    label: 'Claude',
    hint: 'Sonnet',
    name: 'Anthropic Claude',
    providerType: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    modelName: 'claude-3-7-sonnet-latest',
  },
  {
    id: 'gemini',
    label: 'Gemini',
    hint: '2.5 Pro',
    name: 'Google Gemini 2.5 Pro',
    providerType: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    modelName: 'gemini-2.5-pro',
    isReasoning: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    hint: '聚合网关',
    name: 'OpenRouter',
    providerType: 'openai_compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    modelName: 'anthropic/claude-3.7-sonnet',
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    hint: '免 Key',
    name: '本地 Ollama',
    providerType: 'openai_compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelName: 'qwen2.5:14b',
  },
];

const AVATAR_SHORT_LABELS: Record<CharacterAppearanceId, string> = {
  partner_lin: '焦糖林深',
  partner_su: '抹茶苏禾',
  partner_chen: '雾蓝陈澈',
  partner_lu: '姜黄陆鸣',
  analyst_indigo: '探秘蓝帽',
  exec_slate: '燕麦风衣',
  designer_coral: '蜜桃画家',
  director_emerald: '蜜桃画家',
};

function stripPlainPrompt(raw: string): string {
  return (raw || '')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/[`>*_]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface RoleFormState {
  id: string | null;
  name: string;
  tagline: string;
  avatar: CharacterAppearanceId;
  roleType: RoleType;
  systemPrompt: string;
  bindingMode: 'global' | 'private';
  defaultProviderId: string;
  privateProviderType: Exclude<ProviderType, 'demo_simulator'>;
  privateBaseUrl: string;
  privateModelName: string;
  privateApiKey: string;
  existingPrivateKeyPreview: string;
  hasExistingPrivateKey: boolean;
}

interface ProviderFormState {
  id: string | null;
  name: string;
  providerType: Exclude<ProviderType, 'demo_simulator'>;
  baseUrl: string;
  modelName: string;
  apiKey: string;
  hasExistingKey: boolean;
  keyPreview: string;
  temperature: string;
  concurrencyLimit: string;
  isReasoning: boolean;
  stripThinkTags: boolean;
}

/**
 * 团队与模型一体化暖白浮窗
 * - 合并「小人团队」与「模型与 API 密钥」为 2 个清爽 Tab
 * - 卡片原地切换绑定模型，编辑采用窗内子视图（零多层套娃弹窗）
 * - 全部采用统一自定义光学控件与可拖拽确认窗
 */
export function TeamAndModelsModal() {
  const activeOverlay = useStudioStore((s) => s.activeOverlay);
  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const refreshRoles = useStudioStore((s) => s.refreshRoles);
  const refreshProviders = useStudioStore((s) => s.refreshProviders);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const pushToast = useStudioStore((s) => s.pushToast);

  const open = activeOverlay === 'team';

  const [activeTab, setActiveTab] = useState<ModalTab>('team');
  const [roleForm, setRoleForm] = useState<RoleFormState | null>(null);
  const [providerForm, setProviderForm] = useState<ProviderFormState | null>(null);
  const [savingRole, setSavingRole] = useState(false);
  const [savingProvider, setSavingProvider] = useState(false);
  const [switchingRoleId, setSwitchingRoleId] = useState<string | null>(null);
  const [showPrivateKey, setShowPrivateKey] = useState(false);
  const [showProviderKey, setShowProviderKey] = useState(false);
  const [showAdvancedParams, setShowAdvancedParams] = useState(false);

  const [probingId, setProbingId] = useState<string | null>(null);
  const [probeMap, setProbeMap] = useState<Record<string, ProbeProviderResult>>({});

  const [deleteRoleTarget, setDeleteRoleTarget] = useState<RoleDTO | null>(null);
  const [deleteProviderTarget, setDeleteProviderTarget] =
    useState<ModelProviderDTO | null>(null);
  const [deleting, setDeleting] = useState(false);

  // 关闭时自动收起子编辑器，确保下次打开直接见到清晰一览
  useEffect(() => {
    if (!open) {
      setRoleForm(null);
      setProviderForm(null);
      setShowAdvancedParams(false);
    }
  }, [open]);

  const globalProviders = useMemo(
    () => providers.filter((p) => p.scope !== 'role_private'),
    [providers],
  );

  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  const defaultGlobalProviderId = useMemo(
    () => globalProviders[0]?.id ?? '',
    [globalProviders],
  );

  const globalProviderOptions = useMemo<Array<OpticalSelectOption<string>>>(
    () =>
      globalProviders.map((p) => ({
        value: p.id,
        label: p.name,
        description:
          p.providerType === 'demo_simulator'
            ? '内置演示模式 · 无需填 Key'
            : p.modelName,
        badge: formatCompactModelName(p.modelName),
      })),
    [globalProviders],
  );

  const providerUsageCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of roles) {
      if (r.defaultProviderId) {
        counts.set(r.defaultProviderId, (counts.get(r.defaultProviderId) ?? 0) + 1);
      }
    }
    return counts;
  }, [roles]);

  // 打开新建/编辑小人子视图
  const openCreateRole = () => {
    const usedAvatars = new Set(roles.map((r) => r.avatar));
    const nextPreset =
      CHARACTER_PRESETS.find((p) => !usedAvatars.has(p.id)) ?? CHARACTER_PRESETS[0];

    setShowPrivateKey(false);
    setRoleForm({
      id: null,
      name: '',
      tagline: '',
      avatar: nextPreset.id,
      roleType: 'specialist',
      systemPrompt: ROLE_PROMPT_TEMPLATES[0].prompt,
      bindingMode: 'global',
      defaultProviderId: defaultGlobalProviderId,
      privateProviderType: 'openai_compatible',
      privateBaseUrl: 'https://api.openai.com/v1',
      privateModelName: 'gpt-4o',
      privateApiKey: '',
      existingPrivateKeyPreview: '',
      hasExistingPrivateKey: false,
    });
  };

  const openEditRole = (role: RoleDTO) => {
    const appearance = resolveCharacterAppearance(role.id, role.avatar, role.roleType);
    const bound =
      role.defaultProvider ??
      (role.defaultProviderId ? providerMap.get(role.defaultProviderId) ?? null : null);
    const isPrivate = bound?.scope === 'role_private';

    setShowPrivateKey(false);
    setRoleForm({
      id: role.id,
      name: role.name,
      tagline: role.tagline || '',
      avatar: appearance.id,
      roleType: role.roleType,
      systemPrompt: role.systemPrompt,
      bindingMode: isPrivate ? 'private' : 'global',
      defaultProviderId: isPrivate
        ? defaultGlobalProviderId
        : role.defaultProviderId || defaultGlobalProviderId,
      privateProviderType:
        isPrivate && bound && bound.providerType !== 'demo_simulator'
          ? bound.providerType
          : 'openai_compatible',
      privateBaseUrl: isPrivate && bound ? bound.baseUrl : 'https://api.openai.com/v1',
      privateModelName: isPrivate && bound ? bound.modelName : 'gpt-4o',
      privateApiKey: '',
      existingPrivateKeyPreview: isPrivate && bound ? bound.keyPreview : '',
      hasExistingPrivateKey: Boolean(isPrivate && bound?.hasApiKey),
    });
  };

  const handleQuickSwitchRoleProvider = async (
    role: RoleDTO,
    nextProviderId: string,
  ) => {
    if (!nextProviderId || nextProviderId === role.defaultProviderId) return;
    setSwitchingRoleId(role.id);
    try {
      await rolesApi.update(role.id, { defaultProviderId: nextProviderId });
      await Promise.all([refreshRoles(), refreshActiveRoom()]);
      const target = providerMap.get(nextProviderId);
      pushToast({
        tone: 'success',
        title: `${role.name} 已换上 ${target?.name ?? '新模型'}`,
        description: '下次发言或派小任务时立即生效',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '切换模型失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSwitchingRoleId(null);
    }
  };

  const handleSaveRole = async () => {
    if (!roleForm) return;
    const name = roleForm.name.trim();
    const systemPrompt = roleForm.systemPrompt.trim();
    if (!name) {
      pushToast({ tone: 'warning', title: '先给这位伙伴起个名字吧' });
      return;
    }
    if (!systemPrompt) {
      pushToast({ tone: 'warning', title: '写两句人设与说话风格，他才能开口哦' });
      return;
    }

    if (roleForm.bindingMode === 'private' && !roleForm.privateModelName.trim()) {
      pushToast({ tone: 'warning', title: '请填写独立 API 的 Model ID' });
      return;
    }

    setSavingRole(true);
    try {
      const basePayload = {
        name,
        tagline: roleForm.tagline.trim(),
        avatar: roleForm.avatar,
        roleType: roleForm.roleType,
        systemPrompt,
      };

      if (roleForm.bindingMode === 'private') {
        const inlinePrivateProvider = {
          name: `${name} 专属引擎`,
          providerType: roleForm.privateProviderType,
          baseUrl: roleForm.privateBaseUrl.trim() || undefined,
          modelName: roleForm.privateModelName.trim(),
          ...(roleForm.privateApiKey.trim()
            ? { apiKey: roleForm.privateApiKey.trim() }
            : {}),
        };
        if (roleForm.id) {
          await rolesApi.update(roleForm.id, {
            ...basePayload,
            inlinePrivateProvider,
          });
        } else {
          await rolesApi.create({
            ...basePayload,
            inlinePrivateProvider,
          });
        }
      } else {
        // 从私有 API 切回公共模型池时，严格确保写入有效的全局模型 ID
        const validGlobalId = globalProviders.some(
          (p) => p.id === roleForm.defaultProviderId,
        )
          ? roleForm.defaultProviderId
          : defaultGlobalProviderId || null;

        if (roleForm.id) {
          await rolesApi.update(roleForm.id, {
            ...basePayload,
            defaultProviderId: validGlobalId,
          });
        } else {
          await rolesApi.create({
            ...basePayload,
            defaultProviderId: validGlobalId,
          });
        }
      }

      await Promise.all([refreshRoles(), refreshProviders(), refreshActiveRoom()]);
      pushToast({
        tone: 'success',
        title: roleForm.id ? `已更新 ${name}` : `${name} 已加入工作室`,
      });
      setRoleForm(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存小人失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingRole(false);
    }
  };

  const handleConfirmDeleteRole = async () => {
    if (!deleteRoleTarget) return;
    setDeleting(true);
    try {
      await rolesApi.remove(deleteRoleTarget.id);
      await Promise.all([refreshRoles(), refreshProviders()]);
      pushToast({
        tone: 'info',
        title: `已移除 ${deleteRoleTarget.name}`,
      });
      setDeleteRoleTarget(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除小人失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  };

  // 打开新建/编辑模型子视图
  const openCreateProvider = (preset?: VendorPreset) => {
    setShowProviderKey(false);
    setShowAdvancedParams(false);
    setProviderForm({
      id: null,
      name: preset?.name ?? '',
      providerType: preset?.providerType ?? 'openai_compatible',
      baseUrl: preset?.baseUrl ?? 'https://api.openai.com/v1',
      modelName: preset?.modelName ?? 'gpt-4o',
      apiKey: '',
      hasExistingKey: false,
      keyPreview: '',
      temperature: '0.7',
      concurrencyLimit: '3',
      isReasoning: Boolean(preset?.isReasoning),
      stripThinkTags: true,
    });
  };

  const openEditProvider = (prov: ModelProviderDTO) => {
    if (prov.providerType === 'demo_simulator') {
      pushToast({
        tone: 'info',
        title: '内置演示引擎免配置',
        description: '你可以点击上方任意主流厂商一键接入自己的真实模型',
      });
      return;
    }
    setShowProviderKey(false);
    setShowAdvancedParams(false);
    setProviderForm({
      id: prov.id,
      name: prov.name,
      providerType: prov.providerType,
      baseUrl: prov.baseUrl,
      modelName: prov.modelName,
      apiKey: '',
      hasExistingKey: prov.hasApiKey,
      keyPreview: prov.keyPreview,
      temperature: String(prov.defaultParams?.temperature ?? 0.7),
      concurrencyLimit: String(prov.concurrencyLimit ?? 3),
      isReasoning: Boolean(prov.capabilities?.isReasoning),
      stripThinkTags: prov.capabilities?.stripThinkTags !== false,
    });
  };

  const runProbe = async (providerId: string, label?: string) => {
    setProbingId(providerId);
    try {
      const res = await providersApi.probe(providerId);
      setProbeMap((prev) => ({ ...prev, [providerId]: res }));
      if (res.ok) {
        pushToast({
          tone: 'success',
          title: `${label ?? res.modelName} 连通成功`,
          description: `响应耗时 ${formatLatency(res.latencyMs)}`,
        });
      } else {
        pushToast({
          tone: 'warning',
          title: `${label ?? res.modelName} 测试未通过`,
          description: res.errorMessage || '请检查接口地址、模型名或 API Key',
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '连通性测试失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setProbingId(null);
    }
  };

  const handleSaveProvider = async (probeAfterSave: boolean) => {
    if (!providerForm) return;
    const name = providerForm.name.trim();
    const modelName = providerForm.modelName.trim();
    if (!name || !modelName) {
      pushToast({ tone: 'warning', title: '请填写模型显示名称和 Model ID' });
      return;
    }

    const temp = parseFiniteNumber(providerForm.temperature, 0.7, {
      min: 0,
      max: 2,
    });
    const concurrency = Math.round(
      parseFiniteNumber(providerForm.concurrencyLimit, 3, { min: 1, max: 12 }),
    );

    setSavingProvider(true);
    try {
      let saved: ModelProviderDTO;
      if (providerForm.id) {
        const patch: UpdateModelProviderInput = {
          name,
          providerType: providerForm.providerType,
          baseUrl: providerForm.baseUrl.trim() || undefined,
          modelName,
          concurrencyLimit: concurrency,
          defaultParams: { temperature: temp },
          capabilities: {
            isReasoning: providerForm.isReasoning,
            stripThinkTags: providerForm.stripThinkTags,
          },
          ...(providerForm.apiKey.trim()
            ? { apiKey: providerForm.apiKey.trim() }
            : {}),
        };
        saved = await providersApi.update(providerForm.id, patch);
      } else {
        const createInput: CreateModelProviderInput = {
          name,
          providerType: providerForm.providerType,
          scope: 'global',
          baseUrl: providerForm.baseUrl.trim() || undefined,
          apiKey: providerForm.apiKey.trim() || undefined,
          modelName,
          concurrencyLimit: concurrency,
          defaultParams: { temperature: temp },
          capabilities: {
            isReasoning: providerForm.isReasoning,
            stripThinkTags: providerForm.stripThinkTags,
          },
        };
        saved = await providersApi.create(createInput);
      }

      await Promise.all([refreshProviders(), refreshRoles()]);
      pushToast({
        tone: 'success',
        title: providerForm.id ? `已更新 ${saved.name}` : `已接入 ${saved.name}`,
      });
      setProviderForm(null);

      if (probeAfterSave) {
        void runProbe(saved.id, saved.name);
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存模型配置失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingProvider(false);
    }
  };

  const handleConfirmDeleteProvider = async () => {
    if (!deleteProviderTarget) return;
    setDeleting(true);
    try {
      await providersApi.remove(deleteProviderTarget.id);
      await Promise.all([refreshProviders(), refreshRoles()]);
      pushToast({
        tone: 'info',
        title: `已移除模型「${deleteProviderTarget.name}」`,
      });
      setDeleteProviderTarget(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除模型失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeleting(false);
    }
  };

  const inSubView = Boolean(roleForm || providerForm);

  return (
    <>
      <DraggableWindow
        id="studio-team-models"
        open={open}
        onClose={() => setActiveOverlay('none')}
        persistKey="warm_studio_team_models_v1"
        defaultPosition="center"
        defaultSize={{ width: 820, height: 640 }}
        minSize={{ width: 620, height: 460 }}
        backdrop="light"
        tone="solid"
        title="团队与模型"
        subtitle="挑选你的 3D 创意伙伴，或接入自己的真实大模型 API"
        icon={
          <span className="w-7 h-7 rounded-xl bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center">
            <Users className="w-3.5 h-3.5" />
          </span>
        }
        bodyClassName="bg-[#FAF7F2] p-0 flex flex-col"
      >
        {/* 顶部清爽 Tab 栏（在编辑子视图时替换为柔和返回条） */}
        <div className="shrink-0 px-5 py-3 bg-[#FFFDF9] border-b border-[#26201C]/8 flex items-center justify-between gap-3">
          {inSubView ? (
            <button
              type="button"
              onClick={() => {
                setRoleForm(null);
                setProviderForm(null);
              }}
              className="tactile-btn inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#26201C] hover:text-amber-700 cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>{roleForm ? '返回小人团队' : '返回模型列表'}</span>
            </button>
          ) : (
            <div className="inline-flex items-center p-1 rounded-xl bg-[#F5EFE6] border border-[#26201C]/8">
              <button
                type="button"
                onClick={() => setActiveTab('team')}
                className={`h-[30px] px-3.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'team'
                    ? 'bg-[#FFFDF9] text-[#26201C] shadow-xs'
                    : 'text-[#786B61] hover:text-[#26201C]'
                }`}
              >
                <Users className="w-3.5 h-3.5" />
                <span>小人团队</span>
                <span className="text-[10.5px] text-[#A3968C] tabular-nums">
                  {roles.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('models')}
                className={`h-[30px] px-3.5 rounded-lg text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer ${
                  activeTab === 'models'
                    ? 'bg-[#FFFDF9] text-[#26201C] shadow-xs'
                    : 'text-[#786B61] hover:text-[#26201C]'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                <span>模型与 API 密钥</span>
                <span className="text-[10.5px] text-[#A3968C] tabular-nums">
                  {globalProviders.length}
                </span>
              </button>
            </div>
          )}

          {!inSubView && activeTab === 'team' ? (
            <button
              type="button"
              onClick={openCreateRole}
              className="tactile-btn h-[32px] px-3.5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>新建小人</span>
            </button>
          ) : !inSubView && activeTab === 'models' ? (
            <button
              type="button"
              onClick={() => openCreateProvider()}
              className="tactile-btn h-[32px] px-3.5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>接入新模型</span>
            </button>
          ) : (
            <span className="text-[11.5px] text-[#786B61]">
              {roleForm
                ? roleForm.id
                  ? '修改这位伙伴的形象、性格与大脑'
                  : '邀请一位新伙伴加入你的 3D 工作室'
                : providerForm?.id
                  ? '更新模型地址、Model ID 或密钥'
                  : '密钥经本机 AES-256-GCM 加密保存，绝不明文回传'}
            </span>
          )}
        </div>

        {/* 主内容区 */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4">
          {/* ================ 子视图 A：新建 / 编辑小人 ================ */}
          {roleForm ? (
            <div className="max-w-[720px] mx-auto space-y-5 pb-4">
              {/* 7 款软萌 3D 形象选择画廊 */}
              <div>
                <div className="text-[12px] font-semibold text-[#26201C] mb-2">
                  选择 3D 伙伴形象
                </div>
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
                  {CHARACTER_PRESETS.map((preset) => {
                    const selected = roleForm.avatar === preset.id;
                    const shortLabel = AVATAR_SHORT_LABELS[preset.id] || preset.label;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setRoleForm((prev) =>
                            prev ? { ...prev, avatar: preset.id } : prev,
                          )
                        }
                        title={`${shortLabel} · ${preset.styleHint}`}
                        className={`relative rounded-2xl px-1.5 py-2 flex flex-col items-center gap-1.5 transition-all cursor-pointer border ${
                          selected
                            ? 'bg-[#FFFDF9] border-amber-500 ring-2 ring-amber-400/35 shadow-sm -translate-y-0.5'
                            : 'bg-[#FFFDF9]/80 border-[#26201C]/8 hover:border-amber-400/50'
                        }`}
                      >
                        <div
                          className="w-12 h-12 rounded-xl overflow-hidden flex items-center justify-center shrink-0"
                          style={{ backgroundColor: preset.portraitBg }}
                        >
                          <img
                            src={preset.imageUrl}
                            alt={shortLabel}
                            className="w-full h-full object-contain scale-110 translate-y-0.5"
                            draggable={false}
                          />
                        </div>
                        <span className="text-[11px] font-medium text-[#4A4039] whitespace-nowrap leading-tight text-center">
                          {shortLabel}
                        </span>
                        {selected ? (
                          <span className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-amber-600 text-white flex items-center justify-center shadow-xs">
                            <Check className="w-2.5 h-2.5" strokeWidth={3} />
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 基本信息 */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-[12px] font-semibold text-[#26201C] mb-1.5">
                    伙伴名字
                  </label>
                  <input
                    type="text"
                    value={roleForm.name}
                    onChange={(e) =>
                      setRoleForm((prev) =>
                        prev ? { ...prev, name: e.target.value } : prev,
                      )
                    }
                    placeholder="例如：阿夏 / 增长鬼才"
                    className="w-full h-[38px] px-3 rounded-xl bg-[#FFFDF9] border border-[#26201C]/12 text-[13px] text-[#26201C] placeholder:text-[#A3968C] focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                  />
                </div>
                <div>
                  <label className="block text-[12px] font-semibold text-[#26201C] mb-1.5">
                    团队分工定位
                  </label>
                  <OpticalSelect<RoleType>
                    value={roleForm.roleType}
                    options={ROLE_IDENTITY_OPTIONS}
                    onChange={(v) =>
                      setRoleForm((prev) => (prev ? { ...prev, roleType: v } : prev))
                    }
                    className="w-full"
                    ariaLabel="团队分工定位"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12px] font-semibold text-[#26201C] mb-1.5">
                  一句话性格（展示在名片与小人卡片上）
                </label>
                <input
                  type="text"
                  value={roleForm.tagline}
                  onChange={(e) =>
                    setRoleForm((prev) =>
                      prev ? { ...prev, tagline: e.target.value } : prev,
                    )
                  }
                  placeholder="例如：点子活、爱举真实案例，讨厌空话"
                  className="w-full h-[38px] px-3 rounded-xl bg-[#FFFDF9] border border-[#26201C]/12 text-[13px] text-[#26201C] placeholder:text-[#A3968C] focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15"
                />
              </div>

              {/* 人设与说话风格 + 3 枚自然模板 */}
              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                  <label className="text-[12px] font-semibold text-[#26201C]">
                    性格人设与说话风格
                  </label>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {ROLE_PROMPT_TEMPLATES.map((tpl) => (
                      <button
                        key={tpl.label}
                        type="button"
                        onClick={() =>
                          setRoleForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  roleType: tpl.roleType,
                                  tagline: prev.tagline || tpl.tagline,
                                  systemPrompt: tpl.prompt,
                                }
                              : prev,
                          )
                        }
                        className="h-[24px] px-2.5 rounded-full bg-[#FFFDF9] hover:bg-amber-50 border border-[#26201C]/10 hover:border-amber-300 text-[11px] text-[#786B61] hover:text-amber-800 inline-flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Wand2 className="w-2.5 h-2.5" />
                        <span>{tpl.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  rows={4}
                  value={roleForm.systemPrompt}
                  onChange={(e) =>
                    setRoleForm((prev) =>
                      prev ? { ...prev, systemPrompt: e.target.value } : prev,
                    )
                  }
                  placeholder="描述他擅长什么、看问题的角度，以及平时的说话语气…"
                  className="w-full p-3 rounded-xl bg-[#FFFDF9] border border-[#26201C]/12 text-[12.5px] leading-relaxed text-[#26201C] placeholder:text-[#A3968C] focus:outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/15 resize-y"
                />
              </div>

              {/* 大脑引擎配置 */}
              <div className="rounded-2xl bg-[#FFFDF9] border border-[#26201C]/10 p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <div className="text-[12.5px] font-semibold text-[#26201C]">
                      绑定的大模型大脑
                    </div>
                    <div className="text-[11px] text-[#786B61] mt-0.5">
                      可以复用公共模型，也可以给这位小人单独配一套私密 API
                    </div>
                  </div>
                  <div className="inline-flex p-0.5 rounded-xl bg-[#F5EFE6] border border-[#26201C]/8">
                    <button
                      type="button"
                      onClick={() =>
                        setRoleForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                bindingMode: 'global',
                                defaultProviderId:
                                  globalProviders.some(
                                    (p) => p.id === prev.defaultProviderId,
                                  )
                                    ? prev.defaultProviderId
                                    : defaultGlobalProviderId,
                              }
                            : prev,
                        )
                      }
                      className={`h-[28px] px-3 rounded-lg text-[11.5px] font-medium transition-all cursor-pointer ${
                        roleForm.bindingMode === 'global'
                          ? 'bg-[#FFFDF9] text-[#26201C] shadow-xs'
                          : 'text-[#786B61] hover:text-[#26201C]'
                      }`}
                    >
                      使用公共模型
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setRoleForm((prev) =>
                          prev ? { ...prev, bindingMode: 'private' } : prev,
                        )
                      }
                      className={`h-[28px] px-3 rounded-lg text-[11.5px] font-medium transition-all cursor-pointer ${
                        roleForm.bindingMode === 'private'
                          ? 'bg-[#FFFDF9] text-amber-800 shadow-xs'
                          : 'text-[#786B61] hover:text-[#26201C]'
                      }`}
                    >
                      独立私有 API
                    </button>
                  </div>
                </div>

                {roleForm.bindingMode === 'global' ? (
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <div className="flex-1 min-w-[220px]">
                      <OpticalSelect<string>
                        value={roleForm.defaultProviderId}
                        options={globalProviderOptions}
                        onChange={(v) =>
                          setRoleForm((prev) =>
                            prev ? { ...prev, defaultProviderId: v } : prev,
                          )
                        }
                        placeholder="选择一个已配置的模型"
                        className="w-full"
                        ariaLabel="选择公共模型"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setRoleForm(null);
                        setActiveTab('models');
                      }}
                      className="h-[34px] px-3 rounded-xl bg-[#F5EFE6] hover:bg-amber-50 text-[#574D46] hover:text-amber-800 text-[11.5px] font-medium transition-colors cursor-pointer"
                    >
                      去管理模型池 →
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#574D46] mb-1">
                        接口协议
                      </label>
                      <OpticalSelect<Exclude<ProviderType, 'demo_simulator'>>
                        value={roleForm.privateProviderType}
                        options={PROVIDER_TYPE_OPTIONS}
                        onChange={(v) => {
                          const defaultUrl =
                            v === 'anthropic'
                              ? 'https://api.anthropic.com'
                              : v === 'gemini'
                                ? 'https://generativelanguage.googleapis.com/v1beta'
                                : 'https://api.openai.com/v1';
                          setRoleForm((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  privateProviderType: v,
                                  privateBaseUrl: defaultUrl,
                                }
                              : prev,
                          );
                        }}
                        className="w-full"
                        ariaLabel="独立私有 API 协议"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#574D46] mb-1">
                        Model ID
                      </label>
                      <input
                        type="text"
                        value={roleForm.privateModelName}
                        onChange={(e) =>
                          setRoleForm((prev) =>
                            prev ? { ...prev, privateModelName: e.target.value } : prev,
                          )
                        }
                        placeholder="例如：gpt-4o / deepseek-chat"
                        className="w-full h-[34px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#574D46] mb-1">
                        接口地址 (Base URL)
                      </label>
                      <input
                        type="text"
                        value={roleForm.privateBaseUrl}
                        onChange={(e) =>
                          setRoleForm((prev) =>
                            prev ? { ...prev, privateBaseUrl: e.target.value } : prev,
                          )
                        }
                        placeholder="https://api.openai.com/v1"
                        className="w-full h-[34px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11.5px] font-medium text-[#574D46] mb-1">
                        API Key
                        {roleForm.hasExistingPrivateKey ? (
                          <span className="ml-1.5 text-[10.5px] text-emerald-700 font-normal">
                            （已加密 {roleForm.existingPrivateKeyPreview}，留空不改）
                          </span>
                        ) : null}
                      </label>
                      <div className="relative">
                        <input
                          type={showPrivateKey ? 'text' : 'password'}
                          value={roleForm.privateApiKey}
                          onChange={(e) =>
                            setRoleForm((prev) =>
                              prev ? { ...prev, privateApiKey: e.target.value } : prev,
                            )
                          }
                          placeholder={
                            roleForm.hasExistingPrivateKey
                              ? '留空则沿用已保存的加密密钥'
                              : 'sk-...'
                          }
                          className="w-full h-[34px] pl-3 pr-9 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPrivateKey((v) => !v)}
                          aria-label={showPrivateKey ? '隐藏密钥' : '显示密钥'}
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-[#786B61] hover:text-[#26201C] flex items-center justify-center cursor-pointer"
                        >
                          {showPrivateKey ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* 底部保存按钮 */}
              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  disabled={savingRole}
                  onClick={() => setRoleForm(null)}
                  className="h-[36px] px-4 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12.5px] font-medium text-[#574D46] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingRole}
                  onClick={() => void handleSaveRole()}
                  className="tactile-btn h-[36px] px-5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  {savingRole ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{roleForm.id ? '保存修改' : '确认加入团队'}</span>
                </button>
              </div>
            </div>
          ) : /* ================ 子视图 B：新建 / 编辑模型 ================ */
          providerForm ? (
            <div className="max-w-[640px] mx-auto space-y-4 pb-4">
              {!providerForm.id ? (
                <div>
                  <div className="text-[11.5px] font-medium text-[#786B61] mb-2">
                    一键套用常见厂商配置：
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {VENDOR_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => openCreateProvider(preset)}
                        className="h-[28px] px-3 rounded-full bg-[#FFFDF9] hover:bg-amber-50 border border-[#26201C]/10 hover:border-amber-300 text-[11.5px] font-medium text-[#26201C] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <span>{preset.label}</span>
                        <span className="text-[10px] text-[#A3968C]">
                          {preset.hint}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="rounded-2xl bg-[#FFFDF9] border border-[#26201C]/10 p-4 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#26201C] mb-1">
                      模型显示名称
                    </label>
                    <input
                      type="text"
                      value={providerForm.name}
                      onChange={(e) =>
                        setProviderForm((prev) =>
                          prev ? { ...prev, name: e.target.value } : prev,
                        )
                      }
                      placeholder="例如：DeepSeek V3 / 我的 GPT-4o"
                      className="w-full h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12.5px] text-[#26201C] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#26201C] mb-1">
                      接口协议
                    </label>
                    <OpticalSelect<Exclude<ProviderType, 'demo_simulator'>>
                      value={providerForm.providerType}
                      options={PROVIDER_TYPE_OPTIONS}
                      onChange={(v) => {
                        const defaultUrl =
                          v === 'anthropic'
                            ? 'https://api.anthropic.com'
                            : v === 'gemini'
                              ? 'https://generativelanguage.googleapis.com/v1beta'
                              : 'https://api.openai.com/v1';
                        setProviderForm((prev) =>
                          prev
                            ? {
                                ...prev,
                                providerType: v,
                                baseUrl: prev.id ? prev.baseUrl : defaultUrl,
                              }
                            : prev,
                        );
                      }}
                      className="w-full"
                      ariaLabel="模型接口协议"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-[12px] font-semibold text-[#26201C] mb-1">
                      Model ID
                    </label>
                    <input
                      type="text"
                      value={providerForm.modelName}
                      onChange={(e) =>
                        setProviderForm((prev) =>
                          prev ? { ...prev, modelName: e.target.value } : prev,
                        )
                      }
                      placeholder="例如：gpt-4o / deepseek-chat / claude-3-7-sonnet-latest"
                      className="w-full h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[12px] font-semibold text-[#26201C] mb-1">
                      接口地址 (Base URL)
                    </label>
                    <input
                      type="text"
                      value={providerForm.baseUrl}
                      onChange={(e) =>
                        setProviderForm((prev) =>
                          prev ? { ...prev, baseUrl: e.target.value } : prev,
                        )
                      }
                      placeholder="https://api.openai.com/v1"
                      className="w-full h-[36px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[12px] font-semibold text-[#26201C] mb-1">
                    API Key
                    {providerForm.hasExistingKey ? (
                      <span className="ml-2 text-[11px] font-normal text-emerald-700">
                        已加密保存 ({providerForm.keyPreview}) · 留空则保持不变
                      </span>
                    ) : (
                      <span className="ml-2 text-[11px] font-normal text-[#786B61]">
                        本地 Ollama 可留空
                      </span>
                    )}
                  </label>
                  <div className="relative">
                    <input
                      type={showProviderKey ? 'text' : 'password'}
                      value={providerForm.apiKey}
                      onChange={(e) =>
                        setProviderForm((prev) =>
                          prev ? { ...prev, apiKey: e.target.value } : prev,
                        )
                      }
                      placeholder={
                        providerForm.hasExistingKey
                          ? '留空则沿用已加密密钥，填写新值将安全覆盖'
                          : 'sk-...'
                      }
                      className="w-full h-[38px] pl-3 pr-10 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12.5px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowProviderKey((v) => !v)}
                      aria-label={showProviderKey ? '隐藏密钥' : '显示密钥'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-[#786B61] hover:text-[#26201C] flex items-center justify-center cursor-pointer"
                    >
                      {showProviderKey ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                </div>

                {/* 可折叠高级参数 */}
                <div className="pt-1 border-t border-[#26201C]/8">
                  <button
                    type="button"
                    onClick={() => setShowAdvancedParams((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#786B61] hover:text-[#26201C] cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>
                      {showAdvancedParams
                        ? '收起高级参数'
                        : '高级参数（温度 / 并发 / 思考模型选项）'}
                    </span>
                  </button>

                  {showAdvancedParams ? (
                    <div className="mt-3 space-y-3">
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-[#574D46] mb-1">
                            创意温度 (Temperature · 0~2)
                          </label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            value={providerForm.temperature}
                            onChange={(e) =>
                              setProviderForm((prev) =>
                                prev ? { ...prev, temperature: e.target.value } : prev,
                              )
                            }
                            className="w-full h-[34px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium text-[#574D46] mb-1">
                            同时发言并发数 (1~12)
                          </label>
                          <input
                            type="number"
                            step="1"
                            min="1"
                            max="12"
                            value={providerForm.concurrencyLimit}
                            onChange={(e) =>
                              setProviderForm((prev) =>
                                prev
                                  ? { ...prev, concurrencyLimit: e.target.value }
                                  : prev,
                              )
                            }
                            className="w-full h-[34px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                          />
                        </div>
                      </div>
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <LiquidSwitch
                          checked={providerForm.isReasoning}
                          onChange={(checked) =>
                            setProviderForm((prev) =>
                              prev ? { ...prev, isReasoning: checked } : prev,
                            )
                          }
                          label="深度思考模型"
                          description="如 R1 / o3 / 2.5 Pro"
                        />
                        <LiquidSwitch
                          checked={providerForm.stripThinkTags}
                          onChange={(checked) =>
                            setProviderForm((prev) =>
                              prev ? { ...prev, stripThinkTags: checked } : prev,
                            )
                          }
                          label="自动隐藏内心思考过程"
                          description="保持聊天干净自然"
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              </div>

              {/* 底部保存与测试 */}
              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={savingProvider}
                  onClick={() => setProviderForm(null)}
                  className="h-[36px] px-4 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12.5px] font-medium text-[#574D46] cursor-pointer"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={savingProvider}
                  onClick={() => void handleSaveProvider(false)}
                  className="h-[36px] px-4 rounded-xl bg-[#FFFDF9] hover:bg-amber-50 border border-[#26201C]/15 text-[12.5px] font-semibold text-[#26201C] disabled:opacity-60 cursor-pointer"
                >
                  仅保存
                </button>
                <button
                  type="button"
                  disabled={savingProvider}
                  onClick={() => void handleSaveProvider(true)}
                  className="tactile-btn h-[36px] px-5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12.5px] font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  {savingProvider ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Zap className="w-3.5 h-3.5" />
                  )}
                  <span>保存并测试连通</span>
                </button>
              </div>
            </div>
          ) : /* ================ Tab 1：小人团队一览 ================ */
          activeTab === 'team' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {roles.map((role) => {
                const bound =
                  role.defaultProvider ??
                  (role.defaultProviderId
                    ? providerMap.get(role.defaultProviderId) ?? null
                    : null);
                const isPrivate = bound?.scope === 'role_private';
                const typeBadge =
                  ROLE_TYPE_WARM_LABEL[role.roleType] ??
                  ROLE_TYPE_WARM_LABEL.specialist;
                const cleanBio = stripPlainPrompt(role.systemPrompt);
                const isSwitching = switchingRoleId === role.id;

                return (
                  <div
                    key={role.id}
                    className="group rounded-2xl bg-[#FFFDF9] border border-[#26201C]/9 hover:border-amber-400/55 p-4 flex flex-col justify-between gap-3 transition-all shadow-[0_4px_16px_rgba(38,32,28,0.04)]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          <CharacterAvatarBadge
                            appearance={resolveCharacterAppearance(
                              role.id,
                              role.avatar,
                              role.roleType,
                            )}
                            size={50}
                          />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[14px] font-bold text-[#26201C] truncate">
                                {role.name}
                              </span>
                              <span
                                className={`text-[10px] font-medium px-1.5 py-0.5 rounded-full border ${typeBadge.cls}`}
                              >
                                {typeBadge.label}
                              </span>
                            </div>
                            <p className="text-[11.5px] text-[#786B61] truncate mt-0.5">
                              {role.tagline || '工作室常驻创意伙伴'}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => openEditRole(role)}
                            title="编辑人设与形象"
                            className="w-7 h-7 rounded-lg text-[#786B61] hover:text-[#26201C] hover:bg-[#F5EFE6] flex items-center justify-center transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          {!role.isPreset ? (
                            <button
                              type="button"
                              onClick={() => setDeleteRoleTarget(role)}
                              title="移除这位小人"
                              className="w-7 h-7 rounded-lg text-[#A3968C] hover:text-rose-600 hover:bg-rose-50 flex items-center justify-center transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </div>
                      </div>

                      {cleanBio ? (
                        <p className="mt-2.5 text-[11.5px] leading-relaxed text-[#574D46] line-clamp-2">
                          {cleanBio}
                        </p>
                      ) : null}
                    </div>

                    {/* 底部：原地快捷换模型 */}
                    <div className="pt-2.5 border-t border-[#26201C]/7 flex items-center justify-between gap-2">
                      <span className="text-[11px] text-[#786B61] inline-flex items-center gap-1 shrink-0">
                        <Cpu className="w-3 h-3 text-amber-600" />
                        <span>大脑</span>
                      </span>

                      {isPrivate && bound ? (
                        <button
                          type="button"
                          onClick={() => openEditRole(role)}
                          className="h-[28px] px-2.5 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200/80 text-[11px] font-medium text-amber-800 inline-flex items-center gap-1.5 truncate max-w-[230px] cursor-pointer"
                          title={`独立私有 API：${bound.modelName}`}
                        >
                          <KeyRound className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            私有 · {formatCompactModelName(bound.modelName)}
                          </span>
                        </button>
                      ) : (
                        <div className="flex-1 max-w-[240px] flex items-center justify-end gap-1.5">
                          {isSwitching ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-600 shrink-0" />
                          ) : null}
                          <OpticalSelect<string>
                            size="xs"
                            align="right"
                            value={role.defaultProviderId || defaultGlobalProviderId}
                            options={globalProviderOptions}
                            onChange={(val) =>
                              void handleQuickSwitchRoleProvider(role, val)
                            }
                            disabled={isSwitching || globalProviderOptions.length === 0}
                            className="w-full"
                            ariaLabel={`切换 ${role.name} 的默认模型`}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* ================ Tab 2：模型与 API 密钥一览 ================ */
            <div className="space-y-4">
              {/* 主流厂商一键快速接入 */}
              <div className="rounded-2xl bg-[#FFFDF9] border border-[#26201C]/8 p-3.5">
                <div className="flex items-center justify-between gap-2 mb-2.5 flex-wrap">
                  <div className="text-[12px] font-semibold text-[#26201C] inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>10 秒接入常用大模型</span>
                  </div>
                  <span className="text-[11px] text-[#786B61]">
                    点一下自动填好接口地址，粘上 API Key 即可开聊
                  </span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2">
                  {VENDOR_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => openCreateProvider(preset)}
                      className="tactile-btn rounded-xl px-2.5 py-2 bg-[#FAF7F2] hover:bg-amber-50/90 border border-[#26201C]/8 hover:border-amber-300/80 text-left transition-all cursor-pointer"
                    >
                      <div className="text-[12px] font-semibold text-[#26201C] truncate">
                        {preset.label}
                      </div>
                      <div className="text-[10px] text-[#786B61] truncate mt-0.5">
                        {preset.hint}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* 已配置模型列表 */}
              <div className="space-y-2.5">
                {globalProviders.map((prov) => {
                  const isDemo = prov.providerType === 'demo_simulator';
                  const probe = probeMap[prov.id];
                  const isProbing = probingId === prov.id;
                  const usedBy = providerUsageCounts.get(prov.id) ?? 0;

                  return (
                    <div
                      key={prov.id}
                      className="rounded-2xl bg-[#FFFDF9] border border-[#26201C]/9 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-[0_2px_10px_rgba(38,32,28,0.03)]"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-[13.5px] font-bold text-[#26201C]">
                            {prov.name}
                          </span>
                          <span className="font-mono text-[11px] px-2 py-0.5 rounded-full bg-[#F5EFE6] text-[#574D46]">
                            {prov.modelName}
                          </span>
                          {isDemo ? (
                            <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/70">
                              免 Key 开箱可用
                            </span>
                          ) : prov.hasApiKey ? (
                            <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/70 inline-flex items-center gap-1">
                              <ShieldCheck className="w-3 h-3" />
                              <span>已加密 {prov.keyPreview}</span>
                            </span>
                          ) : (
                            <span className="text-[10.5px] font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/70">
                              未填密钥
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-3 text-[11px] text-[#786B61] flex-wrap">
                          {!isDemo ? (
                            <span className="font-mono truncate max-w-[280px]">
                              {prov.baseUrl}
                            </span>
                          ) : (
                            <span>内置创意团队演示模式，不消耗真实 API 额度</span>
                          )}
                          {usedBy > 0 ? (
                            <span className="text-amber-700 font-medium">
                              · {usedBy} 位伙伴使用中
                            </span>
                          ) : null}
                        </div>

                        {probe ? (
                          <div
                            className={`inline-flex items-center gap-1.5 text-[11px] font-medium pt-0.5 ${
                              probe.ok ? 'text-emerald-700' : 'text-rose-600'
                            }`}
                          >
                            {probe.ok ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span>
                              {probe.ok
                                ? `连通正常 · ${formatLatency(probe.latencyMs)}`
                                : probe.errorMessage || '连接失败，请核对配置'}
                            </span>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={isProbing}
                          onClick={() => void runProbe(prov.id, prov.name)}
                          className="tactile-btn h-[30px] px-3 rounded-xl bg-[#FAF7F2] hover:bg-amber-50 border border-[#26201C]/10 hover:border-amber-300 text-[11.5px] font-medium text-[#26201C] inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                        >
                          {isProbing ? (
                            <Loader2 className="w-3 h-3 animate-spin text-amber-600" />
                          ) : (
                            <Zap className="w-3 h-3 text-amber-600" />
                          )}
                          <span>测试连通</span>
                        </button>
                        {!isDemo ? (
                          <>
                            <button
                              type="button"
                              onClick={() => openEditProvider(prov)}
                              title="编辑模型配置"
                              className="w-[30px] h-[30px] rounded-xl bg-[#FAF7F2] hover:bg-[#F5EFE6] border border-[#26201C]/10 text-[#574D46] hover:text-[#26201C] flex items-center justify-center cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteProviderTarget(prov)}
                              title="删除模型"
                              className="w-[30px] h-[30px] rounded-xl bg-[#FAF7F2] hover:bg-rose-50 border border-[#26201C]/10 text-[#786B61] hover:text-rose-600 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </DraggableWindow>

      {/* 删除小人确认弹窗 */}
      <ConfirmDialog
        id="confirm-delete-role"
        open={Boolean(deleteRoleTarget)}
        title={`移除「${deleteRoleTarget?.name ?? ''}」？`}
        description="移除后这位伙伴将离开工作室，历史讨论记录仍会完整保留。"
        confirmLabel="确认移除"
        danger
        busy={deleting}
        onConfirm={handleConfirmDeleteRole}
        onCancel={() => setDeleteRoleTarget(null)}
      />

      {/* 删除模型确认弹窗 */}
      <ConfirmDialog
        id="confirm-delete-provider"
        open={Boolean(deleteProviderTarget)}
        title={`删除模型「${deleteProviderTarget?.name ?? ''}」？`}
        description="正在使用该模型的小人会自动回退到默认可用引擎，且加密密钥会被彻底清除。"
        confirmLabel="确认删除"
        danger
        busy={deleting}
        onConfirm={handleConfirmDeleteProvider}
        onCancel={() => setDeleteProviderTarget(null)}
      />
    </>
  );
}
