import type { RoomSseEvent } from '../../../shared/types';
import { appendRoomEvent, listRoomEventsAfter } from '../db';

export type RoomEventListener = (event: RoomSseEvent) => void;

/**
 * 进程内多路复用事件总线 + SQLite 事件日志（Last-Event-ID 断线补帧）。
 * - 高频 turn.delta 仅走内存 SSE 流，不落盘，避免 SQLite 写放大；
 * - 其余全部状态迁移、任务板更新、黑板快照与定稿交付事件先落 room_events 取自增 seq 后广播。
 */
class RoomEventBus {
  private listeners = new Map<string, Set<RoomEventListener>>();

  subscribe(roomId: string, listener: RoomEventListener): () => void {
    let set = this.listeners.get(roomId);
    if (!set) {
      set = new Set();
      this.listeners.set(roomId, set);
    }
    set.add(listener);

    return () => {
      const current = this.listeners.get(roomId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.listeners.delete(roomId);
      }
    };
  }

  publish(event: RoomSseEvent): RoomSseEvent {
    let enriched: RoomSseEvent = event;
    if (event.type !== 'turn.delta') {
      const seq = appendRoomEvent(event);
      enriched = { ...event, seq };
    }

    const set = this.listeners.get(event.roomId);
    if (set && set.size > 0) {
      for (const listener of set) {
        try {
          listener(enriched);
        } catch {
          // 单个前端断连不影响其他订阅者
        }
      }
    }
    return enriched;
  }

  replayAfter(roomId: string, afterSeq: number): RoomSseEvent[] {
    if (!Number.isFinite(afterSeq) || afterSeq < 0) return [];
    return listRoomEventsAfter(roomId, afterSeq, 300).map((item) => item.event);
  }
}

export const roomEventBus = new RoomEventBus();
