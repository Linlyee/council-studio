import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  Loader2,
  MessageSquareText,
  Kanban,
  FileText,
  GitCommitHorizontal,
  CheckSquare,
  Sparkles,
  Rocket,
  ArrowUpRight,
} from 'lucide-react';
import type { ReactionKind } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { isRunActive } from '../../lib/format';
import { DraggableWindow } from '../windowing';
import {
  LiveSpotlightBar,
  TheaterActionStrip,
  synthesizeActorsForTurn,
} from '../theater';
import { WorkspaceHeader } from './WorkspaceHeader';
import { PartnerOfficeStage } from './PartnerOfficeStage';
import { DiscussionStreamPane } from './DiscussionStreamPane';
import { DelegationBoardPane } from './DelegationBoardPane';
import { ProposalEvolutionPane } from './ProposalEvolutionPane';
import { ConsensusCanvasPane } from './ConsensusCanvasPane';
import { CustomTaskBoardPane } from '../tasks/CustomTaskBoardPane';

type MobilePane = 'stream' | 'board' | 'canvas';
type ReplaySpeed = 1 | 1.5 | 2;

const SPLIT_STORAGE_KEY = 'council_theater_left_pct_v6';
const DEFAULT_LEFT_PCT = 56;
const MIN_LEFT_PCT = 42;
const MAX_LEFT_PCT = 70;

function loadStoredLeftPct(): number {
  if (typeof window === 'undefined') return DEFAULT_LEFT_PCT;
  try {
    const raw = Number(window.localStorage.getItem(SPLIT_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_LEFT_PCT && raw <= MAX_LEFT_PCT) {
      return raw;
    }
  } catch {
    // ignore
  }
  return DEFAULT_LEFT_PCT;
}

const REPLAY_INTERVAL_MS: Record<ReplaySpeed, number> = {
  1: 3200,
  1.5: 2100,
  2: 1600,
};

export function CouncilWorkspace() {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const roomLoading = useStudioStore((s) => s.roomLoading);
  const officeStageMode = useStudioStore((s) => s.officeStageMode);
  const theaterRightTab = useStudioStore((s) => s.theaterRightTab);
  const theaterEvoSubTab = useStudioStore((s) => s.theaterEvoSubTab);
  const floatingChatOpen = useStudioStore((s) => s.floatingChatOpen);
  const unreadFloatingCount = useStudioStore((s) => s.unreadFloatingCount);
  const tasksWindowOpen = useStudioStore((s) => s.tasksWindowOpen);
  const boardWindowOpen = useStudioStore((s) => s.boardWindowOpen);
  const selectedActorRoleId = useStudioStore((s) => s.selectedActorRoleId);
  const middlePaneTab = useStudioStore((s) => s.middlePaneTab);

  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const setTheaterRightTab = useStudioStore((s) => s.setTheaterRightTab);
  const setTheaterEvoSubTab = useStudioStore((s) => s.setTheaterEvoSubTab);
  const setFloatingChatOpen = useStudioStore((s) => s.setFloatingChatOpen);
  const toggleFloatingChat = useStudioStore((s) => s.toggleFloatingChat);
  const setTasksWindowOpen = useStudioStore((s) => s.setTasksWindowOpen);
  const toggleTasksWindow = useStudioStore((s) => s.toggleTasksWindow);
  const setBoardWindowOpen = useStudioStore((s) => s.setBoardWindowOpen);
  const toggleBoardWindow = useStudioStore((s) => s.toggleBoardWindow);
  const setMiddlePaneTab = useStudioStore((s) => s.setMiddlePaneTab);
  const setSelectedActorRoleId = useStudioStore((s) => s.setSelectedActorRoleId);
  const appendRoomReaction = useStudioStore((s) => s.appendRoomReaction);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [mobilePane, setMobilePane] = useState<MobilePane>('stream');
  const [boardWindowTab, setBoardWindowTab] = useState<'evolution' | 'canvas'>('evolution');
  const [canvasFocusTick, setCanvasFocusTick] = useState(0);

  // V6 剧场左右可拖拽分割比例（42%~70%，持久化 localStorage，双击复位 56%）
  const [leftPct, setLeftPct] = useState<number>(loadStoredLeftPct);
  const [draggingDivider, setDraggingDivider] = useState(false);
  const theaterSplitRef = useRef<HTMLDivElement>(null);
  const splitCleanupRef = useRef<(() => void) | null>(null);

  // V6 剧场字幕聚焦 + 自动回放引擎状态
  const [focusedTurnId, setFocusedTurnId] = useState<string | null>(null);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState<ReplaySpeed>(1);
  const replayTailTimerRef = useRef<number | null>(null);

  const clearReplayTailTimer = useCallback(() => {
    if (replayTailTimerRef.current !== null) {
      window.clearTimeout(replayTailTimerRef.current);
      replayTailTimerRef.current = null;
    }
  }, []);

  // 组件卸载兜底：释放分割线拖拽 window 监听、恢复 userSelect、清理回放尾定时器
  useEffect(() => {
    return () => {
      splitCleanupRef.current?.();
      splitCleanupRef.current = null;
      clearReplayTailTimer();
    };
  }, [clearReplayTailTimer]);

  // 切换工作台视图模式（剧场视图 ↔ 三栏精读）时清空小人检视弹卡与锚点，杜绝跨模式残留
  useEffect(() => {
    setSelectedActorRoleId(null);
    setExternalActorAnchor(null);
  }, [officeStageMode, setSelectedActorRoleId]);

  // V6 与 PartnerOfficeStage 联动的外部锚点、演示状态与活跃小人列表
  const [externalActorAnchor, setExternalActorAnchor] = useState<{
    roleId: string;
    point: { x: number; y: number } | null;
    seq: number;
  } | null>(null);
  const anchorSeqRef = useRef(0);
  const [demoTriggerSignal, setDemoTriggerSignal] = useState(0);
  const [isDemoPlaying, setIsDemoPlaying] = useState(false);
  const [activeRoleIds, setActiveRoleIds] = useState<string[]>([]);

  const roomId = roomDetail?.room.id ?? null;
  const activeRun = roomDetail?.activeRun ?? null;
  const turns = roomDetail?.turns ?? [];
  const participants = roomDetail?.room.participants ?? [];
  const isRoundtable = roomDetail?.room.orchestrationMode === 'partner_roundtable';
  const isCheckpoint =
    isRoundtable && roomDetail?.room.status === 'awaiting_human';
  const isRunning =
    (isRunActive(activeRun?.stage) && !isCheckpoint) ||
    turns.some((t) => t.status === 'STREAMING');

  // 过滤出可播报/回放的实质发言序列（含人类指示与角色发言）
  const playableTurns = useMemo(
    () =>
      turns.filter(
        (t) =>
          t.senderType !== 'system' &&
          (t.contentText.trim().length > 0 || t.status === 'STREAMING'),
      ),
    [turns],
  );

  // 切换讨论室时干净重置回放、尾定时器与聚焦态
  useEffect(() => {
    clearReplayTailTimer();
    setIsReplaying(false);
    setFocusedTurnId(null);
    setExternalActorAnchor(null);
  }, [roomId, clearReplayTailTimer]);

  // 新 Run 开始直播运行时自动停止回放并切回直播态
  useEffect(() => {
    if (isRunning) {
      clearReplayTailTimer();
      setIsReplaying(false);
      setFocusedTurnId(null);
    }
  }, [isRunning, clearReplayTailTimer]);

  // 自动回放推进定时器（按 1x / 1.5x / 2x 逐句演绎，播完从容停止并归座）
  useEffect(() => {
    if (!isReplaying || isRunning) return;
    if (playableTurns.length === 0) {
      setIsReplaying(false);
      return;
    }

    const currentIdx = focusedTurnId
      ? playableTurns.findIndex((t) => t.id === focusedTurnId)
      : -1;

    if (currentIdx < 0) {
      setFocusedTurnId(playableTurns[0].id);
      return;
    }

    const intervalMs = REPLAY_INTERVAL_MS[replaySpeed];
    const timer = window.setTimeout(() => {
      if (currentIdx + 1 < playableTurns.length) {
        setFocusedTurnId(playableTurns[currentIdx + 1].id);
      } else {
        setIsReplaying(false);
        clearReplayTailTimer();
        const lastId = playableTurns[playableTurns.length - 1]?.id;
        replayTailTimerRef.current = window.setTimeout(() => {
          replayTailTimerRef.current = null;
          setFocusedTurnId((curr) => (curr === lastId ? null : curr));
        }, 1600);
      }
    }, intervalMs);

    return () => window.clearTimeout(timer);
  }, [isReplaying, replaySpeed, focusedTurnId, playableTurns, isRunning, clearReplayTailTimer]);

  const focusedTurnObj = useMemo(() => {
    if (isRunning || !focusedTurnId) return null;
    return playableTurns.find((t) => t.id === focusedTurnId) ?? null;
  }, [isRunning, focusedTurnId, playableTurns]);

  // 将当前聚焦/回放的发言合成 3D 办公室现场演员状态，驱动左侧 3D 小人起身走位、拉弧线与冒气泡！
  const replayedActors = useMemo(() => {
    if (!focusedTurnObj) return null;
    const idx = playableTurns.findIndex((t) => t.id === focusedTurnObj.id);
    if (idx < 0) return null;
    return synthesizeActorsForTurn({
      turn: focusedTurnObj,
      allParticipants: participants,
      roles,
      previousTurns: playableTurns.slice(0, idx),
    });
  }, [focusedTurnObj, playableTurns, participants, roles]);

  // 字幕台 / 右侧讨论流双向同步聚焦句柄
  const handleFocusTurn = useCallback(
    (turnId: string | null) => {
      clearReplayTailTimer();
      setIsReplaying(false);
      setFocusedTurnId(turnId);
    },
    [clearReplayTailTimer],
  );

  const handleManualStreamFocus = useCallback(
    (turnId: string) => {
      clearReplayTailTimer();
      setIsReplaying(false);
      setFocusedTurnId((prev) => (prev === turnId ? null : turnId));
    },
    [clearReplayTailTimer],
  );

  // 扁平顺序更新状态（避免在 setState updater 内嵌套触发其他 setState）
  const handleToggleReplay = useCallback(() => {
    if (isRunning || playableTurns.length === 0) return;
    clearReplayTailTimer();
    if (isReplaying) {
      setIsReplaying(false);
      return;
    }
    const curIdx = focusedTurnId
      ? playableTurns.findIndex((t) => t.id === focusedTurnId)
      : -1;
    if (curIdx < 0 || curIdx >= playableTurns.length - 1) {
      setFocusedTurnId(playableTurns[0].id);
    }
    setTheaterRightTab('chat');
    setIsReplaying(true);
  }, [
    isRunning,
    playableTurns,
    isReplaying,
    focusedTurnId,
    setTheaterRightTab,
    clearReplayTailTimer,
  ]);

  // 拖动中间 6px 竖向分割线（setPointerCapture 容错 + 禁选文本 + 卸载兜底清理 + localStorage 持久化）
  const handleDividerPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !theaterSplitRef.current) return;
    e.preventDefault();
    splitCleanupRef.current?.();

    const container = theaterSplitRef.current;
    const target = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      target.setPointerCapture(pointerId);
    } catch {
      // 合成或跨目标事件下安全回退到 window 监听
    }
    setDraggingDivider(true);
    const prevUserSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    let latestPct = leftPct;
    const onMove = (ev: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((ev.clientX - rect.left) / rect.width) * 100;
      latestPct =
        Math.round(Math.max(MIN_LEFT_PCT, Math.min(MAX_LEFT_PCT, pct)) * 10) / 10;
      setLeftPct(latestPct);
    };

    const cleanup = (persist: boolean) => {
      setDraggingDivider(false);
      document.body.style.userSelect = prevUserSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      try {
        if (target.hasPointerCapture?.(pointerId)) {
          target.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      splitCleanupRef.current = null;
      if (persist) {
        try {
          window.localStorage.setItem(SPLIT_STORAGE_KEY, String(latestPct));
        } catch {
          // ignore
        }
      }
    };

    const onUp = () => cleanup(true);
    splitCleanupRef.current = () => cleanup(false);

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleSendStripReaction = useCallback(
    async (kind: ReactionKind) => {
      if (!roomId) return;
      try {
        const created = await roomsApi.createReaction(roomId, { kind });
        appendRoomReaction(created);
      } catch (err) {
        pushToast({
          tone: 'error',
          title: '发送互动失败',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [roomId, appendRoomReaction, pushToast],
  );

  const handleOpenParticipantInspector = useCallback(
    (roleId: string, anchor: { x: number; y: number } | null) => {
      anchorSeqRef.current += 1;
      setExternalActorAnchor({
        roleId,
        point: anchor,
        seq: anchorSeqRef.current,
      });
    },
    [],
  );

  const handlePopoutWindow = useCallback(
    (kind: 'chat' | 'tasks' | 'board') => {
      if (kind === 'chat') {
        toggleFloatingChat();
      } else if (kind === 'tasks') {
        toggleTasksWindow();
      } else {
        toggleBoardWindow();
      }
    },
    [toggleFloatingChat, toggleTasksWindow, toggleBoardWindow],
  );

  if (roomLoading && !roomDetail) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
        <span className="text-xs font-medium">正在载入 3D 决策剧场...</span>
      </div>
    );
  }

  if (!roomDetail) {
    return (
      <div className="h-full flex flex-col items-center justify-center gap-3 text-slate-500 p-8 text-center">
        <div className="text-sm font-semibold text-slate-800">尚未选择讨论室</div>
        <p className="text-xs text-slate-500">
          请在左侧讨论室列表选择一场讨论，或从「快速议事」召集合伙人圆桌。
        </p>
        <button
          type="button"
          onClick={() => setActiveTab('spark')}
          className="tactile-btn px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
        >
          前往快速议事
        </button>
      </div>
    );
  }

  const isTheater = officeStageMode === 'theater';
  const isPlanReview = roomDetail.activeRun?.stage === 'PLAN_REVIEW';
  const pendingTaskCount = roomDetail.tasks.filter(
    (t) => t.status === 'TODO' || t.status === 'RUNNING',
  ).length;
  const latestPack = roomDetail.handoffPacks[0] ?? null;
  const proposalCount =
    roomDetail.activeRun?.blackboard?.proposalVersions?.length ?? 0;

  const handleFocusHandoff = () => {
    if (isTheater) {
      setTheaterRightTab('deliver');
      setCanvasFocusTick((n) => n + 1);
    } else {
      setMobilePane('canvas');
      setCanvasFocusTick((n) => n + 1);
    }
  };

  const handlePopoutCurrentRightTab = () => {
    if (theaterRightTab === 'chat') {
      setFloatingChatOpen(true);
    } else if (theaterRightTab === 'evolution') {
      if (theaterEvoSubTab === 'tasks') {
        setTasksWindowOpen(true);
      } else {
        setBoardWindowTab('evolution');
        setBoardWindowOpen(true);
      }
    } else {
      setBoardWindowTab('canvas');
      setBoardWindowOpen(true);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col overflow-hidden bg-[#F7F8FB] relative">
      <WorkspaceHeader onFocusHandoff={handleFocusHandoff} />

      {/* === 模式 A（默认首选）：左 3D 实时互动剧场 + 可拖分割线 + 右 自然对话/演进任务/交付 === */}
      {isTheater ? (
        <div
          ref={theaterSplitRef}
          className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden relative"
        >
          {/* 左半区：3D 实时互动剧场（上 16:9 3D 工作室 + 中 电影字幕台与回放器 + 下 46px 极简操作条） */}
          <div
            style={{ ['--theater-left' as string]: `${leftPct}%` }}
            className="w-full h-[46%] lg:h-full lg:w-[var(--theater-left)] min-w-0 min-h-0 flex flex-col overflow-hidden bg-[#ECE8E1] shrink-0"
          >
            {/* 1. 上：16:9 完整无裁切 3D 阳光工作室 */}
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <PartnerOfficeStage
                displayMode="theater"
                overrideActors={replayedActors}
                isReplaying={isReplaying}
                focusedRound={focusedTurnObj?.round ?? null}
                externalActorAnchor={externalActorAnchor}
                demoTriggerSignal={demoTriggerSignal}
                onDemoPlayingChange={setIsDemoPlaying}
                onActiveRolesChange={setActiveRoleIds}
                onFocusEvolution={() => {
                  setTheaterRightTab('evolution');
                  setTheaterEvoSubTab('evolution');
                }}
                onFocusStream={() => setTheaterRightTab('chat')}
                onQuickDeliver={handleFocusHandoff}
              />
            </div>

            {/* 2. 中：紧贴 3D 舞台下方的电影级现场发言字幕台 + 会议回放播放器 */}
            <LiveSpotlightBar
              turns={playableTurns}
              roles={roles}
              isRunning={isRunning}
              focusedTurnId={focusedTurnId}
              onFocusTurn={handleFocusTurn}
              isReplaying={isReplaying}
              onToggleReplay={handleToggleReplay}
              replaySpeed={replaySpeed}
              onReplaySpeedChange={setReplaySpeed}
              onSelectRole={(roleId) => handleOpenParticipantInspector(roleId, null)}
            />

            {/* 3. 下：46px 极简清爽底栏（在线小人快捷热换模型 + 6 扇区互动轮盘 + 演示 + ↗ 浮窗） */}
            <TheaterActionStrip
              participants={participants}
              roles={roles}
              activeRoleIds={activeRoleIds}
              selectedRoleId={selectedActorRoleId}
              onClickParticipant={(roleId, anchor) =>
                handleOpenParticipantInspector(roleId, anchor)
              }
              onSendReaction={(kind) => void handleSendStripReaction(kind)}
              isDemoPlaying={isDemoPlaying}
              onToggleDemo={() => setDemoTriggerSignal((n) => n + 1)}
              canToggleDemo={!isRunning}
              onPopoutWindow={handlePopoutWindow}
              openPopouts={{
                chat: floatingChatOpen,
                tasks: tasksWindowOpen,
                board: boardWindowOpen,
              }}
            />
          </div>

          {/* 中间 6px 极简可拖拽竖向分割线（支持 42%~70% 自由缩放，双击复位 56%） */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调节 3D 剧场与右侧讨论区宽度比例，双击复位"
            title="左右拖动调节剧场宽度（双击复位默认比例）"
            onPointerDown={handleDividerPointerDown}
            onDoubleClick={() => {
              setLeftPct(DEFAULT_LEFT_PCT);
              try {
                window.localStorage.setItem(
                  SPLIT_STORAGE_KEY,
                  String(DEFAULT_LEFT_PCT),
                );
              } catch {
                // ignore
              }
            }}
            className={`hidden lg:flex w-[6px] shrink-0 cursor-col-resize items-center justify-center bg-[#E7EBF2] hover:bg-blue-100/90 transition-colors relative z-20 group select-none ${
              draggingDivider ? 'bg-blue-200' : ''
            }`}
          >
            <span
              className={`w-[2px] h-10 rounded-full transition-all ${
                draggingDivider
                  ? 'h-20 bg-blue-600'
                  : 'bg-slate-400/50 group-hover:h-16 group-hover:bg-blue-500'
              }`}
            />
          </div>

          {/* 右半区：纯白清爽一体工作面板（零遮挡直看自然对话流 / 演进与任务 / 方案交付） */}
          <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white border-t lg:border-t-0 border-slate-900/8">
            {/* 顶部精简 3 分段 Tab 栏 + 右侧轻巧「↗ 浮出」按钮 */}
            <div className="h-[42px] px-3 bg-white border-b border-slate-900/8 flex items-center justify-between gap-2 shrink-0">
              <div
                className="inline-flex items-center p-0.5 rounded-[10px] bg-[#F1F4F9] border border-slate-900/6"
                role="tablist"
                aria-label="讨论剧场右侧工作区"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={theaterRightTab === 'chat'}
                  onClick={() => setTheaterRightTab('chat')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                    theaterRightTab === 'chat'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <MessageSquareText className="w-3.5 h-3.5 text-blue-600" />
                  <span>现场讨论</span>
                  {unreadFloatingCount > 0 && theaterRightTab !== 'chat' ? (
                    <span className="min-w-[16px] h-4 px-1 rounded-full bg-blue-600 text-white font-mono text-[9.5px] flex items-center justify-center">
                      {unreadFloatingCount}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={theaterRightTab === 'evolution'}
                  onClick={() => setTheaterRightTab('evolution')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                    theaterRightTab === 'evolution'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                  <span>演进与任务</span>
                  {pendingTaskCount > 0 || isCheckpoint || isPlanReview ? (
                    <span
                      className={`min-w-[16px] h-4 px-1 rounded-full font-mono text-[9.5px] flex items-center justify-center ${
                        isCheckpoint || isPlanReview
                          ? 'bg-amber-500 text-white'
                          : 'bg-blue-100 text-blue-700'
                      }`}
                    >
                      {isCheckpoint || isPlanReview ? '!' : pendingTaskCount}
                    </span>
                  ) : null}
                </button>

                <button
                  type="button"
                  role="tab"
                  aria-selected={theaterRightTab === 'deliver'}
                  onClick={() => setTheaterRightTab('deliver')}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                    theaterRightTab === 'deliver'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <Rocket className="w-3.5 h-3.5 text-emerald-600" />
                  <span>方案交付</span>
                  {latestPack ? (
                    <span className="font-mono text-[9.5px] px-1 py-0.2 rounded bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                      v{latestPack.revision}
                    </span>
                  ) : null}
                </button>
              </div>

              <button
                type="button"
                onClick={handlePopoutCurrentRightTab}
                title="将当前面板浮出为独立可拖拽桌面窗口"
                className="tactile-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
              >
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">浮出</span>
              </button>
            </div>

            {/* 右半区内容体 */}
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              {theaterRightTab === 'chat' ? (
                <DiscussionStreamPane
                  variant="theater"
                  focusedTurnId={focusedTurnId}
                  onFocusTurn={handleManualStreamFocus}
                />
              ) : theaterRightTab === 'evolution' ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#F4F6FA]/70">
                  {/* 极简子分段：白板演进 v1→vN / 分工看板 ⇄ 自定义任务板 */}
                  <div className="px-3.5 py-2 bg-white/90 border-b border-slate-900/6 flex items-center justify-between gap-2 shrink-0">
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F4F9] border border-slate-900/6 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setTheaterEvoSubTab('evolution')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                          theaterEvoSubTab === 'evolution'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        {isRoundtable ? (
                          <GitCommitHorizontal className="w-3 h-3 text-blue-600" />
                        ) : (
                          <Kanban className="w-3 h-3 text-blue-600" />
                        )}
                        <span>
                          {isRoundtable
                            ? `白板演进${proposalCount > 0 ? ` (v1→v${proposalCount})` : ''}`
                            : '分工看板'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTheaterEvoSubTab('tasks')}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-md font-semibold transition-colors ${
                          theaterEvoSubTab === 'tasks'
                            ? 'bg-white text-slate-900 shadow-2xs'
                            : 'text-slate-500 hover:text-slate-800'
                        }`}
                      >
                        <CheckSquare className="w-3 h-3 text-emerald-600" />
                        <span>自定义任务</span>
                        {roomDetail.tasks.length > 0 ? (
                          <span className="font-mono text-[9.5px] px-1 rounded bg-blue-50 text-blue-700 tabular-nums">
                            {pendingTaskCount > 0
                              ? pendingTaskCount
                              : roomDetail.tasks.length}
                          </span>
                        ) : null}
                      </button>
                    </div>
                    {theaterEvoSubTab === 'tasks' ? (
                      <span className="text-[10.5px] text-slate-400 hidden xl:inline">
                        支持拖任务卡到左侧 3D 小人身上派活
                      </span>
                    ) : null}
                  </div>

                  <div className="flex-1 min-h-0 overflow-hidden">
                    {theaterEvoSubTab === 'tasks' ? (
                      <CustomTaskBoardPane
                        variant="pane"
                        embedded
                        onLocateTurn={(turnId) => {
                          setTheaterRightTab('chat');
                          handleFocusTurn(turnId);
                        }}
                      />
                    ) : isRoundtable ? (
                      <ProposalEvolutionPane />
                    ) : (
                      <DelegationBoardPane />
                    )}
                  </div>
                </div>
              ) : (
                <ConsensusCanvasPane embedded focusSignal={canvasFocusTick} />
              )}
            </div>
          </div>

          {/* 按需浮出的独立可拖拽任务窗口（平时隐藏，点「↗ 浮出」或底栏「浮窗」按需唤起） */}
          <DraggableWindow
            id="win-tasks"
            open={tasksWindowOpen}
            onClose={() => setTasksWindowOpen(false)}
            title="任务与议程"
            subtitle={
              roomDetail.tasks.length > 0
                ? `${pendingTaskCount} 待办 / 共 ${roomDetail.tasks.length} 项 · 可拖给左侧 3D 小人`
                : '支持全模式随时派活给任意 3D 小人'
            }
            icon={<CheckSquare className="w-4 h-4 text-blue-600" />}
            defaultPosition="right"
            defaultSize={{ width: 396, height: 540 }}
            minSize={{ width: 340, height: 360 }}
            maxSize={{ width: 640, height: 760 }}
            persistKey="council-win-tasks-v5"
            backdrop="none"
            tone="glass"
            bodyClassName="!p-0 flex flex-col overflow-hidden"
          >
            <CustomTaskBoardPane
              variant="drawer"
              embedded
              onLocateTurn={(turnId) => {
                setTheaterRightTab('chat');
                handleFocusTurn(turnId);
              }}
            />
          </DraggableWindow>

          {/* 按需浮出的独立可拖拽白板演进与交付窗口 */}
          <DraggableWindow
            id="win-board"
            open={boardWindowOpen}
            onClose={() => setBoardWindowOpen(false)}
            title={
              boardWindowTab === 'evolution'
                ? isRoundtable
                  ? `白板演进 · v1→v${Math.max(1, proposalCount)}`
                  : '协作分工进展'
                : latestPack
                  ? `方案与 Antigravity 交付 · v${latestPack.revision}`
                  : '共识方案与交付'
            }
            subtitle={
              boardWindowTab === 'evolution'
                ? '查看合伙人逐轮演进、采纳分歧与白板变更记录'
                : latestPack
                  ? latestPack.title
                  : '实时汇聚合伙人共识并编译 DCHP 交付包'
            }
            icon={
              boardWindowTab === 'evolution' ? (
                <GitCommitHorizontal className="w-4 h-4 text-blue-600" />
              ) : (
                <FileText className="w-4 h-4 text-emerald-600" />
              )
            }
            headerActions={
              <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F1F4F9] border border-slate-900/8 text-[10.5px]">
                <button
                  type="button"
                  onClick={() => setBoardWindowTab('evolution')}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                    boardWindowTab === 'evolution'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {isRoundtable
                    ? `白板演进${proposalCount > 0 ? ` (${proposalCount})` : ''}`
                    : '分工进展'}
                </button>
                <button
                  type="button"
                  onClick={() => setBoardWindowTab('canvas')}
                  className={`px-2 py-0.5 rounded-md font-semibold transition-colors whitespace-nowrap ${
                    boardWindowTab === 'canvas'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  方案与交付
                </button>
              </div>
            }
            defaultPosition="center"
            defaultSize={{ width: 560, height: 590 }}
            minSize={{ width: 400, height: 380 }}
            maxSize={{ width: 960, height: 840 }}
            persistKey="council-win-board-v5"
            backdrop="none"
            tone="solid"
            bodyClassName="!p-0 flex flex-col overflow-hidden"
          >
            {boardWindowTab === 'evolution' ? (
              isRoundtable ? (
                <ProposalEvolutionPane />
              ) : (
                <DelegationBoardPane />
              )
            ) : (
              <ConsensusCanvasPane embedded />
            )}
          </DraggableWindow>
        </div>
      ) : (
        /* === 模式 B：三栏精读（顶部 42px 精简实况条 + 宽屏三栏并排审稿） === */
        <>
          <PartnerOfficeStage
            displayMode="split"
            onFocusEvolution={() => {
              setMiddlePaneTab('evolution');
              setMobilePane('board');
            }}
            onFocusStream={() => setMobilePane('stream')}
            onQuickDeliver={handleFocusHandoff}
          />

          {/* 窄屏 (<1024px) 三栏切换条 */}
          <div className="lg:hidden px-3 py-2 bg-white border-b border-slate-900/8 flex items-center gap-1.5 shrink-0">
            {(
              [
                { id: 'stream', label: '讨论流', icon: MessageSquareText },
                {
                  id: 'board',
                  label:
                    middlePaneTab === 'tasks'
                      ? `任务 (${pendingTaskCount})`
                      : isRoundtable
                        ? isCheckpoint
                          ? '白板 · 待拍板'
                          : '白板与任务'
                        : isPlanReview
                          ? '分工 · 待审'
                          : '分工与任务',
                  icon: isRoundtable ? GitCommitHorizontal : Kanban,
                },
                { id: 'canvas', label: '方案交付', icon: FileText },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = mobilePane === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMobilePane(tab.id)}
                  className={`flex-1 inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* 桌面端三栏精读工作台 */}
          <div className="flex-1 min-h-0 hidden lg:grid lg:grid-cols-[minmax(0,34%)_minmax(0,28%)_minmax(0,38%)] lg:grid-rows-[minmax(0,1fr)] overflow-hidden">
            <div className="h-full min-h-0 overflow-hidden">
              <DiscussionStreamPane variant="pane" />
            </div>

            <div className="h-full min-h-0 overflow-hidden flex flex-col border-x border-slate-900/8 bg-[#F1F4F9]/60">
              <div className="px-3 py-1.5 bg-white/90 border-b border-slate-900/8 shrink-0">
                <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-[#F1F4F9] border border-slate-900/6">
                  <button
                    type="button"
                    onClick={() => setMiddlePaneTab('evolution')}
                    className={`inline-flex items-center justify-center gap-1 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      middlePaneTab === 'evolution'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {isRoundtable ? (
                      <GitCommitHorizontal className="w-3 h-3 text-blue-600" />
                    ) : (
                      <Kanban className="w-3 h-3 text-blue-600" />
                    )}
                    <span>{isRoundtable ? '白板演进' : '分工看板'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMiddlePaneTab('tasks')}
                    className={`inline-flex items-center justify-center gap-1 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                      middlePaneTab === 'tasks'
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <CheckSquare className="w-3 h-3 text-emerald-600" />
                    <span>任务议程</span>
                    {roomDetail.tasks.length > 0 ? (
                      <span className="font-mono text-[9.5px] px-1 rounded bg-blue-50 text-blue-700 tabular-nums">
                        {pendingTaskCount > 0 ? pendingTaskCount : roomDetail.tasks.length}
                      </span>
                    ) : null}
                  </button>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-hidden">
                {middlePaneTab === 'tasks' ? (
                  <CustomTaskBoardPane variant="pane" embedded />
                ) : isRoundtable ? (
                  <ProposalEvolutionPane />
                ) : (
                  <DelegationBoardPane />
                )}
              </div>
            </div>

            <div className="h-full min-h-0 overflow-hidden">
              <ConsensusCanvasPane focusSignal={canvasFocusTick} />
            </div>
          </div>

          {/* 窄屏单栏视图 */}
          <div className="flex-1 min-h-0 lg:hidden overflow-hidden">
            {mobilePane === 'stream' ? (
              <DiscussionStreamPane variant="pane" />
            ) : mobilePane === 'board' ? (
              middlePaneTab === 'tasks' ? (
                <CustomTaskBoardPane
                  variant="pane"
                  embedded
                  onLocateTurn={() => setMobilePane('stream')}
                />
              ) : isRoundtable ? (
                <ProposalEvolutionPane />
              ) : (
                <DelegationBoardPane />
              )
            ) : (
              <ConsensusCanvasPane focusSignal={canvasFocusTick} />
            )}
          </div>
        </>
      )}
    </div>
  );
}
