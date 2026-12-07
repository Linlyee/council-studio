import { useState } from 'react';
import {
  AtSign,
  Check,
  ChevronDown,
  Cpu,
  Filter,
  Loader2,
  PlusCircle,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import {
  REACTION_META,
  type ModelProviderDTO,
  type OfficeActorActivity,
  type OfficeActorState,
  type ProviderType,
  type ReactionKind,
  type RoleDTO,
  type RoomParticipantDTO,
} from '@shared/types';
import { DraggableWindow } from '../windowing';
import {
  CharacterAvatarBadge,
  resolveCharacterAppearance,
} from '../office';
import './floating-optics.css';

export interface ActorInspectorPopoverProps {
  /** 可选显隐开关（默认 true，兼容条件挂载与常驻渲染两种用法） */
  open?: boolean;
  /** 可选点击锚点屏幕坐标（客户端视口 px），弹出时自动避让边缘贴近所点小人 */
  anchorPoint?: { x: number; y: number } | null;
  role: RoleDTO;
  participant?: RoomParticipantDTO | null;
  actorState?: OfficeActorState | null;
  providers: ModelProviderDTO[];
  switchingProvider: boolean;
  isFiltered: boolean;
  onSelectProvider: (overrideProviderId: string | null) => void;
  onMention: () => void;
  onAssignTask: () => void;
  onToggleFilter: () => void;
  onSendReaction: (kind: ReactionKind) => void;
  onClose: () => void;
}

const QUICK_REACTIONS: ReactionKind[] = ['fire', 'adopt', 'doubt', 'coffee'];

const PROVIDER_SHORT_TAG: Record<ProviderType, string> = {
  demo_simulator: 'Demo',
  openai_compatible: 'OpenAI',
  anthropic: 'Claude',
  gemini: 'Gemini',
};

function getActivityMeta(activity?: OfficeActorActivity): {
  label: string;
  dotClass: string;
  badgeClass: string;
} {
  switch (activity) {
    case 'thinking':
      return {
        label: '深度思考中',
        dotClass: 'bg-sky-500 animate-pulse',
        badgeClass: 'bg-sky-50 text-sky-700 border-sky-200/80',
      };
    case 'speaking':
      return {
        label: '正在圆桌发言',
        dotClass: 'bg-blue-600 animate-pulse',
        badgeClass: 'bg-blue-50 text-blue-700 border-blue-200/80',
      };
    case 'presenting':
      return {
        label: '白板全景提案',
        dotClass: 'bg-indigo-600 animate-pulse',
        badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/80',
      };
    case 'writing_board':
      return {
        label: '更新中央白板',
        dotClass: 'bg-emerald-500 animate-pulse',
        badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
      };
    case 'coordinating':
      return {
        label: '咖啡角内部协调',
        dotClass: 'bg-violet-500 animate-pulse',
        badgeClass: 'bg-violet-50 text-violet-700 border-violet-200/80',
      };
    case 'responding':
      return {
        label: '聆听回应中',
        dotClass: 'bg-teal-500',
        badgeClass: 'bg-teal-50 text-teal-700 border-teal-200/80',
      };
    default:
      return {
        label: '在席待命',
        dotClass: 'bg-slate-400',
        badgeClass: 'bg-slate-100/90 text-slate-600 border-slate-200/80',
      };
  }
}

/**
 * 点击 3D 职场小人弹出的可拖拽光学检视浮窗 (Stage V5)
 *
 * - 基于统一 DraggableWindow 引擎：支持按 anchorPoint 贴近所点小人身旁智能弹出，
 *   按住头栏即可自由拖到任意位置，点击置顶，告别写死右上角撞脸；
 * - 内置零原生 select 的自定义光学模型热切换器、快捷指挥 3 键与 4 枚快捷 Reaction 微按钮。
 */
export function ActorInspectorPopover({
  open = true,
  anchorPoint,
  role,
  participant,
  actorState,
  providers,
  switchingProvider,
  isFiltered,
  onSelectProvider,
  onMention,
  onAssignTask,
  onToggleFilter,
  onSendReaction,
  onClose,
}: ActorInspectorPopoverProps) {
  const [modelMenuOpen, setModelMenuOpen] = useState(false);

  const appearance = resolveCharacterAppearance(role.id, role.avatar, role.roleType);
  const activityMeta = getActivityMeta(actorState?.activity);

  const defaultProvider =
    role.defaultProvider ??
    providers.find((p) => p.id === role.defaultProviderId) ??
    null;

  const isOverridden = Boolean(participant?.overrideProviderId);
  const effectiveProvider =
    participant?.effectiveProvider ??
    (participant?.overrideProviderId
      ? providers.find((p) => p.id === participant.overrideProviderId) ?? null
      : null) ??
    defaultProvider;

  const effectiveModelLabel =
    effectiveProvider?.modelName ||
    actorState?.modelName ||
    '内置演示引擎';

  const effectiveProviderName =
    effectiveProvider?.name || effectiveModelLabel;

  const selectableProviders = providers.filter(
    (p) =>
      p.scope === 'global' ||
      p.id === role.defaultProviderId ||
      p.id === participant?.overrideProviderId,
  );

  return (
    <DraggableWindow
      id={`actor-inspector-${role.id}`}
      open={open}
      onClose={onClose}
      defaultPosition={anchorPoint ?? 'center'}
      defaultSize={{ width: 296 }}
      minSize={{ width: 276, height: 220 }}
      resizable={false}
      backdrop="none"
      tone="glass"
      icon={
        <CharacterAvatarBadge
          appearance={appearance}
          size={34}
          ringColor={appearance.accentColor}
        />
      }
      title={role.name}
      subtitle={role.tagline || '合伙人成员'}
      bodyClassName="p-3 select-none"
    >
      {/* 1. 实时状态胶囊 */}
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1.5 px-2 py-[2px] rounded-full text-[10px] font-semibold border ${activityMeta.badgeClass}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${activityMeta.dotClass}`} />
          <span>{activityMeta.label}</span>
        </span>
        <span className="text-[10px] text-slate-400">可拖动标题栏移位</span>
      </div>

      {/* 2. 核心亮点：房间临时热切换大模型（零原生 select） */}
      <div className="mt-2.5 pt-2.5 border-t border-slate-900/8">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[10.5px] font-semibold text-slate-500 flex items-center gap-1">
            <Cpu className="w-3 h-3 text-slate-400" />
            <span>当前驱动模型</span>
          </span>
          <span
            className={`px-1.5 py-[1px] rounded text-[9.5px] font-semibold border ${
              isOverridden
                ? 'bg-sky-50 text-sky-700 border-sky-200/90'
                : 'bg-slate-100 text-slate-500 border-slate-200/80'
            }`}
          >
            {isOverridden ? '房间临时覆盖' : '角色默认'}
          </span>
        </div>

        <button
          type="button"
          disabled={switchingProvider}
          onClick={() => setModelMenuOpen((prev) => !prev)}
          className={`w-full px-2.5 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
            modelMenuOpen
              ? 'bg-white border-blue-400/80 ring-2 ring-blue-500/12'
              : 'bg-white/85 hover:bg-white border-slate-900/10 hover:border-slate-900/20'
          } ${switchingProvider ? 'opacity-70 cursor-wait' : ''}`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-slate-800 truncate leading-tight">
              {effectiveProviderName}
            </div>
            <div className="font-mono text-[10px] text-slate-500 truncate mt-0.5 leading-tight">
              {effectiveModelLabel}
            </div>
          </div>
          {switchingProvider ? (
            <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />
          ) : (
            <ChevronDown
              className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
                modelMenuOpen ? 'rotate-180 text-blue-600' : ''
              }`}
            />
          )}
        </button>

        {/* 自定义光学模型下拉列表 */}
        {modelMenuOpen && (
          <div className="mt-1.5 rounded-xl bg-white/96 border border-slate-900/10 shadow-lg p-1 max-h-[192px] overflow-y-auto space-y-0.5 optical-popover-in">
            {isOverridden && (
              <button
                type="button"
                disabled={switchingProvider}
                onClick={() => {
                  setModelMenuOpen(false);
                  onSelectProvider(null);
                }}
                className="w-full px-2 py-1.5 rounded-lg text-left text-[11px] font-medium text-blue-700 hover:bg-blue-50 flex items-center justify-between gap-2 transition-colors cursor-pointer border-b border-slate-100 mb-0.5 pb-1.5"
              >
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <RotateCcw className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    恢复角色默认
                    {defaultProvider ? ` (${defaultProvider.modelName})` : ''}
                  </span>
                </span>
              </button>
            )}

            {selectableProviders.length === 0 ? (
              <div className="px-2.5 py-3 text-center text-[11px] text-slate-400">
                暂无可切换模型，请先在 API Hub 添加
              </div>
            ) : (
              selectableProviders.map((provider) => {
                const isSelected = effectiveProvider?.id === provider.id;
                const protoTag =
                  PROVIDER_SHORT_TAG[provider.providerType] || provider.providerType;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    disabled={switchingProvider}
                    onClick={() => {
                      setModelMenuOpen(false);
                      const nextId =
                        provider.id === role.defaultProviderId ? null : provider.id;
                      onSelectProvider(nextId);
                    }}
                    className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-blue-50/95 text-blue-900'
                        : 'hover:bg-slate-100/80 text-slate-700'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[11.5px] font-semibold truncate">
                          {provider.name}
                        </span>
                        <span className="px-1 py-[1px] rounded bg-slate-900/6 text-[9px] font-mono text-slate-500 shrink-0">
                          {protoTag}
                        </span>
                        {provider.capabilities?.isReasoning && (
                          <span className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded bg-indigo-50 text-indigo-600 text-[9px] font-medium shrink-0">
                            <Sparkles className="w-2.5 h-2.5" />
                            推理
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-slate-500 truncate mt-0.5">
                        {provider.modelName}
                      </div>
                    </div>
                    {isSelected && (
                      <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 3. 快捷指挥 3 键 */}
      <div className="mt-2.5 grid grid-cols-2 gap-1.5">
        <button
          type="button"
          onClick={onMention}
          className="h-[32px] px-2.5 rounded-xl bg-slate-900 hover:bg-blue-600 text-white text-[11.5px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] cursor-pointer"
        >
          <AtSign className="w-3.5 h-3.5" />
          <span>@他 插话</span>
        </button>

        <button
          type="button"
          onClick={onAssignTask}
          className="h-[32px] px-2.5 rounded-xl bg-white/90 hover:bg-blue-50 text-slate-800 hover:text-blue-700 border border-slate-900/10 hover:border-blue-300 text-[11.5px] font-semibold inline-flex items-center justify-center gap-1 transition-all active:scale-[0.97] cursor-pointer"
        >
          <PlusCircle className="w-3.5 h-3.5" />
          <span>派自定义任务</span>
        </button>

        <button
          type="button"
          onClick={onToggleFilter}
          className={`col-span-2 h-[30px] px-2.5 rounded-xl border text-[11.5px] font-medium inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] cursor-pointer ${
            isFiltered
              ? 'bg-blue-50 text-blue-700 border-blue-300/90'
              : 'bg-white/75 hover:bg-white text-slate-600 hover:text-slate-900 border-slate-900/8'
          }`}
        >
          <Filter className="w-3.5 h-3.5" />
          <span>{isFiltered ? '取消仅看他的发言' : '只看他的发言'}</span>
        </button>
      </div>

      {/* 4. 快捷 Reaction 微按钮栏 */}
      <div className="mt-2.5 pt-2 border-t border-slate-900/8 flex items-center justify-between gap-1.5">
        <span className="text-[10px] font-medium text-slate-400 shrink-0">
          互动信号
        </span>
        <div className="flex items-center gap-1">
          {QUICK_REACTIONS.map((kind) => {
            const meta = REACTION_META[kind];
            return (
              <button
                key={kind}
                type="button"
                title={`对 ${role.name} 发送：${meta.label}`}
                onClick={() => onSendReaction(kind)}
                className="h-[26px] px-2 rounded-full bg-white/85 hover:bg-white border border-slate-900/8 hover:border-slate-900/20 text-[12.5px] inline-flex items-center justify-center transition-all hover:-translate-y-0.5 active:scale-95 cursor-pointer shadow-2xs"
              >
                <span className="leading-none">{meta.emoji}</span>
              </button>
            );
          })}
        </div>
      </div>
    </DraggableWindow>
  );
}
