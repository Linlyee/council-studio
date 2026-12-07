import { useEffect, useMemo, useState } from 'react';
import {
  CheckSquare,
  Plus,
  Play,
  Sparkles,
  Trash2,
  Pencil,
  Check,
  X,
  Users,
  Cpu,
  GripVertical,
  Loader2,
  CheckCircle2,
  ArrowUpRight,
  Layers,
} from 'lucide-react';
import type {
  CustomTaskPriority,
  CustomTaskStatus,
  RoomTaskDTO,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { CharacterAvatarBadge, resolveCharacterAppearance } from '../office';
import { OpticalSelect } from '../ui/OpticalControls';

export const TASK_DRAG_MIME = 'application/x-council-task-id';

const QUICK_TASK_TEMPLATES: Array<{
  label: string;
  title: string;
  description: string;
  priority: CustomTaskPriority;
}> = [
  {
    label: '+ 竞品对比拆解',
    title: '拆解 3 个头部竞品的核心差异与定价策略',
    description: '列出关键对比维度、可借鉴亮点以及我们必须避开的同质化陷阱。',
    priority: 'P0',
  },
  {
    label: '+ 前 3 秒爆款钩子',
    title: '设计 3 个反常识开头钩子与冲突画面',
    description: '每个钩子不超过 35 字，拒绝标题党套话，直击核心受众痛点。',
    priority: 'P0',
  },
  {
    label: '+ 极端反例压测',
    title: '对当前方案做 3 个最尖锐的落地风险压测',
    description: '指出逻辑薄弱点、受众可能的质疑以及对应的前置应对策略。',
    priority: 'P1',
  },
  {
    label: '+ 可落地执行排期',
    title: '输出分阶段执行清单与关键验收里程碑',
    description: '拆解具体步骤、所需素材资源及量化验收标准。',
    priority: 'P1',
  },
];

const PRIORITY_STYLES: Record<CustomTaskPriority, { label: string; className: string }> = {
  P0: { label: 'P0 高优', className: 'bg-rose-50 text-rose-700 border-rose-200/90' },
  P1: { label: 'P1 常规', className: 'bg-blue-50 text-blue-700 border-blue-200/80' },
  P2: { label: 'P2 补充', className: 'bg-slate-100 text-slate-600 border-slate-200/80' },
};

const STATUS_META: Record<CustomTaskStatus, { label: string; className: string; dot: string }> = {
  TODO: {
    label: '待派发',
    className: 'bg-slate-100 text-slate-600 border-slate-200/80',
    dot: 'bg-slate-400',
  },
  RUNNING: {
    label: '小人执行中',
    className: 'bg-sky-50 text-sky-700 border-sky-200/90',
    dot: 'bg-sky-500 animate-pulse',
  },
  DONE: {
    label: '已完成',
    className: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    dot: 'bg-emerald-500',
  },
  FAILED: {
    label: '执行异常',
    className: 'bg-rose-50 text-rose-700 border-rose-200/80',
    dot: 'bg-rose-500',
  },
};

interface CustomTaskBoardPaneProps {
  variant?: 'pane' | 'drawer';
  /** 嵌入可拖拽窗体或带 Tab 容器内时，省去冗余重复标题栏，保留精炼新建按钮条 */
  embedded?: boolean;
  onLocateTurn?: (turnId: string) => void;
}

export function CustomTaskBoardPane({
  variant = 'pane',
  embedded = false,
  onLocateTurn,
}: CustomTaskBoardPaneProps) {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const pendingTaskAssigneeRoleId = useStudioStore((s) => s.pendingTaskAssigneeRoleId);
  const consumePendingTaskAssignee = useStudioStore((s) => s.consumePendingTaskAssignee);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const removeRoomTask = useStudioStore((s) => s.removeRoomTask);
  const setHighlightedTurnId = useStudioStore((s) => s.setHighlightedTurnId);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [composerOpen, setComposerOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<CustomTaskPriority>('P1');
  const [newAssigneeId, setNewAssigneeId] = useState<string>('__ALL__');
  const [newOverrideProviderId, setNewOverrideProviderId] = useState<string>('__DEFAULT__');
  const [creating, setCreating] = useState(false);

  // 行内编辑态
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPriority, setEditPriority] = useState<CustomTaskPriority>('P1');
  const [editAssigneeId, setEditAssigneeId] = useState<string>('__ALL__');
  const [editProviderId, setEditProviderId] = useState<string>('__DEFAULT__');

  // 派发 / 合入加载态
  const [dispatchingId, setDispatchingId] = useState<string | null>(null);
  const [mergingId, setMergingId] = useState<string | null>(null);

  const room = roomDetail?.room ?? null;
  const tasks = roomDetail?.tasks ?? [];
  const participants = room?.participants ?? [];

  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  // 房间参会小人选项
  const roomActors = useMemo(() => {
    const list = participants
      .map((p) => {
        const role = p.role ?? roleMap.get(p.roleId);
        if (!role) return null;
        return {
          role,
          participant: p,
          appearance: resolveCharacterAppearance(role.id, role.avatar, role.roleType),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    return list;
  }, [participants, roleMap]);

  // 响应从 3D 小人光学弹卡点「派给他新任务」自动打开表单并预选该小人
  useEffect(() => {
    if (!pendingTaskAssigneeRoleId) return;
    setComposerOpen(true);
    setNewAssigneeId(pendingTaskAssigneeRoleId);
    consumePendingTaskAssignee();
  }, [pendingTaskAssigneeRoleId, consumePendingTaskAssignee]);

  const assigneeOptions = useMemo(
    () => [
      {
        value: '__ALL__',
        label: '全体合伙人共议',
        description: '多位合伙人接力研讨产出综合结论',
        icon: <Users className="w-3.5 h-3.5 text-blue-600" />,
      },
      ...roomActors.map((a) => ({
        value: a.role.id,
        label: a.role.name.split(/[·\-]/)[0]?.trim() || a.role.name,
        description: a.participant.effectiveProvider?.modelName || a.role.defaultProvider?.modelName || '默认模型',
        icon: <CharacterAvatarBadge appearance={a.appearance} size={18} />,
      })),
    ],
    [roomActors],
  );

  const providerOptions = useMemo(
    () => [
      {
        value: '__DEFAULT__',
        label: '跟随小人当前模型',
        description: '使用被指派小人的房间/默认模型',
        icon: <Cpu className="w-3.5 h-3.5 text-slate-400" />,
      },
      ...providers.map((p) => ({
        value: p.id,
        label: p.name,
        badge: p.modelName,
        icon: <Cpu className="w-3.5 h-3.5 text-blue-600" />,
      })),
    ],
    [providers],
  );

  const handleCreateTask = async (override?: {
    title: string;
    description: string;
    priority: CustomTaskPriority;
  }) => {
    if (!room) return;
    const title = (override?.title ?? newTitle).trim();
    if (!title) {
      pushToast({ tone: 'warning', title: '请输入自定义任务标题' });
      return;
    }

    setCreating(true);
    try {
      const created = await roomsApi.createTask(room.id, {
        title,
        description: (override?.description ?? newDesc).trim(),
        priority: override?.priority ?? newPriority,
        origin: 'human_custom',
        assigneeRoleId: newAssigneeId === '__ALL__' ? null : newAssigneeId,
        overrideProviderId:
          newOverrideProviderId === '__DEFAULT__' ? null : newOverrideProviderId,
      });
      upsertRoomTask(created);
      if (!override) {
        setNewTitle('');
        setNewDesc('');
        setComposerOpen(false);
      }
      pushToast({
        tone: 'success',
        title: '已添加自定义任务',
        description: `可点击「派小人执行」或直接拖到 3D 小人身上`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '创建任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setCreating(false);
    }
  };

  const startEdit = (task: RoomTaskDTO) => {
    setEditingTaskId(task.id);
    setEditTitle(task.title);
    setEditDesc(task.description);
    setEditPriority(task.priority);
    setEditAssigneeId(task.assigneeRoleId ?? '__ALL__');
    setEditProviderId(task.overrideProviderId ?? '__DEFAULT__');
  };

  const handleSaveEdit = async (taskId: string) => {
    if (!room || !editTitle.trim()) return;
    try {
      const updated = await roomsApi.updateTask(room.id, taskId, {
        title: editTitle.trim(),
        description: editDesc.trim(),
        priority: editPriority,
        assigneeRoleId: editAssigneeId === '__ALL__' ? null : editAssigneeId,
        overrideProviderId: editProviderId === '__DEFAULT__' ? null : editProviderId,
      });
      upsertRoomTask(updated);
      setEditingTaskId(null);
      pushToast({ tone: 'success', title: '任务已更新' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '更新任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleDelete = async (task: RoomTaskDTO) => {
    if (!room) return;
    try {
      await roomsApi.deleteTask(room.id, task.id);
      removeRoomTask(task.id);
      pushToast({ tone: 'info', title: `已删除任务「${task.title}」` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleDispatch = async (task: RoomTaskDTO) => {
    if (!room) return;
    setDispatchingId(task.id);
    try {
      const res = await roomsApi.dispatchTask(room.id, task.id, {
        assigneeRoleId: task.assigneeRoleId,
        overrideProviderId: task.overrideProviderId,
      });
      upsertRoomTask(res.task);
      pushToast({
        tone: 'info',
        title: task.assigneeRoleName
          ? `已派给 ${task.assigneeRoleName.split(/[·\-]/)[0]} 执行`
          : '已派发给全体合伙人接力共议',
        description: '观察 3D 办公室：小人已起身走向白板开始干活！',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '派发执行失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDispatchingId(null);
    }
  };

  const handleMergeToBoard = async (task: RoomTaskDTO) => {
    if (!room) return;
    setMergingId(task.id);
    try {
      const res = await roomsApi.mergeTaskToBoard(room.id, task.id);
      upsertRoomTask(res.task);
      pushToast({
        tone: 'success',
        title: `已合入中央白板 · Proposal v${res.proposal.version}`,
        description: `任务「${task.title}」结论已升级并入方案资产`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '合入白板失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setMergingId(null);
    }
  };

  const pendingCount = tasks.filter((t) => t.status === 'TODO' || t.status === 'RUNNING').length;

  return (
    <section
      className={`h-full min-h-0 flex flex-col overflow-hidden min-w-0 ${
        variant === 'drawer' ? 'bg-transparent' : 'bg-[#F1F4F9]/55'
      }`}
    >
      {/* 顶部快捷操作栏：embedded 模式下精简为单行轻量工具条，杜绝双重套娃标题栏 */}
      <div className="px-3.5 py-2 border-b border-slate-900/8 bg-white/80 backdrop-blur-sm flex items-center justify-between gap-2 shrink-0">
        {embedded ? (
          <span className="text-[11px] text-slate-500 font-medium truncate">
            {tasks.length > 0
              ? `共 ${tasks.length} 项 · ${pendingCount} 待办（支持拖到小人身上派活）`
              : '添加自定义专项任务，随时指派给任意 3D 小人'}
          </span>
        ) : (
          <div className="flex items-center gap-2 min-w-0">
            <CheckSquare className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="text-xs font-semibold text-slate-900 truncate">
              自定义任务与议程
            </span>
            <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 tabular-nums">
              {pendingCount} 待办 / {tasks.length}
            </span>
          </div>
        )}
        <button
          type="button"
          onClick={() => setComposerOpen((v) => !v)}
          className={`tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors shrink-0 ${
            composerOpen
              ? 'bg-slate-200 text-slate-800'
              : 'bg-[#0F172A] hover:bg-blue-600 text-white shadow-2xs'
          }`}
        >
          {composerOpen ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
          <span>{composerOpen ? '收起' : '新建任务'}</span>
        </button>
      </div>

      {/* 主滚动列表 */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-3 space-y-2.5">
        {/* 新建任务折叠表单 */}
        {composerOpen ? (
          <div className="surface-card rounded-xl p-3 space-y-2.5 animate-subtle-in">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateTask();
                }
              }}
              placeholder="输入专项任务或议程标题（如：核实 3 个头部竞品的定价策略）..."
              className="w-full rounded-lg bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-2.5 py-1.5 text-xs font-medium text-slate-900"
            />
            <textarea
              rows={2}
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="可选：补充背景约束、期待输出格式或验收要点..."
              className="w-full resize-none rounded-lg bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-2.5 py-1.5 text-[11.5px] text-slate-700"
            />

            {/* 优先级胶囊 + 指派对象 + 覆盖模型 */}
            <div className="flex flex-wrap items-center gap-1.5">
              {(['P0', 'P1', 'P2'] as CustomTaskPriority[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setNewPriority(p)}
                  className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold border transition-colors ${
                    newPriority === p
                      ? PRIORITY_STYLES[p].className
                      : 'bg-white text-slate-500 border-slate-200 hover:border-slate-300'
                  }`}
                >
                  {PRIORITY_STYLES[p].label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <OpticalSelect
                size="xs"
                value={newAssigneeId}
                options={assigneeOptions}
                onChange={setNewAssigneeId}
                menuWidthClass="min-w-[210px]"
              />
              <OpticalSelect
                size="xs"
                value={newOverrideProviderId}
                options={providerOptions}
                onChange={setNewOverrideProviderId}
                align="right"
                menuWidthClass="min-w-[210px]"
              />
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => setComposerOpen(false)}
                className="px-2.5 py-1 rounded-lg text-[11px] text-slate-500 hover:bg-slate-100"
              >
                取消
              </button>
              <button
                type="button"
                disabled={creating || !newTitle.trim()}
                onClick={() => void handleCreateTask()}
                className="tactile-btn inline-flex items-center gap-1 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-[11px] font-semibold"
              >
                {creating ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
                加入议程
              </button>
            </div>
          </div>
        ) : null}

        {/* 4 枚一键议程模板芯片 */}
        <div className="flex flex-wrap gap-1.5">
          {QUICK_TASK_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              disabled={creating}
              onClick={() => void handleCreateTask(tpl)}
              className="tactile-btn px-2 py-1 rounded-lg bg-white hover:bg-blue-50 border border-slate-900/8 hover:border-blue-300 text-[10.5px] font-medium text-slate-600 hover:text-blue-700 transition-colors"
            >
              {tpl.label}
            </button>
          ))}
        </div>

        {/* 任务卡片列表 */}
        {tasks.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300/80 bg-white/70 px-4 py-8 text-center space-y-2">
            <Sparkles className="w-5 h-5 text-blue-500/60 mx-auto" />
            <div className="text-xs font-semibold text-slate-700">
              还没有自定义任务或专项议程
            </div>
            <p className="text-[11px] text-slate-500 leading-5">
              点击上方模板芯片或「新建任务」，也可以把任意任务卡<strong className="text-slate-700">直接拖到 3D 小人身上</strong>立刻派活！
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {tasks.map((task) => {
              const pStyle = PRIORITY_STYLES[task.priority];
              const sStyle = STATUS_META[task.status];
              const assigneeRole = task.assigneeRoleId
                ? roleMap.get(task.assigneeRoleId)
                : null;
              const assigneeAppearance = assigneeRole
                ? resolveCharacterAppearance(
                    assigneeRole.id,
                    assigneeRole.avatar,
                    assigneeRole.roleType,
                  )
                : null;
              const isEditing = editingTaskId === task.id;
              const isDispatching = dispatchingId === task.id || task.status === 'RUNNING';
              const isMerging = mergingId === task.id;

              return (
                <article
                  key={task.id}
                  draggable={!isEditing && task.status !== 'RUNNING'}
                  onDragStart={(e) => {
                    e.dataTransfer.setData(TASK_DRAG_MIME, task.id);
                    e.dataTransfer.setData('text/plain', task.title);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  className={`rounded-xl bg-white border p-3 space-y-2 transition-all animate-subtle-in ${
                    task.status === 'RUNNING'
                      ? 'border-sky-300 shadow-sm shadow-sky-500/10'
                      : task.mergedToBoard
                        ? 'border-emerald-200/90'
                        : 'border-slate-900/9 hover:border-blue-300/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]'
                  }`}
                >
                  {isEditing ? (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={editTitle}
                        onChange={(e) => setEditTitle(e.target.value)}
                        className="w-full rounded-lg bg-[#F8FAFC] border border-blue-400 px-2.5 py-1 text-xs font-semibold outline-none"
                      />
                      <textarea
                        rows={2}
                        value={editDesc}
                        onChange={(e) => setEditDesc(e.target.value)}
                        className="w-full resize-none rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1 text-[11px] outline-none"
                      />
                      <div className="flex items-center gap-1.5">
                        {(['P0', 'P1', 'P2'] as CustomTaskPriority[]).map((p) => (
                          <button
                            key={p}
                            type="button"
                            onClick={() => setEditPriority(p)}
                            className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                              editPriority === p
                                ? PRIORITY_STYLES[p].className
                                : 'bg-white text-slate-400 border-slate-200'
                            }`}
                          >
                            {p}
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <OpticalSelect
                          size="xs"
                          value={editAssigneeId}
                          options={assigneeOptions}
                          onChange={setEditAssigneeId}
                        />
                        <OpticalSelect
                          size="xs"
                          value={editProviderId}
                          options={providerOptions}
                          onChange={setEditProviderId}
                          align="right"
                        />
                      </div>
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingTaskId(null)}
                          className="px-2 py-1 rounded-md text-[11px] text-slate-500 hover:bg-slate-100"
                        >
                          取消
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveEdit(task.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-blue-600 text-white text-[11px] font-semibold"
                        >
                          <Check className="w-3 h-3" />
                          保存
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                      {/* 顶部状态行 + 拖拽抓手 */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            title="拖拽此卡片到 3D 办公室任意小人身上直接派活"
                            className="cursor-grab active:cursor-grabbing text-slate-300 hover:text-slate-500"
                          >
                            <GripVertical className="w-3.5 h-3.5" />
                          </span>
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9.5px] font-semibold border ${pStyle.className}`}
                          >
                            {task.priority}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-medium border ${sStyle.className}`}
                          >
                            <span className={`w-1.5 h-1.5 rounded-full ${sStyle.dot}`} />
                            {sStyle.label}
                          </span>
                          {task.origin === 'from_message' ? (
                            <span className="text-[9.5px] font-mono text-indigo-600 bg-indigo-50 px-1.5 py-0.5 rounded">
                              转自发言
                            </span>
                          ) : null}
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => startEdit(task)}
                            className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                            title="编辑任务"
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleDelete(task)}
                            className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                            title="删除任务"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      {/* 标题与要求 */}
                      <div className="text-[12.5px] font-semibold text-slate-900 leading-snug">
                        {task.title}
                      </div>
                      {task.description ? (
                        <p className="text-[11px] text-slate-500 leading-5">
                          {task.description}
                        </p>
                      ) : null}

                      {/* 指派小人 + 模型覆盖 */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <div className="inline-flex items-center gap-1.5 text-[11px] text-slate-700 font-medium">
                          {assigneeAppearance ? (
                            <CharacterAvatarBadge
                              appearance={assigneeAppearance}
                              size={20}
                              ringColor={assigneeAppearance.accentColor}
                            />
                          ) : (
                            <span className="w-5 h-5 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-200/80">
                              <Users className="w-3 h-3" />
                            </span>
                          )}
                          <span>
                            {task.assigneeRoleName
                              ? task.assigneeRoleName.split(/[·\-]/)[0]?.trim()
                              : '全体合伙人共议'}
                          </span>
                        </div>

                        {task.overrideProviderName ? (
                          <span className="inline-flex items-center gap-1 text-[10px] font-mono text-indigo-700 bg-indigo-50 px-1.5 py-0.5 rounded">
                            <Cpu className="w-2.5 h-2.5" />
                            {task.overrideProviderName}
                          </span>
                        ) : null}
                      </div>

                      {/* 完成产出摘要 */}
                      {task.outputSummary ? (
                        <div className="rounded-lg bg-emerald-50/65 border border-emerald-200/75 px-2.5 py-2 text-[11px] text-emerald-950/90 leading-5 space-y-1">
                          <div className="flex items-center justify-between text-[10px] font-semibold text-emerald-700">
                            <span className="inline-flex items-center gap-1">
                              <CheckCircle2 className="w-3 h-3" />
                              任务交付结论
                            </span>
                            {task.outputTurnId ? (
                              <button
                                type="button"
                                onClick={() => {
                                  setHighlightedTurnId(task.outputTurnId);
                                  onLocateTurn?.(task.outputTurnId!);
                                }}
                                className="inline-flex items-center gap-0.5 text-blue-600 hover:underline font-medium"
                              >
                                查看原发言
                                <ArrowUpRight className="w-2.5 h-2.5" />
                              </button>
                            ) : null}
                          </div>
                          <p className="line-clamp-3">{task.outputSummary}</p>
                        </div>
                      ) : null}

                      {/* 底部动作条：派小人执行 / 合入白板共识 */}
                      <div className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          disabled={isDispatching}
                          onClick={() => void handleDispatch(task)}
                          className={`tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                            task.status === 'DONE'
                              ? 'bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700'
                              : 'bg-blue-600 hover:bg-blue-700 disabled:bg-sky-400 text-white shadow-2xs'
                          }`}
                        >
                          {isDispatching ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>
                            {task.status === 'RUNNING'
                              ? '执行中…'
                              : task.status === 'DONE'
                                ? '重跑'
                                : '派小人执行'}
                          </span>
                        </button>

                        {task.status === 'DONE' ? (
                          task.mergedToBoard ? (
                            <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md">
                              <Check className="w-3 h-3" />
                              已合入白板
                            </span>
                          ) : (
                            <button
                              type="button"
                              disabled={isMerging}
                              onClick={() => void handleMergeToBoard(task)}
                              className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-[11px] font-semibold shadow-2xs"
                            >
                              {isMerging ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Layers className="w-3 h-3" />
                              )}
                              <span>合入白板共识</span>
                            </button>
                          )
                        ) : (
                          <span className="text-[10px] text-slate-400 hidden sm:inline">
                            可拖到 3D 小人身上
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
