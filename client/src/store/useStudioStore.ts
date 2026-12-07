import { create } from 'zustand';
import type {
  AppSettingsDTO,
  HandoffPackDTO,
  ModelProviderDTO,
  ProjectDTO,
  RoleDTO,
  RoomDetailDTO,
  RoomDTO,
  RoomReactionDTO,
  RoomSseEvent,
  RoomTaskDTO,
  RunDTO,
  RunHitlRequiredEvent,
  TurnDTO,
} from '@shared/types';
import {
  handoffsApi,
  projectsApi,
  providersApi,
  rolesApi,
  roomsApi,
  settingsApi,
  type McpConfigResponse,
} from '../lib/api';
import { isPartnerPmRole } from '../lib/format';

export type NavTab =
  | 'spark'
  | 'workspace'
  | 'projects'
  | 'roles'
  | 'providers'
  | 'bridge';

export type SseStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

/** Warm 3D Living Studio 极简核心 UI 态 */
export type ChatPanelMode = 'closed' | 'side' | 'floating';
export type ActiveOverlay = 'none' | 'history' | 'team' | 'document';
export type AmbientLightingMode = 'afternoon' | 'sunset' | 'night';

const AMBIENT_STORAGE_KEY = 'warm_studio_ambient_lighting_v1';

function readInitialAmbientLighting(): AmbientLightingMode {
  try {
    const raw = window.localStorage.getItem(AMBIENT_STORAGE_KEY);
    if (raw === 'afternoon' || raw === 'sunset' || raw === 'night') {
      return raw;
    }
  } catch {
    // 忽略无存储环境
  }
  return 'afternoon';
}

function saveAmbientLighting(mode: AmbientLightingMode) {
  try {
    window.localStorage.setItem(AMBIENT_STORAGE_KEY, mode);
  } catch {
    // 忽略写入受限环境
  }
}

export type OfficeStageMode = 'theater' | 'split';
export type TheaterRightTab = 'chat' | 'evolution' | 'deliver';
export type MiddlePaneTab = 'evolution' | 'tasks';

export interface ToastItem {
  id: string;
  tone: 'info' | 'success' | 'warning' | 'error';
  title: string;
  description?: string;
}

interface StudioState {
  // 导航与壳状态
  activeTab: NavTab;
  activeRoomId: string | null;
  activeProjectId: string | null;
  sidebarCollapsed: boolean;
  bootstrapping: boolean;

  // 全局实体列表
  providers: ModelProviderDTO[];
  roles: RoleDTO[];
  projects: ProjectDTO[];
  rooms: RoomDTO[];
  handoffs: HandoffPackDTO[];
  settings: AppSettingsDTO | null;
  mcpConfig: McpConfigResponse | null;

  // 当前讨论工作台状态
  roomDetail: RoomDetailDTO | null;
  roomLoading: boolean;
  sseStatus: SseStatus;
  hitlNotice: RunHitlRequiredEvent | null;
  newlyPublishedPackId: string | null;
  /** 记录每个正在流式思考的 turnId 开始时间戳（用于实时秒表） */
  turnStartedAtMs: Record<string, number>;

  // Warm 3D Living Studio 核心极简单画布 UI 状态
  autonomousLifeEnabled: boolean;
  ambientLighting: AmbientLightingMode;
  chatPanelMode: ChatPanelMode;
  activeOverlay: ActiveOverlay;
  draftSelectedRoleIds: string[];
  unreadChatCount: number;
  replayTurnId: string | null;

  // 兼容旧版子模块字段
  officeStageMode: OfficeStageMode;
  selectedActorRoleId: string | null;
  filterByRoleId: string | null;
  pendingMentionText: string | null;
  highlightedProposalVersion: number | null;
  highlightedTurnId: string | null;

  floatingChatOpen: boolean;
  unreadFloatingCount: number;
  tasksWindowOpen: boolean;
  boardWindowOpen: boolean;
  theaterRightTab: TheaterRightTab;
  theaterEvoSubTab: MiddlePaneTab;
  middlePaneTab: MiddlePaneTab;
  commandPaletteOpen: boolean;
  shortcutHudOpen: boolean;
  pendingTaskAssigneeRoleId: string | null;

  // Toast 通知
  toasts: ToastItem[];

  // Warm 3D Living Studio 核心 Actions
  setAutonomousLifeEnabled: (enabled: boolean) => void;
  toggleAutonomousLife: () => void;
  setAmbientLighting: (mode: AmbientLightingMode) => void;
  cycleAmbientLighting: () => void;
  setReplayTurnId: (turnId: string | null) => void;
  requestComposerPrompt: (promptText: string) => void;
  setChatPanelMode: (mode: ChatPanelMode) => void;
  setActiveOverlay: (overlay: ActiveOverlay) => void;
  toggleOverlay: (overlay: Exclude<ActiveOverlay, 'none'>) => void;
  setDraftSelectedRoleIds: (roleIds: string[]) => void;
  toggleDraftRole: (roleId: string) => void;
  enterNewTopicMode: () => void;
  deleteRoom: (roomId: string) => Promise<void>;

  // 通用与兼容 Actions
  setActiveTab: (tab: NavTab) => void;
  toggleSidebar: () => void;
  setActiveProjectId: (id: string | null) => void;
  openRoom: (roomId: string) => Promise<void>;
  refreshActiveRoom: () => Promise<void>;
  setSseStatus: (status: SseStatus) => void;
  clearHitlNotice: () => void;
  clearNewlyPublishedFlag: () => void;
  setOfficeStageMode: (mode: OfficeStageMode) => void;
  setSelectedActorRoleId: (roleId: string | null) => void;
  setFilterByRoleId: (roleId: string | null) => void;
  requestMentionInStream: (roleName: string) => void;
  consumePendingMention: () => void;
  setHighlightedProposalVersion: (version: number | null) => void;
  setHighlightedTurnId: (turnId: string | null) => void;
  setFloatingChatOpen: (open: boolean) => void;
  toggleFloatingChat: () => void;
  clearUnreadFloatingCount: () => void;
  setTasksWindowOpen: (open: boolean) => void;
  toggleTasksWindow: () => void;
  setBoardWindowOpen: (open: boolean) => void;
  toggleBoardWindow: () => void;
  setTheaterRightTab: (tab: TheaterRightTab) => void;
  setTheaterEvoSubTab: (tab: MiddlePaneTab) => void;
  setMiddlePaneTab: (tab: MiddlePaneTab) => void;
  setCommandPaletteOpen: (open: boolean) => void;
  setShortcutHudOpen: (open: boolean) => void;
  requestCreateTaskForRole: (roleId: string | null) => void;
  consumePendingTaskAssignee: () => void;
  upsertRoomTask: (task: RoomTaskDTO) => void;
  removeRoomTask: (taskId: string) => void;
  appendRoomReaction: (reaction: RoomReactionDTO) => void;

  // 数据拉取
  bootstrap: () => Promise<void>;
  refreshProviders: () => Promise<void>;
  refreshRoles: () => Promise<void>;
  refreshProjects: () => Promise<void>;
  refreshRooms: () => Promise<void>;
  refreshHandoffs: () => Promise<void>;
  refreshSettings: () => Promise<void>;
  refreshMcpConfig: () => Promise<void>;

  // SSE 实时事件归约
  applySseEvent: (event: RoomSseEvent) => void;
  acceptNewRun: (roomId: string, run: RunDTO, triggerTurn?: TurnDTO | null) => void;
  upsertHandoffPack: (pack: HandoffPackDTO) => void;

  // Toast
  pushToast: (toast: Omit<ToastItem, 'id'>) => void;
  dismissToast: (id: string) => void;
}

let toastSeq = 0;
let roomSyncTicket = 0;

/**
 * 单调防倒退合并器：防止异步 HTTP `GET /api/rooms/:id` 过时快照覆盖刚刚到达的新 SSE 状态
 * （例如防止已被 SSE `turn.completed` 更新为 COMPLETED 的并行卡片被迟到的 STREAMING 快照倒退覆盖）。
 */
function mergeRoomDetailMonotonic(
  prev: RoomDetailDTO | null,
  incoming: RoomDetailDTO,
): RoomDetailDTO {
  if (!prev || prev.room.id !== incoming.room.id) {
    return incoming;
  }

  const prevTurnMap = new Map(prev.turns.map((t) => [t.id, t]));
  const mergedTurns = incoming.turns.map((inc) => {
    const old = prevTurnMap.get(inc.id);
    if (!old) return inc;
    const oldIsFinal = old.status !== 'STREAMING';
    const incIsFinal = inc.status !== 'STREAMING';
    // 若本地已是终态而快照仍停留在 STREAMING，保留更前进的本地终态
    if (oldIsFinal && !incIsFinal) {
      return old;
    }
    // 同为 STREAMING 时保留字数更多的增量，避免流式吐字回跳
    if (!oldIsFinal && !incIsFinal) {
      return {
        ...inc,
        contentText:
          old.contentText.length > inc.contentText.length
            ? old.contentText
            : inc.contentText,
        reasoningText:
          old.reasoningText.length > inc.reasoningText.length
            ? old.reasoningText
            : inc.reasoningText,
      };
    }
    return inc;
  });

  // 补回本地刚由 SSE 收到但快照尚未包含的新 turn（仅限同一次 activeRun）
  const incomingIds = new Set(incoming.turns.map((t) => t.id));
  const activeRunId = incoming.activeRun?.id ?? prev.activeRun?.id ?? null;
  for (const old of prev.turns) {
    if (!incomingIds.has(old.id) && old.runId === activeRunId) {
      mergedTurns.push(old);
    }
  }

  // 同 Run 合并 proposalVersions 与 officeActors 防止版本/状态倒退
  let mergedActiveRun = incoming.activeRun;
  if (
    prev.activeRun &&
    incoming.activeRun &&
    prev.activeRun.id === incoming.activeRun.id
  ) {
    const prevVers = prev.activeRun.blackboard.proposalVersions ?? [];
    const incVers = incoming.activeRun.blackboard.proposalVersions ?? [];
    const verMap = new Map(prevVers.map((v) => [v.version, v]));
    for (const v of incVers) verMap.set(v.version, v);
    const mergedVersions = Array.from(verMap.values()).sort(
      (a, b) => a.version - b.version,
    );

    const prevActors = prev.activeRun.blackboard.officeActors ?? [];
    const incActors = incoming.activeRun.blackboard.officeActors ?? [];
    const mergedActors =
      incActors.length > 0 ? incActors : prevActors;

    mergedActiveRun = {
      ...incoming.activeRun,
      blackboard: {
        ...incoming.activeRun.blackboard,
        proposalVersions: mergedVersions,
        officeActors: mergedActors,
      },
    };
  }

  // 保留最近实时 Reaction 不被旧快照截断
  const reactionMap = new Map(prev.reactions.map((r) => [r.id, r]));
  for (const r of incoming.reactions) reactionMap.set(r.id, r);
  const mergedReactions = Array.from(reactionMap.values())
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-40);

  return {
    ...incoming,
    activeRun: mergedActiveRun,
    turns: mergedTurns,
    tasks: incoming.tasks ?? prev.tasks ?? [],
    reactions: mergedReactions,
  };
}

export const useStudioStore = create<StudioState>((set, get) => ({
  activeTab: 'spark',
  activeRoomId: null,
  activeProjectId: null,
  sidebarCollapsed: false,
  bootstrapping: true,

  providers: [],
  roles: [],
  projects: [],
  rooms: [],
  handoffs: [],
  settings: null,
  mcpConfig: null,

  roomDetail: null,
  roomLoading: false,
  sseStatus: 'idle',
  hitlNotice: null,
  newlyPublishedPackId: null,
  turnStartedAtMs: {},

  autonomousLifeEnabled: true,
  ambientLighting: readInitialAmbientLighting(),
  chatPanelMode: 'closed',
  activeOverlay: 'none',
  draftSelectedRoleIds: [],
  unreadChatCount: 0,
  replayTurnId: null,

  officeStageMode: 'theater',
  selectedActorRoleId: null,
  filterByRoleId: null,
  pendingMentionText: null,
  highlightedProposalVersion: null,
  highlightedTurnId: null,

  floatingChatOpen: false,
  unreadFloatingCount: 0,
  tasksWindowOpen: false,
  boardWindowOpen: false,
  theaterRightTab: 'chat',
  theaterEvoSubTab: 'evolution',
  middlePaneTab: 'evolution',
  commandPaletteOpen: false,
  shortcutHudOpen: false,
  pendingTaskAssigneeRoleId: null,

  toasts: [],

  setAutonomousLifeEnabled: (autonomousLifeEnabled) => set({ autonomousLifeEnabled }),
  toggleAutonomousLife: () =>
    set((s) => ({ autonomousLifeEnabled: !s.autonomousLifeEnabled })),
  setAmbientLighting: (ambientLighting) => {
    saveAmbientLighting(ambientLighting);
    set({ ambientLighting });
  },
  cycleAmbientLighting: () => {
    const order: AmbientLightingMode[] = ['afternoon', 'sunset', 'night'];
    const curr = get().ambientLighting;
    const next = order[(order.indexOf(curr) + 1) % order.length];
    saveAmbientLighting(next);
    set({ ambientLighting: next });
  },
  setReplayTurnId: (replayTurnId) =>
    set((s) => ({
      replayTurnId,
      highlightedTurnId: replayTurnId ?? s.highlightedTurnId,
    })),
  requestComposerPrompt: (promptText) =>
    set({
      pendingMentionText: promptText,
    }),
  setChatPanelMode: (chatPanelMode) =>
    set((s) => ({
      chatPanelMode,
      unreadChatCount: chatPanelMode !== 'closed' ? 0 : s.unreadChatCount,
    })),
  setActiveOverlay: (activeOverlay) => set({ activeOverlay }),
  toggleOverlay: (overlay) =>
    set((s) => ({
      activeOverlay: s.activeOverlay === overlay ? 'none' : overlay,
    })),
  setDraftSelectedRoleIds: (roleIds) =>
    set({
      draftSelectedRoleIds: Array.from(new Set(roleIds)).slice(0, 16),
    }),
  toggleDraftRole: (roleId) =>
    set((s) => {
      const exists = s.draftSelectedRoleIds.includes(roleId);
      if (exists && s.draftSelectedRoleIds.length <= 1) {
        // 至少保留 1 位伙伴在工作室中
        return s;
      }
      if (!exists && s.draftSelectedRoleIds.length >= 16) {
        return s;
      }
      return {
        draftSelectedRoleIds: exists
          ? s.draftSelectedRoleIds.filter((id) => id !== roleId)
          : [...s.draftSelectedRoleIds, roleId],
      };
    }),
  enterNewTopicMode: () => {
    roomSyncTicket += 1;
    set({
      activeRoomId: null,
      roomDetail: null,
      roomLoading: false,
      hitlNotice: null,
      chatPanelMode: 'closed',
      activeOverlay: 'none',
      selectedActorRoleId: null,
      filterByRoleId: null,
      highlightedTurnId: null,
      highlightedProposalVersion: null,
      replayTurnId: null,
      unreadChatCount: 0,
      unreadFloatingCount: 0,
    });
  },
  deleteRoom: async (roomId) => {
    await roomsApi.remove(roomId);
    if (get().activeRoomId === roomId) {
      roomSyncTicket += 1;
    }
    set((s) => {
      const remaining = s.rooms.filter((r) => r.id !== roomId);
      const deletingActive = s.activeRoomId === roomId;
      return {
        rooms: remaining,
        ...(deletingActive
          ? {
              activeRoomId: null,
              roomDetail: null,
              roomLoading: false,
              chatPanelMode: 'closed' as ChatPanelMode,
              hitlNotice: null,
              highlightedTurnId: null,
              replayTurnId: null,
              unreadChatCount: 0,
            }
          : {}),
      };
    });
  },

  setActiveTab: (tab) => set({ activeTab: tab }),
  toggleSidebar: () => set((s) => ({ sidebarCollapsed: !s.sidebarCollapsed })),
  setActiveProjectId: (id) => set({ activeProjectId: id }),
  setSseStatus: (sseStatus) => set({ sseStatus }),
  clearHitlNotice: () => set({ hitlNotice: null }),
  clearNewlyPublishedFlag: () => set({ newlyPublishedPackId: null }),
  setOfficeStageMode: (officeStageMode) =>
    set((s) => ({
      officeStageMode,
      // 切入三栏精读时自动收起浮出窗口，杜绝双胞胎面板
      floatingChatOpen: officeStageMode === 'split' ? false : s.floatingChatOpen,
      tasksWindowOpen: officeStageMode === 'split' ? false : s.tasksWindowOpen,
      boardWindowOpen: officeStageMode === 'split' ? false : s.boardWindowOpen,
      selectedActorRoleId: officeStageMode === 'split' ? null : s.selectedActorRoleId,
    })),
  setSelectedActorRoleId: (selectedActorRoleId) => set({ selectedActorRoleId }),
  setFilterByRoleId: (filterByRoleId) => set({ filterByRoleId }),
  requestMentionInStream: (roleName) =>
    set((s) => ({
      pendingMentionText: `@${roleName} `,
      // 在剧场工作台内直接切右半区到「现场讨论」，零遮挡；离开工作台时才弹独立浮窗
      theaterRightTab: s.activeTab === 'workspace' ? 'chat' : s.theaterRightTab,
      floatingChatOpen: s.activeTab !== 'workspace' ? true : s.floatingChatOpen,
      unreadFloatingCount: 0,
    })),
  consumePendingMention: () => set({ pendingMentionText: null }),
  setHighlightedProposalVersion: (highlightedProposalVersion) =>
    set({ highlightedProposalVersion }),
  setHighlightedTurnId: (highlightedTurnId) => set({ highlightedTurnId }),
  setFloatingChatOpen: (open) =>
    set((s) => ({
      floatingChatOpen: open,
      unreadFloatingCount: open ? 0 : s.unreadFloatingCount,
    })),
  toggleFloatingChat: () =>
    set((s) => {
      const next = !s.floatingChatOpen;
      return {
        floatingChatOpen: next,
        unreadFloatingCount: next ? 0 : s.unreadFloatingCount,
      };
    }),
  clearUnreadFloatingCount: () => set({ unreadFloatingCount: 0 }),
  setTasksWindowOpen: (tasksWindowOpen) => set({ tasksWindowOpen }),
  toggleTasksWindow: () => set((s) => ({ tasksWindowOpen: !s.tasksWindowOpen })),
  setBoardWindowOpen: (boardWindowOpen) => set({ boardWindowOpen }),
  toggleBoardWindow: () => set((s) => ({ boardWindowOpen: !s.boardWindowOpen })),
  setTheaterRightTab: (theaterRightTab) =>
    set((s) => ({
      theaterRightTab,
      unreadFloatingCount: theaterRightTab === 'chat' ? 0 : s.unreadFloatingCount,
    })),
  setTheaterEvoSubTab: (theaterEvoSubTab) => set({ theaterEvoSubTab }),
  setMiddlePaneTab: (middlePaneTab) => set({ middlePaneTab }),
  setCommandPaletteOpen: (commandPaletteOpen) => set({ commandPaletteOpen }),
  setShortcutHudOpen: (shortcutHudOpen) => set({ shortcutHudOpen }),
  requestCreateTaskForRole: (roleId) =>
    set((s) => ({
      pendingTaskAssigneeRoleId: roleId ?? '__ALL__',
      middlePaneTab: 'tasks',
      theaterRightTab: 'evolution',
      theaterEvoSubTab: 'tasks',
    })),
  consumePendingTaskAssignee: () => set({ pendingTaskAssigneeRoleId: null }),

  upsertRoomTask: (task) =>
    set((s) => {
      if (!s.roomDetail || s.roomDetail.room.id !== task.roomId) return s;
      const exists = s.roomDetail.tasks.some((t) => t.id === task.id);
      const nextTasks = exists
        ? s.roomDetail.tasks.map((t) => (t.id === task.id ? task : t))
        : [...s.roomDetail.tasks, task];
      nextTasks.sort((a, b) => a.sortOrder - b.sortOrder || a.createdAt.localeCompare(b.createdAt));
      return {
        roomDetail: { ...s.roomDetail, tasks: nextTasks },
      };
    }),

  removeRoomTask: (taskId) =>
    set((s) => {
      if (!s.roomDetail) return s;
      return {
        roomDetail: {
          ...s.roomDetail,
          tasks: s.roomDetail.tasks.filter((t) => t.id !== taskId),
        },
      };
    }),

  appendRoomReaction: (reaction) =>
    set((s) => {
      if (!s.roomDetail || s.roomDetail.room.id !== reaction.roomId) return s;
      if (s.roomDetail.reactions.some((r) => r.id === reaction.id)) return s;
      return {
        roomDetail: {
          ...s.roomDetail,
          reactions: [...s.roomDetail.reactions.slice(-39), reaction],
        },
      };
    }),

  pushToast: (toast) => {
    const id = `toast_${Date.now()}_${++toastSeq}`;
    set((s) => ({
      toasts: [...s.toasts.slice(-4), { ...toast, id }],
    }));
    window.setTimeout(() => {
      get().dismissToast(id);
    }, toast.tone === 'error' ? 6000 : 4000);
  },

  dismissToast: (id) =>
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  bootstrap: async () => {
    set({ bootstrapping: true });
    try {
      const results = await Promise.allSettled([
        providersApi.list(true),
        rolesApi.list(),
        projectsApi.list(),
        roomsApi.list(),
        handoffsApi.list(),
        settingsApi.get(),
        handoffsApi.getMcpConfig(),
      ]);

      const loadedRoles = results[1].status === 'fulfilled' ? results[1].value : [];
      const partners = loadedRoles.filter((r) => isPartnerPmRole(r));
      const defaultDraftIds =
        partners.length >= 2
          ? partners.slice(0, 4).map((r) => r.id)
          : loadedRoles.slice(0, 4).map((r) => r.id);

      set((s) => ({
        providers: results[0].status === 'fulfilled' ? results[0].value : [],
        roles: loadedRoles,
        draftSelectedRoleIds:
          s.draftSelectedRoleIds.length > 0 ? s.draftSelectedRoleIds : defaultDraftIds,
        projects: results[2].status === 'fulfilled' ? results[2].value : [],
        rooms: results[3].status === 'fulfilled' ? results[3].value : [],
        handoffs: results[4].status === 'fulfilled' ? results[4].value : [],
        settings: results[5].status === 'fulfilled' ? results[5].value : null,
        mcpConfig: results[6].status === 'fulfilled' ? results[6].value : null,
      }));
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '初始化数据加载失败',
        description: err instanceof Error ? err.message : '请检查后端服务是否已启动',
      });
    } finally {
      set({ bootstrapping: false });
    }
  },

  refreshProviders: async () => {
    try {
      const providers = await providersApi.list(true);
      set({ providers });
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '加载模型配置失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshRoles: async () => {
    try {
      const roles = await rolesApi.list();
      set((s) => {
        const validIds = new Set(roles.map((r) => r.id));
        const kept = s.draftSelectedRoleIds.filter((id) => validIds.has(id));
        const partners = roles.filter((r) => isPartnerPmRole(r));
        const fallback =
          partners.length >= 2
            ? partners.slice(0, 4).map((r) => r.id)
            : roles.slice(0, 4).map((r) => r.id);
        return {
          roles,
          draftSelectedRoleIds: kept.length > 0 ? kept : fallback,
        };
      });
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '加载角色列表失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshProjects: async () => {
    try {
      const projects = await projectsApi.list();
      set({ projects });
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '加载项目空间失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshRooms: async () => {
    try {
      const rooms = await roomsApi.list();
      set({ rooms });
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '加载讨论室列表失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshHandoffs: async () => {
    try {
      const handoffs = await handoffsApi.list();
      set({ handoffs });
    } catch (err) {
      get().pushToast({
        tone: 'error',
        title: '加载交付包列表失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  },

  refreshSettings: async () => {
    try {
      const settings = await settingsApi.get();
      set({ settings });
    } catch {
      // ignore silently if endpoint not ready
    }
  },

  refreshMcpConfig: async () => {
    try {
      const mcpConfig = await handoffsApi.getMcpConfig();
      set({ mcpConfig });
    } catch {
      // ignore silently
    }
  },

  openRoom: async (roomId) => {
    const ticket = ++roomSyncTicket;
    const switchingRoom = get().activeRoomId !== roomId;
    set((s) => ({
      activeRoomId: roomId,
      activeTab: 'workspace',
      roomLoading: true,
      hitlNotice: null,
      selectedActorRoleId: null,
      filterByRoleId: null,
      pendingTaskAssigneeRoleId: switchingRoom ? null : s.pendingTaskAssigneeRoleId,
      highlightedProposalVersion: null,
      highlightedTurnId: null,
      replayTurnId: switchingRoom ? null : s.replayTurnId,
      unreadFloatingCount: 0,
      unreadChatCount: 0,
      activeOverlay: 'none',
      chatPanelMode: s.chatPanelMode === 'floating' ? 'floating' : 'side',
      theaterRightTab: switchingRoom ? 'chat' : s.theaterRightTab,
      floatingChatOpen: s.officeStageMode === 'split' ? false : s.floatingChatOpen,
      tasksWindowOpen: switchingRoom && s.officeStageMode === 'split' ? false : s.tasksWindowOpen,
      boardWindowOpen: switchingRoom && s.officeStageMode === 'split' ? false : s.boardWindowOpen,
    }));
    try {
      const detail = await roomsApi.get(roomId);
      // 丢弃并发乱序中更早发出的过时响应（含快切话题或返回新话题场景）
      if (ticket < roomSyncTicket) return;
      set((s) => {
        if (s.activeRoomId !== roomId) return s;
        const merged =
          s.roomDetail?.room.id === detail.room.id
            ? mergeRoomDetailMonotonic(s.roomDetail, detail)
            : detail;
        const nextHitl: RunHitlRequiredEvent | null =
          merged.activeRun?.stage === 'PLAN_REVIEW'
            ? {
                type: 'run.hitl_required',
                roomId: merged.room.id,
                runId: merged.activeRun.id,
                reason: 'PLAN_REVIEW',
                stage: 'PLAN_REVIEW',
                message: '编排器已完成议题拆解与任务分工，请审阅或调整后放行执行。',
                subtasks: merged.subtasks,
                timestamp: merged.activeRun.startedAt,
              }
            : merged.room.status === 'awaiting_human' &&
                merged.room.orchestrationMode === 'partner_roundtable' &&
                merged.activeRun
              ? {
                  type: 'run.hitl_required',
                  roomId: merged.room.id,
                  runId: merged.activeRun.id,
                  reason: 'ROUND_CHECKPOINT',
                  stage: merged.activeRun.stage,
                  message: '本轮合伙人圆桌演进已完成，请审阅中央白板并决定继续下一轮或立即拍板定稿。',
                  timestamp: merged.activeRun.blackboard?.updatedAt || merged.activeRun.startedAt,
                }
              : null;
        return {
          roomDetail: merged,
          hitlNotice: nextHitl,
          rooms: s.rooms.some((r) => r.id === merged.room.id)
            ? s.rooms.map((r) => (r.id === merged.room.id ? { ...r, ...merged.room } : r))
            : [merged.room, ...s.rooms],
        };
      });
    } catch (err) {
      if (get().activeRoomId === roomId) {
        get().pushToast({
          tone: 'error',
          title: '无法打开讨论室',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    } finally {
      set((s) => (s.activeRoomId === roomId ? { roomLoading: false } : s));
    }
  },

  refreshActiveRoom: async () => {
    const roomId = get().activeRoomId;
    if (!roomId) return;
    const ticket = ++roomSyncTicket;
    try {
      const detail = await roomsApi.get(roomId);
      // 丢弃并发乱序中更早发出的过时响应
      if (ticket < roomSyncTicket) return;
      set((s) => {
        if (s.activeRoomId !== roomId) return s;
        const merged = mergeRoomDetailMonotonic(s.roomDetail, detail);
        return {
          roomDetail: merged,
          hitlNotice:
            merged.activeRun?.stage === 'PLAN_REVIEW'
              ? {
                  type: 'run.hitl_required',
                  roomId: merged.room.id,
                  runId: merged.activeRun.id,
                  reason: 'PLAN_REVIEW',
                  stage: 'PLAN_REVIEW',
                  message: '编排器已完成议题拆解与任务分工，请审阅或调整后放行执行。',
                  subtasks: merged.subtasks,
                  timestamp: merged.activeRun.startedAt,
                }
              : merged.room.status === 'awaiting_human' &&
                  merged.room.orchestrationMode === 'partner_roundtable' &&
                  merged.activeRun
                ? {
                    type: 'run.hitl_required',
                    roomId: merged.room.id,
                    runId: merged.activeRun.id,
                    reason: 'ROUND_CHECKPOINT',
                    stage: merged.activeRun.stage,
                    message: '本轮合伙人圆桌演进已完成，请审阅中央白板并决定继续下一轮或立即拍板定稿。',
                    timestamp:
                      merged.activeRun.blackboard?.updatedAt ||
                      merged.activeRun.startedAt,
                  }
                : s.hitlNotice?.reason === 'PLAN_REVIEW' ||
                    s.hitlNotice?.reason === 'ROUND_CHECKPOINT'
                  ? null
                  : s.hitlNotice,
        };
      });
    } catch {
      // silent during background resync
    }
  },

  upsertHandoffPack: (pack) =>
    set((s) => {
      const existsGlobal = s.handoffs.some((h) => h.id === pack.id);
      const nextGlobal = existsGlobal
        ? s.handoffs.map((h) => (h.id === pack.id ? pack : h))
        : [pack, ...s.handoffs];

      let nextDetail = s.roomDetail;
      if (nextDetail && nextDetail.room.id === pack.roomId) {
        const existsLocal = nextDetail.handoffPacks.some((h) => h.id === pack.id);
        const nextPacks = existsLocal
          ? nextDetail.handoffPacks.map((h) => (h.id === pack.id ? pack : h))
          : [pack, ...nextDetail.handoffPacks];
        nextDetail = {
          ...nextDetail,
          handoffPacks: nextPacks,
        };
      }
      return {
        handoffs: nextGlobal,
        roomDetail: nextDetail,
      };
    }),

  acceptNewRun: (roomId, run, triggerTurn) =>
    set((s) => {
      if (!s.roomDetail || s.roomDetail.room.id !== roomId) return s;
      const runsWithout = s.roomDetail.runs.filter((r) => r.id !== run.id);
      const nextTurns =
        triggerTurn && !s.roomDetail.turns.some((t) => t.id === triggerTurn.id)
          ? [...s.roomDetail.turns, triggerTurn]
          : s.roomDetail.turns;
      return {
        hitlNotice: null,
        roomDetail: {
          ...s.roomDetail,
          room: { ...s.roomDetail.room, status: 'running' },
          activeRun: run,
          runs: [run, ...runsWithout],
          subtasks: [],
          turns: nextTurns,
        },
        rooms: s.rooms.map((r) =>
          r.id === roomId ? { ...r, status: 'running' } : r,
        ),
      };
    }),

  applySseEvent: (event) => {
    const state = get();
    const detail = state.roomDetail;
    if (!detail || detail.room.id !== event.roomId) return;

    switch (event.type) {
      case 'run.stage_changed': {
        const roomStatus =
          event.stage === 'PLAN_REVIEW'
            ? 'awaiting_human'
            : event.stage === 'FINALIZED'
              ? 'finalized'
              : event.stage === 'FAILED' || event.stage === 'ABORTED'
                ? 'idle'
                : 'running';

        const isKnownActive = detail.activeRun && detail.activeRun.id === event.runId;
        const activeRun = isKnownActive
          ? {
              ...detail.activeRun!,
              stage: event.stage,
              currentRound: event.round,
              totalTokens: event.totalTokens,
              totalCostUsd: event.totalCostUsd,
              finishedAt:
                event.stage === 'FINALIZED' ||
                event.stage === 'FAILED' ||
                event.stage === 'ABORTED'
                  ? event.timestamp
                  : detail.activeRun!.finishedAt,
            }
          : detail.activeRun;

        set((s) => ({
          roomDetail: s.roomDetail
            ? {
                ...s.roomDetail,
                room: { ...s.roomDetail.room, status: roomStatus },
                activeRun,
                runs: activeRun
                  ? s.roomDetail.runs.map((r) => (r.id === activeRun.id ? activeRun : r))
                  : s.roomDetail.runs,
              }
            : null,
          rooms: s.rooms.map((r) =>
            r.id === event.roomId ? { ...r, status: roomStatus } : r,
          ),
          hitlNotice:
            (event.stage !== 'PLAN_REVIEW' && s.hitlNotice?.reason === 'PLAN_REVIEW') ||
            (roomStatus !== 'awaiting_human' &&
              s.hitlNotice?.reason === 'ROUND_CHECKPOINT')
              ? null
              : s.hitlNotice,
        }));

        if (!isKnownActive) {
          // 收到新一轮 Run 的早期状态切换时，立刻静默拉取最新房间快照以接纳新 runId
          void get().refreshActiveRoom();
        } else if (event.stage === 'FINALIZED') {
          void get().refreshRooms();
        }
        break;
      }

      case 'board.task_updated': {
        set((s) => {
          if (!s.roomDetail) return s;
          const idx = s.roomDetail.subtasks.findIndex(
            (t) => t.id === event.subtask.id,
          );
          const nextSubtasks =
            idx >= 0
              ? s.roomDetail.subtasks.map((t) =>
                  t.id === event.subtask.id ? event.subtask : t,
                )
              : [...s.roomDetail.subtasks, event.subtask].sort(
                  (a, b) => a.sortOrder - b.sortOrder,
                );
          return {
            roomDetail: {
              ...s.roomDetail,
              subtasks: nextSubtasks,
            },
          };
        });
        break;
      }

      case 'turn.started': {
        set((s) => {
          if (!s.roomDetail) return s;
          const exists = s.roomDetail.turns.some((t) => t.id === event.turn.id);
          const nextTurns = exists
            ? s.roomDetail.turns.map((t) =>
                t.id === event.turn.id ? event.turn : t,
              )
            : [...s.roomDetail.turns, event.turn];
          const chatNotVisible =
            (s.activeTab !== 'workspace' && !s.floatingChatOpen) ||
            (s.activeTab === 'workspace' &&
              s.officeStageMode === 'theater' &&
              s.theaterRightTab !== 'chat' &&
              !s.floatingChatOpen);
          return {
            roomDetail: { ...s.roomDetail, turns: nextTurns },
            turnStartedAtMs: {
              ...s.turnStartedAtMs,
              [event.turn.id]: Date.now(),
            },
            unreadFloatingCount:
              !exists && event.turn.senderType === 'role' && chatNotVisible
                ? s.unreadFloatingCount + 1
                : s.unreadFloatingCount,
            unreadChatCount:
              !exists && event.turn.senderType === 'role' && s.chatPanelMode === 'closed'
                ? s.unreadChatCount + 1
                : s.unreadChatCount,
          };
        });
        break;
      }

      case 'turn.delta': {
        set((s) => {
          if (!s.roomDetail) return s;
          const nextTurns = s.roomDetail.turns.map((t) => {
            if (t.id !== event.turnId) return t;
            if (event.channel === 'reasoning') {
              return { ...t, reasoningText: t.reasoningText + event.delta };
            }
            return { ...t, contentText: t.contentText + event.delta };
          });
          return {
            roomDetail: { ...s.roomDetail, turns: nextTurns },
          };
        });
        break;
      }

      case 'turn.completed': {
        set((s) => {
          if (!s.roomDetail) return s;
          const exists = s.roomDetail.turns.some((t) => t.id === event.turn.id);
          const nextTurns = exists
            ? s.roomDetail.turns.map((t) =>
                t.id === event.turn.id ? event.turn : t,
              )
            : [...s.roomDetail.turns, event.turn];
          const nextStarted = { ...s.turnStartedAtMs };
          delete nextStarted[event.turn.id];
          return {
            roomDetail: { ...s.roomDetail, turns: nextTurns },
            turnStartedAtMs: nextStarted,
          };
        });
        break;
      }

      case 'run.hitl_required': {
        set((s) => {
          if (!s.roomDetail) return s;
          return {
            hitlNotice: event,
            roomDetail: {
              ...s.roomDetail,
              room: { ...s.roomDetail.room, status: 'awaiting_human' },
              subtasks: event.subtasks ?? s.roomDetail.subtasks,
            },
          };
        });
        get().pushToast({
          tone: 'warning',
          title:
            event.reason === 'PLAN_REVIEW'
              ? '请审阅分工方案'
              : event.reason === 'ROUND_CHECKPOINT'
                ? '本轮圆桌演进完成，等待董事长拍板'
                : event.reason === 'BUDGET_WARNING'
                  ? '触发 Token / 预算预警'
                  : '存在待拍板分歧',
          description: event.message,
        });
        break;
      }

      case 'office.actor_state': {
        if (!detail.activeRun || detail.activeRun.id !== event.runId) {
          void get().refreshActiveRoom();
          break;
        }
        set((s) => {
          if (!s.roomDetail || !s.roomDetail.activeRun) return s;
          if (s.roomDetail.activeRun.id !== event.runId) return s;
          const prevActors = s.roomDetail.activeRun.blackboard.officeActors ?? [];
          const exists = prevActors.some((a) => a.roleId === event.actor.roleId);
          const nextActors = exists
            ? prevActors.map((a) =>
                a.roleId === event.actor.roleId ? event.actor : a,
              )
            : [...prevActors, event.actor];
          return {
            roomDetail: {
              ...s.roomDetail,
              activeRun: {
                ...s.roomDetail.activeRun,
                blackboard: {
                  ...s.roomDetail.activeRun.blackboard,
                  officeActors: nextActors,
                  updatedAt: event.timestamp,
                },
              },
            },
          };
        });
        break;
      }

      case 'proposal.version_updated': {
        if (!detail.activeRun || detail.activeRun.id !== event.runId) {
          void get().refreshActiveRoom();
          break;
        }
        set((s) => {
          if (!s.roomDetail || !s.roomDetail.activeRun) return s;
          if (s.roomDetail.activeRun.id !== event.runId) return s;
          const prevVersions =
            s.roomDetail.activeRun.blackboard.proposalVersions ?? [];
          const exists = prevVersions.some(
            (v) => v.version === event.proposal.version,
          );
          const nextVersions = exists
            ? prevVersions.map((v) =>
                v.version === event.proposal.version ? event.proposal : v,
              )
            : [...prevVersions, event.proposal].sort((a, b) => a.version - b.version);
          return {
            highlightedProposalVersion: event.proposal.version,
            roomDetail: {
              ...s.roomDetail,
              activeRun: {
                ...s.roomDetail.activeRun,
                blackboard: {
                  ...s.roomDetail.activeRun.blackboard,
                  proposalVersions: nextVersions,
                  updatedAt: event.timestamp,
                },
              },
            },
          };
        });
        break;
      }

      case 'task.updated': {
        get().upsertRoomTask(event.task);
        break;
      }

      case 'task.deleted': {
        get().removeRoomTask(event.taskId);
        break;
      }

      case 'office.reaction': {
        get().appendRoomReaction(event.reaction);
        break;
      }

      case 'participant.updated': {
        set((s) => {
          if (!s.roomDetail || s.roomDetail.room.id !== event.roomId) return s;
          const prevParts = s.roomDetail.room.participants ?? [];
          const nextParts = prevParts.some((p) => p.roleId === event.participant.roleId)
            ? prevParts.map((p) =>
                p.roleId === event.participant.roleId ? event.participant : p,
              )
            : [...prevParts, event.participant];

          const newModelName =
            event.participant.effectiveProvider?.modelName ??
            event.participant.role?.defaultProvider?.modelName;

          let nextActiveRun = s.roomDetail.activeRun;
          if (nextActiveRun && newModelName && nextActiveRun.blackboard.officeActors) {
            nextActiveRun = {
              ...nextActiveRun,
              blackboard: {
                ...nextActiveRun.blackboard,
                officeActors: nextActiveRun.blackboard.officeActors.map((a) =>
                  a.roleId === event.participant.roleId
                    ? { ...a, modelName: newModelName }
                    : a,
                ),
              },
            };
          }

          return {
            roomDetail: {
              ...s.roomDetail,
              room: { ...s.roomDetail.room, participants: nextParts },
              activeRun: nextActiveRun,
            },
          };
        });
        break;
      }

      case 'blackboard.updated': {
        if (!detail.activeRun || detail.activeRun.id !== event.runId) {
          void get().refreshActiveRoom();
          break;
        }
        set((s) => {
          if (!s.roomDetail || !s.roomDetail.activeRun) return s;
          if (s.roomDetail.activeRun.id !== event.runId) return s;
          return {
            roomDetail: {
              ...s.roomDetail,
              activeRun: {
                ...s.roomDetail.activeRun,
                blackboard: event.blackboard,
              },
            },
          };
        });
        break;
      }

      case 'handoff.published': {
        get().upsertHandoffPack(event.pack);
        set({ newlyPublishedPackId: event.pack.id });
        window.setTimeout(() => {
          if (get().newlyPublishedPackId === event.pack.id) {
            set({ newlyPublishedPackId: null });
          }
        }, 2800);
        get().pushToast({
          tone: 'success',
          title: `方案文档 v${event.pack.revision} 已就绪`,
          description: '点击右上角「方案文档」即可查看、一键复制提示词或导出',
        });
        break;
      }

      case 'run.error': {
        get().pushToast({
          tone: 'error',
          title: `协作运行异常 (${event.code})`,
          description: event.message,
        });
        break;
      }
    }
  },
}));
