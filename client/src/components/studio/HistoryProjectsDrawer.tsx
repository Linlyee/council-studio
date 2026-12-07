import { useEffect, useMemo, useState } from 'react';
import {
  ChevronRight,
  FileText,
  FolderKanban,
  FolderPlus,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { PRESET_META, type PresetType, type ProjectDTO, type RoomDTO } from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { projectsApi, roomsApi } from '../../lib/api';
import { formatRelativeTime } from '../../lib/format';
import { OpticalSelect } from '../ui/OpticalControls';
import { ConfirmDialog, DraggableWindow } from '../windowing';

interface DraftRefDoc {
  localId: string;
  title: string;
  content: string;
}

/**
 * 左侧滑出的温暖「话题与项目」抽屉：
 * - 顶部醒目「+ 开启新话题」，一键回到 100% 满屏纯净 3D 活工作室
 * - 分区展示「最近话题」与「我的项目」（支持新建/管理项目背景资料、归档话题、安全删除）
 */
export function HistoryProjectsDrawer() {
  const open = useStudioStore((s) => s.activeOverlay === 'history');
  const rooms = useStudioStore((s) => s.rooms);
  const projects = useStudioStore((s) => s.projects);
  const roles = useStudioStore((s) => s.roles);
  const activeRoomId = useStudioStore((s) => s.activeRoomId);
  const draftSelectedRoleIds = useStudioStore((s) => s.draftSelectedRoleIds);

  const setActiveOverlay = useStudioStore((s) => s.setActiveOverlay);
  const enterNewTopicMode = useStudioStore((s) => s.enterNewTopicMode);
  const openRoom = useStudioStore((s) => s.openRoom);
  const deleteRoom = useStudioStore((s) => s.deleteRoom);
  const refreshProjects = useStudioStore((s) => s.refreshProjects);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [section, setSection] = useState<'topics' | 'projects'>('topics');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedProjectId, setExpandedProjectId] = useState<string | null>(null);

  // 删除确认弹窗状态（零 window.confirm）
  const [deletingTarget, setDeletingTarget] = useState<
    { kind: 'room'; item: RoomDTO } | { kind: 'project'; item: ProjectDTO } | null
  >(null);
  const [deletingBusy, setDeletingBusy] = useState(false);

  // 新建 / 编辑项目可拖拽弹窗
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectDTO | null>(null);
  const [projTitle, setProjTitle] = useState('');
  const [projGoal, setProjGoal] = useState('');
  const [projPreset, setProjPreset] = useState<PresetType>('generic_brief');
  const [projConstraints, setProjConstraints] = useState('');
  const [projDocs, setProjDocs] = useState<DraftRefDoc[]>([]);
  const [savingProject, setSavingProject] = useState(false);

  // 基于某项目快速发起新话题
  const [startingProjId, setStartingProjId] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !projectModalOpen && !deletingTarget) {
        setActiveOverlay('none');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, projectModalOpen, deletingTarget, setActiveOverlay]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredRooms = useMemo(() => {
    if (!normalizedQuery) return rooms;
    return rooms.filter((r) => {
      const projTitle = r.projectId ? projectMap.get(r.projectId)?.title ?? '' : '';
      return (
        (r.title || '').toLowerCase().includes(normalizedQuery) ||
        projTitle.toLowerCase().includes(normalizedQuery)
      );
    });
  }, [rooms, projectMap, normalizedQuery]);

  const filteredProjects = useMemo(() => {
    if (!normalizedQuery) return projects;
    return projects.filter((p) => {
      const docHit = p.referenceDocs.some((d) =>
        d.title.toLowerCase().includes(normalizedQuery),
      );
      return (
        p.title.toLowerCase().includes(normalizedQuery) ||
        (p.goal || '').toLowerCase().includes(normalizedQuery) ||
        docHit
      );
    });
  }, [projects, normalizedQuery]);

  const openNewProjectModal = () => {
    setEditingProject(null);
    setProjTitle('');
    setProjGoal('');
    setProjPreset('generic_brief');
    setProjConstraints('');
    setProjDocs([]);
    setProjectModalOpen(true);
  };

  const openEditProjectModal = (p: ProjectDTO) => {
    setEditingProject(p);
    setProjTitle(p.title);
    setProjGoal(p.goal);
    setProjPreset(p.outputPreset);
    setProjConstraints(p.constraints.join('\n'));
    setProjDocs(
      p.referenceDocs.map((d) => ({
        localId: d.refId,
        title: d.title,
        content: d.content,
      })),
    );
    setProjectModalOpen(true);
  };

  const handleUploadFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const added: DraftRefDoc[] = [];
    for (const file of Array.from(files)) {
      const content = await file.text();
      added.push({
        localId: `doc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        title: file.name,
        content: content.slice(0, 24000),
      });
    }
    setProjDocs((prev) => [...prev, ...added]);
  };

  const handleSaveProject = async () => {
    if (!projTitle.trim()) {
      pushToast({ tone: 'warning', title: '请先给项目起个名字' });
      return;
    }
    setSavingProject(true);
    try {
      const constraints = projConstraints
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);

      if (editingProject) {
        await projectsApi.update(editingProject.id, {
          title: projTitle.trim(),
          goal: projGoal.trim(),
          outputPreset: projPreset,
          constraints,
          referenceDocs: projDocs.map((d) => ({
            refId: d.localId,
            title: d.title,
            content: d.content,
            sourceType: 'user_upload',
            credibility: 'high',
            sizeBytes: new Blob([d.content]).size,
            createdAt: new Date().toISOString(),
          })),
        });
      } else {
        await projectsApi.create({
          title: projTitle.trim(),
          goal: projGoal.trim(),
          outputPreset: projPreset,
          constraints,
          referenceDocs: projDocs.map((d) => ({
            title: d.title,
            content: d.content,
            sourceType: 'user_upload',
            credibility: 'high',
          })),
        });
      }
      setProjectModalOpen(false);
      await refreshProjects();
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '保存项目失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingProject(false);
    }
  };

  const handlePromoteCurrentRoom = async () => {
    const activeRoom = rooms.find((r) => r.id === activeRoomId);
    if (!activeRoom) return;
    try {
      await roomsApi.promote(activeRoom.id, {
        title: activeRoom.title || '新整理项目',
        goal: activeRoom.title,
      });
      await Promise.all([refreshProjects(), refreshRooms()]);
      setSection('projects');
      pushToast({ tone: 'success', title: `已将「${activeRoom.title}」归档为项目` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '归档为项目失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleStartTopicInProject = async (project: ProjectDTO) => {
    const roleIds =
      draftSelectedRoleIds.length > 0
        ? draftSelectedRoleIds
        : roles.slice(0, 4).map((r) => r.id);
    if (roleIds.length === 0) return;

    setStartingProjId(project.id);
    try {
      const detail = await roomsApi.create({
        projectId: project.id,
        title: `${project.title} · 新讨论`,
        orchestrationMode: 'partner_roundtable',
        roleIds,
        config: {
          outputPreset: project.outputPreset,
          requirePlanApproval: false,
          roundtableRounds: 2,
          pauseBetweenRounds: false,
        },
        initialPrompt: project.goal || `围绕「${project.title}」开始新一轮讨论，结合项目背景资料给出一版扎实方案。`,
      });
      void refreshRooms();
      await openRoom(detail.room.id);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '发起项目讨论失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setStartingProjId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingTarget) return;
    setDeletingBusy(true);
    try {
      if (deletingTarget.kind === 'room') {
        await deleteRoom(deletingTarget.item.id);
      } else {
        await projectsApi.remove(deletingTarget.item.id);
        await refreshProjects();
      }
      setDeletingTarget(null);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '删除失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setDeletingBusy(false);
    }
  };

  if (!open && !projectModalOpen && !deletingTarget) return null;

  return (
    <>
      {open ? (
        <div className="fixed inset-0 z-[150]">
          {/* 轻柔暖雾遮罩 */}
          <div
            onClick={() => setActiveOverlay('none')}
            className="fixed inset-0 bg-[#26201C]/16 backdrop-blur-[2px] transition-opacity"
          />

          {/* 左侧留 14px 呼吸边距的圆角暖白玻璃抽屉 */}
          <aside className="fixed top-3.5 left-3.5 bottom-3.5 w-[352px] max-w-[calc(100vw-28px)] rounded-[24px] warm-glass-strong flex flex-col overflow-hidden animate-warm-slide-left z-10">
            {/* 头部 */}
            <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#D97706]" />
                <span className="text-[14px] font-semibold text-[#26201C]">
                  话题与项目
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveOverlay('none')}
                className="p-1.5 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 transition-colors"
                aria-label="关闭抽屉"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 顶部醒目主按钮：开启新话题 + 极简关键词搜索 */}
            <div className="px-4 pb-3 space-y-2.5 shrink-0">
              <button
                type="button"
                onClick={enterNewTopicMode}
                className="tactile-btn w-full h-10 rounded-2xl bg-[#26201C] hover:bg-[#D97706] text-[#FAF7F2] text-[13px] font-semibold flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>开启新话题</span>
              </button>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#786B61] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="搜索历史话题或项目关键词…"
                  className="w-full h-9 pl-8 pr-8 rounded-xl bg-[#F5EFE6]/85 focus:bg-white border border-transparent focus:border-[#D97706]/45 text-[12px] text-[#26201C] placeholder:text-[#786B61]/75 outline-none transition-colors"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="清空搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-full text-[#786B61] hover:text-[#26201C] cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : null}
              </div>
            </div>

            {/* 简洁双分段：最近话题 | 我的项目 */}
            <div className="px-4 pb-3 shrink-0">
              <div className="grid grid-cols-2 p-0.5 rounded-full bg-[#26201C]/[0.05]">
                <button
                  type="button"
                  onClick={() => setSection('topics')}
                  className={`py-1.5 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                    section === 'topics'
                      ? 'bg-white text-[#26201C] shadow-2xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  最近话题 ({filteredRooms.length})
                </button>
                <button
                  type="button"
                  onClick={() => setSection('projects')}
                  className={`py-1.5 rounded-full text-[12px] font-semibold transition-colors cursor-pointer ${
                    section === 'projects'
                      ? 'bg-white text-[#26201C] shadow-2xs'
                      : 'text-[#786B61] hover:text-[#26201C]'
                  }`}
                >
                  我的项目 ({filteredProjects.length})
                </button>
              </div>
            </div>

            {/* 内容滚动区 */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3.5 pb-4 space-y-1.5">
              {section === 'topics' ? (
                filteredRooms.length === 0 ? (
                  <div className="py-14 text-center text-[12px] text-[#786B61] space-y-2">
                    <p>
                      {normalizedQuery
                        ? `没有找到包含「${searchQuery.trim()}」的话题`
                        : '还没有历史话题，在工作室底部发一句话就能开始聊'}
                    </p>
                    {normalizedQuery ? (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="px-3 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[11.5px] font-medium cursor-pointer"
                      >
                        清空搜索
                      </button>
                    ) : null}
                  </div>
                ) : (
                  <>
                    {!normalizedQuery &&
                    activeRoomId &&
                    !rooms.find((r) => r.id === activeRoomId)?.projectId ? (
                      <button
                        type="button"
                        onClick={() => void handlePromoteCurrentRoom()}
                        className="w-full mb-2 px-3 py-2 rounded-2xl bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#5C5047] text-[11.5px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <FolderPlus className="w-3.5 h-3.5 text-[#D97706]" />
                        <span>把当前话题归档为长期项目</span>
                      </button>
                    ) : null}

                    {filteredRooms.map((room) => {
                      const selected = room.id === activeRoomId;
                      const proj = room.projectId ? projectMap.get(room.projectId) : null;
                      return (
                        <div
                          key={room.id}
                          className={`group rounded-2xl px-3 py-2.5 flex items-center justify-between gap-2 transition-colors ${
                            selected
                              ? 'bg-white shadow-2xs ring-1 ring-[#D97706]/35'
                              : 'hover:bg-white/75'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => void openRoom(room.id)}
                            className="min-w-0 flex-1 text-left flex items-start gap-2.5"
                          >
                            <MessageCircle
                              className={`w-4 h-4 mt-0.5 shrink-0 ${
                                selected ? 'text-[#D97706]' : 'text-[#786B61]/70'
                              }`}
                            />
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium text-[#26201C] truncate">
                                {room.title || '未命名话题'}
                              </div>
                              <div className="text-[11px] text-[#786B61] mt-0.5 flex items-center gap-1.5">
                                {proj ? (
                                  <span className="truncate max-w-[130px] text-[#B45309]">
                                    {proj.title}
                                  </span>
                                ) : null}
                                {proj ? <span>·</span> : null}
                                <span>{formatRelativeTime(room.updatedAt)}</span>
                              </div>
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() => setDeletingTarget({ kind: 'room', item: room })}
                            className="opacity-0 group-hover:opacity-100 p-1.5 rounded-full text-[#786B61] hover:text-rose-600 hover:bg-rose-50 transition-all shrink-0"
                            title="删除话题"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </>
                )
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={openNewProjectModal}
                    className="tactile-btn w-full py-2 px-3 rounded-2xl bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[12px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <FolderPlus className="w-3.5 h-3.5 text-[#D97706]" />
                    <span>新建项目（沉淀背景资料与规范）</span>
                  </button>

                  {filteredProjects.length === 0 ? (
                    <div className="py-12 text-center text-[12px] text-[#786B61] space-y-2">
                      <p>
                        {normalizedQuery
                          ? `没有找到包含「${searchQuery.trim()}」的项目`
                          : '还没有项目，适合把需要多轮讨论的长期课题收拢在一起'}
                      </p>
                      {normalizedQuery ? (
                        <button
                          type="button"
                          onClick={() => setSearchQuery('')}
                          className="px-3 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[11.5px] font-medium cursor-pointer"
                        >
                          清空搜索
                        </button>
                      ) : null}
                    </div>
                  ) : (
                    filteredProjects.map((proj) => {
                      const isExpanded = expandedProjectId === proj.id;
                      const projRooms = rooms.filter((r) => r.projectId === proj.id);
                      return (
                        <div
                          key={proj.id}
                          className="rounded-2xl bg-white/85 border border-[#26201C]/8 p-3 space-y-2"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedProjectId(isExpanded ? null : proj.id)
                              }
                              className="min-w-0 flex-1 text-left flex items-start gap-2"
                            >
                              <FolderKanban className="w-4 h-4 text-[#D97706] mt-0.5 shrink-0" />
                              <div className="min-w-0">
                                <div className="text-[13px] font-semibold text-[#26201C] truncate">
                                  {proj.title}
                                </div>
                                <div className="text-[11px] text-[#786B61] mt-0.5">
                                  {proj.referenceDocs.length} 份参考资料 · {projRooms.length} 场讨论
                                </div>
                              </div>
                            </button>
                            <ChevronRight
                              className={`w-4 h-4 text-[#786B61] transition-transform shrink-0 mt-0.5 ${
                                isExpanded ? 'rotate-90' : ''
                              }`}
                            />
                          </div>

                          {isExpanded ? (
                            <div className="pt-2 border-t border-[#26201C]/6 space-y-2.5 animate-subtle-in">
                              {proj.goal ? (
                                <p className="text-[12px] text-[#5C5047] leading-relaxed">
                                  {proj.goal}
                                </p>
                              ) : null}

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={startingProjId === proj.id}
                                  onClick={() => void handleStartTopicInProject(proj)}
                                  className="tactile-btn flex-1 py-1.5 px-2.5 rounded-xl bg-[#26201C] hover:bg-[#2563EB] text-white text-[11.5px] font-medium inline-flex items-center justify-center gap-1"
                                >
                                  {startingProjId === proj.id ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Plus className="w-3 h-3" />
                                  )}
                                  <span>开新讨论</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditProjectModal(proj)}
                                  className="py-1.5 px-2.5 rounded-xl bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[11.5px] font-medium"
                                >
                                  资料与编辑
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDeletingTarget({ kind: 'project', item: proj })
                                  }
                                  className="p-1.5 rounded-xl text-[#786B61] hover:text-rose-600 hover:bg-rose-50"
                                  title="删除项目"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              {projRooms.length > 0 ? (
                                <div className="space-y-1">
                                  {projRooms.map((r) => (
                                    <button
                                      key={r.id}
                                      type="button"
                                      onClick={() => void openRoom(r.id)}
                                      className="w-full text-left px-2.5 py-1.5 rounded-xl bg-[#FAF7F2] hover:bg-[#F5EFE6] text-[12px] text-[#26201C] truncate flex items-center gap-1.5"
                                    >
                                      <FileText className="w-3 h-3 text-[#786B61] shrink-0" />
                                      <span className="truncate">{r.title}</span>
                                    </button>
                                  ))}
                                </div>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </aside>
        </div>
      ) : null}

      {/* 新建 / 编辑项目可拖拽浮窗 */}
      <DraggableWindow
        id="studio-project-editor"
        open={projectModalOpen}
        onClose={() => setProjectModalOpen(false)}
        title={editingProject ? `编辑项目 · ${editingProject.title}` : '新建长期项目'}
        subtitle="共享背景资料与硬性要求会自动同步给参与该项目的所有小伙伴"
        defaultPosition="center"
        defaultSize={{ width: 540, height: 580 }}
        backdrop="light"
        tone="solid"
        bodyClassName="px-6 py-5 bg-[#FAF7F2]"
        footer={
          <div className="flex items-center justify-end gap-2 w-full">
            <button
              type="button"
              onClick={() => setProjectModalOpen(false)}
              className="px-4 py-2 rounded-full text-xs font-medium text-[#786B61] hover:bg-[#26201C]/6"
            >
              取消
            </button>
            <button
              type="button"
              disabled={savingProject}
              onClick={() => void handleSaveProject()}
              className="tactile-btn inline-flex items-center gap-1.5 px-5 py-2 rounded-full bg-[#26201C] hover:bg-[#2563EB] disabled:bg-slate-300 text-white text-xs font-semibold"
            >
              {savingProject ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
              <span>保存项目</span>
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#26201C] mb-1.5">
              项目名称 *
            </label>
            <input
              type="text"
              value={projTitle}
              onChange={(e) => setProjTitle(e.target.value)}
              placeholder="例如：Q3 视频频道改版策划"
              className="w-full rounded-xl bg-white border border-[#26201C]/12 px-3.5 py-2 text-sm text-[#26201C] outline-none focus:border-[#2563EB]"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#26201C] mb-1.5">
              目标与背景说明
            </label>
            <textarea
              rows={3}
              value={projGoal}
              onChange={(e) => setProjGoal(e.target.value)}
              placeholder="面向谁、想解决什么问题、期望风格是什么…"
              className="w-full rounded-xl bg-white border border-[#26201C]/12 px-3.5 py-2 text-xs text-[#26201C] outline-none focus:border-[#2563EB] leading-relaxed"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#26201C] mb-1.5">
              默认方案风格
            </label>
            <OpticalSelect<PresetType>
              value={projPreset}
              onChange={setProjPreset}
              className="w-full"
              ariaLabel="默认方案风格"
              options={(Object.keys(PRESET_META) as PresetType[]).map((k) => ({
                value: k,
                label: PRESET_META[k].label,
                description: PRESET_META[k].description,
              }))}
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#26201C] mb-1.5">
              注意事项 / 禁区（每行一条）
            </label>
            <textarea
              rows={2}
              value={projConstraints}
              onChange={(e) => setProjConstraints(e.target.value)}
              placeholder={'不要空洞套话\n给出可直接执行的落地步骤'}
              className="w-full rounded-xl bg-white border border-[#26201C]/12 px-3.5 py-2 text-xs text-[#26201C] outline-none focus:border-[#2563EB] leading-relaxed"
            />
          </div>

          <div className="space-y-2 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-[#26201C]">
                参考资料（支持上传 .md / .txt）
              </span>
              <label className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F5EFE6] hover:bg-[#EDE3D5] text-[#26201C] text-[11px] font-medium cursor-pointer">
                <Upload className="w-3 h-3 text-[#D97706]" />
                <span>上传文件</span>
                <input
                  type="file"
                  accept=".md,.txt,.json,.csv"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadFiles(e.target.files)}
                />
              </label>
            </div>
            {projDocs.length > 0 ? (
              <div className="space-y-1.5">
                {projDocs.map((d) => (
                  <div
                    key={d.localId}
                    className="rounded-xl bg-white border border-[#26201C]/10 px-3 py-2 flex items-center justify-between gap-2"
                  >
                    <span className="text-xs text-[#26201C] truncate">{d.title}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setProjDocs((prev) => prev.filter((x) => x.localId !== d.localId))
                      }
                      className="p-1 rounded-md text-[#786B61] hover:text-rose-600"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      </DraggableWindow>

      <ConfirmDialog
        open={deletingTarget !== null}
        title={
          deletingTarget?.kind === 'room'
            ? `删除话题「${deletingTarget.item.title}」？`
            : deletingTarget
              ? `删除项目「${deletingTarget.item.title}」？`
              : '确认删除？'
        }
        description={
          deletingTarget?.kind === 'room'
            ? '删除后将移除该场讨论记录，此操作不可恢复。'
            : '删除后将移除项目归档，不会影响已导出的本地文档。'
        }
        confirmLabel="确认删除"
        cancelLabel="取消"
        danger
        busy={deletingBusy}
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeletingTarget(null)}
      />
    </>
  );
}
