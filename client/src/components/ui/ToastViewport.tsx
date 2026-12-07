import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';
import { useStudioStore, type ToastItem } from '../../store/useStudioStore';

const TONE_STYLES: Record<
  ToastItem['tone'],
  { dot: string; icon: typeof Info; iconClass: string }
> = {
  info: { dot: 'bg-blue-500', icon: Info, iconClass: 'text-blue-600' },
  success: { dot: 'bg-emerald-500', icon: CheckCircle2, iconClass: 'text-emerald-600' },
  warning: { dot: 'bg-amber-500', icon: AlertTriangle, iconClass: 'text-amber-600' },
  error: { dot: 'bg-rose-500', icon: XCircle, iconClass: 'text-rose-600' },
};

/**
 * 暖瓷白液态玻璃轻通知栈（位于顶部悬浮栏下方安全区，轻柔不打扰 3D 活工作室）
 */
export function ToastViewport() {
  const toasts = useStudioStore((s) => s.toasts);
  const dismissToast = useStudioStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  const visible = toasts.slice(-3).reverse();

  return (
    <div
      aria-live="polite"
      className="fixed top-[68px] left-1/2 -translate-x-1/2 z-[340] w-[340px] max-w-[calc(100vw-2rem)] flex flex-col gap-2 pointer-events-none"
    >
      {visible.map((t) => {
        const meta = TONE_STYLES[t.tone];
        const Icon = meta.icon;

        return (
          <div
            key={t.id}
            className="pointer-events-auto relative warm-glass-strong animate-subtle-in overflow-hidden rounded-2xl px-3.5 py-2.5 flex items-start gap-2.5"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${meta.iconClass}`} />
            <div className="min-w-0 flex-1">
              <div className="text-[12.5px] font-semibold text-[#26201C] leading-snug">
                {t.title}
              </div>
              {t.description ? (
                <div className="text-[11px] text-[#786B61] leading-relaxed mt-0.5 line-clamp-2 break-words">
                  {t.description}
                </div>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="p-1 rounded-full text-[#786B61] hover:text-[#26201C] hover:bg-black/5 transition-colors shrink-0"
              aria-label="关闭通知"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
