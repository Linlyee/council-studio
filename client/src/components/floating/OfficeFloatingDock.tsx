import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  CheckSquare,
  Clapperboard,
  MessageSquare,
  Presentation,
  Rocket,
  SmilePlus,
  Square,
} from 'lucide-react';
import { REACTION_META, type ReactionKind } from '@shared/types';
import './floating-optics.css';

export interface OfficeFloatingDockProps {
  /** 可选兼容字段（视图切换已收敛至顶栏唯一入口，保留可选防破坏既有调用） */
  stageMode?: 'compact' | 'standard' | 'sandbox' | 'split';
  onStageModeChange?: (mode: 'sandbox') => void;
  chatOpen: boolean;
  onToggleChat: () => void;
  unreadChatCount?: number;
  tasksOpen: boolean;
  onToggleTasks: () => void;
  pendingTaskCount?: number;
  boardPreviewOpen: boolean;
  onToggleBoardPreview: () => void;
  onSendReaction: (kind: ReactionKind) => void;
  isDemoPlaying: boolean;
  onToggleDemo: () => void;
  canToggleDemo: boolean;
  /** 可选兼容字段（⌘K 入口已收敛至侧栏，保留可选防破坏既有调用） */
  onOpenCommandPalette?: () => void;
  onQuickDeliver?: () => void;
  hasHandoffPack?: boolean;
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
 * macOS 风格精炼 6 键液态玻璃控制台 Dock + 精准锚定 6 扇区 Reaction 轮盘 (Stage V5)
 *
 * - 告别纯图标盲猜：核心按钮全部配备紧凑清晰短标签（讨论 / 任务 / 白板 / 互动 / 演示 / 交付）；
 * - 彻底去重：移除与左侧栏重复的 ⌘K 及与顶栏重复的分屏切换，仅留 6 个空间高频按钮；
 * - 活跃窗口对应图标正下方点亮 macOS 4px 钴蓝圆点；Reaction 轮盘精确居中锚定在「互动」正上方。
 */
export function OfficeFloatingDock({
  chatOpen,
  onToggleChat,
  unreadChatCount = 0,
  tasksOpen,
  onToggleTasks,
  pendingTaskCount = 0,
  boardPreviewOpen,
  onToggleBoardPreview,
  onSendReaction,
  isDemoPlaying,
  onToggleDemo,
  canToggleDemo,
  onQuickDeliver,
  hasHandoffPack = false,
}: OfficeFloatingDockProps) {
  const trayRef = useRef<HTMLDivElement>(null);
  const reactionAnchorRef = useRef<HTMLDivElement>(null);

  const [lens, setLens] = useState<{ x: number; width: number; visible: boolean }>({
    x: 0,
    width: 64,
    visible: false,
  });
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [wheelOpen, setWheelOpen] = useState(false);
  const [wheelMounted, setWheelMounted] = useState(false);
  const [wheelVisible, setWheelVisible] = useState(false);
  const [hoveredReaction, setHoveredReaction] = useState<ReactionKind | null>(null);

  useEffect(() => {
    if (wheelOpen) {
      setWheelMounted(true);
      const raf = window.requestAnimationFrame(() => {
        setWheelVisible(true);
      });
      return () => window.cancelAnimationFrame(raf);
    }

    setWheelVisible(false);
    const timer = window.setTimeout(() => {
      setWheelMounted(false);
      setHoveredReaction(null);
    }, WHEEL_EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [wheelOpen]);

  useEffect(() => {
    if (!wheelOpen) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setWheelOpen(false);
      }
    };

    const onPointerDown = (e: PointerEvent) => {
      if (
        reactionAnchorRef.current &&
        !reactionAnchorRef.current.contains(e.target as Node)
      ) {
        setWheelOpen(false);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [wheelOpen]);

  const moveLensTo = (key: string) => (e: ReactMouseEvent<HTMLButtonElement>) => {
    setHoveredKey(key);
    const tray = trayRef.current;
    if (!tray) return;
    const trayRect = tray.getBoundingClientRect();
    const btnRect = e.currentTarget.getBoundingClientRect();
    setLens({
      x: btnRect.left - trayRect.left,
      width: btnRect.width,
      visible: true,
    });
  };

  const hideLens = () => {
    setHoveredKey(null);
    setLens((prev) => ({ ...prev, visible: false }));
  };

  const handleDockClick = (action: () => void) => () => {
    setHoveredKey(null);
    action();
  };

  return (
    <div className="relative z-[100] inline-flex items-center justify-center select-none">
      {/* 精炼 6 键液态玻璃主工具 Dock (52px 高) */}
      <div
        ref={trayRef}
        onMouseLeave={hideLens}
        className="optical-dock-tray relative h-[52px] px-2 rounded-full inline-flex items-center gap-0.5"
      >
        {/* 滑动液态光学焦点透镜 */}
        <span
          aria-hidden="true"
          className="optical-dock-lens"
          style={{
            width: lens.width,
            transform: `translate3d(${lens.x}px, 0, 0)`,
            opacity: lens.visible ? 1 : 0,
          }}
        />

        {/* 1. 讨论 */}
        <DockActionButton
          active={chatOpen}
          hovered={!wheelOpen && hoveredKey === 'chat'}
          label="讨论"
          tooltip="打开 / 收起讨论窗"
          shortcut="⇧M"
          badgeCount={unreadChatCount}
          badgeTone="blue"
          onHover={moveLensTo('chat')}
          onLeave={() => setHoveredKey((prev) => (prev === 'chat' ? null : prev))}
          onClick={handleDockClick(onToggleChat)}
        >
          <MessageSquare className="w-[15px] h-[15px] shrink-0" />
        </DockActionButton>

        {/* 2. 任务 */}
        <DockActionButton
          active={tasksOpen}
          hovered={!wheelOpen && hoveredKey === 'tasks'}
          label="任务"
          tooltip="打开 / 收起自定义任务窗"
          shortcut="⇧T"
          badgeCount={pendingTaskCount}
          badgeTone="amber"
          onHover={moveLensTo('tasks')}
          onLeave={() => setHoveredKey((prev) => (prev === 'tasks' ? null : prev))}
          onClick={handleDockClick(onToggleTasks)}
        >
          <CheckSquare className="w-[15px] h-[15px] shrink-0" />
        </DockActionButton>

        {/* 3. 白板 */}
        <DockActionButton
          active={boardPreviewOpen}
          hovered={!wheelOpen && hoveredKey === 'board'}
          label="白板"
          tooltip="查看白板演进与方案交付"
          onHover={moveLensTo('board')}
          onLeave={() => setHoveredKey((prev) => (prev === 'board' ? null : prev))}
          onClick={handleDockClick(onToggleBoardPreview)}
        >
          <Presentation className="w-[15px] h-[15px] shrink-0" />
        </DockActionButton>

        {/* 4. 互动（独立锚点，确保 6 扇区轮盘 100% 居中于本按钮正上方） */}
        <div ref={reactionAnchorRef} className="relative inline-flex items-center">
          {wheelMounted && (
            <div
              role="menu"
              aria-label="发送互动 Reaction"
              data-visible={wheelVisible ? 'true' : 'false'}
              className="optical-wheel-transition optical-liquid-glass absolute bottom-[calc(100%+16px)] left-1/2 z-[108] w-[196px] h-[196px] rounded-full flex items-center justify-center"
            >
              {/* 中心光学语义指示圆环 */}
              <div className="w-[74px] h-[74px] rounded-full bg-white/92 border border-slate-900/8 shadow-inner flex flex-col items-center justify-center text-center px-1.5 pointer-events-none">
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

              {/* 6 扇区环状 Reaction 按钮 */}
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

          <DockActionButton
            active={wheelOpen}
            hovered={!wheelOpen && hoveredKey === 'reaction'}
            label="互动"
            tooltip="向团队发射表情与信号"
            onHover={moveLensTo('reaction')}
            onLeave={() => setHoveredKey((prev) => (prev === 'reaction' ? null : prev))}
            onClick={handleDockClick(() => setWheelOpen((prev) => !prev))}
          >
            <SmilePlus className="w-[15px] h-[15px] shrink-0" />
          </DockActionButton>
        </div>

        {/* 5. 演示（会议空闲时可用） */}
        {canToggleDemo && (
          <DockActionButton
            active={isDemoPlaying}
            hovered={!wheelOpen && hoveredKey === 'demo'}
            label={isDemoPlaying ? '停止' : '演示'}
            tooltip={isDemoPlaying ? '停止办公室日常演示' : '零消耗演示办公室日常走动'}
            pulseDot={isDemoPlaying}
            onHover={moveLensTo('demo')}
            onLeave={() => setHoveredKey((prev) => (prev === 'demo' ? null : prev))}
            onClick={handleDockClick(onToggleDemo)}
          >
            {isDemoPlaying ? (
              <Square className="w-[13px] h-[13px] fill-current shrink-0" />
            ) : (
              <Clapperboard className="w-[15px] h-[15px] shrink-0" />
            )}
          </DockActionButton>
        )}

        {/* 6. 交付 Antigravity 饱满单行主按钮 */}
        {onQuickDeliver && (
          <>
            <span className="w-px h-5 bg-slate-900/10 mx-1 shrink-0" />
            <button
              type="button"
              onMouseEnter={hideLens}
              onClick={onQuickDeliver}
              title="编译并同步交付包至 Antigravity"
              className="relative z-10 h-[36px] px-3.5 rounded-full bg-slate-900 hover:bg-blue-600 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm transition-all duration-150 active:scale-[0.96] cursor-pointer"
            >
              <Rocket className="w-3.5 h-3.5 shrink-0" />
              <span>交付</span>
              {hasHandoffPack && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 shadow-[0_0_6px_rgba(52,211,153,0.9)]" />
              )}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

interface DockActionButtonProps {
  active: boolean;
  hovered: boolean;
  label: string;
  tooltip?: string;
  shortcut?: string;
  badgeCount?: number;
  badgeTone?: 'blue' | 'amber';
  pulseDot?: boolean;
  onHover: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  onLeave: () => void;
  onClick: () => void;
  children: React.ReactNode;
}

function DockActionButton({
  active,
  hovered,
  label,
  tooltip,
  shortcut,
  badgeCount = 0,
  badgeTone = 'blue',
  pulseDot = false,
  onHover,
  onLeave,
  onClick,
  children,
}: DockActionButtonProps) {
  return (
    <button
      type="button"
      onMouseEnter={onHover}
      onMouseLeave={onLeave}
      onClick={onClick}
      aria-label={label}
      className={`relative z-10 h-[40px] px-3 rounded-full inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 transition-all duration-150 active:scale-[0.95] cursor-pointer ${
        active
          ? 'text-blue-700 bg-blue-500/8 font-semibold'
          : 'text-slate-700 hover:text-slate-950 font-medium'
      }`}
    >
      <span className="relative flex items-center justify-center">
        {children}
        {pulseDot && (
          <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-white animate-pulse" />
        )}
      </span>

      <span className="text-[12px] leading-none">{label}</span>

      {/* 未读 / 待办计数微标 */}
      {badgeCount > 0 && (
        <span
          className={`min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[9.5px] font-bold leading-none flex items-center justify-center tabular-nums ${
            badgeTone === 'amber'
              ? 'bg-amber-500 text-white'
              : 'bg-blue-600 text-white'
          }`}
        >
          {badgeCount > 99 ? '99+' : badgeCount}
        </span>
      )}

      {/* macOS 风格底部 4px 活跃指示圆点 */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-[2px] left-1/2 -translate-x-1/2 w-[4px] h-[4px] rounded-full transition-all duration-200 ${
          active
            ? 'opacity-100 scale-100 bg-blue-600'
            : 'opacity-0 scale-50 bg-slate-400'
        }`}
      />

      {/* 受控悬停轻提示（展开 Reaction 轮盘或点击按钮瞬间立即隐藏，绝不压盖底部扇区） */}
      {hovered && (tooltip || shortcut) && (
        <span
          role="tooltip"
          className="pointer-events-none absolute bottom-[calc(100%+10px)] left-1/2 -translate-x-1/2 px-2 py-1 rounded-lg bg-slate-900/92 text-white text-[10.5px] font-medium whitespace-nowrap shadow-md flex items-center gap-1.5"
        >
          <span>{tooltip || label}</span>
          {shortcut && (
            <kbd className="font-mono text-[9.5px] px-1 py-[1px] rounded bg-white/14 text-slate-200">
              {shortcut}
            </kbd>
          )}
        </span>
      )}
    </button>
  );
}
