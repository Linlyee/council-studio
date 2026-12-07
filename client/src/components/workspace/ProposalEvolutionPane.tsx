import { useEffect, useState } from 'react';
import {
  GitCommitHorizontal,
  Play,
  CheckCircle2,
  Loader2,
  ChevronDown,
  ChevronRight,
  Handshake,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import type { ProposalVersion } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { formatRelativeTime } from '../../lib/format';
import { MarkdownView } from '../ui/MarkdownView';

/**
 * 圆桌模式专属中栏：白板演进轴 (Proposal Evolution)
 * - 轮间暂停检查点（ROUND_CHECKPOINT）提供董事长拍板卡：插话继续下一轮 OR 立即定稿；
 * - 展示中央白板 Proposal v1 -> v2 -> v3 演进卡片、changelog 改动明细与内部协调备忘。
 */
export function ProposalEvolutionPane() {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const hitlNotice = useStudioStore((s) => s.hitlNotice);
  const highlightedVersion = useStudioStore((s) => s.highlightedProposalVersion);
  const setHighlightedProposalVersion = useStudioStore(
    (s) => s.setHighlightedProposalVersion,
  );
  const clearHitlNotice = useStudioStore((s) => s.clearHitlNotice);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [expandedVersions, setExpandedVersions] = useState<Record<number, boolean>>({});
  const [humanNote, setHumanNote] = useState('');
  const [submitting, setSubmitting] = useState<'continue' | 'finalize' | null>(null);

  const activeRun = roomDetail?.activeRun ?? null;
  const blackboard = activeRun?.blackboard ?? null;
  const versions = blackboard?.proposalVersions ?? [];
  const notes = blackboard?.roundtableNotes ?? [];
  const coordinations = notes.filter(
    (n) => Boolean(n.coordinationNote && n.coordinationNote.trim()),
  );

  const isCheckpointPaused =
    Boolean(activeRun) &&
    (hitlNotice?.reason === 'ROUND_CHECKPOINT' ||
      (roomDetail?.room.status === 'awaiting_human' &&
        activeRun?.stage !== 'PLAN_REVIEW'));

  useEffect(() => {
    if (highlightedVersion !== null) {
      setExpandedVersions((prev) => ({ ...prev, [highlightedVersion]: true }));
    }
  }, [highlightedVersion]);

  const handleContinue = async (finalizeNow: boolean) => {
    if (!roomDetail || !activeRun) return;
    setSubmitting(finalizeNow ? 'finalize' : 'continue');
    try {
      await roomsApi.continueRound(roomDetail.room.id, activeRun.id, {
        humanNote: humanNote.trim() || undefined,
        finalizeNow,
      });
      clearHitlNotice();
      setHumanNote('');
      void refreshActiveRoom();
      pushToast({
        tone: 'success',
        title: finalizeNow ? '已拍板定稿，正在编译交付包' : '已下发董事长指示，继续下一轮圆桌演进',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '操作失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSubmitting(null);
    }
  };

  const toggleExpand = (v: number) => {
    setExpandedVersions((prev) => ({ ...prev, [v]: !prev[v] }));
    setHighlightedProposalVersion(v);
  };

  return (
    <section className="h-full min-h-0 flex flex-col overflow-hidden bg-[#F1F4F9]/65 border-x border-slate-900/8 min-w-0">
      {/* 栏头 */}
      <div className="px-4 py-2.5 bg-white/85 backdrop-blur-sm border-b border-slate-900/8 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <GitCommitHorizontal className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <span className="text-xs font-semibold text-slate-800 truncate">
            白板演进轴
          </span>
          <span className="text-[10.5px] font-mono text-slate-400 hidden sm:inline">
            Evolution
          </span>
        </div>
        {versions.length > 0 ? (
          <span className="text-[10.5px] font-mono tabular-nums px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 shrink-0">
            v{versions[versions.length - 1].version} 最新
          </span>
        ) : null}
      </div>

      {/* 主滚动区 */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 py-3.5 space-y-3">
        {/* === 董事长轮间拍板卡片 (ROUND_CHECKPOINT) === */}
        {isCheckpointPaused ? (
          <div className="rounded-xl bg-amber-50/95 border border-amber-300/90 p-3.5 space-y-2.5 shadow-xs animate-subtle-in">
            <div className="flex items-start gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <div className="text-xs font-semibold text-amber-900">
                  董事长轮间拍板 · Round Checkpoint
                </div>
                <p className="text-[11.5px] text-amber-800/90 mt-0.5 leading-5">
                  本轮合伙人交锋已融合至中央白板。你可以补充一句战略指示继续下一轮打磨，或直接拍板定稿交付 Antigravity。
                </p>
              </div>
            </div>

            <textarea
              rows={2}
              value={humanNote}
              onChange={(e) => setHumanNote(e.target.value)}
              placeholder="可选：输入董事长插话/纠偏指令（例如：采纳陆鸣的反常识开头，再强化下变现闭环）..."
              className="w-full resize-none rounded-lg bg-white border border-amber-300/80 focus:border-blue-500 outline-none px-2.5 py-2 text-xs text-slate-800 placeholder:text-slate-400"
            />

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleContinue(false)}
                className="flex-1 py-2 px-3 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {submitting === 'continue' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Play className="w-3 h-3 fill-current" />
                )}
                <span>继续下一轮深化</span>
              </button>
              <button
                type="button"
                disabled={submitting !== null}
                onClick={() => void handleContinue(true)}
                className="py-2 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
              >
                {submitting === 'finalize' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>立即定稿</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* === 中央白板演进版本时间轴 (v1 -> v2 -> v3) === */}
        {versions.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300/80 bg-white/65 px-4 py-10 text-center">
            <Sparkles className="w-5 h-5 text-blue-500/60 mx-auto mb-2" />
            <div className="text-xs font-medium text-slate-600">
              {activeRun?.stage === 'ROUNDTABLE_PITCH'
                ? '合伙人们正在围桌构思全景方案，首版白板 v1 即将生成...'
                : '等待合伙人生成中央白板方案'}
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            {[...versions].reverse().map((ver: ProposalVersion, idx: number) => {
              const isLatest = idx === 0;
              const isHighlighted = highlightedVersion === ver.version;
              const isOpen = expandedVersions[ver.version] ?? false;

              return (
                <article
                  key={ver.version}
                  className={`rounded-xl bg-white border p-3 space-y-2 transition-colors animate-subtle-in ${
                    isHighlighted
                      ? 'border-blue-400 ring-2 ring-blue-500/12 shadow-xs'
                      : isLatest
                        ? 'border-emerald-300/90 shadow-xs'
                        : 'border-slate-900/8'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`font-mono text-[10.5px] font-semibold px-2 py-0.5 rounded-md border shrink-0 ${
                          isLatest
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : 'bg-slate-100 text-slate-600 border-slate-200'
                        }`}
                      >
                        Proposal v{ver.version}
                      </span>
                      <span className="text-[10.5px] text-slate-400 font-mono shrink-0">
                        Round {ver.round}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums shrink-0">
                      {formatRelativeTime(ver.createdAt)}
                    </span>
                  </div>

                  <div className="text-[12.5px] font-semibold text-slate-900 leading-snug">
                    {ver.title}
                  </div>

                  {ver.summary ? (
                    <p className="text-[11.5px] text-slate-600 leading-5">
                      {ver.summary}
                    </p>
                  ) : null}

                  {/* 本版改动日志 changelog */}
                  {ver.changelog.length > 0 ? (
                    <div className="rounded-lg bg-[#F8FAFC] border border-slate-900/6 px-2.5 py-2 space-y-1">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-blue-600 font-semibold">
                        Changelog · 本版升级点
                      </div>
                      <ul className="space-y-1 text-[11px] text-slate-700 leading-4">
                        {ver.changelog.map((item, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-1.5 shrink-0" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  {/* 贡献合伙人 + 展开完整正文按钮 */}
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap gap-1 min-w-0">
                      {ver.contributors.map((name, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]"
                        >
                          {name.split(/[·\-]/)[0]?.trim() || name}
                        </span>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleExpand(ver.version)}
                      className="inline-flex items-center gap-0.5 text-[11px] font-medium text-blue-600 hover:text-blue-700 shrink-0"
                    >
                      {isOpen ? (
                        <>
                          <ChevronDown className="w-3.5 h-3.5" />
                          <span>收起正文</span>
                        </>
                      ) : (
                        <>
                          <ChevronRight className="w-3.5 h-3.5" />
                          <span>查看正文</span>
                        </>
                      )}
                    </button>
                  </div>

                  {isOpen ? (
                    <div className="pt-2 border-t border-slate-100 max-h-72 overflow-y-auto pr-1">
                      <MarkdownView content={ver.contentMd} />
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        {/* === 合伙人内部自发协调备忘 === */}
        {coordinations.length > 0 ? (
          <div className="rounded-xl bg-indigo-50/75 border border-indigo-200/80 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-indigo-900">
              <Handshake className="w-3.5 h-3.5 text-indigo-600" />
              <span>合伙人自发内部协调 ({coordinations.length})</span>
            </div>
            <div className="space-y-1.5">
              {coordinations.map((c) => (
                <div
                  key={c.turnId}
                  className="rounded-lg bg-white/90 border border-indigo-200/70 px-2.5 py-2 text-[11px] space-y-0.5"
                >
                  <div className="font-semibold text-indigo-950 flex items-center gap-1 flex-wrap">
                    <span>{c.roleName.split(/[·\-]/)[0]?.trim()}</span>
                    {c.targetRoleName ? (
                      <>
                        <span className="text-indigo-400">⇄</span>
                        <span>{c.targetRoleName.split(/[·\-]/)[0]?.trim()}</span>
                      </>
                    ) : null}
                    <span className="text-[10px] font-mono font-normal text-indigo-400 ml-auto">
                      R{c.round}
                    </span>
                  </div>
                  <div className="text-slate-700 leading-4">{c.coordinationNote}</div>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}
