import { useEffect, useRef, useState } from 'react';
import {
  FileText,
  CheckCircle2,
  Copy,
  Check,
  FolderSync,
  Download,
  Terminal,
  History,
  Sparkles,
  AlertTriangle,
  Loader2,
  ExternalLink,
  Layers,
} from 'lucide-react';
import { PRESET_META, type HandoffPackDTO } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { handoffsApi } from '../../lib/api';
import { copyToClipboard, formatRelativeTime } from '../../lib/format';
import { MarkdownView } from '../ui/MarkdownView';
import { DarkTerminalBox } from '../ui/DarkTerminalBox';
import { OpticalSelect } from '../ui/OpticalControls';

type CanvasSubTab = 'brief' | 'prompt' | 'json' | 'log';

interface ConsensusCanvasPaneProps {
  /** 嵌入可拖拽浮窗内时隐藏外层重复标题栏 */
  embedded?: boolean;
  /** 专注分屏态点击顶栏「交付」时递增，触发右栏聚焦高亮与滚顶提示 */
  focusSignal?: number;
}

export function ConsensusCanvasPane({
  embedded = false,
  focusSignal = 0,
}: ConsensusCanvasPaneProps) {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const newlyPublishedPackId = useStudioStore((s) => s.newlyPublishedPackId);
  const upsertHandoffPack = useStudioStore((s) => s.upsertHandoffPack);
  const pushToast = useStudioStore((s) => s.pushToast);

  const handoffPacks = roomDetail?.handoffPacks ?? [];
  const activeRun = roomDetail?.activeRun ?? null;
  const blackboard = activeRun?.blackboard ?? null;

  const [selectedPackId, setSelectedPackId] = useState<string | null>(null);
  const [subTab, setSubTab] = useState<CanvasSubTab>('brief');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncedPath, setLastSyncedPath] = useState<string | null>(null);
  const [focusFlash, setFocusFlash] = useState(false);
  const actionBarRef = useRef<HTMLDivElement>(null);
  const paneRootRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!focusSignal) return;
    setFocusFlash(true);
    paneRootRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    actionBarRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (!handoffPacks.length) {
      pushToast({
        tone: 'info',
        title: '尚未生成交付包',
        description: '当前右栏为实时黑板预览，待终审收敛后即可在此一键定稿或写入 Antigravity',
      });
    }
    const timer = window.setTimeout(() => setFocusFlash(false), 1800);
    return () => window.clearTimeout(timer);
  }, [focusSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (handoffPacks.length === 0) {
      setSelectedPackId(null);
      return;
    }
    if (!selectedPackId || !handoffPacks.some((p) => p.id === selectedPackId)) {
      setSelectedPackId(handoffPacks[0].id);
    }
  }, [handoffPacks, selectedPackId]);

  useEffect(() => {
    if (newlyPublishedPackId) {
      setSelectedPackId(newlyPublishedPackId);
    }
  }, [newlyPublishedPackId]);

  const currentPack: HandoffPackDTO | null =
    handoffPacks.find((p) => p.id === selectedPackId) ?? handoffPacks[0] ?? null;

  const isFreshlyPublished =
    currentPack !== null && newlyPublishedPackId === currentPack.id;

  const handleCopyPrompt = async () => {
    if (!currentPack) return;
    const ok = await copyToClipboard(currentPack.creationPromptMd);
    if (ok) {
      setCopiedKey('prompt');
      pushToast({
        tone: 'success',
        title: '已复制 Antigravity 专属提示词',
        description: '可直接粘贴至 Antigravity 开始内容创作（含防注入隔离与硬约束）',
      });
      window.setTimeout(() => setCopiedKey(null), 1600);
    }
  };

  const handleCopyPath = async (p: string) => {
    const ok = await copyToClipboard(p);
    if (ok) {
      setCopiedKey('path');
      pushToast({ tone: 'info', title: '已复制本地落盘路径' });
      window.setTimeout(() => setCopiedKey(null), 1400);
    }
  };

  const handleApprove = async () => {
    if (!currentPack) return;
    setApproving(true);
    try {
      const res = await handoffsApi.approve(currentPack.id, { syncWorkspace: true });
      upsertHandoffPack(res.pack);
      if (res.workspacePath || res.pack.exportedWorkspacePath) {
        setLastSyncedPath(res.workspacePath || res.pack.exportedWorkspacePath);
      }
      pushToast({
        tone: 'success',
        title: `已确认定稿 (v${res.pack.revision})`,
        description:
          res.workspacePath || res.pack.exportedWorkspacePath
            ? `已同步写入本地目录，Antigravity MCP 与 LATEST.md 均可立即读取`
            : '状态已转为 Approved，Antigravity MCP 现可读取此定稿',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '定稿失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApproving(false);
    }
  };

  const handleSyncWorkspace = async () => {
    if (!currentPack) return;
    setSyncing(true);
    try {
      const res = await handoffsApi.sync(currentPack.id);
      if (res.pack) {
        upsertHandoffPack(res.pack);
      } else {
        upsertHandoffPack({
          ...currentPack,
          exportedWorkspacePath: res.workspacePath || currentPack.exportedWorkspacePath,
        });
      }
      const finalPath = res.workspacePath || res.pack?.exportedWorkspacePath || '';
      setLastSyncedPath(finalPath);
      pushToast({
        tone: 'success',
        title: '已原子写入 Antigravity 本地工作区',
        description: finalPath || '已更新 LATEST.md 与 LATEST.json',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '写入本地工作区失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSyncing(false);
    }
  };

  const displayedWorkspacePath =
    currentPack?.exportedWorkspacePath || lastSyncedPath || null;

  return (
    <section
      ref={paneRootRef}
      className={`h-full min-h-0 flex flex-col overflow-hidden bg-white min-w-0 transition-all ${
        isFreshlyPublished || focusFlash
          ? 'optical-converged-edge ring-2 ring-inset ring-blue-500/35'
          : ''
      }`}
    >
      {/* 栏头（embedded 模式下仅在有多个交付版本或状态标签时呈现精简版本切换条，杜绝双标题栏） */}
      {!embedded || (handoffPacks.length > 0 && currentPack) ? (
        <div
          className={`px-4 ${embedded ? 'py-2' : 'py-2.5'} bg-white border-b border-slate-900/8 flex items-center justify-between gap-2 shrink-0`}
        >
          {embedded ? (
            <span className="text-[11px] text-slate-500 font-medium truncate">
              {currentPack
                ? `交付包版本与状态 · ${PRESET_META[currentPack.presetType]?.label ?? currentPack.presetType}`
                : '讨论共识实时同步预览'}
            </span>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
              <span className="text-xs font-semibold text-slate-800 truncate">
                {currentPack ? '共识方案与 Antigravity 交付' : '黑板实时共识预览'}
              </span>
              <span className="text-[10.5px] font-mono text-slate-400 hidden sm:inline">
                Canvas
              </span>
            </div>
          )}

          {handoffPacks.length > 0 && currentPack ? (
            <div className="flex items-center gap-1.5 shrink-0">
              {handoffPacks.length > 1 ? (
                <OpticalSelect
                  value={currentPack.id}
                  onChange={setSelectedPackId}
                  size="xs"
                  align="right"
                  ariaLabel="切换交付包版本"
                  options={handoffPacks.map((p) => ({
                    value: p.id,
                    label: `v${p.revision}`,
                    badge:
                      p.status === 'approved'
                        ? '已定稿'
                        : p.status === 'superseded'
                          ? '已替代'
                          : '草稿',
                  }))}
                />
              ) : (
                <span className="font-mono text-[10.5px] text-slate-500 px-2 py-0.5 rounded-md bg-slate-100">
                  v{currentPack.revision}
                </span>
              )}
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                  currentPack.status === 'approved'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : currentPack.status === 'superseded'
                      ? 'bg-slate-100 text-slate-500 border-slate-200'
                      : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {currentPack.status === 'approved'
                  ? '已定稿'
                  : currentPack.status === 'superseded'
                    ? '已替代'
                    : '草稿'}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* === 状态 A：已有定稿 / 草稿交付包 === */}
      {currentPack ? (
        <>
          {/* 顶部集中 Antigravity 交付动作条 */}
          <div
            ref={actionBarRef}
            className={`px-4 py-2.5 border-b border-slate-900/8 space-y-2 shrink-0 transition-colors duration-300 ${
              focusFlash ? 'bg-blue-50/75' : 'bg-[#FAFBFD]'
            }`}
          >
            {focusFlash ? (
              <div className="flex items-center gap-1.5 text-[11px] font-medium text-blue-700 animate-subtle-in">
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>已聚焦交付操作区 · 可直接定稿、复制 Antigravity 提示词或写入本地目录</span>
              </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              {currentPack.status !== 'approved' ? (
                <button
                  type="button"
                  disabled={approving}
                  onClick={() => void handleApprove()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold shadow-xs transition-colors"
                >
                  {approving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>定稿 Approve</span>
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  copiedKey === 'prompt'
                    ? 'bg-sky-50 text-sky-700 border-sky-300 optical-absorb-flash'
                    : 'bg-[#0F172A] hover:bg-blue-600 text-white border-transparent shadow-xs'
                }`}
              >
                {copiedKey === 'prompt' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>复制 Antigravity 提示词</span>
              </button>

              <button
                type="button"
                disabled={syncing}
                onClick={() => void handleSyncWorkspace()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-900/10 hover:border-blue-200 text-xs font-medium transition-colors"
              >
                {syncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <FolderSync className="w-3.5 h-3.5" />
                )}
                <span>写入本地工作区</span>
              </button>

              <a
                href={handoffsApi.downloadZipUrl(currentPack.id)}
                download
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-700 border border-slate-900/10 text-xs font-medium transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span>下载 ZIP</span>
              </a>
            </div>

            {/* 本地落盘路径回显条 */}
            {displayedWorkspacePath ? (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-emerald-50/75 border border-emerald-200/80 px-2.5 py-1.5 text-[11px]">
                <div className="min-w-0 flex items-center gap-1.5 text-emerald-900">
                  <ExternalLink className="w-3 h-3 text-emerald-600 shrink-0" />
                  <span className="font-medium shrink-0">已同步至本地：</span>
                  <code className="font-mono text-[10.5px] truncate text-emerald-800">
                    {displayedWorkspacePath}
                  </code>
                </div>
                <button
                  type="button"
                  onClick={() => void handleCopyPath(displayedWorkspacePath)}
                  className="text-[10.5px] font-medium text-emerald-700 hover:underline shrink-0"
                >
                  {copiedKey === 'path' ? '已复制' : '复制路径'}
                </button>
              </div>
            ) : null}

            {/* 4 视图分段器（grid-cols-4 + min-w-0 确保 1280px 三栏下 4 项完整展示零裁切） */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 p-1 rounded-xl bg-[#F1F4F9] border border-slate-900/6 min-w-0">
              {(
                [
                  { id: 'brief', label: '方案书', fullTitle: '方案书 BRIEF.md', icon: FileText },
                  { id: 'prompt', label: '提示词', fullTitle: 'Antigravity 专属提示词', icon: Sparkles },
                  { id: 'json', label: 'JSON', fullTitle: 'JSON 协议 (DCHP v1.0)', icon: Terminal },
                  { id: 'log', label: '决策留痕', fullTitle: '决策留痕 DECISION_LOG.md', icon: History },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                const active = subTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    title={t.fullTitle}
                    onClick={() => setSubTab(t.id)}
                    className={`min-w-0 inline-flex items-center justify-center gap-1 px-1.5 py-1.5 rounded-lg text-[11px] font-medium transition-all ${
                      active
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="w-3 h-3 shrink-0" />
                    <span className="truncate">{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 交付内容展示主区 */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-3.5 space-y-3.5 min-w-0">
            {/* 元信息轻摘要 */}
            <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-slate-500 pb-2 border-b border-slate-100 min-w-0">
              <span className="min-w-0 truncate">
                体裁：<strong className="text-slate-700">{PRESET_META[currentPack.presetType]?.label ?? currentPack.presetType}</strong>
              </span>
              <span className="font-mono tabular-nums text-[10.5px] shrink-0">
                #{currentPack.contentHash.slice(0, 8)} · {formatRelativeTime(currentPack.updatedAt)}
              </span>
            </div>

            {subTab === 'brief' ? (
              <MarkdownView content={currentPack.briefMd} />
            ) : subTab === 'prompt' ? (
              <div className="space-y-2.5">
                <p className="text-xs text-slate-500 leading-5">
                  以下为针对 <strong className="text-slate-800">Antigravity</strong> 编译的即贴即用创作指令（已将硬约束与否决项置顶置底，并使用 <code className="font-mono text-[11px]">&lt;reference_data&gt;</code> 边界防注入）。
                </p>
                <DarkTerminalBox
                  filename="CREATION_PROMPT.md"
                  badge="ANTIGRAVITY READY"
                  content={currentPack.creationPromptMd}
                  maxHeightClass="max-h-[540px]"
                  onCopied={() =>
                    pushToast({ tone: 'success', title: '已复制 CREATION_PROMPT.md' })
                  }
                />
              </div>
            ) : subTab === 'json' ? (
              <DarkTerminalBox
                filename="handoff.json"
                badge="DCHP/1.0"
                content={JSON.stringify(currentPack.payload, null, 2)}
                maxHeightClass="max-h-[540px]"
                onCopied={() =>
                  pushToast({ tone: 'success', title: '已复制 handoff.json' })
                }
              />
            ) : (
              <MarkdownView content={currentPack.decisionLogMd} />
            )}

            {/* 非致命校验提示 */}
            {currentPack.validationWarnings.length > 0 ? (
              <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 p-3 space-y-1">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>编译器提醒 ({currentPack.validationWarnings.length})</span>
                </div>
                <ul className="list-disc pl-4 text-[11px] text-amber-800/90 space-y-0.5">
                  {currentPack.validationWarnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        </>
      ) : (
        /* === 状态 B：执行期黑板实时共识预览（圆桌模式实时展示最新 Proposal vN） === */
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3.5 py-3.5 space-y-3.5 min-w-0">
          {blackboard &&
          blackboard.proposalVersions &&
          blackboard.proposalVersions.length > 0 ? (
            (() => {
              const latestVer =
                blackboard.proposalVersions[blackboard.proposalVersions.length - 1];
              return (
                <>
                  <div className="rounded-xl bg-blue-50/70 border border-blue-200/80 px-3 py-2.5 text-xs text-blue-900 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="w-4 h-4 text-blue-600 shrink-0" />
                      <span className="truncate">
                        中央白板实时演进中 · <strong>Proposal v{latestVer.version}</strong>
                      </span>
                    </div>
                    <span className="font-mono text-[10.5px] px-2 py-0.5 rounded bg-white text-blue-700 border border-blue-200 shrink-0">
                      Round {latestVer.round}
                    </span>
                  </div>

                  {latestVer.changelog.length > 0 ? (
                    <div className="surface-card-subtle rounded-xl p-3 space-y-1">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-emerald-700 font-semibold">
                        v{latestVer.version} 融合更新要点
                      </div>
                      <ul className="list-disc pl-4 text-[11.5px] text-slate-700 space-y-0.5">
                        {latestVer.changelog.map((c, i) => (
                          <li key={i}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="surface-card-subtle rounded-xl p-4">
                    <MarkdownView content={latestVer.contentMd} />
                  </div>
                </>
              );
            })()
          ) : blackboard &&
            (blackboard.problemBrief ||
              blackboard.taskSummaries.length > 0 ||
              blackboard.goals.length > 0) ? (
            <>
              <div className="rounded-xl bg-blue-50/60 border border-blue-200/70 px-3.5 py-2.5 text-xs text-blue-900 flex items-center gap-2">
                <Layers className="w-4 h-4 text-blue-600 shrink-0" />
                <span>
                  讨论进行中 — 此处实时汇总黑板共识，终审完成后将自动编译为 <strong>Antigravity DCHP 交付包</strong>。
                </span>
              </div>

              {blackboard.goals.length > 0 ? (
                <div className="surface-card-subtle rounded-xl p-3.5 space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400">
                    Core Goals · 核心目标
                  </div>
                  <ul className="list-disc pl-4 text-xs text-slate-700 space-y-1">
                    {blackboard.goals.map((g, i) => (
                      <li key={i}>{g}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {blackboard.constraints.length > 0 ? (
                <div className="surface-card-subtle rounded-xl p-3.5 space-y-1.5">
                  <div className="text-[10.5px] font-mono uppercase tracking-wider text-slate-400">
                    Constraints · 硬性约束
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {blackboard.constraints.map((c, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {blackboard.taskSummaries.length > 0 ? (
                <div className="space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-600">
                    已汇聚的阶段成果 ({blackboard.taskSummaries.length})
                  </div>
                  {blackboard.taskSummaries.map((item) => (
                    <div
                      key={item.subtaskId}
                      className="surface-card-subtle rounded-xl p-3.5 space-y-1.5 animate-subtle-in"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {item.title}
                        </span>
                        <span className="text-[10.5px] text-teal-700 bg-teal-50 border border-teal-200/80 px-2 py-0.5 rounded-md">
                          {item.roleName}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 leading-5">
                        {item.summary}
                      </p>
                      {item.keyPoints.length > 0 ? (
                        <ul className="list-disc pl-4 text-[11.5px] text-slate-600 space-y-0.5 pt-1">
                          {item.keyPoints.map((kp, i) => (
                            <li key={i}>{kp}</li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center text-xs text-slate-500">
                  各角色并行完成任务后，阶段成果将实时汇总显示在此画布中...
                </div>
              )}
            </>
          ) : (
            <div className="h-full flex flex-col items-center justify-center text-center px-8 py-12">
              <div className="w-11 h-11 rounded-2xl bg-[#F1F4F9] border border-slate-900/8 flex items-center justify-center mb-3">
                <FileText className="w-5 h-5 text-slate-400" />
              </div>
              <div className="text-xs font-semibold text-slate-700">
                共识方案画布等待生成
              </div>
              <p className="text-[11.5px] text-slate-400 mt-1 leading-5 max-w-xs">
                多角色完成协作后，这里将自动呈现结构化方案书、Antigravity 专属提示词、JSON 协议与一键本地落盘入口。
              </p>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
