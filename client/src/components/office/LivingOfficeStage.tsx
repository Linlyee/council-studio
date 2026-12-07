import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type {
  ModelProviderDTO,
  OfficeActorState,
  RoleDTO,
  RoomDetailDTO,
  RoomParticipantDTO,
} from '@shared/types';
import { resolveCharacterAppearance } from './CharacterCatalog';
import {
  OfficeCharacterFigure,
  hasPoseTopBadge,
  type AmbientLightingMode,
  type CharacterPose,
} from './OfficeCharacterFigure';
import { StageReactionLayer } from './StageReactionLayer';
import { ActorQuickCard } from './ActorQuickCard';
import {
  COFFEE_STEAM_ANCHOR,
  STUDIO_ZONES,
  STUDIO_ZONE_LIST,
  TABLE_CENTER_SPEAKER_SLOT,
  WHITEBOARD_INTERACT_RECT,
  computeSafeWalkPlan,
  detectDropZone,
  pickZoneSlot,
  resolveNonOverlappingPositions,
  type StudioZoneId,
} from './studioZones';
import {
  PICKUP_BUBBLES,
  applyManualDropToZone,
  createInitialLivingAgents,
  reconcileLivingAgents,
  tickAutonomousLife,
  type AutonomousActivity,
  type LivingActorAgent,
} from './autonomousLifeEngine';
import './office-animations.css';

export interface LivingOfficeStageProps {
  roomDetail: RoomDetailDTO | null;
  roles: RoleDTO[];
  providers: ModelProviderDTO[];
  selectedDraftRoleIds: string[];
  autonomousLifeEnabled: boolean;
  highlightedTurnId: string | null;
  /** 右侧对话抽屉是否展开（用于平滑调整舞台焦点视觉舒适度，绝不出现灰白死框） */
  chatOpen: boolean;
  /** 三时光照氛围：afternoon 午后暖阳（默认）| sunset 落日橘金 | night 深夜温暖台灯 */
  ambientLighting?: AmbientLightingMode;
  /** 电影回放模式：传入历史发言 turnId 时在舞台临时编排该条发言与倾听互动 */
  replayTurnId?: string | null;
  /** 外部定位聚焦角色（如对话流点击「定位小人」时同步点亮 3D 小人蓝环与高 zIndex） */
  focusedRoleId?: string | null;
  onClearFocusedRole?: () => void;
  onOpenDocument: () => void;
  onOpenTeam: () => void;
  onMentionRole: (roleName: string) => void;
  onAssignTaskToRole: (roleId: string, title: string) => Promise<void> | void;
  onSwitchRoleModel: (roleId: string, providerId: string | null) => Promise<void> | void;
  onFocusTurn?: (turnId: string) => void;
}

interface StageActorRenderNode {
  roleId: string;
  role: RoleDTO;
  participant: RoomParticipantDTO | null;
  shortName: string;
  xPct: number;
  yPct: number;
  facing: 'left' | 'right';
  pose: CharacterPose;
  bubble?: string;
  statusText: string;
  stanceColor?: string;
  targetRoleId?: string;
  replayFocus?: boolean;
  isBusy: boolean;
  zone: StudioZoneId;
  slotIndex: number;
}

interface WalkMotionState {
  currentX: number;
  currentY: number;
  targetX: number;
  targetY: number;
  facing: 'left' | 'right';
  isWalking: boolean;
  durationMs: number;
}

interface ActivePickupDrag {
  roleId: string;
  xPct: number;
  yPct: number;
  hoveredZone: StudioZoneId;
  pickupBubble: string;
}

function getShortName(fullName: string): string {
  const part = fullName.split(/[·\-—(（]/)[0]?.trim();
  return part && part.length <= 8 ? part : fullName.slice(0, 8);
}

function stripBoardLine(raw: string, maxChars = 24): string {
  const clean = (raw || '')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  return clean.length > maxChars ? `${clean.slice(0, maxChars)}…` : clean;
}

function mapAutonomousToPose(activity: AutonomousActivity): CharacterPose {
  switch (activity) {
    case 'typing':
      return 'typing';
    case 'coffee':
      return 'coffee';
    case 'whiteboard':
      return 'presenting';
    case 'huddle':
      return 'coordinating';
    case 'walking':
      return 'walking';
    default:
      return 'idle';
  }
}

function mapAutonomousStatus(activity: AutonomousActivity): string {
  switch (activity) {
    case 'typing':
      return '在电脑工位查资料打字';
    case 'coffee':
      return '在咖啡角歇会儿喝热饮';
    case 'whiteboard':
      return '在大白板前理思路';
    case 'huddle':
      return '正和小伙伴轻声聊点子';
    default:
      return '在圆桌边轻松待命';
  }
}

function mapLiveActivityStatus(activity: OfficeActorState['activity']): string {
  switch (activity) {
    case 'thinking':
      return '正在认真构思想法';
    case 'speaking':
      return '正在围桌分享观点';
    case 'presenting':
      return '正在大白板前讲方案';
    case 'writing_board':
      return '正在把共识写上白板';
    case 'coordinating':
      return '正和伙伴凑头细化细节';
    case 'responding':
      return '正在倾听并回应';
    default:
      return '在席旁听待命';
  }
}

function mapLiveActivityToPose(activity: OfficeActorState['activity']): CharacterPose {
  if (activity === 'writing_board') return 'writing_board';
  if (activity === 'presenting') return 'presenting';
  if (activity === 'coordinating') return 'coordinating';
  if (activity === 'speaking') return 'speaking';
  if (activity === 'thinking') return 'thinking';
  if (activity === 'responding') return 'responding';
  return 'idle';
}

function isRunStageActive(stage?: string | null): boolean {
  if (!stage) return false;
  return (
    stage === 'INTAKE' ||
    stage === 'PLAN_REVIEW' ||
    stage === 'ROUNDTABLE_PITCH' ||
    stage === 'EXECUTE' ||
    stage === 'ROUNDTABLE_DEBATE' ||
    stage === 'CROSS_REVIEW' ||
    stage === 'SYNTHESIZE'
  );
}

/**
 * 满屏治愈系 3D 活工作室舞台 (LivingOfficeStage · Warm 3D Living Studio)
 *
 * - 满视口铺展温暖奶油 16:9 建筑微缩工作室，告别四周死板灰白盒与重叠底栏；
 * - 支持亲手拎起拖拽任意 3D 小人（悬空晃脚 + 萌系惊呼 + 4 分区暖光落点框 + Q 弹落地 + 放伙伴身旁触发双人打招呼彩蛋）；
 * - 内置 60fps 零 Token 自主生态模式（打字点亮屏幕暖光、圆桌凑头聊点子、大白板理思路、咖啡角歇会儿）；
 * - 真实讨论或派活触发时全员瞬间切入工作模式，并支持 HTML5 便签卡拖放到小人身上派活；
 * - 单击任意小人就近浮出可拖拽暖奶油名片 ActorQuickCard（1 秒换模型 / 跟他聊 / 原地派个小活）。
 */
export function LivingOfficeStage({
  roomDetail,
  roles,
  providers,
  selectedDraftRoleIds,
  autonomousLifeEnabled,
  highlightedTurnId,
  chatOpen,
  ambientLighting = 'afternoon',
  replayTurnId = null,
  focusedRoleId = null,
  onClearFocusedRole,
  onOpenDocument,
  onOpenTeam,
  onMentionRole,
  onAssignTaskToRole,
  onSwitchRoleModel,
}: LivingOfficeStageProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [stageBox, setStageBox] = useState({ width: 1200, height: 675 });

  // 角色点击名片状态
  const [selectedActor, setSelectedActor] = useState<{
    roleId: string;
    anchor: { x: number; y: number };
  } | null>(null);
  const [switchingRoleId, setSwitchingRoleId] = useState<string | null>(null);

  // 亲手拎起拖拽小人状态、落地 Q 弹与新入场小人软萌轻跃过渡
  const [pickupDrag, setPickupDrag] = useState<ActivePickupDrag | null>(null);
  const [justDroppedIds, setJustDroppedIds] = useState<Record<string, boolean>>({});
  const [enteringRoleIds, setEnteringRoleIds] = useState<Record<string, boolean>>({});
  const [taskDropRoleId, setTaskDropRoleId] = useState<string | null>(null);
  const isMountedRef = useRef(true);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const dropBounceTimersRef = useRef<Map<string, number>>(new Map());
  const enteringTimersRef = useRef<Map<string, number>>(new Map());
  const knownRoleIdsRef = useRef<Set<string>>(new Set());
  const knownRoomKeyRef = useRef<string | null | undefined>(undefined);
  const lastPointerTapAtRef = useRef(0);
  const lastDragEndAtRef = useRef(0);
  const onClearFocusedRoleRef = useRef(onClearFocusedRole);
  onClearFocusedRoleRef.current = onClearFocusedRole;

  // 走动过渡状态机（按距离自适应时长 + 绕桌过道拐点）
  const [walkStates, setWalkStates] = useState<Record<string, WalkMotionState>>({});
  const walkTimersRef = useRef<Map<string, Set<number>>>(new Map());
  const prevTargetRef = useRef<Record<string, { xPct: number; yPct: number }>>({});

  // 清理单个角色所有待执行的步行定时器
  const clearWalkTimers = useCallback((roleId: string) => {
    const existing = walkTimersRef.current.get(roleId);
    if (!existing) return;
    existing.forEach((id) => window.clearTimeout(id));
    existing.clear();
    walkTimersRef.current.delete(roleId);
  }, []);

  // 注册步行定时器并在触发到期时自动从 Set/Map 中移除，避免长会话内存积累
  const scheduleWalkTimer = useCallback(
    (roleId: string, fn: () => void, delayMs: number) => {
      let set = walkTimersRef.current.get(roleId);
      if (!set) {
        set = new Set<number>();
        walkTimersRef.current.set(roleId, set);
      }
      const timerId = window.setTimeout(() => {
        const currentSet = walkTimersRef.current.get(roleId);
        if (currentSet) {
          currentSet.delete(timerId);
          if (currentSet.size === 0) {
            walkTimersRef.current.delete(roleId);
          }
        }
        if (!isMountedRef.current) return;
        fn();
      }, delayMs);
      set.add(timerId);
    },
    [],
  );

  // 角色查询表与在场名单
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const activeParticipants = useMemo(() => {
    if (roomDetail && roomDetail.room.participants && roomDetail.room.participants.length > 0) {
      return [...roomDetail.room.participants]
        .sort((a, b) => a.joinOrder - b.joinOrder)
        .map((p) => {
          const role = p.role ?? roleMap.get(p.roleId);
          return role ? { roleId: p.roleId, role, participant: p } : null;
        })
        .filter((x): x is { roleId: string; role: RoleDTO; participant: RoomParticipantDTO } => Boolean(x));
    }

    const draftIds =
      selectedDraftRoleIds.length > 0
        ? selectedDraftRoleIds
        : roles.slice(0, 4).map((r) => r.id);

    return draftIds
      .map((id) => {
        const role = roleMap.get(id);
        return role ? { roleId: role.id, role, participant: null } : null;
      })
      .filter((x): x is { roleId: string; role: RoleDTO; participant: null } => Boolean(x));
  }, [roomDetail, selectedDraftRoleIds, roles, roleMap]);

  const activeRoleIds = useMemo(
    () => activeParticipants.map((p) => p.roleId),
    [activeParticipants],
  );
  const activeRoleIdsKey = activeRoleIds.join('|');

  // 自主生态引擎状态（同步镜像至 livingAgentsRef 供拖拽落地纯计算读取）
  const [livingAgents, setLivingAgents] = useState<Record<string, LivingActorAgent>>(() =>
    createInitialLivingAgents(activeRoleIds),
  );
  const livingAgentsRef = useRef(livingAgents);
  livingAgentsRef.current = livingAgents;

  // 参会名单变化时平滑同步自主生态成员
  useEffect(() => {
    setLivingAgents((prev) =>
      Object.keys(prev).length === 0
        ? createInitialLivingAgents(activeRoleIds)
        : reconcileLivingAgents(prev, activeRoleIds),
    );
  }, [activeRoleIdsKey]);

  // 检测当前房间是否处于真实讨论 / 流式吐字 / 执行小任务状态
  const activeRun = roomDetail?.activeRun ?? null;
  const blackboard = activeRun?.blackboard ?? null;
  const isDiscussionBusy = useMemo(() => {
    if (!roomDetail) return false;
    if (isRunStageActive(activeRun?.stage)) return true;
    if (roomDetail.turns.some((t) => t.status === 'STREAMING')) return true;
    if (roomDetail.tasks.some((t) => t.status === 'RUNNING')) return true;
    return false;
  }, [roomDetail, activeRun?.stage]);

  // 同房间或待命态下动态增减成员时，为新拉入的小人触发 460ms 软萌 Q 弹轻跃入场（切换房间不乱蹦）
  const currentRoomKey = roomDetail?.room.id ?? '__draft__';
  useEffect(() => {
    if (knownRoomKeyRef.current !== currentRoomKey) {
      knownRoomKeyRef.current = currentRoomKey;
      knownRoleIdsRef.current = new Set(activeRoleIds);
      setEnteringRoleIds({});
      return;
    }

    const added: string[] = [];
    for (const id of activeRoleIds) {
      if (!knownRoleIdsRef.current.has(id)) {
        added.push(id);
      }
    }
    knownRoleIdsRef.current = new Set(activeRoleIds);

    if (added.length === 0) return;

    setEnteringRoleIds((prev) => {
      const next = { ...prev };
      for (const id of added) next[id] = true;
      return next;
    });

    for (const id of added) {
      const oldTimer = enteringTimersRef.current.get(id);
      if (oldTimer) window.clearTimeout(oldTimer);
      const timerId = window.setTimeout(() => {
        enteringTimersRef.current.delete(id);
        if (!isMountedRef.current) return;
        setEnteringRoleIds((prev) => {
          if (!prev[id]) return prev;
          const copy = { ...prev };
          delete copy[id];
          return copy;
        });
      }, 480);
      enteringTimersRef.current.set(id, timerId);
    }
  }, [currentRoomKey, activeRoleIdsKey]);

  // 自主生态模式主循环（仅在空闲 + 非电影回放 + autonomousLifeEnabled 开启时运行，零 Token 消耗）
  useEffect(() => {
    if (
      !autonomousLifeEnabled ||
      isDiscussionBusy ||
      Boolean(replayTurnId) ||
      activeRoleIds.length === 0
    ) {
      return;
    }
    const timer = window.setInterval(() => {
      setLivingAgents((prev) => tickAutonomousLife(prev, activeRoleIds, Date.now()));
    }, 1600);
    return () => window.clearInterval(timer);
  }, [autonomousLifeEnabled, isDiscussionBusy, replayTurnId, activeRoleIdsKey]);

  // 监听外层视口大小（扣减右侧聊栏让位 padding），精确按 16:9 满画幅呈现
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cs = window.getComputedStyle(el);
      const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const availW = Math.max(320, rect.width - padX);
      const availH = Math.max(240, rect.height - padY);
      const fitW = Math.min(availW, availH * (16 / 9));
      const fitH = fitW * (9 / 16);
      setStageBox({
        width: Math.max(480, Math.round(fitW)),
        height: Math.max(270, Math.round(fitH)),
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // padding 过渡 300ms 结束后再校准一次，确保左侧净空严格居中
    const settleTimer = window.setTimeout(measure, 320);
    return () => {
      window.clearTimeout(settleTimer);
      ro.disconnect();
    };
  }, [chatOpen]);

  // 卸载时仅做纯监听解绑与定时器清空，绝不触发落地逻辑或新建定时器
  useEffect(() => {
    isMountedRef.current = true;
    const walkTimers = walkTimersRef.current;
    const dropTimers = dropBounceTimersRef.current;
    const enteringTimers = enteringTimersRef.current;
    return () => {
      isMountedRef.current = false;
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
      for (const set of walkTimers.values()) {
        set.forEach((id) => window.clearTimeout(id));
        set.clear();
      }
      walkTimers.clear();
      for (const id of dropTimers.values()) {
        window.clearTimeout(id);
      }
      dropTimers.clear();
      for (const id of enteringTimers.values()) {
        window.clearTimeout(id);
      }
      enteringTimers.clear();
    };
  }, []);

  // 切换房间时关闭旧小人名片并清除外部定位聚焦
  useEffect(() => {
    setSelectedActor(null);
    onClearFocusedRoleRef.current?.();
  }, [roomDetail?.room.id]);

  // 点击名片与角色外部任意区域或按 Esc 时流畅关闭 ActorQuickCard 并清除外部定位聚焦
  useEffect(() => {
    if (!selectedActor && !focusedRoleId) return;
    const onOutsidePointerDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('[data-actor-node="true"]') ||
        target.closest('[data-draggable-window-id^="actor-quick-card-"]')
      ) {
        return;
      }
      setSelectedActor(null);
      onClearFocusedRoleRef.current?.();
    };
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onClearFocusedRoleRef.current?.();
      }
    };
    window.addEventListener('pointerdown', onOutsidePointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onOutsidePointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [selectedActor, focusedRoleId]);

  // 电影回放模式：查找正在回放的历史发言与被回应同伴
  const activeReplayTurn = useMemo(() => {
    if (!replayTurnId || !roomDetail) return null;
    return roomDetail.turns.find((t) => t.id === replayTurnId) ?? null;
  }, [replayTurnId, roomDetail]);

  const isReplayMode = Boolean(activeReplayTurn && !isDiscussionBusy);

  // 计算每位在场小人的逻辑目标状态（电影回放 / 真实运行 / 高亮历史句 / 自主生态四层融合）
  const targetNodes = useMemo<StageActorRenderNode[]>(() => {
    // 优先级 0：电影回放编排（发言主角走上白板/圆桌 C 位，被回应同伴自动面向主角并轻亮聚焦环，其余围桌倾听）
    if (isReplayMode && activeReplayTurn && roomDetail) {
      const speakerRoleId = activeReplayTurn.roleId;
      const isBoardStage =
        activeReplayTurn.stage === 'ROUNDTABLE_PITCH' ||
        activeReplayTurn.stage === 'SYNTHESIZE' ||
        activeReplayTurn.stage === 'INTAKE';

      // 解析该条回放发言是否回应了某位同伴（结构化字段 > 文本 @/点名 > 同场紧邻前一条角色发言）
      let replyTargetRoleId: string | undefined;
      const payload = activeReplayTurn.structuredPayload;
      if (payload && typeof payload === 'object') {
        const rawTarget =
          (typeof payload.targetRoleId === 'string' && payload.targetRoleId) ||
          (typeof payload.replyToRoleId === 'string' && payload.replyToRoleId) ||
          '';
        if (
          rawTarget &&
          rawTarget !== speakerRoleId &&
          activeParticipants.some((p) => p.roleId === rawTarget)
        ) {
          replyTargetRoleId = rawTarget;
        }
      }

      if (!replyTargetRoleId && activeReplayTurn.contentText) {
        const textHead = activeReplayTurn.contentText.slice(0, 80);
        for (const candidate of activeParticipants) {
          if (candidate.roleId === speakerRoleId) continue;
          const candShort = getShortName(candidate.role.name);
          if (candShort && (textHead.includes(`@${candShort}`) || textHead.includes(candShort))) {
            replyTargetRoleId = candidate.roleId;
            break;
          }
        }
      }

      if (!replyTargetRoleId && speakerRoleId) {
        const turnIdx = roomDetail.turns.findIndex((t) => t.id === activeReplayTurn.id);
        for (let i = turnIdx - 1; i >= 0; i -= 1) {
          const prevTurn = roomDetail.turns[i];
          if (
            prevTurn.roleId &&
            prevTurn.roleId !== speakerRoleId &&
            activeParticipants.some((p) => p.roleId === prevTurn.roleId)
          ) {
            replyTargetRoleId = prevTurn.roleId;
            break;
          }
        }
      }

      const speakerSlot = isBoardStage
        ? pickZoneSlot('whiteboard', 0)
        : TABLE_CENTER_SPEAKER_SLOT;

      // 给非主角成员依次安排不重叠的圆桌双环倾听位（被回应同伴优先落前弧靠近主角位）
      const listenerSlots = [0, 2, 3, 4, 5, 6, 1, 7, 8, 9, 10, 11];
      let listenerCursor = 0;

      const replayNodes: StageActorRenderNode[] = activeParticipants.map((item) => {
        const appearance = resolveCharacterAppearance(
          item.roleId,
          item.role.avatar,
          item.role.roleType,
        );
        const shortName = getShortName(item.role.name);

        if (item.roleId === speakerRoleId) {
          const replayQuote =
            stripBoardLine(activeReplayTurn.contentText, 30) || '正在重演这一段发言';
          return {
            roleId: item.roleId,
            role: item.role,
            participant: item.participant,
            shortName,
            xPct: speakerSlot.xPct,
            yPct: speakerSlot.yPct,
            facing: replyTargetRoleId ? 'left' : speakerSlot.facing,
            pose: isBoardStage ? 'presenting' : 'speaking',
            bubble: replayQuote,
            statusText: isBoardStage ? '电影回放 · 白板主讲' : '电影回放 · C 位发言',
            stanceColor: appearance.accentColor,
            targetRoleId: replyTargetRoleId,
            replayFocus: true,
            isBusy: true,
            zone: isBoardStage ? 'whiteboard' : 'table',
            slotIndex: 0,
          };
        }

        if (item.roleId === replyTargetRoleId) {
          const partnerSlotIdx = 0;
          const partnerSlot = pickZoneSlot('table', partnerSlotIdx);
          return {
            roleId: item.roleId,
            role: item.role,
            participant: item.participant,
            shortName,
            xPct: partnerSlot.xPct,
            yPct: partnerSlot.yPct,
            facing: partnerSlot.xPct <= speakerSlot.xPct ? 'right' : 'left',
            pose: 'responding',
            statusText: '电影回放 · 倾听回应中',
            stanceColor: appearance.accentColor,
            replayFocus: true,
            isBusy: true,
            zone: 'table',
            slotIndex: partnerSlotIdx,
          };
        }

        // 跳过已被 replyTargetRoleId 占用的槽位 0
        let chosenSlotIdx = listenerSlots[listenerCursor % listenerSlots.length];
        listenerCursor += 1;
        if (replyTargetRoleId && chosenSlotIdx === 0) {
          chosenSlotIdx = listenerSlots[listenerCursor % listenerSlots.length];
          listenerCursor += 1;
        }
        const seat = pickZoneSlot('table', chosenSlotIdx);
        return {
          roleId: item.roleId,
          role: item.role,
          participant: item.participant,
          shortName,
          xPct: seat.xPct,
          yPct: seat.yPct,
          facing: seat.xPct <= speakerSlot.xPct ? 'right' : 'left',
          pose: 'idle',
          statusText: '电影回放 · 围桌倾听',
          stanceColor: appearance.accentColor,
          isBusy: false,
          zone: 'table',
          slotIndex: chosenSlotIdx,
        };
      });

      return resolveNonOverlappingPositions(
        replayNodes.map((n) => ({
          ...n,
          anchorPriority: Boolean(n.replayFocus),
        })),
      );
    }

    const sseActors = blackboard?.officeActors ?? [];
    const sseMap = new Map<string, OfficeActorState>(
      sseActors.map((a) => [a.roleId, a]),
    );

    const runningTaskByRole = new Map<string, string>();
    for (const task of roomDetail?.tasks ?? []) {
      if (task.status === 'RUNNING' && task.assigneeRoleId) {
        runningTaskByRole.set(task.assigneeRoleId, task.title);
      }
    }

    const highlightedTurn = highlightedTurnId
      ? roomDetail?.turns.find((t) => t.id === highlightedTurnId) ?? null
      : null;

    // 统计真实工作态下各区占用顺序，确保任何多人并行场景都零重合、宽间距
    const taskOrder: string[] = [];
    const wbOrder: string[] = [];
    const huddleOrder: string[] = [];
    const deskThinkOrder: string[] = [];
    for (const item of activeParticipants) {
      if (runningTaskByRole.has(item.roleId)) {
        taskOrder.push(item.roleId);
        continue;
      }
      if (!isDiscussionBusy) continue;
      const live = sseMap.get(item.roleId);
      if (
        live?.zone === 'whiteboard' ||
        live?.activity === 'presenting' ||
        live?.activity === 'writing_board'
      ) {
        wbOrder.push(item.roleId);
      } else if (live?.zone === 'huddle' || live?.activity === 'coordinating') {
        huddleOrder.push(item.roleId);
      } else if (live?.activity === 'thinking') {
        deskThinkOrder.push(item.roleId);
      }
    }

    const rawNodes: StageActorRenderNode[] = activeParticipants.map((item, idx) => {
      const appearance = resolveCharacterAppearance(
        item.roleId,
        item.role.avatar,
        item.role.roleType,
      );
      const shortName = getShortName(item.role.name);
      const runningTaskTitle = runningTaskByRole.get(item.roleId);
      const live = sseMap.get(item.roleId);

      // 优先级 1：正在执行被派发的自定义小活 → 顺序分配不重叠的零穿模工位（超出 4 人自动延展到圆桌）
      if (runningTaskTitle) {
        const orderIdx = Math.max(0, taskOrder.indexOf(item.roleId));
        const useDesk = orderIdx < STUDIO_ZONES.desk.slots.length;
        const zone: StudioZoneId = useDesk ? 'desk' : 'table';
        const slotIdx = useDesk
          ? orderIdx
          : (orderIdx - STUDIO_ZONES.desk.slots.length) % STUDIO_ZONES.table.slots.length;
        const slot = pickZoneSlot(zone, slotIdx);
        return {
          roleId: item.roleId,
          role: item.role,
          participant: item.participant,
          shortName,
          xPct: slot.xPct,
          yPct: slot.yPct,
          facing: slot.facing,
          pose: 'typing',
          bubble: `⌨️ 正在做：${stripBoardLine(runningTaskTitle, 16)}`,
          statusText: '正在工位赶这个小活',
          stanceColor: appearance.accentColor,
          isBusy: true,
          zone,
          slotIndex: slotIdx,
        };
      }

      // 优先级 2：真实圆桌/多模型讨论运行中
      if (isDiscussionBusy && live) {
        let zone: StudioZoneId = 'table';
        let slotIdx = idx;
        if (wbOrder.includes(item.roleId)) {
          const wbIdx = wbOrder.indexOf(item.roleId);
          if (wbIdx < STUDIO_ZONES.whiteboard.slots.length) {
            zone = 'whiteboard';
            slotIdx = wbIdx;
          } else {
            zone = 'table';
            slotIdx = wbIdx % STUDIO_ZONES.table.slots.length;
          }
        } else if (huddleOrder.includes(item.roleId)) {
          const hudIdx = huddleOrder.indexOf(item.roleId);
          if (hudIdx < STUDIO_ZONES.lounge.slots.length) {
            zone = 'lounge';
            slotIdx = hudIdx;
          } else {
            zone = 'table';
            slotIdx = hudIdx % STUDIO_ZONES.table.slots.length;
          }
        } else if (live.activity === 'thinking') {
          const thinkIdx = deskThinkOrder.indexOf(item.roleId);
          if (thinkIdx >= 0 && thinkIdx % 2 === 1) {
            const deskSlotIdx = Math.floor(thinkIdx / 2) + taskOrder.length;
            if (deskSlotIdx < STUDIO_ZONES.desk.slots.length) {
              zone = 'desk';
              slotIdx = deskSlotIdx;
            }
          }
        }
        const slot = pickZoneSlot(zone, slotIdx);
        const pose =
          zone === 'desk' && live.activity === 'thinking'
            ? 'typing'
            : mapLiveActivityToPose(live.activity);

        return {
          roleId: item.roleId,
          role: item.role,
          participant: item.participant,
          shortName,
          xPct: slot.xPct,
          yPct: slot.yPct,
          facing: slot.facing,
          pose,
          bubble: live.speechBubble ? stripBoardLine(live.speechBubble, 28) : undefined,
          statusText: mapLiveActivityStatus(live.activity),
          stanceColor: appearance.accentColor,
          targetRoleId: live.targetRoleId,
          isBusy: live.activity !== 'idle',
          zone,
          slotIndex: slotIdx,
        };
      }

      // 优先级 3：用户在右侧对话栏点了某条历史发言，高亮该角色在圆桌/白板发言态
      if (highlightedTurn && highlightedTurn.roleId === item.roleId) {
        const isPitchOrFinal =
          highlightedTurn.stage === 'ROUNDTABLE_PITCH' ||
          highlightedTurn.stage === 'SYNTHESIZE' ||
          highlightedTurn.stage === 'INTAKE';
        const zone: StudioZoneId = isPitchOrFinal ? 'whiteboard' : 'table';
        const slot = pickZoneSlot(zone, isPitchOrFinal ? 0 : idx);
        return {
          roleId: item.roleId,
          role: item.role,
          participant: item.participant,
          shortName,
          xPct: slot.xPct,
          yPct: slot.yPct,
          facing: slot.facing,
          pose: isPitchOrFinal ? 'presenting' : 'speaking',
          bubble: stripBoardLine(highlightedTurn.contentText, 28) || '刚才我提了这条想法',
          statusText: '正在回顾他的这条发言',
          stanceColor: appearance.accentColor,
          isBusy: true,
          zone,
          slotIndex: isPitchOrFinal ? 0 : idx,
        };
      }

      // 优先级 4：自主生态模式（活体日常）或关闭时的安稳围桌待命
      const agent = livingAgents[item.roleId];
      if (agent) {
        return {
          roleId: item.roleId,
          role: item.role,
          participant: item.participant,
          shortName,
          xPct: agent.xPct,
          yPct: agent.yPct,
          facing: agent.facing,
          pose: autonomousLifeEnabled ? mapAutonomousToPose(agent.activity) : 'idle',
          bubble: autonomousLifeEnabled ? agent.bubble : undefined,
          statusText: autonomousLifeEnabled
            ? mapAutonomousStatus(agent.activity)
            : '在席安静待命',
          stanceColor: appearance.accentColor,
          targetRoleId: agent.partnerRoleId,
          isBusy: agent.activity === 'huddle' || agent.activity === 'typing',
          zone: agent.zone,
          slotIndex: agent.slotIndex,
        };
      }

      const fallbackSlot = pickZoneSlot('table', idx);
      return {
        roleId: item.roleId,
        role: item.role,
        participant: item.participant,
        shortName,
        xPct: fallbackSlot.xPct,
        yPct: fallbackSlot.yPct,
        facing: fallbackSlot.facing,
        pose: 'idle',
        statusText: '在席安静待命',
        stanceColor: appearance.accentColor,
        isBusy: false,
        zone: 'table',
        slotIndex: idx,
      };
    });

    // 统一经过硬性家具禁区投影 + 16 轮全局最小间距排斥解算，算法级保证 0 踩家具、0 挡脸挡名牌
    return resolveNonOverlappingPositions(
      rawNodes.map((n) => ({
        ...n,
        anchorPriority:
          n.pose === 'speaking' ||
          n.pose === 'presenting' ||
          n.pose === 'writing_board',
      })),
    );
  }, [
    isReplayMode,
    activeReplayTurn,
    roomDetail,
    activeParticipants,
    blackboard?.officeActors,
    isDiscussionBusy,
    highlightedTurnId,
    livingAgents,
    autonomousLifeEnabled,
  ]);

  // 监测目标坐标变更，自动驱动过道绕行 + 距离自适应步行状态机
  useEffect(() => {
    const activeNodeIds = new Set(targetNodes.map((n) => n.roleId));
    for (const trackedId of Array.from(walkTimersRef.current.keys())) {
      if (!activeNodeIds.has(trackedId)) {
        clearWalkTimers(trackedId);
      }
    }

    for (const node of targetNodes) {
      if (pickupDrag?.roleId === node.roleId) continue;

      const prev = prevTargetRef.current[node.roleId];
      if (!prev) {
        prevTargetRef.current[node.roleId] = { xPct: node.xPct, yPct: node.yPct };
        setWalkStates((s) => ({
          ...s,
          [node.roleId]: {
            currentX: node.xPct,
            currentY: node.yPct,
            targetX: node.xPct,
            targetY: node.yPct,
            facing: node.facing,
            isWalking: false,
            durationMs: 0,
          },
        }));
        continue;
      }

      const dist = Math.hypot(node.xPct - prev.xPct, node.yPct - prev.yPct);
      if (dist < 1.2) {
        // 仅微调朝向
        setWalkStates((s) => {
          const cur = s[node.roleId];
          if (!cur || cur.isWalking || cur.facing === node.facing) return s;
          return { ...s, [node.roleId]: { ...cur, facing: node.facing } };
        });
        continue;
      }

      prevTargetRef.current[node.roleId] = { xPct: node.xPct, yPct: node.yPct };

      // 清理旧步行定时器
      clearWalkTimers(node.roleId);

      const plan = computeSafeWalkPlan(prev, { xPct: node.xPct, yPct: node.yPct });

      if (plan.waypoint) {
        const leg1Ms = Math.round(plan.totalDurationMs * 0.48);
        const leg2Ms = Math.max(240, plan.totalDurationMs - leg1Ms);
        const wp = plan.waypoint;

        setWalkStates((s) => ({
          ...s,
          [node.roleId]: {
            currentX: wp.xPct,
            currentY: wp.yPct,
            targetX: node.xPct,
            targetY: node.yPct,
            facing: wp.xPct < prev.xPct ? 'left' : 'right',
            isWalking: true,
            durationMs: leg1Ms,
          },
        }));

        scheduleWalkTimer(
          node.roleId,
          () => {
            setWalkStates((s) => ({
              ...s,
              [node.roleId]: {
                currentX: node.xPct,
                currentY: node.yPct,
                targetX: node.xPct,
                targetY: node.yPct,
                facing: node.xPct < wp.xPct ? 'left' : 'right',
                isWalking: true,
                durationMs: leg2Ms,
              },
            }));
          },
          leg1Ms,
        );

        scheduleWalkTimer(
          node.roleId,
          () => {
            setWalkStates((s) => {
              const cur = s[node.roleId];
              if (!cur) return s;
              return {
                ...s,
                [node.roleId]: {
                  ...cur,
                  facing: node.facing,
                  isWalking: false,
                  durationMs: 0,
                },
              };
            });
          },
          leg1Ms + leg2Ms + 30,
        );
      } else {
        const dur = Math.max(380, plan.totalDurationMs);
        setWalkStates((s) => ({
          ...s,
          [node.roleId]: {
            currentX: node.xPct,
            currentY: node.yPct,
            targetX: node.xPct,
            targetY: node.yPct,
            facing: node.xPct < prev.xPct ? 'left' : 'right',
            isWalking: true,
            durationMs: dur,
          },
        }));

        scheduleWalkTimer(
          node.roleId,
          () => {
            setWalkStates((s) => {
              const cur = s[node.roleId];
              if (!cur) return s;
              return {
                ...s,
                [node.roleId]: {
                  ...cur,
                  facing: node.facing,
                  isWalking: false,
                  durationMs: 0,
                },
              };
            });
          },
          dur + 30,
        );
      }
    }
  }, [targetNodes, pickupDrag?.roleId, clearWalkTimers, scheduleWalkTimer]);

  // 亲手拎起拖拽 3D 小人（Pointer Events，移动 >= 8px 悬空拎起；移动 < 8px 松手 100% 稳定弹出小人名片）
  const handleActorPointerDown = useCallback(
    (node: StageActorRenderNode) => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      if (dragCleanupRef.current) {
        dragCleanupRef.current();
        setPickupDrag(null);
      }

      const captureEl = e.currentTarget;
      const pointerId = e.pointerId;
      const startClientX = e.clientX;
      const startClientY = e.clientY;
      let isPickedUp = false;
      let cleaned = false;
      let latestPct = { xPct: node.xPct, yPct: node.yPct };
      const pickupLine =
        PICKUP_BUBBLES[Math.floor(Math.random() * PICKUP_BUBBLES.length)];

      const prevSelect = document.body.style.userSelect;

      const toStagePct = (clientX: number, clientY: number) => {
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return latestPct;
        // 脚底略下于鼠标抓点，宛如捏住小人后颈/头顶拎起
        const xPct = Math.max(
          8,
          Math.min(92, ((clientX - rect.left) / rect.width) * 100),
        );
        const yPct = Math.max(
          24,
          Math.min(85, ((clientY - rect.top + 28) / rect.height) * 100),
        );
        return { xPct, yPct };
      };

      const onMove = (ev: PointerEvent) => {
        if (cleaned || !isMountedRef.current) return;
        const moved = Math.hypot(
          ev.clientX - startClientX,
          ev.clientY - startClientY,
        );
        if (!isPickedUp) {
          if (moved < 8) return;
          isPickedUp = true;
          document.body.style.userSelect = 'none';
          setSelectedActor(null);
          onClearFocusedRoleRef.current?.();
          try {
            captureEl.setPointerCapture(pointerId);
          } catch {
            // 忽略合成事件异常
          }
          // 立刻打断该小人正在进行的步行定时器
          clearWalkTimers(node.roleId);
        }

        latestPct = toStagePct(ev.clientX, ev.clientY);
        const hoveredZone = detectDropZone(latestPct.xPct, latestPct.yPct);
        setPickupDrag({
          roleId: node.roleId,
          xPct: latestPct.xPct,
          yPct: latestPct.yPct,
          hoveredZone,
          pickupBubble: pickupLine,
        });
      };

      // 纯解绑函数：只移除监听、释放捕获与恢复选择态，绝不触发落地逻辑、setState 或新定时器
      const cleanupDragListeners = () => {
        if (cleaned) return;
        cleaned = true;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
        try {
          if (captureEl.hasPointerCapture(pointerId)) {
            captureEl.releasePointerCapture(pointerId);
          }
        } catch {
          // 忽略
        }
        document.body.style.userSelect = prevSelect;
        if (dragCleanupRef.current === cleanupDragListeners) {
          dragCleanupRef.current = null;
        }
      };

      const onUp = (ev: PointerEvent) => {
        cleanupDragListeners();
        if (!isMountedRef.current) return;

        if (!isPickedUp) {
          const totalMoved = Math.hypot(
            ev.clientX - startClientX,
            ev.clientY - startClientY,
          );
          if (totalMoved < 8) {
            // 单击（位移 < 8px）：就近弹出可拖拽温暖小人名片，并清除外部定位焦点
            lastPointerTapAtRef.current = performance.now();
            onClearFocusedRoleRef.current?.();
            setSelectedActor((prev) =>
              prev?.roleId === node.roleId
                ? null
                : {
                    roleId: node.roleId,
                    anchor: { x: ev.clientX, y: ev.clientY },
                  },
            );
          }
          return;
        }

        // 松手落地：基于 livingAgentsRef 纯计算新生态状态，再扁平顺序提交状态更新
        lastDragEndAtRef.current = performance.now();
        setPickupDrag(null);
        const targetZone = detectDropZone(latestPct.xPct, latestPct.yPct);
        const updated = applyManualDropToZone(
          livingAgentsRef.current,
          node.roleId,
          targetZone,
          latestPct,
          Date.now(),
        );
        livingAgentsRef.current = updated;
        setLivingAgents(updated);

        const landed = updated[node.roleId];
        if (landed) {
          prevTargetRef.current[node.roleId] = {
            xPct: landed.xPct,
            yPct: landed.yPct,
          };
          setWalkStates((ws) => ({
            ...ws,
            [node.roleId]: {
              currentX: landed.xPct,
              currentY: landed.yPct,
              targetX: landed.xPct,
              targetY: landed.yPct,
              facing: landed.facing,
              isWalking: false,
              durationMs: 180,
            },
          }));
        }

        // 触发 420ms 落地 Q 弹动效
        const oldTimer = dropBounceTimersRef.current.get(node.roleId);
        if (oldTimer) window.clearTimeout(oldTimer);
        setJustDroppedIds((prev) => ({ ...prev, [node.roleId]: true }));
        const bounceTimer = window.setTimeout(() => {
          dropBounceTimersRef.current.delete(node.roleId);
          if (!isMountedRef.current) return;
          setJustDroppedIds((prev) => {
            const copy = { ...prev };
            delete copy[node.roleId];
            return copy;
          });
        }, 430);
        dropBounceTimersRef.current.set(node.roleId, bounceTimer);
      };

      // 指针取消（切窗/手势中断等）：只解绑并取消悬空状态，不走落地逻辑也不新建定时器
      const onCancel = () => {
        cleanupDragListeners();
        if (isPickedUp && isMountedRef.current) {
          setPickupDrag(null);
        }
      };

      dragCleanupRef.current = cleanupDragListeners;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
    },
    [clearWalkTimers],
  );

  // 阻断小人单击冒泡，并兜底支持纯合成 click（跳过 pointerup 时）打开小人名片
  const handleActorClick = useCallback(
    (node: StageActorRenderNode) => (e: ReactMouseEvent<HTMLDivElement>) => {
      e.stopPropagation();
      const now = performance.now();
      if (
        now - lastPointerTapAtRef.current < 320 ||
        now - lastDragEndAtRef.current < 320
      ) {
        return;
      }
      const rect = e.currentTarget.getBoundingClientRect();
      const anchorX = e.clientX > 0 ? e.clientX : Math.round(rect.left + rect.width / 2);
      const anchorY = e.clientY > 0 ? e.clientY : Math.round(rect.top + rect.height * 0.4);
      onClearFocusedRoleRef.current?.();
      setSelectedActor((prev) =>
        prev?.roleId === node.roleId
          ? null
          : { roleId: node.roleId, anchor: { x: anchorX, y: anchorY } },
      );
    },
    [],
  );

  // 键盘无障碍：焦点在小人身上按 Enter/Space 也可呼出温暖名片
  const handleActorKeyDown = useCallback(
    (node: StageActorRenderNode) => (e: ReactKeyboardEvent<HTMLDivElement>) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      onClearFocusedRoleRef.current?.();
      setSelectedActor((prev) =>
        prev?.roleId === node.roleId
          ? null
          : {
              roleId: node.roleId,
              anchor: {
                x: Math.round(rect.left + rect.width / 2),
                y: Math.round(rect.top + rect.height * 0.4),
              },
            },
      );
    },
    [],
  );

  // 接收来自右侧对话栏 / 小任务便签的 HTML5 拖拽派活
  const handleActorDragOver = useCallback(
    (roleId: string) => (e: ReactDragEvent<HTMLDivElement>) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      if (taskDropRoleId !== roleId) {
        setTaskDropRoleId(roleId);
      }
    },
    [taskDropRoleId],
  );

  const handleActorDragLeave = useCallback(
    (roleId: string) => () => {
      setTaskDropRoleId((prev) => (prev === roleId ? null : prev));
    },
    [],
  );

  const handleActorDrop = useCallback(
    (roleId: string) => (e: ReactDragEvent<HTMLDivElement>) => {
      e.preventDefault();
      setTaskDropRoleId(null);
      const taskId = e.dataTransfer.getData('application/x-council-task-id');
      const plainTitle = e.dataTransfer.getData('text/plain')?.trim();

      if (taskId) {
        // 派发全局事件供外层已有任务直接 dispatch，同时查找已有任务标题作兼容降级
        window.dispatchEvent(
          new CustomEvent('council:drop-task-on-actor', {
            detail: { taskId, roleId },
          }),
        );
        const existingTask = roomDetail?.tasks.find((t) => t.id === taskId);
        if (!existingTask && plainTitle) {
          void onAssignTaskToRole(roleId, plainTitle);
        }
        return;
      }

      if (plainTitle) {
        void onAssignTaskToRole(roleId, plainTitle);
      }
    },
    [roomDetail?.tasks, onAssignTaskToRole],
  );

  // 白板实时投影内容（极简温暖手写炭墨风）
  const proposalVersions = blackboard?.proposalVersions ?? [];
  const latestProposal =
    proposalVersions.length > 0
      ? proposalVersions[proposalVersions.length - 1]
      : null;

  const boardHeadline = latestProposal?.title
    ? stripBoardLine(latestProposal.title, 20)
    : roomDetail?.room.title
      ? stripBoardLine(roomDetail.room.title, 20)
      : '今天想聊点什么？';

  const boardPoints = useMemo(() => {
    if (latestProposal?.changelog && latestProposal.changelog.length > 0) {
      return latestProposal.changelog
        .slice(0, 2)
        .map((line) => stripBoardLine(line, 24))
        .filter(Boolean);
    }
    if (latestProposal?.summary) {
      return [stripBoardLine(latestProposal.summary, 38)];
    }
    if (roomDetail?.tasks && roomDetail.tasks.length > 0) {
      return roomDetail.tasks
        .slice(0, 2)
        .map((t) => stripBoardLine(t.title, 24));
    }
    return ['拖起小人放去白板或工位', '或在下方直接输入想法'];
  }, [latestProposal, roomDetail?.tasks]);

  // 哪些电脑工位有小人正在打字 → 点亮对应屏幕暖光微晕
  const activeDeskGlows = useMemo(() => {
    const glows: Array<{ key: string; xPct: number; yPct: number }> = [];
    for (const node of targetNodes) {
      if (node.zone === 'desk' && node.pose === 'typing' && pickupDrag?.roleId !== node.roleId) {
        const slot = pickZoneSlot('desk', node.slotIndex);
        if (slot.screenGlow) {
          glows.push({
            key: `glow-${node.roleId}`,
            xPct: slot.screenGlow.xPct,
            yPct: slot.screenGlow.yPct,
          });
        }
      }
    }
    return glows;
  }, [targetNodes, pickupDrag?.roleId]);

  // 实时构建渲染位置表（供 StageReactionLayer 与双人轻连线使用）
  const renderedPositions = useMemo(() => {
    const map: Record<string, { xPct: number; yPct: number }> = {};
    for (const node of targetNodes) {
      if (pickupDrag?.roleId === node.roleId) {
        map[node.roleId] = { xPct: pickupDrag.xPct, yPct: pickupDrag.yPct };
      } else {
        const ws = walkStates[node.roleId];
        map[node.roleId] = {
          xPct: ws ? ws.currentX : node.xPct,
          yPct: ws ? ws.currentY : node.yPct,
        };
      }
    }
    return map;
  }, [targetNodes, walkStates, pickupDrag]);

  // 极轻暖色对话弧线（真实讨论或电影回放中指向目标同伴时优雅亮起）
  const activeArcs = useMemo(() => {
    if (!isDiscussionBusy && !isReplayMode) return [];
    const arcs: Array<{
      id: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
    }> = [];
    for (const node of targetNodes) {
      if (
        (node.pose === 'speaking' ||
          node.pose === 'presenting' ||
          node.pose === 'coordinating') &&
        node.targetRoleId &&
        node.targetRoleId !== node.roleId
      ) {
        const from = renderedPositions[node.roleId];
        const to = renderedPositions[node.targetRoleId];
        if (from && to) {
          arcs.push({
            id: `${node.roleId}->${node.targetRoleId}`,
            x1: from.xPct * 10,
            y1: (from.yPct - 12) * 5.625,
            x2: to.xPct * 10,
            y2: (to.yPct - 12) * 5.625,
            color: node.stanceColor || '#D97706',
          });
        }
      }
    }
    return arcs;
  }, [isDiscussionBusy, isReplayMode, targetNodes, renderedPositions]);

  // 全局气泡限流与排版：同一时刻全屋最多只显示 2 个横向间距 >= 24% 且文案不重复的气泡，彻底消灭互糊
  const bubbleLayoutByRoleId = useMemo(() => {
    const candidates: Array<{
      roleId: string;
      text: string;
      xPct: number;
      yPct: number;
      basePx: number;
      priority: number;
      isDragged: boolean;
    }> = [];

    for (const node of targetNodes) {
      const isDragged = pickupDrag?.roleId === node.roleId;
      const ws = walkStates[node.roleId];
      const isWalking = !isDragged && Boolean(ws?.isWalking);
      const pose: CharacterPose = isDragged
        ? 'picked_up'
        : isWalking
          ? 'walking'
          : node.pose;
      const bubbleText = isDragged ? pickupDrag.pickupBubble : node.bubble;
      if (!bubbleText) continue;

      const pos = renderedPositions[node.roleId] ?? {
        xPct: node.xPct,
        yPct: node.yPct,
      };

      const isSpeaker =
        pose === 'speaking' || pose === 'presenting' || pose === 'writing_board';
      const isActiveCollab =
        pose === 'responding' ||
        pose === 'coordinating' ||
        (node.isBusy && pose === 'typing');
      const agent = livingAgents[node.roleId];
      const isManualDropLocked = Boolean(
        agent?.manualLockUntil && agent.manualLockUntil > Date.now(),
      );

      let priority = 40;
      if (isDragged) priority = 100;
      else if (isReplayMode && node.replayFocus) priority = 95;
      else if (isDiscussionBusy && isSpeaker) priority = 90;
      else if (isDiscussionBusy && isActiveCollab) priority = 78;
      else if (selectedActor?.roleId === node.roleId || focusedRoleId === node.roleId) priority = 72;
      else if (isManualDropLocked) priority = 66;
      else if (isSpeaker) priority = 60;

      candidates.push({
        roleId: node.roleId,
        text: bubbleText,
        xPct: pos.xPct,
        yPct: pos.yPct,
        basePx: pose === 'picked_up' ? 24 : hasPoseTopBadge(pose) ? 30 : 8,
        priority,
        isDragged,
      });
    }

    // 优先级从高到低挑选，同优先级按稳定 roleId 排序避免闪跳
    candidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return a.roleId.localeCompare(b.roleId);
    });

    const chosen: typeof candidates = [];
    const seenTexts = new Set<string>();
    const MAX_VISIBLE_BUBBLES = 2;
    const MIN_BUBBLE_DX = 24;

    for (const cand of candidates) {
      if (chosen.length >= MAX_VISIBLE_BUBBLES) break;
      if (!cand.isDragged && seenTexts.has(cand.text)) continue;

      const tooClose = chosen.some(
        (picked) => Math.abs(cand.xPct - picked.xPct) < MIN_BUBBLE_DX,
      );
      if (tooClose) continue;

      chosen.push(cand);
      seenTexts.add(cand.text);
    }

    const layout: Record<string, { text: string; bottomPx: number }> = {};
    for (const item of chosen) {
      layout[item.roleId] = {
        text: item.text,
        bottomPx: item.basePx,
      };
    }

    return layout;
  }, [
    targetNodes,
    walkStates,
    pickupDrag,
    renderedPositions,
    livingAgents,
    isReplayMode,
    isDiscussionBusy,
    selectedActor?.roleId,
    focusedRoleId,
  ]);

  // 1~16 人动态体型自适应缩放系数（<=4: 1.0, 5~6: 0.90, 7~8: 0.84, 9+: 0.78），6~16 人大场更透气可爱
  const crowdScale = useMemo(() => {
    const count = targetNodes.length;
    if (count <= 4) return 1.0;
    if (count <= 6) return 0.9;
    if (count <= 8) return 0.84;
    return 0.78;
  }, [targetNodes.length]);

  // 根据 16:9 画布实际高度与在场人数动态缩放 3D 盲盒小人尺寸，始终比例完美
  const characterSize = useMemo(() => {
    const baseSize = Math.max(82, Math.min(148, stageBox.height * 0.21));
    return Math.round(Math.max(64, baseSize * crowdScale));
  }, [stageBox.height, crowdScale]);

  const selectedNode = selectedActor
    ? targetNodes.find((n) => n.roleId === selectedActor.roleId) ?? null
    : null;

  const isWhiteboardLit = targetNodes.some(
    (n) => n.zone === 'whiteboard' && (n.pose === 'presenting' || n.pose === 'writing_board'),
  );

  // 三时光照氛围视觉配置（午后暖阳 / 落日橘金 / 深夜治愈台灯）
  const isSunset = ambientLighting === 'sunset';
  const isNight = ambientLighting === 'night';

  const outerBackdropStyle = isNight
    ? {
        background:
          'radial-gradient(ellipse 76% 68% at 52% 46%, #31384C 0%, #242A3B 54%, #1A1F2E 100%)',
      }
    : isSunset
      ? {
          background:
            'radial-gradient(ellipse 82% 74% at 50% 42%, #FBE6CE 0%, #F1D7BC 56%, #E6C7AA 100%)',
        }
      : {
          background:
            'radial-gradient(ellipse 82% 74% at 50% 44%, #FCF5EB 0%, #F4EADF 56%, #EBDFD1 100%)',
        };

  const stageImgFilter = isNight
    ? 'brightness(0.75) contrast(1.07) saturate(0.95) hue-rotate(-7deg)'
    : isSunset
      ? 'brightness(0.97) contrast(1.04) saturate(1.16) sepia(0.14) hue-rotate(-6deg)'
      : 'brightness(1.01) saturate(1.02)';

  return (
    <div
      ref={viewportRef}
      style={outerBackdropStyle}
      className={`relative w-full h-full overflow-hidden flex items-center justify-center select-none transition-[padding,background] duration-500 ease-out ${
        chatOpen ? 'md:pr-[var(--studio-side-chat-offset,418px)]' : ''
      }`}
    >
      {/* 外围与光照联动的柔和暖色漫反射径向氛围光晕，彻底消除四周空洞与生硬边界 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 transition-opacity duration-700"
        style={{
          background: isNight
            ? 'radial-gradient(ellipse 68% 58% at 70% 34%, rgba(255, 194, 102, 0.16) 0%, rgba(120, 148, 210, 0.08) 46%, rgba(26, 31, 46, 0) 78%)'
            : isSunset
              ? 'radial-gradient(ellipse 76% 66% at 62% 38%, rgba(255, 174, 96, 0.28) 0%, rgba(255, 224, 178, 0.12) 48%, rgba(230, 199, 170, 0) 78%)'
              : 'radial-gradient(ellipse 80% 72% at 50% 44%, rgba(255, 250, 240, 0.62) 0%, rgba(243, 234, 224, 0) 76%)',
        }}
      />

      {/* 16:9 完整满画幅 3D 温暖建筑微缩工作室（画廊级柔和描边与自然地面漫反射融合） */}
      <div
        ref={canvasRef}
        style={{
          width: stageBox.width,
          height: stageBox.height,
        }}
        className="relative shrink-0 overflow-visible"
      >
        {/* 1. 3D 阳光微缩工作室无人实景底图 + 三时光照调色层（圆角裁剪于独立背景壳内，绝不裁切小人气泡） */}
        <div
          className={`relative w-full h-full rounded-[22px] overflow-hidden transition-shadow duration-700 ${
            isNight
              ? 'ring-1 ring-amber-200/18 shadow-[0_32px_84px_-24px_rgba(8,12,24,0.68),0_0_64px_-18px_rgba(255,196,112,0.16)]'
              : isSunset
                ? 'ring-1 ring-amber-100/70 shadow-[0_28px_72px_-24px_rgba(122,64,24,0.30)]'
                : 'ring-1 ring-white/70 shadow-[0_26px_68px_-24px_rgba(78,52,28,0.22)]'
          }`}
        >
          <img
            src="/office/studio-bg.jpg?v=2"
            alt="温暖 3D 阳光创意工作室"
            draggable={false}
            decoding="async"
            style={{ filter: stageImgFilter }}
            className="w-full h-full object-cover select-none pointer-events-none block transition-[filter] duration-700 ease-out"
          />

          {/* 1.1 午后暖阳：窗边斜射柔金光束 60fps 轻呼吸 */}
          {ambientLighting === 'afternoon' && (
            <div
              aria-hidden="true"
              className="office-sunbeam-breathe pointer-events-none absolute inset-0"
              style={{
                background:
                  'linear-gradient(124deg, rgba(255,248,228,0.16) 8%, rgba(255,248,228,0) 34%, rgba(255,244,214,0.22) 56%, rgba(255,244,214,0) 78%)',
                mixBlendMode: 'screen',
              }}
            />
          )}

          {/* 1.2 落日橘金：暖琥珀斜照光束 + 咖啡角吊灯微亮 */}
          {isSunset && (
            <>
              <div
                aria-hidden="true"
                className="office-sunbeam-breathe pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(122deg, rgba(255,168,86,0.24) 4%, rgba(255,186,112,0.06) 36%, rgba(255,156,74,0.32) 60%, rgba(255,196,128,0) 84%)',
                  mixBlendMode: 'screen',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(circle at 87.4% 16.5%, rgba(255,214,136,0.42) 0%, rgba(255,180,98,0.14) 22%, rgba(255,180,98,0) 44%)',
                  mixBlendMode: 'screen',
                }}
              />
            </>
          )}

          {/* 1.3 深夜温暖台灯：窗外深邃暮蓝夜色 + 治愈系咖啡吊灯与双屏暖黄台灯光晕 */}
          {isNight && (
            <>
              {/* 室内温柔暮蓝冷调底韵（绝不死黑） */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'linear-gradient(180deg, rgba(22,38,74,0.34) 0%, rgba(28,42,76,0.24) 55%, rgba(20,30,56,0.30) 100%)',
                  mixBlendMode: 'multiply',
                }}
              />
              {/* 4 扇窗外深邃暮蓝夜空滤罩（径向柔边羽化 + blur(12px)，彻底消除生硬直角黑框边线） */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full"
                style={{
                  left: '20.5%',
                  top: '5.5%',
                  width: '16.5%',
                  height: '42.5%',
                  background:
                    'radial-gradient(ellipse 68% 68% at 50% 46%, rgba(16,32,74,0.60) 0%, rgba(24,44,92,0.34) 56%, rgba(24,44,92,0) 88%)',
                  filter: 'blur(12px)',
                  mixBlendMode: 'multiply',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute rounded-full"
                style={{
                  left: '64.2%',
                  top: '5.5%',
                  width: '16.8%',
                  height: '42.5%',
                  background:
                    'radial-gradient(ellipse 68% 68% at 50% 46%, rgba(16,32,74,0.60) 0%, rgba(24,44,92,0.34) 56%, rgba(24,44,92,0) 88%)',
                  filter: 'blur(12px)',
                  mixBlendMode: 'multiply',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute"
                style={{
                  left: '-2%',
                  top: '8%',
                  width: '18%',
                  height: '54%',
                  background:
                    'radial-gradient(ellipse 74% 66% at 22% 50%, rgba(16,32,74,0.50) 0%, rgba(20,38,82,0.22) 55%, rgba(20,38,82,0) 86%)',
                  filter: 'blur(12px)',
                  mixBlendMode: 'multiply',
                }}
              />
              <div
                aria-hidden="true"
                className="pointer-events-none absolute"
                style={{
                  right: '-2%',
                  top: '10%',
                  width: '12%',
                  height: '48%',
                  background:
                    'radial-gradient(ellipse 74% 66% at 78% 50%, rgba(16,32,74,0.50) 0%, rgba(20,38,82,0.22) 55%, rgba(20,38,82,0) 86%)',
                  filter: 'blur(12px)',
                  mixBlendMode: 'multiply',
                }}
              />
              {/* 咖啡角奶黄吊灯治愈暖光晕 */}
              <div
                aria-hidden="true"
                className="office-night-lamp-breathe pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 30% 44% at 87.4% 16.5%, rgba(255,226,146,0.78) 0%, rgba(255,190,96,0.34) 36%, rgba(255,172,82,0) 74%)',
                  mixBlendMode: 'screen',
                }}
              />
              {/* 左翼双显示器柔和暖白/微青台灯屏幕光晕 */}
              <div
                aria-hidden="true"
                className="office-night-lamp-breathe pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 18% 26% at 15.8% 41%, rgba(255,224,162,0.54) 0%, rgba(186,220,255,0.20) 46%, rgba(255,224,162,0) 78%), radial-gradient(ellipse 18% 28% at 8.8% 54%, rgba(255,220,154,0.58) 0%, rgba(186,220,255,0.22) 46%, rgba(255,220,154,0) 78%)',
                  mixBlendMode: 'screen',
                  animationDelay: '1.3s',
                }}
              />
              {/* 中央圆桌与白板柔和顶灯暖晕（确保深夜白板与小人清晰明亮） */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    'radial-gradient(ellipse 46% 52% at 50% 48%, rgba(255,222,168,0.26) 0%, rgba(255,214,154,0.08) 54%, rgba(255,214,154,0) 80%)',
                  mixBlendMode: 'screen',
                }}
              />
            </>
          )}

          {/* 1.4 电影回放态柔和聚焦光晕（退出即淡出） */}
          {isReplayMode && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 transition-opacity duration-500"
              style={{
                background:
                  'radial-gradient(ellipse 56% 58% at 50% 54%, rgba(255,244,214,0.12) 0%, rgba(38,32,28,0.14) 100%)',
              }}
            />
          )}

          {/* 1.5 画廊级 1px 极细镜面内描边 */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rounded-[22px]"
            style={{
              boxShadow: isNight
                ? 'inset 0 1px 0 rgba(255,236,196,0.22), inset 0 0 0 1px rgba(255,236,196,0.08)'
                : 'inset 0 1px 0 rgba(255,255,255,0.72), inset 0 0 0 1px rgba(255,255,255,0.24)',
            }}
          />
        </div>

        {/* 2. 中央大白板实时温暖投影（点击直达方案文档；右侧保留 18% 内边距严避 3 枚实体粉彩便利贴） */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenDocument();
          }}
          title="点击查看完整方案文档"
          style={{
            left: `${WHITEBOARD_INTERACT_RECT.left}%`,
            top: `${WHITEBOARD_INTERACT_RECT.top}%`,
            width: `${WHITEBOARD_INTERACT_RECT.width}%`,
            height: `${WHITEBOARD_INTERACT_RECT.height}%`,
          }}
          className={`group absolute z-10 rounded-[14px] text-left transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
            isWhiteboardLit
              ? 'ring-1 ring-amber-400/55 shadow-[0_0_24px_rgba(245,158,11,0.18)]'
              : 'hover:bg-white/[0.14]'
          }`}
        >
          {/* 左中空白区温暖手写感方案投影（严格留出 pr-[18%] 避开最右侧 3 枚实体便利贴） */}
          <div className="pointer-events-none absolute inset-0 pl-[7%] pr-[18%] py-[9%] flex flex-col justify-center gap-1.5 overflow-hidden">
            <div className="flex items-center justify-between gap-1.5 min-w-0">
              <span className="text-[11px] font-semibold tracking-wide text-[#4A3F35]/85 truncate">
                {boardHeadline}
              </span>
              {latestProposal && (
                <span className="font-mono text-[9.5px] font-semibold text-amber-700/80 shrink-0">
                  v{latestProposal.version}
                </span>
              )}
            </div>
            <div className="space-y-1">
              {boardPoints.map((pt, i) => (
                <p
                  key={i}
                  className="text-[9.5px] leading-[1.4] text-[#5C4E42]/82 line-clamp-1"
                >
                  · {pt}
                </p>
              ))}
            </div>
          </div>
        </button>

        {/* 3. 意式咖啡机 3 缕细腻上升热气 */}
        <div
          aria-hidden="true"
          style={{
            left: `${COFFEE_STEAM_ANCHOR.left}%`,
            top: `${COFFEE_STEAM_ANCHOR.top}%`,
            width: '3.2%',
            height: '8.5%',
          }}
          className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 overflow-visible z-10"
        >
          <svg viewBox="0 0 32 42" className="w-full h-full overflow-visible">
            <path
              d="M10 38 C7 31, 13 24, 9 16 C7 11, 10 6, 11 3"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.82"
              strokeWidth="2.1"
              strokeLinecap="round"
              className="office-steam-wisp-1"
            />
            <path
              d="M16.5 39 C19.5 31, 14 23, 17.5 15 C19 10, 16 5, 15.5 2"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.72"
              strokeWidth="1.9"
              strokeLinecap="round"
              className="office-steam-wisp-2"
            />
            <path
              d="M23 37 C20.5 30, 25.5 24, 22 17 C20.5 13, 22.5 8, 23 5"
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity="0.64"
              strokeWidth="1.7"
              strokeLinecap="round"
              className="office-steam-wisp-3"
            />
          </svg>
        </div>

        {/* 4. 电脑工位打字时的柔和桌面屏幕暖光 */}
        {activeDeskGlows.map((glow) => (
          <span
            key={glow.key}
            aria-hidden="true"
            style={{
              left: `${glow.xPct}%`,
              top: `${glow.yPct}%`,
            }}
            className="office-desk-warm-glow pointer-events-none absolute -translate-x-1/2 -translate-y-1/2 w-[5.5%] h-[6.5%] rounded-full z-10"
          >
            <span
              className="block w-full h-full rounded-full"
              style={{
                background:
                  'radial-gradient(circle, rgba(251, 191, 36, 0.42) 0%, rgba(56, 189, 248, 0.22) 55%, rgba(255, 255, 255, 0) 78%)',
              }}
            />
          </span>
        ))}

        {/* 5. 拎起拖拽小人期间，4 个分区地板浮出的柔和暖光落点框 */}
        {pickupDrag &&
          STUDIO_ZONE_LIST.map((zoneSpec) => {
            const isTarget = pickupDrag.hoveredZone === zoneSpec.id;
            return (
              <div
                key={zoneSpec.id}
                aria-hidden="true"
                style={{
                  left: `${zoneSpec.bounds.left}%`,
                  top: `${zoneSpec.bounds.top}%`,
                  width: `${zoneSpec.bounds.width}%`,
                  height: `${zoneSpec.bounds.height}%`,
                }}
                className={`pointer-events-none absolute z-15 rounded-2xl transition-all duration-150 flex items-start justify-center pt-2 ${
                  isTarget
                    ? 'bg-amber-400/18 border-2 border-amber-500/80 shadow-[0_0_24px_rgba(245,158,11,0.25)] scale-[1.01]'
                    : 'bg-[#FFFDF9]/16 border border-dashed border-[#8C7A6B]/45'
                }`}
              >
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold backdrop-blur-md shadow-xs transition-colors ${
                    isTarget
                      ? 'bg-amber-600 text-white'
                      : 'bg-[#FFFDF9]/88 text-[#4A3F35] border border-[#3A3028]/10'
                  }`}
                >
                  {zoneSpec.label}
                </span>
              </div>
            );
          })}

        {/* 6. 实时发言轻柔对话弧线（仅真实讨论中点名交流时出现） */}
        {activeArcs.length > 0 && (
          <svg
            viewBox="0 0 1000 562.5"
            className="pointer-events-none absolute inset-0 w-full h-full z-18 overflow-visible"
            aria-hidden="true"
          >
            {activeArcs.map((arc) => {
              const mx = (arc.x1 + arc.x2) / 2;
              const my = Math.min(arc.y1, arc.y2) - 42;
              return (
                <path
                  key={arc.id}
                  d={`M ${arc.x1} ${arc.y1} Q ${mx} ${my} ${arc.x2} ${arc.y2}`}
                  fill="none"
                  stroke={arc.color}
                  strokeOpacity="0.45"
                  strokeWidth="2"
                  strokeDasharray="6 6"
                  strokeLinecap="round"
                  className="office-arc-flow"
                />
              );
            })}
          </svg>
        )}

        {/* 7. 互动表情实时暖光粒子层（随房间常驻挂载，首颗即精准触发且切房绝不重放旧粒子） */}
        {roomDetail && (
          <StageReactionLayer
            key={roomDetail.room.id}
            reactions={roomDetail.reactions}
            actorPositions={renderedPositions}
          />
        )}

        {/* 8. 3D 可爱盲盒小人层（支持亲手拎起拖拽、单击开温暖名片、拖放任务便签派活、Q 弹入场） */}
        {targetNodes.map((node) => {
          const isDragged = pickupDrag?.roleId === node.roleId;
          const ws = walkStates[node.roleId];
          const xPct = isDragged ? pickupDrag.xPct : ws ? ws.currentX : node.xPct;
          const yPct = isDragged ? pickupDrag.yPct : ws ? ws.currentY : node.yPct;
          const facing = isDragged ? node.facing : ws ? ws.facing : node.facing;
          const isWalking = !isDragged && Boolean(ws?.isWalking);
          const pose: CharacterPose = isDragged
            ? 'picked_up'
            : isWalking
              ? 'walking'
              : node.pose;
          const visibleBubble = bubbleLayoutByRoleId[node.roleId];
          const bubbleText = visibleBubble?.text;
          const isSelected =
            selectedActor?.roleId === node.roleId || focusedRoleId === node.roleId;
          const isTaskDropTarget = taskDropRoleId === node.roleId;
          const isEntering = Boolean(enteringRoleIds[node.roleId]);
          const isActivelySpeaking =
            pose === 'speaking' || pose === 'presenting' || pose === 'writing_board';
          const appearance = resolveCharacterAppearance(
            node.roleId,
            node.role.avatar,
            node.role.roleType,
          );
          const accent = node.stanceColor || appearance.accentColor;

          // 自然 2.5D 深度排序：越靠下方层级越高；回放主角/发言者/选中/被拎起优先清晰可见
          const zIndex = isDragged
            ? 85
            : isSelected
              ? 64
              : node.replayFocus
                ? 56
                : isActivelySpeaking
                  ? 52
                  : 22 + Math.round(yPct * 0.35);

          return (
            <div
              key={node.roleId}
              data-actor-node="true"
              data-role-id={node.roleId}
              role="button"
              tabIndex={0}
              aria-label={`查看 ${node.shortName} 的工作室名片`}
              onPointerDown={handleActorPointerDown(node)}
              onClick={handleActorClick(node)}
              onKeyDown={handleActorKeyDown(node)}
              onDragOver={handleActorDragOver(node.roleId)}
              onDragLeave={handleActorDragLeave(node.roleId)}
              onDrop={handleActorDrop(node.roleId)}
              style={{
                left: `${xPct}%`,
                top: `${yPct}%`,
                zIndex,
                transform: 'translate3d(-50%, -100%, 0)',
                transition: isDragged
                  ? 'none'
                  : `left ${ws?.durationMs || 520}ms cubic-bezier(0.25, 0.85, 0.35, 1), top ${ws?.durationMs || 520}ms cubic-bezier(0.25, 0.85, 0.35, 1)`,
              }}
              className={`group absolute flex flex-col items-center focus:outline-none ${
                isDragged ? 'cursor-grabbing' : 'cursor-grab'
              }`}
            >
              {/* 可爱暖奶油对话小气泡（全局限流最多 2 个且横向距 >= 24%，杜绝互糊与重复文案） */}
              {bubbleText && (
                <div
                  key={bubbleText}
                  style={{
                    bottom: `calc(100% + ${visibleBubble?.bottomPx ?? 8}px)`,
                    borderColor:
                      isActivelySpeaking || node.replayFocus
                        ? `${accent}55`
                        : undefined,
                  }}
                  className="pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[186px] px-2.5 py-1 rounded-2xl bg-[#FFFDF9]/95 backdrop-blur-md border border-[#3A3028]/10 shadow-[0_6px_18px_-6px_rgba(78,52,28,0.2)] text-[11px] leading-[1.35] font-medium text-[#26201C] text-center whitespace-nowrap truncate z-30 transition-[bottom] duration-200"
                >
                  {bubbleText}
                </div>
              )}

              {/* 内层 Q 弹轻跃入场包裹层（不覆写外层 translate3d(-50%,-100%,0) 定位） */}
              <div
                className={`flex flex-col items-center ${
                  isEntering ? 'office-actor-pop-in' : ''
                }`}
              >
                {/* 3D 盲盒手办本体 */}
                <OfficeCharacterFigure
                  appearance={appearance}
                  pose={pose}
                  facing={facing}
                  stanceColor={accent}
                  selected={isSelected}
                  replayFocus={Boolean(node.replayFocus)}
                  ambientLighting={ambientLighting}
                  dropTargetActive={isTaskDropTarget}
                  justDropped={Boolean(justDroppedIds[node.roleId])}
                  size={characterSize}
                />

                {/* 精雕通透微磨砂暖白名牌（常态轻盈通透，悬停/发言/聚焦时柔和亮起角色专属色边） */}
                <div
                  style={
                    isSelected
                      ? undefined
                      : isActivelySpeaking || node.replayFocus
                        ? {
                            borderColor: `${accent}88`,
                            boxShadow: `0 2px 10px -2px ${accent}38`,
                          }
                        : undefined
                  }
                  className={`mt-0.5 px-2 py-[2px] rounded-full backdrop-blur-md border inline-flex items-center gap-1 transition-all duration-200 ${
                    isSelected
                      ? 'bg-[#26201C]/92 border-[#26201C] text-[#FFFDF9] shadow-sm'
                      : isNight
                        ? 'bg-[#FFFDF8]/80 group-hover:bg-[#FFFDF9]/96 border-white/40 group-hover:border-amber-300/80 text-[#2C241E] shadow-[0_2px_8px_rgba(12,16,28,0.28)]'
                        : 'bg-[#FFFDF8]/72 group-hover:bg-[#FFFDF9]/95 border-[#3A3028]/8 group-hover:border-amber-400/55 text-[#3A3028]/92 shadow-[0_2px_6px_rgba(78,52,28,0.08)]'
                  }`}
                >
                  <span
                    className={`w-[5px] h-[5px] rounded-full shrink-0 ${
                      node.isBusy ? 'animate-pulse' : ''
                    }`}
                    style={{
                      backgroundColor:
                        isActivelySpeaking || node.replayFocus
                          ? accent
                          : node.isBusy
                            ? '#F59E0B'
                            : 'rgba(16, 185, 129, 0.85)',
                    }}
                  />
                  <span className="text-[10px] font-semibold leading-none whitespace-nowrap">
                    {node.shortName}
                  </span>
                </div>
              </div>
            </div>
          );
        })}

        {/* 无人空态极简引导 */}
        {targetNodes.length === 0 && (
          <div className="absolute inset-0 z-20 flex items-center justify-center">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTeam();
              }}
              className="px-4 py-2 rounded-full bg-[#FFFDF9]/92 backdrop-blur-md border border-[#3A3028]/12 shadow-md text-[12.5px] font-semibold text-[#26201C] hover:bg-white transition-all cursor-pointer"
            >
              点击邀请几位小伙伴来到工作室 →
            </button>
          </div>
        )}
      </div>

      {/* 单击小人浮出的温暖奶油可拖拽名片 */}
      {selectedNode && (
        <ActorQuickCard
          key={selectedNode.roleId}
          open={Boolean(selectedNode)}
          anchorPoint={selectedActor?.anchor ?? null}
          role={selectedNode.role}
          participant={selectedNode.participant}
          providers={providers}
          statusText={selectedNode.statusText}
          switchingModel={switchingRoleId === selectedNode.roleId}
          onSwitchModel={async (providerId) => {
            setSwitchingRoleId(selectedNode.roleId);
            try {
              await onSwitchRoleModel(selectedNode.roleId, providerId);
            } finally {
              setSwitchingRoleId(null);
            }
          }}
          onMention={onMentionRole}
          onAssignTask={async (title) => {
            await onAssignTaskToRole(selectedNode.roleId, title);
          }}
          onClose={() => {
            setSelectedActor(null);
            onClearFocusedRoleRef.current?.();
          }}
        />
      )}
    </div>
  );
}
