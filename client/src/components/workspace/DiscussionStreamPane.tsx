import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Send,
  User,
  AlertCircle,
  Loader2,
  MessageSquareText,
  Sparkles,
  CornerDownRight,
  Handshake,
  Filter,
  X,
  Copy,
  Check,
  CheckSquare,
  Lightbulb,
  Slash,
  Clapperboard,
  Plus,
  Play,
} from 'lucide-react';
import {
  ROUNDTABLE_STANCE_META,
  RUN_STAGE_META,
  type RoundtableStance,
  type RunStage,
  type TurnDTO,
} from '@shared/types';
import { useStudioStore } from '../../store/useStudioStore';
import { handoffsApi, roomsApi } from '../../lib/api';
import {
  copyToClipboard,
  extractTldr,
  formatCompactModelName,
  formatLatency,
  formatTokens,
  getPartnerPalette,
  getRolePalette,
  getStanceBadge,
  isRunActive,
  ROUNDTABLE_STANCE_STYLE,
} from '../../lib/format';
import { ThinkingPill } from '../ui/ThinkingPill';
import { MarkdownView } from '../ui/MarkdownView';
import { OpticalSelect } from '../ui/OpticalControls';
import { CharacterAvatarBadge, resolveCharacterAppearance } from '../office';

interface StageGroup {
  key: string;
  stage: RunStage | 'USER_INPUT';
  label: string;
  turns: TurnDTO[];
}

interface SlashCommandDef {
  cmd: string;
  usage: string;
  desc: string;
  template: string;
}

const SLASH_COMMANDS: SlashCommandDef[] = [
  { cmd: '/task', usage: '/task <标题>', desc: '创建自定义专项任务并立即加入议程', template: '/task ' },
  { cmd: '/round', usage: '/round [补充意见]', desc: '继续下一轮圆桌演进讨论', template: '/round ' },
  { cmd: '/converge', usage: '/converge', desc: '跳过剩余评审，立即终审收敛定稿', template: '/converge' },
  { cmd: '/deliver', usage: '/deliver', desc: '确认定稿并原子写入 Antigravity 工作区', template: '/deliver' },
  { cmd: '/theater', usage: '/theater', desc: '切换「剧场视图 ⇄ 三栏精读」', template: '/theater' },
];

/** 从全称中拆分清爽主名与淡色短头衔（如 "林深 · 战略增长合伙人" → { main: "林深", title: "战略增长" }） */
function splitRoleNameParts(fullName: string): { main: string; title: string } {
  const clean = (fullName || '协作角色').replace(/[（(][^）)]*[）)]/g, '').trim();
  const parts = clean.split(/[·\-—]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return {
      main: parts[0],
      title: parts[1].replace(/合伙人$/, '').slice(0, 6),
    };
  }
  return { main: clean, title: '' };
}

/** 剥离首行 `> 核心结论：...` 公文前缀，让导语自然融入正文，彻底消除“折叠公文报表感” */
function splitLeadAndBody(content: string): { lead: string | null; body: string } {
  const trimmed = (content || '').trim();
  if (!trimmed) return { lead: null, body: '' };
  const lines = trimmed.split(/\r?\n/);
  const first = lines[0].trim();
  const m = first.match(
    /^(?:>\s*)?(?:\*\*)?(?:核心结论|结论摘要|TL;DR|Summary)\s*[:：]\s*(.+?)(?:\*\*)?$/i,
  );
  if (m && m[1]) {
    const rest = lines.slice(1).join('\n').trim();
    return {
      lead: m[1].replace(/\*\*/g, '').trim(),
      body: rest,
    };
  }
  return { lead: null, body: trimmed };
}

function TurnMessageCard({
  turn,
  startedAtMs,
  isRoundtable,
  participantIndex,
  roleAvatar,
  isFocused,
  onFocusTurn,
  onConvertToTask,
  onAdoptReaction,
}: {
  turn: TurnDTO;
  startedAtMs?: number;
  isRoundtable: boolean;
  participantIndex: number;
  roleAvatar?: string | null;
  isFocused?: boolean;
  onFocusTurn?: (turnId: string) => void;
  onConvertToTask: (turn: TurnDTO) => void;
  onAdoptReaction: (turn: TurnDTO) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [adopted, setAdopted] = useState(false);

  const handleCardClick = (e: React.MouseEvent) => {
    if (!onFocusTurn) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, a, input, textarea, summary')) return;
    if (window.getSelection()?.toString()) return;
    onFocusTurn(turn.id);
  };

  // === 1. 人类董事长指示气泡 ===
  if (turn.senderType === 'human') {
    return (
      <div
        data-turn-id={turn.id}
        onClick={handleCardClick}
        className={`relative rounded-2xl px-3.5 py-2.5 transition-all animate-subtle-in ${
          onFocusTurn ? 'cursor-pointer' : ''
        } ${
          isFocused
            ? 'bg-blue-50/95 border border-blue-400/90 shadow-sm'
            : 'bg-[#EFF6FF]/85 border border-blue-200/75 hover:border-blue-300/80'
        }`}
      >
        {isFocused ? (
          <span className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-blue-600" />
        ) : null}
        <div className="flex items-center gap-1.5 mb-1">
          <span className="w-[18px] h-[18px] rounded-full bg-blue-600 text-white flex items-center justify-center shrink-0">
            <User className="w-2.5 h-2.5" />
          </span>
          <span className="text-[11.5px] font-semibold text-blue-900">你 · 董事长指示</span>
        </div>
        <div className="text-[13px] text-slate-800 whitespace-pre-wrap leading-[1.6]">
          {turn.contentText}
        </div>
      </div>
    );
  }

  // === 2. 轻量系统分割注记 ===
  if (turn.senderType === 'system') {
    return (
      <div
        data-turn-id={turn.id}
        className="px-3 py-1.5 text-[11px] text-slate-400 text-center"
      >
        {turn.contentText}
      </div>
    );
  }

  // === 3. 合伙人 / 角色自然对话卡片 ===
  const sp = turn.structuredPayload as
    | {
        stance?: RoundtableStance;
        targetRoleName?: string;
        speechBubble?: string;
        coordinationNote?: string;
      }
    | null;

  const palette = isRoundtable
    ? getPartnerPalette(turn.roleId || '', participantIndex)
    : getRolePalette(turn.roleType);

  const appearance = resolveCharacterAppearance(
    turn.roleId || turn.id,
    roleAvatar,
    turn.roleType ?? undefined,
  );

  const { main: shortName, title: shortTitle } = splitRoleNameParts(
    turn.roleName || '协作角色',
  );

  const rtStance =
    sp?.stance && sp.stance in ROUNDTABLE_STANCE_META ? sp.stance : null;
  const stance = rtStance
    ? {
        label: ROUNDTABLE_STANCE_META[rtStance].label,
        className: ROUNDTABLE_STANCE_STYLE[rtStance].badgeClass,
      }
    : getStanceBadge(turn.stage, turn.roleType);

  const targetShort = sp?.targetRoleName
    ? splitRoleNameParts(sp.targetRoleName).main
    : null;

  const isStreaming = turn.status === 'STREAMING';
  const { lead, body } = useMemo(
    () => splitLeadAndBody(turn.contentText),
    [turn.contentText],
  );
  const isVeryLong = turn.contentText.length > 320;
  const showFadeClamp = !isStreaming && isVeryLong && !expanded;

  const metaTooltip = [
    turn.providerSnapshot ? `模型：${formatCompactModelName(turn.providerSnapshot.modelName)}` : '',
    turn.usage ? `Token：${formatTokens(turn.usage.promptTokens + turn.usage.completionTokens)}` : '',
    turn.usage?.latencyMs ? `耗时：${formatLatency(turn.usage.latencyMs)}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const handleCopy = async () => {
    const ok = await copyToClipboard(turn.contentText);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    }
  };

  return (
    <article
      data-turn-id={turn.id}
      onClick={handleCardClick}
      className={`group relative rounded-2xl px-3.5 py-3 transition-all animate-subtle-in ${
        onFocusTurn ? 'cursor-pointer' : ''
      } ${
        isFocused
          ? 'bg-blue-50/45 border border-blue-400/85 shadow-[0_2px_12px_rgba(37,99,235,0.08)]'
          : isStreaming
            ? 'bg-white border border-sky-300/90 shadow-sm shadow-sky-500/8'
            : turn.status === 'ERROR'
              ? 'bg-rose-50/35 border border-rose-200'
              : 'bg-white border border-slate-900/8 hover:border-slate-900/15 shadow-[0_1px_2px_rgba(15,23,42,0.025)]'
      }`}
    >
      {/* 剧场同步焦点 3px 钴蓝左侧光条 */}
      {isFocused ? (
        <span className="absolute left-0 top-3 bottom-3 w-[3px] rounded-r-full bg-blue-600" />
      ) : null}

      {/* 单行极简眉：28px 肖像 + 名字 + 极轻语义标签 + 右侧淡耗时 / 悬停 4 图标 */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="flex items-center gap-2 min-w-0">
          <CharacterAvatarBadge
            appearance={appearance}
            size={28}
            ringColor={isStreaming ? '#0EA5E9' : isFocused ? '#2563EB' : palette.accentHex}
            className="shrink-0"
          />
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <span className="text-[13px] font-semibold text-slate-900 truncate">
              {shortName}
            </span>
            {shortTitle ? (
              <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                {shortTitle}
              </span>
            ) : null}
            <span
              className={`inline-flex items-center gap-0.5 text-[10px] font-medium px-1.5 py-[1px] rounded-md border shrink-0 ${stance.className}`}
            >
              <span>{stance.label}</span>
              {targetShort ? (
                <>
                  <CornerDownRight className="w-2.5 h-2.5 opacity-65 ml-0.5" />
                  <span>@{targetShort}</span>
                </>
              ) : null}
            </span>
          </div>
        </div>

        {/* 右侧：平时仅淡显耗时，悬停替换为 4 枚精致图标键 */}
        <div className="relative shrink-0 flex items-center">
          <span
            title={metaTooltip || undefined}
            className="group-hover:opacity-0 transition-opacity duration-150 text-[10.5px] font-mono text-slate-400 tabular-nums"
          >
            {isStreaming ? (
              <span className="text-sky-600 font-medium inline-flex items-center gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                发言中
              </span>
            ) : turn.usage?.latencyMs ? (
              formatLatency(turn.usage.latencyMs)
            ) : null}
          </span>

          {!isStreaming && turn.contentText ? (
            <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition-opacity duration-150 absolute right-0 top-1/2 -translate-y-1/2 inline-flex items-center gap-0.5 rounded-lg bg-white/95 backdrop-blur-sm border border-slate-900/10 shadow-xs px-1 py-0.5">
              {onFocusTurn ? (
                <button
                  type="button"
                  onClick={() => onFocusTurn(turn.id)}
                  title="在左侧 3D 剧场演绎此句"
                  className="p-1 rounded-md text-slate-500 hover:text-blue-600 hover:bg-blue-50 transition-colors"
                >
                  <Clapperboard className="w-3.5 h-3.5" />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleCopy()}
                title="复制正文"
                className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => onConvertToTask(turn)}
                title="转为自定义任务并派发"
                className="p-1 rounded-md text-slate-500 hover:text-blue-700 hover:bg-blue-50 transition-colors"
              >
                <CheckSquare className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdopted(true);
                  onAdoptReaction(turn);
                }}
                title="💡 标亮采纳进讨论黑板"
                className={`p-1 rounded-md transition-colors ${
                  adopted
                    ? 'text-amber-600 bg-amber-50'
                    : 'text-slate-500 hover:text-amber-700 hover:bg-amber-50'
                }`}
              >
                <Lightbulb className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* 错误提示 */}
      {turn.status === 'ERROR' && turn.errorMessage ? (
        <div className="mt-2 rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700 flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span className="break-all">{turn.errorMessage}</span>
        </div>
      ) : null}

      {/* 正文直出：中短发言零点击一眼读完；仅 >320 字时底部柔和渐隐截断 */}
      {turn.contentText ? (
        <div className="mt-2 pl-[36px]">
          <div className={`relative ${showFadeClamp ? 'max-h-[196px] overflow-hidden' : ''}`}>
            {lead ? (
              <p className="text-[13px] font-semibold text-slate-900 leading-[1.6] mb-1.5">
                {lead}
              </p>
            ) : null}
            {body ? (
              <div className="text-[13px] leading-[1.65] text-slate-700">
                <MarkdownView content={body} />
              </div>
            ) : null}
            {isStreaming ? <span className="optical-caret-light" /> : null}

            {showFadeClamp ? (
              <div className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-white via-white/90 to-transparent" />
            ) : null}
          </div>

          {!isStreaming && isVeryLong ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1 inline-flex items-center gap-1 text-[11.5px] font-medium text-blue-600 hover:text-blue-700"
            >
              {expanded ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>收起长文</span>
                </>
              ) : (
                <>
                  <ChevronRight className="w-3.5 h-3.5" />
                  <span>展开全文 ({turn.contentText.length} 字)</span>
                </>
              )}
            </button>
          ) : null}
        </div>
      ) : isStreaming && !turn.reasoningText ? (
        <div className="mt-2 pl-[36px] flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-500" />
          <span>正在组织发言...</span>
        </div>
      ) : null}

      {/* 底部极轻附件条：内部协调便签 + 思维链胶囊 */}
      {sp?.coordinationNote || turn.reasoningText || (isStreaming && !turn.contentText) ? (
        <div className="mt-2 pl-[36px] space-y-1.5">
          {sp?.coordinationNote ? (
            <div className="rounded-lg bg-indigo-50/70 border border-indigo-200/70 px-2.5 py-1.5 text-[11px] text-indigo-900 flex items-start gap-1.5">
              <Handshake className="w-3.5 h-3.5 text-indigo-600 shrink-0 mt-0.5" />
              <span>
                <strong className="font-semibold">内部协调：</strong>
                {sp.coordinationNote}
              </span>
            </div>
          ) : null}

          <ThinkingPill
            reasoningText={turn.reasoningText}
            isStreaming={isStreaming && !turn.contentText}
            startedAtMs={startedAtMs}
            latencyMs={turn.usage?.latencyMs}
          />
        </div>
      ) : null}
    </article>
  );
}

interface DiscussionStreamPaneProps {
  variant?: 'pane' | 'floating' | 'theater';
  /** 与左侧 3D 剧场双向同步的当前聚焦/回放发言 ID */
  focusedTurnId?: string | null;
  onFocusTurn?: (turnId: string) => void;
}

export function DiscussionStreamPane({
  variant = 'pane',
  focusedTurnId = null,
  onFocusTurn,
}: DiscussionStreamPaneProps) {
  const roomDetail = useStudioStore((s) => s.roomDetail);
  const roles = useStudioStore((s) => s.roles);
  const turnStartedAtMs = useStudioStore((s) => s.turnStartedAtMs);
  const filterByRoleId = useStudioStore((s) => s.filterByRoleId);
  const setFilterByRoleId = useStudioStore((s) => s.setFilterByRoleId);
  const pendingMentionText = useStudioStore((s) => s.pendingMentionText);
  const consumePendingMention = useStudioStore((s) => s.consumePendingMention);
  const highlightedTurnId = useStudioStore((s) => s.highlightedTurnId);
  const setHighlightedTurnId = useStudioStore((s) => s.setHighlightedTurnId);
  const clearHitlNotice = useStudioStore((s) => s.clearHitlNotice);
  const acceptNewRun = useStudioStore((s) => s.acceptNewRun);
  const refreshActiveRoom = useStudioStore((s) => s.refreshActiveRoom);
  const upsertRoomTask = useStudioStore((s) => s.upsertRoomTask);
  const appendRoomReaction = useStudioStore((s) => s.appendRoomReaction);
  const upsertHandoffPack = useStudioStore((s) => s.upsertHandoffPack);
  const setOfficeStageMode = useStudioStore((s) => s.setOfficeStageMode);
  const setTheaterRightTab = useStudioStore((s) => s.setTheaterRightTab);
  const setTheaterEvoSubTab = useStudioStore((s) => s.setTheaterEvoSubTab);
  const setMiddlePaneTab = useStudioStore((s) => s.setMiddlePaneTab);
  const pushToast = useStudioStore((s) => s.pushToast);

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);

  // V6：底部行内快速派任务 1 行速派条（无需切 Tab，回车直接派左侧 3D 小人干活）
  const [quickTaskOpen, setQuickTaskOpen] = useState(false);
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickTaskAssignee, setQuickTaskAssignee] = useState('__ALL__');
  const [quickTaskSending, setQuickTaskSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const quickTaskInputRef = useRef<HTMLInputElement>(null);

  const turns = roomDetail?.turns ?? [];
  const activeRun = roomDetail?.activeRun ?? null;
  const participants = roomDetail?.room.participants ?? [];
  const isRoundtable = roomDetail?.room.orchestrationMode === 'partner_roundtable';
  const isCheckpointPaused =
    isRoundtable && roomDetail?.room.status === 'awaiting_human' && Boolean(activeRun);
  const running = isRunActive(activeRun?.stage) && !isCheckpointPaused;

  // 斜杠指令检测
  const slashQuery = useMemo(() => {
    const trimmed = inputText.trimStart();
    if (!trimmed.startsWith('/')) return null;
    const spaceIdx = trimmed.indexOf(' ');
    if (spaceIdx > 0) return null;
    return trimmed.toLowerCase();
  }, [inputText]);

  const matchingSlashCommands = useMemo(() => {
    if (slashQuery === null) return [];
    return SLASH_COMMANDS.filter((c) => c.cmd.startsWith(slashQuery));
  }, [slashQuery]);

  useEffect(() => {
    setSlashIndex(0);
  }, [slashQuery]);

  useEffect(() => {
    if (!pendingMentionText) return;
    setInputText((prev) =>
      prev.includes(pendingMentionText.trim())
        ? prev
        : prev
          ? `${prev} ${pendingMentionText}`
          : pendingMentionText,
    );
    consumePendingMention();
    window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 20);
  }, [pendingMentionText, consumePendingMention]);

  // 定位到某条特定发言（外部「查看原发言」或剧场回放双向联动）
  const activeFocusId = focusedTurnId || highlightedTurnId;
  useEffect(() => {
    if (!activeFocusId || !scrollRef.current) return;
    const node = scrollRef.current.querySelector(
      `[data-turn-id="${activeFocusId}"]`,
    );
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    if (highlightedTurnId && highlightedTurnId === activeFocusId) {
      const t = window.setTimeout(() => setHighlightedTurnId(null), 2600);
      return () => window.clearTimeout(t);
    }
  }, [activeFocusId, highlightedTurnId, setHighlightedTurnId]);

  const participantIndexMap = useMemo(() => {
    const map = new Map<string, number>();
    participants.forEach((p, idx) => map.set(p.roleId, idx));
    return map;
  }, [participants]);

  const roleAvatarMap = useMemo(() => {
    const map = new Map<string, string | undefined>();
    roles.forEach((r) => map.set(r.id, r.avatar));
    participants.forEach((p) => {
      if (p.role?.avatar) map.set(p.roleId, p.role.avatar);
    });
    return map;
  }, [roles, participants]);

  const visibleTurns = useMemo(
    () =>
      filterByRoleId
        ? turns.filter(
            (t) => t.senderType === 'human' || t.roleId === filterByRoleId,
          )
        : turns,
    [turns, filterByRoleId],
  );

  const groups = useMemo<StageGroup[]>(() => {
    const result: StageGroup[] = [];
    for (const turn of visibleTurns) {
      const stageKey: RunStage | 'USER_INPUT' =
        turn.senderType === 'human' ? 'USER_INPUT' : (turn.stage ?? 'EXECUTE');
      const runPart = turn.runId ?? 'none';
      const groupKey = `${runPart}_${stageKey}_${turn.round}`;
      const last = result[result.length - 1];
      if (last && last.key === groupKey) {
        last.turns.push(turn);
      } else {
        const label =
          stageKey === 'USER_INPUT'
            ? '用户需求 / 追加指令'
            : `${RUN_STAGE_META[stageKey]?.label ?? stageKey}${
                turn.round > 1 ? ` · 第 ${turn.round} 轮` : ''
              }`;
        result.push({
          key: groupKey,
          stage: stageKey,
          label,
          turns: [turn],
        });
      }
    }
    return result;
  }, [visibleTurns]);

  const lastTurnLen = turns[turns.length - 1]?.contentText.length ?? 0;
  const lastTurnStreaming = turns[turns.length - 1]?.status === 'STREAMING';
  const prevTurnCountRef = useRef<number>(turns.length);

  // 仅在真正新增发言或末尾正在流式吐字时贴底滚动；挂载历史讨论时停在顶部自然阅读
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const grew = turns.length > prevTurnCountRef.current;
    prevTurnCountRef.current = turns.length;
    if (!grew && !lastTurnStreaming) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom || grew) {
      el.scrollTop = el.scrollHeight;
    }
  }, [turns.length, lastTurnLen, lastTurnStreaming]);

  const toggleGroup = (key: string) => {
    setCollapsedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleConvertTurnToTask = async (turn: TurnDTO) => {
    if (!roomDetail) return;
    const { summary } = extractTldr(turn.contentText);
    const title = summary.slice(0, 46) || '深化专项议题';
    try {
      const created = await roomsApi.createTask(roomDetail.room.id, {
        title,
        description: `源于 ${turn.roleName || '合伙人'} 的讨论观点：\n${turn.contentText.slice(0, 220)}`,
        priority: 'P1',
        origin: 'from_message',
        assigneeRoleId: turn.roleId ?? null,
      });
      upsertRoomTask(created);
      if (useStudioStore.getState().officeStageMode === 'theater') {
        setTheaterRightTab('evolution');
        setTheaterEvoSubTab('tasks');
      } else {
        setMiddlePaneTab('tasks');
      }
      pushToast({
        tone: 'success',
        title: '已转为自定义任务',
        description: `「${created.title}」已加入任务板，可一键派小人执行`,
      });
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '转任务失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleAdoptReaction = async (turn: TurnDTO) => {
    if (!roomDetail) return;
    const { summary } = extractTldr(turn.contentText);
    try {
      const created = await roomsApi.createReaction(roomDetail.room.id, {
        kind: 'adopt',
        targetRoleId: turn.roleId ?? null,
        targetTurnId: turn.id,
        note: summary.slice(0, 60),
      });
      appendRoomReaction(created);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '标亮采纳失败',
        description: err instanceof Error ? err.message : undefined,
      });
    }
  };

  // 行内速派任务：新建并立刻派给左侧 3D 小人执行
  const handleQuickDispatchTask = async () => {
    if (!roomDetail) return;
    const clean = quickTaskTitle.trim();
    if (!clean) return;
    setQuickTaskSending(true);
    try {
      const assigneeId = quickTaskAssignee === '__ALL__' ? null : quickTaskAssignee;
      const created = await roomsApi.createTask(roomDetail.room.id, {
        title: clean,
        priority: 'P1',
        origin: 'human_custom',
        assigneeRoleId: assigneeId,
      });
      upsertRoomTask(created);
      const dispatched = await roomsApi.dispatchTask(roomDetail.room.id, created.id, {
        assigneeRoleId: assigneeId,
      });
      upsertRoomTask(dispatched.task);
      setQuickTaskTitle('');
      setQuickTaskOpen(false);
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '快捷派活失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setQuickTaskSending(false);
    }
  };

  // 执行斜杠命令或正常发言
  const handleSendFollowUp = async () => {
    if (!roomDetail) return;
    const text = inputText.trim();
    if (!text) return;

    // 1. 解析 `/` 斜杠命令
    if (text.startsWith('/')) {
      const [rawCmd, ...restParts] = text.split(/\s+/);
      const cmd = rawCmd.toLowerCase();
      const arg = restParts.join(' ').trim();

      if (cmd === '/theater' || cmd === '/sandbox') {
        setInputText('');
        setOfficeStageMode(
          useStudioStore.getState().officeStageMode === 'theater' ? 'split' : 'theater',
        );
        return;
      }

      if (cmd === '/task') {
        if (!arg) {
          pushToast({ tone: 'warning', title: '请输入任务内容，如：/task 核实竞品定价策略' });
          return;
        }
        setSending(true);
        try {
          let targetRoleId: string | null = null;
          let cleanTitle = arg;
          for (const p of participants) {
            const shortName = splitRoleNameParts(p.role?.name ?? '').main;
            if (shortName && arg.includes(`@${shortName}`)) {
              targetRoleId = p.roleId;
              cleanTitle = arg.replace(`@${shortName}`, '').trim() || arg;
              break;
            }
          }
          const created = await roomsApi.createTask(roomDetail.room.id, {
            title: cleanTitle,
            priority: 'P1',
            origin: 'human_custom',
            assigneeRoleId: targetRoleId,
          });
          upsertRoomTask(created);
          setInputText('');
          if (useStudioStore.getState().officeStageMode === 'theater') {
            setTheaterRightTab('evolution');
            setTheaterEvoSubTab('tasks');
          } else {
            setMiddlePaneTab('tasks');
          }
          pushToast({
            tone: 'success',
            title: `已通过 /task 创建「${created.title}」`,
          });
        } catch (err) {
          pushToast({
            tone: 'error',
            title: '快捷建任务失败',
            description: err instanceof Error ? err.message : undefined,
          });
        } finally {
          setSending(false);
        }
        return;
      }

      if (cmd === '/converge') {
        if (!activeRun) {
          pushToast({ tone: 'warning', title: '当前没有运行中的讨论' });
          return;
        }
        setSending(true);
        try {
          await roomsApi.convergeRun(roomDetail.room.id, activeRun.id);
          setInputText('');
          pushToast({ tone: 'info', title: '已下达立即收敛指令' });
        } catch (err) {
          pushToast({
            tone: 'error',
            title: '立即汇总失败',
            description: err instanceof Error ? err.message : undefined,
          });
        } finally {
          setSending(false);
        }
        return;
      }

      if (cmd === '/round') {
        if (isCheckpointPaused && activeRun) {
          setSending(true);
          try {
            await roomsApi.continueRound(roomDetail.room.id, activeRun.id, {
              humanNote: arg || undefined,
              finalizeNow: false,
            });
            setInputText('');
            clearHitlNotice();
            void refreshActiveRoom();
          } catch (err) {
            pushToast({
              tone: 'error',
              title: '继续下一轮失败',
              description: err instanceof Error ? err.message : undefined,
            });
          } finally {
            setSending(false);
          }
          return;
        }
        pushToast({ tone: 'info', title: '直接输入指示即可启动新一轮讨论' });
        return;
      }

      if (cmd === '/deliver') {
        const latestPack = roomDetail.handoffPacks[0];
        if (!latestPack) {
          pushToast({ tone: 'warning', title: '暂无已生成的交付包，可先 /converge 收敛定稿' });
          return;
        }
        setSending(true);
        try {
          const res = await handoffsApi.approve(latestPack.id, { syncWorkspace: true });
          upsertHandoffPack(res.pack);
          setInputText('');
          pushToast({
            tone: 'success',
            title: '已定稿并同步 Antigravity 本地工作区',
            description: res.workspacePath || res.pack.exportedWorkspacePath || undefined,
          });
        } catch (err) {
          pushToast({
            tone: 'error',
            title: '交付失败',
            description: err instanceof Error ? err.message : undefined,
          });
        } finally {
          setSending(false);
        }
        return;
      }
    }

    // 2. 正常发指令 / 轮间插话
    if (running) {
      pushToast({
        tone: 'info',
        title: '本轮讨论正在进行中',
        description: '可点「+ 派任务」或敲 /converge 立即汇总，本轮完成后即可发普通追问',
      });
      return;
    }

    setSending(true);
    try {
      if (isCheckpointPaused && activeRun) {
        await roomsApi.continueRound(roomDetail.room.id, activeRun.id, {
          humanNote: text,
          finalizeNow: false,
        });
        setInputText('');
        clearHitlNotice();
        void refreshActiveRoom();
      } else {
        const res = await roomsApi.startRun(roomDetail.room.id, {
          prompt: text,
        });
        setInputText('');
        clearHitlNotice();
        if (res.run) {
          acceptNewRun(
            roomDetail.room.id,
            res.run,
            (res.triggerTurn as TurnDTO | null | undefined) ?? null,
          );
        } else {
          void refreshActiveRoom();
        }
      }
    } catch (err) {
      pushToast({
        tone: 'error',
        title: '发送指示失败',
        description: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSending(false);
    }
  };

  const getShortChipName = (roleName: string): string => {
    const main = splitRoleNameParts(roleName).main;
    return main.length > 5 ? main.slice(0, 5) : main;
  };

  const insertMention = (roleName: string) => {
    const short = getShortChipName(roleName);
    setInputText((prev) => (prev ? `${prev} @${short} ` : `@${short} `));
    inputRef.current?.focus({ preventScroll: true });
  };

  const filteredParticipantName = useMemo(() => {
    if (!filterByRoleId) return null;
    const found = participants.find((p) => p.roleId === filterByRoleId);
    const raw = found?.role?.name || turns.find((t) => t.roleId === filterByRoleId)?.roleName;
    return raw ? getShortChipName(raw) : '该角色';
  }, [filterByRoleId, participants, turns]);

  return (
    <section
      className={`h-full min-h-0 flex flex-col overflow-hidden min-w-0 ${
        variant === 'floating' ? 'bg-transparent' : 'bg-[#F8FAFC]'
      }`}
    >
      {/* 仅在独立三栏 pane 模式显示栏头；剧场与浮窗内已由外层 Tab / 标题承担，但筛选时显示清晰筛选横条 */}
      {variant === 'pane' ? (
        <div className="px-4 py-2.5 bg-white/90 backdrop-blur-sm border-b border-slate-900/8 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquareText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <span className="text-xs font-semibold text-slate-800 truncate">
              {isRoundtable ? '圆桌交锋讨论流' : '结构化讨论流'}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {filterByRoleId ? (
              <button
                type="button"
                onClick={() => setFilterByRoleId(null)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-medium"
              >
                <Filter className="w-2.5 h-2.5" />
                <span>仅看 @{filteredParticipantName}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            ) : null}
            <span className="text-[10.5px] font-mono text-slate-400 tabular-nums">
              {visibleTurns.length} 条
            </span>
          </div>
        </div>
      ) : filterByRoleId ? (
        <div className="px-3.5 py-1.5 bg-blue-50/90 border-b border-blue-200/70 flex items-center justify-between gap-2 shrink-0">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-blue-700 truncate">
            <Filter className="w-3 h-3 shrink-0" />
            <span>当前仅看 @{filteredParticipantName} 的发言（共 {visibleTurns.length} 条）</span>
          </span>
          <button
            type="button"
            onClick={() => setFilterByRoleId(null)}
            className="text-[10.5px] font-semibold text-blue-700 hover:text-blue-900 px-1.5 py-0.5 rounded hover:bg-blue-100/80 shrink-0"
          >
            查看全部
          </button>
        </div>
      ) : null}

      {/* 自然对话流主体 */}
      <div
        ref={scrollRef}
        className={`flex-1 min-h-0 overflow-y-auto space-y-2.5 ${
          variant === 'floating' ? 'px-3 pt-2.5 pb-6' : 'px-3.5 pt-3 pb-6'
        }`}
      >
        {groups.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-10">
            <div className="w-10 h-10 rounded-2xl bg-white border border-slate-900/8 shadow-xs flex items-center justify-center mb-3">
              <Sparkles className="w-4 h-4 text-blue-600" />
            </div>
            <div className="text-xs font-semibold text-slate-800">讨论室已就绪</div>
            <p className="text-[11.5px] text-slate-500 mt-1 leading-5">
              在下方输入议题即可召唤左侧 3D 合伙人登台讨论，或点「+ 派任务」直接派活。
            </p>
          </div>
        ) : (
          groups.map((group, idx) => {
            const isLast = idx === groups.length - 1;
            const isCollapsed = collapsedGroups[group.key] ?? false;

            if (group.stage === 'USER_INPUT') {
              return (
                <div key={group.key} className="space-y-2">
                  {group.turns.map((turn) => (
                    <TurnMessageCard
                      key={turn.id}
                      turn={turn}
                      startedAtMs={turnStartedAtMs[turn.id]}
                      isRoundtable={isRoundtable}
                      participantIndex={participantIndexMap.get(turn.roleId || '') ?? 0}
                      roleAvatar={turn.roleId ? roleAvatarMap.get(turn.roleId) : undefined}
                      isFocused={activeFocusId === turn.id}
                      onFocusTurn={onFocusTurn}
                      onConvertToTask={(t) => void handleConvertTurnToTask(t)}
                      onAdoptReaction={(t) => void handleAdoptReaction(t)}
                    />
                  ))}
                </div>
              );
            }

            return (
              <div key={group.key} className="space-y-2">
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className="w-full flex items-center gap-2 py-1 text-[11px] font-medium text-slate-400 hover:text-slate-700 transition-colors"
                >
                  <span className="inline-flex items-center gap-1 shrink-0">
                    {isCollapsed ? (
                      <ChevronRight className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                    <span>{group.label}</span>
                    {isLast && running ? (
                      <span className="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse" />
                    ) : null}
                  </span>
                  <span className="flex-1 h-px bg-slate-200/80" />
                  <span className="font-mono text-[10px] tabular-nums shrink-0">
                    {group.turns.length} 条
                  </span>
                </button>

                {!isCollapsed ? (
                  <div className="space-y-2">
                    {group.turns.map((turn) => (
                      <TurnMessageCard
                        key={turn.id}
                        turn={turn}
                        startedAtMs={turnStartedAtMs[turn.id]}
                        isRoundtable={isRoundtable}
                        participantIndex={participantIndexMap.get(turn.roleId || '') ?? 0}
                        roleAvatar={turn.roleId ? roleAvatarMap.get(turn.roleId) : undefined}
                        isFocused={activeFocusId === turn.id}
                        onFocusTurn={onFocusTurn}
                        onConvertToTask={(t) => void handleConvertTurnToTask(t)}
                        onAdoptReaction={(t) => void handleAdoptReaction(t)}
                      />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })
        )}
      </div>

      {/* 底部极简全能插话栏 + 原地行内 1 行快速派任务 */}
      <div
        className={`relative p-2.5 border-t border-slate-900/8 shrink-0 space-y-1.5 ${
          variant === 'floating' ? 'bg-white/80 backdrop-blur-md' : 'bg-white'
        }`}
      >
        {/* `/` 斜杠命令磨砂浮窗菜单 */}
        {matchingSlashCommands.length > 0 ? (
          <div className="liquid-glass animate-subtle-in absolute bottom-[calc(100%+6px)] left-2.5 right-2.5 z-30 rounded-xl p-1.5 space-y-0.5">
            <div className="px-2 py-1 text-[10px] font-mono uppercase tracking-wider text-slate-400 flex items-center justify-between">
              <span className="inline-flex items-center gap-1">
                <Slash className="w-3 h-3 text-blue-600" />
                快捷斜杠命令
              </span>
              <span>↑↓ 选择 · Enter 确认</span>
            </div>
            {matchingSlashCommands.map((item, idx) => (
              <button
                key={item.cmd}
                type="button"
                onClick={() => {
                  setInputText(item.template);
                  inputRef.current?.focus({ preventScroll: true });
                }}
                className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                  idx === slashIndex
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-700 hover:bg-slate-900/5'
                }`}
              >
                <span className="font-mono font-semibold text-[11.5px]">{item.usage}</span>
                <span className="text-[11px] text-slate-500 truncate">{item.desc}</span>
              </button>
            ))}
          </div>
        ) : null}

        {/* 原地行内 1 行快速派任务条（点击 + 派任务 展开，回车立即让左侧 3D 小人干活） */}
        {quickTaskOpen ? (
          <div className="rounded-xl bg-blue-50/75 border border-blue-200/80 p-1.5 flex items-center gap-1.5 animate-subtle-in">
            <input
              ref={quickTaskInputRef}
              type="text"
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleQuickDispatchTask();
                } else if (e.key === 'Escape') {
                  setQuickTaskOpen(false);
                }
              }}
              placeholder="输入专项任务，回车直接派左侧小人执行..."
              className="flex-1 min-w-0 rounded-lg bg-white border border-blue-200/80 focus:border-blue-500 outline-none px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400"
            />
            <OpticalSelect
              value={quickTaskAssignee}
              onChange={setQuickTaskAssignee}
              size="xs"
              align="right"
              ariaLabel="指派执行小人"
              options={[
                { value: '__ALL__', label: '全体共议' },
                ...participants.map((p) => ({
                  value: p.roleId,
                  label: getShortChipName(p.role?.name ?? p.roleId),
                })),
              ]}
            />
            <button
              type="button"
              disabled={quickTaskSending || !quickTaskTitle.trim()}
              onClick={() => void handleQuickDispatchTask()}
              className="tactile-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 text-white text-[11px] font-semibold shrink-0"
            >
              {quickTaskSending ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span>派活</span>
            </button>
            <button
              type="button"
              onClick={() => setQuickTaskOpen(false)}
              className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/80 shrink-0"
              aria-label="收起速派任务条"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : null}

        {/* 点名 + 行内快速派任务 + 快捷收敛胶囊行 */}
        <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
          {participants.slice(0, 4).map((p) => {
            const name = p.role?.name ?? p.roleId;
            const short = getShortChipName(name);
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => insertMention(name)}
                title={`@${name}`}
                className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-[10.5px] font-medium text-slate-600 transition-colors shrink-0"
              >
                @{short}
              </button>
            );
          })}
          <span className="text-slate-200 mx-0.5">|</span>
          <button
            type="button"
            onClick={() => {
              setQuickTaskOpen((v) => {
                const next = !v;
                if (next) {
                  window.setTimeout(() => quickTaskInputRef.current?.focus(), 20);
                }
                return next;
              });
            }}
            className={`inline-flex items-center gap-0.5 px-2 py-0.5 rounded-full text-[10.5px] font-medium transition-colors shrink-0 ${
              quickTaskOpen
                ? 'bg-blue-600 text-white'
                : 'bg-blue-50/90 hover:bg-blue-100 text-blue-700'
            }`}
          >
            <Plus className="w-2.5 h-2.5" />
            <span>派任务</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setInputText('/converge');
              inputRef.current?.focus({ preventScroll: true });
            }}
            className="px-2 py-0.5 rounded-full bg-slate-100 hover:bg-slate-200 text-[10.5px] font-mono text-slate-600 transition-colors shrink-0"
          >
            /converge
          </button>
        </div>

        <div className="flex items-end gap-2">
          <textarea
            ref={inputRef}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSendFollowUp();
                return;
              }

              if (matchingSlashCommands.length > 0) {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSlashIndex((i) => (i + 1) % matchingSlashCommands.length);
                  return;
                }
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setSlashIndex(
                    (i) =>
                      (i - 1 + matchingSlashCommands.length) %
                      matchingSlashCommands.length,
                  );
                  return;
                }
                if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                  e.preventDefault();
                  const picked = matchingSlashCommands[slashIndex];
                  if (picked) {
                    const isExactNoArgCommand =
                      !picked.template.endsWith(' ') &&
                      inputText.trim().toLowerCase() === picked.template.toLowerCase();
                    if (e.key === 'Enter' && isExactNoArgCommand) {
                      void handleSendFollowUp();
                    } else {
                      setInputText(picked.template);
                    }
                  }
                  return;
                }
                if (e.key === 'Escape') {
                  setInputText('');
                  return;
                }
              }
            }}
            rows={2}
            disabled={sending}
            placeholder={
              isCheckpointPaused
                ? '轮间暂停中：输入董事长插话进入下一轮（Ctrl+Enter 发送）...'
                : running
                  ? '讨论进行中（可点上方「+ 派任务」或敲 /converge 立即汇总）...'
                  : '输入追问、@某合伙人 或敲 / 使用指令（Ctrl+Enter 发送）...'
            }
            className="flex-1 resize-none rounded-xl bg-[#F8FAFC] border border-slate-900/10 focus:bg-white focus:border-blue-500 outline-none px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 disabled:opacity-60"
          />
          <button
            type="button"
            disabled={
              (running && !inputText.trimStart().startsWith('/')) ||
              sending ||
              !inputText.trim()
            }
            onClick={() => void handleSendFollowUp()}
            className="tactile-btn h-9 px-3.5 rounded-xl bg-[#0F172A] hover:bg-blue-600 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
          >
            {sending ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            <span>发送</span>
          </button>
        </div>
      </div>
    </section>
  );
}
