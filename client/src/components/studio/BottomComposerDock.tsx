import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  Check,
  FastForward,
  FileText,
  FolderKanban,
  ListTodo,
  Loader2,
  Paperclip,
  Plus,
  Settings2,
  Square,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  OrchestrationMode,
  PresetType,
  TurnDTO,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import {
  formatCompactModelName,
  isPartnerPmRole,
  isRunActive,
} from '../../lib/format';
import { CharacterAvatarBadge, resolveCharacterAppearance } from '../office';
import {
  LiquidSwitch,
  OpticalSelect,
  type OpticalSelectOption,
} from '../ui/OpticalControls';

interface DraftAttachment {
  id: string;
  name: string;
  content: string;
}

type DockPopover = 'none' | 'members' | 'attach' | 'prefs';

const MAX_ATTACHMENTS = 5;
const MAX_ATTACHMENT_CHARS = 12000;
const MAX_ROOM_MEMBERS = 16;

const INSPIRATION_CHIPS = [
  '策划一期 8 分钟本地部署大模型的避坑科技视频',
  '拆解“个人效率工具如何从 0 到 1000 付费用户”的打法',
  '写一篇反常识深度长文：为什么多数团队 AI 落地流于形式',
];

const PRESET_CHOICES: Array<{ value: PresetType; label: string }> = [
  { value: 'generic_brief', label: '通用方案' },
  { value: 'short_video_script', label: '短视频脚本' },
  { value: 'article_longform', label: '深度长文' },
  { value: 'xiaohongshu_note', label: '小红书图文' },
  { value: 'product_prd', label: '产品 PRD' },
];

const MODE_CHOICES: Array<{
  value: OrchestrationMode;
  label: string;
  hint: string;
}> = [
  { value: 'partner_roundtable', label: '围桌共创', hint: '边聊边磨白板方案' },
  { value: 'delegated_council', label: '自主分工', hint: '拆活并行再汇总' },
  { value: 'parallel_brainstorm', label: '红蓝对抗', hint: '多视角各自出招' },
];

const ROUND_CHOICES: Array<{ value: number; label: string }> = [
  { value: 1, label: '1 轮快推' },
  { value: 2, label: '2 轮打磨' },
  { value: 3, label: '3 轮深磨' },
];

function getShortName(fullName: string): string {
  const clean = fullName.replace(/[（(][^）)]*[）)]/g, '').trim();
  const part = clean.split(/[·\-—]/)[0]?.trim();
  return part && part.length <= 5 ? part : clean.slice(0, 5);
}

/**
 * 屏幕底部居中悬浮的唯一大输入框（全功能极简版）：
 * - 打破 6 人上限：底部横向顺滑展示全部团队成员，点击 `+` 浮出「本场成员速选浮卡」（1~16 人，待命勾选 / 已开聊房间实时拉人请人）
 * - 左侧 `📎` 附件与项目浮卡：上传文本附件 / 粘贴参考资料 / 待命态关联长期项目
 * - 右侧 `⚙` 讨论偏好浮卡：方案体裁 / 协作模式 / 讨论轮数 / 每轮完暂停等我插话
 * - 聚焦呈现高定暖琥珀呼吸光边，右侧聊栏展开时首帧同步避让
 */
export function BottomComposerDock() {
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const projects = useStudioStore((s) => s.projects);
  const settings = useStudioStore((s) => s.settings);
  const activeRoomId = useStudioStore((s) => s.activeRoomId);
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const draftSelectedRoleIds = useStudioStore((s) => s.draftSelectedRoleIds);
  const chatPanelMode = useStudioStore((s) => s.chatPanelMode);
  const pendingMentionText = useStudioStore((s) => s.pendingMentionText);

  const toggleDraftRole = useStudioStore((s) => s.toggleDraftRole);
  const setDraftSelectedRoleIds = useStudioStore((s) => s.setDraftSelectedRoleIds);
  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const setChatPanelMode = useStudioStore((s) => s.setChatPanelMode);
  const openRoom = useStudioStore((s) => s.openRoom);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const acceptNewRun = useStudioStore((s) => s.acceptNewRun);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const clearHitlNotice = useStudioStore((s) => s.clearHitlNotice);
  const consumePendingMention = useStudioStore((s) => s.consumePendingMention);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [text, setText] = useState('');
  const [taskMode, setTaskMode] = useState(false);
  const [taskTargetRoleId, setTaskTargetRoleId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [busyControl, setBusyControl] = useState<'abort' | 'converge' | null>(null);
  const [updatingMembers, setUpdatingMembers] = useState(false);

  // 互斥向上浮卡
  const [openPopover, setOpenPopover] = useState<DockPopover>('none');

  // 附件与关联项目
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [pasteMode, setPasteMode] = useState(false);
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteBody, setPasteBody] = useState('');

  // 讨论偏好（极简收纳于齿轮图标内）
  const [outputPreset, setOutputPreset] = useState<PresetType>('generic_brief');
  const [orchestrationMode, setOrchestrationMode] =
    useState<OrchestrationMode>('partner_roundtable');
  const [roundtableRounds, setRoundtableRounds] = useState<number>(2);
  const [pauseBetweenRounds, setPauseBetweenRounds] = useState<boolean>(false);

  const dockRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const providerMap = useMemo(
    () => new Map(providers.map((p) => [p.id, p])),
    [providers],
  );

  // 切入已有房间时同步该房间的偏好设置
  useEffect(() => {
    if (!roomDetail) return;
    setOutputPreset(roomDetail.room.config?.outputPreset ?? 'generic_brief');
    setOrchestrationMode(roomDetail.room.orchestrationMode ?? 'partner_roundtable');
    setRoundtableRounds(roomDetail.room.config?.roundtableRounds ?? 2);
    setPauseBetweenRounds(Boolean(roomDetail.room.config?.pauseBetweenRounds));
  }, [roomDetail?.room.id]);

  // 点击浮卡外部或 Esc 自动关闭当前浮卡（忽略 OpticalSelect Portal 菜单）
  useEffect(() => {
    if (openPopover === 'none') return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (dockRef.current?.contains(target)) return;
      if (target.closest('[data-optical-select-menu="true"]')) return;
      setOpenPopover('none');
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenPopover('none');
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openPopover]);

  // 响应从 3D 小人名片点「跟他聊」或从对话消息点「让 TA 展开讲讲」
  useEffect(() => {
    if (!pendingMentionText) return;
    setTaskMode(false);
    setOpenPopover('none');
    const incoming = pendingMentionText.trim();
    setText((prev) => {
      const p = prev.trim();
      if (!p) return `${incoming}${incoming.includes(' ') ? '' : ' '}`;
      if (p.includes(incoming)) return prev;
      return `${prev} ${incoming} `;
    });
    consumePendingMention();
    window.setTimeout(() => {
      const el = inputRef.current;
      if (el) {
        el.focus({ preventScroll: true });
        el.setSelectionRange(el.value.length, el.value.length);
      }
    }, 24);
  }, [pendingMentionText, consumePendingMention]);

  const activeRun = roomDetail?.activeRun ?? null;
  const isCheckpoint =
    roomDetail?.room.orchestrationMode === 'partner_roundtable' &&
    roomDetail?.room.status === 'awaiting_human' &&
    Boolean(activeRun);
  const isRunning =
    (isRunActive(activeRun?.stage) && !isCheckpoint) ||
    Boolean(roomDetail?.turns.some((t) => t.status === 'STREAMING'));

  const isSideChatOpen =
    chatPanelMode === 'side' && Boolean(roomDetail || activeRoomId);

  // 全体成员有序列表（顶尖合伙人优先排前，彻底打破 6 人截断）
  const orderedAllRoles = useMemo(() => {
    const partners = roles.filter((r) => isPartnerPmRole(r));
    const others = roles.filter((r) => !isPartnerPmRole(r));
    return [...partners, ...others];
  }, [roles]);

  // 当前在场/已选成员 ID 集合
  const activeRoleIds = useMemo(() => {
    if (roomDetail) {
      return (roomDetail.room.participants ?? []).map((p) => p.roleId);
    }
    return draftSelectedRoleIds;
  }, [roomDetail, draftSelectedRoleIds]);

  const activeRoleIdSet = useMemo(() => new Set(activeRoleIds), [activeRoleIds]);

  // 底部横向头像条：待命态展示全部成员可点选（无 6 人上限），讨论态展示当前本场全部参会成员
  const avatarStripRoles = useMemo(() => {
    if (roomDetail) {
      const parts = roomDetail.room.participants ?? [];
      return parts.map((p) => {
        const role = p.role ?? roles.find((r) => r.id === p.roleId);
        const prov =
          p.effectiveProvider ??
          (role?.defaultProviderId ? providerMap.get(role.defaultProviderId) : null);
        return {
          id: p.roleId,
          name: role?.name ?? p.roleId,
          shortName: getShortName(role?.name ?? p.roleId),
          avatar: role?.avatar,
          roleType: role?.roleType,
          modelLabel: prov ? formatCompactModelName(prov.modelName) : '演示模式',
          selected: taskMode ? taskTargetRoleId === p.roleId : true,
        };
      });
    }

    return orderedAllRoles.map((role) => {
      const prov =
        role.defaultProvider ??
        (role.defaultProviderId ? providerMap.get(role.defaultProviderId) : null);
      return {
        id: role.id,
        name: role.name,
        shortName: getShortName(role.name),
        avatar: role.avatar,
        roleType: role.roleType,
        modelLabel: prov ? formatCompactModelName(prov.modelName) : '演示模式',
        selected: draftSelectedRoleIds.includes(role.id),
      };
    });
  }, [
    roomDetail,
    roles,
    orderedAllRoles,
    providerMap,
    draftSelectedRoleIds,
    taskMode,
    taskTargetRoleId,
  ]);

  const projectOptions = useMemo<Array<OpticalSelectOption<string>>>(
    () => [
      {
        value: '',
        label: '不关联项目（随手开聊）',
        description: '作为独立话题讨论，随时可在左侧归档',
      },
      ...projects.map((p) => ({
        value: p.id,
        label: p.title,
        description: `${p.referenceDocs.length} 份参考资料${p.goal ? ` · ${p.goal.slice(0, 28)}` : ''}`,
      })),
    ],
    [projects],
  );

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  );

  // 更新已开聊房间的参会成员（1~16 人实时增减）
  const applyRoomMembersUpdate = async (nextRoleIds: string[], toastText?: string) => {
    if (!roomDetail) return;
    const deduped = Array.from(new Set(nextRoleIds)).slice(0, MAX_ROOM_MEMBERS);
    if (deduped.length === 0) {
      pushToast({ tone: 'warning', title: '讨论室里至少要留 1 位伙伴哦' });
      return;
    }
    setUpdatingMembers(true);
    try {
      await roomsApi.update(roomDetail.room.id, {
        roleIds: deduped,
      });
      await Promise.all([refreshActiveRoom(), refreshRooms()]);
      if (toastText) {
        pushToast({ tone: 'success', title: toastText });
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '调整参会成员失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setUpdatingMembers(false);
    }
  };

  // 成员速选浮卡：点击单个成员切换参会状态
  const handleToggleMemberInPopover = async (roleId: string, roleName: string) => {
    const exists = activeRoleIdSet.has(roleId);
    if (!roomDetail) {
      if (exists && draftSelectedRoleIds.length <= 1) {
        pushToast({ tone: 'warning', title: '至少保留 1 位伙伴一起聊哦' });
        return;
      }
      if (!exists && draftSelectedRoleIds.length >= MAX_ROOM_MEMBERS) {
        pushToast({ tone: 'warning', title: `单场最多邀请 ${MAX_ROOM_MEMBERS} 位伙伴` });
        return;
      }
      toggleDraftRole(roleId);
      return;
    }

    if (updatingMembers) return;
    if (exists && activeRoleIds.length <= 1) {
      pushToast({ tone: 'warning', title: '房间里至少保留 1 位伙伴哦' });
      return;
    }
    if (!exists && activeRoleIds.length >= MAX_ROOM_MEMBERS) {
      pushToast({ tone: 'warning', title: `单场最多邀请 ${MAX_ROOM_MEMBERS} 位伙伴` });
      return;
    }
    const nextIds = exists
      ? activeRoleIds.filter((id) => id !== roleId)
      : [...activeRoleIds, roleId];
    await applyRoomMembersUpdate(
      nextIds,
      exists
        ? `已请 ${getShortName(roleName)} 暂时离席`
        : `已邀请 ${getShortName(roleName)} 加入本次讨论`,
    );
  };

  const handleQuickPickMembers = async (mode: 'four' | 'all') => {
    const targetIds =
      mode === 'four'
        ? orderedAllRoles.slice(0, 4).map((r) => r.id)
        : orderedAllRoles.slice(0, MAX_ROOM_MEMBERS).map((r) => r.id);
    if (targetIds.length === 0) return;

    if (!roomDetail) {
      setDraftSelectedRoleIds(targetIds);
      return;
    }
    if (updatingMembers) return;
    await applyRoomMembersUpdate(
      targetIds,
      mode === 'four'
        ? '已切换为默认 4 位主力伙伴'
        : `已邀请全部 ${targetIds.length} 位伙伴围桌共议`,
    );
  };

  // 上传本地参考文件（最多 5 份，每份 12000 字内）
  const handleUploadAttachmentFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const remaining = MAX_ATTACHMENTS - attachments.length;
    if (remaining <= 0) {
      pushToast({
        tone: 'warning',
        title: `单次最多附加 ${MAX_ATTACHMENTS} 份参考文件`,
      });
      return;
    }

    const picked = Array.from(files).slice(0, remaining);
    const added: DraftAttachment[] = [];
    for (const file of picked) {
      try {
        const raw = await file.text();
        const trimmed = raw.trim();
        if (!trimmed) continue;
        added.push({
          id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: file.name.slice(0, 100),
          content: trimmed.slice(0, MAX_ATTACHMENT_CHARS),
        });
      } catch {
        pushToast({ tone: 'warning', title: `无法读取文件「${file.name}」` });
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added].slice(0, MAX_ATTACHMENTS));
      pushToast({
        tone: 'success',
        title: `已附加 ${added.length} 份参考资料`,
        description: '发送后会自动隔离注入给伙伴参考，不会刷屏聊天气泡',
      });
    }
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleAddPastedReference = () => {
    const body = pasteBody.trim();
    if (!body) {
      pushToast({ tone: 'warning', title: '先粘贴一点参考内容吧' });
      return;
    }
    if (attachments.length >= MAX_ATTACHMENTS) {
      pushToast({ tone: 'warning', title: `单次最多附加 ${MAX_ATTACHMENTS} 份参考资料` });
      return;
    }
    const title = pasteTitle.trim() || `参考资料 ${attachments.length + 1}.md`;
    setAttachments((prev) => [
      ...prev,
      {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: title.slice(0, 100),
        content: body.slice(0, MAX_ATTACHMENT_CHARS),
      },
    ]);
    setPasteTitle('');
    setPasteBody('');
    setPasteMode(false);
    pushToast({ tone: 'success', title: `已添加「${title}」` });
  };

  // 已开聊房间内实时保存偏好变更
  const syncPrefsToActiveRoom = async (patch: {
    outputPreset?: PresetType;
    orchestrationMode?: OrchestrationMode;
    roundtableRounds?: number;
    pauseBetweenRounds?: boolean;
  }) => {
    if (!roomDetail) return;
    try {
      await roomsApi.update(roomDetail.room.id, {
        orchestrationMode: patch.orchestrationMode ?? orchestrationMode,
        config: {
          ...roomDetail.room.config,
          outputPreset: patch.outputPreset ?? outputPreset,
          roundtableRounds: patch.roundtableRounds ?? roundtableRounds,
          pauseBetweenRounds: patch.pauseBetweenRounds ?? pauseBetweenRounds,
        },
      });
      void refreshActiveRoom();
    } catch {
      // 偏好同步失败静默忽略，不打扰输入
    }
  };

  const handleAvatarClick = (role: (typeof avatarStripRoles)[number]) => {
    if (!roomDetail) {
      if (
        !role.selected &&
        draftSelectedRoleIds.length >= MAX_ROOM_MEMBERS
      ) {
        pushToast({ tone: 'warning', title: `单场最多选择 ${MAX_ROOM_MEMBERS} 位伙伴` });
        return;
      }
      toggleDraftRole(role.id);
      return;
    }
    if (taskMode) {
      setTaskTargetRoleId((curr) => (curr === role.id ? null : role.id));
      return;
    }
    setText((prev) => (prev ? `${prev} @${role.shortName} ` : `@${role.shortName} `));
    inputRef.current?.focus({ preventScroll: true });
  };

  const handleSubmit = async (overridePrompt?: string) => {
    const content = (overridePrompt ?? text).trim();
    if (!content || submitting) return;

    const payloadAttachments =
      attachments.length > 0
        ? attachments.map((a) => ({ name: a.name, content: a.content }))
        : undefined;

    // 1. 已有房间 + 派小任务模式
    if (roomDetail && taskMode) {
      const targetRoomId = roomDetail.room.id;
      setSubmitting(true);
      try {
        const created = await roomsApi.createTask(targetRoomId, {
          title: content,
          priority: 'P1',
          origin: 'human_custom',
          assigneeRoleId: taskTargetRoleId,
        });
        if (useStudioStore.getState().activeRoomId === targetRoomId) {
          upsertRoomTask(created);
        }
        const dispatched = await roomsApi.dispatchTask(targetRoomId, created.id, {
          assigneeRoleId: taskTargetRoleId,
        });
        const latest = useStudioStore.getState();
        if (latest.activeRoomId === targetRoomId) {
          upsertRoomTask(dispatched.task);
          if (latest.chatPanelMode === 'closed') {
            setChatPanelMode('side');
          }
        }
        setText('');
        setTaskMode(false);
        setTaskTargetRoleId(null);
      } catch (err) {
        pushToast({
          tone: 'error',
          title: '派发小任务失败',
          description: err instanceof Error ? err.message : undefined,
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // 2. 首页空白待命态：直接创建讨论室（支持 1~16 人、附带参考资料、关联项目与偏好）
    if (!roomDetail) {
      const roleIds =
        draftSelectedRoleIds.length > 0
          ? draftSelectedRoleIds.slice(0, MAX_ROOM_MEMBERS)
          : orderedAllRoles.slice(0, 4).map((r) => r.id);
      if (roleIds.length === 0) {
        pushToast({ tone: 'warning', title: '请先在「团队与模型」中至少保留一位伙伴' });
        return;
      }

      const originRoomId = useStudioStore.getState().activeRoomId;
      setOpenPopover('none');
      setSubmitting(true);
      try {
        const pickedRoles = roles.filter((r) => roleIds.includes(r.id));
        const mod = pickedRoles.find((r) => r.roleType === 'moderator') ?? pickedRoles[0];
        const synth =
          pickedRoles.find((r) => r.roleType === 'synthesizer') ??
          pickedRoles[pickedRoles.length - 1];

        const detail = await roomsApi.create({
          projectId: selectedProjectId || null,
          title: content.length > 28 ? `${content.slice(0, 28)}…` : content,
          orchestrationMode,
          roleIds,
          moderatorRoleId: mod?.id ?? null,
          synthesizerRoleId: synth?.id ?? null,
          config: {
            outputPreset,
            requirePlanApproval: false,
            roundtableRounds,
            pauseBetweenRounds,
            maxDebateRounds: settings?.defaultMaxDebateRounds ?? 1,
            maxBudgetUsd: settings?.defaultMaxBudgetUsd ?? 1.5,
          },
          initialPrompt: content,
          ...(payloadAttachments ? { attachments: payloadAttachments } : {}),
        });
        setText('');
        setAttachments([]);
        setSelectedProjectId('');
        void refreshRooms();
        // 仅在建房期间用户未切去其它房间时自动打开新话题并展开聊栏
        if (useStudioStore.getState().activeRoomId === originRoomId) {
          await openRoom(detail.room.id);
          const after = useStudioStore.getState();
          if (
            after.activeRoomId === detail.room.id &&
            after.chatPanelMode === 'closed'
          ) {
            setChatPanelMode('side');
          }
        }
      } catch (err) {
        pushToast({
          tone: 'error',
          title: '开始讨论失败',
          description: err instanceof Error ? err.message : '请检查服务是否已启动',
        });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // 3. 已有房间：发插话追问 / 轮间继续（支持附带临时参考附件）
    if (isRunning) {
      pushToast({
        tone: 'info',
        title: '大家正在热烈讨论中',
        description: '你可以点右侧便签图标先派一个小任务，或点「收口」提前汇总方案',
      });
      return;
    }

    const targetRoomId = roomDetail.room.id;
    setOpenPopover('none');
    setSubmitting(true);
    try {
      if (isCheckpoint && activeRun) {
        await roomsApi.continueRound(targetRoomId, activeRun.id, {
          humanNote: content,
          finalizeNow: false,
          ...(payloadAttachments ? { attachments: payloadAttachments } : {}),
        } as Parameters<typeof roomsApi.continueRound>[2] & {
          attachments?: Array<{ name: string; content: string }>;
        });
        setText('');
        setAttachments([]);
        clearHitlNotice();
        void refreshActiveRoom();
      } else {
        const res = await roomsApi.continueRun(targetRoomId, {
          prompt: content,
          outputPreset,
          orchestrationMode,
          roundtableRounds,
          pauseBetweenRounds,
          ...(payloadAttachments ? { attachments: payloadAttachments } : {}),
        });
        setText('');
        setAttachments([]);
        clearHitlNotice();
        if (res.run) {
          acceptNewRun(
            targetRoomId,
            res.run,
            (res.triggerTurn as TurnDTO | null | undefined) ?? null,
          );
        } else {
          void refreshActiveRoom();
        }
      }
      const latest = useStudioStore.getState();
      if (latest.activeRoomId === targetRoomId && latest.chatPanelMode === 'closed') {
        setChatPanelMode('side');
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '发送消息失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleAbort = async () => {
    if (!roomDetail || !activeRun) return;
    setBusyControl('abort');
    try {
      await roomsApi.abortRun(roomDetail.room.id, activeRun.id);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '暂停讨论失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyControl(null);
    }
  };

  const handleConverge = async () => {
    if (!roomDetail || !activeRun) return;
    setBusyControl('converge');
    try {
      await roomsApi.convergeRun(roomDetail.room.id, activeRun.id);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '收口汇总失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyControl(null);
    }
  };

  const hasCustomPrefs =
    outputPreset !== 'generic_brief' ||
    orchestrationMode !== 'partner_roundtable' ||
    roundtableRounds !== 2 ||
    pauseBetweenRounds;

  const selectedCount = roomDetail ? activeRoleIds.length : draftSelectedRoleIds.length;

  return (
    <div
      style={{
        right: isSideChatOpen ? 'var(--studio-side-chat-offset)' : '16px',
      }}
      className="pointer-events-none fixed bottom-4 left-4 z-[85] flex flex-col items-center transition-[right] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      <div
        ref={dockRef}
        className="relative w-full max-w-[660px] flex flex-col items-center gap-2"
      >
        {/* ==================== 向上浮出的 3 张互斥高定浮卡 ==================== */}

        {/* 浮卡 A：本场成员速选浮卡（彻底打破 6 人上限，支持 1~16 人随时拉入/请走） */}
        {openPopover === 'members' ? (
          <div className="pointer-events-auto absolute bottom-full mb-2.5 w-[min(420px,92vw)] rounded-[22px] warm-glass-strong p-3.5 animate-warm-popover z-30">
            <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#26201C]/8">
              <div className="flex items-center gap-2 min-w-0">
                <Users className="w-4 h-4 text-[#D97706] shrink-0" />
                <span className="text-[13px] font-semibold text-[#26201C] truncate">
                  {roomDetail ? '调整本场参会伙伴' : '挑选今天一起聊的伙伴'}
                </span>
                <span className="text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/70">
                  {selectedCount}/{Math.min(roles.length, MAX_ROOM_MEMBERS)}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={updatingMembers}
                  onClick={() => void handleQuickPickMembers('four')}
                  className="px-2 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[11px] font-medium text-[#5C5047] transition-colors cursor-pointer"
                >
                  选 4 人
                </button>
                <button
                  type="button"
                  disabled={updatingMembers}
                  onClick={() => void handleQuickPickMembers('all')}
                  className="px-2 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[11px] font-medium text-[#5C5047] transition-colors cursor-pointer"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => setOpenPopover('none')}
                  aria-label="关闭成员速选"
                  className="p-1 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-2.5 max-h-[250px] overflow-y-auto grid grid-cols-2 gap-1.5 pr-0.5">
              {orderedAllRoles.map((role) => {
                const picked = activeRoleIdSet.has(role.id);
                const appearance = resolveCharacterAppearance(
                  role.id,
                  role.avatar,
                  role.roleType,
                );
                const prov =
                  role.defaultProvider ??
                  (role.defaultProviderId ? providerMap.get(role.defaultProviderId) : null);
                return (
                  <button
                    key={role.id}
                    type="button"
                    disabled={updatingMembers}
                    onClick={() => void handleToggleMemberInPopover(role.id, role.name)}
                    className={`tactile-btn rounded-2xl px-2.5 py-2 flex items-center gap-2 text-left transition-all border cursor-pointer ${
                      picked
                        ? 'bg-[#FFFDF9] border-[#D97706]/55 ring-1 ring-[#D97706]/25 shadow-2xs'
                        : 'bg-[#FAF7F2]/70 border-[#26201C]/8 hover:bg-white'
                    }`}
                  >
                    <CharacterAvatarBadge appearance={appearance} size={32} />
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-semibold text-[#26201C] truncate">
                        {getShortName(role.name)}
                      </div>
                      <div className="text-[10px] text-[#786B61] truncate">
                        {prov ? formatCompactModelName(prov.modelName) : '演示模式'}
                      </div>
                    </div>
                    <span
                      className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        picked
                          ? 'bg-[#D97706] text-white'
                          : 'border border-[#26201C]/20 bg-white'
                      }`}
                    >
                      {picked ? <Check className="w-2.5 h-2.5" strokeWidth={3} /> : null}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="mt-2.5 pt-2.5 border-t border-[#26201C]/8 flex items-center justify-between gap-2">
              <span className="text-[11px] text-[#786B61]">
                {updatingMembers
                  ? '正在同步工作室阵容…'
                  : roomDetail
                    ? '点一下立即拉人入席或请离'
                    : '最多可同时选 16 位伙伴围桌讨论'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setOpenPopover('none');
                  setActiveOverlay('team');
                }}
                className="tactile-btn inline-flex items-center gap-1 px-3 py-1 rounded-full bg-[#26201C] hover:bg-[#D97706] text-[#FAF7F2] text-[11px] font-semibold cursor-pointer"
              >
                <UserPlus className="w-3 h-3" />
                <span>新建小人</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* 浮卡 B：📎 随身参考附件与项目关联 */}
        {openPopover === 'attach' ? (
          <div className="pointer-events-auto absolute bottom-full left-0 mb-2.5 w-[min(390px,92vw)] rounded-[22px] warm-glass-strong p-4 space-y-3 animate-warm-popover z-30">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Paperclip className="w-4 h-4 text-[#D97706]" />
                <span className="text-[13px] font-semibold text-[#26201C]">
                  参考资料与项目上下文
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpenPopover('none')}
                aria-label="关闭附件面板"
                className="p-1 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 上传文件 / 粘贴片段 */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="tactile-btn rounded-2xl px-3 py-2.5 bg-[#FFFDF9] hover:bg-amber-50/70 border border-[#26201C]/10 hover:border-amber-300 text-left flex items-center gap-2 transition-colors cursor-pointer"
              >
                <Upload className="w-4 h-4 text-[#D97706] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#26201C]">
                    上传文本文件
                  </div>
                  <div className="text-[10px] text-[#786B61] truncate">
                    .md .txt .json .csv .ts .py
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPasteMode((v) => !v)}
                className={`tactile-btn rounded-2xl px-3 py-2.5 border text-left flex items-center gap-2 transition-colors cursor-pointer ${
                  pasteMode
                    ? 'bg-amber-50/90 border-amber-400/70'
                    : 'bg-[#FFFDF9] hover:bg-amber-50/70 border-[#26201C]/10 hover:border-amber-300'
                }`}
              >
                <FileText className="w-4 h-4 text-[#2563EB] shrink-0" />
                <div className="min-w-0">
                  <div className="text-[12px] font-semibold text-[#26201C]">
                    粘贴参考片段
                  </div>
                  <div className="text-[10px] text-[#786B61] truncate">
                    竞品文案、纪要或数据
                  </div>
                </div>
              </button>
            </div>

            {pasteMode ? (
              <div className="rounded-2xl bg-[#FAF7F2] border border-[#26201C]/10 p-2.5 space-y-2 animate-subtle-in">
                <input
                  type="text"
                  value={pasteTitle}
                  onChange={(e) => setPasteTitle(e.target.value)}
                  placeholder="资料名称（如：用户访谈纪要.md）"
                  className="w-full h-8 px-2.5 rounded-xl bg-white border border-[#26201C]/10 text-[12px] text-[#26201C] outline-none focus:border-[#D97706]"
                />
                <textarea
                  rows={3}
                  value={pasteBody}
                  onChange={(e) => setPasteBody(e.target.value)}
                  placeholder="粘贴你想让团队一并参考的内容（最多 12000 字）…"
                  className="w-full px-2.5 py-2 rounded-xl bg-white border border-[#26201C]/10 text-[12px] text-[#26201C] outline-none focus:border-[#D97706] resize-none leading-relaxed"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPasteMode(false)}
                    className="px-2.5 py-1 rounded-full text-[11px] text-[#786B61] hover:bg-[#26201C]/6 cursor-pointer"
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    onClick={handleAddPastedReference}
                    className="tactile-btn px-3 py-1 rounded-full bg-[#26201C] hover:bg-[#D97706] text-white text-[11px] font-semibold cursor-pointer"
                  >
                    添加资料
                  </button>
                </div>
              </div>
            ) : null}

            {/* 待命态支持直接关联长期项目 */}
            {!roomDetail ? (
              <div className="pt-2 border-t border-[#26201C]/8 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#26201C]">
                  <FolderKanban className="w-3.5 h-3.5 text-[#D97706]" />
                  <span>关联到长期项目（自动带入项目目标与资料库）</span>
                </div>
                <OpticalSelect<string>
                  value={selectedProjectId}
                  onChange={(val) => setSelectedProjectId(val)}
                  options={projectOptions}
                  className="w-full"
                  ariaLabel="选择关联项目"
                />
              </div>
            ) : null}

            <div className="text-[10.5px] text-[#786B61]">
              最多 5 份 · 自动安全隔离注入给每位伙伴参考，不会把几千字糊进聊天泡泡
            </div>
          </div>
        ) : null}

        {/* 浮卡 C：⚙ 极简讨论偏好浮卡 */}
        {openPopover === 'prefs' ? (
          <div className="pointer-events-auto absolute bottom-full right-0 mb-2.5 w-[min(390px,92vw)] rounded-[22px] warm-glass-strong p-4 space-y-3.5 animate-warm-popover z-30">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Settings2 className="w-4 h-4 text-[#D97706]" />
                <span className="text-[13px] font-semibold text-[#26201C]">
                  讨论偏好
                </span>
              </div>
              <button
                type="button"
                onClick={() => setOpenPopover('none')}
                aria-label="关闭讨论偏好"
                className="p-1 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* 方案体裁 */}
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-semibold text-[#5C5047]">方案体裁</div>
              <div className="flex flex-wrap gap-1.5">
                {PRESET_CHOICES.map((item) => {
                  const active = outputPreset === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => {
                        setOutputPreset(item.value);
                        void syncPrefsToActiveRoom({ outputPreset: item.value });
                      }}
                      className={`px-2.5 py-1 rounded-full text-[11.5px] font-medium border transition-all cursor-pointer ${
                        active
                          ? 'bg-[#26201C] text-[#FAF7F2] border-[#26201C]'
                          : 'bg-[#FFFDF9] text-[#5C5047] border-[#26201C]/10 hover:border-[#D97706]/50'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 协作模式 */}
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-semibold text-[#5C5047]">协作方式</div>
              <div className="grid grid-cols-3 gap-1.5">
                {MODE_CHOICES.map((item) => {
                  const active = orchestrationMode === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => {
                        setOrchestrationMode(item.value);
                        void syncPrefsToActiveRoom({ orchestrationMode: item.value });
                      }}
                      className={`rounded-2xl px-2.5 py-2 text-left border transition-all cursor-pointer ${
                        active
                          ? 'bg-amber-50/95 border-[#D97706]/60 text-[#26201C] shadow-2xs'
                          : 'bg-[#FFFDF9] border-[#26201C]/10 text-[#5C5047] hover:bg-white'
                      }`}
                    >
                      <div className="text-[11.5px] font-semibold">{item.label}</div>
                      <div className="text-[10px] text-[#786B61] mt-0.5 leading-tight">
                        {item.hint}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 讨论轮数 */}
            <div className="space-y-1.5">
              <div className="text-[11.5px] font-semibold text-[#5C5047]">打磨深度</div>
              <div className="grid grid-cols-3 gap-1.5">
                {ROUND_CHOICES.map((item) => {
                  const active = roundtableRounds === item.value;
                  return (
                    <button
                      key={item.value}
                      type="button"
                      onClick={() => {
                        setRoundtableRounds(item.value);
                        void syncPrefsToActiveRoom({ roundtableRounds: item.value });
                      }}
                      className={`py-1.5 rounded-xl text-[11.5px] font-medium border transition-all cursor-pointer ${
                        active
                          ? 'bg-[#26201C] text-[#FAF7F2] border-[#26201C]'
                          : 'bg-[#FFFDF9] text-[#5C5047] border-[#26201C]/10 hover:border-[#D97706]/45'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 每轮完暂停开关 */}
            <div className="pt-1 border-t border-[#26201C]/8">
              <LiquidSwitch
                checked={pauseBetweenRounds}
                onChange={(checked) => {
                  setPauseBetweenRounds(checked);
                  void syncPrefsToActiveRoom({ pauseBetweenRounds: checked });
                }}
                label="每轮完暂停等我插话"
                description="开启后每聊完一轮都会停下来听你的意见"
                className="w-full justify-between !bg-[#FFFDF9]"
              />
            </div>
          </div>
        ) : null}

        {/* 空白待命态：3 个轻盈的一句话灵感气泡（浮卡打开或开始讨论后自动隐去） */}
        {!roomDetail && openPopover === 'none' ? (
          <div className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 px-2">
            {INSPIRATION_CHIPS.map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => {
                  setText(idea);
                  inputRef.current?.focus({ preventScroll: true });
                }}
                className="tactile-btn warm-glass px-3 py-1 rounded-full text-[11.5px] text-[#5C5047] hover:text-[#26201C] hover:bg-white/95 transition-colors cursor-pointer"
              >
                {idea}
              </button>
            ))}
          </div>
        ) : null}

        {/* 参会小人圆润头像条（打破 6 人上限，超过 7 人顺滑横滑 + 清晰显示已选 N + `+` 呼出本场成员速选浮卡） */}
        <div className="pointer-events-auto flex items-center gap-1.5 px-2.5 py-1 rounded-full warm-glass max-w-full">
          <span className="text-[11px] text-[#786B61] pl-1 pr-0.5 hidden sm:inline whitespace-nowrap shrink-0">
            {!roomDetail
              ? `谁来一起聊 · 已选 ${selectedCount}`
              : taskMode
                ? taskTargetRoleId
                  ? '派给'
                  : '点头像选人（默认全员）'
                : `${selectedCount} 人在场 · 点头像 @他`}
          </span>

          <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-[min(420px,54vw)] py-0.5 px-0.5">
            {avatarStripRoles.map((item) => {
              const appearance = resolveCharacterAppearance(
                item.id,
                item.avatar,
                item.roleType,
              );
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleAvatarClick(item)}
                  title={`${item.name} · ${item.modelLabel}${
                    !roomDetail
                      ? '（点击切换参会）'
                      : taskMode
                        ? '（点击指派给 TA）'
                        : '（点击 @他）'
                  }`}
                  className={`group relative rounded-full p-[1.5px] transition-all shrink-0 cursor-pointer ${
                    item.selected
                      ? 'ring-2 ring-[#D97706] scale-[1.03]'
                      : 'opacity-45 hover:opacity-85 grayscale-[30%]'
                  }`}
                >
                  <CharacterAvatarBadge appearance={appearance} size={28} />
                  {!roomDetail && item.selected ? (
                    <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-[#D97706] text-white flex items-center justify-center ring-2 ring-[#FFFDF9]">
                      <Check className="w-2 h-2" strokeWidth={3.5} />
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              setOpenPopover((curr) => (curr === 'members' ? 'none' : 'members'))
            }
            title={roomDetail ? '拉新伙伴入场或调整本场成员' : '打开全部成员速选（最多 16 人）'}
            aria-label="打开本场成员速选浮卡"
            className={`w-[30px] h-[30px] rounded-full flex items-center justify-center transition-colors ml-0.5 shrink-0 cursor-pointer ${
              openPopover === 'members'
                ? 'bg-[#D97706] text-white shadow-xs'
                : 'bg-[#26201C]/6 hover:bg-[#26201C]/12 text-[#5C5047] hover:text-[#26201C]'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* 已附加的文件与关联项目小标签条 */}
        {(attachments.length > 0 || (selectedProject && !roomDetail)) && (
          <div className="pointer-events-auto w-full flex flex-wrap items-center gap-1.5 px-1">
            {selectedProject && !roomDetail ? (
              <span className="warm-glass inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-medium text-[#B45309]">
                <FolderKanban className="w-3 h-3 shrink-0" />
                <span className="max-w-[180px] truncate">
                  项目：{selectedProject.title}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedProjectId('')}
                  aria-label="取消关联项目"
                  className="p-0.5 rounded-full hover:bg-amber-900/10 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ) : null}

            {attachments.map((att) => (
              <span
                key={att.id}
                className="warm-glass inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full text-[11px] font-medium text-[#26201C]"
              >
                <FileText className="w-3 h-3 text-[#D97706] shrink-0" />
                <span className="max-w-[160px] truncate">{att.name}</span>
                <span className="text-[10px] text-[#786B61] font-mono">
                  {att.content.length > 999
                    ? `${(att.content.length / 1000).toFixed(1)}k`
                    : `${att.content.length}字`}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAttachments((prev) => prev.filter((x) => x.id !== att.id))
                  }
                  aria-label={`移除附件 ${att.name}`}
                  className="p-0.5 rounded-full text-[#786B61] hover:text-rose-600 hover:bg-rose-50 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* 隐藏文件上传框 */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".md,.txt,.json,.csv,.js,.ts,.tsx,.py"
          multiple
          className="hidden"
          onChange={(e) => void handleUploadAttachmentFiles(e.target.files)}
        />

        {/* 底部唯一温暖大输入框（高定琥珀聚焦呼吸光边） */}
        <div
          className={`pointer-events-auto w-full warm-glass-strong warm-composer-dock rounded-[22px] p-2 ${
            taskMode ? 'ring-2 ring-[#D97706]/50' : ''
          }`}
        >
          {taskMode && roomDetail ? (
            <div className="flex items-center justify-between gap-2 px-2.5 pb-1.5 text-[11px] text-[#B45309]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <ListTodo className="w-3.5 h-3.5" />
                <span>
                  派一条小任务给：
                  {taskTargetRoleId
                    ? avatarStripRoles.find((r) => r.id === taskTargetRoleId)?.shortName ?? '小人'
                    : '全员协作'}
                </span>
              </span>
              <button
                type="button"
                onClick={() => {
                  setTaskMode(false);
                  setTaskTargetRoleId(null);
                }}
                className="p-0.5 rounded-full hover:bg-amber-900/10 cursor-pointer"
                aria-label="退出派任务模式"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}

          <div className="flex items-end gap-1.5">
            {/* 左侧：📎 附件与项目按钮 + 讨论进行中的轻巧暂停/收口 */}
            <div className="flex items-center gap-1 pb-0.5 pl-0.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setOpenPopover((curr) => (curr === 'attach' ? 'none' : 'attach'))
                }
                title="上传参考文件、粘贴片段或关联项目"
                aria-label="附加参考资料或关联项目"
                className={`relative tactile-btn w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  openPopover === 'attach' || attachments.length > 0 || selectedProject
                    ? 'bg-amber-50 text-[#D97706]'
                    : 'text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6'
                }`}
              >
                <Paperclip className="w-4 h-4" />
                {attachments.length > 0 ? (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#D97706] text-white text-[9px] font-bold flex items-center justify-center">
                    {attachments.length}
                  </span>
                ) : null}
              </button>

              {roomDetail && isRunning && activeRun ? (
                <>
                  <button
                    type="button"
                    disabled={busyControl !== null}
                    onClick={() => void handleConverge()}
                    title="提前收口并整理最终方案"
                    className="tactile-btn h-8 px-2.5 rounded-full bg-[#26201C]/6 hover:bg-[#2563EB]/12 text-[#26201C] hover:text-[#2563EB] text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                  >
                    {busyControl === 'converge' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <FastForward className="w-3 h-3" />
                    )}
                    <span>收口</span>
                  </button>
                  <button
                    type="button"
                    disabled={busyControl !== null}
                    onClick={() => void handleAbort()}
                    title="暂停当前讨论"
                    className="tactile-btn w-8 h-8 rounded-full bg-rose-50 hover:bg-rose-100 text-rose-600 flex items-center justify-center transition-colors cursor-pointer"
                  >
                    {busyControl === 'abort' ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Square className="w-3 h-3 fill-current" />
                    )}
                  </button>
                </>
              ) : null}
            </div>

            <textarea
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                } else if (e.key === 'Escape' && taskMode) {
                  setTaskMode(false);
                }
              }}
              rows={1}
              placeholder={
                !roomDetail
                  ? '说说你的想法，让工作室的小伙伴围桌讨论起来…（回车发送）'
                  : taskMode
                    ? '写下要交办的小任务，回车立刻派小人去电脑工位干活…'
                    : isRunning
                      ? '大家正在热聊… 可以点右侧便签图标先派一个小任务'
                      : '插句话、补充要求，或 @某位小伙伴接着聊…（回车发送）'
              }
              className="flex-1 min-w-0 max-h-28 resize-none bg-transparent outline-none px-2.5 py-2 text-[13.5px] text-[#26201C] placeholder:text-[#786B61]/75 leading-relaxed"
            />

            {/* 右侧：⚙ 讨论偏好 + 派小任务图标 + 发送圆形主按钮 */}
            <div className="flex items-center gap-1 pb-0.5 pr-0.5 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setOpenPopover((curr) => (curr === 'prefs' ? 'none' : 'prefs'))
                }
                title="讨论偏好（体裁 / 协作方式 / 轮数 / 轮间暂停）"
                aria-label="打开讨论偏好"
                className={`relative tactile-btn w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                  openPopover === 'prefs'
                    ? 'bg-[#26201C] text-[#FAF7F2]'
                    : hasCustomPrefs
                      ? 'bg-amber-50 text-[#D97706]'
                      : 'text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6'
                }`}
              >
                <Settings2 className="w-4 h-4" />
                {hasCustomPrefs && openPopover !== 'prefs' ? (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#D97706]" />
                ) : null}
              </button>

              {roomDetail ? (
                <button
                  type="button"
                  onClick={() => setTaskMode((v) => !v)}
                  title={taskMode ? '切换回聊天输入' : '给小人派一条专项小任务'}
                  className={`tactile-btn w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                    taskMode
                      ? 'bg-[#D97706] text-white'
                      : 'text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6'
                  }`}
                >
                  <ListTodo className="w-4 h-4" />
                </button>
              ) : null}

              <button
                type="button"
                disabled={submitting || !text.trim()}
                onClick={() => void handleSubmit()}
                aria-label={taskMode ? '派发小任务' : '发送'}
                className={`tactile-btn w-9 h-9 rounded-full flex items-center justify-center transition-all shadow-xs cursor-pointer ${
                  taskMode
                    ? 'bg-[#D97706] hover:bg-[#B45309] disabled:bg-[#26201C]/12 text-white'
                    : 'bg-[#26201C] hover:bg-[#2563EB] disabled:bg-[#26201C]/12 text-[#FAF7F2]'
                } disabled:text-[#786B61]/50 disabled:cursor-not-allowed`}
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUp className="w-4 h-4" strokeWidth={2.5} />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
