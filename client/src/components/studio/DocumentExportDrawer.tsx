import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Eye,
  FileArchive,
  FileCode2,
  FileText,
  FolderOutput,
  Loader2,
  Pencil,
  Plug,
  Save,
  Sparkles,
  Terminal,
  Wand2,
} from 'lucide-react';
import type { HandoffPackDTO, ProposalVersion } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import {
  handoffsApi,
  roomsApi,
  settingsApi,
  type McpConfigResponse,
} from '../../lib/api';
import {
  copyToClipboard,
  formatRelativeTime,
  isRunActive,
} from '../../lib/format';
import { MarkdownView } from '../ui/MarkdownView';
import { LiquidSwitch } from '../ui/OpticalControls';
import { DraggableWindow } from '../windowing';

type DocumentSourceKey = 'final' | `proposal:${number}`;
type FinalContentTab = 'brief' | 'prompt';

function sanitizeFileName(raw: string): string {
  const cleaned = (raw || '方案文档')
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .slice(0, 48);
  return cleaned || '方案文档';
}

function triggerDownloadTextFile(filename: string, content: string) {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatPackStatusMeta(status: HandoffPackDTO['status']): {
  label: string;
  badgeClass: string;
} {
  if (status === 'approved') {
    return {
      label: '已定稿',
      badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
    };
  }
  if (status === 'superseded') {
    return {
      label: '历史版本',
      badgeClass: 'bg-[#F5EFE6] text-[#786B61] border-[#26201C]/10',
    };
  }
  return {
    label: '方案草稿',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200/80',
  };
}

/** 同步 Markdown Metadata 表格中的英文状态词与顶部状态徽标，消除“上面已定稿、下面 draft”矛盾 */
function normalizeDocumentStatusText(
  markdown: string,
  status?: HandoffPackDTO['status'],
): string {
  if (!markdown || !status) return markdown;
  const cnStatus = formatPackStatusMeta(status).label;
  return markdown.replace(
    /(\|\s*(?:状态|Status)\s*\|\s*)(?:`?)(?:draft|approved|superseded)(?:`?)(\s*\|)/gi,
    `$1${cnStatus}$2`,
  );
}

/**
 * 通用方案文档与导出浮窗（全功能版）
 * - 支持阅读与在线直接编辑（标题 / 完整方案 / 通用执行提示词实时保存到后端）
 * - 草稿态突出「确认定稿」主按钮，审批后徽标与正文表格状态 100% 一致变为「已定稿」
 * - 完整导出：一键复制通用提示词 / 复制完整 Markdown / 下载 .md / 导出 ZIP / 保存本地 / 默认折叠的高级 MCP 配置
 */
export function DocumentExportDrawer() {
  const activeOverlay = useStudioStore((s) => s.activeOverlay);
  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const settings = useStudioStore((s) => s.settings);
  const refreshSettings = useStudioStore((s) => s.refreshSettings);
  const upsertHandoffPack = useStudioStore((s) => s.upsertHandoffPack);
  const refreshHandoffs = useStudioStore((s) => s.refreshHandoffs);
  const pushToast = useStudioStore((s) => s.pushToast);

  const open = activeOverlay === 'document';

  const proposals: ProposalVersion[] = useMemo(
    () => roomDetail?.activeRun?.blackboard?.proposalVersions ?? [],
    [roomDetail],
  );

  // 严格锚定当前活跃房间：待命首屏（roomDetail === null）绝不串台回退显示历史旧房间的交付包
  const latestPack: HandoffPackDTO | null = useMemo(() => {
    if (!roomDetail) return null;
    return roomDetail.handoffPacks[0] ?? null;
  }, [roomDetail]);

  const [selectedSource, setSelectedSource] = useState<DocumentSourceKey>('final');
  const [finalTab, setFinalTab] = useState<FinalContentTab>('brief');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savingLocal, setSavingLocal] = useState(false);
  const [approving, setApproving] = useState(false);
  const [converging, setConverging] = useState(false);

  // 在线直接编辑态
  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editBriefMd, setEditBriefMd] = useState('');
  const [editPromptMd, setEditPromptMd] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // 高级 MCP 手风琴（默认折叠保持极简）
  const [mcpExpanded, setMcpExpanded] = useState(false);
  const [mcpConfig, setMcpConfig] = useState<McpConfigResponse | null>(null);
  const [loadingMcp, setLoadingMcp] = useState(false);
  const [localDirInput, setLocalDirInput] = useState('');
  const [autoSaveLocal, setAutoSaveLocal] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);

  // 自动选择最新可展示的文档源，并退出编辑态
  useEffect(() => {
    setEditMode(false);
    if (latestPack) {
      setSelectedSource('final');
    } else if (proposals.length > 0) {
      setSelectedSource(`proposal:${proposals[proposals.length - 1].version}`);
    } else {
      setSelectedSource('final');
    }
  }, [latestPack?.id, proposals.length, open]);

  useEffect(() => {
    if (settings) {
      setLocalDirInput(settings.antigravityWorkspaceDir || '');
      setAutoSaveLocal(Boolean(settings.autoSyncToWorkspace));
    }
  }, [settings]);

  useEffect(() => {
    if (!open || !mcpExpanded || mcpConfig || loadingMcp) return;
    setLoadingMcp(true);
    void handoffsApi
      .getMcpConfig()
      .then((res) => setMcpConfig(res))
      .catch(() => {})
      .finally(() => setLoadingMcp(false));
  }, [open, mcpExpanded, mcpConfig, loadingMcp]);

  const activeProposal = useMemo(() => {
    if (!selectedSource.startsWith('proposal:')) return null;
    const ver = Number(selectedSource.slice('proposal:'.length));
    return (
      proposals.find((p) => p.version === ver) ??
      proposals[proposals.length - 1] ??
      null
    );
  }, [selectedSource, proposals]);

  const showingFinal = selectedSource === 'final' && Boolean(latestPack);

  const displayTitle = showingFinal
    ? latestPack?.title || '方案文档'
    : activeProposal?.title || roomDetail?.room.title || '方案文档';

  const displayMarkdown = useMemo(() => {
    if (showingFinal && latestPack) {
      const raw =
        finalTab === 'prompt'
          ? latestPack.creationPromptMd || latestPack.briefMd
          : latestPack.briefMd || latestPack.creationPromptMd;
      return normalizeDocumentStatusText(raw, latestPack.status);
    }
    if (activeProposal) {
      return activeProposal.contentMd;
    }
    return '';
  }, [showingFinal, latestPack, finalTab, activeProposal]);

  const fullMarkdownText = useMemo(() => {
    if (latestPack) {
      return normalizeDocumentStatusText(latestPack.briefMd, latestPack.status);
    }
    if (activeProposal) {
      return activeProposal.contentMd;
    }
    return '';
  }, [latestPack, activeProposal]);

  const universalPromptText = useMemo(() => {
    if (latestPack) {
      return latestPack.creationPromptMd || latestPack.briefMd;
    }
    if (activeProposal) {
      return `# ${activeProposal.title}\n\n${activeProposal.contentMd}\n\n---\n请根据以上团队讨论形成的方案内容，直接开始下一步创作或执行。`;
    }
    return '';
  }, [latestPack, activeProposal]);

  const mcpSnippetJson = useMemo(() => {
    if (!mcpConfig) return '';
    if (mcpConfig.snippet) return mcpConfig.snippet;
    if (mcpConfig.mcpConfigJson) {
      return JSON.stringify(mcpConfig.mcpConfigJson, null, 2);
    }
    if (mcpConfig.config) {
      return JSON.stringify(mcpConfig.config, null, 2);
    }
    return JSON.stringify(
      {
        mcpServers: {
          'council-studio': {
            url: mcpConfig.mcpUrl || 'http://127.0.0.1:4310/mcp',
          },
        },
      },
      null,
      2,
    );
  }, [mcpConfig]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const enterEditMode = () => {
    if (!latestPack) return;
    setEditTitle(latestPack.title || '');
    setEditBriefMd(latestPack.briefMd || '');
    setEditPromptMd(latestPack.creationPromptMd || '');
    setEditMode(true);
  };

  const handleSaveEdit = async () => {
    if (!latestPack || savingEdit) return;
    const cleanTitle = editTitle.trim();
    if (!cleanTitle) {
      pushToast({ tone: 'warning', title: '方案标题不能为空' });
      return;
    }
    setSavingEdit(true);
    try {
      const updated = await handoffsApi.updateContent(latestPack.id, {
        title: cleanTitle,
        briefMd: editBriefMd,
        creationPromptMd: editPromptMd,
      });
      upsertHandoffPack(updated);
      void refreshHandoffs();
      setEditMode(false);
      pushToast({ tone: 'success', title: '方案修改已保存' });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存修改失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleApproveFinal = async () => {
    if (!latestPack || approving) return;
    setApproving(true);
    try {
      const res = await handoffsApi.approve(latestPack.id, {
        syncWorkspace: Boolean(settings?.autoSyncToWorkspace),
      });
      upsertHandoffPack(res.pack);
      void refreshHandoffs();
      pushToast({
        tone: 'success',
        title: '方案已正式确认定稿',
        description: res.workspacePath
          ? `已同步保存至 ${res.workspacePath}`
          : '可随时复制提示词、下载 Markdown 或导出 ZIP',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '确认定稿失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setApproving(false);
    }
  };

  const handleCopyPrompt = async () => {
    if (!universalPromptText) return;
    const ok = await copyToClipboard(universalPromptText);
    if (ok) {
      markCopied('prompt');
      pushToast({
        tone: 'success',
        title: '通用执行提示词已复制',
        description:
          '可直接粘贴给 Claude、Cursor、Antigravity、ChatGPT 等任意 AI 开始创作',
      });
    }
  };

  const handleCopyFullMarkdown = async () => {
    if (!fullMarkdownText) return;
    const ok = await copyToClipboard(fullMarkdownText);
    if (ok) {
      markCopied('markdown');
      pushToast({
        tone: 'success',
        title: '完整 Markdown 方案已复制',
      });
    }
  };

  const handleDownloadMarkdown = () => {
    if (!displayMarkdown) return;
    const filename = `${sanitizeFileName(displayTitle)}.md`;
    triggerDownloadTextFile(filename, displayMarkdown);
    pushToast({
      tone: 'success',
      title: `已下载 ${filename}`,
    });
  };

  const handleSaveToLocalFolder = async () => {
    if (!latestPack) return;
    setSavingLocal(true);
    try {
      const res = await handoffsApi.approve(latestPack.id, { syncWorkspace: true });
      upsertHandoffPack(res.pack);
      void refreshHandoffs();
      pushToast({
        tone: 'success',
        title: '已保存到本地文件夹',
        description: res.workspacePath || '已导出完整 Markdown 与执行提示词文件',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存到本地失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingLocal(false);
    }
  };

  const handleConvergeNow = async () => {
    if (!roomDetail?.activeRun) return;
    setConverging(true);
    try {
      await roomsApi.convergeRun(roomDetail.room.id, roomDetail.activeRun.id);
      pushToast({
        tone: 'info',
        title: '正在整理最终方案',
        description: '伙伴们会把刚才聊出的要点收敛成一份完整文档',
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '触发整理失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setConverging(false);
    }
  };

  const handleSaveLocalSettings = async () => {
    setSavingSettings(true);
    try {
      await settingsApi.update({
        antigravityWorkspaceDir: localDirInput.trim(),
        autoSyncToWorkspace: autoSaveLocal,
      });
      await refreshSettings();
      pushToast({
        tone: 'success',
        title: '本地同步设置已保存',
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

  const runningNow = isRunActive(roomDetail?.activeRun?.stage);
  const hasAnyContent = Boolean(displayMarkdown || editMode);

  return (
    <DraggableWindow
      id="studio-document-drawer"
      open={open}
      onClose={() => setActiveOverlay('none')}
      persistKey="warm_studio_document_v1"
      defaultPosition="right"
      defaultSize={{ width: 740, height: 650 }}
      minSize={{ width: 520, height: 460 }}
      backdrop="none"
      tone="solid"
      title="方案文档"
      subtitle="支持直接编辑与确认定稿，随时带走交给任何你喜欢的 AI 或工具使用"
      icon={
        <span className="w-7 h-7 rounded-xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center">
          <FileText className="w-3.5 h-3.5" />
        </span>
      }
      bodyClassName="bg-[#FAF7F2] p-0 flex flex-col"
      footer={
        editMode && showingFinal ? (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-[11.5px] text-[#786B61]">
              正在直接编辑方案内容，保存后可随时确认定稿与导出
            </span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => setEditMode(false)}
                className="h-[34px] px-4 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12px] font-medium text-[#5C5047] disabled:opacity-50 cursor-pointer"
              >
                取消编辑
              </button>
              <button
                type="button"
                disabled={savingEdit}
                onClick={() => void handleSaveEdit()}
                className="tactile-btn h-[34px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shadow-xs disabled:opacity-60 cursor-pointer"
              >
                {savingEdit ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>保存修改</span>
              </button>
            </div>
          </div>
        ) : hasAnyContent ? (
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => void handleCopyPrompt()}
                className="tactile-btn h-[34px] px-3.5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
              >
                {copiedKey === 'prompt' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-300" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>
                  {copiedKey === 'prompt' ? '已复制提示词' : '复制通用提示词'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopyFullMarkdown()}
                className="tactile-btn h-[34px] px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12px] font-medium text-[#26201C] inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedKey === 'markdown' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5 text-[#786B61]" />
                )}
                <span>{copiedKey === 'markdown' ? '已复制全文' : '复制 Markdown'}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadMarkdown}
                className="tactile-btn h-[34px] px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12px] font-medium text-[#26201C] inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#786B61]" />
                <span>下载 .md</span>
              </button>

              {latestPack ? (
                <>
                  <a
                    href={handoffsApi.downloadZipUrl(latestPack.id)}
                    download
                    className="tactile-btn h-[34px] px-3 rounded-xl bg-[#FFFDF9] hover:bg-[#F5EFE6] border border-[#26201C]/12 text-[12px] font-medium text-[#26201C] inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <FileArchive className="w-3.5 h-3.5 text-[#786B61]" />
                    <span>ZIP</span>
                  </a>

                  <button
                    type="button"
                    disabled={savingLocal}
                    onClick={() => void handleSaveToLocalFolder()}
                    className="tactile-btn h-[34px] px-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/80 text-[12px] font-medium text-emerald-800 inline-flex items-center gap-1.5 disabled:opacity-60 cursor-pointer"
                  >
                    {savingLocal ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FolderOutput className="w-3.5 h-3.5" />
                    )}
                    <span>保存本地</span>
                  </button>
                </>
              ) : null}
            </div>

            <span className="text-[11px] text-[#A3968C]">
              适用 Claude · Cursor · Antigravity · ChatGPT
            </span>
          </div>
        ) : undefined
      }
    >
      {/* 顶部版本与视角切换条 */}
      {(latestPack || proposals.length > 0) && (
        <div className="shrink-0 px-5 py-2.5 bg-[#FFFDF9] border-b border-[#26201C]/8 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {latestPack ? (
              <button
                type="button"
                onClick={() => setSelectedSource('final')}
                className={`h-[28px] px-3 rounded-full text-[11.5px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer border ${
                  selectedSource === 'final'
                    ? latestPack.status === 'approved'
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300 shadow-2xs'
                      : 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs'
                    : 'bg-[#FAF7F2] text-[#786B61] border-[#26201C]/8 hover:text-[#26201C]'
                }`}
              >
                <Sparkles className="w-3 h-3" />
                <span>
                  {latestPack.status === 'approved' ? '最终定稿' : '方案草稿'} v
                  {latestPack.revision}
                </span>
              </button>
            ) : null}

            {proposals.map((prop) => {
              const key: DocumentSourceKey = `proposal:${prop.version}`;
              const active = selectedSource === key;
              return (
                <button
                  key={prop.version}
                  type="button"
                  onClick={() => {
                    setEditMode(false);
                    setSelectedSource(key);
                  }}
                  className={`h-[28px] px-2.5 rounded-full text-[11.5px] font-medium transition-all cursor-pointer border ${
                    active
                      ? 'bg-amber-50 text-amber-800 border-amber-300 shadow-2xs'
                      : 'bg-[#FAF7F2] text-[#786B61] border-[#26201C]/8 hover:text-[#26201C]'
                  }`}
                >
                  白板草稿 v{prop.version}
                </button>
              );
            })}
          </div>

          {showingFinal && latestPack ? (
            <div className="flex items-center gap-2 flex-wrap">
              {/* 完整方案 / 通用执行提示词 */}
              <div className="inline-flex p-0.5 rounded-xl bg-[#F5EFE6] border border-[#26201C]/8">
                <button
                  type="button"
                  onClick={() => setFinalTab('brief')}
                  className={`h-[26px] px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    finalTab === 'brief'
                      ? 'bg-[#FFFDF9] text-[#26201C] shadow-xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  完整方案
                </button>
                <button
                  type="button"
                  onClick={() => setFinalTab('prompt')}
                  className={`h-[26px] px-2.5 rounded-lg text-[11px] font-semibold transition-all cursor-pointer ${
                    finalTab === 'prompt'
                      ? 'bg-[#FFFDF9] text-[#26201C] shadow-xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  通用执行提示词
                </button>
              </div>

              {/* 草稿态突出「确认定稿」主按钮 */}
              {latestPack.status === 'draft' ? (
                <button
                  type="button"
                  disabled={approving}
                  onClick={() => void handleApproveFinal()}
                  className="tactile-btn h-[28px] px-3 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-semibold inline-flex items-center gap-1 shadow-xs disabled:opacity-60 cursor-pointer"
                >
                  {approving ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>确认定稿</span>
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}

      {/* 文档主体与底部可折叠高级区 */}
      <div
        className={`flex-1 min-h-0 overflow-y-auto px-5 py-4 ${
          editMode && showingFinal ? 'flex flex-col' : 'space-y-4'
        }`}
      >
        {hasAnyContent ? (
          <article
            className={`rounded-2xl bg-[#FFFDF9] border border-[#26201C]/8 px-6 py-5 shadow-[0_4px_18px_rgba(38,32,28,0.04)] ${
              editMode && showingFinal ? 'flex-1 flex flex-col min-h-0' : ''
            }`}
          >
            <header className="pb-3.5 mb-4 border-b border-[#26201C]/8 flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                {editMode ? (
                  <input
                    type="text"
                    value={editTitle}
                    onChange={(e) => setEditTitle(e.target.value)}
                    placeholder="输入方案标题…"
                    className="w-full h-9 px-3 rounded-xl bg-[#FAF7F2] border border-[#D97706]/50 text-[15px] font-bold text-[#26201C] outline-none"
                  />
                ) : (
                  <h2 className="text-[17px] font-bold text-[#26201C] leading-snug">
                    {displayTitle}
                  </h2>
                )}
                <div className="mt-1.5 flex items-center gap-2.5 text-[11.5px] text-[#786B61] flex-wrap">
                  {showingFinal && latestPack ? (
                    <>
                      <span
                        className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${
                          formatPackStatusMeta(latestPack.status).badgeClass
                        }`}
                      >
                        {formatPackStatusMeta(latestPack.status).label}
                      </span>
                      <span>·</span>
                      <span>更新于 {formatRelativeTime(latestPack.updatedAt)}</span>
                      {latestPack.exportedWorkspacePath ? (
                        <>
                          <span>·</span>
                          <span className="font-mono text-[10.5px] truncate max-w-[240px]">
                            已存至 {latestPack.exportedWorkspacePath}
                          </span>
                        </>
                      ) : null}
                    </>
                  ) : activeProposal ? (
                    <>
                      <span className="text-amber-700 font-medium">
                        白板实时演进中
                      </span>
                      {activeProposal.contributors.length > 0 ? (
                        <>
                          <span>·</span>
                          <span>参与：{activeProposal.contributors.join('、')}</span>
                        </>
                      ) : null}
                      <span>·</span>
                      <span>{formatRelativeTime(activeProposal.createdAt)}</span>
                    </>
                  ) : null}
                </div>
              </div>

              {/* 正文区右上：阅读 / 直接编辑 切换按钮 */}
              {showingFinal && latestPack ? (
                <div className="inline-flex items-center p-0.5 rounded-full bg-[#F5EFE6] border border-[#26201C]/8 shrink-0">
                  <button
                    type="button"
                    onClick={() => setEditMode(false)}
                    className={`h-[26px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer ${
                      !editMode
                        ? 'bg-white text-[#26201C] shadow-2xs'
                        : 'text-[#786B61] hover:text-[#26201C]'
                    }`}
                  >
                    <Eye className="w-3 h-3" />
                    <span>阅读</span>
                  </button>
                  <button
                    type="button"
                    onClick={enterEditMode}
                    className={`h-[26px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer ${
                      editMode
                        ? 'bg-white text-[#D97706] shadow-2xs'
                        : 'text-[#786B61] hover:text-[#26201C]'
                    }`}
                  >
                    <Pencil className="w-3 h-3" />
                    <span>直接编辑</span>
                  </button>
                </div>
              ) : null}
            </header>

            {activeProposal && !editMode && activeProposal.changelog.length > 0 ? (
              <div className="mb-4 flex items-center gap-1.5 flex-wrap">
                {activeProposal.changelog.slice(0, 3).map((item, i) => (
                  <span
                    key={i}
                    className="text-[11px] px-2 py-0.5 rounded-full bg-[#FAF7F2] border border-[#26201C]/8 text-[#574D46]"
                  >
                    {item}
                  </span>
                ))}
              </div>
            ) : null}

            {editMode && showingFinal ? (
              <div className="flex-1 min-h-0 flex flex-col gap-2.5">
                <div className="text-[11px] text-[#786B61] shrink-0">
                  正在直接编辑：
                  <strong className="text-[#26201C]">
                    {finalTab === 'prompt' ? '通用执行提示词' : '完整方案正文'}
                  </strong>
                  （支持切换上方 Tab 一并修改，点底部「保存修改」一次落盘）
                </div>
                <textarea
                  value={finalTab === 'prompt' ? editPromptMd : editBriefMd}
                  onChange={(e) => {
                    if (finalTab === 'prompt') setEditPromptMd(e.target.value);
                    else setEditBriefMd(e.target.value);
                  }}
                  className="flex-1 min-h-[320px] w-full p-3.5 rounded-2xl bg-[#FAF7F2] border border-[#26201C]/12 focus:border-[#D97706] text-[12.5px] leading-relaxed font-mono text-[#26201C] outline-none resize-none"
                />
              </div>
            ) : (
              <MarkdownView
                content={displayMarkdown}
                className="text-[13.5px] leading-[1.75] text-[#26201C]"
              />
            )}
          </article>
        ) : (
          <div className="rounded-2xl bg-[#FFFDF9] border border-dashed border-[#26201C]/15 px-6 py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center mx-auto mb-3">
              <FileText className="w-5 h-5" />
            </div>
            <h3 className="text-[15px] font-bold text-[#26201C]">
              工作室白板还空着呢
            </h3>
            <p className="text-[12.5px] text-[#786B61] max-w-[380px] mx-auto mt-1.5 leading-relaxed">
              {runningNow
                ? '伙伴们正在讨论，很快就会把要点汇总成一份清晰可带走的方案文档。'
                : '在底部输入一个想法开聊，团队敲定的方案就会实时汇总在这里～'}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              {runningNow && roomDetail?.activeRun ? (
                <button
                  type="button"
                  disabled={converging}
                  onClick={() => void handleConvergeNow()}
                  className="tactile-btn h-[34px] px-4 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {converging ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Wand2 className="w-3.5 h-3.5" />
                  )}
                  <span>立即整理当前讨论为方案</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setActiveOverlay('none')}
                  className="tactile-btn h-[34px] px-4 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[12px] font-semibold cursor-pointer"
                >
                  回到工作室发起话题
                </button>
              )}
            </div>
          </div>
        )}

        {/* 底部默认折叠的高级手风琴：外部 Agent 自动连接 (MCP)（编辑态暂隐聚焦写作） */}
        {!(editMode && showingFinal) ? (
        <section className="rounded-2xl bg-[#FFFDF9] border border-[#26201C]/8 overflow-hidden">
          <button
            type="button"
            onClick={() => setMcpExpanded((v) => !v)}
            className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#FAF7F2] transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Plug className="w-3.5 h-3.5 text-[#786B61] shrink-0" />
              <span className="text-[12px] font-semibold text-[#26201C]">
                高级：外部 Agent 自动连接 (MCP) 与本地保存目录
              </span>
            </div>
            {mcpExpanded ? (
              <ChevronDown className="w-4 h-4 text-[#786B61] shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-[#786B61] shrink-0" />
            )}
          </button>

          {mcpExpanded ? (
            <div className="px-4 pb-4 pt-1 border-t border-[#26201C]/7 space-y-3.5">
              {/* 本地保存目录设置 */}
              <div className="space-y-2">
                <label className="block text-[11.5px] font-medium text-[#574D46]">
                  本地同步文件夹路径（点击“保存本地”时写入此目录）
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={localDirInput}
                    onChange={(e) => setLocalDirInput(e.target.value)}
                    placeholder="例如：D:\MyWorkspace\council-docs"
                    className="flex-1 min-w-0 h-[34px] px-3 rounded-xl bg-[#FAF7F2] border border-[#26201C]/12 text-[12px] font-mono text-[#26201C] focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleSaveLocalSettings()}
                    className="h-[34px] px-3.5 rounded-xl bg-[#26201C] hover:bg-amber-700 text-white text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer shrink-0"
                  >
                    {savingSettings ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : null}
                    <span>保存目录</span>
                  </button>
                </div>
                <LiquidSwitch
                  checked={autoSaveLocal}
                  onChange={(checked) => setAutoSaveLocal(checked)}
                  label="定稿后自动写入本地文件夹"
                  description="方便其他 IDE 或本地脚本直接读取最新方案"
                />
              </div>

              {/* 暗色代码块：标准 MCP 接入配置 */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11.5px] font-medium text-[#574D46] inline-flex items-center gap-1.5">
                    <Terminal className="w-3.5 h-3.5" />
                    <span>标准 MCP Server 配置（兼容支持 MCP 的任意客户端）</span>
                  </span>
                  {mcpSnippetJson ? (
                    <button
                      type="button"
                      onClick={() => {
                        void copyToClipboard(mcpSnippetJson).then((ok) => {
                          if (ok) {
                            markCopied('mcp');
                            pushToast({
                              tone: 'success',
                              title: 'MCP 配置 JSON 已复制',
                            });
                          }
                        });
                      }}
                      className="text-[11px] font-medium text-amber-700 hover:text-amber-800 inline-flex items-center gap-1 cursor-pointer"
                    >
                      {copiedKey === 'mcp' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      <span>{copiedKey === 'mcp' ? '已复制' : '复制配置'}</span>
                    </button>
                  ) : null}
                </div>

                <div className="rounded-xl bg-[#090B10] border border-slate-800/80 p-3.5 overflow-x-auto">
                  {loadingMcp ? (
                    <div className="flex items-center gap-2 text-[11.5px] text-slate-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>正在读取本地 MCP 地址…</span>
                    </div>
                  ) : (
                    <pre className="text-[11.5px] leading-relaxed font-mono text-slate-200 whitespace-pre">
                      {mcpSnippetJson || '{\n  "url": "http://127.0.0.1:4310/mcp"\n}'}
                    </pre>
                  )}
                </div>
              </div>
            </div>
          ) : null}
        </section>
        ) : null}
      </div>
    </DraggableWindow>
  );
}
