import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Loader2,
  MessageCircle,
  RotateCcw,
  Send,
  Sparkles,
  Wrench,
} from 'lucide-react';
import type {
  ModelProviderDTO,
  ProviderType,
  RoleDTO,
  RoomParticipantDTO,
} from '@shared/types';
import { DraggableWindow } from '../windowing';
import { resolveCharacterAppearance } from './CharacterCatalog';
import { CharacterAvatarBadge } from './CharacterAvatarBadge';

export interface ActorQuickCardProps {
  open: boolean;
  anchorPoint: { x: number; y: number } | null;
  role: RoleDTO;
  participant?: RoomParticipantDTO | null;
  providers: ModelProviderDTO[];
  statusText: string;
  switchingModel: boolean;
  onSwitchModel: (providerId: string | null) => Promise<void> | void;
  onMention: (shortName: string) => void;
  onAssignTask: (title: string) => Promise<void> | void;
  onClose: () => void;
}

const PROVIDER_BADGE: Record<ProviderType, string> = {
  demo_simulator: '演示',
  openai_compatible: 'OpenAI',
  anthropic: 'Claude',
  gemini: 'Gemini',
};

function getShortName(fullName: string): string {
  const part = fullName.split(/[·\-—(（]/)[0]?.trim();
  return part && part.length <= 8 ? part : fullName.slice(0, 8);
}

/**
 * 温暖奶油玻璃风格小人名片 (ActorQuickCard · Warm 3D Living Studio)
 *
 * - 单击任意 3D 小人就近弹出，按标题栏可随意拖走；
 * - 零工程黑话、零原生 select：清晰换模型 + 「跟他聊」 + 「给他派个小活」（原地一句回车派发）。
 */
export function ActorQuickCard({
  open,
  anchorPoint,
  role,
  participant,
  providers,
  statusText,
  switchingModel,
  onSwitchModel,
  onMention,
  onAssignTask,
  onClose,
}: ActorQuickCardProps) {
  const [modelOpen, setModelOpen] = useState(false);
  const [taskMode, setTaskMode] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [submittingTask, setSubmittingTask] = useState(false);

  const appearance = resolveCharacterAppearance(role.id, role.avatar, role.roleType);
  const shortName = getShortName(role.name);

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

  const selectableProviders = providers.filter(
    (p) =>
      p.scope === 'global' ||
      p.id === role.defaultProviderId ||
      p.id === participant?.overrideProviderId,
  );

  const handleSubmitTask = async () => {
    const clean = taskTitle.trim();
    if (!clean || submittingTask) return;
    setSubmittingTask(true);
    try {
      await onAssignTask(clean);
      setTaskTitle('');
      setTaskMode(false);
      onClose();
    } finally {
      setSubmittingTask(false);
    }
  };

  return (
    <DraggableWindow
      id={`actor-quick-card-${role.id}`}
      open={open}
      onClose={onClose}
      defaultPosition={anchorPoint ?? 'center'}
      defaultSize={{ width: 296 }}
      minSize={{ width: 276, height: 200 }}
      resizable={false}
      backdrop="none"
      tone="glass"
      icon={
        <CharacterAvatarBadge
          appearance={appearance}
          size={40}
          ringColor={appearance.accentColor}
        />
      }
      title={shortName}
      subtitle={role.tagline || appearance.label}
      bodyClassName="p-3.5 select-none"
    >
      {/* 当前可爱状态条 */}
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#786B61]">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-500/90 shrink-0" />
          <span className="font-medium text-[#3A3028]">{statusText}</span>
        </span>
        <span className="text-[10px] text-[#9E8F83]">按住小人可拎起挪位</span>
      </div>

      {/* 一键切换绑定的大模型（暖白自定义下拉，零原生 select） */}
      <div className="mt-3 pt-3 border-t border-[#3A3028]/8">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-[11px] font-medium text-[#786B61]">
            当前使用的模型
          </span>
          <span className="text-[10px] text-[#9E8F83]">
            {isOverridden ? '本话题临时换用' : '默认模型'}
          </span>
        </div>

        <button
          type="button"
          disabled={switchingModel}
          onClick={() => setModelOpen((prev) => !prev)}
          className={`w-full px-3 py-2 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer ${
            modelOpen
              ? 'bg-[#FFFDF9] border-amber-400/80 ring-2 ring-amber-400/15'
              : 'bg-[#FFFDF9]/85 hover:bg-[#FFFDF9] border-[#3A3028]/10 hover:border-[#3A3028]/20'
          } ${switchingModel ? 'opacity-70 cursor-wait' : ''}`}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[12px] font-semibold text-[#26201C] truncate leading-tight">
              {effectiveProvider?.name || '内置演示模式'}
            </div>
            <div className="font-mono text-[10px] text-[#8C7E72] truncate mt-0.5 leading-tight">
              {effectiveProvider?.modelName || 'demo-v1'}
            </div>
          </div>
          {switchingModel ? (
            <Loader2 className="w-3.5 h-3.5 text-amber-600 animate-spin shrink-0" />
          ) : (
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#8C7E72] shrink-0 transition-transform duration-150 ${
                modelOpen ? 'rotate-180 text-amber-600' : ''
              }`}
            />
          )}
        </button>

        {modelOpen && (
          <div className="mt-1.5 rounded-xl bg-[#FFFDF9] border border-[#3A3028]/10 shadow-lg p-1 max-h-[184px] overflow-y-auto space-y-0.5">
            {isOverridden && (
              <button
                type="button"
                disabled={switchingModel}
                onClick={() => {
                  setModelOpen(false);
                  void onSwitchModel(null);
                }}
                className="w-full px-2.5 py-1.5 rounded-lg text-left text-[11px] font-medium text-amber-700 hover:bg-amber-50 flex items-center gap-1.5 transition-colors cursor-pointer border-b border-[#3A3028]/8 mb-0.5 pb-1.5"
              >
                <RotateCcw className="w-3 h-3 shrink-0" />
                <span className="truncate">
                  恢复默认模型
                  {defaultProvider ? `（${defaultProvider.name}）` : ''}
                </span>
              </button>
            )}

            {selectableProviders.length === 0 ? (
              <div className="px-2.5 py-3 text-center text-[11px] text-[#9E8F83]">
                暂无其他模型，可在右上角「团队与模型」添加
              </div>
            ) : (
              selectableProviders.map((provider) => {
                const selected = effectiveProvider?.id === provider.id;
                return (
                  <button
                    key={provider.id}
                    type="button"
                    disabled={switchingModel}
                    onClick={() => {
                      setModelOpen(false);
                      const nextId =
                        provider.id === role.defaultProviderId ? null : provider.id;
                      void onSwitchModel(nextId);
                    }}
                    className={`w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                      selected
                        ? 'bg-amber-50/90 text-[#26201C]'
                        : 'hover:bg-[#F5EFE6]/80 text-[#3A3028]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[11.5px] font-semibold truncate">
                          {provider.name}
                        </span>
                        <span className="text-[9.5px] text-[#8C7E72] shrink-0">
                          {PROVIDER_BADGE[provider.providerType]}
                        </span>
                        {provider.capabilities?.isReasoning && (
                          <Sparkles className="w-2.5 h-2.5 text-amber-600 shrink-0" />
                        )}
                      </div>
                      <div className="font-mono text-[10px] text-[#8C7E72] truncate mt-0.5">
                        {provider.modelName}
                      </div>
                    </div>
                    {selected && (
                      <Check className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>

      {/* 两个直白温暖的操作按钮 */}
      <div className="mt-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => {
            onMention(shortName);
            onClose();
          }}
          className="h-[34px] px-3 rounded-xl bg-[#26201C] hover:bg-[#3A3028] text-[#FFFDF9] text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] cursor-pointer shadow-xs"
        >
          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
          <span>跟他聊</span>
        </button>

        <button
          type="button"
          onClick={() => setTaskMode((prev) => !prev)}
          className={`h-[34px] px-3 rounded-xl border text-[12px] font-semibold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] cursor-pointer ${
            taskMode
              ? 'bg-amber-50 text-amber-800 border-amber-300/90'
              : 'bg-[#FFFDF9] hover:bg-[#F5EFE6] text-[#26201C] border-[#3A3028]/12'
          }`}
        >
          <Wrench className="w-3.5 h-3.5 shrink-0" />
          <span>派个小活</span>
        </button>
      </div>

      {/* 原地 1 行温暖派活输入框 */}
      {taskMode && (
        <div className="mt-2.5 pt-2.5 border-t border-[#3A3028]/8">
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              autoFocus
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleSubmitTask();
                }
              }}
              placeholder={`让 ${shortName} 顺手做点什么…`}
              className="flex-1 min-w-0 h-[34px] px-2.5 rounded-xl bg-[#FFFDF9] border border-[#3A3028]/14 focus:border-amber-500/80 focus:outline-none text-[12px] text-[#26201C] placeholder:text-[#A39588]"
            />
            <button
              type="button"
              disabled={!taskTitle.trim() || submittingTask}
              onClick={() => void handleSubmitTask()}
              aria-label="派发小活"
              className="w-[34px] h-[34px] rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            >
              {submittingTask ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
            </button>
          </div>
        </div>
      )}
    </DraggableWindow>
  );
}
