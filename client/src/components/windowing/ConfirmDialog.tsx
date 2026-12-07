import { useEffect, type ReactNode } from 'react';
import { AlertTriangle, HelpCircle, Loader2 } from 'lucide-react';
import { DraggableWindow } from './DraggableWindow';

export interface ConfirmDialogProps {
  id?: string;
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

/**
 * 桌面级轻量可拖动确认弹窗（彻底消灭全站丑陋的原生 window.confirm）
 *
 * - 基于 DraggableWindow（backdrop="light", resizable={false}），支持标题栏轻拖；
 * - 支持 Enter 快捷确认与 Esc 自动取消。
 */
export function ConfirmDialog({
  id = 'global-confirm-dialog',
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Enter') {
        const tag = (e.target as HTMLElement | null)?.tagName;
        if (tag === 'BUTTON') return;
        e.preventDefault();
        void onConfirm();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, busy, onConfirm]);

  return (
    <DraggableWindow
      id={id}
      open={open}
      onClose={busy ? () => undefined : onCancel}
      title={title}
      icon={
        <span
          className={`w-6 h-6 rounded-lg flex items-center justify-center ${
            danger
              ? 'bg-rose-50 text-rose-600 border border-rose-200/80'
              : 'bg-blue-50 text-blue-600 border border-blue-200/80'
          }`}
        >
          {danger ? (
            <AlertTriangle className="w-3.5 h-3.5" />
          ) : (
            <HelpCircle className="w-3.5 h-3.5" />
          )}
        </span>
      }
      defaultPosition="center"
      defaultSize={{ width: 400 }}
      minSize={{ width: 320, height: 160 }}
      resizable={false}
      backdrop="light"
      tone="solid"
      bodyClassName="px-4 py-3.5"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="h-[32px] px-3.5 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-900/12 text-[12px] font-medium transition-colors active:scale-[0.98] disabled:opacity-50 cursor-pointer"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void onConfirm()}
            className={`h-[32px] px-4 rounded-xl text-white text-[12px] font-semibold inline-flex items-center gap-1.5 transition-all active:scale-[0.98] disabled:opacity-60 cursor-pointer shadow-xs ${
              danger
                ? 'bg-rose-600 hover:bg-rose-700'
                : 'bg-slate-900 hover:bg-blue-600'
            }`}
          >
            {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{confirmLabel}</span>
          </button>
        </div>
      }
    >
      {description ? (
        <div className="text-[12.5px] leading-relaxed text-slate-600">
          {description}
        </div>
      ) : (
        <p className="text-[12.5px] text-slate-600">请确认是否执行此操作。</p>
      )}
    </DraggableWindow>
  );
}
