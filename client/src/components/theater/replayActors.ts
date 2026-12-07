import {
  ROUNDTABLE_STANCE_META,
  type OfficeActorActivity,
  type OfficeActorState,
  type OfficeActorZone,
  type RoleDTO,
  type RoomParticipantDTO,
  type RoundtableStance,
  type TurnDTO,
} from '@shared/types';

const VALID_STANCES = new Set<RoundtableStance>([
  'propose',
  'build_on',
  'challenge',
  'align',
  'coordinate',
]);

/** 剥离角色名中的副标题与括号后缀，获得自然亲切的称呼（如 `林深 · 战略增长合伙人` → `林深`） */
export function getShortRoleLabel(fullName?: string | null): string {
  if (!fullName) return '合伙人';
  const stripped = fullName
    .split(/[·\-—(（]/)[0]
    ?.replace(/\s+/g, ' ')
    .trim();
  if (stripped && stripped.length <= 8) return stripped;
  return (stripped || fullName.trim()).slice(0, 8);
}

/** 剥离 Markdown 标记与公文模板前缀，提炼清爽口语字幕 */
export function stripMarkdownToNaturalText(raw: string): string {
  if (!raw) return '';
  let text = raw
    // 剔除思考标签与围栏代码块
    .replace(/<think>[\s\S]*?<\/think>/gi, ' ')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    // 剔除标题井号、引用符与列表符号
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^>\s*/gm, '')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/^\s*\d+[.)、]\s+/gm, '')
    // 剔除加粗/斜体与链接语法
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');

  // 去掉开头常见的模板前缀，直出核心内容
  text = text
    .replace(
      /^(?:核心结论|结论摘要|核心观点|核心主张|提案要点|TL;DR|Summary)\s*[:：]\s*/i,
      '',
    )
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return text;
}

/** 裁剪为不超过 maxChars 字的紧凑口语台词，尽量在自然停顿标点处收口 */
export function clipNaturalSpeech(text: string, maxChars = 34): string {
  const clean = stripMarkdownToNaturalText(text);
  if (!clean) return '';
  if (clean.length <= maxChars) return clean;
  const slice = clean.slice(0, maxChars);
  const punctIdx = Math.max(
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？'),
    slice.lastIndexOf('；'),
    slice.lastIndexOf('，'),
  );
  if (punctIdx >= Math.floor(maxChars * 0.55)) {
    return `${slice.slice(0, punctIdx + 1)}`;
  }
  return `${slice.trim()}…`;
}

/** 从 TurnDTO 的 structuredPayload 中安全解析立场、互动对象与口语气泡 */
export function parseTurnTheaterMeta(turn: TurnDTO): {
  stance?: RoundtableStance;
  targetRoleId?: string;
  targetRoleName?: string;
  speechBubble?: string;
  coordinationNote?: string;
} {
  const payload = turn.structuredPayload;
  if (!payload || typeof payload !== 'object') return {};

  const rawStance = typeof payload.stance === 'string' ? payload.stance.trim() : '';
  const stance = VALID_STANCES.has(rawStance as RoundtableStance)
    ? (rawStance as RoundtableStance)
    : undefined;

  const targetRoleId =
    typeof payload.targetRoleId === 'string' && payload.targetRoleId.trim()
      ? payload.targetRoleId.trim()
      : undefined;

  const targetRoleName =
    typeof payload.targetRoleName === 'string' && payload.targetRoleName.trim()
      ? payload.targetRoleName.trim()
      : undefined;

  const speechBubble =
    typeof payload.speechBubble === 'string' && payload.speechBubble.trim()
      ? clipNaturalSpeech(payload.speechBubble, 34)
      : undefined;

  const coordinationNote =
    typeof payload.coordinationNote === 'string' && payload.coordinationNote.trim()
      ? clipNaturalSpeech(payload.coordinationNote, 28)
      : undefined;

  return {
    stance,
    targetRoleId,
    targetRoleName,
    speechBubble,
    coordinationNote,
  };
}

/** 为单条 Turn 提取适合字幕台展示的 2 行自然台词 */
export function extractSpotlightSubtitle(turn: TurnDTO, maxChars = 96): string {
  const meta = parseTurnTheaterMeta(turn);
  const cleanedBody = stripMarkdownToNaturalText(turn.contentText || '');
  if (cleanedBody) {
    return cleanedBody.length > maxChars
      ? `${cleanedBody.slice(0, maxChars).trim()}…`
      : cleanedBody;
  }
  if (meta.speechBubble) return meta.speechBubble;
  if (turn.status === 'STREAMING') {
    return '正在推演核心观点与方案细节…';
  }
  return '已完成本轮观点整理。';
}

/**
 * 将任意一条历史/当前 TurnDTO 确定性合成为逼真的 3D 办公室演员状态快照，
 * 驱动上方 3D 阳光工作室实时演绎那一刻的走位、白板提案、对话弧线与咖啡角协调！
 */
export function synthesizeActorsForTurn(params: {
  turn: TurnDTO;
  allParticipants: RoomParticipantDTO[];
  roles: RoleDTO[];
  previousTurns?: TurnDTO[];
}): OfficeActorState[] {
  const { turn, allParticipants, roles, previousTurns = [] } = params;
  const roleMap = new Map(roles.map((r) => [r.id, r]));
  const updatedAt = turn.createdAt || new Date().toISOString();

  // 1. 组装有序的参会演员基线名单
  const orderedParticipants = [...allParticipants].sort(
    (a, b) => a.joinOrder - b.joinOrder,
  );
  const roster: Array<{
    roleId: string;
    roleName: string;
    shortName: string;
    modelName: string;
  }> = orderedParticipants.map((p) => {
    const role = p.role ?? roleMap.get(p.roleId);
    const fullName = role?.name || p.roleId;
    const modelName =
      p.effectiveProvider?.modelName ||
      role?.defaultProvider?.modelName ||
      'default';
    return {
      roleId: p.roleId,
      roleName: fullName,
      shortName: getShortRoleLabel(fullName),
      modelName,
    };
  });

  // 确保当前发言角色即使不在 participants 里也能出现在舞台上
  if (
    turn.senderType === 'role' &&
    turn.roleId &&
    !roster.some((r) => r.roleId === turn.roleId)
  ) {
    const role = roleMap.get(turn.roleId);
    const fullName = turn.roleName || role?.name || turn.roleId;
    roster.push({
      roleId: turn.roleId,
      roleName: fullName,
      shortName: getShortRoleLabel(fullName),
      modelName:
        turn.providerSnapshot?.modelName ||
        role?.defaultProvider?.modelName ||
        'default',
    });
  }

  if (roster.length === 0) return [];

  // 2. 人类董事长发言：检测是否 @ 点名了特定伙伴，触发集体倾听/被点名回应
  if (turn.senderType === 'human') {
    const rawHuman = turn.contentText || '';
    const mentioned = roster.filter(
      (r) =>
        rawHuman.includes(`@${r.shortName}`) ||
        rawHuman.includes(`@${r.roleName}`),
    );
    const mentionedSet = new Set(mentioned.map((m) => m.roleId));

    return roster.map((actor, idx) => {
      const isMentioned = mentionedSet.has(actor.roleId);
      const isPrimaryListener = mentionedSet.size === 0 && idx === 0;
      const activity: OfficeActorActivity = isMentioned
        ? 'responding'
        : isPrimaryListener
          ? 'thinking'
          : 'idle';
      return {
        roleId: actor.roleId,
        roleName: actor.roleName,
        modelName: actor.modelName,
        activity,
        zone: 'seat',
        speechBubble: isMentioned ? '收到董事长指示，立刻跟进' : undefined,
        updatedAt,
      };
    });
  }

  // 3. 系统消息：全员自然在席待命
  if (turn.senderType !== 'role' || !turn.roleId) {
    return roster.map((actor) => ({
      roleId: actor.roleId,
      roleName: actor.roleName,
      modelName: actor.modelName,
      activity: 'idle',
      zone: 'seat',
      updatedAt,
    }));
  }

  const speakerId = turn.roleId;
  const speakerIndex = roster.findIndex((r) => r.roleId === speakerId);
  const meta = parseTurnTheaterMeta(turn);
  const stage = turn.stage;

  // 解析互动目标角色 ID（优先 structuredPayload.targetRoleId -> 姓名匹配 -> 上一位发言伙伴）
  let resolvedTargetId =
    meta.targetRoleId &&
    meta.targetRoleId !== speakerId &&
    roster.some((r) => r.roleId === meta.targetRoleId)
      ? meta.targetRoleId
      : undefined;

  if (!resolvedTargetId && meta.targetRoleName) {
    const targetShort = getShortRoleLabel(meta.targetRoleName);
    const byName = roster.find(
      (r) =>
        r.roleId !== speakerId &&
        (r.roleName === meta.targetRoleName ||
          r.shortName === targetShort ||
          r.roleName.includes(targetShort)),
    );
    if (byName) resolvedTargetId = byName.roleId;
  }

  const needsPartner =
    meta.stance === 'coordinate' ||
    meta.stance === 'challenge' ||
    meta.stance === 'build_on' ||
    meta.stance === 'align' ||
    stage === 'ROUNDTABLE_DEBATE' ||
    stage === 'CROSS_REVIEW';

  if (!resolvedTargetId && needsPartner && roster.length > 1) {
    for (let i = previousTurns.length - 1; i >= 0; i -= 1) {
      const prev = previousTurns[i];
      if (
        prev.senderType === 'role' &&
        prev.roleId &&
        prev.roleId !== speakerId &&
        roster.some((r) => r.roleId === prev.roleId)
      ) {
        resolvedTargetId = prev.roleId;
        break;
      }
    }
    if (!resolvedTargetId && speakerIndex >= 0) {
      resolvedTargetId = roster[(speakerIndex + 1) % roster.length]?.roleId;
    }
  }

  const targetActor = resolvedTargetId
    ? roster.find((r) => r.roleId === resolvedTargetId)
    : undefined;

  const bubble =
    meta.speechBubble ||
    clipNaturalSpeech(turn.contentText || '', 34) ||
    (meta.stance ? ROUNDTABLE_STANCE_META[meta.stance].verb : '分享关键判断');

  const isStreamingEmpty =
    turn.status === 'STREAMING' && !(turn.contentText || '').trim();

  // 4. 决定发言人与互动对象的物理走位和动作
  let speakerZone: OfficeActorZone = 'seat';
  let speakerActivity: OfficeActorActivity = isStreamingEmpty
    ? 'thinking'
    : 'speaking';
  let effectiveStance: RoundtableStance | undefined = meta.stance;

  const isCoordinate = meta.stance === 'coordinate';
  const isWhiteboardStage =
    stage === 'INTAKE' ||
    stage === 'ROUNDTABLE_PITCH' ||
    stage === 'SYNTHESIZE' ||
    meta.stance === 'propose';

  if (isCoordinate) {
    speakerZone = 'huddle';
    speakerActivity = 'coordinating';
    effectiveStance = 'coordinate';
  } else if (isWhiteboardStage) {
    speakerZone = 'whiteboard';
    speakerActivity =
      stage === 'SYNTHESIZE' ? 'writing_board' : 'presenting';
    effectiveStance = meta.stance ?? 'propose';
  } else if (
    stage === 'ROUNDTABLE_DEBATE' ||
    stage === 'CROSS_REVIEW' ||
    stage === 'EXECUTE'
  ) {
    speakerZone = 'seat';
    speakerActivity = isStreamingEmpty ? 'thinking' : 'speaking';
    if (!effectiveStance) {
      effectiveStance = stage === 'CROSS_REVIEW' ? 'challenge' : 'build_on';
    }
  }

  // 5. 生成全员快照
  return roster.map((actor) => {
    if (actor.roleId === speakerId) {
      return {
        roleId: actor.roleId,
        roleName: actor.roleName,
        modelName: turn.providerSnapshot?.modelName || actor.modelName,
        activity: speakerActivity,
        zone: speakerZone,
        stance: effectiveStance,
        targetRoleId: targetActor?.roleId,
        targetRoleName: targetActor?.roleName,
        speechBubble: bubble,
        updatedAt,
      };
    }

    // 咖啡角双人协调伙伴：同步走入东侧咖啡角面对面回应
    if (isCoordinate && targetActor && actor.roleId === targetActor.roleId) {
      return {
        roleId: actor.roleId,
        roleName: actor.roleName,
        modelName: actor.modelName,
        activity: 'responding',
        zone: 'huddle',
        targetRoleId: speakerId,
        targetRoleName: roster[speakerIndex]?.roleName,
        speechBubble: meta.coordinationNote || '好，我们把细节对齐一下',
        updatedAt,
      };
    }

    // 圆桌交锋/红队质疑的被回应对象：在席点头回应并拉出对话弧线
    if (!isCoordinate && targetActor && actor.roleId === targetActor.roleId) {
      return {
        roleId: actor.roleId,
        roleName: actor.roleName,
        modelName: actor.modelName,
        activity: 'responding',
        zone: 'seat',
        updatedAt,
      };
    }

    // 其他合伙人自然在席旁听
    return {
      roleId: actor.roleId,
      roleName: actor.roleName,
      modelName: actor.modelName,
      activity: 'idle',
      zone: 'seat',
      updatedAt,
    };
  });
}
