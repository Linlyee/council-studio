import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { REACTION_META, type RoomReactionDTO } from '@shared/types';
import './office-animations.css';

export interface StageReactionLayerProps {
  reactions: RoomReactionDTO[];
  actorPositions: Record<string, { xPct: number; yPct: number }>;
}

interface ActiveBurst {
  reaction: RoomReactionDTO;
  xPct: number;
  yPct: number;
  driftOffset: number;
}

const BURST_LIFETIME_MS = 3200;

/** 根据 reaction.id 生成轻微水平错落偏移，避免连发多条表情完全重叠 */
function getStableOffset(id: string): number {
  let sum = 0;
  for (let i = 0; i < id.length; i += 1) {
    sum += id.charCodeAt(i);
  }
  return ((sum % 7) - 3) * 2.2;
}

/**
 * 3D 办公室舞台漂浮 Reaction 互动暖光粒子层 (Warm 3D Living Studio)
 *
 * - 切入房间首次挂载时仅记录历史记录为已见，绝不重放旧粒子；
 * - 之后收到任何新增 Reaction 事件（👏 / 🔥 / ☕ / ⚠️），立刻在被点小人头顶
 *   （或办公室中央上方）绽放暖光微涟漪、飘升可爱毛玻璃互动徽章与伴飞暖星尘。
 */
export function StageReactionLayer({
  reactions,
  actorPositions,
}: StageReactionLayerProps) {
  const [bursts, setBursts] = useState<ActiveBurst[]>([]);
  const seenIdsRef = useRef<Set<string>>(new Set());
  const initializedRef = useRef(false);
  const timersRef = useRef<Map<string, number>>(new Map());
  const positionsRef = useRef(actorPositions);
  positionsRef.current = actorPositions;

  // 卸载时清理所有未到期的定时器
  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  useEffect(() => {
    // 首次挂载（含切换房间重新挂载）时，将已有历史反应全部标记为已见，彻底不重放旧粒子
    if (!initializedRef.current) {
      initializedRef.current = true;
      for (const r of reactions) {
        seenIdsRef.current.add(r.id);
      }
      return;
    }

    const newlyArrived: RoomReactionDTO[] = [];
    for (const r of reactions) {
      if (!seenIdsRef.current.has(r.id)) {
        seenIdsRef.current.add(r.id);
        newlyArrived.push(r);
      }
    }

    if (newlyArrived.length === 0) return;

    const createdBursts = newlyArrived.map((r) =>
      buildBurst(r, positionsRef.current),
    );
    setBursts((prev) => [...prev, ...createdBursts].slice(-14));

    for (const b of createdBursts) {
      const existing = timersRef.current.get(b.reaction.id);
      if (existing) window.clearTimeout(existing);
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(b.reaction.id);
        setBursts((prev) =>
          prev.filter((item) => item.reaction.id !== b.reaction.id),
        );
      }, BURST_LIFETIME_MS + 80);
      timersRef.current.set(b.reaction.id, timerId);
    }
  }, [reactions]);

  if (bursts.length === 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-45 overflow-visible select-none"
    >
      {bursts.map((burst) => {
        const meta = REACTION_META[burst.reaction.kind];
        const color = meta?.color ?? '#D97706';
        const emoji = burst.reaction.emoji || meta?.emoji || '✨';
        const label = burst.reaction.label || meta?.label || '';

        return (
          <div
            key={burst.reaction.id}
            className="absolute"
            style={{
              left: `${burst.xPct}%`,
              top: `${burst.yPct}%`,
              marginLeft: `${burst.driftOffset}%`,
            }}
          >
            {/* 起始柔光扩散微涟漪 */}
            <span
              className="office-reaction-ripple absolute left-0 top-0 w-10 h-10 rounded-full"
              style={{
                border: `1.5px solid ${color}88`,
                background: `radial-gradient(circle, ${color}2E 0%, ${color}00 72%)`,
              }}
            />

            {/* 伴飞暖光小星尘 */}
            <span
              className="office-reaction-sparkle absolute left-0 top-0 w-2 h-2 rounded-full"
              style={
                {
                  backgroundColor: color,
                  boxShadow: `0 0 8px ${color}AA`,
                  '--spark-x': '-18px',
                  '--spark-y': '-30px',
                } as CSSProperties
              }
            />
            <span
              className="office-reaction-sparkle absolute left-0 top-0 w-1.5 h-1.5 rounded-full"
              style={
                {
                  backgroundColor: '#F59E0B',
                  boxShadow: '0 0 8px rgba(245, 158, 11, 0.8)',
                  '--spark-x': '20px',
                  '--spark-y': '-24px',
                  animationDelay: '90ms',
                } as CSSProperties
              }
            />

            {/* 暖奶油毛玻璃主漂浮徽章 */}
            <div className="office-reaction-float relative">
              <div
                className="px-2.5 py-1 rounded-full bg-[#FFFDF9]/94 backdrop-blur-md border inline-flex items-center gap-1.5 whitespace-nowrap"
                style={{
                  borderColor: `${color}66`,
                  boxShadow: `0 8px 22px -6px ${color}4D, 0 2px 6px rgba(78, 52, 28, 0.12), inset 0 1px 0 rgba(255,255,255,0.96)`,
                }}
              >
                <span className="text-[14px] leading-none">{emoji}</span>
                {label && (
                  <span
                    className="text-[11px] font-bold leading-none"
                    style={{ color }}
                  >
                    {label}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function buildBurst(
  reaction: RoomReactionDTO,
  actorPositions: Record<string, { xPct: number; yPct: number }>,
): ActiveBurst {
  const driftOffset = getStableOffset(reaction.id);
  const pos = reaction.targetRoleId
    ? actorPositions[reaction.targetRoleId]
    : undefined;

  if (pos) {
    return {
      reaction,
      xPct: Math.max(10, Math.min(90, pos.xPct)),
      yPct: Math.max(12, Math.min(78, pos.yPct - 24)),
      driftOffset: driftOffset * 0.45,
    };
  }

  return {
    reaction,
    xPct: 50,
    yPct: 36,
    driftOffset,
  };
}
