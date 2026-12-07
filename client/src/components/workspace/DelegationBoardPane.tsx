import { useEffect, useMemo, useState } from 'react';
import {
  Kanban,
  Play,
  Plus,
  Trash2,
  RotateCcw,
  ShieldAlert,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Cpu,
} from 'lucide-react';
import type { PlanApprovalSubtaskPatch, SubtaskDTO } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { getRolePalette, SUBTASK_STATUS_META } from '../../lib/format';
import { LiquidSwitch, OpticalSelect } from '../ui/OpticalControls';

interface EditableTask extends PlanApprovalSubtaskPatch {
  localKey: string;
}

export function DelegationBoardPane() {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const providers = useStudioStore((s) => s.providers);
  const clearHitlNotice = useStudioStore((s) => s.clearHitlNotice);
  const pushToast = useStudioStore((s) => s.pushToast);

  const activeRun = roomDetail?.activeRun ?? null;
  const subtasks = roomDetail?.subtasks ?? [];
  const participants = roomDetail?.room.participants ?? [];
  const isPlanReview = activeRun?.stage === 'PLAN_REVIEW';

  const [draftTasks, setDraftTasks] = useState<EditableTask[]>([]);
  const [humanNote, setHumanNote] = useState('');
  const [approving, setApproving] = useState(false);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryProviderByTask, setRetryProviderByTask] = useState<Record<string, string>>({});

  // 可供指派的角色集合（优先本房间参会角色）
  const assignableRoles = useMemo(() => {
    const roomRoles = participants
      .map((p) => p.role ?? roles.find((r) => r.id === p.roleId))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
    return roomRoles.length > 0 ? roomRoles : roles;
  }, [participants, roles]);

  const roleMap = useMemo(
    () => new Map(roles.map((r) => [r.id, r])),
    [roles],
  );

  // 进入 PLAN_REVIEW 时同步服务端拆分出的子任务至可编辑态
  useEffect(() => {
    if (!isPlanReview) return;
    setDraftTasks(
      subtasks.map((t, i) => ({
        localKey: t.id || `task_${i}`,
        id: t.id,
        title: t.title,
        description: t.description,
        assigneeRoleId: t.assigneeRoleId,
        dependsOn: t.dependsOn,
        enabled: true,
      })),
    );
  }, [isPlanReview, activeRun?.id, subtasks.length]);

  const handleAddDraftTask = () => {
    const defaultRole =
      assignableRoles.find((r) => r.roleType === 'specialist') ?? assignableRoles[0];
    setDraftTasks((prev) => [
      ...prev,
      {
        localKey: `new_${Date.now()}_${prev.length}`,
        title: '新增专项分析任务',
        description: '补充分析关键维度、潜在风险与可执行建议。',
        assigneeRoleId: defaultRole?.id ?? '',
        enabled: true,
      },
    ]);
  };

  const handleApprovePlan = async () => {
    if (!roomDetail || !activeRun) return;
    const enabledTasks = draftTasks.filter((t) => t.enabled !== false && t.title.trim());
    if (enabledTasks.length === 0) {
      pushToast({ tone: 'warning', title: '请至少保留 1 项启用的分工任务' });
      return;
    }

    setApproving(true);
    try {
      await roomsApi.approvePlan(roomDetail.room.id, activeRun.id, {
        subtasks: enabledTasks.map((t) => ({
          id: t.id,
          title: t.title.trim(),
          description: t.description.trim(),
          assigneeRoleId: t.assigneeRoleId,
          dependsOn: t.dependsOn,
          enabled: true,
        })),
        humanNote: humanNote.trim() || undefined,
      });
      clearHitlNotice();
      setHumanNote('');
      pushToast({
        tone: 'success',
        title: '分工已确认，启动盲发并行执行',
        description: `共放行 ${enabledTasks.length} 项任务`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '放行分工失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApproving(false);
    }
  };

  const handleRetry = async (task: SubtaskDTO) => {
    if (!roomDetail || !activeRun) return;
    setRetryingId(task.id);
    try {
      const overrideId = retryProviderByTask[task.id] || undefined;
      await roomsApi.retrySubtask(roomDetail.room.id, activeRun.id, task.id, overrideId);
      pushToast({
        tone: 'info',
        title: `已重新触发任务「${task.title}」`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '重试节点失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setRetryingId(null);
    }
  };

  const doneCount = subtasks.filter((t) => t.status === 'DONE').length;
  const critiques = activeRun?.blackboard?.critiques ?? [];

  return (
    <section className="h-full min-h-0 flex flex-col overflow-hidden bg-[#F1F4F9]/65 border-x border-slate-900/8 min-w-0">
      {/* 栏头 */}
      <div className="px-4 py-2.5 bg-white/85 backdrop-blur-sm border-b border-slate-900/8 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <Kanban className="w-3.5 h-3.5 text-slate-500" />
          <span className="text-xs font-semibold text-slate-800">动态分工任务板</span>
          <span className="text-[10.5px] font-mono text-slate-400">Delegation</span>
        </div>
        {subtasks.length > 0 ? (
          <span className="text-[10.5px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">
            {doneCount}/{subtasks.length} DONE
          </span>
        ) : null}
      </div>

      {/* 主滚动区 */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-3">
        {/* ProblemBrief 概览卡 */}
        {activeRun?.blackboard?.problemBrief ? (
          <div className="rounded-xl bg-white border border-slate-900/8 px-3.5 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
            <div className="text-[10px] font-mono uppercase tracking-wider text-blue-600 font-semibold mb-1">
              Problem Brief · 议题破题
            </div>
            <p className="text-xs text-slate-700 leading-relaxed">
              {activeRun.blackboard.problemBrief}
            </p>
          </div>
        ) : null}

        {/* === PLAN_REVIEW 人工分工审批闸门 === */}
        {isPlanReview ? (
          <div className="space-y-3 animate-subtle-in">
            <div className="rounded-xl bg-amber-50/95 border border-amber-300/90 px-3.5 py-3 shadow-xs">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-amber-900">
                    分工审批闸门 · Plan Approval Gate
                  </div>
                  <p className="text-[11.5px] text-amber-800/90 mt-0.5 leading-5">
                    编排器已拆解如下分工。你可以增删任务、修改描述或改派给其他角色，确认无误后点击下方按钮启动首轮盲发并行执行。
                  </p>
                </div>
              </div>
            </div>

            {/* 可编辑分工列表 */}
            <div className="space-y-2.5">
              {draftTasks.map((task, idx) => (
                <div
                  key={task.localKey}
                  className={`rounded-xl bg-white border p-3 space-y-2.5 transition-all ${
                    task.enabled === false
                      ? 'border-slate-200 opacity-55'
                      : 'border-slate-900/10 shadow-[0_1px_2px_rgba(15,23,42,0.04)]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <LiquidSwitch
                      checked={task.enabled !== false}
                      onChange={(checked) =>
                        setDraftTasks((prev) =>
                          prev.map((item) =>
                            item.localKey === task.localKey
                              ? { ...item, enabled: checked }
                              : item,
                          ),
                        )
                      }
                      label={`T-0${idx + 1}`}
                      className="!py-1 !px-2 !text-[11px] font-mono"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setDraftTasks((prev) =>
                          prev.filter((item) => item.localKey !== task.localKey),
                        )
                      }
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      title="删除此子任务"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <input
                    type="text"
                    value={task.title}
                    onChange={(e) =>
                      setDraftTasks((prev) =>
                        prev.map((item) =>
                          item.localKey === task.localKey
                            ? { ...item, title: e.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="子任务标题"
                    className="w-full rounded-lg bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-2.5 py-1.5 text-xs font-semibold text-slate-900"
                  />

                  <textarea
                    rows={2}
                    value={task.description}
                    onChange={(e) =>
                      setDraftTasks((prev) =>
                        prev.map((item) =>
                          item.localKey === task.localKey
                            ? { ...item, description: e.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="任务执行说明与产出要求"
                    className="w-full resize-none rounded-lg bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-2.5 py-1.5 text-[11.5px] text-slate-700 leading-5"
                  />

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-500 shrink-0">指派角色：</span>
                    <OpticalSelect
                      value={task.assigneeRoleId}
                      onChange={(val) =>
                        setDraftTasks((prev) =>
                          prev.map((item) =>
                            item.localKey === task.localKey
                              ? { ...item, assigneeRoleId: val }
                              : item,
                          ),
                        )
                      }
                      size="xs"
                      className="flex-1 min-w-0"
                      ariaLabel="指派角色"
                      options={assignableRoles.map((r) => ({
                        value: r.id,
                        label: r.name,
                        description: r.defaultProvider?.modelName,
                      }))}
                    />
                  </div>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={handleAddDraftTask}
              className="w-full py-2 rounded-xl border border-dashed border-slate-300 hover:border-blue-400 hover:bg-blue-50/40 text-xs font-medium text-slate-600 hover:text-blue-700 inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              新增子任务
            </button>

            <textarea
              rows={2}
              value={humanNote}
              onChange={(e) => setHumanNote(e.target.value)}
              placeholder="可选：补充一句全局指导意见注入黑板（例如：预算控制在 5000 元内，避开晦涩术语）..."
              className="w-full resize-none rounded-xl bg-white border border-slate-900/10 focus:border-blue-500 outline-none px-3 py-2 text-xs text-slate-800 placeholder:text-slate-400"
            />

            <button
              type="button"
              disabled={approving}
              onClick={() => void handleApprovePlan()}
              className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold shadow-sm inline-flex items-center justify-center gap-2 transition-colors"
            >
              {approving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current" />
              )}
              <span>确认分工并启动并行执行</span>
            </button>
          </div>
        ) : (
          /* === 执行期与已完成任务列表 === */
          <div className="space-y-2.5">
            {subtasks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300/80 bg-white/60 px-4 py-10 text-center">
                <Kanban className="w-5 h-5 text-slate-300 mx-auto mb-2" />
                <div className="text-xs font-medium text-slate-500">
                  {activeRun?.stage === 'INTAKE'
                    ? '主持人正在拆解议题并拟定分工...'
                    : '尚无分工子任务'}
                </div>
              </div>
            ) : (
              subtasks.map((task, idx) => {
                const statusMeta = SUBTASK_STATUS_META[task.status];
                const assignee = roleMap.get(task.assigneeRoleId);
                const palette = getRolePalette(assignee?.roleType);
                const canRetry =
                  task.status === 'FAILED' ||
                  task.status === 'TIMED_OUT' ||
                  task.status === 'ABORTED';

                return (
                  <div
                    key={task.id}
                    className={`rounded-xl bg-white border p-3 space-y-2 transition-all animate-subtle-in ${
                      task.status === 'RUNNING'
                        ? 'border-sky-300 shadow-sm shadow-sky-500/8'
                        : task.status === 'DONE'
                          ? 'border-slate-900/8'
                          : canRetry
                            ? 'border-amber-300/90'
                            : 'border-slate-900/8'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10.5px] font-semibold text-slate-400">
                        T-0{idx + 1}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium border ${statusMeta.pillClass}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="text-[12.5px] font-semibold text-slate-900 leading-snug">
                      {task.title}
                    </div>

                    {task.description ? (
                      <p className="text-[11.5px] text-slate-500 leading-5">
                        {task.description}
                      </p>
                    ) : null}

                    {/* 执行角色标签 */}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span
                        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[10.5px] font-medium border ${palette.bg} ${palette.text} ${palette.border}`}
                      >
                        <span className={`w-1.5 h-1.5 rounded-full ${palette.dot}`} />
                        {task.assigneeRoleName || assignee?.name || '协作角色'}
                      </span>
                      {assignee?.defaultProvider ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-mono text-slate-400 truncate max-w-[120px]">
                          <Cpu className="w-3 h-3 shrink-0" />
                          <span className="truncate">{assignee.defaultProvider.modelName}</span>
                        </span>
                      ) : null}
                    </div>

                    {/* 交付摘要 */}
                    {task.outputSummary ? (
                      <div className="rounded-lg bg-emerald-50/60 border border-emerald-200/70 px-2.5 py-2 text-[11px] text-emerald-950/90 leading-5">
                        <div className="flex items-center gap-1 text-[10px] font-semibold text-emerald-700 mb-0.5">
                          <CheckCircle2 className="w-3 h-3" />
                          阶段产出摘要
                        </div>
                        <p className="line-clamp-3">{task.outputSummary}</p>
                      </div>
                    ) : null}

                    {/* 失败/超时单点重试 */}
                    {canRetry ? (
                      <div className="pt-1.5 border-t border-slate-100 space-y-2">
                        {task.errorMessage ? (
                          <div className="text-[11px] text-rose-600 break-all">
                            {task.errorMessage}
                          </div>
                        ) : null}
                        <div className="flex items-center gap-1.5">
                          <OpticalSelect
                            value={retryProviderByTask[task.id] ?? ''}
                            onChange={(val) =>
                              setRetryProviderByTask((prev) => ({
                                ...prev,
                                [task.id]: val,
                              }))
                            }
                            size="xs"
                            className="flex-1 min-w-0"
                            ariaLabel="选择重试模型"
                            options={[
                              { value: '', label: '使用默认模型重试' },
                              ...providers.map((p) => ({
                                value: p.id,
                                label: `换模型：${p.name}`,
                                description: p.modelName,
                              })),
                            ]}
                          />
                          <button
                            type="button"
                            disabled={retryingId === task.id}
                            onClick={() => void handleRetry(task)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium shrink-0"
                          >
                            {retryingId === task.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <RotateCcw className="w-3 h-3" />
                            )}
                            重试
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}

            {/* 红队质疑亮点卡片 */}
            {critiques.length > 0 ? (
              <div className="rounded-xl bg-amber-50/75 border border-amber-200/90 p-3 space-y-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>红队核心质疑 ({critiques.length})</span>
                </div>
                <div className="space-y-1.5">
                  {critiques.slice(0, 4).map((c) => (
                    <div
                      key={c.id}
                      className="rounded-lg bg-white/90 border border-amber-200/70 px-2.5 py-2 text-[11px] space-y-0.5"
                    >
                      <div className="font-medium text-slate-800">{c.challenge}</div>
                      {c.suggestion ? (
                        <div className="text-slate-500">建议：{c.suggestion}</div>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
