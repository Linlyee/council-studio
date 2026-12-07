import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

export interface OpticalSelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
  icon?: ReactNode;
}

interface OpticalSelectProps<T extends string = string> {
  value: T;
  options: Array<OpticalSelectOption<T>>;
  onChange: (value: T) => void;
  prefixIcon?: ReactNode;
  placeholder?: string;
  size?: 'xs' | 'sm';
  align?: 'left' | 'right';
  menuWidthClass?: string;
  className?: string;
  ariaLabel?: string;
  disabled?: boolean;
}

interface MenuCoords {
  top: number;
  left: number;
  minWidth: number;
  maxHeight: number;
  placement: 'bottom' | 'top';
}

/**
 * 桌面级光学自定义下拉选择器（V5 Portal + 自动视口上下翻转 Flip）
 * - 渲染至 document.body，彻底杜绝在弹窗/任务卡/滚动容器底部被 overflow 裁切
 * - 层级 z-[320] 永远浮于任意 DraggableWindow 与 ConfirmDialog 之上
 */
export function OpticalSelect<T extends string = string>({
  value,
  options,
  onChange,
  prefixIcon,
  placeholder = '请选择',
  size = 'sm',
  align = 'left',
  menuWidthClass = '',
  className = '',
  ariaLabel,
  disabled = false,
}: OpticalSelectProps<T>) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<MenuCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const selected = options.find((o) => o.value === value) ?? null;

  const updateCoords = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = 6;
    const preferredMaxH = 264;
    const spaceBelow = vh - rect.bottom - gap - 12;
    const spaceAbove = rect.top - gap - 12;
    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(
      120,
      Math.min(preferredMaxH, openUp ? spaceAbove : spaceBelow),
    );

    const estimatedW = Math.max(rect.width, 196);
    const rawLeft =
      align === 'right' ? rect.right - estimatedW : rect.left;
    const left = Math.max(10, Math.min(rawLeft, vw - estimatedW - 10));
    const top = openUp ? rect.top - gap : rect.bottom + gap;

    setCoords({
      top,
      left,
      minWidth: Math.max(rect.width, 184),
      maxHeight,
      placement: openUp ? 'top' : 'bottom',
    });
  }, [align]);

  useLayoutEffect(() => {
    if (!open) return;
    updateCoords();
  }, [open, updateCoords]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (menuRef.current?.contains(target)) return;
      setOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };

    const onExternalScroll = (e: Event) => {
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) {
        return;
      }
      setOpen(false);
    };

    window.addEventListener('mousedown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('resize', updateCoords);
    window.addEventListener('scroll', onExternalScroll, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('resize', updateCoords);
      window.removeEventListener('scroll', onExternalScroll, true);
    };
  }, [open, updateCoords]);

  const padClass =
    size === 'xs'
      ? 'px-2 py-1 text-[11px] rounded-lg'
      : 'px-2.5 py-1.5 text-[11.5px] rounded-[10px]';

  const menuStyle: CSSProperties | undefined = coords
    ? {
        position: 'fixed',
        top: coords.top,
        left: coords.left,
        minWidth: coords.minWidth,
        maxWidth: 'min(360px, calc(100vw - 20px))',
        maxHeight: coords.maxHeight,
        transform: coords.placement === 'top' ? 'translateY(-100%)' : undefined,
        zIndex: 320,
      }
    : undefined;

  return (
    <div className={`relative inline-block ${className}`}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={open}
        onClick={() => {
          if (disabled) return;
          setOpen((v) => !v);
        }}
        className={`tactile-btn w-full inline-flex items-center justify-between gap-1.5 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-900/10 hover:border-slate-900/18 text-slate-700 font-medium shadow-[0_1px_2px_rgba(15,23,42,0.03)] ${padClass}`}
      >
        <span className="inline-flex items-center gap-1.5 min-w-0">
          {prefixIcon ? <span className="text-slate-400 shrink-0">{prefixIcon}</span> : null}
          {selected?.icon ? <span className="shrink-0">{selected.icon}</span> : null}
          <span className="truncate">{selected ? selected.label : placeholder}</span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>

      {open && coords && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              data-optical-select-menu="true"
              style={menuStyle}
              className={`liquid-glass animate-subtle-in overflow-y-auto rounded-xl p-1 ${menuWidthClass}`}
            >
              {options.map((opt) => {
                const active = opt.value === value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => {
                      onChange(opt.value);
                      setOpen(false);
                    }}
                    className={`w-full text-left rounded-lg px-2.5 py-1.5 flex items-start justify-between gap-2 transition-colors ${
                      active
                        ? 'bg-blue-50/90 text-blue-700'
                        : 'text-slate-700 hover:bg-slate-900/5'
                    }`}
                  >
                    <div className="flex items-start gap-2 min-w-0">
                      {opt.icon ? <span className="mt-0.5 shrink-0">{opt.icon}</span> : null}
                      <div className="min-w-0">
                        <div className="text-[11.5px] font-medium leading-tight truncate flex items-center gap-1.5">
                          <span className="truncate">{opt.label}</span>
                          {opt.badge ? (
                            <span className="font-mono text-[9.5px] px-1 py-0.2 rounded bg-slate-100 text-slate-500 shrink-0">
                              {opt.badge}
                            </span>
                          ) : null}
                        </div>
                        {opt.description ? (
                          <div className="text-[10px] text-slate-500 leading-tight mt-0.5 line-clamp-1">
                            {opt.description}
                          </div>
                        ) : null}
                      </div>
                    </div>
                    {active ? (
                      <Check
                        className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5"
                        strokeWidth={2.5}
                      />
                    ) : null}
                  </button>
                );
              })}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}

interface LiquidSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  description?: string;
  icon?: ReactNode;
  className?: string;
}

/**
 * 液态胶囊弹簧开关（全站统一取代原生 checkbox）
 */
export function LiquidSwitch({
  checked,
  onChange,
  label,
  description,
  icon,
  className = '',
}: LiquidSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`tactile-btn inline-flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] bg-white hover:bg-slate-50 border border-slate-900/10 text-[11.5px] font-medium text-slate-700 select-none text-left ${className}`}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0">
        {icon ? <span className="shrink-0">{icon}</span> : null}
        <span className="min-w-0">
          {label ? <span className="block leading-snug">{label}</span> : null}
          {description ? (
            <span className="block text-[10.5px] font-normal text-slate-400 mt-0.5">
              {description}
            </span>
          ) : null}
        </span>
      </span>
      <span
        className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full transition-colors duration-200 ${
          checked ? 'bg-blue-600' : 'bg-slate-200'
        }`}
      >
        <span
          className={`inline-block h-[14px] w-[14px] rounded-full bg-white shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] ${
            checked ? 'translate-x-[16px]' : 'translate-x-[2px]'
          }`}
        />
      </span>
    </button>
  );
}
