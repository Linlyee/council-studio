import { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  FileText,
  FolderOpen,
  Moon,
  Pencil,
  Sparkles,
  Sun,
  Sunset,
  Users,
} from 'lucide-react';
import {
  useStudioStore,
  type AmbientLightingMode,
} from '../../store/useStudioStore';
import { roomsApi } from '../../lib/api';
import { isRunActive } from '../../lib/format';

const AMBIENT_META: Record<
  AmbientLightingMode,
  { label: string; emoji: string; nextHint: string; pillClass: string }
> = {
  afternoon: {
    label: '午后暖阳',
    emoji: '☀️',
    nextHint: '点击切换为「落日橘光」',
    pillClass: 'text-amber-600 hover:bg-amber-50/90',
  },
  sunset: {
    label: '落日橘光',
    emoji: '🌅',
    nextHint: '点击切换为「深夜暖灯」',
    pillClass: 'text-orange-600 bg-orange-50/85 hover:bg-orange-100/80',
  },
  night: {
    label: '深夜暖灯',
    emoji: '🌙',
    nextHint: '点击切回「午后暖阳」',
    pillClass: 'text-indigo-700 bg-indigo-50/85 hover:bg-indigo-100/80',
  },
};

/**
 * 顶部悬浮极简暖瓷白玻璃岛：
 * - 左：话题与项目 + 当前话题名（支持双击/点铅笔就地重命名）或柔和品牌名
 * - 右：自主生态呼吸开关 + 三时光照氛围微钮 + 团队与模型 + 方案文档
 * - 当右侧对话卡展开时首帧同步平滑避让，绝不重叠
 */
export function StudioTopBar() {
  const activeRoomId = useStudioStore((s) => s.activeRoomId);
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const autonomousLifeEnabled = useStudioStore((s) => s.autonomousLifeEnabled);
  const ambientLighting = useStudioStore((s) => s.ambientLighting);
  const activeOverlay = useStudioStore((s) => s.activeOverlay);
  const chatPanelMode = useStudioStore((s) => s.chatPanelMode);

  const toggleAutonomousLife = useStudioStore((s) => s.toggleAutonomousLife);
  const cycleAmbientLighting = useStudioStore((s) => s.cycleAmbientLighting);
  const toggleOverlay = useStudioStore((s) => s.toggleOverlay);
  const enterNewTopicMode = useStudioStore((s) => s.enterNewTopicMode);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const refreshRooms = useStudioStore((s) => s.refreshRooms);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [renaming, setRenaming] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');
  const [savingTitle, setSavingTitle] = useState(false);
  const renameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setRenaming(false);
  }, [roomDetail?.room.id]);

  useEffect(() => {
    if (renaming) {
      window.setTimeout(() => {
        renameInputRef.current?.focus();
        renameInputRef.current?.select();
      }, 15);
    }
  }, [renaming]);

  const isSideChatOpen =
    chatPanelMode === 'side' && Boolean(roomDetail || activeRoomId);
  const activeRun = roomDetail?.activeRun ?? null;
  const isRunning =
    isRunActive(activeRun?.stage) && roomDetail?.room.status !== 'awaiting_human';
  const latestPack = roomDetail?.handoffPacks[0] ?? null;
  const proposalCount =
    activeRun?.blackboard?.proposalVersions?.length ?? 0;
  const hasDocOutput = Boolean(latestPack) || proposalCount > 0;
  const lightMeta = AMBIENT_META[ambientLighting];

  const beginRename = () => {
    if (!roomDetail) return;
    setTitleDraft(roomDetail.room.title || '');
    setRenaming(true);
  };

  const commitRename = async () => {
    if (!roomDetail || savingTitle) {
      setRenaming(false);
      return;
    }
    const nextTitle = titleDraft.trim();
    if (!nextTitle || nextTitle === roomDetail.room.title) {
      setRenaming(false);
      return;
    }
    setSavingTitle(true);
    try {
      await roomsApi.update(roomDetail.room.id, { title: nextTitle });
      await Promise.all([refreshActiveRoom(), refreshRooms()]);
      pushToast({ tone: 'success', title: `话题已更名为「${nextTitle}」` });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '重命名话题失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSavingTitle(false);
      setRenaming(false);
    }
  };

  const handleCycleAmbient = () => {
    const order: AmbientLightingMode[] = ['afternoon', 'sunset', 'night'];
    const nextMode = order[(order.indexOf(ambientLighting) + 1) % order.length];
    cycleAmbientLighting();
    const nextMeta = AMBIENT_META[nextMode];
    pushToast({
      tone: 'info',
      title: `${nextMeta.emoji} 光照已切换为「${nextMeta.label}」`,
    });
  };

  return (
    <header
      style={{
        right: isSideChatOpen ? 'var(--studio-side-chat-offset)' : '16px',
      }}
      className="pointer-events-none fixed top-3.5 left-4 z-[85] flex items-center justify-between gap-2.5 transition-[right] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
    >
      {/* 左侧玻璃岛：话题与项目 + 当前话题（就地重命名） / 工作室名 */}
      <div className="pointer-events-auto warm-glass rounded-full h-[42px] pl-1.5 pr-3 flex items-center gap-2 min-w-0 flex-initial max-w-[400px]">
        <button
          type="button"
          onClick={() => toggleOverlay('history')}
          className={`tactile-btn h-[32px] px-3 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors shrink-0 cursor-pointer ${
            activeOverlay === 'history'
              ? 'bg-[#26201C] text-[#FAF7F2]'
              : 'text-[#26201C] hover:bg-[#26201C]/6'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#D97706]" />
          <span>话题与项目</span>
        </button>

        <span className="w-px h-4 bg-[#26201C]/10 shrink-0" />

        {roomDetail ? (
          renaming ? (
            <div className="flex items-center gap-1 min-w-0 flex-1">
              <input
                ref={renameInputRef}
                type="text"
                value={titleDraft}
                disabled={savingTitle}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={() => void commitRename()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setRenaming(false);
                  }
                }}
                className="min-w-[110px] flex-1 h-[26px] px-2 rounded-lg bg-white/95 border border-[#D97706]/50 text-[12.5px] font-semibold text-[#26201C] outline-none"
              />
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void commitRename()}
                aria-label="保存新标题"
                className="w-6 h-6 rounded-full bg-[#26201C] text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Check className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div
              onDoubleClick={beginRename}
              className="group flex items-center gap-1.5 min-w-0"
              title="双击或点铅笔图标重命名话题"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isRunning ? 'bg-[#2563EB] animate-pulse' : 'bg-emerald-500/85'
                }`}
              />
              <span className="text-[12.5px] font-semibold text-[#26201C] truncate cursor-text">
                {roomDetail.room.title}
              </span>
              <button
                type="button"
                onClick={beginRename}
                aria-label="重命名当前话题"
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 p-1 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-[#26201C]/6 transition-opacity shrink-0 cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
            </div>
          )
        ) : (
          <button
            type="button"
            onClick={enterNewTopicMode}
            className="flex items-center gap-1.5 min-w-0 text-left group cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#D97706] shrink-0" />
            <span className="text-[12.5px] font-semibold text-[#26201C] tracking-tight truncate">
              智策工作室
            </span>
            <span className="text-[11px] text-[#786B61] hidden sm:inline truncate">
              · Living Studio
            </span>
          </button>
        )}
      </div>

      {/* 右侧玻璃岛：自主生态 + 三时光照微钮 + 团队与模型 + 方案文档 */}
      <div className="pointer-events-auto warm-glass rounded-full h-[42px] px-1.5 flex items-center gap-1 shrink-0">
        {/* 自主生态开关 */}
        <button
          type="button"
          role="switch"
          aria-checked={autonomousLifeEnabled}
          onClick={toggleAutonomousLife}
          title={
            autonomousLifeEnabled
              ? '自主生态已开启：小人们空闲时会自动走动、打字、喝咖啡与凑头聊点子'
              : '自主生态已关闭：小人们将安静待命等待你的指令'
          }
          className="tactile-btn h-[32px] px-2 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium text-[#26201C] hover:bg-[#26201C]/5 transition-colors cursor-pointer"
        >
          <span
            className={`w-2 h-2 rounded-full transition-colors ${
              autonomousLifeEnabled
                ? 'bg-[#D97706] shadow-[0_0_8px_rgba(217,119,6,0.55)] animate-pulse'
                : 'bg-[#786B61]/40'
            }`}
          />
          <span className="whitespace-nowrap">自主生态</span>
          <span
            className={`relative inline-flex h-[17px] w-[30px] items-center rounded-full transition-colors duration-200 ${
              autonomousLifeEnabled ? 'bg-[#D97706]' : 'bg-[#26201C]/15'
            }`}
          >
            <span
              className={`inline-block h-[13px] w-[13px] rounded-full bg-white shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                autonomousLifeEnabled ? 'translate-x-[15px]' : 'translate-x-[2px]'
              }`}
            />
          </span>
        </button>

        {/* 三时光照氛围切换微钮（☀️ 午后暖阳 / 🌅 落日橘光 / 🌙 深夜暖灯） */}
        <button
          type="button"
          onClick={handleCycleAmbient}
          title={`当前光照：${lightMeta.label}（${lightMeta.nextHint}）`}
          aria-label={`切换工作室光照氛围，当前${lightMeta.label}`}
          className={`tactile-btn w-[30px] h-[30px] rounded-full inline-flex items-center justify-center transition-colors shrink-0 cursor-pointer ${lightMeta.pillClass}`}
        >
          {ambientLighting === 'afternoon' ? (
            <Sun className="w-4 h-4" />
          ) : ambientLighting === 'sunset' ? (
            <Sunset className="w-4 h-4" />
          ) : (
            <Moon className="w-3.5 h-3.5" />
          )}
        </button>

        <span className="w-px h-4 bg-[#26201C]/10 shrink-0" />

        {/* 团队与模型 */}
        <button
          type="button"
          onClick={() => toggleOverlay('team')}
          className={`tactile-btn h-[32px] px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            activeOverlay === 'team'
              ? 'bg-[#26201C] text-[#FAF7F2]'
              : 'text-[#26201C] hover:bg-[#26201C]/6'
          }`}
        >
          <Users className="w-3.5 h-3.5 text-[#786B61] shrink-0" />
          <span className="whitespace-nowrap">团队与模型</span>
        </button>

        {/* 方案文档 */}
        <button
          type="button"
          onClick={() => toggleOverlay('document')}
          className={`tactile-btn h-[32px] px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-medium transition-colors cursor-pointer ${
            activeOverlay === 'document'
              ? 'bg-[#2563EB] text-white'
              : hasDocOutput
                ? 'bg-[#2563EB]/10 text-[#2563EB] hover:bg-[#2563EB]/16 font-semibold'
                : 'text-[#26201C] hover:bg-[#26201C]/6'
          }`}
        >
          {hasDocOutput ? (
            <BookOpen className="w-3.5 h-3.5 shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-[#786B61] shrink-0" />
          )}
          <span className="whitespace-nowrap">方案文档</span>
          {latestPack ? (
            <span
              className={`font-mono text-[10px] px-1.5 py-0.2 rounded-full leading-tight ${
                activeOverlay === 'document'
                  ? 'bg-white/20 text-white'
                  : 'bg-[#2563EB] text-white'
              }`}
            >
              v{latestPack.revision}
            </span>
          ) : proposalCount > 0 ? (
            <span className="w-2 h-2 rounded-full bg-[#D97706]" />
          ) : null}
        </button>
      </div>
    </header>
  );
}
