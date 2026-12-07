import { useMemo } from 'react';
import {
  Pause,
  Play,
  Radio,
  SkipBack,
  SkipForward,
  Sparkles,
  User,
} from 'lucide-react';
import {
  ROUNDTABLE_STANCE_META,
  RUN_STAGE_META,
  type RoleDTO,
  type RoundtableStance,
  type TurnDTO,
} from '@shared/types';
import {
  CharacterAvatarBadge,
  resolveCharacterAppearance,
} from '../office';
import {
  extractSpotlightSubtitle,
  getShortRoleLabel,
  parseTurnTheaterMeta,
} from './replayActors';
import './theater.css';

export interface LiveSpotlightBarProps {
  /** 过滤掉空系统消息后的可播报发言序列（含人类指示与角色发言） */
  turns: TurnDTO[];
  roles: RoleDTO[];
  isRunning: boolean;
  /** 当前聚焦展示的 turnId（运行中自动追随最新，空闲/回放时由外部与右侧讨论流双向同步） */
  focusedTurnId: string | null;
  onFocusTurn: (turnId: string | null) => void;
  /** 回放播放状态 */
  isReplaying: boolean;
  onToggleReplay: () => void;
  replaySpeed: 1 | 1.5 | 2;
  onReplaySpeedChange: (speed: 1 | 1.5 | 2) => void;
  /** 点击字幕台当前人物头像，打开该小人检视卡或聚焦 */
  onSelectRole?: (roleId: string) => void;
}

const SPEED_CYCLE: Array<1 | 1.5 | 2> = [1, 1.5, 2];

const STANCE_CHIP_STYLE: Record<RoundtableStance, string> = {
  propose: 'bg-blue-50 text-blue-700 border-blue-200/80',
  build_on: 'bg-sky-50 text-sky-700 border-sky-200/80',
  challenge: 'bg-amber-50 text-amber-800 border-amber-200/90',
  align: 'bg-emerald-50 text-emerald-700 border-emerald-200/80',
  coordinate: 'bg-violet-50 text-violet-700 border-violet-200/80',
};

/**
 * 紧贴 3D 办公室舞台下方的「现场发言字幕台 + 会议实景回放播放器」 (Stage V6)
 *
 * - 上半区：3D 肖像 + 单行发言者/立场/阶段元数据 + 清晰 2 行精炼自然台词（绝不遮挡 3D 小人）；
 * - 下半区：▶ 回放讨论 / 上一句 / 下一句 / 1x·1.5x·2x 倍速 + 可点击跳转的着色章节节点进度轨。
 */
export function LiveSpotlightBar({
  turns,
  roles,
  isRunning,
  focusedTurnId,
  onFocusTurn,
  isReplaying,
  onToggleReplay,
  replaySpeed,
  onReplaySpeedChange,
  onSelectRole,
}: LiveSpotlightBarProps) {
  const roleMap = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  // 仅保留可播报的人类或角色发言（过滤纯空系统消息）
  const playableTurns = useMemo(
    () =>
      turns.filter(
        (t) =>
          t.senderType === 'human' ||
          (t.senderType === 'role' &&
            Boolean(
              t.contentText?.trim() ||
                t.status === 'STREAMING' ||
                t.structuredPayload,
            )),
      ),
    [turns],
  );

  const currentIndex = useMemo(() => {
    if (playableTurns.length === 0) return -1;
    if (focusedTurnId) {
      const idx = playableTurns.findIndex((t) => t.id === focusedTurnId);
      if (idx >= 0) return idx;
    }
    return playableTurns.length - 1;
  }, [playableTurns, focusedTurnId]);

  const activeTurn = currentIndex >= 0 ? playableTurns[currentIndex] : null;
  const totalCount = playableTurns.length;
  const isAtLatest = currentIndex === totalCount - 1;
  const isLiveFollowing = isRunning && isAtLatest && !isReplaying;

  // === 空房间引导态（高度克制清爽） ===
  if (!activeTurn) {
    return (
      <section
        aria-label="现场发言字幕台"
        className="bg-white/96 border-t border-slate-900/8 px-4 py-3 shrink-0 select-none"
      >
        <div className="flex items-center gap-3 min-h-[44px]">
          <span className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-50 to-sky-100/90 border border-blue-200/70 text-blue-600 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-semibold text-slate-800 leading-tight">
              合伙人现场剧场已就绪
            </div>
            <p className="text-[12px] text-slate-500 mt-0.5 truncate">
              在右侧输入一句议题或点击底部「演示」，合伙人们即刻登台讨论
            </p>
          </div>
        </div>
      </section>
    );
  }

  const isHuman = activeTurn.senderType === 'human';
  const roleObj = activeTurn.roleId ? roleMap.get(activeTurn.roleId) : undefined;
  const appearance =
    !isHuman && activeTurn.roleId
      ? resolveCharacterAppearance(
          activeTurn.roleId,
          roleObj?.avatar,
          roleObj?.roleType ?? activeTurn.roleType ?? undefined,
        )
      : null;

  const speakerName = isHuman
    ? '董事长 · 你'
    : getShortRoleLabel(activeTurn.roleName || roleObj?.name || '合伙人');

  const meta = parseTurnTheaterMeta(activeTurn);
  const stanceMeta = meta.stance ? ROUNDTABLE_STANCE_META[meta.stance] : null;
  const targetShort = meta.targetRoleName
    ? getShortRoleLabel(meta.targetRoleName)
    : meta.targetRoleId
      ? getShortRoleLabel(roleMap.get(meta.targetRoleId)?.name)
      : '';
  const stageMeta = activeTurn.stage ? RUN_STAGE_META[activeTurn.stage] : null;
  const subtitle = extractSpotlightSubtitle(activeTurn, 98);
  const isStreamingTurn = activeTurn.status === 'STREAMING';

  const handlePrev = () => {
    if (currentIndex > 0) {
      onFocusTurn(playableTurns[currentIndex - 1].id);
    }
  };

  const handleNext = () => {
    if (currentIndex >= 0 && currentIndex < totalCount - 1) {
      onFocusTurn(playableTurns[currentIndex + 1].id);
    }
  };

  const handleCycleSpeed = () => {
    const idx = SPEED_CYCLE.indexOf(replaySpeed);
    const next = SPEED_CYCLE[(idx + 1) % SPEED_CYCLE.length];
    onReplaySpeedChange(next);
  };

  return (
    <section
      aria-label="现场发言字幕台与会议回放播放器"
      className="bg-white/96 border-t border-slate-900/8 px-3.5 pt-2.5 pb-2 shrink-0 flex flex-col gap-2"
    >
      {/* 上半区：现场字幕主屏 */}
      <div className="flex items-start gap-3 min-h-[64px]">
        {/* 当前发言人 44px 3D 肖像（或董事长蓝标） */}
        {isHuman ? (
          <div className="w-[44px] h-[44px] rounded-full bg-gradient-to-br from-slate-800 to-blue-700 text-white border border-blue-300/60 shadow-xs flex items-center justify-center shrink-0 mt-0.5">
            <User className="w-[18px] h-[18px]" />
          </div>
        ) : (
          <button
            type="button"
            disabled={!onSelectRole || !activeTurn.roleId}
            onClick={() => {
              if (activeTurn.roleId) onSelectRole?.(activeTurn.roleId);
            }}
            title={`点击查看或切换 ${speakerName} 的模型`}
            className={`relative rounded-full shrink-0 mt-0.5 transition-transform ${
              onSelectRole && activeTurn.roleId
                ? 'cursor-pointer hover:scale-[1.04] active:scale-95'
                : 'cursor-default'
            }`}
          >
            {(isStreamingTurn || isReplaying) && (
              <span
                aria-hidden="true"
                className="pointer-events-none absolute -inset-[3px] rounded-full border-2 border-sky-400/70 animate-pulse"
              />
            )}
            {appearance && (
              <CharacterAvatarBadge
                appearance={appearance}
                size={44}
                ringColor={appearance.accentColor}
              />
            )}
          </button>
        )}

        {/* 单行元数据 + 2 行精炼自然台词 */}
        <div
          key={activeTurn.id}
          className="theater-subtitle-swap min-w-0 flex-1"
        >
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <span className="text-[13px] font-bold text-slate-900 leading-tight shrink-0">
                {speakerName}
              </span>

              {isHuman ? (
                <span className="px-1.5 py-[1px] rounded-full bg-slate-900 text-white text-[10px] font-medium leading-tight shrink-0">
                  董事长指示
                </span>
              ) : stanceMeta && meta.stance ? (
                <span
                  className={`px-1.5 py-[1px] rounded-full border text-[10px] font-semibold leading-tight shrink-0 ${STANCE_CHIP_STYLE[meta.stance]}`}
                >
                  {stanceMeta.label}
                  {targetShort ? ` → ${targetShort}` : ''}
                </span>
              ) : null}

              {stageMeta && (
                <span className="text-[10.5px] text-slate-400 truncate leading-tight">
                  {activeTurn.round > 0 ? `第 ${activeTurn.round} 轮 · ` : ''}
                  {stageMeta.label}
                </span>
              )}
            </div>

            {/* 直播 / 回放状态微标 */}
            <div className="flex items-center gap-1.5 shrink-0">
              {isLiveFollowing ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-sky-50 text-sky-700 border border-sky-200/80 text-[10px] font-semibold">
                  <Radio className="w-2.5 h-2.5 animate-pulse" />
                  <span>实时</span>
                </span>
              ) : isReplaying ? (
                <span className="inline-flex items-center gap-1 px-1.5 py-[1px] rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[10px] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-indigo-500 animate-pulse" />
                  <span>回放中</span>
                </span>
              ) : isRunning && !isAtLatest ? (
                <button
                  type="button"
                  onClick={() => onFocusTurn(null)}
                  className="px-1.5 py-[1px] rounded-full bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200/80 text-[10px] font-semibold transition-colors cursor-pointer"
                >
                  追随最新
                </button>
              ) : null}
            </div>
          </div>

          <p className="mt-1 text-[13.5px] leading-[1.52] text-slate-700 line-clamp-2">
            <span>{subtitle}</span>
            {isStreamingTurn && <span className="theater-live-caret" />}
          </p>
        </div>
      </div>

      {/* 下半区：会议实景回放播放条与章节节点轨 */}
      <div className="pt-1.5 border-t border-slate-900/6 flex items-center gap-2.5 select-none">
        {/* 播放 / 暂停 / 上一句 / 下一句 / 倍速 */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            disabled={isRunning && !isReplaying}
            onClick={onToggleReplay}
            title={
              isRunning && !isReplaying
                ? '实时讨论进行中，结束后可一键回放全过程'
                : isReplaying
                  ? '暂停剧场回放'
                  : '逐句自动回放讨论与 3D 走位'
            }
            className={`h-[26px] px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1 transition-all active:scale-[0.96] ${
              isReplaying
                ? 'bg-blue-600 hover:bg-blue-700 text-white shadow-xs cursor-pointer'
                : isRunning
                  ? 'bg-slate-100 text-slate-400 cursor-not-allowed'
                  : 'bg-slate-900 hover:bg-blue-600 text-white shadow-xs cursor-pointer'
            }`}
          >
            {isReplaying ? (
              <>
                <Pause className="w-3 h-3 fill-current" />
                <span>暂停</span>
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" />
                <span>回放讨论</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={currentIndex <= 0}
            onClick={handlePrev}
            title="上一句发言"
            aria-label="上一句发言"
            className="w-[24px] h-[24px] rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-900/6 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
          >
            <SkipBack className="w-3 h-3" />
          </button>

          <button
            type="button"
            disabled={currentIndex >= totalCount - 1}
            onClick={handleNext}
            title="下一句发言"
            aria-label="下一句发言"
            className="w-[24px] h-[24px] rounded-full text-slate-500 hover:text-slate-900 hover:bg-slate-900/6 disabled:opacity-30 disabled:pointer-events-none flex items-center justify-center transition-colors cursor-pointer"
          >
            <SkipForward className="w-3 h-3" />
          </button>

          <button
            type="button"
            onClick={handleCycleSpeed}
            title="点击切换回放倍速 (1x / 1.5x / 2x)"
            className="h-[22px] px-1.5 rounded-md bg-slate-100 hover:bg-slate-200/80 text-slate-600 font-mono text-[10px] font-semibold tabular-nums transition-colors cursor-pointer"
          >
            {replaySpeed}x
          </button>
        </div>

        {/* 可点击跳转的着色章节节点进度轨 */}
        <div
          role="tablist"
          aria-label="讨论回放进度节点"
          className="flex-1 min-w-0 flex items-center gap-[3px] overflow-x-auto theater-no-scrollbar py-1"
        >
          {playableTurns.map((turn, idx) => {
            const isCurrent = idx === currentIndex;
            const isPast = idx < currentIndex;
            const tIsHuman = turn.senderType === 'human';
            const tRole = turn.roleId ? roleMap.get(turn.roleId) : undefined;
            const tName = tIsHuman
              ? '董事长'
              : getShortRoleLabel(turn.roleName || tRole?.name || '合伙人');
            const nodeColor = tIsHuman
              ? '#0F172A'
              : turn.roleId
                ? resolveCharacterAppearance(
                    turn.roleId,
                    tRole?.avatar,
                    tRole?.roleType ?? turn.roleType ?? undefined,
                  ).accentColor
                : '#64748B';

            const compactDots = totalCount > 22;

            return (
              <button
                key={turn.id}
                type="button"
                role="tab"
                aria-selected={isCurrent}
                title={`第 ${idx + 1}/${totalCount} 句 · ${tName}`}
                onClick={() => onFocusTurn(turn.id)}
                className="group relative h-[14px] flex items-center justify-center px-[1px] shrink-0 cursor-pointer focus:outline-none"
              >
                <span
                  style={{
                    backgroundColor: isCurrent ? '#2563EB' : nodeColor,
                    opacity: isCurrent ? 1 : isPast ? 0.65 : 0.28,
                    width: isCurrent ? 18 : compactDots ? 6 : 8,
                    height: isCurrent ? 6 : 6,
                  }}
                  className="block rounded-full transition-all duration-200 group-hover:opacity-100 group-hover:scale-110"
                />
              </button>
            );
          })}
        </div>

        {/* 右侧等宽计数 */}
        <span className="font-mono text-[10.5px] font-semibold text-slate-500 tabular-nums shrink-0">
          {currentIndex + 1} / {totalCount}
        </span>
      </div>
    </section>
  );
}
