import { useCallback, useEffect, useMemo } from 'react';
import {
  AtSign,
  CheckCircle2,
  Coffee,
  Cpu,
  FileText,
  FolderOpen,
  Keyboard,
  Loader2,
  MessageCircle,
  Plus,
  Sparkles,
  Sun,
  Users,
} from 'lucide-react';
import { useStudioStore } from './store/useStudioStore';
import { useRoomStream } from './hooks/useRoomStream';
import { rolesApi, roomsApi } from './lib/api';
import { isRunActive } from './lib/format';
import { LivingOfficeStage } from './components/office';
import {
  BottomComposerDock,
  DocumentExportDrawer,
  HistoryProjectsDrawer,
  NaturalChatDrawer,
  StudioTopBar,
  TeamAndModelsModal,
} from './components/studio';
import { ToastViewport } from './components/ui/ToastViewport';
import { WindowManagerProvider } from './components/windowing';
import {
  CommandPaletteModal,
  ShortcutHudModal,
  type CommandPaletteItem,
} from './components/floating';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(
    target.closest(
      '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]',
    ),
  );
}

/**
 * Warm 3D Living Studio — 极简单画布主壳层
 * - 100vw × 100vh 满屏唯一主角：LivingOfficeStage 温暖 3D 活工作室
 * - 顶部悬浮 4 入口玻璃岛 + 底部居中唯一大输入框 + 右侧真人感对话栏 + 3 个按需浮窗/抽屉
 * - 彻底告别 6 页面传统后台，所有日常操作都在这一个充满生命力的工作室里自然完成
 */
function LivingStudioShell() {
  const activeRoomId = useStudioStore((s) => s.activeRoomId);
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const rooms = useStudioStore((s) => s.rooms);
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const bootstrapping = useStudioStore((s) => s.bootstrapping);

  const autonomousLifeEnabled = useStudioStore((s) => s.autonomousLifeEnabled);
  const ambientLighting = useStudioStore((s) => s.ambientLighting);
  const chatPanelMode = useStudioStore((s) => s.chatPanelMode);
  const draftSelectedRoleIds = useStudioStore((s) => s.draftSelectedRoleIds);
  const selectedActorRoleId = useStudioStore((s) => s.selectedActorRoleId);
  const highlightedTurnId = useStudioStore((s) => s.highlightedTurnId);
  const replayTurnId = useStudioStore((s) => s.replayTurnId);
  const commandPaletteOpen = useStudioStore((s) => s.commandPaletteOpen);
  const shortcutHudOpen = useStudioStore((s) => s.shortcutHudOpen);

  const bootstrap = useStudioStore((s) => s.bootstrap);
  const openRoom = useStudioStore((s) => s.openRoom);
  const enterNewTopicMode = useStudioStore((s) => s.enterNewTopicMode);
  const toggleAutonomousLife = useStudioStore((s) => s.toggleAutonomousLife);
  const cycleAmbientLighting = useStudioStore((s) => s.cycleAmbientLighting);
  const setChatPanelMode = useStudioStore((s) => s.setChatPanelMode);
  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const setSelectedActorRoleId = useStudioStore((s) => s.setSelectedActorRoleId);
  const setHighlightedTurnId = useStudioStore((s) => s.setHighlightedTurnId);
  const setCommandPaletteOpen = useStudioStore((s) => s.setCommandPaletteOpen);
  const setShortcutHudOpen = useStudioStore((s) => s.setShortcutHudOpen);
  const requestMentionInStream = useStudioStore((s) => s.requestMentionInStream);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const refreshRoles = useStudioStore((s) => s.refreshRoles);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const pushToast = useStudioStore((s) => s.pushToast);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // 顶层常驻 SSE 多路复用，实时同步流式发言、白板演进与 3D 小人状态
  useRoomStream(activeRoomId);

  // 单点轻巧快捷键（Esc 由顶层浮窗与抽屉各自独占消费，互不抢断）
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setCommandPaletteOpen(!st.commandPaletteOpen);
        return;
      }

      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) {
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setCommandPaletteOpen(false);
        st.setShortcutHudOpen(!st.shortcutHudOpen);
        return;
      }

      if (e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const st = useStudioStore.getState();
        st.setChatPanelMode(st.chatPanelMode === 'closed' ? 'side' : 'closed');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);
  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  // 点击 3D 小人「跟他聊」：写入 @名字 提醒底部大输入框聚焦
  const handleMentionRole = useCallback(
    (roleName: string) => {
      requestMentionInStream(roleName);
    },
    [requestMentionInStream],
  );

  // 点击 3D 小人名片或拖拽便签「派个小活」：有房间直接建并派，无房间先自动建轻话题再派
  const handleAssignTaskToRole = useCallback(
    async (roleId: string, title: string) => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return;

      const roleName = roleMap.get(roleId)?.name ?? '伙伴';
      let targetRoomId = useStudioStore.getState().roomDetail?.room.id ?? null;

      try {
        if (!targetRoomId) {
          const st = useStudioStore.getState();
          const roleIds = Array.from(
            new Set([roleId, ...st.draftSelectedRoleIds]),
          ).slice(0, 16);
          const created = await roomsApi.create({
            title: cleanTitle.slice(0, 28),
            orchestrationMode: 'partner_roundtable',
            roleIds: roleIds.length > 0 ? roleIds : [roleId],
            config: {
              roundtableRounds: 2,
              pauseBetweenRounds: false,
            },
          });
          targetRoomId = created.room.id;
          await openRoom(created.room.id);
          void refreshRooms();
        }

        const createdTask = await roomsApi.createTask(targetRoomId, {
          title: cleanTitle,
          description: cleanTitle,
          priority: 'P1',
          origin: 'human_custom',
          assigneeRoleId: roleId,
        });
        upsertRoomTask(createdTask);

        const dispatched = await roomsApi.dispatchTask(targetRoomId, createdTask.id, {
          assigneeRoleId: roleId,
        });
        upsertRoomTask(dispatched.task);

        if (useStudioStore.getState().chatPanelMode === 'closed') {
          setChatPanelMode('side');
        }

        pushToast({
          tone: 'success',
          title: `已交给 ${roleName} 去办`,
          description: cleanTitle,
        });
      } catch (err) {
        pushToast({
          tone: 'error',
          title: '派发小任务失败',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [roleMap, openRoom, refreshRooms, upsertRoomTask, setChatPanelMode, pushToast],
  );

  // 点击 3D 小人名片「换模型」：在活跃房间内做房间级热切，待命态直接改小人默认模型
  const handleSwitchRoleModel = useCallback(
    async (roleId: string, providerId: string | null) => {
      const roleName = roleMap.get(roleId)?.name ?? '这位伙伴';
      const provName = providerId
        ? providerMap.get(providerId)?.name ?? '所选模型'
        : '默认模型';
      const currentRoom = useStudioStore.getState().roomDetail?.room ?? null;
      const inCurrentRoom = Boolean(
        currentRoom?.participants?.some((p) => p.roleId === roleId),
      );

      try {
        if (currentRoom && inCurrentRoom) {
          await roomsApi.updateParticipantProvider(
            currentRoom.id,
            roleId,
            providerId,
          );
          await refreshActiveRoom();
        } else {
          await rolesApi.update(roleId, { defaultProviderId: providerId });
          await refreshRoles();
        }

        pushToast({
          tone: 'success',
          title: `${roleName} 已换上 ${provName}`,
          description: '下一次发言或执行任务立即生效',
        });
      } catch (err) {
        pushToast({
          tone: 'error',
          title: '切换模型失败',
          description: err instanceof Error ? err.message : undefined,
        });
      }
    },
    [roleMap, providerMap, refreshActiveRoom, refreshRoles, pushToast],
  );

  // 3D 舞台上点击某位小人的发言气泡：自动高亮并展开聊栏定位
  const handleFocusTurn = useCallback(
    (turnId: string) => {
      setHighlightedTurnId(turnId);
      if (useStudioStore.getState().chatPanelMode === 'closed') {
        setChatPanelMode('side');
      }
    },
    [setHighlightedTurnId, setChatPanelMode],
  );

  // 监听右侧便签拖放到 3D 角色身上的全局事件，直连已有任务 dispatchTask 派活
  useEffect(() => {
    const onDropTaskOnActor = (event: Event) => {
      const custom = event as CustomEvent<{ taskId?: string; roleId?: string }>;
      const taskId = custom.detail?.taskId;
      const roleId = custom.detail?.roleId;
      if (!taskId || !roleId) return;

      const st = useStudioStore.getState();
      const currentRoomId = st.activeRoomId;
      if (!currentRoomId) return;

      const roleName =
        st.roles.find((r) => r.id === roleId)?.name ?? '这位伙伴';
      const existingTask = st.roomDetail?.tasks.find((t) => t.id === taskId);

      void roomsApi
        .dispatchTask(currentRoomId, taskId, { assigneeRoleId: roleId })
        .then((res) => {
          const latest = useStudioStore.getState();
          if (latest.activeRoomId === currentRoomId) {
            latest.upsertRoomTask(res.task);
            if (latest.chatPanelMode === 'closed') {
              latest.setChatPanelMode('side');
            }
          }
          latest.pushToast({
            tone: 'success',
            title: `已把小任务拖交给 ${roleName}`,
            description: res.task.title || existingTask?.title,
          });
        })
        .catch((err) => {
          useStudioStore.getState().pushToast({
            tone: 'error',
            title: '拖拽派活失败',
            description: err instanceof Error ? err.message : undefined,
          });
        });
    };

    window.addEventListener('council:drop-task-on-actor', onDropTaskOnActor);
    return () => {
      window.removeEventListener('council:drop-task-on-actor', onDropTaskOnActor);
    };
  }, []);

  // 安静的 ⌘K 命令面板项目清单（全自然人话、零黑话）
  const commandItems = useMemo<CommandPaletteItem[]>(() => {
    const items: CommandPaletteItem[] = [
      {
        id: 'studio-new-topic',
        group: '快速跳转',
        title: '开启新话题',
        subtitle: '回到满屏 3D 活工作室，重新向团队抛出新想法',
        keywords: ['new', 'topic', '新建', '话题', '首页'],
        icon: <Plus className="w-4 h-4 text-amber-400" />,
        onSelect: () => enterNewTopicMode(),
      },
      {
        id: 'studio-toggle-chat',
        group: '房间动作',
        title: chatPanelMode === 'closed' ? '展开右侧聊天栏' : '收起聊天栏（全屏欣赏工作室）',
        subtitle: '查看大家围桌讨论的对话与小任务便签',
        shortcut: '⇧M',
        keywords: ['chat', '聊天', '对话', '任务'],
        icon: <MessageCircle className="w-4 h-4 text-sky-400" />,
        onSelect: () =>
          setChatPanelMode(chatPanelMode === 'closed' ? 'side' : 'closed'),
      },
      {
        id: 'studio-toggle-life',
        group: '房间动作',
        title: autonomousLifeEnabled
          ? '暂停工作室自主生态（小人保持安静待命）'
          : '开启工作室自主生态（小人自由走动、写代码、喝咖啡）',
        subtitle: '完全零 Token 消耗的本地活工作室生态',
        keywords: ['life', 'autonomous', '生态', '摸鱼', '走动', '咖啡'],
        icon: <Coffee className="w-4 h-4 text-amber-300" />,
        onSelect: () => toggleAutonomousLife(),
      },
      {
        id: 'studio-cycle-ambient',
        group: '房间动作',
        title: `切换工作室光照氛围（当前：${
          ambientLighting === 'afternoon'
            ? '午后暖阳'
            : ambientLighting === 'sunset'
              ? '落日橘光'
              : '深夜暖灯'
        }）`,
        subtitle: '在午后暖阳 / 落日橘光 / 深夜暖灯三种光影间切换',
        keywords: ['light', 'ambient', 'sunset', 'night', '光照', '落日', '深夜', '氛围'],
        icon: <Sun className="w-4 h-4 text-amber-300" />,
        onSelect: () => cycleAmbientLighting(),
      },
      {
        id: 'studio-open-history',
        group: '快速跳转',
        title: '打开话题与项目抽屉',
        subtitle: '切换历史讨论，或整理参考资料到项目空间',
        keywords: ['history', 'projects', '历史', '项目', '话题'],
        icon: <FolderOpen className="w-4 h-4 text-amber-300" />,
        onSelect: () => setActiveOverlay('history'),
      },
      {
        id: 'studio-open-team',
        group: '快速跳转',
        title: '打开团队与模型配置',
        subtitle: '管理 3D 伙伴人设、形象，以及 OpenAI / DeepSeek / Claude / Gemini 密钥',
        keywords: ['team', 'roles', 'api', 'models', '团队', '小人', '模型', '密钥'],
        icon: <Users className="w-4 h-4 text-indigo-300" />,
        onSelect: () => setActiveOverlay('team'),
      },
      {
        id: 'studio-open-document',
        group: '方案导出',
        title: '打开方案文档与通用导出',
        subtitle: '查看完整方案、一键复制通用 AI 提示词、下载 Markdown / ZIP',
        keywords: ['doc', 'export', 'markdown', 'zip', 'mcp', '方案', '文档', '导出'],
        icon: <FileText className="w-4 h-4 text-emerald-400" />,
        onSelect: () => setActiveOverlay('document'),
      },
      {
        id: 'studio-shortcuts',
        group: '快速跳转',
        title: '查看工作室互动与快捷键提示',
        shortcut: '?',
        keywords: ['shortcut', 'help', '快捷键', '帮助'],
        icon: <Keyboard className="w-4 h-4 text-slate-300" />,
        onSelect: () => setShortcutHudOpen(true),
      },
    ];

    if (roomDetail?.activeRun && isRunActive(roomDetail.activeRun.stage)) {
      const currentRoomId = roomDetail.room.id;
      const currentRunId = roomDetail.activeRun.id;
      items.push({
        id: 'studio-converge-now',
        group: '房间动作',
        title: '收口当前讨论并整理方案文档',
        subtitle: '汇总伙伴们已经聊出的共识，立刻生成完整方案',
        keywords: ['converge', '收口', '定稿', '总结'],
        icon: <CheckCircle2 className="w-4 h-4 text-emerald-400" />,
        onSelect: () => {
          void roomsApi
            .convergeRun(currentRoomId, currentRunId)
            .then(() => {
              pushToast({
                tone: 'info',
                title: '正在整理最终方案',
                description: '稍候即可在右上角「方案文档」一键带走',
              });
            })
            .catch((err) => {
              pushToast({
                tone: 'error',
                title: '收口失败',
                description: err instanceof Error ? err.message : undefined,
              });
            });
        },
      });
    }

    for (const role of roles.slice(0, 8)) {
      items.push({
        id: `studio-mention-${role.id}`,
        group: '角色与模型',
        title: `@${role.name} 聊一聊`,
        subtitle: role.tagline || '在底部输入框呼唤这位伙伴',
        keywords: ['mention', 'at', role.name, role.tagline],
        icon: <AtSign className="w-4 h-4 text-sky-400" />,
        onSelect: () => requestMentionInStream(role.name),
      });
    }

    for (const prov of providers.filter((p) => p.scope !== 'role_private').slice(0, 5)) {
      items.push({
        id: `studio-provider-${prov.id}`,
        group: '角色与模型',
        title: `查看模型：${prov.name}`,
        subtitle: prov.modelName,
        keywords: ['provider', 'model', prov.name, prov.modelName],
        icon: <Cpu className="w-4 h-4 text-amber-300" />,
        onSelect: () => setActiveOverlay('team'),
      });
    }

    for (const r of rooms.slice(0, 8)) {
      items.push({
        id: `studio-room-${r.id}`,
        group: '讨论室',
        title: r.title,
        subtitle: r.id === activeRoomId ? '当前正在工作室聊这个话题' : '切换回这场讨论',
        keywords: ['room', 'topic', r.title],
        icon: <Sparkles className="w-4 h-4 text-amber-300" />,
        onSelect: () => void openRoom(r.id),
      });
    }

    return items;
  }, [
    chatPanelMode,
    autonomousLifeEnabled,
    ambientLighting,
    roomDetail,
    roles,
    providers,
    rooms,
    activeRoomId,
    enterNewTopicMode,
    setChatPanelMode,
    toggleAutonomousLife,
    cycleAmbientLighting,
    setActiveOverlay,
    setShortcutHudOpen,
    requestMentionInStream,
    openRoom,
    pushToast,
  ]);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[#FAF7F2] text-[#26201C] select-none">
      {bootstrapping ? (
        <div className="h-full w-full flex flex-col items-center justify-center gap-3 bg-[#FAF7F2]">
          <div className="w-11 h-11 rounded-2xl bg-[#FFFDF9] border border-[#26201C]/10 shadow-sm flex items-center justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-amber-600" />
          </div>
          <div className="text-[13px] font-medium text-[#786B61]">
            正在推开智策工作室的大门…
          </div>
        </div>
      ) : (
        <>
          {/* 1. 满屏唯一视觉主角：治愈系 3D 活工作室舞台 */}
          <div className="absolute inset-0">
            <LivingOfficeStage
              roomDetail={roomDetail}
              roles={roles}
              providers={providers}
              selectedDraftRoleIds={draftSelectedRoleIds}
              autonomousLifeEnabled={autonomousLifeEnabled}
              ambientLighting={ambientLighting}
              focusedRoleId={selectedActorRoleId}
              onClearFocusedRole={() => setSelectedActorRoleId(null)}
              highlightedTurnId={highlightedTurnId}
              replayTurnId={replayTurnId}
              chatOpen={chatPanelMode === 'side' && Boolean(roomDetail || activeRoomId)}
              onOpenDocument={() => setActiveOverlay('document')}
              onOpenTeam={() => setActiveOverlay('team')}
              onMentionRole={handleMentionRole}
              onAssignTaskToRole={handleAssignTaskToRole}
              onSwitchRoleModel={handleSwitchRoleModel}
              onFocusTurn={handleFocusTurn}
            />
          </div>

          {/* 2. 顶部极简 4 入口悬浮暖瓷白玻璃岛 */}
          <StudioTopBar />

          {/* 3. 底部居中唯一大输入框 */}
          <BottomComposerDock />

          {/* 4. 右侧 3 态真人感清爽对话与小任务栏 */}
          <NaturalChatDrawer />

          {/* 5. 三大按需呼出的极简浮窗 / 抽屉 */}
          <HistoryProjectsDrawer />
          <TeamAndModelsModal />
          <DocumentExportDrawer />
        </>
      )}

      {/* 安静的 ⌘K 命令面板与 ? 快捷键提示 */}
      <CommandPaletteModal
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        items={commandItems}
        placeholder="搜话题、@伙伴，或输入操作关键词…"
      />

      <ShortcutHudModal
        open={shortcutHudOpen}
        onClose={() => setShortcutHudOpen(false)}
      />

      {/* 顶部居中暖瓷白轻通知 */}
      <ToastViewport />
    </div>
  );
}

export default function App() {
  return (
    <WindowManagerProvider>
      <LivingStudioShell />
    </WindowManagerProvider>
  );
}
