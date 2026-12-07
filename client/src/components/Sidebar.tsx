import {
  Sparkles,
  FolderKanban,
  Users,
  Cpu,
  Send,
  PanelLeftClose,
  PanelLeftOpen,
  MessageSquare,
  Plus,
  Search,
  Keyboard,
} from 'lucide-react';
import { useStudioStore, type NavTab } from '../store/useStudioStore';
import { formatRelativeTime } from '../lib/format';

interface NavItem {
  id: Exclude<NavTab, 'workspace'>;
  label: string;
  enLabel: string;
  shortcut: string;
  icon: typeof Sparkles;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'spark', label: '快速议事', enLabel: 'Quick Spark', shortcut: '1', icon: Sparkles },
  { id: 'projects', label: '项目空间', enLabel: 'Projects', shortcut: '2', icon: FolderKanban },
  { id: 'roles', label: '角色工坊', enLabel: 'Role Studio', shortcut: '3', icon: Users },
  { id: 'providers', label: '模型与 API', enLabel: 'API Hub', shortcut: '4', icon: Cpu },
  { id: 'bridge', label: 'Antigravity', enLabel: 'Bridge', shortcut: '5', icon: Send },
];

/**
 * Linear / Arc 级冷雾桌面侧栏 (L0 #F3F5F9)
 * - 单行紧凑 32px 导航项 + 纯白物理浮起激活胶囊
 * - 顶部集成 ⌘K 光学命令搜索入口
 */
export function Sidebar() {
  const activeTab = useStudioStore((s) => s.activeTab);
  const activeRoomId = useStudioStore((s) => s.activeRoomId);
  const collapsed = useStudioStore((s) => s.sidebarCollapsed);
  const rooms = useStudioStore((s) => s.rooms);
  const providers = useStudioStore((s) => s.providers);
  const handoffs = useStudioStore((s) => s.handoffs);
  const setActiveTab = useStudioStore((s) => s.setActiveTab);
  const toggleSidebar = useStudioStore((s) => s.toggleSidebar);
  const openRoom = useStudioStore((s) => s.openRoom);
  const setCommandPaletteOpen = useStudioStore((s) => s.setCommandPaletteOpen);
  const setShortcutHudOpen = useStudioStore((s) => s.setShortcutHudOpen);

  const realProvidersCount = providers.filter(
    (p) => p.providerType !== 'demo_simulator',
  ).length;

  return (
    <aside
      className={`h-full shrink-0 bg-[#F3F5F9] border-r border-slate-900/8 flex flex-col transition-[width] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] select-none ${
        collapsed ? 'w-[60px]' : 'w-[224px]'
      }`}
    >
      {/* 品牌顶栏 */}
      <div className="h-[48px] px-3 flex items-center justify-between gap-2 shrink-0">
        {!collapsed ? (
          <button
            type="button"
            onClick={() => setActiveTab('spark')}
            className="flex items-center gap-2 min-w-0 text-left group"
          >
            <div className="w-6 h-6 rounded-lg bg-[#0F172A] text-white flex items-center justify-center shadow-xs shrink-0 relative overflow-hidden">
              <span className="absolute inset-0 bg-gradient-to-br from-sky-400/30 via-transparent to-blue-600/35" />
              <Sparkles className="w-3.5 h-3.5 relative z-10 text-sky-300" />
            </div>
            <div className="min-w-0 flex items-baseline gap-1.5">
              <span className="text-[13px] font-semibold text-slate-900 tracking-tight truncate">
                智策工坊
              </span>
              <span className="text-[10px] font-mono text-slate-400 tracking-tight truncate">
                V6
              </span>
            </div>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setActiveTab('spark')}
            className="w-7 h-7 mx-auto rounded-lg bg-[#0F172A] text-white flex items-center justify-center shadow-xs"
            title="智策工坊 · Council Studio"
          >
            <Sparkles className="w-3.5 h-3.5 text-sky-300" />
          </button>
        )}

        {!collapsed ? (
          <button
            type="button"
            onClick={toggleSidebar}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-900/6 transition-colors shrink-0"
            title="收起侧栏"
          >
            <PanelLeftClose className="w-3.5 h-3.5" />
          </button>
        ) : null}
      </div>

      {/* ⌘K 全局命令入口胶囊 */}
      <div className="px-2.5 pb-2 shrink-0">
        {!collapsed ? (
          <button
            type="button"
            onClick={() => setCommandPaletteOpen(true)}
            className="tactile-btn w-full h-[30px] px-2.5 rounded-lg bg-white/90 hover:bg-white border border-slate-900/10 shadow-[0_1px_2px_rgba(15,23,42,0.03)] flex items-center justify-between gap-2 text-[11.5px] text-slate-500 hover:text-slate-800"
          >
            <span className="inline-flex items-center gap-1.5 truncate">
              <Search className="w-3 h-3 text-slate-400 shrink-0" />
              <span>命令或跳转...</span>
            </span>
            <kbd className="font-mono text-[9.5px] px-1.5 py-0.5 rounded bg-slate-100 border border-slate-900/8 text-slate-500 shrink-0">
              ⌘K
            </kbd>
          </button>
        ) : (
          <div className="flex flex-col items-center gap-1">
            <button
              type="button"
              onClick={toggleSidebar}
              className="w-9 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-900/6 transition-colors"
              title="展开侧栏"
            >
              <PanelLeftOpen className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              className="w-9 h-8 rounded-lg bg-white/90 hover:bg-white border border-slate-900/10 flex items-center justify-center text-slate-500 hover:text-slate-900 shadow-2xs"
              title="打开全局命令面板 (Ctrl+K)"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* 单行紧凑 32px 桌面级主导航 */}
      <nav className="px-2 space-y-0.5 shrink-0">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const badge =
            item.id === 'providers'
              ? realProvidersCount > 0
                ? String(realProvidersCount)
                : 'Demo'
              : item.id === 'bridge' && handoffs.length > 0
                ? String(handoffs.length)
                : null;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              title={`${item.label} · ${item.enLabel}`}
              className={`tactile-btn w-full min-h-[32px] py-1 flex items-center gap-2 rounded-lg transition-colors ${
                collapsed ? 'justify-center px-0' : 'px-2.5 text-left'
              } ${
                isActive
                  ? 'bg-white text-slate-900 font-semibold border border-slate-900/8 shadow-[0_1px_3px_rgba(15,23,42,0.06)]'
                  : 'text-slate-600 hover:bg-slate-900/5 hover:text-slate-900 border border-transparent font-medium'
              }`}
            >
              <Icon
                className={`w-3.5 h-3.5 shrink-0 ${
                  isActive ? 'text-blue-600' : 'text-slate-400'
                }`}
              />
              {!collapsed ? (
                <div className="min-w-0 flex-1 flex items-center justify-between gap-1.5">
                  <span className="text-[12.5px] leading-normal py-0.5 truncate">
                    {item.label}
                  </span>
                  {badge ? (
                    <span
                      className={`text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-md shrink-0 leading-none ${
                        isActive
                          ? 'bg-blue-50 text-blue-700'
                          : 'bg-slate-200/75 text-slate-500'
                      }`}
                    >
                      {badge}
                    </span>
                  ) : (
                    <span className="text-[9.5px] font-mono leading-normal text-slate-400/80 truncate">
                      {item.enLabel}
                    </span>
                  )}
                </div>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* 最近讨论室快捷列表 */}
      {!collapsed ? (
        <div className="flex-1 min-h-0 flex flex-col border-t border-slate-900/6 mt-2.5">
          <div className="px-3 pt-2.5 pb-1.5 flex items-center justify-between">
            <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">
              讨论室 · Rooms
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('spark')}
              className="p-1 rounded-md text-slate-400 hover:text-blue-600 hover:bg-white transition-colors"
              title="发起新讨论"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto px-2 pb-2.5 space-y-0.5">
            {rooms.length === 0 ? (
              <div className="px-2.5 py-6 text-center rounded-xl border border-dashed border-slate-300/80 bg-white/50">
                <MessageSquare className="w-4 h-4 text-slate-300 mx-auto mb-1" />
                <div className="text-[11px] text-slate-400">暂无历史讨论</div>
              </div>
            ) : (
              rooms.slice(0, 16).map((room) => {
                const isSelected =
                  activeTab === 'workspace' && activeRoomId === room.id;
                const statusDot =
                  room.status === 'running'
                    ? 'bg-sky-500 animate-pulse'
                    : room.status === 'awaiting_human'
                      ? 'bg-amber-500'
                      : room.status === 'finalized'
                        ? 'bg-emerald-500'
                        : 'bg-slate-300';
                const safeTitle = (room.title ?? '').trim() || '未命名讨论';

                return (
                  <button
                    key={room.id}
                    type="button"
                    onClick={() => void openRoom(room.id)}
                    title={safeTitle}
                    className={`relative w-full px-2.5 py-1.5 rounded-lg text-left transition-colors border overflow-hidden ${
                      isSelected
                        ? 'bg-white border-slate-900/10 shadow-[0_1px_3px_rgba(15,23,42,0.06)]'
                        : 'bg-transparent hover:bg-slate-900/5 border-transparent'
                    }`}
                  >
                    {isSelected ? (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r-full bg-blue-600" />
                    ) : null}
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDot}`} />
                      <span
                        className={`text-[12px] truncate flex-1 ${
                          isSelected
                            ? 'font-semibold text-slate-900'
                            : 'font-medium text-slate-700'
                        }`}
                      >
                        {safeTitle}
                      </span>
                    </div>
                    <div
                      className={`mt-0.5 flex items-center justify-between text-[9.5px] pl-3 ${
                        isSelected ? 'text-blue-600/80' : 'text-slate-400'
                      }`}
                    >
                      <span className="truncate">
                        {room.orchestrationMode === 'partner_roundtable'
                          ? room.projectId
                            ? '项目 · 圆桌'
                            : '合伙人圆桌'
                          : room.projectId
                            ? '项目讨论'
                            : '快速议事'}
                      </span>
                      <span className="font-mono tabular-nums shrink-0">
                        {formatRelativeTime(room.updatedAt)}
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col items-center py-2.5 border-t border-slate-900/6 gap-1 overflow-y-auto mt-2">
          {rooms.slice(0, 6).map((room) => {
            const isSelected =
              activeTab === 'workspace' && activeRoomId === room.id;
            return (
              <button
                key={room.id}
                type="button"
                onClick={() => void openRoom(room.id)}
                title={(room.title ?? '').trim() || '未命名讨论'}
                className={`w-9 h-8 rounded-lg flex items-center justify-center transition-colors ${
                  isSelected
                    ? 'bg-white text-blue-600 border border-slate-900/10 shadow-2xs'
                    : 'text-slate-500 hover:bg-slate-900/5'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </button>
            );
          })}
        </div>
      )}

      {/* 底部精密状态条 */}
      {!collapsed ? (
        <div className="px-3 py-2 border-t border-slate-900/6 flex items-center justify-between text-[10px] shrink-0">
          <span className="text-slate-500 inline-flex items-center gap-1.5 font-mono">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
            /mcp READY
          </span>
          <button
            type="button"
            onClick={() => setShortcutHudOpen(true)}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white/80 hover:bg-white border border-slate-900/8 text-slate-500 hover:text-slate-800 transition-colors"
            title="查看全站快捷键 (?)"
          >
            <Keyboard className="w-3 h-3" />
            <span className="font-mono">?</span>
          </button>
        </div>
      ) : null}
    </aside>
  );
}
