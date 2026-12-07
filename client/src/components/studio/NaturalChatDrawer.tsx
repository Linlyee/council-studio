import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Check,
  CheckCircle2,
  Copy,
  Crosshair,
  FilePlus2,
  Film,
  GripVertical,
  Info,
  ListTodo,
  Loader2,
  MessageCircle,
  MessageSquarePlus,
  PanelRight,
  Pause,
  Pencil,
  Play,
  Plus,
  RotateCcw,
  SkipBack,
  SkipForward,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  CustomTaskPriority,
  ReactionKind,
  RoomTaskDTO,
  TurnDTO,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import {
  copyToClipboard,
  formatCompactModelName,
  formatLatency,
  isRunActive,
} from '../../lib/format';
import { MarkdownView } from '../ui/MarkdownView';
import { OpticalSelect } from '../ui/OpticalControls';
import { ConfirmDialog, DraggableWindow } from '../windowing';
import { CharacterAvatarBadge, resolveCharacterAppearance } from '../office';

export const STUDIO_TASK_DRAG_MIME = 'application/x-council-task-id';

const REACTION_CHOICES: Array<{
  kind: ReactionKind;
  emoji: string;
  label: string;
  toastText: string;
}> = [
  { kind: 'applause', emoji: '👏', label: '妙啊', toastText: '已向工作室送出「👏 妙啊」点赞' },
  { kind: 'fire', emoji: '🔥', label: '展开说说', toastText: '已送出「🔥 展开说说」信号' },
  { kind: 'coffee', emoji: '☕', label: '歇会儿', toastText: '已送出「☕ 歇会儿」轻松信号' },
  { kind: 'doubt', emoji: '⚠️', label: '跑偏了', toastText: '已提醒团队「⚠️ 跑偏了，拉回主线」' },
];

const REPLAY_SPEEDS: Array<1 | 1.5 | 2> = [1, 1.5, 2];

function getShortName(fullName: string): string {
  const clean = (fullName || '伙伴').replace(/[（(][^）)]*[）)]/g, '').trim();
  const part = clean.split(/[·\-—]/)[0]?.trim();
  return part && part.length <= 5 ? part : clean.slice(0, 5);
}

/** 检测文本是否属于后端编排器内部协议 JSON（含流式吐字首字符与 ```json 围栏） */
function looksLikeProtocolJson(raw: string): boolean {
  if (!raw) return false;
  const trimmed = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return true;
  }
  return /"(?:contentMd|problemBrief|subtasks|adoptedDecisions|rejectedDecisions|core_strategy|decision_log|schema_version|handoff_directives|style_and_guardrails|target_audience|one_line_pitch)"\s*:/.test(
    trimmed,
  );
}

/** 判断该 Turn 是否为内部编排/收口合成 JSON 轮次 */
function isInternalStructuredTurn(turn: TurnDTO): boolean {
  if (turn.senderType === 'human') return false;
  if (turn.stage === 'INTAKE' || turn.stage === 'SYNTHESIZE') return true;
  return looksLikeProtocolJson(turn.contentText);
}

/** 剥离模型协议元标记与死板“核心结论”前缀，还原真人围桌说话的自然文本 */
function sanitizeNaturalMessage(raw: string): string {
  if (!raw) return '';
  if (looksLikeProtocolJson(raw)) return '';
  const cleanedLines = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((line) => {
      const t = line.trim();
      if (/^\[(?:立场|回应|气泡|协调|stance|reply|bubble|coord)\s*[:：]/i.test(t)) {
        return false;
      }
      return true;
    });

  let joined = cleanedLines.join('\n').trim();
  joined = joined.replace(
    /^(?:>\s*)?(?:\*\*)?(?:核心结论|结论摘要|TL;DR|Summary)\s*[:：]\s*/i,
    '',
  );
  return joined.trim();
}

interface ChatBubbleProps {
  turn: TurnDTO;
  roleAvatar?: string | null;
  highlighted: boolean;
  replaying: boolean;
  onHighlight: () => void;
  onLocateActor: () => void;
  onAskExpand: (shortName: string) => void;
  onConvertToTask: (turn: TurnDTO) => void;
}

function NaturalChatBubble({
  turn,
  roleAvatar,
  highlighted,
  replaying,
  onHighlight,
  onLocateActor,
  onAskExpand,
  onConvertToTask,
}: ChatBubbleProps) {
  const [showMeta, setShowMeta] = useState(false);
  const [copied, setCopied] = useState(false);

  if (turn.senderType === 'system') {
    return null;
  }

  // 人类发言：右对齐柔和暖蓝气泡，一眼分辨自己的话
  if (turn.senderType === 'human') {
    return (
      <div
        data-turn-id={turn.id}
        onClick={onHighlight}
        className="flex justify-end animate-subtle-in"
      >
        <div
          className={`max-w-[86%] rounded-[18px] rounded-br-[6px] px-3.5 py-2.5 text-[13.5px] leading-[1.6] text-white bg-[#2563EB] shadow-[0_4px_14px_rgba(37,99,235,0.18)] cursor-pointer transition-all ${
            replaying
              ? 'ring-2 ring-[#D97706] ring-offset-2 ring-offset-[#FFFDF9] scale-[1.01]'
              : highlighted
                ? 'ring-2 ring-[#2563EB]/35 ring-offset-2 ring-offset-[#FFFDF9]'
                : ''
          }`}
        >
          <div className="whitespace-pre-wrap break-words">{turn.contentText}</div>
        </div>
      </div>
    );
  }

  const sp = turn.structuredPayload as { targetRoleName?: string } | null;
  const shortName = getShortName(turn.roleName || '伙伴');
  const targetShort = sp?.targetRoleName ? getShortName(sp.targetRoleName) : null;
  const appearance = resolveCharacterAppearance(
    turn.roleId || turn.id,
    roleAvatar,
    turn.roleType ?? undefined,
  );
  const isStreaming = turn.status === 'STREAMING';
  const isInternalJsonTurn = isInternalStructuredTurn(turn);
  const cleanBody = useMemo(
    () => (isInternalJsonTurn ? '' : sanitizeNaturalMessage(turn.contentText)),
    [turn.contentText, isInternalJsonTurn],
  );
  const hasDetailMeta = Boolean(turn.reasoningText?.trim() || turn.providerSnapshot || turn.usage);

  // 已完成的内部协议 JSON 轮次绝不渲染到自然聊天流里
  if (isInternalJsonTurn && !isStreaming) {
    return null;
  }

  const handleCopy = async () => {
    const ok = await copyToClipboard(cleanBody || turn.contentText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <div
      data-turn-id={turn.id}
      onClick={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button, a')) return;
        onHighlight();
      }}
      className={`group flex items-start gap-2.5 rounded-2xl px-2.5 py-2 -mx-2 transition-all cursor-pointer animate-subtle-in ${
        replaying
          ? 'bg-amber-50/95 ring-1 ring-[#D97706]/45 shadow-xs'
          : highlighted
            ? 'bg-[#D97706]/8'
            : 'hover:bg-[#26201C]/[0.03]'
      }`}
    >
      <CharacterAvatarBadge
        appearance={appearance}
        size={32}
        ringColor={
          replaying
            ? '#D97706'
            : isStreaming
              ? '#2563EB'
              : highlighted
                ? '#D97706'
                : undefined
        }
        className="shrink-0 mt-0.5"
      />

      <div className="min-w-0 flex-1">
        {/* 名字行 + 悬停干净快捷微操条 */}
        <div className="flex items-center justify-between gap-1.5 mb-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-[12.5px] font-semibold text-[#26201C] truncate">
              {shortName}
            </span>
            {targetShort ? (
              <span className="text-[11px] text-[#786B61] truncate">
                → {targetShort}
              </span>
            ) : null}
            {replaying ? (
              <span className="text-[10px] font-medium px-1.5 py-0.2 rounded-full bg-amber-100 text-amber-800 shrink-0">
                回放中
              </span>
            ) : isStreaming ? (
              <span className="w-1.5 h-1.5 rounded-full bg-[#2563EB] animate-pulse" />
            ) : null}
          </div>

          {!isStreaming && cleanBody ? (
            <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy()}
                title="复制这段发言"
                className="p-1 rounded-md text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 transition-colors cursor-pointer"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onAskExpand(shortName)}
                title={`让 ${shortName} 展开讲讲`}
                className="p-1 rounded-md text-[#786B61] hover:text-[#2563EB] hover:bg-[#2563EB]/10 transition-colors cursor-pointer"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onLocateActor}
                title={`在 3D 工作室定位 ${shortName}`}
                className="p-1 rounded-md text-[#786B61] hover:text-[#D97706] hover:bg-[#D97706]/10 transition-colors cursor-pointer"
              >
                <Crosshair className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onConvertToTask(turn)}
                title="变成一条小任务"
                className="p-1 rounded-md text-[#786B61] hover:text-[#D97706] hover:bg-[#D97706]/10 transition-colors cursor-pointer"
              >
                <ListTodo className="w-3.5 h-3.5" />
              </button>
              {hasDetailMeta ? (
                <button
                  type="button"
                  onClick={() => setShowMeta((v) => !v)}
                  title="查看思考过程与模型来源"
                  className={`p-1 rounded-md transition-colors cursor-pointer ${
                    showMeta
                      ? 'bg-[#26201C]/10 text-[#26201C]'
                      : 'text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6'
                  }`}
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        {/* 干净自然正文（内部 INTAKE/SYNTHESIZE/JSON 流式期间仅展示温柔提示，绝不裸露 JSON） */}
        {isInternalJsonTurn && isStreaming ? (
          <div className="inline-flex items-center gap-2 rounded-2xl bg-[#F5EFE6]/90 border border-[#26201C]/8 px-3 py-2 text-[12px] text-[#5C5047]">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D97706] shrink-0" />
            <span>
              {turn.stage === 'INTAKE'
                ? '正在梳理议题思路，准备邀请大家围桌聊…'
                : '正在把大家的共识整理写入方案文档…'}
            </span>
          </div>
        ) : cleanBody ? (
          <div className="text-[13.5px] leading-[1.68] text-[#26201C]/92 break-words">
            <MarkdownView content={cleanBody} />
            {isStreaming ? <span className="optical-caret-light" /> : null}
          </div>
        ) : isStreaming ? (
          <div className="flex items-center gap-1.5 text-[12px] text-[#786B61] py-1">
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#D97706]" />
            <span>正在想怎么说…</span>
          </div>
        ) : turn.errorMessage ? (
          <div className="text-[12px] text-rose-600 bg-rose-50/80 rounded-xl px-3 py-2">
            {turn.errorMessage}
          </div>
        ) : null}

        {/* 按需展开的轻量思考过程与模型来源 */}
        {showMeta ? (
          <div className="mt-2 rounded-xl bg-[#F5EFE6]/85 px-3 py-2 text-[11.5px] text-[#5C5047] space-y-1.5 animate-subtle-in">
            <div className="flex items-center justify-between gap-2 text-[10.5px] text-[#786B61] font-mono">
              <span>
                {turn.providerSnapshot
                  ? formatCompactModelName(turn.providerSnapshot.modelName)
                  : '内置演示'}
              </span>
              {turn.usage?.latencyMs ? (
                <span>{formatLatency(turn.usage.latencyMs)}</span>
              ) : null}
            </div>
            {turn.reasoningText?.trim() ? (
              <div className="text-[11.5px] leading-relaxed text-[#5C5047] whitespace-pre-wrap max-h-40 overflow-y-auto">
                {turn.reasoningText.trim()}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * 真人感清爽对话与小任务便签栏（全功能精雕版）：
 * - 电影回放：支持 `1x / 1.5x / 2x`、暂停、上一条/下一条，实时同步 `replayTurnId` 让 3D 舞台逐条重演讨论
 * - 鲜活互动表情：`👏 妙啊` / `🔥 展开说说` / `☕ 歇会儿` / `⚠️ 跑偏了`，触发办公室暖光粒子与讨论信号
 * - 消息快捷微操：复制 / 让 TA 展开讲讲 / 定位小人 / 转小任务 / 查看思考过程
 * - 完整小任务便签：优先级切换（重要 P0 / 普通 P1）、内联编辑、重跑、拖拽派活、一键合入白板与安全删除确认
 */
export function NaturalChatDrawer() {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const chatPanelMode = useStudioStore((s) => s.chatPanelMode);
  const unreadChatCount = useStudioStore((s) => s.unreadChatCount);
  const highlightedTurnId = useStudioStore((s) => s.highlightedTurnId);
  const replayTurnId = useStudioStore((s) => s.replayTurnId);

  const setChatPanelMode = useStudioStore((s) => s.setChatPanelMode);
  const setHighlightedTurnId = useStudioStore((s) => s.setHighlightedTurnId);
  const setReplayTurnId = useStudioStore((s) => s.setReplayTurnId);
  const setSelectedActorRoleId = useStudioStore((s) => s.setSelectedActorRoleId);
  const requestComposerPrompt = useStudioStore((s) => s.requestComposerPrompt);
  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const clearHitlNotice = useStudioStore((s) => s.clearHitlNotice);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const removeRoomTask = useStudioStore((s) => s.removeRoomTask);
  const appendRoomReaction = useStudioStore((s) => s.appendRoomReaction);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [subTab, setSubTab] = useState<'chat' | 'tasks'>('chat');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskAssignee, setNewTaskAssignee] = useState('__ALL__');
  const [newTaskPriority, setNewTaskPriority] = useState<CustomTaskPriority>('P1');
  const [creatingTask, setCreatingTask] = useState(false);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<'continue' | 'finalize' | null>(null);

  // 任务编辑与安全删除确认
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingTaskTitle, setEditingTaskTitle] = useState('');
  const [deleteTaskTarget, setDeleteTaskTarget] = useState<RoomTaskDTO | null>(null);
  const [deletingTask, setDeletingTask] = useState(false);

  // 互动表情浮泡
  const [reactionOpen, setReactionOpen] = useState(false);
  const [sendingReaction, setSendingReaction] = useState(false);
  const reactionWrapRef = useRef<HTMLDivElement>(null);

  // 电影回放状态
  const [replayActive, setReplayActive] = useState(false);
  const [replayPaused, setReplayPaused] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [replaySpeed, setReplaySpeed] = useState<1 | 1.5 | 2>(1);

  const scrollRef = useRef<HTMLDivElement>(null);

  const turns = roomDetail?.turns ?? [];
  const tasks = roomDetail?.tasks ?? [];
  const participants = roomDetail?.room.participants ?? [];
  const activeRun = roomDetail?.activeRun ?? null;

  const visibleTurns = useMemo(
    () =>
      turns.filter((t) => {
        if (t.senderType === 'system') return false;
        if (isInternalStructuredTurn(t)) {
          return t.status === 'STREAMING';
        }
        return (
          t.contentText.trim().length > 0 ||
          t.status === 'STREAMING' ||
          Boolean(t.errorMessage)
        );
      }),
    [turns],
  );

  // 可回放的已完成自然对话队列
  const replayableTurns = useMemo(
    () =>
      visibleTurns.filter(
        (t) =>
          t.status === 'COMPLETED' &&
          !isInternalStructuredTurn(t) &&
          (t.senderType === 'human' || sanitizeNaturalMessage(t.contentText).length > 0),
      ),
    [visibleTurns],
  );

  const roleAvatarMap = useMemo(() => {
    const map = new Map<string, string | undefined>();
    roles.forEach((r) => map.set(r.id, r.avatar));
    participants.forEach((p) => {
      if (p.role?.avatar) map.set(p.roleId, p.role.avatar);
    });
    return map;
  }, [roles, participants]);

  const isCheckpoint =
    roomDetail?.room.orchestrationMode === 'partner_roundtable' &&
    roomDetail?.room.status === 'awaiting_human' &&
    Boolean(activeRun);
  const isRunning =
    (isRunActive(activeRun?.stage) && !isCheckpoint) ||
    turns.some((t) => t.status === 'STREAMING');
  const isFinalized = activeRun?.stage === 'FINALIZED';
  const pendingTaskCount = tasks.filter(
    (t) => t.status === 'TODO' || t.status === 'RUNNING',
  ).length;

  // 切换房间时自动退出回放与浮泡，防泄漏
  useEffect(() => {
    setReplayActive(false);
    setReplayPaused(false);
    setReplayIndex(0);
    setReactionOpen(false);
    setEditingTaskId(null);
    setReplayTurnId(null);
  }, [roomDetail?.room.id, setReplayTurnId]);

  // 组件卸载时彻底清空 replayTurnId
  useEffect(() => {
    return () => {
      useStudioStore.getState().setReplayTurnId(null);
    };
  }, []);

  // 点击外部关闭互动浮泡
  useEffect(() => {
    if (!reactionOpen) return;
    const onDown = (e: PointerEvent) => {
      if (reactionWrapRef.current?.contains(e.target as Node)) return;
      setReactionOpen(false);
    };
    window.addEventListener('pointerdown', onDown);
    return () => window.removeEventListener('pointerdown', onDown);
  }, [reactionOpen]);

  // 驱动电影回放主循环与同步 3D 舞台
  useEffect(() => {
    if (!replayActive || replayableTurns.length === 0) {
      if (replayTurnId !== null) setReplayTurnId(null);
      return;
    }

    const safeIdx = Math.min(replayIndex, replayableTurns.length - 1);
    const currentTurn = replayableTurns[safeIdx];
    if (currentTurn && replayTurnId !== currentTurn.id) {
      setReplayTurnId(currentTurn.id);
    }

    if (replayPaused) return;
    if (safeIdx >= replayableTurns.length - 1) {
      // 放到最后一条自然停留，给用户选择重播或退出
      const endTimer = window.setTimeout(() => {
        setReplayPaused(true);
      }, Math.round(3200 / replaySpeed));
      return () => window.clearTimeout(endTimer);
    }

    const delayMs = Math.round(3200 / replaySpeed);
    const timer = window.setTimeout(() => {
      setReplayIndex((i) => Math.min(i + 1, replayableTurns.length - 1));
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [
    replayActive,
    replayPaused,
    replayIndex,
    replaySpeed,
    replayableTurns,
    replayTurnId,
    setReplayTurnId,
  ]);

  // 新消息或流式吐字时自然贴底（回放中不抢滚）
  const lastTurnLen = visibleTurns[visibleTurns.length - 1]?.contentText.length ?? 0;
  const prevLenRef = useRef(visibleTurns.length);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || subTab !== 'chat' || replayActive) return;
    const grew = visibleTurns.length > prevLenRef.current;
    prevLenRef.current = visibleTurns.length;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 180;
    if (grew || (isRunning && nearBottom)) {
      el.scrollTop = el.scrollHeight;
    }
  }, [visibleTurns.length, lastTurnLen, isRunning, subTab, replayActive]);

  // 高亮消息或回放消息自动平滑滚动到位
  const activeFocusTurnId = replayActive ? replayTurnId : highlightedTurnId;
  useEffect(() => {
    if (!activeFocusTurnId || !scrollRef.current || subTab !== 'chat') return;
    const el = scrollRef.current.querySelector(`[data-turn-id="${activeFocusTurnId}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeFocusTurnId, subTab]);

  if (!roomDetail) return null;

  const startOrStopReplay = () => {
    if (replayActive) {
      setReplayActive(false);
      setReplayPaused(false);
      setReplayTurnId(null);
      return;
    }
    if (replayableTurns.length === 0) {
      pushToast({ tone: 'info', title: '目前还没有可回放的已完成对话' });
      return;
    }
    setSubTab('chat');
    setReplayIndex(0);
    setReplayPaused(false);
    setReplayActive(true);
  };

  const handleSendReaction = async (choice: (typeof REACTION_CHOICES)[number]) => {
    if (sendingReaction) return;
    setSendingReaction(true);
    setReactionOpen(false);
    try {
      const reaction = await roomsApi.createReaction(roomDetail.room.id, {
        kind: choice.kind,
      });
      appendRoomReaction(reaction);
      pushToast({ tone: 'success', title: choice.toastText });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '发送互动失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      window.setTimeout(() => setSendingReaction(false), 450);
    }
  };

  const handleConvertTurnToTask = async (turn: TurnDTO) => {
    const clean = sanitizeNaturalMessage(turn.contentText).replace(/\s+/g, ' ');
    const title = clean.slice(0, 42) || '跟进这项想法';
    try {
      const created = await roomsApi.createTask(roomDetail.room.id, {
        title,
        description: clean.slice(0, 220),
        priority: 'P1',
        origin: 'from_message',
        assigneeRoleId: turn.roleId ?? null,
      });
      upsertRoomTask(created);
      setSubTab('tasks');
      pushToast({ tone: 'success', title: '已加入小任务便签' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '创建小任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleCreateTask = async () => {
    const title = newTaskTitle.trim();
    if (!title || creatingTask) return;
    setCreatingTask(true);
    try {
      const created = await roomsApi.createTask(roomDetail.room.id, {
        title,
        priority: newTaskPriority,
        origin: 'human_custom',
        assigneeRoleId: newTaskAssignee === '__ALL__' ? null : newTaskAssignee,
      });
      upsertRoomTask(created);
      setNewTaskTitle('');
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '新增小任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreatingTask(false);
    }
  };

  const handleToggleTaskPriority = async (task: RoomTaskDTO) => {
    const nextPriority: CustomTaskPriority = task.priority === 'P0' ? 'P1' : 'P0';
    setBusyTaskId(task.id);
    try {
      const updated = await roomsApi.updateTask(roomDetail.room.id, task.id, {
        priority: nextPriority,
      });
      upsertRoomTask(updated);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '切换优先级失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleSaveTaskTitle = async (task: RoomTaskDTO) => {
    const trimmed = editingTaskTitle.trim();
    if (!trimmed || trimmed === task.title) {
      setEditingTaskId(null);
      return;
    }
    setBusyTaskId(task.id);
    try {
      const updated = await roomsApi.updateTask(roomDetail.room.id, task.id, {
        title: trimmed,
      });
      upsertRoomTask(updated);
      setEditingTaskId(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '修改任务标题失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDispatchTask = async (task: RoomTaskDTO) => {
    setBusyTaskId(task.id);
    try {
      const res = await roomsApi.dispatchTask(roomDetail.room.id, task.id, {
        assigneeRoleId: task.assigneeRoleId,
      });
      upsertRoomTask(res.task);
      pushToast({
        tone: 'info',
        title: task.status === 'DONE' ? '已重新派发给伙伴重跑' : '已派小人前往工位处理',
        description: task.title,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '派发失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleMergeTask = async (task: RoomTaskDTO) => {
    setBusyTaskId(task.id);
    try {
      const res = await roomsApi.mergeTaskToBoard(roomDetail.room.id, task.id);
      upsertRoomTask(res.task);
      pushToast({
        tone: 'success',
        title: '已合入方案文档',
        description: `「${task.title}」已并入最新方案内容`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '合入方案失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleConfirmDeleteTask = async () => {
    if (!deleteTaskTarget) return;
    setDeletingTask(true);
    try {
      await roomsApi.deleteTask(roomDetail.room.id, deleteTaskTarget.id);
      removeRoomTask(deleteTaskTarget.id);
      setDeleteTaskTarget(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingTask(false);
    }
  };

  const handleContinueOrFinalize = async (finalizeNow: boolean) => {
    if (!activeRun) return;
    setBusyAction(finalizeNow ? 'finalize' : 'continue');
    try {
      if (isCheckpoint) {
        await roomsApi.continueRound(roomDetail.room.id, activeRun.id, {
          finalizeNow,
        });
      } else if (finalizeNow) {
        await roomsApi.convergeRun(roomDetail.room.id, activeRun.id);
      }
      clearHitlNotice();
      void refreshActiveRoom();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: finalizeNow ? '生成方案失败' : '继续讨论失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyAction(null);
    }
  };

  // === 形态 1：收起态 — 舞台右侧边缘可爱悬浮「聊窗」圆钮 ===
  if (chatPanelMode === 'closed') {
    return (
      <button
        type="button"
        onClick={() => setChatPanelMode('side')}
        title="展开对话与小任务"
        className="tactile-btn fixed right-4 bottom-24 z-[88] h-12 px-4 rounded-full warm-glass-strong flex items-center gap-2 text-[#26201C] hover:bg-white transition-all cursor-pointer"
      >
        <span className="relative flex items-center justify-center">
          <MessageCircle className="w-4 h-4 text-[#2563EB]" />
          {isRunning ? (
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          ) : null}
        </span>
        <span className="text-[12.5px] font-semibold">聊窗</span>
        {unreadChatCount > 0 ? (
          <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#D97706] text-white text-[10px] font-mono font-bold flex items-center justify-center">
            {unreadChatCount > 99 ? '99+' : unreadChatCount}
          </span>
        ) : null}
      </button>
    );
  }

  // 工具条右侧：✨ 互动表情浮泡 + ▶ 回放钮
  const toolbarExtra = (
    <div className="flex items-center gap-1">
      {/* ✨ 互动表情暖白浮泡 */}
      <div ref={reactionWrapRef} className="relative">
        <button
          type="button"
          onClick={() => setReactionOpen((v) => !v)}
          title="发送现场互动表情"
          aria-label="发送互动表情"
          className={`h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-medium transition-colors cursor-pointer ${
            reactionOpen
              ? 'bg-amber-100 text-amber-800'
              : 'text-[#786B61] hover:text-[#D97706] hover:bg-amber-50'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">互动</span>
        </button>

        {reactionOpen ? (
          <div className="absolute right-[-52px] top-full mt-2 w-[224px] p-2 rounded-2xl bg-[#FFFDF9] border border-[#26201C]/12 shadow-[0_14px_34px_rgba(38,32,28,0.16),0_2px_6px_rgba(38,32,28,0.06)] z-40 animate-warm-popover">
            <div className="px-1.5 pb-1.5 text-[10.5px] font-medium text-[#786B61]">
              给工作室送个现场信号
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {REACTION_CHOICES.map((choice) => (
                <button
                  key={choice.kind}
                  type="button"
                  disabled={sendingReaction}
                  onClick={() => void handleSendReaction(choice)}
                  className="tactile-btn px-2.5 py-2 rounded-xl bg-[#FAF7F2] hover:bg-amber-50 border border-[#26201C]/8 hover:border-amber-300/80 text-[12px] font-medium text-[#26201C] inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <span className="text-[14px] leading-none">{choice.emoji}</span>
                  <span>{choice.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      {/* ▶ 电影回放按钮 */}
      {replayableTurns.length > 0 ? (
        <button
          type="button"
          onClick={startOrStopReplay}
          title={replayActive ? '退出 3D 讨论电影回放' : '在 3D 工作室逐条重演这场讨论'}
          className={`h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer ${
            replayActive
              ? 'bg-[#D97706] text-white shadow-2xs'
              : 'text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6'
          }`}
        >
          {replayActive ? (
            <Film className="w-3.5 h-3.5" />
          ) : (
            <Play className="w-3 h-3 fill-current" />
          )}
          <span>{replayActive ? '回放中' : '回放'}</span>
        </button>
      ) : null}
    </div>
  );

  // 共用内部内容区（'side' 与 'floating' 共用一套纯净 UI）
  const innerContent = (
    <div className="h-full min-h-0 flex flex-col overflow-hidden">
      {/* 仅在 'side' 模式渲染极简顶栏 */}
      {chatPanelMode === 'side' ? (
        <div className="h-[50px] px-3.5 border-b border-[#26201C]/8 flex items-center justify-between gap-1.5 shrink-0">
          <div className="inline-flex items-center p-0.5 rounded-full bg-[#26201C]/[0.05] shrink-0">
            <button
              type="button"
              onClick={() => setSubTab('chat')}
              className={`px-3 py-1 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                subTab === 'chat'
                  ? 'bg-white text-[#26201C] shadow-2xs'
                  : 'text-[#786B61] hover:text-[#26201C]'
              }`}
            >
              讨论
            </button>
            <button
              type="button"
              onClick={() => setSubTab('tasks')}
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                subTab === 'tasks'
                  ? 'bg-white text-[#26201C] shadow-2xs'
                  : 'text-[#786B61] hover:text-[#26201C]'
              }`}
            >
              <span>小任务</span>
              {pendingTaskCount > 0 ? (
                <span className="min-w-[16px] h-4 px-1 rounded-full bg-[#D97706]/15 text-[#B45309] font-mono text-[10px] flex items-center justify-center">
                  {pendingTaskCount}
                </span>
              ) : null}
            </button>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {toolbarExtra}
            <button
              type="button"
              onClick={() => setChatPanelMode('floating')}
              title="变成可自由拖动的浮窗"
              className="p-1.5 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 transition-colors cursor-pointer"
            >
              <ArrowUpRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setChatPanelMode('closed')}
              title="收起对话栏，专心看 3D 工作室"
              className="p-1.5 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : null}

      {/* 🎬 电影回放暖白控制条 */}
      {replayActive && replayableTurns.length > 0 ? (
        <div className="px-3.5 py-2 bg-amber-50/90 border-b border-amber-200/80 flex items-center justify-between gap-2 shrink-0 animate-subtle-in">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                setReplayPaused(true);
                setReplayIndex((i) => Math.max(0, i - 1));
              }}
              disabled={replayIndex <= 0}
              title="上一条"
              className="w-7 h-7 rounded-full hover:bg-amber-900/10 disabled:opacity-35 text-[#26201C] flex items-center justify-center cursor-pointer"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                if (replayPaused && replayIndex >= replayableTurns.length - 1) {
                  setReplayIndex(0);
                  setReplayPaused(false);
                } else {
                  setReplayPaused((p) => !p);
                }
              }}
              title={replayPaused ? '继续播放' : '暂停'}
              className="w-7 h-7 rounded-full bg-[#D97706] hover:bg-[#B45309] text-white flex items-center justify-center shadow-2xs cursor-pointer"
            >
              {replayPaused ? (
                replayIndex >= replayableTurns.length - 1 ? (
                  <RotateCcw className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current" />
                )
              ) : (
                <Pause className="w-3.5 h-3.5 fill-current" />
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setReplayPaused(true);
                setReplayIndex((i) => Math.min(replayableTurns.length - 1, i + 1));
              }}
              disabled={replayIndex >= replayableTurns.length - 1}
              title="下一条"
              className="w-7 h-7 rounded-full hover:bg-amber-900/10 disabled:opacity-35 text-[#26201C] flex items-center justify-center cursor-pointer"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-2 text-[11px] font-medium text-amber-900">
            <span className="font-mono tabular-nums">
              {Math.min(replayIndex + 1, replayableTurns.length)} / {replayableTurns.length}
            </span>
            <button
              type="button"
              onClick={() =>
                setReplaySpeed((curr) => {
                  const idx = REPLAY_SPEEDS.indexOf(curr);
                  return REPLAY_SPEEDS[(idx + 1) % REPLAY_SPEEDS.length];
                })
              }
              title="切换回放倍速"
              className="px-2 py-0.5 rounded-full bg-white/90 hover:bg-white border border-amber-300/70 font-mono text-[10.5px] font-semibold text-amber-800 cursor-pointer"
            >
              {replaySpeed}x
            </button>
            <button
              type="button"
              onClick={startOrStopReplay}
              title="退出回放"
              className="p-1 rounded-full hover:bg-amber-900/10 text-amber-900/75 hover:text-amber-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* === 内容 Tab 1：真人感清爽对话流 === */}
      {subTab === 'chat' ? (
        <div
          ref={scrollRef}
          className="flex-1 min-h-0 overflow-y-auto px-4 py-4 space-y-3"
        >
          {visibleTurns.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6 text-[#786B61]">
              <Sparkles className="w-5 h-5 text-[#D97706] mb-2" />
              <p className="text-[13px] font-medium text-[#26201C]">
                小伙伴们正在赶往圆桌
              </p>
              <p className="text-[12px] mt-1">
                稍等片刻，大家马上开口分享各自的想法
              </p>
            </div>
          ) : (
            visibleTurns.map((turn) => (
              <NaturalChatBubble
                key={turn.id}
                turn={turn}
                roleAvatar={turn.roleId ? roleAvatarMap.get(turn.roleId) : undefined}
                highlighted={highlightedTurnId === turn.id}
                replaying={replayActive && replayTurnId === turn.id}
                onHighlight={() =>
                  setHighlightedTurnId(highlightedTurnId === turn.id ? null : turn.id)
                }
                onLocateActor={() => {
                  setHighlightedTurnId(turn.id);
                  if (turn.roleId) {
                    setSelectedActorRoleId(turn.roleId);
                  }
                }}
                onAskExpand={(shortName) => {
                  requestComposerPrompt(
                    `@${shortName} 把你刚才说的核心点再展开具体一点`,
                  );
                }}
                onConvertToTask={(t) => void handleConvertTurnToTask(t)}
              />
            ))
          )}

          {/* 轮间决策轻胶囊（温和不压迫） */}
          {isCheckpoint && activeRun ? (
            <div className="pt-2 flex flex-wrap items-center gap-2 animate-subtle-in">
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleContinueOrFinalize(false)}
                className="tactile-btn flex-1 py-2 px-3 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[12px] font-semibold transition-colors cursor-pointer"
              >
                {busyAction === 'continue' ? '正在开启下一轮…' : '继续深入聊一轮'}
              </button>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleContinueOrFinalize(true)}
                className="tactile-btn flex-1 py-2 px-3 rounded-full bg-[#26201C] hover:bg-[#2563EB] text-white text-[12px] font-semibold transition-colors cursor-pointer"
              >
                {busyAction === 'finalize' ? '正在整理方案…' : '收口生成最终方案'}
              </button>
            </div>
          ) : isFinalized &&
            (roomDetail.handoffPacks.length > 0 ||
              (activeRun?.blackboard?.proposalVersions?.length ?? 0) > 0) ? (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setActiveOverlay('document')}
                className="tactile-btn w-full py-2.5 px-4 rounded-2xl bg-[#2563EB]/10 hover:bg-[#2563EB]/16 text-[#2563EB] text-[12.5px] font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>本轮方案已整理完毕 · 查看并导出方案文档</span>
              </button>
            </div>
          ) : null}
        </div>
      ) : (
        /* === 内容 Tab 2：可拖扔到 3D 小人身上的便签小任务 === */
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {/* 顶部新增便签（含优先级 P0/P1 切换 + 默认负责人） */}
          <div className="px-4 py-3 border-b border-[#26201C]/8 space-y-2 shrink-0">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void handleCreateTask();
                  }
                }}
                placeholder="写一条小任务，回车记下…"
                className="flex-1 min-w-0 rounded-xl bg-[#F5EFE6]/85 focus:bg-white border border-transparent focus:border-[#D97706]/50 outline-none px-3 py-1.5 text-[12.5px] text-[#26201C] placeholder:text-[#786B61]/75"
              />
              <button
                type="button"
                disabled={creatingTask || !newTaskTitle.trim()}
                onClick={() => void handleCreateTask()}
                className="tactile-btn h-8 px-3 rounded-xl bg-[#26201C] hover:bg-[#D97706] disabled:bg-[#26201C]/15 text-white text-[12px] font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer"
              >
                {creatingTask ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-3.5 h-3.5" />
                )}
                <span>添加</span>
              </button>
            </div>
            <div className="flex items-center justify-between gap-2 text-[11px] text-[#786B61]">
              <div className="inline-flex items-center p-0.5 rounded-full bg-[#26201C]/[0.05]">
                <button
                  type="button"
                  onClick={() => setNewTaskPriority('P0')}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold transition-colors cursor-pointer ${
                    newTaskPriority === 'P0'
                      ? 'bg-amber-600 text-white shadow-2xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  重要 P0
                </button>
                <button
                  type="button"
                  onClick={() => setNewTaskPriority('P1')}
                  className={`px-2 py-0.5 rounded-full text-[10.5px] font-semibold transition-colors cursor-pointer ${
                    newTaskPriority === 'P1'
                      ? 'bg-white text-[#26201C] shadow-2xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  普通 P1
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <span>派给：</span>
                <OpticalSelect
                  value={newTaskAssignee}
                  onChange={setNewTaskAssignee}
                  size="xs"
                  align="right"
                  ariaLabel="选择负责小人"
                  options={[
                    { value: '__ALL__', label: '全员协作' },
                    ...participants.map((p) => ({
                      value: p.roleId,
                      label: getShortName(p.role?.name ?? p.roleId),
                    })),
                  ]}
                />
              </div>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3 space-y-2.5">
            {tasks.length === 0 ? (
              <div className="py-12 text-center text-[12px] text-[#786B61] space-y-1">
                <p className="font-medium text-[#26201C]">还没有小任务便签</p>
                <p>建好便签后，可以直接拖扔到左边 3D 小人身上让他去工位干活</p>
              </div>
            ) : (
              tasks.map((task) => {
                const isBusy = busyTaskId === task.id || task.status === 'RUNNING';
                const isDone = task.status === 'DONE';
                const isEditing = editingTaskId === task.id;
                const assigneeLabel = task.assigneeRoleName
                  ? getShortName(task.assigneeRoleName)
                  : '全员';

                return (
                  <div
                    key={task.id}
                    draggable={!isEditing}
                    onDragStart={(e) => {
                      if (isEditing) return;
                      e.dataTransfer.setData(STUDIO_TASK_DRAG_MIME, task.id);
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                    className="group rounded-2xl bg-[#FAF7F2] hover:bg-white border border-[#26201C]/8 p-3 space-y-2 transition-all cursor-grab active:cursor-grabbing"
                  >
                    <div className="flex items-start gap-2">
                      <GripVertical className="w-3.5 h-3.5 text-[#786B61]/50 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              autoFocus
                              value={editingTaskTitle}
                              onChange={(e) => setEditingTaskTitle(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSaveTaskTitle(task);
                                } else if (e.key === 'Escape') {
                                  setEditingTaskId(null);
                                }
                              }}
                              className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-white border border-[#D97706]/50 text-[12.5px] text-[#26201C] outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleSaveTaskTitle(task)}
                              className="p-1 rounded-md bg-[#26201C] text-white cursor-pointer"
                              aria-label="保存任务标题"
                            >
                              <Check className="w-3 h-3" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-start gap-1.5">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleTaskPriority(task)}
                              title="点击切换优先级（重要 P0 / 普通 P1）"
                              className={`mt-0.5 px-1.5 py-0.2 rounded-full text-[9.5px] font-semibold shrink-0 border transition-colors cursor-pointer ${
                                task.priority === 'P0'
                                  ? 'bg-amber-50 text-amber-800 border-amber-300/80'
                                  : 'bg-[#F5EFE6] text-[#786B61] border-[#26201C]/10 hover:text-[#26201C]'
                              }`}
                            >
                              {task.priority === 'P0' ? '重要' : '普通'}
                            </button>
                            <div className="text-[13px] font-medium text-[#26201C] leading-snug break-words">
                              {task.title}
                            </div>
                          </div>
                        )}

                        <div className="text-[11px] text-[#786B61] mt-1 flex items-center gap-2">
                          <span>负责：{assigneeLabel}</span>
                          <span>·</span>
                          <span>
                            {task.status === 'RUNNING'
                              ? '正在电脑工位处理中…'
                              : isDone
                                ? task.mergedToBoard
                                  ? '已合入方案'
                                  : '已完成'
                                : task.status === 'FAILED'
                                  ? '上次失败，可重试'
                                  : '可拖给小人执行'}
                          </span>
                        </div>
                      </div>

                      <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition-opacity shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setEditingTaskId(task.id);
                            setEditingTaskTitle(task.title);
                          }}
                          title="编辑标题"
                          className="p-1 rounded-md text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTaskTarget(task)}
                          title="删除任务"
                          className="p-1 rounded-md text-[#786B61] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {task.outputSummary ? (
                      <div className="text-[12px] text-[#5C5047] bg-white/80 rounded-xl px-2.5 py-2 leading-relaxed line-clamp-3">
                        {task.outputSummary}
                      </div>
                    ) : null}

                    <div className="flex items-center justify-end gap-1.5 pt-0.5 flex-wrap">
                      {!isDone ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDispatchTask(task)}
                          className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#26201C] hover:bg-[#D97706] disabled:opacity-50 text-white text-[11px] font-medium transition-colors cursor-pointer"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          <span>
                            {task.status === 'RUNNING'
                              ? '执行中'
                              : task.status === 'FAILED'
                                ? '重跑'
                                : '派给小人做'}
                          </span>
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDispatchTask(task)}
                            className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#5C5047] text-[11px] font-medium transition-colors cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>重跑</span>
                          </button>
                          {!task.mergedToBoard ? (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleMergeTask(task)}
                              className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#2563EB]/10 hover:bg-[#2563EB] text-[#2563EB] hover:text-white text-[11px] font-semibold transition-colors cursor-pointer"
                            >
                              <FilePlus2 className="w-3 h-3" />
                              <span>合入方案文档</span>
                            </button>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              已写入方案
                            </span>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );

  // === 形态 2：可自由拖放的独立玻璃浮窗 ===
  if (chatPanelMode === 'floating') {
    return (
      <>
        <DraggableWindow
          id="studio-floating-chat"
          open
          onClose={() => setChatPanelMode('closed')}
          title={roomDetail.room.title}
          icon={<MessageCircle className="w-4 h-4 text-[#2563EB]" />}
          headerActions={
            <div className="flex items-center gap-1">
              <div className="inline-flex items-center p-0.5 rounded-full bg-[#26201C]/[0.06] text-[11px]">
                <button
                  type="button"
                  onClick={() => setSubTab('chat')}
                  className={`px-2 py-0.5 rounded-full font-semibold cursor-pointer ${
                    subTab === 'chat' ? 'bg-white text-[#26201C] shadow-2xs' : 'text-[#786B61]'
                  }`}
                >
                  讨论
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('tasks')}
                  className={`px-2 py-0.5 rounded-full font-semibold cursor-pointer ${
                    subTab === 'tasks' ? 'bg-white text-[#26201C] shadow-2xs' : 'text-[#786B61]'
                  }`}
                >
                  小任务{pendingTaskCount > 0 ? ` (${pendingTaskCount})` : ''}
                </button>
              </div>
              {toolbarExtra}
              <button
                type="button"
                onClick={() => setChatPanelMode('side')}
                title="停回右侧悬浮栏"
                className="p-1 rounded-lg text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 cursor-pointer"
              >
                <PanelRight className="w-3.5 h-3.5" />
              </button>
            </div>
          }
          defaultPosition="right"
          defaultSize={{ width: 416, height: 600 }}
          minSize={{ width: 340, height: 380 }}
          maxSize={{ width: 640, height: 820 }}
          persistKey="living-studio-chat-window-v7"
          backdrop="none"
          tone="glass"
          bodyClassName="!p-0 flex flex-col overflow-hidden"
        >
          {innerContent}
        </DraggableWindow>

        <ConfirmDialog
          id="confirm-delete-room-task"
          open={deleteTaskTarget !== null}
          title={`删除小任务「${deleteTaskTarget?.title ?? ''}」？`}
          description="删除后该条便签将从本场小任务列表中移除。"
          confirmLabel="确认删除"
          danger
          busy={deletingTask}
          onConfirm={handleConfirmDeleteTask}
          onCancel={() => setDeleteTaskTarget(null)}
        />
      </>
    );
  }

  // === 形态 3：默认右侧暖白磨砂圆角悬浮卡片（与顶栏/底栏共享唯一 CSS 宽变量，四周留 14px 呼吸边距） ===
  return (
    <>
      <aside
        style={{ width: 'var(--studio-side-chat-w)' }}
        className="fixed top-3.5 right-3.5 bottom-3.5 max-w-[calc(100vw-28px)] rounded-[24px] warm-glass-strong z-[88] flex flex-col overflow-hidden animate-warm-slide-right"
      >
        {innerContent}
      </aside>

      <ConfirmDialog
        id="confirm-delete-room-task"
        open={deleteTaskTarget !== null}
        title={`删除小任务「${deleteTaskTarget?.title ?? ''}」？`}
        description="删除后该条便签将从本场小任务列表中移除。"
        confirmLabel="确认删除"
        danger
        busy={deletingTask}
        onConfirm={handleConfirmDeleteTask}
        onCancel={() => setDeleteTaskTarget(null)}
      />
    </>
  );
}
