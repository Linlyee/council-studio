import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Send,
  FolderSync,
  CheckCircle2,
  Copy,
  Check,
  Download,
  Save,
  Loader2,
  ExternalLink,
  RefreshCw,
  MessageSquarePlus,
  Eye,
  MoreHorizontal,
  Package,
  SlidersHorizontal,
} from 'lucide-react';
import {
  PRESET_META,
  type CreationFeedbackInput,
  type HandoffPackDTO,
} from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { handoffsApi, settingsApi } from '../lib/api';
import {
  copyToClipboard,
  formatRelativeTime,
  parseFiniteNumber,
} from '../lib/format';
import { DarkTerminalBox } from './ui/DarkTerminalBox';
import { ModalDrawer } from './ui/ModalDrawer';
import { MarkdownView } from './ui/MarkdownView';
import { LiquidSwitch, OpticalSelect } from './ui/OpticalControls';

type BridgeSectionTab = 'packs' | 'settings';

export function BridgeView() {
  const settings = useStudioStore((s) => s.settings);
  const handoffs = useStudioStore((s) => s.handoffs);
  const mcpConfig = useStudioStore((s) => s.mcpConfig);
  const refreshSettings = useStudioStore((s) => s.refreshSettings);
  const refreshHandoffs = useStudioStore((s) => s.refreshHandoffs);
  const refreshMcpConfig = useStudioStore((s) => s.refreshMcpConfig);
  const upsertHandoffPack = useStudioStore((s) => s.upsertHandoffPack);
  const openRoom = useStudioStore((s) => s.openRoom);
  const pushToast = useStudioStore((s) => s.pushToast);

  // V5：默认首屏直接展示「交付资产」，将 MCP 与同步配置收纳至第二 Tab
  const [sectionTab, setSectionTab] = useState<BridgeSectionTab>('packs');

  // 设置表单
  const [workspaceDir, setWorkspaceDir] = useState('');
  const [autoSync, setAutoSync] = useState(true);
  const [requirePlanApproval, setRequirePlanApproval] = useState(true);
  const [maxDebateRounds, setMaxDebateRounds] = useState('1');
  const [maxBudgetUsd, setMaxBudgetUsd] = useState('1.5');
  const [savingSettings, setSavingSettings] = useState(false);

  // 交付包筛选 & 操作态
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'draft'>('all');
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [copiedPackId, setCopiedPackId] = useState<string | null>(null);
  const [openMenuPackId, setOpenMenuPackId] = useState<string | null>(null);
  const [previewPack, setPreviewPack] = useState<HandoffPackDTO | null>(null);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  // 创作反馈回流抽屉
  const [feedbackPack, setFeedbackPack] = useState<HandoffPackDTO | null>(null);
  const [fbType, setFbType] =
    useState<CreationFeedbackInput['feedbackType']>('missing_evidence');
  const [fbNotes, setFbNotes] = useState('');
  const [fbSubmitting, setFbSubmitting] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setWorkspaceDir(settings.antigravityWorkspaceDir);
    setAutoSync(settings.autoSyncToWorkspace);
    setRequirePlanApproval(settings.defaultRequirePlanApproval);
    setMaxDebateRounds(String(settings.defaultMaxDebateRounds));
    setMaxBudgetUsd(String(settings.defaultMaxBudgetUsd));
  }, [settings]);

  // 点击外部收起 `⋯` 更多操作菜单
  useEffect(() => {
    if (!openMenuPackId) return;
    const onDown = (e: MouseEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(e.target as Node)
      ) {
        setOpenMenuPackId(null);
      }
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [openMenuPackId]);

  const settingsDirty = useMemo(() => {
    if (!settings) return false;
    return (
      workspaceDir.trim() !== settings.antigravityWorkspaceDir ||
      autoSync !== settings.autoSyncToWorkspace ||
      requirePlanApproval !== settings.defaultRequirePlanApproval ||
      maxDebateRounds !== String(settings.defaultMaxDebateRounds) ||
      maxBudgetUsd !== String(settings.defaultMaxBudgetUsd)
    );
  }, [
    settings,
    workspaceDir,
    autoSync,
    requirePlanApproval,
    maxDebateRounds,
    maxBudgetUsd,
  ]);

  const mcpSnippetText = useMemo(() => {
    if (!mcpConfig) {
      const origin =
        typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:3001';
      return JSON.stringify(
        {
          mcpServers: {
            'council-studio': {
              serverUrl: `${origin}/mcp`,
            },
          },
        },
        null,
        2,
      );
    }
    if (typeof mcpConfig.snippet === 'string' && mcpConfig.snippet.trim()) {
      return mcpConfig.snippet;
    }
    const obj = mcpConfig.mcpConfigJson ?? mcpConfig.config ?? mcpConfig;
    return JSON.stringify(obj, null, 2);
  }, [mcpConfig]);

  const filteredPacks = useMemo(() => {
    if (statusFilter === 'all') return handoffs;
    return handoffs.filter((h) => h.status === statusFilter);
  }, [handoffs, statusFilter]);

  const handleSaveSettings = async () => {
    if (!workspaceDir.trim()) {
      pushToast({ tone: 'warning', title: '请填写本地工作区目录路径' });
      return;
    }
    setSavingSettings(true);
    try {
      await settingsApi.update({
        antigravityWorkspaceDir: workspaceDir.trim(),
        autoSyncToWorkspace: autoSync,
        defaultRequirePlanApproval: requirePlanApproval,
        defaultMaxDebateRounds: Math.round(
          parseFiniteNumber(maxDebateRounds, 1, { min: 0, max: 3 }),
        ),
        defaultMaxBudgetUsd: parseFiniteNumber(maxBudgetUsd, 1.5, { min: 0.1 }),
      });
      await Promise.all([refreshSettings(), refreshMcpConfig()]);
      pushToast({
        tone: 'success',
        title: 'Antigravity 交付配置已保存',
        description: `本地落盘目录：${workspaceDir.trim()}`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存设置失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleApprovePack = async (pack: HandoffPackDTO) => {
    setBusyPackId(pack.id);
    try {
      const res = await handoffsApi.approve(pack.id, { syncWorkspace: true });
      upsertHandoffPack(res.pack);
      pushToast({
        tone: 'success',
        title: `已定稿「${pack.title}」`,
        description: res.workspacePath ? `同步路径：${res.workspacePath}` : undefined,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '定稿失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyPackId(null);
    }
  };

  const handleSyncPack = async (pack: HandoffPackDTO) => {
    setBusyPackId(pack.id);
    try {
      const res = await handoffsApi.sync(pack.id, workspaceDir.trim() || undefined);
      if (res.pack) upsertHandoffPack(res.pack);
      else await refreshHandoffs();
      pushToast({
        tone: 'success',
        title: '已原子写入本地工作区',
        description: res.workspacePath || workspaceDir,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '写入本地工作区失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setBusyPackId(null);
    }
  };

  const handleCopyPrompt = async (pack: HandoffPackDTO) => {
    const ok = await copyToClipboard(pack.creationPromptMd);
    if (ok) {
      setCopiedPackId(pack.id);
      window.setTimeout(() => {
        setCopiedPackId((curr) => (curr === pack.id ? null : curr));
      }, 1600);
    }
  };

  const handleSubmitFeedback = async () => {
    if (!feedbackPack || !fbNotes.trim()) {
      pushToast({ tone: 'warning', title: '请填写创作中发现的问题或修订需求' });
      return;
    }
    setFbSubmitting(true);
    try {
      const res = await handoffsApi.submitFeedback(feedbackPack.id, {
        feedbackType: fbType,
        creatorNotes: fbNotes.trim(),
      });
      setFeedbackPack(null);
      setFbNotes('');
      pushToast({
        tone: 'success',
        title: '创作反馈已记录',
        description:
          res.message || '你可以打开原讨论室继续发起定向修订轮次',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '提交反馈失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setFbSubmitting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB]">
      <div className="max-w-6xl mx-auto px-6 py-7 space-y-5">
        {/* 顶栏 + 双 Tab 切换 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight flex items-center gap-2">
              <Send className="w-5 h-5 text-blue-600" />
              <span>Antigravity 交付中心</span>
              <span className="text-sm font-mono font-normal text-slate-400">
                Bridge &amp; MCP
              </span>
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              管理全部决策交付包，并通过本地原子写入或原生 MCP 协议一键对接 Antigravity 内容创作。
            </p>
          </div>

          <div className="flex items-center gap-2">
            <div className="inline-flex items-center p-1 rounded-xl bg-white border border-slate-900/10 shadow-2xs">
              <button
                type="button"
                onClick={() => setSectionTab('packs')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  sectionTab === 'packs'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Package className="w-3.5 h-3.5" />
                <span>交付资产</span>
                <span
                  className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full ${
                    sectionTab === 'packs'
                      ? 'bg-white/20 text-white'
                      : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {handoffs.length}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setSectionTab('settings')}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  sectionTab === 'settings'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>MCP 与同步设置</span>
                {settingsDirty ? (
                  <span
                    className="w-2 h-2 rounded-full bg-amber-500"
                    title="存在未保存的配置改动"
                  />
                ) : null}
              </button>
            </div>

            <button
              type="button"
              onClick={() => void Promise.all([refreshHandoffs(), refreshMcpConfig()])}
              className="tactile-btn inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-50 border border-slate-900/10 text-xs font-medium text-slate-700"
              title="刷新交付资产与 MCP 状态"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">刷新</span>
            </button>
          </div>
        </header>

        {/* === Tab 1：交付资产清单（默认首屏呈现，每张卡收敛为 2 主操作 + ⋯ 菜单） === */}
        {sectionTab === 'packs' ? (
          <section className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-xl bg-white border border-slate-900/8">
                {(
                  [
                    { id: 'all', label: `全部 (${handoffs.length})` },
                    { id: 'approved', label: '已定稿' },
                    { id: 'draft', label: '草稿' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
                    className={`px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                      statusFilter === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-emerald-700 bg-emerald-50 border border-emerald-200/80 px-2.5 py-1 rounded-full">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                MCP /mcp READY
              </span>
            </div>

            {filteredPacks.length === 0 ? (
              <div className="surface-card-subtle rounded-2xl p-12 text-center text-xs text-slate-500">
                暂无符合条件的决策交付包。在「快速议事」或「项目空间」完成多角色讨论后，交付资产将自动沉淀于此。
              </div>
            ) : (
              <div className="space-y-3">
                {filteredPacks.map((pack) => {
                  const busy = busyPackId === pack.id;
                  const copied = copiedPackId === pack.id;
                  const menuOpen = openMenuPackId === pack.id;

                  return (
                    <article
                      key={pack.id}
                      className="surface-card rounded-2xl p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:border-blue-300/70 transition-colors"
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                              pack.status === 'approved'
                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                : pack.status === 'superseded'
                                  ? 'bg-slate-100 text-slate-500 border-slate-200'
                                  : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {pack.status === 'approved'
                              ? '已定稿'
                              : pack.status === 'superseded'
                                ? '已替代'
                                : '草稿'}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500">
                            v{pack.revision}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10.5px] font-medium">
                            {PRESET_META[pack.presetType]?.label ?? pack.presetType}
                          </span>
                          <button
                            type="button"
                            onClick={() => setPreviewPack(pack)}
                            className="text-sm font-semibold text-slate-900 hover:text-blue-700 truncate text-left transition-colors"
                          >
                            {pack.title}
                          </button>
                        </div>

                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                          <span className="font-mono">{formatRelativeTime(pack.updatedAt)}</span>
                          {pack.exportedWorkspacePath ? (
                            <span className="inline-flex items-center gap-1 font-mono text-emerald-700 truncate max-w-[380px]">
                              <ExternalLink className="w-3 h-3 shrink-0" />
                              <span className="truncate">{pack.exportedWorkspacePath}</span>
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* 2 个高频主操作 + `⋯` 更多菜单（彻底消除 6 按钮平权杂乱感） */}
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCopyPrompt(pack)}
                          className={`tactile-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                            copied
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[#0F172A] hover:bg-blue-600 text-white'
                          }`}
                        >
                          {copied ? (
                            <>
                              <Check className="w-3.5 h-3.5" />
                              <span>已复制</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>复制提示词</span>
                            </>
                          )}
                        </button>

                        {pack.status !== 'approved' ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApprovePack(pack)}
                            className="tactile-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white text-xs font-semibold"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>定稿并写入</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSyncPack(pack)}
                            className="tactile-btn inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-900/10 text-xs font-medium"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FolderSync className="w-3.5 h-3.5" />
                            )}
                            <span>同步本地</span>
                          </button>
                        )}

                        <div
                          className="relative"
                          ref={menuOpen ? menuContainerRef : undefined}
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setOpenMenuPackId(menuOpen ? null : pack.id)
                            }
                            className="tactile-btn p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-900/10"
                            aria-label="更多操作"
                            title="预览 / 下载 ZIP / 反馈 / 原讨论室"
                          >
                            <MoreHorizontal className="w-4 h-4" />
                          </button>

                          {menuOpen ? (
                            <div className="liquid-glass animate-subtle-in absolute right-0 mt-1.5 w-44 rounded-xl p-1 z-40">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuPackId(null);
                                  setPreviewPack(pack);
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-slate-900/6 flex items-center gap-2"
                              >
                                <Eye className="w-3.5 h-3.5 text-slate-400" />
                                <span>预览方案与提示词</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuPackId(null);
                                  void openRoom(pack.roomId);
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-slate-900/6 flex items-center gap-2"
                              >
                                <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                                <span>回到原讨论室</span>
                              </button>
                              <a
                                href={handoffsApi.downloadZipUrl(pack.id)}
                                download
                                onClick={() => setOpenMenuPackId(null)}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-slate-700 hover:bg-slate-900/6 flex items-center gap-2"
                              >
                                <Download className="w-3.5 h-3.5 text-slate-400" />
                                <span>下载完整 ZIP 包</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuPackId(null);
                                  setFeedbackPack(pack);
                                  setFbNotes('');
                                }}
                                className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-amber-800 hover:bg-amber-50 flex items-center gap-2"
                              >
                                <MessageSquarePlus className="w-3.5 h-3.5 text-amber-600" />
                                <span>提交创作反馈</span>
                              </button>
                            </div>
                          ) : null}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        ) : (
          /* === Tab 2：MCP 与本地工作区同步设置（精简聚焦，砍掉三格冗余说明书） === */
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <section className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4">
              <div className="space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    本地工作区落盘与编排护栏
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    每次同步将原子写入独立版本目录，并更新 <code className="font-mono text-[11px] bg-slate-100 px-1 rounded">LATEST.md</code> 与 <code className="font-mono text-[11px] bg-slate-100 px-1 rounded">LATEST.json</code>。
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Antigravity 本地落盘目录 (Workspace Dir)
                  </label>
                  <input
                    type="text"
                    value={workspaceDir}
                    onChange={(e) => setWorkspaceDir(e.target.value)}
                    placeholder="d:\AAA\AIword\handoffs"
                    className="w-full rounded-xl bg-[#FAFBFD] border border-slate-900/12 focus:bg-white focus:border-blue-500 px-3.5 py-2 text-xs font-mono text-slate-900 outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      默认最大辩论轮次
                    </label>
                    <input
                      type="number"
                      min="0"
                      max="3"
                      value={maxDebateRounds}
                      onChange={(e) => setMaxDebateRounds(e.target.value)}
                      className="w-full rounded-xl bg-[#FAFBFD] border border-slate-900/12 px-3 py-1.5 text-xs font-mono outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">
                      默认单局预算上限 (USD)
                    </label>
                    <input
                      type="number"
                      step="0.1"
                      min="0.1"
                      value={maxBudgetUsd}
                      onChange={(e) => setMaxBudgetUsd(e.target.value)}
                      className="w-full rounded-xl bg-[#FAFBFD] border border-slate-900/12 px-3 py-1.5 text-xs font-mono outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-2 pt-1">
                  <LiquidSwitch
                    checked={autoSync}
                    onChange={setAutoSync}
                    label="终审生成或定稿时自动原子写入 Antigravity 本地目录"
                    className="w-full justify-between !bg-[#FAFBFD] hover:!bg-white"
                  />
                  <LiquidSwitch
                    checked={requirePlanApproval}
                    onChange={setRequirePlanApproval}
                    label="新建讨论默认开启「先审分工再执行」人工审批闸门"
                    className="w-full justify-between !bg-[#FAFBFD] hover:!bg-white"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                {settingsDirty ? (
                  <span className="text-[11px] font-medium text-amber-700">
                    存在未保存的改动
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400">配置已同步</span>
                )}
                <button
                  type="button"
                  disabled={savingSettings}
                  onClick={() => void handleSaveSettings()}
                  className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold shadow-xs"
                >
                  {savingSettings ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Save className="w-3.5 h-3.5" />
                  )}
                  保存设置
                </button>
              </div>
            </section>

            <section className="surface-card rounded-2xl p-5 space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Antigravity 原生 MCP Server 配置
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    粘贴至 <code className="font-mono text-[11px] bg-slate-100 px-1 rounded">mcp_config.json</code>，即可让 Antigravity 直接拉取决策交付包并校验草稿。
                  </p>
                </div>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-mono shrink-0">
                  /mcp READY
                </span>
              </div>

              <DarkTerminalBox
                filename="mcp_config.json"
                badge="STREAMABLE HTTP"
                content={mcpSnippetText}
                maxHeightClass="max-h-[260px]"
              />
            </section>
          </div>
        )}
      </div>

      {/* 可拖拽、无遮罩对照阅读的交付包详情预览浮窗 */}
      <ModalDrawer
        open={previewPack !== null}
        onClose={() => setPreviewPack(null)}
        title={previewPack ? `${previewPack.title} (v${previewPack.revision})` : ''}
        subtitle="支持自由拖拽与缩放，便于对照查看决策方案书与 Antigravity 专属提示词"
        widthClass="max-w-2xl"
        backdrop="none"
        persistKey="council-win-pack-preview-v5"
      >
        {previewPack ? (
          <div className="space-y-5">
            <div className="surface-card-subtle rounded-xl p-4">
              <MarkdownView content={previewPack.briefMd} />
            </div>
            <DarkTerminalBox
              filename="CREATION_PROMPT.md"
              badge="ANTIGRAVITY"
              content={previewPack.creationPromptMd}
              maxHeightClass="max-h-[340px]"
            />
          </div>
        ) : null}
      </ModalDrawer>

      {/* 可拖拽创作反馈回流弹窗 */}
      <ModalDrawer
        open={feedbackPack !== null}
        onClose={() => setFeedbackPack(null)}
        title="提交下游创作反馈 · Creation Feedback"
        subtitle={
          feedbackPack
            ? `关联交付包：${feedbackPack.title} (v${feedbackPack.revision})`
            : undefined
        }
        widthClass="max-w-md"
        footer={
          <>
            <button
              type="button"
              onClick={() => setFeedbackPack(null)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={fbSubmitting}
              onClick={() => void handleSubmitFeedback()}
              className="tactile-btn inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {fbSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              提交反馈
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              反馈类型
            </label>
            <OpticalSelect<CreationFeedbackInput['feedbackType']>
              value={fbType}
              onChange={setFbType}
              className="w-full"
              ariaLabel="反馈类型"
              options={[
                { value: 'missing_evidence', label: '缺少关键论据 / 数据支撑' },
                { value: 'logic_gap', label: '逻辑断层 / 论证薄弱' },
                { value: 'constraint_conflict', label: '约束条件存在冲突' },
                { value: 'style_mismatch', label: '语调或受众匹配度不佳' },
                { value: 'draft_review_request', label: '提交创作初稿请求红队复审' },
              ]}
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              详细说明 *
            </label>
            <textarea
              rows={4}
              value={fbNotes}
              onChange={(e) => setFbNotes(e.target.value)}
              placeholder="描述在 Antigravity 创作过程中遇到的卡点或需要智囊团补充的方向..."
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-xs outline-none focus:border-blue-500 leading-relaxed"
            />
          </div>
        </div>
      </ModalDrawer>
    </div>
  );
}
