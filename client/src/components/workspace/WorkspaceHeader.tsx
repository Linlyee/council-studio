import { useState } from 'react';
import {
  FolderPlus,
  Square,
  FastForward,
  Rocket,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  FolderKanban,
  Clapperboard,
  Columns3,
} from 'lucide-react';
import { PRESET_META, type PresetType, type RunStage } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { formatTokens, formatUsd, isRunActive } from '../../lib/format';
import { ModalDrawer } from '../ui/ModalDrawer';
import { OpticalSelect } from '../ui/OpticalControls';

interface WorkspaceHeaderProps {
  onFocusHandoff: () => void;
}

const LEGACY_STEPPER_STAGES: Array<{
  key: string;
  label: string;
  match: RunStage[];
  order: number;
}> = [
  { key: 'plan', label: '破题分工', match: ['INTAKE', 'PLAN_REVIEW'], order: 1 },
  { key: 'execute', label: '盲发执行', match: ['EXECUTE'], order: 2 },
  { key: 'review', label: '红队挑刺', match: ['CROSS_REVIEW'], order: 3 },
  { key: 'final', label: '终审定稿', match: ['SYNTHESIZE', 'FINALIZED'], order: 4 },
];

const ROUNDTABLE_STEPPER_STAGES: Array<{
  key: string;
  label: string;
  match: RunStage[];
  order: number;
}> = [
  { key: 'pitch', label: '围桌提案', match: ['INTAKE', 'ROUNDTABLE_PITCH'], order: 1 },
  { key: 'debate', label: '圆桌交锋', match: ['ROUNDTABLE_DEBATE'], order: 2 },
  { key: 'synth', label: '终审收敛', match: ['SYNTHESIZE'], order: 3 },
  { key: 'handoff', label: '交付', match: ['FINALIZED'], order: 4 },
];

function getStageOrder(stage?: RunStage | null, isRoundtable = false): number {
  if (!stage) return 0;
  if (isRoundtable) {
    if (stage === 'INTAKE' || stage === 'ROUNDTABLE_PITCH') return 1;
    if (stage === 'ROUNDTABLE_DEBATE') return 2;
    if (stage === 'SYNTHESIZE') return 3;
    if (stage === 'FINALIZED') return 5;
    return 0;
  }
  if (stage === 'INTAKE' || stage === 'PLAN_REVIEW') return 1;
  if (stage === 'EXECUTE') return 2;
  if (stage === 'CROSS_REVIEW') return 3;
  if (stage === 'SYNTHESIZE') return 4;
  if (stage === 'FINALIZED') return 5;
  return 0;
}

export function WorkspaceHeader({ onFocusHandoff }: WorkspaceHeaderProps) {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const sseStatus = useStudioStore((s) => s.sseStatus);
  const officeStageMode = useStudioStore((s) => s.officeStageMode);
  const setOfficeStageMode = useStudioStore((s) => s.setOfficeStageMode);
  const openRoom = useStudioStore((s) => s.openRoom);
  const refreshProjects = useStudioStore((s) => s.refreshProjects);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [busyAction, setBusyAction] = useState<'abort' | 'converge' | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [promoteTitle, setPromoteTitle] = useState('');
  const [promoteGoal, setPromoteGoal] = useState('');
  const [promotePreset, setPromotePreset] = useState<PresetType>('generic_brief');
  const [promoting, setPromoting] = useState(false);

  if (!roomDetail) return null;

  const { room, project, activeRun, handoffPacks } = roomDetail;
  const isRoundtable = room.orchestrationMode === 'partner_roundtable';
  const stepperStages = isRoundtable ? ROUNDTABLE_STEPPER_STAGES : LEGACY_STEPPER_STAGES;
  const stage = activeRun?.stage ?? null;
  const active = isRunActive(stage);
  const currentOrder = getStageOrder(stage, isRoundtable);
  const isCheckpointWait = isRoundtable && room.status === 'awaiting_human';

  const totalTokens = activeRun?.totalTokens ?? 0;
  const totalCost = activeRun?.totalCostUsd ?? 0;
  const maxTokens = room.config.maxTotalTokens || 80000;
  const maxBudget = room.config.maxBudgetUsd || 1.5;
  const meterRatio = Math.min(
    1,
    Math.max(
      totalTokens / Math.max(1, maxTokens),
      totalCost / Math.max(0.01, maxBudget),
    ),
  );
  const isWarningLevel = meterRatio >= 0.85;
  const latestPack = handoffPacks[0] ?? null;

  // 微缩 Token 液位环 SVG 参数
  const ringR = 8.5;
  const ringCirc = 2 * Math.PI * ringR;
  const ringOffset = ringCirc * (1 - Math.max(0.05, meterRatio));

  const handleAbort = async () => {
    if (!activeRun) return;
    setBusyAction('abort');
    try {
      await roomsApi.abortRun(room.id, activeRun.id);
      pushToast({ tone: 'info', title: '已下发急停指令', description: '在途模型请求正在中止' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '急停失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleConverge = async () => {
    if (!activeRun) return;
    setBusyAction('converge');
    try {
      await roomsApi.convergeRun(room.id, activeRun.id);
      pushToast({ tone: 'info', title: '已触发立即汇总', description: '跳过剩余评审，进入终审收敛' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '立即汇总失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyAction(null);
    }
  };

  const openPromoteDrawer = () => {
    setPromoteTitle(room.title || '新决策项目');
    setPromoteGoal(activeRun?.blackboard?.problemBrief || activeRun?.blackboard?.userPrompt || '');
    setPromotePreset(room.config.outputPreset || 'generic_brief');
    setPromoteOpen(true);
  };

  const handlePromoteSubmit = async () => {
    if (!promoteTitle.trim()) {
      pushToast({ tone: 'warning', title: '请填写项目名称' });
      return;
    }
    setPromoting(true);
    try {
      await roomsApi.promote(room.id, {
        title: promoteTitle.trim(),
        goal: promoteGoal.trim(),
        outputPreset: promotePreset,
      });
      setPromoteOpen(false);
      await Promise.all([refreshProjects(), refreshRooms(), openRoom(room.id)]);
      pushToast({
        tone: 'success',
        title: '已升格为正式项目',
        description: '当前讨论记录与方案已归档至该项目空间',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '升格项目失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setPromoting(false);
    }
  };

  return (
    <>
      <header className="h-[46px] px-3 bg-white/95 backdrop-blur-md border-b border-slate-900/8 flex items-center justify-between gap-2 shrink-0">
        {/* 左：房间名（吃满可用水平空间，1280px 下完整展示 16~24 字）+ 升格/项目归属 */}
        <div className="flex items-center gap-2 min-w-0 flex-1">
          <span
            title={`SSE: ${sseStatus}`}
            className={`w-2 h-2 rounded-full shrink-0 ${
              sseStatus === 'connected'
                ? 'bg-emerald-500'
                : sseStatus === 'connecting' || sseStatus === 'reconnecting'
                  ? 'bg-amber-400 animate-pulse'
                  : 'bg-slate-300'
            }`}
          />
          <h1
            className="text-[13px] font-semibold text-slate-900 truncate tracking-tight"
            title={room.title}
          >
            {room.title}
          </h1>

          {project ? (
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 text-[10.5px] font-medium shrink-0 max-w-[128px] truncate">
              <FolderKanban className="w-3 h-3 shrink-0 text-slate-400" />
              <span className="truncate">{project.title}</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={openPromoteDrawer}
              className="tactile-btn hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-900/8 hover:border-blue-200 text-[10.5px] font-medium shrink-0"
              title="将此快速讨论升格为长期项目"
            >
              <FolderPlus className="w-3 h-3" />
              <span>升格</span>
            </button>
          )}
        </div>

        {/* 中：灵动阶段步进胶囊（超宽屏展示，1280px 优先保留房间完整主标题） */}
        <div className="hidden 2xl:flex items-center gap-1 px-1.5 py-1 rounded-full bg-[#F3F5F9] border border-slate-900/6 shrink-0">
          {stepperStages.map((step, idx) => {
            const isCurrent = stage ? step.match.includes(stage) : false;
            const isDone =
              stage === 'FINALIZED' ||
              (currentOrder > step.order && stage !== 'FAILED' && stage !== 'ABORTED');
            const isGateWait =
              (step.key === 'plan' && stage === 'PLAN_REVIEW') ||
              (step.key === 'debate' && isCheckpointWait);

            return (
              <div key={step.key} className="flex items-center gap-1">
                <div
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors ${
                    isGateWait
                      ? 'bg-amber-500 text-white shadow-2xs'
                      : isCurrent && stage !== 'FINALIZED'
                        ? 'bg-white text-blue-700 shadow-2xs'
                        : isDone
                          ? 'text-emerald-700'
                          : 'text-slate-400'
                  }`}
                >
                  {isDone ? (
                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                  ) : isGateWait ? (
                    <AlertTriangle className="w-3 h-3 animate-pulse" />
                  ) : isCurrent ? (
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-600 animate-pulse" />
                  ) : (
                    <span className="font-mono text-[9.5px]">{idx + 1}</span>
                  )}
                  <span>
                    {isGateWait
                      ? isRoundtable
                        ? '待拍板'
                        : '待审分工'
                      : step.label}
                  </span>
                </div>
                {idx < stepperStages.length - 1 ? (
                  <span className="w-2 h-[1px] bg-slate-300/80" />
                ) : null}
              </div>
            );
          })}
        </div>

        {/* 右：Token 液位环 + 急停/汇总 + 悬浮聊窗 + 全屏沙盘 + 交付 */}
        <div className="flex items-center gap-1 shrink-0">
          {/* 微缩 Token 液位环（≥85% 冰蓝→琥珀预警） */}
          <div
            className={`hidden md:inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-colors ${
              isWarningLevel
                ? 'bg-amber-50 border-amber-300/80 text-amber-800'
                : 'bg-[#F8FAFC] border-slate-900/8 text-slate-600'
            }`}
            title={`Token: ${totalTokens} / ${maxTokens} · 估算费用: ${formatUsd(totalCost)} / ${formatUsd(maxBudget)}`}
          >
            <svg width="20" height="20" viewBox="0 0 22 22" className="-rotate-90 shrink-0">
              <circle
                cx="11"
                cy="11"
                r={ringR}
                fill="none"
                stroke="rgba(15,23,42,0.1)"
                strokeWidth="2.4"
              />
              <circle
                cx="11"
                cy="11"
                r={ringR}
                fill="none"
                stroke={isWarningLevel ? '#F59E0B' : '#0EA5E9'}
                strokeWidth="2.4"
                strokeDasharray={ringCirc}
                strokeDashoffset={ringOffset}
                strokeLinecap="round"
                className="transition-[stroke-dashoffset,stroke] duration-300"
              />
            </svg>
            <span className="font-mono text-[10.5px] tabular-nums">
              {formatTokens(totalTokens)}
            </span>
          </div>

          {/* 急停 & 立即汇总 */}
          {active && activeRun ? (
            <>
              {stage !== 'SYNTHESIZE' ? (
                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => void handleConverge()}
                  className="tactile-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-900/8 text-[11px] font-medium"
                  title="跳过剩余评审，立即汇总定稿"
                >
                  {busyAction === 'converge' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <FastForward className="w-3 h-3" />
                  )}
                  <span className="hidden sm:inline">汇总</span>
                </button>
              ) : null}

              <button
                type="button"
                disabled={busyAction !== null}
                onClick={() => void handleAbort()}
                className="tactile-btn inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200/90 text-[11px] font-medium"
                title="立即中止在途模型请求"
              >
                {busyAction === 'abort' ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Square className="w-2.5 h-2.5 fill-current" />
                )}
                <span>急停</span>
              </button>
            </>
          ) : null}

          {/* 唯一的「剧场视图 ⇄ 三栏精读」2 态权威分段切换 (Shift+F) */}
          <div
            className="inline-flex items-center p-0.5 rounded-[10px] bg-[#F1F4F9] border border-slate-900/8"
            role="tablist"
            aria-label="工作台视图模式"
          >
            <button
              type="button"
              role="tab"
              aria-selected={officeStageMode === 'theater'}
              onClick={() => setOfficeStageMode('theater')}
              title="左 3D 实时互动剧场 + 右 自然对话与演进任务（零遮挡一体视图，Shift+F）"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-[11px] font-semibold transition-colors ${
                officeStageMode === 'theater'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Clapperboard className="w-3 h-3 text-blue-600" />
              <span>剧场视图</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={officeStageMode === 'split'}
              onClick={() => setOfficeStageMode('split')}
              title="三栏宽屏精读讨论、白板演进与交付方案 (Shift+F)"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-[8px] text-[11px] font-semibold transition-colors ${
                officeStageMode === 'split'
                  ? 'bg-white text-slate-900 shadow-2xs'
                  : 'text-slate-500 hover:text-slate-800'
              }`}
            >
              <Columns3 className="w-3 h-3 text-slate-500" />
              <span>三栏精读</span>
            </button>
          </div>

          {/* 精简交付快捷键（剧场态直切右半区「方案交付」并轻闪，三栏态聚焦右栏） */}
          <button
            type="button"
            onClick={onFocusHandoff}
            className={`tactile-btn inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap ${
              latestPack
                ? 'bg-blue-600 hover:bg-blue-700 text-white border-blue-600 shadow-2xs'
                : 'bg-white hover:bg-slate-50 text-slate-600 border-slate-900/10'
            }`}
          >
            <Rocket className="w-3 h-3" />
            <span className="hidden sm:inline">
              {latestPack ? `交付 v${latestPack.revision}` : '交付'}
            </span>
          </button>
        </div>
      </header>

      {/* 升格为正式项目抽屉 */}
      <ModalDrawer
        open={promoteOpen}
        onClose={() => setPromoteOpen(false)}
        title="升格为正式项目 · Promote to Project"
        subtitle="保留当前讨论记录与方案资产，并支持沉淀共享背景资料与多轮迭代"
        widthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setPromoteOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={promoting}
              onClick={() => void handlePromoteSubmit()}
              className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {promoting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              确认升格
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              项目名称 *
            </label>
            <input
              type="text"
              value={promoteTitle}
              onChange={(e) => setPromoteTitle(e.target.value)}
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              核心决策目标
            </label>
            <textarea
              rows={3}
              value={promoteGoal}
              onChange={(e) => setPromoteGoal(e.target.value)}
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              默认下游体裁模板
            </label>
            <OpticalSelect
              value={promotePreset}
              onChange={setPromotePreset}
              className="w-full"
              menuWidthClass="w-full"
              options={(Object.keys(PRESET_META) as PresetType[]).map((key) => ({
                value: key,
                label: PRESET_META[key].label,
                description: PRESET_META[key].description,
              }))}
            />
          </div>
        </div>
      </ModalDrawer>
    </>
  );
}
