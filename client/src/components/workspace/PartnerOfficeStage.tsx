import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Filter,
  X,
  Sparkles,
  FileText,
  Clapperboard,
} from 'lucide-react';
import {
  REACTION_META,
  ROUNDTABLE_STANCE_META,
  type OfficeActorActivity,
  type OfficeActorState,
  type ReactionKind,
  type RoomParticipantDTO,
  type RoundtableStance,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import {
  formatCompactModelName,
  getPartnerPalette,
  isRunActive,
  ROUNDTABLE_STANCE_STYLE,
  type RolePalette,
} from '../../lib/format';
import {
  CharacterAvatarBadge,
  OfficeCharacterFigure,
  OfficeSceneBackdrop,
  StageReactionLayer,
  resolveCharacterAppearance,
  type CharacterAppearancePreset,
  type CharacterPose,
} from '../office';
import { ActorInspectorPopover } from '../floating';
import { TASK_DRAG_MIME } from '../tasks/CustomTaskBoardPane';

interface PartnerOfficeStageProps {
  /** 'theater' = 无浮空 Dock，贴合下方字幕台与底栏；'split' = 顶部 42px 实况条 */
  displayMode?: 'theater' | 'split';
  /** 剧场回放或点击某条历史发言时传入的合成角色状态 */
  overrideActors?: OfficeActorState[] | null;
  /** 是否正处于自动回放播放中（用于在左上浮标展示清晰回放提示） */
  isReplaying?: boolean;
  /** 回放或点击某历史句时该发言所属轮次（优先于 activeRun.currentRound 展示，确保轮次准确同步） */
  focusedRound?: number | null;
  /** 外部（如底栏迷你头像或字幕台肖像）点击打开某小人检视卡 */
  externalActorAnchor?: {
    roleId: string;
    point: { x: number; y: number } | null;
    seq: number;
  } | null;
  /** 外部（如 TheaterActionStrip）触发本地演示日常切换 */
  demoTriggerSignal?: number;
  onDemoPlayingChange?: (playing: boolean) => void;
  onActiveRolesChange?: (roleIds: string[]) => void;
  onFocusEvolution?: () => void;
  onFocusStream?: () => void;
  onQuickDeliver?: () => void;
}

interface StudioAnchor {
  xPct: number;
  yPct: number;
  facing: 'left' | 'right';
  side: 'left' | 'right' | 'bottom' | 'top';
}

interface ActorRenderNode {
  roleId: string;
  roleName: string;
  shortName: string;
  modelName: string;
  seatIndex: number;
  appearance: CharacterAppearancePreset;
  palette: RolePalette;
  participant: RoomParticipantDTO | null;
  activity: OfficeActorActivity;
  zone: 'seat' | 'whiteboard' | 'huddle';
  stance?: RoundtableStance;
  targetRoleId?: string;
  targetRoleName?: string;
  speechBubble?: string;
  xPct: number;
  yPct: number;
  restingFacing: 'left' | 'right';
}

interface WalkMotion {
  facing: 'left' | 'right';
  until: number;
}

const SVG_W = 1000;
const SVG_H = 562.5;

function getShortRoleName(fullName: string): string {
  const part = fullName.split(/[·\-—(（]/)[0]?.trim();
  return part && part.length <= 6 ? part : fullName.slice(0, 6);
}

function getStudioSeatAnchors(count: number): StudioAnchor[] {
  if (count <= 1) {
    return [{ xPct: 24, yPct: 81, facing: 'right', side: 'bottom' }];
  }
  if (count === 2) {
    return [
      { xPct: 11.5, yPct: 76, facing: 'right', side: 'left' },
      { xPct: 45.5, yPct: 77, facing: 'left', side: 'right' },
    ];
  }
  if (count === 3) {
    return [
      { xPct: 11.5, yPct: 76, facing: 'right', side: 'left' },
      { xPct: 27, yPct: 81.5, facing: 'right', side: 'bottom' },
      { xPct: 45.5, yPct: 77, facing: 'left', side: 'right' },
    ];
  }
  if (count === 4) {
    return [
      { xPct: 11.5, yPct: 75, facing: 'right', side: 'left' },
      { xPct: 23.5, yPct: 81.5, facing: 'right', side: 'bottom' },
      { xPct: 36.5, yPct: 81.5, facing: 'left', side: 'bottom' },
      { xPct: 47.5, yPct: 76, facing: 'left', side: 'right' },
    ];
  }
  const all: StudioAnchor[] = [
    { xPct: 11.5, yPct: 75, facing: 'right', side: 'left' },
    { xPct: 23.5, yPct: 81.5, facing: 'right', side: 'bottom' },
    { xPct: 36.5, yPct: 81.5, facing: 'left', side: 'bottom' },
    { xPct: 47.5, yPct: 76, facing: 'left', side: 'right' },
    { xPct: 17, yPct: 82, facing: 'right', side: 'bottom' },
    { xPct: 56.5, yPct: 77, facing: 'left', side: 'right' },
  ];
  return all.slice(0, count);
}

const WHITEBOARD_SLOTS: Array<{ xPct: number; yPct: number; facing: 'left' | 'right' }> = [
  { xPct: 48, yPct: 65.5, facing: 'right' },
  { xPct: 57.5, yPct: 65.5, facing: 'left' },
  { xPct: 64, yPct: 66, facing: 'left' },
];

const HUDDLE_SLOTS: Array<{ xPct: number; yPct: number; facing: 'left' | 'right' }> = [
  { xPct: 65.5, yPct: 78.5, facing: 'right' },
  { xPct: 79.5, yPct: 78, facing: 'left' },
  { xPct: 72.5, yPct: 81, facing: 'left' },
];

function getActivityLabel(
  activity: OfficeActorActivity,
  stance?: RoundtableStance,
): string {
  if (activity === 'thinking') return '深度思考';
  if (activity === 'writing_board') return '书写中央白板';
  if (activity === 'presenting') return '白板全景提案';
  if (activity === 'coordinating') return '咖啡角内部协调';
  if (activity === 'responding') return '倾听回应';
  if (activity === 'speaking') {
    return stance ? ROUNDTABLE_STANCE_META[stance].label : '圆桌发言';
  }
  return '工位办公';
}

export function PartnerOfficeStage({
  displayMode,
  overrideActors = null,
  isReplaying = false,
  focusedRound = null,
  externalActorAnchor = null,
  demoTriggerSignal = 0,
  onDemoPlayingChange,
  onActiveRolesChange,
  onFocusEvolution,
  onFocusStream,
}: PartnerOfficeStageProps) {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const storeStageMode = useStudioStore((s) => s.officeStageMode);
  const stageMode = displayMode ?? storeStageMode;
  const selectedActorRoleId = useStudioStore((s) => s.selectedActorRoleId);
  const filterByRoleId = useStudioStore((s) => s.filterByRoleId);
  const setStageMode = useStudioStore((s) => s.setOfficeStageMode);
  const setSelectedActorRoleId = useStudioStore((s) => s.setSelectedActorRoleId);
  const setFilterByRoleId = useStudioStore((s) => s.setFilterByRoleId);
  const requestMentionInStream = useStudioStore((s) => s.requestMentionInStream);
  const requestCreateTaskForRole = useStudioStore((s) => s.requestCreateTaskForRole);
  const setHighlightedProposalVersion = useStudioStore(
    (s) => s.setHighlightedProposalVersion,
  );
  const setTheaterRightTab = useStudioStore((s) => s.setTheaterRightTab);
  const appendRoomReaction = useStudioStore((s) => s.appendRoomReaction);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const pushToast = useStudioStore((s) => s.pushToast);

  const outerStageRef = useRef<HTMLDivElement>(null);
  const innerStageRef = useRef<HTMLDivElement>(null);
  const [innerSize, setInnerSize] = useState({ width: 960, height: 540 });
  const [switchingProvider, setSwitchingProvider] = useState(false);
  const [dragOverRoleId, setDragOverRoleId] = useState<string | null>(null);
  const [flashedRoleId, setFlashedRoleId] = useState<string | null>(null);
  const [actorAnchorPoint, setActorAnchorPoint] = useState<{ x: number; y: number } | null>(null);

  // 本地「办公室日常演示」剧场
  const [demoActors, setDemoActors] = useState<OfficeActorState[] | null>(null);
  const demoTimersRef = useRef<number[]>([]);

  // 按距离自适应步速 + 过道绕行拐点（Waypoint）走动状态机
  const prevCoordsRef = useRef<Map<string, { xPct: number; yPct: number }>>(new Map());
  const walkTimersRef = useRef<Map<string, number[]>>(new Map());
  const [walkingMap, setWalkingMap] = useState<Record<string, WalkMotion>>({});
  const [walkCoordsOverride, setWalkCoordsOverride] = useState<
    Record<string, { xPct: number; yPct: number }>
  >({});
  const [walkDurationMs, setWalkDurationMs] = useState<Record<string, number>>({});

  const room = roomDetail?.room ?? null;
  const activeRun = roomDetail?.activeRun ?? null;
  const blackboard = activeRun?.blackboard ?? null;
  const participants = room?.participants ?? [];
  const turns = roomDetail?.turns ?? [];
  const subtasks = roomDetail?.subtasks ?? [];
  const reactions = roomDetail?.reactions ?? [];
  const isRoundtable = room?.orchestrationMode === 'partner_roundtable';
  const runningNow = isRunActive(activeRun?.stage);

  const proposalVersions = blackboard?.proposalVersions ?? [];
  const latestProposal =
    proposalVersions.length > 0
      ? proposalVersions[proposalVersions.length - 1]
      : null;

  useEffect(() => {
    if (runningNow && demoActors) {
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
      demoTimersRef.current = [];
      setDemoActors(null);
    }
  }, [runningNow, demoActors]);

  useEffect(() => {
    return () => {
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
      walkTimersRef.current.forEach((ids) => ids.forEach((id) => window.clearTimeout(id)));
    };
  }, []);

  // 严格按外层可用内容区尺寸锁定完整 16:9 建筑微缩盒（零左右裁切、零拉伸，响应中间分割线实时拖拽）
  useEffect(() => {
    const el = outerStageRef.current;
    if (!el || stageMode !== 'theater') return;
    const update = () => {
      const cs = window.getComputedStyle(el);
      const padX =
        (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      const padY =
        (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const availW = Math.max(280, el.clientWidth - padX);
      const availH = Math.max(160, el.clientHeight - padY);
      const fitW = Math.floor(Math.min(availW, (availH * 16) / 9));
      const fitH = Math.floor((fitW * 9) / 16);
      if (fitW > 0 && fitH > 0) {
        setInnerSize((prev) =>
          prev.width === fitW && prev.height === fitH
            ? prev
            : { width: fitW, height: fitH },
        );
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageMode]);

  // 同步外部点击底栏小人头像或字幕台肖像，就近弹出可拖拽检视卡
  useEffect(() => {
    if (!externalActorAnchor) return;
    setActorAnchorPoint(externalActorAnchor.point);
    setSelectedActorRoleId(externalActorAnchor.roleId);
  }, [externalActorAnchor, setSelectedActorRoleId]);

  // 同步上报本地演示播放状态给 TheaterActionStrip
  useEffect(() => {
    onDemoPlayingChange?.(Boolean(demoActors));
  }, [demoActors, onDemoPlayingChange]);

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  const baseParticipants = useMemo(() => {
    if (participants.length > 0) {
      return participants.map((p) => {
        const role = p.role ?? roleMap.get(p.roleId);
        return {
          roleId: p.roleId,
          roleName: role?.name || p.roleId,
          roleAvatar: role?.avatar,
          roleType: role?.roleType,
          participant: p,
          modelName:
            p.effectiveProvider?.modelName ||
            role?.defaultProvider?.modelName ||
            'demo-v1',
        };
      });
    }
    const sseActors = blackboard?.officeActors ?? [];
    return sseActors.map((a) => {
      const role = roleMap.get(a.roleId);
      return {
        roleId: a.roleId,
        roleName: a.roleName,
        roleAvatar: role?.avatar,
        roleType: role?.roleType,
        participant: null,
        modelName: a.modelName,
      };
    });
  }, [participants, roleMap, blackboard?.officeActors]);

  const seatAnchors = useMemo(
    () => getStudioSeatAnchors(baseParticipants.length),
    [baseParticipants.length],
  );

  const backdropSeatCoords = useMemo(
    () =>
      seatAnchors.map((s) => ({
        x: Math.round((s.xPct / 100) * SVG_W),
        y: Math.round((s.yPct / 100) * SVG_H),
        side: s.side,
      })),
    [seatAnchors],
  );

  const derivedLegacyActors = useMemo<OfficeActorState[]>(() => {
    if (isRoundtable || !activeRun) return [];
    const nowIso = new Date().toISOString();
    const runningTaskByRole = new Map(
      subtasks
        .filter((t) => t.status === 'RUNNING')
        .map((t) => [t.assigneeRoleId, t]),
    );
    const activeTurnByRole = new Map(
      turns
        .filter((t) => t.runId === activeRun.id && t.senderType === 'role' && t.roleId)
        .map((t) => [t.roleId!, t]),
    );

    return baseParticipants.map((p) => {
      const turn = activeTurnByRole.get(p.roleId);
      const task = runningTaskByRole.get(p.roleId);
      const isStreaming = turn?.status === 'STREAMING';
      const isSynthesizing = isStreaming && activeRun.stage === 'SYNTHESIZE';

      if (isSynthesizing) {
        return {
          roleId: p.roleId,
          roleName: p.roleName,
          modelName: p.modelName,
          activity: 'writing_board',
          zone: 'whiteboard',
          stance: 'align',
          speechBubble: '正在整合全员成果写入终审白板…',
          updatedAt: nowIso,
        };
      }
      if (isStreaming) {
        const isCritic = activeRun.stage === 'CROSS_REVIEW' || p.roleType === 'critic';
        return {
          roleId: p.roleId,
          roleName: p.roleName,
          modelName: p.modelName,
          activity: turn?.contentText ? 'speaking' : 'thinking',
          zone: 'seat',
          stance: isCritic ? 'challenge' : 'propose',
          speechBubble: task
            ? `推进「${task.title.slice(0, 18)}」`
            : isCritic
              ? '正在审视逻辑漏洞与潜在风险…'
              : '正在组织核心提案要点…',
          updatedAt: nowIso,
        };
      }
      if (task) {
        return {
          roleId: p.roleId,
          roleName: p.roleName,
          modelName: p.modelName,
          activity: 'thinking',
          zone: 'seat',
          speechBubble: `分析：${task.title.slice(0, 18)}`,
          updatedAt: nowIso,
        };
      }
      return {
        roleId: p.roleId,
        roleName: p.roleName,
        modelName: p.modelName,
        activity: 'idle',
        zone: 'seat',
        updatedAt: nowIso,
      };
    });
  }, [isRoundtable, activeRun, subtasks, turns, baseParticipants]);

  const effectiveLiveActors = useMemo<OfficeActorState[]>(() => {
    if (demoActors) return demoActors;
    if (overrideActors && overrideActors.length > 0) return overrideActors;
    if ((blackboard?.officeActors?.length ?? 0) > 0) {
      return blackboard!.officeActors!;
    }
    return derivedLegacyActors;
  }, [demoActors, overrideActors, blackboard, derivedLegacyActors]);

  // 上报当前活跃角色列表给底栏 TheaterActionStrip 亮呼吸点
  const activeRoleIdSignature = useMemo(
    () =>
      effectiveLiveActors
        .filter((a) => a.activity !== 'idle')
        .map((a) => a.roleId)
        .sort()
        .join(','),
    [effectiveLiveActors],
  );
  useEffect(() => {
    onActiveRolesChange?.(
      activeRoleIdSignature ? activeRoleIdSignature.split(',') : [],
    );
  }, [activeRoleIdSignature, onActiveRolesChange]);

  const actorNodes = useMemo<ActorRenderNode[]>(() => {
    const liveMap = new Map(effectiveLiveActors.map((a) => [a.roleId, a]));

    const whiteboardIds: string[] = [];
    const huddleIds: string[] = [];

    for (const p of baseParticipants) {
      const live = liveMap.get(p.roleId);
      const act = live?.activity ?? 'idle';
      const zone = live?.zone ?? 'seat';
      if (zone === 'whiteboard' || act === 'presenting' || act === 'writing_board') {
        whiteboardIds.push(p.roleId);
      } else if (zone === 'huddle' || act === 'coordinating') {
        if (!huddleIds.includes(p.roleId)) huddleIds.push(p.roleId);
        if (
          live?.targetRoleId &&
          !huddleIds.includes(live.targetRoleId) &&
          liveMap.get(live.targetRoleId)?.activity === 'responding'
        ) {
          huddleIds.push(live.targetRoleId);
        }
      }
    }

    return baseParticipants.map((p, idx) => {
      const live = liveMap.get(p.roleId);
      const activity: OfficeActorActivity = live?.activity ?? 'idle';
      const rawZone = live?.zone ?? 'seat';
      const seat = seatAnchors[idx] ?? {
        xPct: 30,
        yPct: 82,
        facing: 'right' as const,
        side: 'bottom' as const,
      };
      const appearance = resolveCharacterAppearance(
        p.roleId,
        p.roleAvatar,
        p.roleType,
      );
      const palette = getPartnerPalette(p.roleId, idx);

      let xPct = seat.xPct;
      let yPct = seat.yPct;
      let zone: 'seat' | 'whiteboard' | 'huddle' = rawZone;
      let restingFacing: 'left' | 'right' = seat.facing;

      const wbIdx = whiteboardIds.indexOf(p.roleId);
      const hIdx = huddleIds.indexOf(p.roleId);

      if (wbIdx >= 0) {
        const slot = WHITEBOARD_SLOTS[wbIdx % WHITEBOARD_SLOTS.length];
        xPct = slot.xPct;
        yPct = slot.yPct;
        zone = 'whiteboard';
        restingFacing = slot.facing;
      } else if (hIdx >= 0) {
        const slot = HUDDLE_SLOTS[hIdx % HUDDLE_SLOTS.length];
        xPct = slot.xPct;
        yPct = slot.yPct;
        zone = 'huddle';
        restingFacing = slot.facing;
      } else {
        zone = 'seat';
      }

      // 始终以最新房间 participant.effectiveProvider 优先展示热切后的模型名
      const effectiveModelName =
        p.participant?.effectiveProvider?.modelName ||
        live?.modelName ||
        p.modelName;

      return {
        roleId: p.roleId,
        roleName: live?.roleName || p.roleName,
        shortName: getShortRoleName(live?.roleName || p.roleName),
        modelName: effectiveModelName,
        seatIndex: idx,
        appearance,
        palette,
        participant: p.participant,
        activity,
        zone,
        stance: live?.stance,
        targetRoleId: live?.targetRoleId,
        targetRoleName: live?.targetRoleName,
        speechBubble: live?.speechBubble,
        xPct,
        yPct,
        restingFacing,
      };
    });
  }, [baseParticipants, effectiveLiveActors, seatAnchors]);

  // 监测脚底坐标变化：按距离自适应步速 + 跨桌自动经前廊拐点绕行（告别直线穿桌与机械 900ms 滑冰）
  useEffect(() => {
    const prevMap = prevCoordsRef.current;
    const now = Date.now();
    const moves: Array<{
      roleId: string;
      from: { xPct: number; yPct: number };
      to: { xPct: number; yPct: number };
      distPct: number;
    }> = [];

    for (const node of actorNodes) {
      const prev = prevMap.get(node.roleId);
      if (prev) {
        const distPct = Math.hypot(node.xPct - prev.xPct, node.yPct - prev.yPct);
        if (distPct > 2.2) {
          moves.push({
            roleId: node.roleId,
            from: prev,
            to: { xPct: node.xPct, yPct: node.yPct },
            distPct,
          });
        }
      }
      prevMap.set(node.roleId, { xPct: node.xPct, yPct: node.yPct });
    }

    if (moves.length === 0) return;

    for (const m of moves) {
      const oldTimers = walkTimersRef.current.get(m.roleId);
      if (oldTimers) oldTimers.forEach((id) => window.clearTimeout(id));

      // 判断是否会斜穿左侧会议圆桌：起点与终点跨过圆桌区且距离较远时，先经前方木地板走廊拐点绕行
      const crossesTable =
        m.distPct > 16 &&
        ((m.from.xPct < 42 && (m.to.xPct > 46 || m.to.yPct < 70)) ||
          (m.to.xPct < 42 && (m.from.xPct > 46 || m.from.yPct < 70)));

      if (crossesTable) {
        const wp = {
          xPct: Math.max(24, Math.min(52, (m.from.xPct + m.to.xPct) * 0.5)),
          yPct: 80,
        };
        const d1 = Math.hypot(wp.xPct - m.from.xPct, wp.yPct - m.from.yPct);
        const d2 = Math.hypot(m.to.xPct - wp.xPct, m.to.yPct - wp.yPct);
        const ms1 = Math.round(Math.max(320, Math.min(560, d1 * 22)));
        const ms2 = Math.round(Math.max(360, Math.min(620, d2 * 22)));
        const facing1: 'left' | 'right' = wp.xPct < m.from.xPct ? 'left' : 'right';
        const facing2: 'left' | 'right' = m.to.xPct < wp.xPct ? 'left' : 'right';

        setWalkDurationMs((curr) => ({ ...curr, [m.roleId]: ms1 }));
        setWalkCoordsOverride((curr) => ({ ...curr, [m.roleId]: wp }));
        setWalkingMap((curr) => ({
          ...curr,
          [m.roleId]: { facing: facing1, until: now + ms1 + ms2 },
        }));

        const tMid = window.setTimeout(() => {
          setWalkDurationMs((curr) => ({ ...curr, [m.roleId]: ms2 }));
          setWalkCoordsOverride((curr) => {
            if (!curr[m.roleId]) return curr;
            const copy = { ...curr };
            delete copy[m.roleId];
            return copy;
          });
          setWalkingMap((curr) => ({
            ...curr,
            [m.roleId]: { facing: facing2, until: Date.now() + ms2 },
          }));
        }, ms1);

        const tEnd = window.setTimeout(() => {
          walkTimersRef.current.delete(m.roleId);
          setWalkingMap((curr) => {
            if (!curr[m.roleId]) return curr;
            const copy = { ...curr };
            delete copy[m.roleId];
            return copy;
          });
        }, ms1 + ms2 + 30);

        walkTimersRef.current.set(m.roleId, [tMid, tEnd]);
      } else {
        const ms = Math.round(Math.max(420, Math.min(1150, m.distPct * 24)));
        const facing: 'left' | 'right' = m.to.xPct < m.from.xPct ? 'left' : 'right';

        setWalkDurationMs((curr) => ({ ...curr, [m.roleId]: ms }));
        setWalkCoordsOverride((curr) => {
          if (!curr[m.roleId]) return curr;
          const copy = { ...curr };
          delete copy[m.roleId];
          return copy;
        });
        setWalkingMap((curr) => ({
          ...curr,
          [m.roleId]: { facing, until: now + ms },
        }));

        const tEnd = window.setTimeout(() => {
          walkTimersRef.current.delete(m.roleId);
          setWalkingMap((curr) => {
            if (!curr[m.roleId]) return curr;
            const copy = { ...curr };
            delete copy[m.roleId];
            return copy;
          });
        }, ms + 30);

        walkTimersRef.current.set(m.roleId, [tEnd]);
      }
    }
  }, [actorNodes]);

  const nodeMap = useMemo(
    () => new Map(actorNodes.map((n) => [n.roleId, n])),
    [actorNodes],
  );

  const actorPositions = useMemo(() => {
    const out: Record<string, { xPct: number; yPct: number }> = {};
    for (const n of actorNodes) {
      out[n.roleId] = { xPct: n.xPct, yPct: n.yPct };
    }
    return out;
  }, [actorNodes]);

  // 发送董事长互动 Reaction（V5 降噪：3D 飘浮粒子本身已直观呈现，仅带黑板信号时给极轻确认）
  const handleSendReaction = async (
    kind: ReactionKind,
    targetRoleId?: string | null,
  ) => {
    if (!room) return;
    try {
      const created = await roomsApi.createReaction(room.id, {
        kind,
        targetRoleId: targetRoleId ?? selectedActorRoleId ?? null,
      });
      appendRoomReaction(created);
      const meta = REACTION_META[kind];
      if (meta.turnsIntoSignal) {
        pushToast({
          tone: 'info',
          title: `${meta.emoji} 已将「${meta.label}」信号记入讨论黑板`,
        });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '发送互动失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  // 原地热切换房间单角色覆盖模型（绝不污染全局角色表）
  const handleHotSwitchProvider = async (
    roleId: string,
    overrideProviderId: string | null,
  ) => {
    if (!room) return;
    setSwitchingProvider(true);
    try {
      const updated = await roomsApi.updateParticipantProvider(
        room.id,
        roleId,
        overrideProviderId,
      );
      setFlashedRoleId(roleId);
      window.setTimeout(() => setFlashedRoleId(null), 1000);
      void refreshActiveRoom();
      pushToast({
        tone: 'success',
        title: overrideProviderId ? '已热切换该小人本场大模型' : '已恢复小人默认大模型',
        description: updated.effectiveProvider
          ? `${updated.effectiveProvider.name} (${updated.effectiveProvider.modelName})`
          : undefined,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '切换模型失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSwitchingProvider(false);
    }
  };

  // 拖拽自定义任务卡到 3D 小人身上直接派活
  const handleDropTaskOnActor = async (
    e: React.DragEvent,
    targetRoleId: string,
    shortName: string,
  ) => {
    e.preventDefault();
    setDragOverRoleId(null);
    if (!room) return;
    const taskId = e.dataTransfer.getData(TASK_DRAG_MIME);
    if (!taskId) return;
    try {
      const res = await roomsApi.dispatchTask(room.id, taskId, {
        assigneeRoleId: targetRoleId,
      });
      upsertRoomTask(res.task);
      pushToast({
        tone: 'success',
        title: `已直接派给 ${shortName} 执行`,
        description: `任务「${res.task.title}」已开始在 3D 办公室流式运行`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '拖拽派活失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  // 🎬 本地 6.6 秒办公室日常演示剧场
  const toggleDailyDemo = () => {
    if (demoActors) {
      demoTimersRef.current.forEach((id) => window.clearTimeout(id));
      demoTimersRef.current = [];
      setDemoActors(null);
      return;
    }
    if (baseParticipants.length === 0) return;
    if (stageMode !== 'theater') {
      setStageMode('theater');
    }

    const p0 = baseParticipants[0];
    const p1 = baseParticipants[1] ?? p0;
    const p2 = baseParticipants[2] ?? p0;
    const p3 = baseParticipants[3] ?? p1;
    const mk = (
      p: (typeof baseParticipants)[number],
      partial: Partial<OfficeActorState>,
    ): OfficeActorState => ({
      roleId: p.roleId,
      roleName: p.roleName,
      modelName: p.modelName,
      activity: 'idle',
      zone: 'seat',
      updatedAt: new Date().toISOString(),
      ...partial,
    });

    setDemoActors(
      baseParticipants.map((p) => {
        if (p.roleId === p0.roleId) {
          return mk(p, {
            activity: 'writing_board',
            zone: 'whiteboard',
            stance: 'propose',
            speechBubble: '我先把整套核心方案写到白板上',
          });
        }
        if (p.roleId === p1.roleId) {
          return mk(p, {
            activity: 'thinking',
            zone: 'seat',
            speechBubble: '正在推演目标受众核心痛点…',
          });
        }
        return mk(p, {});
      }),
    );

    const t1 = window.setTimeout(() => {
      setDemoActors(
        baseParticipants.map((p) => {
          if (p.roleId === p0.roleId) {
            return mk(p, {
              activity: 'presenting',
              zone: 'whiteboard',
              stance: 'propose',
              speechBubble: '第一版骨架已上墙，大家看下盲区',
            });
          }
          if (p.roleId === p2.roleId && p2.roleId !== p0.roleId) {
            return mk(p, {
              activity: 'coordinating',
              zone: 'huddle',
              stance: 'coordinate',
              targetRoleId: p3.roleId,
              targetRoleName: p3.roleName,
              speechBubble: '我们去咖啡角把数据逻辑先对齐一下',
            });
          }
          if (p.roleId === p3.roleId && p3.roleId !== p2.roleId) {
            return mk(p, {
              activity: 'responding',
              zone: 'huddle',
              speechBubble: '好，我顺便补充反例校验',
            });
          }
          if (p.roleId === p1.roleId) {
            return mk(p, { activity: 'thinking', zone: 'seat' });
          }
          return mk(p, {});
        }),
      );
    }, 1800);

    const t2 = window.setTimeout(() => {
      setDemoActors(
        baseParticipants.map((p) => {
          if (p.roleId === p1.roleId) {
            return mk(p, {
              activity: 'speaking',
              zone: 'seat',
              stance: 'build_on',
              targetRoleId: p0.roleId,
              targetRoleName: p0.roleName,
              speechBubble: '切入点很稳，我补一个高转化场景案例！',
            });
          }
          if (p.roleId === p0.roleId) {
            return mk(p, { activity: 'responding', zone: 'whiteboard' });
          }
          if (p.roleId === p3.roleId && p3.roleId !== p1.roleId) {
            return mk(p, {
              activity: 'speaking',
              zone: 'seat',
              stance: 'challenge',
              targetRoleId: p0.roleId,
              targetRoleName: p0.roleName,
              speechBubble: '提醒一句：开篇节奏得砍掉废话',
            });
          }
          return mk(p, {});
        }),
      );
    }, 4200);

    // 收尾按每人 160ms 错峰自然归位，告别一帧硬切与齐刷刷机械回滑
    const staggerTimers: number[] = [];
    baseParticipants.forEach((part, idx) => {
      const st = window.setTimeout(() => {
        setDemoActors((curr) =>
          curr
            ? curr.map((a) =>
                a.roleId === part.roleId
                  ? {
                      ...a,
                      activity: 'idle',
                      zone: 'seat',
                      stance: undefined,
                      targetRoleId: undefined,
                      targetRoleName: undefined,
                      speechBubble: undefined,
                    }
                  : a,
              )
            : null,
        );
      }, 6100 + idx * 160);
      staggerTimers.push(st);
    });

    const tEnd = window.setTimeout(() => {
      setDemoActors(null);
      demoTimersRef.current = [];
    }, 6100 + baseParticipants.length * 160 + 500);

    demoTimersRef.current = [t1, t2, ...staggerTimers, tEnd];
  };

  // 响应外部 TheaterActionStrip 点击「演示 / 停止」信号
  const demoSignalSeenRef = useRef(demoTriggerSignal);
  useEffect(() => {
    if (demoTriggerSignal === demoSignalSeenRef.current) return;
    demoSignalSeenRef.current = demoTriggerSignal;
    toggleDailyDemo();
  }, [demoTriggerSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const liveTicker = useMemo(() => {
    if (demoActors) {
      return '正在播放「办公室日常演示」（零 Token 消耗）';
    }
    const roundNum =
      focusedRound && focusedRound > 0
        ? focusedRound
        : activeRun?.currentRound ?? 1;

    if (isReplaying) {
      const speaker = actorNodes.find(
        (n) =>
          n.activity === 'speaking' ||
          n.activity === 'presenting' ||
          n.activity === 'writing_board' ||
          n.activity === 'coordinating',
      );
      return speaker
        ? `回放 · 第 ${roundNum} 轮 · ${speaker.shortName} ${getActivityLabel(speaker.activity, speaker.stance)}`
        : `回放 · 第 ${roundNum} 轮 · 逐句演绎合伙人现场讨论`;
    }
    const activeNode =
      actorNodes.find(
        (n) =>
          n.activity === 'coordinating' ||
          n.activity === 'speaking' ||
          n.activity === 'writing_board' ||
          n.activity === 'presenting',
      ) ?? actorNodes.find((n) => n.activity === 'thinking');

    if (!activeNode) {
      if (activeRun?.stage === 'FINALIZED') {
        return isRoundtable
          ? `圆桌共创已定稿 · 白板共演进 ${Math.max(1, proposalVersions.length)} 版方案`
          : '全员协作已完成，可在右栏一键交付 Antigravity';
      }
      return '点击任意 3D 小人热切模型 / 派任务，或将任务卡直接拖放到小人身上';
    }

    const stanceMeta = activeNode.stance
      ? ROUNDTABLE_STANCE_META[activeNode.stance]
      : null;

    if (activeNode.activity === 'writing_board') {
      return `第 ${roundNum} 轮 · ${activeNode.shortName} 正在北墙玻璃白板更新核心方案`;
    }
    if (activeNode.activity === 'coordinating' && activeNode.targetRoleName) {
      return `第 ${roundNum} 轮 · ${activeNode.shortName} 与 ${getShortRoleName(activeNode.targetRoleName)} 在东侧咖啡角内部协调`;
    }
    if (activeNode.targetRoleName && stanceMeta) {
      return `第 ${roundNum} 轮 · ${activeNode.shortName} ${stanceMeta.label} → ${getShortRoleName(activeNode.targetRoleName)}`;
    }
    return `第 ${roundNum} 轮 · ${activeNode.shortName} ${getActivityLabel(activeNode.activity, activeNode.stance)}`;
  }, [
    demoActors,
    isReplaying,
    focusedRound,
    actorNodes,
    activeRun?.currentRound,
    activeRun?.stage,
    isRoundtable,
    proposalVersions.length,
  ]);

  const activeArcs = useMemo(() => {
    const list: Array<{
      id: string;
      x1: number;
      y1: number;
      cx: number;
      cy: number;
      x2: number;
      y2: number;
      midX: number;
      midY: number;
      stroke: string;
      label: string;
    }> = [];

    for (const node of actorNodes) {
      if (walkingMap[node.roleId]) continue;
      const isTalking =
        node.activity === 'speaking' ||
        node.activity === 'coordinating' ||
        node.activity === 'presenting';
      if (isTalking && node.targetRoleId) {
        const target = nodeMap.get(node.targetRoleId);
        if (target && target.roleId !== node.roleId) {
          const x1 = (node.xPct / 100) * SVG_W;
          const y1 = ((node.yPct - 12) / 100) * SVG_H;
          const x2 = (target.xPct / 100) * SVG_W;
          const y2 = ((target.yPct - 12) / 100) * SVG_H;
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const lift = Math.max(44, Math.min(92, Math.hypot(x2 - x1, y2 - y1) * 0.24));
          const cx = mx;
          const cy = Math.max(36, my - lift);
          const stanceKey: RoundtableStance =
            node.activity === 'coordinating'
              ? 'coordinate'
              : (node.stance ?? 'build_on');
          const style = ROUNDTABLE_STANCE_STYLE[stanceKey];
          list.push({
            id: `${node.roleId}->${target.roleId}`,
            x1,
            y1,
            cx,
            cy,
            x2,
            y2,
            midX: 0.25 * x1 + 0.5 * cx + 0.25 * x2,
            midY: 0.25 * y1 + 0.5 * cy + 0.25 * y2,
            stroke: style.strokeHex,
            label:
              node.activity === 'coordinating'
                ? '内部协调'
                : ROUNDTABLE_STANCE_META[stanceKey].label,
          });
        }
      }
    }
    return list;
  }, [actorNodes, nodeMap, walkingMap]);

  const activeActorSeatIndices = useMemo(
    () =>
      actorNodes
        .filter((n) => n.zone === 'seat' && n.activity !== 'idle' && !walkingMap[n.roleId])
        .map((n) => n.seatIndex),
    [actorNodes, walkingMap],
  );

  const isWhiteboardActive = actorNodes.some(
    (n) => n.zone === 'whiteboard' || n.activity === 'writing_board' || n.activity === 'presenting',
  );
  const isHuddleActive = actorNodes.some(
    (n) => n.zone === 'huddle' || n.activity === 'coordinating',
  );

  const whiteboardVersion = latestProposal
    ? latestProposal.version
    : roomDetail?.handoffPacks[0]?.revision ?? 0;
  const whiteboardHeadline = latestProposal
    ? latestProposal.changelog[0] || latestProposal.summary || latestProposal.title
    : blackboard?.problemBrief || room?.title || '点击任意 3D 小人热切模型或派发任务';
  const whiteboardStickyColors = useMemo(() => {
    const count = Math.min(
      5,
      Math.max(1, proposalVersions.length || subtasks.filter((s) => s.status === 'DONE').length || 2),
    );
    return ['#60A5FA', '#FBBF24', '#34D399', '#818CF8', '#FB7185'].slice(0, count);
  }, [proposalVersions.length, subtasks]);

  const selectedNode = selectedActorRoleId
    ? nodeMap.get(selectedActorRoleId) ?? null
    : null;
  const selectedRole = selectedNode
    ? selectedNode.participant?.role ?? roleMap.get(selectedNode.roleId) ?? null
    : null;
  const selectedActorLive = selectedNode
    ? effectiveLiveActors.find((a) => a.roleId === selectedNode.roleId) ?? null
    : null;

  // === 1. 三栏精读态：顶部 42px 极简实况条（不占空间，点击小人随时切回剧场） ===
  if (stageMode === 'split') {
    return (
      <div className="h-[42px] px-3.5 bg-white border-b border-slate-900/8 flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              if (latestProposal) {
                setHighlightedProposalVersion(latestProposal.version);
              }
              onFocusEvolution?.();
            }}
            className="tactile-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200/80 text-[11px] font-semibold shrink-0 hover:bg-blue-100/70"
          >
            <FileText className="w-3 h-3" />
            <span>白板 v{whiteboardVersion}</span>
          </button>

          <span className="text-[11.5px] font-medium text-slate-600 truncate hidden md:inline">
            {liveTicker}
          </span>

          <div className="flex items-center gap-1.5 shrink-0">
            {actorNodes.map((n) => {
              const busy = n.activity !== 'idle';
              return (
                <button
                  key={n.roleId}
                  type="button"
                  onClick={() => {
                    setStageMode('theater');
                    setSelectedActorRoleId(n.roleId);
                    setActorAnchorPoint(null);
                  }}
                  title={`${n.roleName} (${n.modelName}) — 切回 3D 剧场并查看小人`}
                  className={`inline-flex items-center gap-1.5 pl-1 pr-2 py-0.5 rounded-full text-[11px] border transition-colors ${
                    busy
                      ? `${n.palette.bg} ${n.palette.text} ${n.palette.border} font-semibold`
                      : 'bg-slate-50 text-slate-600 border-slate-200/80 hover:border-slate-300'
                  }`}
                >
                  <CharacterAvatarBadge
                    appearance={n.appearance}
                    size={20}
                    ringColor={busy ? n.palette.accentHex : undefined}
                  />
                  <span>{n.shortName}</span>
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setStageMode('theater')}
          className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 text-[11px] font-medium shrink-0"
        >
          <Clapperboard className="w-3.5 h-3.5 text-blue-600" />
          <span>回到 3D 剧场</span>
        </button>
      </div>
    );
  }

  // === 2. V6 实时互动剧场主舞台（零遮挡、无底部漂浮 Dock，紧贴下方字幕台与操作条） ===
  const figureSize = Math.round(
    Math.max(88, Math.min(148, innerSize.height * 0.255)),
  );

  return (
    <section className="flex-1 min-h-0 h-full overflow-hidden bg-[#ECE8E1] select-none flex flex-col relative">
      {/* 左上角极轻暖白磨砂动态播报浮标 */}
      <div className="pointer-events-none absolute top-2.5 left-3 z-[60] max-w-[min(460px,calc(100%-96px))] flex items-center gap-2">
        <div
          className="pointer-events-auto inline-flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#FAF6F0]/88 backdrop-blur-md border border-[#947E66]/22 shadow-[0_4px_14px_rgba(59,51,43,0.08)] min-w-0"
          title={liveTicker}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
              runningNow || isReplaying ? 'bg-blue-600 animate-pulse' : 'bg-emerald-500'
            }`}
          />
          <span className="text-[11px] font-medium text-[#3B332B] truncate">
            {liveTicker}
          </span>
        </div>

        {filterByRoleId ? (
          <button
            type="button"
            onClick={() => setFilterByRoleId(null)}
            className="pointer-events-auto tactile-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-medium shadow-sm shrink-0"
          >
            <Filter className="w-2.5 h-2.5" />
            <span>仅看 {nodeMap.get(filterByRoleId)?.shortName ?? '成员'}</span>
            <X className="w-2.5 h-2.5" />
          </button>
        ) : null}
      </div>

      {/* 温润浅暖石 (#ECE8E1) 舞台容器 + 严格 16:9 完整无裁切阳光微缩工作室 */}
      <div
        ref={outerStageRef}
        className="relative w-full flex-1 min-h-0 bg-[#ECE8E1] overflow-hidden flex items-center justify-center p-2.5"
        onClick={(e) => {
          if (e.target === e.currentTarget) {
            setSelectedActorRoleId(null);
          }
        }}
      >
        <div
          ref={innerStageRef}
          style={{
            width: `${innerSize.width}px`,
            height: `${innerSize.height}px`,
          }}
          className="relative shrink-0 rounded-2xl overflow-visible shadow-[0_12px_40px_rgba(59,51,43,0.13)]"
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setSelectedActorRoleId(null);
            }
          }}
        >
          {/* 1. 3D 阳光微缩建筑工作室底图 + 交互热区（白板、咖啡角、董事长黑皮老板椅） */}
          <div className="absolute inset-0 rounded-2xl overflow-hidden">
            <OfficeSceneBackdrop
              seatCount={baseParticipants.length}
              seatCoords={backdropSeatCoords}
              whiteboardVersion={whiteboardVersion}
              whiteboardHeadline={whiteboardHeadline}
              whiteboardStickyColors={whiteboardStickyColors}
              isWhiteboardActive={isWhiteboardActive}
              isHuddleActive={isHuddleActive}
              activeActorSeatIndices={activeActorSeatIndices}
              sandboxMode
              onWhiteboardClick={() => {
                if (latestProposal) {
                  setHighlightedProposalVersion(latestProposal.version);
                }
                onFocusEvolution?.();
              }}
              onCoffeeCornerClick={() => {
                void handleSendReaction('coffee', actorNodes[0]?.roleId ?? null);
              }}
              onChairClick={() => {
                setTheaterRightTab('chat');
                onFocusStream?.();
              }}
            />
          </div>

          {/* 2. 16:9 实时 SVG 对话贝塞尔流光弧线层 */}
          <svg
            className="absolute inset-0 w-full h-full pointer-events-none z-20"
            viewBox={`0 0 ${SVG_W} ${SVG_H}`}
            preserveAspectRatio="xMidYMid meet"
          >
            {activeArcs.map((arc) => (
              <g key={arc.id}>
                <path
                  d={`M ${arc.x1} ${arc.y1} Q ${arc.cx} ${arc.cy} ${arc.x2} ${arc.y2}`}
                  fill="none"
                  stroke={arc.stroke}
                  strokeWidth="5"
                  strokeOpacity="0.2"
                  strokeLinecap="round"
                />
                <path
                  d={`M ${arc.x1} ${arc.y1} Q ${arc.cx} ${arc.cy} ${arc.x2} ${arc.y2}`}
                  fill="none"
                  stroke={arc.stroke}
                  strokeWidth="2.4"
                  strokeDasharray="7 6"
                  strokeLinecap="round"
                  className="office-arc-flow"
                />
                <circle cx={arc.x2} cy={arc.y2} r="4.5" fill={arc.stroke} />
                <g transform={`translate(${arc.midX}, ${arc.midY})`}>
                  <rect
                    x="-36"
                    y="-12"
                    width="72"
                    height="24"
                    rx="12"
                    fill="#FFFFFF"
                    fillOpacity="0.96"
                    stroke={arc.stroke}
                    strokeWidth="1.3"
                  />
                  <text
                    x="0"
                    y="4"
                    textAnchor="middle"
                    fontSize="11.5"
                    fontWeight="700"
                    fill={arc.stroke}
                  >
                    {arc.label}
                  </text>
                </g>
              </g>
            ))}
          </svg>

          {/* 3. FigJam 式飘浮微光 Reaction 粒子层（按房间 key 隔离，避免切房重放旧粒子） */}
          <StageReactionLayer
            key={room?.id ?? 'none'}
            reactions={reactions}
            actorPositions={actorPositions}
          />

          {/* 4. 3D 盲盒手办级职场小人实体层（安全站位 + 过道绕行自适应步速 + 暖色隐形轻名牌 + 气泡弹入） */}
          {actorNodes.map((node) => {
            const coord = walkCoordsOverride[node.roleId] ?? {
              xPct: node.xPct,
              yPct: node.yPct,
            };
            const pxX = Math.round((coord.xPct / 100) * innerSize.width);
            const pxY = Math.round((coord.yPct / 100) * innerSize.height);
            const walkMs = walkDurationMs[node.roleId] ?? 620;

            const walk = walkingMap[node.roleId];
            const isWalking = Boolean(walk);
            const pose: CharacterPose = isWalking ? 'walking' : node.activity;
            const facing: 'left' | 'right' = isWalking
              ? walk.facing
              : node.restingFacing;
            const seated = !isWalking && node.zone === 'seat';

            const isSpeaking =
              !isWalking &&
              (node.activity === 'speaking' ||
                node.activity === 'presenting' ||
                node.activity === 'coordinating' ||
                node.activity === 'writing_board');
            const isThinking = !isWalking && node.activity === 'thinking';
            const isResponding = !isWalking && node.activity === 'responding';
            const isSelected = selectedActorRoleId === node.roleId;
            const isFiltered = filterByRoleId === node.roleId;
            const isDropActive = dragOverRoleId === node.roleId;
            const isModelFlashed = flashedRoleId === node.roleId;

            const stanceStyle = node.stance
              ? ROUNDTABLE_STANCE_STYLE[node.stance]
              : null;
            const ringColor =
              node.activity === 'coordinating'
                ? '#4F46E5'
                : stanceStyle?.strokeHex ?? node.appearance.accentColor;

            const clippedBubble = node.speechBubble
              ? node.speechBubble.length > 26
                ? `${node.speechBubble.slice(0, 26)}…`
                : node.speechBubble
              : '';

            // 当角色处于中区发言且目标邻座就在左侧/右侧近处时，气泡轻微反向偏移 14%，避免压住邻座「倾听回应」微标
            const targetNode = node.targetRoleId
              ? nodeMap.get(node.targetRoleId) ?? null
              : null;
            const targetOnImmediateLeft =
              isSpeaking &&
              targetNode &&
              targetNode.xPct < coord.xPct &&
              coord.xPct - targetNode.xPct < 24;
            const targetOnImmediateRight =
              isSpeaking &&
              targetNode &&
              targetNode.xPct > coord.xPct &&
              targetNode.xPct - coord.xPct < 24;

            const bubbleAlignClass =
              coord.xPct < 20
                ? 'left-0'
                : coord.xPct > 76
                  ? 'right-0'
                  : targetOnImmediateLeft
                    ? 'left-1/2 -translate-x-[36%]'
                    : targetOnImmediateRight
                      ? 'left-1/2 -translate-x-[64%]'
                      : 'left-1/2 -translate-x-1/2';

            const baseZ = 20 + Math.round(coord.yPct * 0.3);
            const depthZ =
              isSelected || isSpeaking || isDropActive
                ? Math.min(50, baseZ + 6)
                : baseZ;

            return (
              <div
                key={node.roleId}
                style={{
                  transform: `translate3d(${pxX}px, ${pxY}px, 0) translate(-50%, -100%)`,
                  zIndex: depthZ,
                  ['--walk-ms' as string]: `${walkMs}ms`,
                }}
                className="group/actor office-actor-mover absolute left-0 top-0"
                onDragOver={(e) => {
                  if (e.dataTransfer.types.includes(TASK_DRAG_MIME)) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverRoleId !== node.roleId) {
                      setDragOverRoleId(node.roleId);
                    }
                  }
                }}
                onDragLeave={() => {
                  if (dragOverRoleId === node.roleId) {
                    setDragOverRoleId(null);
                  }
                }}
                onDrop={(e) => void handleDropTaskOnActor(e, node.roleId, node.shortName)}
              >
                {/* 头顶悬浮毛玻璃气泡 / 思考流光胶囊（绑定 .office-bubble-pop 平滑弹入） */}
                {isThinking ? (
                  <div
                    className={`pointer-events-none absolute bottom-[104%] whitespace-nowrap ${bubbleAlignClass}`}
                  >
                    <div
                      data-active="true"
                      className="office-bubble-pop optical-shimmer-pill rounded-full px-2.5 py-0.5 text-[10px] font-medium text-slate-700 flex items-center gap-1 shadow-sm"
                    >
                      <Sparkles className="w-2.5 h-2.5 text-sky-500" />
                      <span>思考中…</span>
                    </div>
                  </div>
                ) : isSpeaking && clippedBubble ? (
                  <div
                    className={`pointer-events-none absolute bottom-[104%] w-max max-w-[200px] ${bubbleAlignClass}`}
                  >
                    <div
                      className="office-bubble-pop rounded-xl bg-white/95 backdrop-blur-md border px-2.5 py-1.5 text-[10.5px] leading-snug text-slate-800 shadow-md shadow-slate-900/12"
                      style={{ borderColor: `${ringColor}70` }}
                    >
                      <div className="flex items-start gap-1.5">
                        <span
                          className="w-1.5 h-1.5 rounded-full mt-1 shrink-0"
                          style={{ backgroundColor: ringColor }}
                        />
                        <span className="line-clamp-2">{clippedBubble}</span>
                      </div>
                    </div>
                  </div>
                ) : isResponding ? (
                  <div
                    className={`pointer-events-none absolute bottom-[104%] whitespace-nowrap ${bubbleAlignClass}`}
                  >
                    <span className="office-bubble-pop inline-block px-2 py-0.5 rounded-full bg-white/92 backdrop-blur-sm border border-slate-300/90 text-[9.5px] font-medium text-slate-700 shadow-xs">
                      倾听回应
                    </span>
                  </div>
                ) : null}

                {/* 3D 小人点击主体：点击记录精确屏幕锚点，就在该小人身旁自然弹出可拖拽检视卡 */}
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    e.currentTarget.blur();
                    if (isSelected) {
                      setSelectedActorRoleId(null);
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    setActorAnchorPoint({
                      x: Math.round(rect.right + 12),
                      y: Math.round(rect.top),
                    });
                    setSelectedActorRoleId(node.roleId);
                  }}
                  title={`${node.roleName} · ${node.modelName}（点击热切换模型 / 派任务 / 互动）`}
                  className="relative block focus:outline-none cursor-pointer"
                >
                  <div className="transition-transform duration-150 group-hover/actor:scale-[1.04] origin-bottom">
                    <OfficeCharacterFigure
                      appearance={node.appearance}
                      pose={pose}
                      facing={facing}
                      seated={seated}
                      stanceColor={isSpeaking || isThinking ? ringColor : undefined}
                      selected={isSelected || isFiltered}
                      dropTargetActive={isDropActive}
                      size={figureSize}
                    />
                  </div>
                </button>

                {/* V5 暖色隐形轻名牌：平时极轻短名 + 5px 状态微点，悬停或选中才展模型短名 */}
                <div className="pointer-events-none absolute top-[calc(100%+2px)] left-1/2 -translate-x-1/2 flex items-center whitespace-nowrap">
                  <div
                    className={`inline-flex items-center gap-1 px-2 py-[2px] rounded-full backdrop-blur-sm border transition-all duration-150 ${
                      isModelFlashed
                        ? 'bg-sky-50/95 text-sky-900 border-sky-400 shadow-sm optical-absorb-flash'
                        : isSelected
                          ? 'bg-[#2C251F]/92 text-[#FAF6F0] border-[#2C251F] shadow-sm'
                          : 'bg-[#FAF6F0]/86 text-[#3B332B] border-[#947E66]/22 shadow-[0_2px_8px_rgba(59,51,43,0.08)]'
                    }`}
                  >
                    <span
                      className={`w-[5px] h-[5px] rounded-full shrink-0 ${
                        isSpeaking || isThinking ? 'animate-pulse' : ''
                      }`}
                      style={{
                        backgroundColor:
                          isSpeaking || isThinking
                            ? ringColor
                            : node.appearance.accentColor,
                      }}
                    />
                    <span className="text-[10px] font-semibold leading-none tracking-tight">
                      {node.shortName}
                    </span>
                    <span
                      title={`当前模型：${node.modelName}`}
                      className={`font-mono text-[8.5px] leading-none max-w-[68px] truncate ${
                        isSelected || isModelFlashed
                          ? 'inline'
                          : 'hidden group-hover/actor:inline'
                      } ${isSelected ? 'text-[#FAF6F0]/75' : 'text-[#6E5F51]'}`}
                    >
                      · {formatCompactModelName(node.modelName)}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* 5. 可拖拽小人检视浮窗（基于 DraggableWindow，锚定在所点小人身旁自然弹出并可任意拖走） */}
        {selectedNode && selectedRole ? (
          <ActorInspectorPopover
            key={selectedNode.roleId}
            open
            anchorPoint={actorAnchorPoint}
            role={selectedRole}
            participant={selectedNode.participant}
            actorState={selectedActorLive}
            providers={providers}
            switchingProvider={switchingProvider}
            isFiltered={filterByRoleId === selectedNode.roleId}
            onSelectProvider={(overrideProviderId) =>
              void handleHotSwitchProvider(selectedNode.roleId, overrideProviderId)
            }
            onMention={() => {
              requestMentionInStream(selectedNode.shortName);
              onFocusStream?.();
              setSelectedActorRoleId(null);
            }}
            onAssignTask={() => {
              requestCreateTaskForRole(selectedNode.roleId);
              setSelectedActorRoleId(null);
            }}
            onToggleFilter={() => {
              const nextFilter =
                filterByRoleId === selectedNode.roleId ? null : selectedNode.roleId;
              setFilterByRoleId(nextFilter);
              setSelectedActorRoleId(null);
              if (nextFilter) {
                setTheaterRightTab('chat');
                onFocusStream?.();
              }
            }}
            onSendReaction={(kind) =>
              void handleSendReaction(kind, selectedNode.roleId)
            }
            onClose={() => setSelectedActorRoleId(null)}
          />
        ) : null}
      </div>
    </section>
  );
}
