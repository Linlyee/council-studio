import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useWindowZIndex } from './WindowManagerContext';
import './windowing.css';

export type DraggableWindowPositionPreset =
  | 'center'
  | 'right'
  | 'left'
  | 'bottom-right'
  | { x: number; y: number };

export interface DraggableWindowProps {
  id: string;
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  subtitle?: ReactNode;
  icon?: ReactNode;
  headerActions?: ReactNode;
  footer?: ReactNode;
  /** 初始位置预设：支持居中、偏右、偏左、右下、或锚定某屏幕坐标附近（自动避让视口边界） */
  defaultPosition?: DraggableWindowPositionPreset;
  defaultSize?: { width: number; height?: number };
  minSize?: { width: number; height: number };
  maxSize?: { width: number; height: number };
  resizable?: boolean;
  persistKey?: string;
  /** none=无黑罩可同时操作背后内容 | light=轻柔半透明罩点击外部可关闭（窗体本身依然可拖动） */
  backdrop?: 'none' | 'light';
  tone?: 'glass' | 'solid' | 'dark';
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
}

interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number | null;
}

type ResizeEdge = 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right';

const EXIT_ANIM_MS = 165;
const SAFE_EDGE = 12;
const DOCK_CLEARANCE = 76;
const TOPBAR_CLEARANCE = 56;
const FALLBACK_AUTO_HEIGHT = 360;

function clamp(val: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.max(min, Math.min(max, val));
}

function getViewport() {
  if (typeof window === 'undefined') {
    return { vw: 1280, vh: 800 };
  }
  return { vw: window.innerWidth, vh: window.innerHeight };
}

function clampRectToViewport(
  rect: WindowRect,
  minSize: { width: number; height: number },
  maxSize: { width: number; height: number },
  measuredHeight?: number,
): WindowRect {
  const { vw, vh } = getViewport();
  const maxW = Math.max(200, Math.min(maxSize.width, vw - SAFE_EDGE * 2));
  const maxH = Math.max(160, Math.min(maxSize.height, vh - SAFE_EDGE * 2));
  const width = Math.round(clamp(rect.width, Math.min(minSize.width, maxW), maxW));
  const height =
    rect.height === null
      ? null
      : Math.round(clamp(rect.height, Math.min(minSize.height, maxH), maxH));

  // 严格将整窗钳制在视口安全区内：x ∈ [12, max(12, vw - w - 12)], y ∈ [12, max(12, vh - h - 12)]
  const effectiveH =
    height ??
    Math.round(
      Math.min(maxH, Math.max(minSize.height, measuredHeight ?? FALLBACK_AUTO_HEIGHT)),
    );
  const minX = SAFE_EDGE;
  const maxX = Math.max(SAFE_EDGE, vw - width - SAFE_EDGE);
  const minY = SAFE_EDGE;
  const maxY = Math.max(SAFE_EDGE, vh - effectiveH - SAFE_EDGE);

  return {
    x: Math.round(clamp(rect.x, minX, maxX)),
    y: Math.round(clamp(rect.y, minY, maxY)),
    width,
    height,
  };
}

function computeDefaultRect(
  preset: DraggableWindowPositionPreset,
  defaultSize: { width: number; height?: number },
  minSize: { width: number; height: number },
  maxSize: { width: number; height: number },
): WindowRect {
  const { vw, vh } = getViewport();
  const maxW = Math.min(maxSize.width, vw - SAFE_EDGE * 2);
  const maxH = Math.min(maxSize.height, vh - TOPBAR_CLEARANCE - 24);
  const width = Math.round(
    clamp(defaultSize.width, Math.min(minSize.width, maxW), maxW),
  );
  const explicitH =
    defaultSize.height !== undefined
      ? Math.round(clamp(defaultSize.height, Math.min(minSize.height, maxH), maxH))
      : null;
  const estH = explicitH ?? Math.min(440, Math.round(vh * 0.62));

  let x = Math.round((vw - width) / 2);
  let y = Math.round(Math.max(TOPBAR_CLEARANCE, (vh - estH) / 2));

  if (preset === 'right') {
    x = vw - width - 18;
    y = TOPBAR_CLEARANCE + 6;
  } else if (preset === 'left') {
    // 避开宽屏左侧边栏并保留舒展呼吸空间
    const leftBase = vw >= 1100 ? 242 : 18;
    x = Math.min(leftBase, Math.max(SAFE_EDGE, vw - width - SAFE_EDGE));
    y = TOPBAR_CLEARANCE + 6;
  } else if (preset === 'bottom-right') {
    x = vw - width - 18;
    y = Math.max(TOPBAR_CLEARANCE, vh - estH - DOCK_CLEARANCE);
  } else if (typeof preset === 'object' && preset !== null) {
    // 锚定到指定点（如 3D 小人身旁）：优先放右侧，若右侧空间不足则自动翻到左侧
    const preferRightX = preset.x + 26;
    const preferLeftX = preset.x - width - 26;
    if (preferRightX + width + SAFE_EDGE <= vw) {
      x = preferRightX;
    } else if (preferLeftX >= SAFE_EDGE) {
      x = preferLeftX;
    } else {
      x = clamp(preset.x - width / 2, SAFE_EDGE, vw - width - SAFE_EDGE);
    }
    y = clamp(
      preset.y - Math.round(estH * 0.42),
      TOPBAR_CLEARANCE,
      Math.max(TOPBAR_CLEARANCE, vh - estH - DOCK_CLEARANCE),
    );
  }

  return clampRectToViewport({ x, y, width, height: explicitH }, minSize, maxSize);
}

function loadPersistedRect(
  persistKey: string | undefined,
  minSize: { width: number; height: number },
  maxSize: { width: number; height: number },
): WindowRect | null {
  if (!persistKey || typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(persistKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<WindowRect>;
    if (typeof parsed.x !== 'number' || typeof parsed.y !== 'number' || typeof parsed.width !== 'number') {
      return null;
    }
    return clampRectToViewport(
      {
        x: parsed.x,
        y: parsed.y,
        width: parsed.width,
        height: typeof parsed.height === 'number' ? parsed.height : null,
      },
      minSize,
      maxSize,
    );
  } catch {
    return null;
  }
}

function savePersistedRect(persistKey: string | undefined, rect: WindowRect): void {
  if (!persistKey || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(persistKey, JSON.stringify(rect));
  } catch {
    // 忽略存储配额限制
  }
}

/**
 * 统一 macOS 级可拖动桌面窗口底座 (DraggableWindow)
 *
 * - Portal 渲染至 document.body，永不受父级 overflow/transform 裁切干扰；
 * - 全程 setPointerCapture + 拖动禁选文本 + 1:1 绝对跟手平移（零松手飘滑、零强制吸附跳变）；
 * - 支持五向边缘/底角平滑缩放、双击标题栏自动复位、点击任意位置自动置顶；
 * - 内置 170ms 平滑入场与退场动画，按 Esc 仅关闭当前最顶层活跃窗口。
 */
export function DraggableWindow({
  id,
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerActions,
  footer,
  defaultPosition = 'center',
  defaultSize = { width: 440 },
  minSize = { width: 280, height: 220 },
  maxSize = { width: 920, height: 780 },
  resizable = true,
  persistKey,
  backdrop = 'none',
  tone = 'glass',
  className = '',
  bodyClassName = '',
  children,
}: DraggableWindowProps) {
  const priority = backdrop === 'light' ? 'modal' : 'floating';
  const { zIndex, backdropOverlayZ, isActive, isTopmost, bringToFront } =
    useWindowZIndex(id, open, priority);

  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  const [isInteracting, setIsInteracting] = useState(false);

  const [rect, setRect] = useState<WindowRect>(() => {
    const saved = loadPersistedRect(persistKey, minSize, maxSize);
    if (saved) return saved;
    return computeDefaultRect(defaultPosition, defaultSize, minSize, maxSize);
  });

  const rectRef = useRef(rect);
  rectRef.current = rect;
  const windowElRef = useRef<HTMLDivElement>(null);
  const activeCleanupRef = useRef<(() => void) | null>(null);
  const prevOpenRef = useRef(false);

  // 入场 / 退场平滑生命周期（165ms 退场过渡后再卸载）
  useEffect(() => {
    if (open) {
      setMounted(true);
      const raf1 = window.requestAnimationFrame(() => {
        setVisible(true);
      });
      return () => window.cancelAnimationFrame(raf1);
    }

    setVisible(false);
    const timer = window.setTimeout(() => {
      setMounted(false);
    }, EXIT_ANIM_MS);
    return () => window.clearTimeout(timer);
  }, [open]);

  // 每次从未打开变为打开时（若未持久化或锚点坐标更新），严格钳制并计算最自然的屏幕定位
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (!open) return;

    const boundsMin = { width: minSize.width, height: minSize.height };
    const boundsMax = { width: maxSize.width, height: maxSize.height };

    if (!wasOpen) {
      const saved = loadPersistedRect(persistKey, boundsMin, boundsMax);
      const nextRect = saved
        ? clampRectToViewport(saved, boundsMin, boundsMax)
        : computeDefaultRect(defaultPosition, defaultSize, boundsMin, boundsMax);
      rectRef.current = nextRect;
      setRect(nextRect);
      if (saved && persistKey) {
        savePersistedRect(persistKey, nextRect);
      }

      // 挂载后按真实渲染高度二次校验，防止自动高度弹窗下边缘或右边越出安全区
      const raf = window.requestAnimationFrame(() => {
        const measuredH = windowElRef.current?.getBoundingClientRect().height;
        if (!measuredH || measuredH <= 0) return;
        setRect((prev) => {
          const clamped = clampRectToViewport(prev, boundsMin, boundsMax, measuredH);
          if (
            clamped.x === prev.x &&
            clamped.y === prev.y &&
            clamped.width === prev.width &&
            clamped.height === prev.height
          ) {
            return prev;
          }
          rectRef.current = clamped;
          return clamped;
        });
      });
      return () => window.cancelAnimationFrame(raf);
    }

    // 锚点型窗口（如点击不同小人）在已打开状态下坐标变化时，平滑定位到新锚点
    if (!persistKey && typeof defaultPosition === 'object' && defaultPosition !== null) {
      const nextRect = computeDefaultRect(defaultPosition, defaultSize, boundsMin, boundsMax);
      rectRef.current = nextRect;
      setRect(nextRect);
    }
  }, [
    open,
    persistKey,
    typeof defaultPosition === 'object' && defaultPosition !== null
      ? defaultPosition.x
      : defaultPosition,
    typeof defaultPosition === 'object' && defaultPosition !== null
      ? defaultPosition.y
      : null,
  ]);

  // 卸载时强制兜底释放拖拽/缩放捕获并恢复页面文本可选
  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  const minW = minSize.width;
  const minH = minSize.height;
  const maxW = maxSize.width;
  const maxH = maxSize.height;

  // 视口缩放时自动严格钳制窗体坐标与宽高在视口安全区内
  useEffect(() => {
    if (!mounted || typeof window === 'undefined') return;
    const onResize = () => {
      const measuredH = windowElRef.current?.getBoundingClientRect().height;
      setRect((prev) => {
        const clamped = clampRectToViewport(
          prev,
          { width: minW, height: minH },
          { width: maxW, height: maxH },
          measuredH,
        );
        rectRef.current = clamped;
        return clamped;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [mounted, minW, minH, maxW, maxH]);

  // 按 Esc 仅关闭当前处于最顶层焦点的单个窗口
  useEffect(() => {
    if (!open || !isTopmost) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, isTopmost, onClose]);

  // 双击标题栏平滑复位默认位置与尺寸
  const handleResetGeometry = useCallback(() => {
    const next = computeDefaultRect(defaultPosition, defaultSize, minSize, maxSize);
    setRect(next);
    savePersistedRect(persistKey, next);
  }, [defaultPosition, defaultSize, minSize, maxSize, persistKey]);

  // 标题栏 1:1 绝对跟手拖拽（setPointerCapture + 禁选文本 + 零飘滑）
  const handleDragStart = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, a, input, textarea, select, [data-no-drag="true"]')) {
        return;
      }

      e.preventDefault();
      bringToFront();
      activeCleanupRef.current?.();

      const captureTarget = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        captureTarget.setPointerCapture(pointerId);
      } catch {
        // 忽略极端合成事件场景
      }

      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
      setIsInteracting(true);

      const startX = e.clientX;
      const startY = e.clientY;
      const originX = rectRef.current.x;
      const originY = rectRef.current.y;
      const boundsMin = { width: minW, height: minH };
      const boundsMax = { width: maxW, height: maxH };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const measuredH = windowElRef.current?.getBoundingClientRect().height;
        const next = clampRectToViewport(
          {
            ...rectRef.current,
            x: originX + dx,
            y: originY + dy,
          },
          boundsMin,
          boundsMax,
          measuredH,
        );
        rectRef.current = next;
        setRect(next);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        try {
          if (captureTarget.hasPointerCapture(pointerId)) {
            captureTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // 忽略已释放
        }
        document.body.style.userSelect = prevUserSelect;
        activeCleanupRef.current = null;
        setIsInteracting(false);
        const measuredH = windowElRef.current?.getBoundingClientRect().height;
        const finalClamped = clampRectToViewport(
          rectRef.current,
          boundsMin,
          boundsMax,
          measuredH,
        );
        rectRef.current = finalClamped;
        setRect(finalClamped);
        savePersistedRect(persistKey, finalClamped);
      };

      activeCleanupRef.current = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [bringToFront, minW, minH, maxW, maxH, persistKey],
  );

  // 五方向丝滑缩放（左 / 右 / 下 / 左下 / 右下，监听挂载至 window 防止快速甩出抓手丢事件）
  const handleResizeStart = useCallback(
    (edge: ResizeEdge) => (e: ReactPointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !resizable) return;
      e.preventDefault();
      e.stopPropagation();
      bringToFront();
      activeCleanupRef.current?.();

      const captureTarget = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        captureTarget.setPointerCapture(pointerId);
      } catch {
        // 忽略
      }

      const prevUserSelect = document.body.style.userSelect;
      document.body.style.userSelect = 'none';
      setIsInteracting(true);

      const measuredHeight =
        rectRef.current.height ??
        windowElRef.current?.getBoundingClientRect().height ??
        minH;

      const startX = e.clientX;
      const startY = e.clientY;
      const startRect: WindowRect = {
        ...rectRef.current,
        height: Math.round(measuredHeight),
      };
      const boundsMin = { width: minW, height: minH };
      const boundsMax = { width: maxW, height: maxH };

      const onMove = (ev: PointerEvent) => {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        const { vw, vh } = getViewport();
        const limitW = Math.min(maxW, vw - SAFE_EDGE * 2);
        const limitH = Math.min(maxH, vh - SAFE_EDGE * 2);

        let nextX = startRect.x;
        let nextW = startRect.width;
        let nextH = startRect.height ?? measuredHeight;

        if (edge === 'left' || edge === 'bottom-left') {
          const desiredW = clamp(startRect.width - dx, minW, limitW);
          nextX = startRect.x + (startRect.width - desiredW);
          nextW = desiredW;
        }
        if (edge === 'right' || edge === 'bottom-right') {
          nextW = clamp(startRect.width + dx, minW, limitW);
        }
        if (edge === 'bottom' || edge === 'bottom-left' || edge === 'bottom-right') {
          nextH = clamp((startRect.height ?? measuredHeight) + dy, minH, limitH);
        }

        const clamped = clampRectToViewport(
          { x: nextX, y: startRect.y, width: nextW, height: nextH },
          boundsMin,
          boundsMax,
        );
        rectRef.current = clamped;
        setRect(clamped);
      };

      const finish = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', finish);
        window.removeEventListener('pointercancel', finish);
        try {
          if (captureTarget.hasPointerCapture(pointerId)) {
            captureTarget.releasePointerCapture(pointerId);
          }
        } catch {
          // 忽略
        }
        document.body.style.userSelect = prevUserSelect;
        activeCleanupRef.current = null;
        setIsInteracting(false);
        const finalClamped = clampRectToViewport(
          rectRef.current,
          boundsMin,
          boundsMax,
        );
        rectRef.current = finalClamped;
        setRect(finalClamped);
        savePersistedRect(persistKey, finalClamped);
      };

      activeCleanupRef.current = finish;
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', finish);
      window.addEventListener('pointercancel', finish);
    },
    [resizable, bringToFront, minW, minH, maxW, maxH, persistKey],
  );

  if (!mounted || typeof document === 'undefined') return null;

  const surfaceClass =
    tone === 'dark'
      ? 'desktop-window-surface-dark text-slate-100'
      : tone === 'solid'
        ? 'desktop-window-surface-solid text-slate-900'
        : 'desktop-window-surface-glass text-slate-900';

  const headerBorderClass =
    tone === 'dark'
      ? 'border-b border-white/10 bg-white/[0.03]'
      : tone === 'solid'
        ? 'border-b border-slate-900/8 bg-slate-50/70'
        : 'border-b border-slate-900/8 bg-white/45';

  const footerBorderClass =
    tone === 'dark'
      ? 'border-t border-white/10 bg-white/[0.02]'
      : 'border-t border-slate-900/8 bg-slate-50/65';

  const content = (
    <>
      {/* 可选轻柔半透明遮罩（点击外部关闭，同时不影响窗体本体继续自由拖动！） */}
      {backdrop === 'light' && (
        <div
          aria-hidden="true"
          data-visible={visible ? 'true' : 'false'}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
          style={{ zIndex: backdropOverlayZ }}
          className="desktop-window-backdrop fixed inset-0 bg-slate-950/24 backdrop-blur-[2px]"
        />
      )}

      {/* 视口绝对定位定位壳（1:1 跟手 translate3d，不叠加 scale 动画防坐标偏移） */}
      <div
        role="dialog"
        data-draggable-window-id={id}
        aria-modal={backdrop === 'light' ? 'true' : undefined}
        onPointerDownCapture={bringToFront}
        style={{
          zIndex,
          left: 0,
          top: 0,
          width: rect.width,
          height: rect.height ?? undefined,
          maxHeight: rect.height === null ? 'calc(100vh - 96px)' : undefined,
          transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
        }}
        className="fixed flex flex-col"
      >
        {/* 独立入退场动效与材质表面层 */}
        <div
          ref={windowElRef}
          data-visible={visible ? 'true' : 'false'}
          data-focused={isActive ? 'true' : 'false'}
          data-interacting={isInteracting ? 'true' : 'false'}
          className={`desktop-window-anim-layer ${surfaceClass} relative flex flex-col w-full h-full max-h-[inherit] rounded-2xl overflow-hidden ${className}`}
        >
          {/* 暗色窗专属极克制 15% 顶部光学冷白微弧 */}
          {tone === 'dark' && (
            <span aria-hidden="true" className="optical-specular-arc" />
          )}

          {/* 统一桌面可拖动标题栏（双击自动还原默认位置与大小） */}
          <div
            onPointerDown={handleDragStart}
            onDoubleClick={handleResetGeometry}
            title="拖动移动窗口 · 双击复位"
            className={`relative z-10 min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2 shrink-0 select-none cursor-grab active:cursor-grabbing ${headerBorderClass}`}
          >
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {icon && <span className="shrink-0 flex items-center">{icon}</span>}
              <div className="min-w-0 flex-1">
                <div
                  className={`text-[13px] font-semibold truncate leading-tight ${
                    tone === 'dark' ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {title}
                </div>
                {subtitle ? (
                  <div
                    className={`text-[10.5px] truncate leading-tight mt-0.5 ${
                      tone === 'dark' ? 'text-slate-400' : 'text-slate-500'
                    }`}
                  >
                    {subtitle}
                  </div>
                ) : null}
              </div>
            </div>

            <div
              data-no-drag="true"
              className="flex items-center gap-1 shrink-0"
            >
              {headerActions}
              <button
                type="button"
                onClick={onClose}
                aria-label="关闭窗口"
                className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
                  tone === 'dark'
                    ? 'text-slate-400 hover:text-white hover:bg-white/10'
                    : 'text-slate-400 hover:text-slate-800 hover:bg-slate-900/6'
                }`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* 窗体主体内容区 */}
          <div
            className={`relative z-10 flex-1 min-h-0 flex flex-col overflow-auto ${bodyClassName}`}
          >
            {children}
          </div>

          {/* 可选底部操作栏 */}
          {footer ? (
            <div className={`relative z-10 px-4 py-2.5 shrink-0 ${footerBorderClass}`}>
              {footer}
            </div>
          ) : null}

          {/* 五方向隐形平滑缩放边缘与底角热区 */}
          {resizable && (
            <>
              <div
                data-resize-handle="left"
                onPointerDown={handleResizeStart('left')}
                className="absolute left-0 top-11 bottom-4 w-2 z-20 cursor-ew-resize hover:bg-sky-400/25 transition-colors"
              />
              <div
                data-resize-handle="right"
                onPointerDown={handleResizeStart('right')}
                className="absolute right-0 top-11 bottom-4 w-2 z-20 cursor-ew-resize hover:bg-sky-400/25 transition-colors"
              />
              <div
                data-resize-handle="bottom"
                onPointerDown={handleResizeStart('bottom')}
                className="absolute left-4 right-4 bottom-0 h-2 z-20 cursor-ns-resize hover:bg-sky-400/25 transition-colors"
              />
              <div
                data-resize-handle="bottom-left"
                onPointerDown={handleResizeStart('bottom-left')}
                className="absolute left-0 bottom-0 w-4 h-4 z-20 cursor-nesw-resize"
              />
              <div
                data-resize-handle="bottom-right"
                onPointerDown={handleResizeStart('bottom-right')}
                className="absolute right-0 bottom-0 w-5 h-5 z-20 cursor-nwse-resize flex items-end justify-end p-1.5 group"
              >
                <span
                  className={`w-2.5 h-2.5 border-r-[1.5px] border-b-[1.5px] rounded-br-[2px] transition-colors ${
                    tone === 'dark'
                      ? 'border-white/28 group-hover:border-sky-400'
                      : 'border-slate-400/55 group-hover:border-blue-500'
                  }`}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );

  return createPortal(content, document.body);
}
