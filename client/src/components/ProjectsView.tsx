import { useEffect, useMemo, useState } from 'react';
import {
  FolderKanban,
  Plus,
  Search,
  FileText,
  Upload,
  Trash2,
  ArrowLeft,
  MessageSquare,
  Sparkles,
  Pencil,
  Loader2,
  Check,
  Package,
} from 'lucide-react';
import {
  PRESET_META,
  type HandoffPackDTO,
  type OrchestrationMode,
  type PresetType,
  type ProjectDTO,
  type ReferenceDoc,
  type RoomDTO,
} from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';
import { projectsApi, roomsApi } from '../lib/api';
import { formatRelativeTime, isPartnerPmRole } from '../lib/format';
import { ModalDrawer } from './ui/ModalDrawer';
import { LiquidSwitch, OpticalSelect } from './ui/OpticalControls';
import { ConfirmDialog } from './windowing';
import { CharacterAvatarBadge, resolveCharacterAppearance } from './office';

const MODE_LABELS: Record<OrchestrationMode, string> = {
  partner_roundtable: '合伙人圆桌',
  delegated_council: '自主分工',
  parallel_brainstorm: '并行发散',
};

const HANDOFF_STATUS_LABELS: Record<string, string> = {
  approved: '已定稿',
  superseded: '已替代',
  draft: '草稿',
};

interface DraftDoc {
  localId: string;
  title: string;
  content: string;
}

export function ProjectsView() {
  const projects = useStudioStore((s) => s.projects);
  const roles = useStudioStore((s) => s.roles);
  const settings = useStudioStore((s) => s.settings);
  const activeProjectId = useStudioStore((s) => s.activeProjectId);
  const setActiveProjectId = useStudioStore((s) => s.setActiveProjectId);
  const refreshProjects = useStudioStore((s) => s.refreshProjects);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const openRoom = useStudioStore((s) => s.openRoom);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [query, setQuery] = useState('');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectDTO | null>(null);

  // 项目表单
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [outputPreset, setOutputPreset] = useState<PresetType>('generic_brief');
  const [constraintsText, setConstraintsText] = useState('');
  const [draftDocs, setDraftDocs] = useState<DraftDoc[]>([]);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocContent, setNewDocContent] = useState('');
  const [saving, setSaving] = useState(false);

  // 项目详情数据
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailData, setDetailData] = useState<{
    project: ProjectDTO;
    rooms: RoomDTO[];
    handoffPacks: HandoffPackDTO[];
  } | null>(null);

  // 项目内新建讨论抽屉
  const [newRoomOpen, setNewRoomOpen] = useState(false);
  const [roomPrompt, setRoomPrompt] = useState('');
  const [roomMode, setRoomMode] = useState<OrchestrationMode>('partner_roundtable');
  const [roomRoleIds, setRoomRoleIds] = useState<string[]>([]);
  const [roomRequireGate, setRoomRequireGate] = useState(true);
  const [roomRoundtableRounds, setRoomRoundtableRounds] = useState(2);
  const [roomPauseBetweenRounds, setRoomPauseBetweenRounds] = useState(false);
  const [launchingRoom, setLaunchingRoom] = useState(false);
  const [deletingProject, setDeletingProject] = useState<ProjectDTO | null>(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  useEffect(() => {
    if (!activeProjectId) {
      setDetailData(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    projectsApi
      .get(activeProjectId)
      .then((res) => {
        if (cancelled) return;
        setDetailData({
          project: res.project,
          rooms: res.rooms ?? [],
          handoffPacks: res.handoffPacks ?? [],
        });
      })
      .catch((err) => {
        if (cancelled) return;
        pushToast({
          tone: 'error',
          title: '加载项目详情失败',
          description: err instanceof Error ? err.message : undefined,
        });
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeProjectId, pushToast]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) || p.goal.toLowerCase().includes(q),
    );
  }, [projects, query]);

  const openCreateDrawer = () => {
    setEditingProject(null);
    setTitle('');
    setGoal('');
    setOutputPreset('generic_brief');
    setConstraintsText('');
    setDraftDocs([]);
    setNewDocTitle('');
    setNewDocContent('');
    setDrawerOpen(true);
  };

  const openEditDrawer = (p: ProjectDTO) => {
    setEditingProject(p);
    setTitle(p.title);
    setGoal(p.goal);
    setOutputPreset(p.outputPreset);
    setConstraintsText(p.constraints.join('\n'));
    setDraftDocs(
      p.referenceDocs.map((d) => ({
        localId: d.refId,
        title: d.title,
        content: d.content,
      })),
    );
    setNewDocTitle('');
    setNewDocContent('');
    setDrawerOpen(true);
  };

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const loaded: DraftDoc[] = [];
    for (const file of Array.from(files)) {
      if (file.size > 200 * 1024) {
        pushToast({
          tone: 'warning',
          title: `跳过过大文件：${file.name}`,
          description: '单个文本背景资料上限为 200KB（与后端校验一致）',
        });
        continue;
      }
      const text = await file.text();
      loaded.push({
        localId: `file_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: file.name,
        content: text,
      });
    }
    if (loaded.length > 0) {
      setDraftDocs((prev) => [...prev, ...loaded]);
      pushToast({ tone: 'success', title: `已导入 ${loaded.length} 份背景资料` });
    }
  };

  const handleAddManualDoc = () => {
    if (!newDocTitle.trim() || !newDocContent.trim()) {
      pushToast({ tone: 'warning', title: '请填写资料标题与内容' });
      return;
    }
    setDraftDocs((prev) => [
      ...prev,
      {
        localId: `doc_${Date.now()}`,
        title: newDocTitle.trim(),
        content: newDocContent.trim(),
      },
    ]);
    setNewDocTitle('');
    setNewDocContent('');
  };

  const handleSaveProject = async () => {
    if (!title.trim()) {
      pushToast({ tone: 'warning', title: '请填写项目名称' });
      return;
    }
    const constraints = constraintsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    setSaving(true);
    try {
      if (editingProject) {
        const refDocs: ReferenceDoc[] = draftDocs.map((d, idx) => ({
          refId: d.localId.startsWith('ref_') ? d.localId : `ref_${idx + 1}_${Date.now()}`,
          title: d.title,
          content: d.content,
          sourceType: 'user_upload',
          credibility: 'high',
          sizeBytes: new Blob([d.content]).size,
          createdAt: new Date().toISOString(),
        }));
        const updated = await projectsApi.update(editingProject.id, {
          title: title.trim(),
          goal: goal.trim(),
          outputPreset,
          constraints,
          referenceDocs: refDocs,
        });
        if (detailData && detailData.project.id === updated.id) {
          setDetailData({ ...detailData, project: updated });
        }
        pushToast({ tone: 'success', title: '项目已更新' });
      } else {
        const created = await projectsApi.create({
          title: title.trim(),
          goal: goal.trim(),
          outputPreset,
          constraints,
          referenceDocs: draftDocs.map((d) => ({
            title: d.title,
            content: d.content,
            sourceType: 'user_upload',
            credibility: 'high',
          })),
        });
        setActiveProjectId(created.id);
        pushToast({ tone: 'success', title: `已创建项目「${created.title}」` });
      }
      setDrawerOpen(false);
      await refreshProjects();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存项目失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProject = (p: ProjectDTO) => {
    setDeletingProject(p);
  };

  const confirmDeleteProject = async () => {
    if (!deletingProject) return;
    setDeletingBusy(true);
    try {
      await projectsApi.remove(deletingProject.id);
      if (activeProjectId === deletingProject.id) setActiveProjectId(null);
      setDeletingProject(null);
      await refreshProjects();
      pushToast({ tone: 'info', title: `已删除项目「${deletingProject.title}」` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除项目失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  const openStartRoomDrawer = () => {
    setRoomPrompt('');
    setRoomMode('partner_roundtable');
    const partners = roles.filter((r) => isPartnerPmRole(r));
    setRoomRoleIds(
      partners.length >= 2
        ? partners.slice(0, 4).map((r) => r.id)
        : roles.slice(0, 4).map((r) => r.id),
    );
    setRoomRequireGate(settings?.defaultRequirePlanApproval ?? true);
    setRoomRoundtableRounds(2);
    setRoomPauseBetweenRounds(false);
    setNewRoomOpen(true);
  };

  const handleCreateProjectRoom = async () => {
    if (!detailData) return;
    const text = roomPrompt.trim();
    if (!text) {
      pushToast({ tone: 'warning', title: '请输入本场讨论的具体议题' });
      return;
    }
    if (roomRoleIds.length === 0) {
      pushToast({ tone: 'warning', title: '请至少选择 1 位参会角色' });
      return;
    }
    setLaunchingRoom(true);
    try {
      const selected = roles.filter((r) => roomRoleIds.includes(r.id));
      const mod = selected.find((r) => r.roleType === 'moderator') ?? selected[0];
      const synth =
        selected.find((r) => r.roleType === 'synthesizer') ??
        selected[selected.length - 1];

      const res = await roomsApi.create({
        projectId: detailData.project.id,
        title: text.length > 32 ? `${text.slice(0, 32)}…` : text,
        orchestrationMode: roomMode,
        roleIds: roomRoleIds,
        moderatorRoleId: mod?.id ?? null,
        synthesizerRoleId: synth?.id ?? null,
        config: {
          outputPreset: detailData.project.outputPreset,
          requirePlanApproval: roomRequireGate,
          roundtableRounds: roomRoundtableRounds,
          pauseBetweenRounds: roomPauseBetweenRounds,
          maxDebateRounds: settings?.defaultMaxDebateRounds ?? 1,
          maxBudgetUsd: settings?.defaultMaxBudgetUsd ?? 1.5,
        },
        initialPrompt: text,
      });
      setNewRoomOpen(false);
      void refreshRooms();
      await openRoom(res.room.id);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '开启项目讨论失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setLaunchingRoom(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto bg-[#F7F8FB]">
      <div className="max-w-6xl mx-auto px-6 py-7 space-y-6">
        {/* === 视图 A：项目详情页 === */}
        {activeProjectId ? (
          detailLoading && !detailData ? (
            <div className="py-20 flex items-center justify-center gap-2 text-slate-500 text-xs">
              <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
              正在加载项目空间...
            </div>
          ) : detailData ? (
            <div className="space-y-6 animate-subtle-in">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setActiveProjectId(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-slate-900"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  返回全部项目
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openEditDrawer(detailData.project)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-900/10 text-xs font-medium text-slate-700"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    编辑项目设定与资料
                  </button>
                  <button
                    type="button"
                    onClick={openStartRoomDrawer}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shadow-xs"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    基于此项目开启新讨论
                  </button>
                </div>
              </div>

              {/* 项目核心概览卡 */}
              <div className="surface-card rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <span className="inline-block px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 text-[10.5px] font-medium mb-2">
                      {PRESET_META[detailData.project.outputPreset]?.label ??
                        detailData.project.outputPreset}
                    </span>
                    <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                      {detailData.project.title}
                    </h1>
                    {detailData.project.goal ? (
                      <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">
                        {detailData.project.goal}
                      </p>
                    ) : null}
                  </div>
                </div>

                {detailData.project.constraints.length > 0 ? (
                  <div className="pt-2 border-t border-slate-100">
                    <div className="text-[11px] font-semibold text-slate-500 mb-2">
                      硬性约束与禁区（将自动注入每次讨论上下文）
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {detailData.project.constraints.map((c, idx) => (
                        <span
                          key={idx}
                          className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-xs"
                        >
                          {c}
                        </span>
                      ))}
                    </div>
                  </div>
                ) : null}

                {detailData.project.referenceDocs.length > 0 ? (
                  <div className="pt-2 border-t border-slate-100 space-y-2">
                    <div className="text-[11px] font-semibold text-slate-500">
                      共享背景资料 ({detailData.project.referenceDocs.length})
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                      {detailData.project.referenceDocs.map((doc) => (
                        <div
                          key={doc.refId}
                          className="rounded-xl bg-[#FAFBFD] border border-slate-900/8 p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-800 truncate flex items-center gap-1.5">
                              <FileText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                              {doc.title}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 shrink-0">
                              {(doc.sizeBytes / 1024).toFixed(1)} KB
                            </span>
                          </div>
                          <p className="text-[11.5px] text-slate-500 line-clamp-2 mt-1 leading-5">
                            {doc.content}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              {/* 双列：项目讨论室 & 项目已定稿交付包 */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                <div className="surface-card-subtle rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                      <MessageSquare className="w-4 h-4 text-blue-600" />
                      关联讨论室 ({detailData.rooms.length})
                    </h2>
                  </div>
                  {detailData.rooms.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      暂无讨论记录，点击右上角「基于此项目开启新讨论」
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {detailData.rooms.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => void openRoom(r.id)}
                          className="w-full text-left rounded-xl px-3.5 py-3 bg-[#FAFBFD] hover:bg-blue-50/50 border border-slate-900/8 hover:border-blue-300/70 transition-all flex items-center justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-slate-900 truncate">
                              {r.title}
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                              <span>{MODE_LABELS[r.orchestrationMode] ?? r.orchestrationMode}</span>
                              <span>·</span>
                              <span className="font-mono">{formatRelativeTime(r.updatedAt)}</span>
                            </div>
                          </div>
                          <span className="text-[11px] font-medium text-blue-600 shrink-0">
                            进入 →
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="surface-card-subtle rounded-2xl p-5 space-y-3">
                  <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Package className="w-4 h-4 text-emerald-600" />
                    沉淀的 Antigravity 交付包 ({detailData.handoffPacks.length})
                  </h2>
                  {detailData.handoffPacks.length === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      讨论室完成终审收敛后，方案包将自动归档在此处
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {detailData.handoffPacks.map((pack) => (
                        <button
                          key={pack.id}
                          type="button"
                          onClick={() => void openRoom(pack.roomId)}
                          className="w-full text-left rounded-xl px-3.5 py-3 bg-[#FAFBFD] hover:bg-emerald-50/40 border border-slate-900/8 hover:border-emerald-300/70 transition-all"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-900 truncate">
                              {pack.title}
                            </span>
                            <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 shrink-0">
                              v{pack.revision} · {HANDOFF_STATUS_LABELS[pack.status] ?? pack.status}
                            </span>
                          </div>
                          {pack.exportedWorkspacePath ? (
                            <div className="text-[10.5px] font-mono text-emerald-700 truncate mt-1">
                              {pack.exportedWorkspacePath}
                            </div>
                          ) : null}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : null
        ) : (
          /* === 视图 B：项目卡片墙 === */
          <>
            <header className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="text-xl font-semibold text-slate-900 tracking-tight flex items-center gap-2">
                  <FolderKanban className="w-5 h-5 text-blue-600" />
                  <span>项目空间</span>
                  <span className="text-sm font-mono font-normal text-slate-400">
                    Projects
                  </span>
                </h1>
                <p className="text-xs text-slate-500 mt-1">
                  为系列内容或长期复杂决策建立持久上下文：共享背景资料、硬性约束与多轮方案沉淀。
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="搜索项目..."
                    className="pl-8 pr-3 py-1.5 rounded-xl bg-white border border-slate-900/10 text-xs text-slate-800 outline-none focus:border-blue-500 w-48"
                  />
                </div>
                <button
                  type="button"
                  onClick={openCreateDrawer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0F172A] hover:bg-blue-600 text-white text-xs font-semibold shadow-xs transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  新建项目
                </button>
              </div>
            </header>

            {filteredProjects.length === 0 ? (
              <div className="surface-card rounded-2xl p-12 text-center space-y-3">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
                  <FolderKanban className="w-6 h-6" />
                </div>
                <div className="text-sm font-semibold text-slate-800">
                  {projects.length === 0 ? '还没有创建项目' : '未找到匹配的项目'}
                </div>
                <p className="text-xs text-slate-500 max-w-md mx-auto leading-5">
                  你可以直接新建项目并投喂背景文档，或在「快速议事」聊完后一键升格为正式项目。
                </p>
                <button
                  type="button"
                  onClick={openCreateDrawer}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  创建第一个项目
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredProjects.map((p) => (
                  <div
                    key={p.id}
                    className="surface-card rounded-2xl p-5 flex flex-col justify-between gap-4 hover:border-blue-300/80 transition-all group"
                  >
                    <div
                      className="cursor-pointer space-y-2"
                      onClick={() => setActiveProjectId(p.id)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 text-[10.5px] font-medium">
                          {PRESET_META[p.outputPreset]?.label ?? p.outputPreset}
                        </span>
                        <span className="text-[10.5px] font-mono text-slate-400">
                          {formatRelativeTime(p.updatedAt)}
                        </span>
                      </div>
                      <h3 className="text-[15px] font-semibold text-slate-900 group-hover:text-blue-700 transition-colors line-clamp-1">
                        {p.title}
                      </h3>
                      <p className="text-xs text-slate-500 line-clamp-2 leading-5 min-h-[2.5rem]">
                        {p.goal || '未填写项目目标描述'}
                      </p>
                    </div>

                    <div className="pt-3 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                      <div className="flex items-center gap-3 font-mono tabular-nums">
                        <span>{p.referenceDocs.length} 资料</span>
                        <span>{p.constraints.length} 约束</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEditDrawer(p)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100"
                          title="编辑"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteProject(p)}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                          title="删除"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setActiveProjectId(p.id)}
                          className="ml-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-blue-600 text-slate-700 hover:text-white font-medium transition-colors"
                        >
                          打开
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {/* 新建 / 编辑项目抽屉 */}
      <ModalDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={editingProject ? '编辑项目设定' : '新建决策项目 · New Project'}
        subtitle="配置共享目标、约束与背景文档，所有角色将基于同一份项目黑板协同思考"
        widthClass="max-w-xl"
        footer={
          <>
            <button
              type="button"
              onClick={() => setDrawerOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProject()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              {editingProject ? '保存更改' : '创建项目'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              项目名称 *
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如：Q2 AI 效率工具系列专栏策划"
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              核心决策目标
            </label>
            <textarea
              rows={3}
              value={goal}
              onChange={(e) => setGoal(e.target.value)}
              placeholder="描述面向的受众、预期结果、调性定位..."
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3.5 py-2 text-sm text-slate-900 outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              默认下游交付体裁（面向 Antigravity）
            </label>
            <OpticalSelect<PresetType>
              value={outputPreset}
              onChange={setOutputPreset}
              className="w-full"
              ariaLabel="默认下游交付体裁"
              options={(Object.keys(PRESET_META) as PresetType[]).map((key) => ({
                value: key,
                label: PRESET_META[key].label,
                description: PRESET_META[key].description,
              }))}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              硬性约束 / 禁区（每行一条）
            </label>
            <textarea
              rows={3}
              value={constraintsText}
              onChange={(e) => setConstraintsText(e.target.value)}
              placeholder={'禁止贩卖焦虑和夸张标题党\n单篇字数控制在 2500~3500 字\n必须包含可复现的实操步骤'}
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3.5 py-2 text-xs text-slate-900 outline-none focus:border-blue-500 leading-5"
            />
          </div>

          {/* 背景资料上传 / 粘贴 */}
          <div className="space-y-2.5 pt-2 border-t border-slate-200/80">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-slate-700">
                共享背景资料（支持上传 `.md` / `.txt` 或直接粘贴）
              </label>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-[11px] font-medium cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                <span>选择文件</span>
                <input
                  type="file"
                  accept=".md,.txt,.json,.csv"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleFileUpload(e.target.files)}
                />
              </label>
            </div>

            {draftDocs.length > 0 ? (
              <div className="space-y-1.5">
                {draftDocs.map((d) => (
                  <div
                    key={d.localId}
                    className="rounded-xl bg-white border border-slate-900/10 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-slate-800 truncate">
                        {d.title}
                      </div>
                      <div className="text-[10.5px] text-slate-400 truncate">
                        {d.content.slice(0, 80)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftDocs((prev) =>
                          prev.filter((item) => item.localId !== d.localId),
                        )
                      }
                      className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="rounded-xl bg-white border border-slate-900/10 p-3 space-y-2">
              <input
                type="text"
                value={newDocTitle}
                onChange={(e) => setNewDocTitle(e.target.value)}
                placeholder="手动粘贴资料标题（如：竞品调研笔记）"
                className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
              <textarea
                rows={2}
                value={newDocContent}
                onChange={(e) => setNewDocContent(e.target.value)}
                placeholder="粘贴正文摘录、数据事实或参考大纲..."
                className="w-full rounded-lg bg-[#F8FAFC] border border-slate-200 px-2.5 py-1.5 text-xs outline-none focus:border-blue-500"
              />
              <button
                type="button"
                onClick={handleAddManualDoc}
                className="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium"
              >
                + 加入资料列表
              </button>
            </div>
          </div>
        </div>
      </ModalDrawer>

      {/* 项目内发起新讨论抽屉 */}
      <ModalDrawer
        open={newRoomOpen}
        onClose={() => setNewRoomOpen(false)}
        title="基于项目开启新讨论"
        subtitle={detailData ? `将自动携带「${detailData.project.title}」的目标、约束与背景资料` : undefined}
        widthClass="max-w-lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setNewRoomOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-600 hover:bg-slate-100"
            >
              取消
            </button>
            <button
              type="button"
              disabled={launchingRoom}
              onClick={() => void handleCreateProjectRoom()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {launchingRoom ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              启动讨论室
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              本场讨论议题 *
            </label>
            <textarea
              rows={3}
              value={roomPrompt}
              onChange={(e) => setRoomPrompt(e.target.value)}
              placeholder="例如：针对第一期内容，请大家确定差异化选题角度与详细章节提纲..."
              className="w-full rounded-xl bg-white border border-slate-900/12 px-3 py-2 text-sm outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1.5">
              选择参会角色
            </label>
            <div className="grid grid-cols-1 gap-2">
              {roles.map((r) => {
                const checked = roomRoleIds.includes(r.id);
                const appearance = resolveCharacterAppearance(
                  r.id,
                  r.avatar,
                  r.roleType,
                );
                return (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() =>
                      setRoomRoleIds((prev) =>
                        prev.includes(r.id)
                          ? prev.filter((id) => id !== r.id)
                          : [...prev, r.id],
                      )
                    }
                    className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left transition-all ${
                      checked
                        ? 'bg-white border-blue-500 ring-2 ring-blue-500/10'
                        : 'bg-white/60 border-slate-200 opacity-75'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`w-[18px] h-[18px] rounded-[5px] flex items-center justify-center border shrink-0 ${
                          checked
                            ? 'bg-blue-600 border-blue-600'
                            : 'bg-white border-slate-300'
                        }`}
                      >
                        {checked ? (
                          <Check className="w-3 h-3 text-white" strokeWidth={3} />
                        ) : null}
                      </span>
                      <CharacterAvatarBadge
                        appearance={appearance}
                        size={26}
                        ringColor={checked ? appearance.accentColor : undefined}
                        className="shrink-0"
                      />
                      <span className="text-xs font-semibold text-slate-800 truncate">
                        {r.name}
                      </span>
                    </div>
                    <span className="text-[10.5px] font-mono text-slate-400 truncate max-w-[140px]">
                      {r.defaultProvider?.modelName ?? '默认引擎'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <OpticalSelect<OrchestrationMode>
              value={roomMode}
              onChange={setRoomMode}
              ariaLabel="讨论编排模式"
              options={[
                { value: 'partner_roundtable', label: '顶尖合伙人圆桌', badge: '推荐', description: '平级围桌共创 v1→vN 演进' },
                { value: 'delegated_council', label: '自主分工', description: '主持人拆解分工并行执行' },
                { value: 'parallel_brainstorm', label: '并行发散', description: '多角色独立盲发快速碰撞' },
              ]}
            />

            {roomMode === 'partner_roundtable' ? (
              <div className="flex flex-wrap items-center gap-2">
                <OpticalSelect<'1' | '2' | '3'>
                  value={String(roomRoundtableRounds) as '1' | '2' | '3'}
                  onChange={(v) => setRoomRoundtableRounds(Number(v))}
                  ariaLabel="圆桌轮数"
                  options={[
                    { value: '1', label: '1 轮快推' },
                    { value: '2', label: '2 轮演进', badge: '推荐' },
                    { value: '3', label: '3 轮深磨' },
                  ]}
                />
                <LiquidSwitch
                  checked={roomPauseBetweenRounds}
                  onChange={setRoomPauseBetweenRounds}
                  label="轮间暂停等我插话"
                />
              </div>
            ) : (
              <LiquidSwitch
                checked={roomRequireGate}
                onChange={setRoomRequireGate}
                label="先审分工再执行"
              />
            )}
          </div>
        </div>
      </ModalDrawer>

      <ConfirmDialog
        open={deletingProject !== null}
        title={deletingProject ? `删除项目「${deletingProject.title}」？` : '确认删除项目？'}
        description="删除后将移除项目空间归档，不会删除已经同步至本地工作区的 Antigravity 交付文件。"
        confirmLabel="确认删除"
        cancelLabel="取消"
        danger
        busy={deletingBusy}
        onConfirm={confirmDeleteProject}
        onCancel={() => setDeletingProject(null)}
      />
    </div>
  );
}
