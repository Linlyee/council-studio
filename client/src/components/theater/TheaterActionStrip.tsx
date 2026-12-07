import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clapperboard,
  ExternalLink,
  MessageSquare,
  Presentation,
  SmilePlus,
  Square,
  CheckSquare,
} from 'lucide-react';
import {
  REACTION_META,
  type ReactionKind,
  type RoleDTO,
  type RoomParticipantDTO,
} from '@shared/types';
import {
  CharacterAvatarBadge,
  resolveCharacterAppearance,
} from '../office';
import { getShortRoleLabel } from './replayActors';
import '../floating/floating-optics.css';
import './theater.css';

export interface TheaterActionStripProps {
  participants: RoomParticipantDTO[];
  roles: RoleDTO[];
  activeRoleIds: string[];
  selectedRoleId: string | null;
  onClickParticipant: (roleId: string, anchor: { x: number; y: number }) => void;
  onSendReaction: (kind: ReactionKind) => void;
  isDemoPlaying: boolean;
  onToggleDemo: () => void;
  canToggleDemo: boolean;
  onPopoutWindow: (kind: 'chat' | 'tasks' | 'board') => void;
  openPopouts: { chat: boolean; tasks: boolean; board: boolean };
}

const REACTION_WHEEL_ORDER: ReactionKind[] = [
  'fire',
  'adopt',
  'doubt',
  'coffee',
  'focus',
  'applause',
];

const WHEEL_EXIT_MS = 160;

/**
 * 嵌入左剧场最底端的 46px 极简动作条 (TheaterActionStrip · Stage V6)
 *
 * - 彻底告别漂浮压住 3D 工作室木框的大 Dock；
 * - 左侧：在线合伙人迷你 3D 头像快选胶囊（点击直接弹出可拖拽光学检视卡，1 秒换模型或 @他）；
 * - 右侧：😊 互动 6 扇区轮盘（精准锚定正上方无遮挡）+ 🎬 演示 + ↗ 独立浮窗轻下拉。
 */
export function TheaterActionStrip({
  participants,
  roles,
  activeRoleIds,
  selectedRoleId,
  onClickParticipant,
  onSendReaction,
  isDemoPlaying,
  onToggleDemo,
  canToggleDemo,
  onPopoutWindow,
  openPopouts,
}: TheaterActionStripProps) {
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const activeSet = useMemo(() => new Set(activeRoleIds), [activeRoleIds]);

  const reactionAnchorRef = useRef<HTMLDivElement>(null);
  const popoutAnchorRef = useRef<HTMLDivElement>(null);

  const [wheelOpen, setWheelOpen] = useState(false);
  const [wheelMounted, setWheelMounted] = useState(false);
  const [wheelVisible, setWheelVisible] = useState(false);
  const [hoveredReaction, setHoveredReaction] = useState<ReactionKind | null>(null);
  const [popoutMenuOpen, setPopoutMenuOpen] = useState(false);

  // 轮盘平滑入退场
  useEffect(() => {
    if (wheelOpen) {
      setWheelMounted(true);
      const raf = window.requestAnimationFrame(() => setWheelVisible(true));
      return () => window.cancelAnimationFrame(raf);
    }
    setWheelVisible(false);
    const timer = window.setTimeout(() => {
      setWheelMounted(false);
      setHoveredReaction(null);
    }, WHEEL_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [wheelOpen]);

  // 点击外部或 Esc 收起轮盘与浮窗下拉
  useEffect(() => {
    if (!wheelOpen && !popoutMenuOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setWheelOpen(false);
        setPopoutMenuOpen(false);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        wheelOpen &&
        reactionAnchorRef.current &&
        !reactionAnchorRef.current.contains(target)
      ) {
        setWheelOpen(false);
      }
      if (
        popoutMenuOpen &&
        popoutAnchorRef.current &&
        !popoutAnchorRef.current.contains(target)
      ) {
        setPopoutMenuOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [wheelOpen, popoutMenuOpen]);

  const sortedParticipants = useMemo(
    () => [...participants].sort((a, b) => a.joinOrder - b.joinOrder),
    [participants],
  );

  const anyPopoutOpen = openPopouts.chat || openPopouts.tasks || openPopouts.board;

  return (
    <div className="relative z-30 h-[46px] px-3 bg-[#FAF8F5] border-t border-slate-900/8 flex items-center justify-between gap-2 shrink-0 select-none">
      {/* 左侧：在线合伙人迷你 3D 头像快选胶囊串 */}
      <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-x-auto theater-no-scrollbar py-1">
        {sortedParticipants.map((p) => {
          const role = p.role ?? roleMap.get(p.roleId);
          const fullName = role?.name || p.roleId;
          const shortName = getShortRoleLabel(fullName);
          const appearance = resolveCharacterAppearance(
            p.roleId,
            role?.avatar,
            role?.roleType,
          );
          const isActive = activeSet.has(p.roleId);
          const isSelected = selectedRoleId === p.roleId;
          const modelLabel =
            p.effectiveProvider?.modelName ||
            role?.defaultProvider?.modelName ||
            '默认模型';

          return (
            <button
              key={p.roleId}
              type="button"
              title={`${fullName} · ${modelLabel}（点击换模型或 @他）`}
              onClick={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                onClickParticipant(p.roleId, {
                  x: Math.round(rect.left + rect.width / 2),
                  y: Math.round(rect.top - 12),
                });
              }}
              className={`h-[30px] pl-1 pr-2.5 rounded-full border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-all active:scale-[0.96] cursor-pointer ${
                isSelected
                  ? 'bg-white border-blue-400/90 text-blue-700 shadow-xs ring-2 ring-blue-500/12'
                  : isActive
                    ? 'bg-white border-sky-300/80 text-slate-900 shadow-2xs'
                    : 'bg-white/75 hover:bg-white border-slate-900/8 hover:border-slate-900/18 text-slate-700'
              }`}
            >
              <span className="relative shrink-0">
                <CharacterAvatarBadge
                  appearance={appearance}
                  size={22}
                  ringColor={isActive ? '#0EA5E9' : undefined}
                />
                {isActive && (
                  <span className="absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-1.5 ring-white animate-pulse" />
                )}
              </span>
              <span className="text-[11.5px] font-medium leading-none">
                {shortName}
              </span>
            </button>
          );
        })}
      </div>

      {/* 右侧：互动轮盘 + 演示日常 + 独立浮窗 */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* 1. 😊 互动 6 扇区轮盘 */}
        <div ref={reactionAnchorRef} className="relative inline-flex items-center">
          {wheelMounted && (
            <div
              role="menu"
              aria-label="发送互动 Reaction"
              data-visible={wheelVisible ? 'true' : 'false'}
              className="optical-wheel-transition optical-liquid-glass absolute bottom-[calc(100%+12px)] left-1/2 z-[108] w-[196px] h-[196px] rounded-full flex items-center justify-center"
            >
              <div className="w-[74px] h-[74px] rounded-full bg-white/94 border border-slate-900/8 shadow-inner flex flex-col items-center justify-center text-center px-1.5 pointer-events-none">
                {hoveredReaction ? (
                  <>
                    <span className="text-[18px] leading-none">
                      {REACTION_META[hoveredReaction].emoji}
                    </span>
                    <span
                      className="mt-1 text-[10px] font-semibold leading-tight"
                      style={{ color: REACTION_META[hoveredReaction].color }}
                    >
                      {REACTION_META[hoveredReaction].label}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[10px] font-semibold text-slate-700 leading-tight">
                      互动信号
                    </span>
                    <span className="text-[9px] text-slate-400 mt-0.5 leading-tight">
                      点击发射
                    </span>
                  </>
                )}
              </div>

              {REACTION_WHEEL_ORDER.map((kind, idx) => {
                const meta = REACTION_META[kind];
                const angleDeg = -90 + idx * 60;
                const rad = (angleDeg * Math.PI) / 180;
                const isHovered = hoveredReaction === kind;
                const radius = isHovered ? 73 : 68;
                const cx = Math.cos(rad) * radius;
                const cy = Math.sin(rad) * radius;

                return (
                  <button
                    key={kind}
                    type="button"
                    role="menuitem"
                    title={`${meta.label} (${meta.enLabel})`}
                    onMouseEnter={() => setHoveredReaction(kind)}
                    onMouseLeave={() => setHoveredReaction(null)}
                    onClick={() => {
                      onSendReaction(kind);
                      setWheelOpen(false);
                    }}
                    style={{
                      transform: `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0) scale(${
                        isHovered ? 1.15 : 1
                      })`,
                      borderColor: isHovered
                        ? `${meta.color}88`
                        : 'rgba(15, 23, 42, 0.08)',
                      boxShadow: isHovered
                        ? `0 6px 16px -4px ${meta.color}44, inset 0 1px 0 rgba(255,255,255,0.95)`
                        : '0 2px 6px rgba(15, 23, 42, 0.07), inset 0 1px 0 rgba(255,255,255,0.9)',
                    }}
                    className="absolute w-[42px] h-[42px] rounded-full bg-white/95 border flex items-center justify-center text-[18px] transition-all duration-150 active:scale-95 cursor-pointer"
                  >
                    <span className="leading-none">{meta.emoji}</span>
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setPopoutMenuOpen(false);
              setWheelOpen((prev) => !prev);
            }}
            className={`h-[30px] px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.96] cursor-pointer ${
              wheelOpen
                ? 'bg-blue-50 text-blue-700 border-blue-300/90'
                : 'bg-white/85 hover:bg-white text-slate-700 hover:text-slate-950 border-slate-900/10'
            }`}
          >
            <SmilePlus className="w-3.5 h-3.5 shrink-0" />
            <span>互动</span>
          </button>
        </div>

        {/* 2. 🎬 演示办公室日常 */}
        {canToggleDemo && (
          <button
            type="button"
            onClick={onToggleDemo}
            className={`h-[30px] px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-all active:scale-[0.96] cursor-pointer ${
              isDemoPlaying
                ? 'bg-emerald-50 text-emerald-700 border-emerald-300/90'
                : 'bg-white/85 hover:bg-white text-slate-700 hover:text-slate-950 border-slate-900/10'
            }`}
          >
            {isDemoPlaying ? (
              <>
                <Square className="w-3 h-3 fill-current shrink-0" />
                <span>停止</span>
              </>
            ) : (
              <>
                <Clapperboard className="w-3.5 h-3.5 shrink-0" />
                <span>演示</span>
              </>
            )}
          </button>
        )}

        {/* 3. ↗ 独立浮窗轻下拉 */}
        <div ref={popoutAnchorRef} className="relative inline-flex items-center">
          {popoutMenuOpen && (
            <div
              role="menu"
              aria-label="弹出独立可拖拽浮窗"
              className="optical-liquid-glass optical-popover-in absolute bottom-[calc(100%+8px)] right-0 z-50 w-[166px] rounded-xl p-1.5 space-y-0.5"
            >
              <div className="px-2 py-1 text-[10px] font-semibold text-slate-400">
                按需弹为可拖浮窗
              </div>
              <PopoutMenuItem
                label="独立讨论窗"
                active={openPopouts.chat}
                icon={<MessageSquare className="w-3.5 h-3.5" />}
                onClick={() => {
                  onPopoutWindow('chat');
                  setPopoutMenuOpen(false);
                }}
              />
              <PopoutMenuItem
                label="独立任务窗"
                active={openPopouts.tasks}
                icon={<CheckSquare className="w-3.5 h-3.5" />}
                onClick={() => {
                  onPopoutWindow('tasks');
                  setPopoutMenuOpen(false);
                }}
              />
              <PopoutMenuItem
                label="独立白板交付窗"
                active={openPopouts.board}
                icon={<Presentation className="w-3.5 h-3.5" />}
                onClick={() => {
                  onPopoutWindow('board');
                  setPopoutMenuOpen(false);
                }}
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              setWheelOpen(false);
              setPopoutMenuOpen((prev) => !prev);
            }}
            title="将讨论、任务或白板弹为独立可拖拽窗口"
            className={`relative h-[30px] px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-all active:scale-[0.96] cursor-pointer ${
              popoutMenuOpen || anyPopoutOpen
                ? 'bg-blue-50 text-blue-700 border-blue-300/90'
                : 'bg-white/85 hover:bg-white text-slate-600 hover:text-slate-950 border-slate-900/10'
            }`}
          >
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span>浮窗</span>
            {anyPopoutOpen && (
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 shrink-0" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

function PopoutMenuItem({
  label,
  active,
  icon,
  onClick,
}: {
  label: string;
  active: boolean;
  icon: React.ReactNode;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={`w-full px-2 py-1.5 rounded-lg text-left text-[11.5px] font-medium flex items-center justify-between gap-2 transition-colors cursor-pointer ${
        active
          ? 'bg-blue-50 text-blue-700 font-semibold'
          : 'text-slate-700 hover:bg-slate-900/5'
      }`}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {icon}
        <span className="truncate">{label}</span>
      </span>
      {active && <Check className="w-3.5 h-3.5 text-blue-600 shrink-0" />}
    </button>
  );
}
