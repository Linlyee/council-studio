import './windowing.css';

export {
  WindowManagerProvider,
  useWindowManager,
  useOptionalWindowManager,
  useWindowZIndex,
  type WindowPriority,
  type WindowManagerContextValue,
} from './WindowManagerContext';

export {
  DraggableWindow,
  type DraggableWindowProps,
  type DraggableWindowPositionPreset,
} from './DraggableWindow';

export {
  ConfirmDialog,
  type ConfirmDialogProps,
} from './ConfirmDialog';
