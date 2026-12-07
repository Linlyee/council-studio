import { useId, type ReactNode } from 'react';
import {
  DraggableWindow,
  type DraggableWindowPositionPreset,
} from '../windowing';

interface ModalDrawerProps {
  id?: string;
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  widthClass?: string;
  defaultPosition?: DraggableWindowPositionPreset;
  backdrop?: 'none' | 'light';
  persistKey?: string;
  children: ReactNode;
  footer?: ReactNode;
}

function resolveWidthFromClass(widthClass?: string): number {
  if (!widthClass) return 600;
  if (widthClass.includes('max-w-3xl')) return 820;
  if (widthClass.includes('max-w-2xl')) return 720;
  if (widthClass.includes('max-w-xl')) return 600;
  if (widthClass.includes('max-w-lg')) return 540;
  if (widthClass.includes('max-w-md')) return 480;
  if (widthClass.includes('max-w-sm')) return 420;
  return 600;
}

/**
 * 桌面级可拖拽弹窗底座（V5 统一迁移至 DraggableWindow）：
 * - 全站编辑、新建、升格、预览、反馈窗口一键支持 1:1 自由拖动、五向缩放、点击置顶与双击复位
 * - 自动动态 z-index 与 165ms 柔和入退场，彻底消除旧版 z-50 倒挂与多抽屉互斥 Bug
 */
export function ModalDrawer({
  id,
  open,
  onClose,
  title,
  subtitle,
  widthClass = 'max-w-xl',
  defaultPosition = 'center',
  backdrop = 'light',
  persistKey,
  children,
  footer,
}: ModalDrawerProps) {
  const autoId = useId();
  const windowId = id || `modal-win-${autoId}`;
  const width = resolveWidthFromClass(widthClass);
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const defaultHeight = Math.min(660, Math.max(420, vh - 120));

  return (
    <DraggableWindow
      id={windowId}
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      defaultPosition={defaultPosition}
      defaultSize={{ width, height: defaultHeight }}
      minSize={{ width: Math.min(380, width), height: 320 }}
      maxSize={{ width: 1080, height: Math.max(560, vh - 48) }}
      resizable
      persistKey={persistKey}
      backdrop={backdrop}
      tone="solid"
      bodyClassName="px-6 py-5 bg-[#FAFBFD]"
      footer={
        footer ? (
          <div className="flex items-center justify-end gap-2.5 w-full">
            {footer}
          </div>
        ) : undefined
      }
    >
      {children}
    </DraggableWindow>
  );
}
