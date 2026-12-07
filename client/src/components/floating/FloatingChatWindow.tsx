import type { ReactNode } from 'react';
import { Columns3 } from 'lucide-react';
import { DraggableWindow } from '../windowing';
import {
  CharacterAvatarBadge,
  resolveCharacterAppearance,
} from '../office';
import './floating-optics.css';

export interface FloatingChatWindowProps {
  open: boolean;
  onClose: () => void;
  roomTitle: string;
  isRunning: boolean;
  participantAvatars: Array<{
    roleId: string;
    roleName: string;
    roleAvatar?: string | null;
    roleType?: string;
    isActive?: boolean;
  }>;
  onSwitchToSplitView?: () => void;
  children: ReactNode;
}

/**
 * 极简桌面级可拖动悬浮讨论窗 (Stage V5)
 *
 * - 基于统一 DraggableWindow 引擎：1:1 跟手拖拽、五向缩放、点击置顶、双击标题栏复位；
 * - 彻底取消强制 docked-right 锁死与冗余右下角 minimized 胶囊，关闭即优雅收回 Dock 按钮；
 * - 默认停放于工作区偏左侧，与右侧任务/方案窗自然错开零叠罗汉。
 */
export function FloatingChatWindow({
  open,
  onClose,
  roomTitle,
  isRunning,
  participantAvatars,
  onSwitchToSplitView,
  children,
}: FloatingChatWindowProps) {
  const visibleAvatars = participantAvatars.slice(0, 3);

  return (
    <DraggableWindow
      id="floating-chat"
      open={open}
      onClose={onClose}
      persistKey="council_win_chat_v5"
      defaultPosition="left"
      defaultSize={{ width: 416, height: 540 }}
      minSize={{ width: 340, height: 380 }}
      maxSize={{ width: 580, height: 740 }}
      resizable
      backdrop="none"
      tone="glass"
      icon={
        <div className="relative flex items-center -space-x-1.5">
          {visibleAvatars.map((p) => {
            const appearance = resolveCharacterAppearance(
              p.roleId,
              p.roleAvatar,
              p.roleType,
            );
            return (
              <CharacterAvatarBadge
                key={p.roleId}
                appearance={appearance}
                size={22}
                className="ring-1.5 ring-white"
                ringColor={p.isActive ? '#0EA5E9' : undefined}
              />
            );
          })}
          <span
            className={`absolute -right-0.5 -bottom-0.5 w-2 h-2 rounded-full ring-2 ring-white ${
              isRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300'
            }`}
          />
        </div>
      }
      title={roomTitle || '实时讨论窗'}
      headerActions={
        onSwitchToSplitView ? (
          <button
            type="button"
            onClick={onSwitchToSplitView}
            title="切换至专注分屏模式"
            className="w-7 h-7 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-900/6 flex items-center justify-center transition-colors cursor-pointer"
          >
            <Columns3 className="w-3.5 h-3.5" />
          </button>
        ) : null
      }
      bodyClassName="overflow-hidden bg-white/35"
    >
      {children}
    </DraggableWindow>
  );
}
