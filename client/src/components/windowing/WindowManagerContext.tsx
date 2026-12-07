import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export type WindowPriority = 'floating' | 'modal';

interface WindowEntry {
  id: string;
  priority: WindowPriority;
  zIndex: number;
}

export interface WindowManagerContextValue {
  activeWindowId: string | null;
  hasOpenModal: boolean;
  registerWindow: (id: string, priority?: WindowPriority) => number;
  unregisterWindow: (id: string) => void;
  bringToFront: (id: string, priority?: WindowPriority) => number;
  getZIndex: (id: string, priority?: WindowPriority) => number;
  isTopmostWindow: (id: string) => boolean;
}

const BASE_FLOATING_Z = 110;
const BASE_MODAL_Z = 220;

const WindowManagerContext = createContext<WindowManagerContextValue | null>(null);

/**
 * 全局桌面窗口管理上下文（WindowManagerProvider）
 *
 * - 统一管理全站所有可拖动浮动窗与轻量模态窗的动态递增 zIndex 栈；
 * - 点击任意窗体自动 bringToFront(id) 置顶，彻底消灭硬编码 zIndex 互相压盖；
 * - 精确维护 hasOpenModal 与 document.documentElement.dataset.modalOpen，避免多模态窗互相覆盖。
 */
export function WindowManagerProvider({ children }: { children: ReactNode }) {
  const floatingCounterRef = useRef(BASE_FLOATING_Z);
  const modalCounterRef = useRef(BASE_MODAL_Z);
  const [windows, setWindows] = useState<Map<string, WindowEntry>>(() => new Map());

  const allocateZ = useCallback((priority: WindowPriority): number => {
    if (priority === 'modal') {
      modalCounterRef.current += 2;
      return modalCounterRef.current;
    }
    floatingCounterRef.current += 2;
    return floatingCounterRef.current;
  }, []);

  const normalizeFloatingIfNeeded = useCallback(
    (entries: Map<string, WindowEntry>): Map<string, WindowEntry> => {
      if (floatingCounterRef.current < BASE_MODAL_Z - 8) return entries;
      const floatingEntries = Array.from(entries.values())
        .filter((e) => e.priority === 'floating')
        .sort((a, b) => a.zIndex - b.zIndex);
      const next = new Map(entries);
      let cursor = BASE_FLOATING_Z;
      for (const item of floatingEntries) {
        cursor += 2;
        next.set(item.id, { ...item, zIndex: cursor });
      }
      floatingCounterRef.current = cursor;
      return next;
    },
    [],
  );

  const registerWindow = useCallback(
    (id: string, priority: WindowPriority = 'floating'): number => {
      let nextZ = allocateZ(priority);
      setWindows((prev) => {
        const base = normalizeFloatingIfNeeded(prev);
        if (priority === 'floating' && nextZ >= BASE_MODAL_Z - 4) {
          floatingCounterRef.current += 2;
          nextZ = floatingCounterRef.current;
        }
        const next = new Map(base);
        next.set(id, { id, priority, zIndex: nextZ });
        return next;
      });
      return nextZ;
    },
    [allocateZ, normalizeFloatingIfNeeded],
  );

  const unregisterWindow = useCallback((id: string) => {
    setWindows((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Map(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const bringToFront = useCallback(
    (id: string, priorityOverride?: WindowPriority): number => {
      let assigned = BASE_FLOATING_Z;
      setWindows((prev) => {
        const existing = prev.get(id);
        const prio = priorityOverride ?? existing?.priority ?? 'floating';
        // 若已在同优先级最顶层则无需重分配 zIndex，避免无效重渲染
        let maxSamePrio = -1;
        for (const entry of prev.values()) {
          if (entry.priority === prio && entry.zIndex > maxSamePrio) {
            maxSamePrio = entry.zIndex;
          }
        }
        if (existing && existing.priority === prio && existing.zIndex === maxSamePrio) {
          assigned = existing.zIndex;
          return prev;
        }
        const base = normalizeFloatingIfNeeded(prev);
        const nextZ = allocateZ(prio);
        assigned = nextZ;
        const next = new Map(base);
        next.set(id, { id, priority: prio, zIndex: nextZ });
        return next;
      });
      return assigned;
    },
    [allocateZ, normalizeFloatingIfNeeded],
  );

  const { activeWindowId, hasOpenModal } = useMemo(() => {
    let topEntry: WindowEntry | null = null;
    let modalFound = false;
    for (const entry of windows.values()) {
      if (entry.priority === 'modal') modalFound = true;
      if (!topEntry || entry.zIndex > topEntry.zIndex) {
        topEntry = entry;
      }
    }
    return {
      activeWindowId: topEntry?.id ?? null,
      hasOpenModal: modalFound,
    };
  }, [windows]);

  // 单点同步全局模态标记，供快捷键与底层景深动效安全判断
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.dataset.modalOpen = hasOpenModal ? 'true' : 'false';
    return () => {
      document.documentElement.dataset.modalOpen = 'false';
    };
  }, [hasOpenModal]);

  const getZIndex = useCallback(
    (id: string, priority: WindowPriority = 'floating'): number => {
      const found = windows.get(id);
      if (found) return found.zIndex;
      return priority === 'modal' ? BASE_MODAL_Z : BASE_FLOATING_Z;
    },
    [windows],
  );

  const isTopmostWindow = useCallback(
    (id: string): boolean => activeWindowId === id,
    [activeWindowId],
  );

  const value = useMemo<WindowManagerContextValue>(
    () => ({
      activeWindowId,
      hasOpenModal,
      registerWindow,
      unregisterWindow,
      bringToFront,
      getZIndex,
      isTopmostWindow,
    }),
    [
      activeWindowId,
      hasOpenModal,
      registerWindow,
      unregisterWindow,
      bringToFront,
      getZIndex,
      isTopmostWindow,
    ],
  );

  return (
    <WindowManagerContext.Provider value={value}>
      {children}
    </WindowManagerContext.Provider>
  );
}

/** 获取全局窗口管理器（允许未包裹 Provider 时安全返回 null 并由 Hook 降级） */
export function useOptionalWindowManager(): WindowManagerContextValue | null {
  return useContext(WindowManagerContext);
}

export function useWindowManager(): WindowManagerContextValue {
  const ctx = useContext(WindowManagerContext);
  if (!ctx) {
    throw new Error('useWindowManager must be used within WindowManagerProvider');
  }
  return ctx;
}

// 模块级兜底计数器：确保在未包裹 Provider 的孤立测试环境中依然具备基础叠层能力
let fallbackFloatingZ = BASE_FLOATING_Z;
let fallbackModalZ = BASE_MODAL_Z;

/**
 * 窗口层级与焦点管理 Hook
 *
 * - 打开时自动注册并置顶；
 * - 关闭时自动注销释放焦点给下层窗口；
 * - 返回实时 zIndex、backdropOverlayZ、isActive、isTopmost 与 bringToFront。
 */
export function useWindowZIndex(
  id: string,
  open: boolean,
  priority: WindowPriority = 'floating',
) {
  const manager = useOptionalWindowManager();
  const registerFn = manager?.registerWindow;
  const unregisterFn = manager?.unregisterWindow;
  const bringFn = manager?.bringToFront;

  const [fallbackZ, setFallbackZ] = useState<number>(() =>
    priority === 'modal' ? BASE_MODAL_Z : BASE_FLOATING_Z,
  );

  // 仅依赖引用恒定的 registerFn / unregisterFn，绝不依赖随 windows state 变化的 manager 对象
  useEffect(() => {
    if (!open) return;
    if (registerFn && unregisterFn) {
      registerFn(id, priority);
      return () => {
        unregisterFn(id);
      };
    }
    if (priority === 'modal') {
      fallbackModalZ += 2;
      setFallbackZ(fallbackModalZ);
    } else {
      fallbackFloatingZ += 2;
      setFallbackZ(fallbackFloatingZ);
    }
    return undefined;
  }, [id, open, priority, registerFn, unregisterFn]);

  const bringToFront = useCallback(() => {
    if (bringFn) {
      bringFn(id, priority);
      return;
    }
    if (priority === 'modal') {
      fallbackModalZ += 2;
      setFallbackZ(fallbackModalZ);
    } else {
      fallbackFloatingZ += 2;
      setFallbackZ(fallbackFloatingZ);
    }
  }, [id, priority, bringFn]);

  const zIndex = manager ? manager.getZIndex(id, priority) : fallbackZ;
  const isTopmost = manager ? manager.isTopmostWindow(id) : open;

  return {
    zIndex,
    backdropOverlayZ: Math.max(1, zIndex - 1),
    isActive: isTopmost,
    isTopmost,
    bringToFront,
  };
}
