import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { CornerDownLeft, GripHorizontal, Keyboard, Search, Sparkles, X } from 'lucide-react';
import { DraggableWindow } from '../windowing';
import './floating-optics.css';

export interface CommandPaletteItem {
  id: string;
  group:
    | '房间动作'
    | '快速跳转'
    | '讨论室'
    | '项目空间'
    | '角色与模型'
    | '方案导出'
    | 'Antigravity';
  title: string;
  subtitle?: string;
  shortcut?: string;
  keywords?: string[];
  icon?: ReactNode;
  onSelect: () => void;
}

export interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  items: CommandPaletteItem[];
  placeholder?: string;
}

export interface ShortcutHudModalProps {
  open: boolean;
  onClose: () => void;
}

const GROUP_ORDER: CommandPaletteItem['group'][] = [
  '房间动作',
  '快速跳转',
  '角色与模型',
  '讨论室',
  '项目空间',
  '方案导出',
  'Antigravity',
];

const EXIT_ANIM_MS = 165;

function scoreItem(item: CommandPaletteItem, rawQuery: string): number {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  let effectiveQuery = q;
  let prefixBoost = 0;
  if (q.startsWith('>')) {
    effectiveQuery = q.slice(1).trim();
    if (
      item.group === '房间动作' ||
      item.group === '方案导出' ||
      item.group === 'Antigravity'
    )
      prefixBoost = 40;
    else if (!effectiveQuery) return 0;
  } else if (q.startsWith('@')) {
    effectiveQuery = q.slice(1).trim();
    if (item.group === '角色与模型') prefixBoost = 40;
    else if (!effectiveQuery) return 0;
  } else if (q.startsWith('#')) {
    effectiveQuery = q.slice(1).trim();
    if (item.group === '讨论室' || item.group === '项目空间') prefixBoost = 40;
    else if (!effectiveQuery) return 0;
  }

  if (!effectiveQuery) return 10 + prefixBoost;

  const title = item.title.toLowerCase();
  const subtitle = (item.subtitle || '').toLowerCase();
  const group = item.group.toLowerCase();
  const keywords = (item.keywords || []).join(' ').toLowerCase();
  const haystack = `${title} ${subtitle} ${group} ${keywords}`;

  const tokens = effectiveQuery.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (!haystack.includes(token)) return 0;
  }

  let score = 10 + prefixBoost;
  if (title === effectiveQuery) score += 100;
  else if (title.startsWith(effectiveQuery)) score += 60;
  else if (title.includes(effectiveQuery)) score += 35;
  if (keywords.includes(effectiveQuery)) score += 20;
  if (subtitle.includes(effectiveQuery)) score += 12;
  return score;
}

/**
 * 黑曜石暗色光学全局命令面板 (⌘K / Ctrl+K · Stage V5)
 *
 * - 15% 周长冷白→冰蓝 1px 发丝高光弧 + 22px 呼吸微点阵；
 * - 新增顶条 1:1 轻拖挪位（setPointerCapture + 双击复位）与 165ms 平滑入退场过渡；
 * - 按键流不与外层冲突：仅处理方向键、Enter 与独占捕获阶段 Escape。
 */
export function CommandPaletteModal({
  open,
  onClose,
  items,
  placeholder = '输入命令、角色、房间或关键词（支持 > 动作 / @ 角色 / # 房间）…',
}: CommandPaletteModalProps) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [arcAngle, setArcAngle] = useState(215);
  const [pointerPos, setPointerPos] = useState({ x: '50%', y: '18%' });
  const [dragOffset, setDragOffset] = useState({ x: 0, y: 0 });

  const dragOffsetRef = useRef(dragOffset);
  dragOffsetRef.current = dragOffset;
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const dragCleanupRef = useRef<(() => void) | null>(null);

  // 平滑入场与退场过渡
  useEffect(() => {
    if (open) {
      setMounted(true);
      setQuery('');
      setActiveIndex(0);
      setDragOffset({ x: 0, y: 0 });
      const raf = window.requestAnimationFrame(() => {
        setVisible(true);
      });
      const focusTimer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 25);
      return () => {
        window.cancelAnimationFrame(raf);
        window.clearTimeout(focusTimer);
      };
    }

    setVisible(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, EXIT_ANIM_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 卸载兜底清理拖拽捕获
  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    };
  }, []);

  const { flatList, groupedList } = useMemo(() => {
    const scored = items
      .map((item) => ({ item, score: scoreItem(item, query) }))
      .filter((entry) => entry.score > 0);

    const byGroup = new Map<CommandPaletteItem['group'], CommandPaletteItem[]>();
    for (const g of GROUP_ORDER) byGroup.set(g, []);

    scored
      .sort((a, b) => b.score - a.score)
      .forEach(({ item }) => {
        const list = byGroup.get(item.group);
        if (list) list.push(item);
      });

    const groups: Array<{
      group: CommandPaletteItem['group'];
      entries: Array<{ item: CommandPaletteItem; flatIdx: number }>;
    }> = [];
    const flat: CommandPaletteItem[] = [];

    for (const g of GROUP_ORDER) {
      const list = byGroup.get(g) ?? [];
      if (list.length === 0) continue;
      const entries = list.map((item) => {
        const flatIdx = flat.length;
        flat.push(item);
        return { item, flatIdx };
      });
      groups.push({ group: g, entries });
    }

    return { flatList: flat, groupedList: groups };
  }, [items, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const node = rowRefs.current.get(activeIndex);
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  // 使用 capture 阶段监听键盘，确保命令面板处于最高层时 Esc 只关闭本面板不穿透下层窗口
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onClose();
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) =>
          flatList.length === 0 ? 0 : (prev + 1) % flatList.length,
        );
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          flatList.length === 0
            ? 0
            : (prev - 1 + flatList.length) % flatList.length,
        );
        return;
      }
      if (e.key === 'Enter') {
        const target = flatList[activeIndex];
        if (target) {
          e.preventDefault();
          onClose();
          target.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, flatList, activeIndex, onClose]);

  const handlePanelMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const el = panelRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const rad = Math.atan2(localY - cy, localX - cx);
    const deg = ((rad * 180) / Math.PI + 90 + 360) % 360;
    setArcAngle(Math.round((deg - 349 + 360) % 360));
    setPointerPos({
      x: `${Math.round(localX)}px`,
      y: `${Math.round(localY)}px`,
    });
  };

  // 顶条 1:1 轻拖挪位（支持双击归位）
  const handleStartDrag = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragCleanupRef.current?.();

    const captureEl = e.currentTarget;
    const pointerId = e.pointerId;
    try {
      captureEl.setPointerCapture(pointerId);
    } catch {
      // 忽略
    }
    const prevSelect = document.body.style.userSelect;
    document.body.style.userSelect = 'none';

    const startX = e.clientX;
    const startY = e.clientY;
    const origin = { ...dragOffsetRef.current };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const maxX = Math.max(120, Math.round(window.innerWidth * 0.42));
      const maxY = Math.max(80, Math.round(window.innerHeight * 0.36));
      setDragOffset({
        x: Math.max(-maxX, Math.min(maxX, origin.x + (ev.clientX - startX))),
        y: Math.max(-60, Math.min(maxY, origin.y + (ev.clientY - startY))),
      });
    };

    const finish = () => {
      captureEl.removeEventListener('pointermove', onMove);
      captureEl.removeEventListener('pointerup', finish);
      captureEl.removeEventListener('pointercancel', finish);
      captureEl.removeEventListener('lostpointercapture', finish);
      try {
        if (captureEl.hasPointerCapture(pointerId)) {
          captureEl.releasePointerCapture(pointerId);
        }
      } catch {
        // 忽略
      }
      document.body.style.userSelect = prevSelect;
      dragCleanupRef.current = null;
    };

    dragCleanupRef.current = finish;
    captureEl.addEventListener('pointermove', onMove);
    captureEl.addEventListener('pointerup', finish);
    captureEl.addEventListener('pointercancel', finish);
    captureEl.addEventListener('lostpointercapture', finish);
  }, []);

  if (!mounted || typeof document === 'undefined') return null;

  const panelStyle = {
    '--optical-arc-angle': `${arcAngle}deg`,
    '--optical-mx': pointerPos.x,
    '--optical-my': pointerPos.y,
  } as CSSProperties;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="全局光学命令面板"
      data-visible={visible ? 'true' : 'false'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="optical-backdrop-transition fixed inset-0 z-[280] bg-slate-950/34 backdrop-blur-[4px] flex items-start justify-center pt-[11vh] px-4"
    >
      <div
        style={{
          transform: `translate3d(${dragOffset.x}px, ${dragOffset.y}px, 0)`,
        }}
      >
        <div
          ref={panelRef}
          data-visible={visible ? 'true' : 'false'}
          onMouseMove={handlePanelMouseMove}
          style={panelStyle}
          className="optical-obsidian-panel optical-modal-transition w-[min(600px,92vw)] rounded-2xl overflow-hidden text-slate-100"
        >
          {/* 15% 轮廓冷白->冰蓝 1px 发丝高光弧 & 22px 呼吸微点阵 */}
          <span aria-hidden="true" className="optical-specular-arc" />
          <span aria-hidden="true" className="optical-obsidian-dots" />

          {/* 轻盈可拖拽顶条（双击居中归位） */}
          <div
            onPointerDown={handleStartDrag}
            onDoubleClick={() => setDragOffset({ x: 0, y: 0 })}
            title="拖动挪位 · 双击居中"
            className="relative z-10 h-[20px] flex items-center justify-center cursor-grab active:cursor-grabbing text-slate-600 hover:text-slate-400 transition-colors select-none"
          >
            <GripHorizontal className="w-4 h-3.5" />
          </div>

          {/* 顶部搜索输入舱 */}
          <div className="relative z-10 h-[50px] px-4 pb-1 border-b border-white/10 flex items-center gap-3">
            <Search className="w-4 h-4 text-sky-400 shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={placeholder}
              className="flex-1 min-w-0 bg-transparent text-[14px] text-slate-50 placeholder:text-slate-500 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="清空搜索"
                className="w-6 h-6 rounded-md text-slate-400 hover:text-white hover:bg-white/10 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
            <kbd className="optical-keycap-dark">ESC</kbd>
          </div>

          {/* 分组命令结果列表 */}
          <div className="relative z-10 max-h-[min(420px,54vh)] overflow-y-auto py-2 px-2">
            {groupedList.length === 0 ? (
              <div className="py-12 text-center">
                <Sparkles className="w-5 h-5 text-slate-600 mx-auto mb-2" />
                <p className="text-[13px] text-slate-400">未找到匹配的命令或条目</p>
                <p className="text-[11px] text-slate-500 mt-1">
                  试试输入 &gt; 切动作、@ 找角色，或直接搜房间与项目名
                </p>
              </div>
            ) : (
              groupedList.map(({ group, entries }) => (
                <div key={group} className="mb-2 last:mb-0">
                  <div className="px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wider text-slate-500">
                    {group}
                  </div>
                  <div className="space-y-0.5">
                    {entries.map(({ item, flatIdx }) => {
                      const isActive = flatIdx === activeIndex;
                      return (
                        <button
                          key={item.id}
                          ref={(el) => {
                            if (el) rowRefs.current.set(flatIdx, el);
                            else rowRefs.current.delete(flatIdx);
                          }}
                          type="button"
                          onMouseEnter={() => setActiveIndex(flatIdx)}
                          onClick={() => {
                            onClose();
                            item.onSelect();
                          }}
                          className={`w-full px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-sky-400/14 text-white ring-1 ring-sky-400/35'
                              : 'text-slate-300 hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 border ${
                                isActive
                                  ? 'bg-sky-400/15 border-sky-400/35 text-sky-300'
                                  : 'bg-white/[0.04] border-white/8 text-slate-400'
                              }`}
                            >
                              {item.icon ?? <Sparkles className="w-3.5 h-3.5" />}
                            </span>
                            <div className="min-w-0">
                              <div className="text-[13px] font-medium truncate leading-tight">
                                {item.title}
                              </div>
                              {item.subtitle && (
                                <div className="text-[11px] text-slate-400 truncate mt-0.5 leading-tight">
                                  {item.subtitle}
                                </div>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {item.shortcut && (
                              <kbd className="optical-keycap-dark">{item.shortcut}</kbd>
                            )}
                            {isActive && (
                              <CornerDownLeft className="w-3.5 h-3.5 text-sky-400" />
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            )}
          </div>

          {/* 底部光学键帽操作提示条 */}
          <div className="relative z-10 h-[38px] px-4 border-t border-white/8 bg-white/[0.02] flex items-center justify-between text-[11px] text-slate-400">
            <div className="flex items-center gap-3">
              <span className="inline-flex items-center gap-1">
                <kbd className="optical-keycap-dark">↑</kbd>
                <kbd className="optical-keycap-dark">↓</kbd>
                <span>选择</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="optical-keycap-dark">↵</kbd>
                <span>执行</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <kbd className="optical-keycap-dark">ESC</kbd>
                <span>关闭</span>
              </span>
            </div>
            <span className="font-mono text-[10.5px] text-slate-500 tabular-nums">
              {flatList.length} 项可用
            </span>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

const SHORTCUT_GROUPS: Array<{
  title: string;
  rows: Array<{ keys: string[]; desc: string }>;
}> = [
  {
    title: '工作室快捷操作',
    rows: [
      { keys: ['⌘ / Ctrl', 'K'], desc: '打开快捷命令面板' },
      { keys: ['?'], desc: '打开 / 关闭本快捷键提示' },
      { keys: ['ESC'], desc: '关闭当前最顶层浮窗或抽屉' },
      { keys: ['双击浮窗顶栏'], desc: '把浮窗平滑复位回默认位置' },
    ],
  },
  {
    title: '3D 活工作室互动',
    rows: [
      { keys: ['按住拖小人'], desc: '拎起小人放到电脑桌 / 咖啡角 / 圆桌' },
      { keys: ['单击小人'], desc: '弹出小人名片，快速换模型或派小活' },
      { keys: ['拖小任务便签'], desc: '直接扔到任意小人身上派发执行' },
      { keys: ['⇧', 'M'], desc: '展开 / 收起右侧聊天栏' },
    ],
  },
  {
    title: '对话与方案技巧',
    rows: [
      { keys: ['Enter'], desc: '直接向工作室抛出你的想法或插话' },
      { keys: ['Shift', 'Enter'], desc: '输入框内换行' },
      { keys: ['点击小人头像'], desc: '勾选参会阵容或快速 @某位伙伴' },
      { keys: ['点击大白板'], desc: '随时打开方案文档并一键复制给任意 AI' },
    ],
  },
];

/**
 * 可拖动无遮罩机械键帽快捷键浮卡 (Stage V5)
 *
 * - 基于 DraggableWindow（tone="dark", backdrop="none"）：可边拖放一旁边操作软件练习；
 * - 彻底移除重复监听 `?` 的冲突 Bug（由 App.tsx 单点控制开关，Esc 由顶层窗口栈自动接管）。
 */
export function ShortcutHudModal({ open, onClose }: ShortcutHudModalProps) {
  return (
    <DraggableWindow
      id="shortcut-hud"
      open={open}
      onClose={onClose}
      persistKey="council_win_shortcuts_v5"
      defaultPosition="center"
      defaultSize={{ width: 580 }}
      minSize={{ width: 420, height: 280 }}
      resizable={false}
      backdrop="none"
      tone="dark"
      icon={
        <span className="w-7 h-7 rounded-lg bg-sky-400/15 border border-sky-400/30 text-sky-300 flex items-center justify-center">
          <Keyboard className="w-4 h-4" />
        </span>
      }
      title="键盘指挥与斜杠指令速查"
      subtitle="可拖到一旁对照操作 · 输入框聚焦时单键不误触发"
      bodyClassName="p-4"
    >
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
        {SHORTCUT_GROUPS.map((group, idx) => (
          <div
            key={group.title}
            className={`rounded-xl bg-white/[0.03] border border-white/8 p-3.5 ${
              idx === 2 ? 'md:col-span-2' : ''
            }`}
          >
            <div className="text-[11px] font-semibold text-sky-300/90 uppercase tracking-wider mb-2.5">
              {group.title}
            </div>
            <div
              className={
                idx === 2
                  ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5'
                  : 'space-y-2.5'
              }
            >
              {group.rows.map((row) => (
                <div
                  key={row.desc}
                  className="flex items-center justify-between gap-3 text-[12px]"
                >
                  <span className="text-slate-300">{row.desc}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    {row.keys.map((k) => (
                      <kbd key={k} className="optical-keycap-dark">
                        {k}
                      </kbd>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </DraggableWindow>
  );
}
