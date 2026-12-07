import { useEffect } from 'react';
import type { RoomSseEvent } from '@shared/types';
import { useStudioStore } from '../store/useStudioStore';

const NAMED_EVENTS: ReadonlyArray<RoomSseEvent['type']> = [
  'run.stage_changed',
  'board.task_updated',
  'turn.started',
  'turn.delta',
  'turn.completed',
  'run.hitl_required',
  'blackboard.updated',
  'office.actor_state',
  'proposal.version_updated',
  'task.updated',
  'task.deleted',
  'office.reaction',
  'participant.updated',
  'handoff.published',
  'run.error',
];

/**
 * 订阅指定讨论室的多路复用 SSE 事件流：
 * - 同时兼容默认 `message` 通道与具名事件 `event: <type>`，确保前后端解耦稳健；
 * - 断线自动重连，并在重连后静默同步一次房间快照，防止漏帧。
 */
export function useRoomStream(roomId: string | null) {
  const applySseEvent = useStudioStore((s) => s.applySseEvent);
  const setSseStatus = useStudioStore((s) => s.setSseStatus);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);

  useEffect(() => {
    if (!roomId) {
      setSseStatus('idle');
      return;
    }

    let closed = false;
    let resyncTimer: number | null = null;
    setSseStatus('connecting');

    const scheduleResync = (delayMs = 220) => {
      if (closed) return;
      if (resyncTimer !== null) {
        window.clearTimeout(resyncTimer);
      }
      resyncTimer = window.setTimeout(() => {
        resyncTimer = null;
        if (!closed) {
          void refreshActiveRoom();
        }
      }, delayMs);
    };

    const url = `/api/rooms/${encodeURIComponent(roomId)}/stream`;
    const es = new EventSource(url);

    const handleRawData = (raw: string) => {
      if (closed || !raw) return;
      try {
        const parsed = JSON.parse(raw) as RoomSseEvent;
        if (parsed && typeof parsed === 'object' && 'type' in parsed) {
          applySseEvent(parsed);
          // 关键阶段/白板/定稿边界触发防抖快照兜底，确保所有并行流式卡片 100% 收敛
          if (
            parsed.type === 'proposal.version_updated' ||
            parsed.type === 'handoff.published' ||
            (parsed.type === 'run.stage_changed' &&
              (parsed.stage === 'ROUNDTABLE_DEBATE' ||
                parsed.stage === 'CROSS_REVIEW' ||
                parsed.stage === 'SYNTHESIZE' ||
                parsed.stage === 'FINALIZED' ||
                parsed.stage === 'ABORTED' ||
                parsed.stage === 'FAILED'))
          ) {
            scheduleResync(220);
          }
        }
      } catch {
        // 忽略心跳或非 JSON 注释帧
      }
    };

    es.onopen = () => {
      if (closed) return;
      setSseStatus('connected');
      // 每次连接建立（含首次连接与断线重连）均静默拉取最新快照，堵住建连窗口期漏事件竞态
      scheduleResync(60);
    };

    es.onmessage = (evt) => {
      handleRawData(evt.data);
    };

    const namedListener = (evt: Event) => {
      const msg = evt as MessageEvent<string>;
      handleRawData(msg.data);
    };

    for (const type of NAMED_EVENTS) {
      es.addEventListener(type, namedListener);
    }

    es.onerror = () => {
      if (closed) return;
      if (es.readyState === EventSource.CONNECTING) {
        setSseStatus('reconnecting');
      } else {
        setSseStatus('error');
      }
    };

    return () => {
      closed = true;
      if (resyncTimer !== null) {
        window.clearTimeout(resyncTimer);
      }
      for (const type of NAMED_EVENTS) {
        es.removeEventListener(type, namedListener);
      }
      es.close();
      setSseStatus('idle');
    };
  }, [roomId, applySseEvent, setSseStatus, refreshActiveRoom]);
}
