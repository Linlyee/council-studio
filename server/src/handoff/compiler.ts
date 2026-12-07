/**
 * DCHP v1.0 决策编译器 (Handoff Compiler) 与持久化仓储
 *
 * 设计原则（严格对齐 #11 红队裁决）：
 * 1. 元数据确定性组装：pack_id / project_id(nullable) / room_id / run_id / revision /
 *    participants / references(含可信度) / content_hash 全部由程序代码确定性构建；
 * 2. LLM 草案容错提取：支持结构化对象、Markdown 内嵌脏 JSON（jsonrepair 修复）、
 *    纯 Markdown 文本三层降级，永不阻塞交付；
 * 3. 否决项自动转负面约束：所有 promote_to_negative_constraint 项自动汇总至 negative_constraints；
 * 4. 双轨同源落库与自动工作区原子同步。
 */
import crypto from 'node:crypto';
import { jsonrepair } from 'jsonrepair';
import { ulid } from 'ulid';
import { z } from 'zod';
import {
  PRESET_META,
  REACTION_META,
  type BlackboardState,
  type CompletedCustomTaskSummary,
  type DchpCoreStrategy,
  type DchpDecisionLog,
  type DchpHandoffDirectives,
  type DchpHandoffPayload,
  type DchpIntent,
  type DchpKeyMessage,
  type DchpReference,
  type DchpSection,
  type DchpStyleAndGuardrails,
  type HandoffPackDTO,
  type HandoffStatus,
  type PresetType,
  type ProposalVersion,
  type RoomReactionDTO,
  type RoomTaskDTO,
  type RoundtableNote,
  type SubtaskDTO,
  type UpdateHandoffContentInput,
} from '../../../shared/types';
import {
  type DbRow,
  getAppSettings,
  getDb,
  mapHandoffPackRow,
  mapRoomReactionRow,
  mapRoomTaskRow,
  safeJsonParse,
} from '../db/index';
import type { CompileHandoffInput, CompileHandoffResult } from './contract';
import {
  renderHandoffDocuments,
  type RoundtableRenderContext,
} from './renderer';
import { syncHandoffToWorkspace } from './workspaceSync';

// ==================== Zod 校验 Schema ====================

const DchpSectionSchema = z.object({
  section_id: z.string().min(1),
  title: z.string().min(1),
  goal: z.string().min(1),
  key_points: z.array(z.string().min(1)).min(1),
  target_length: z.string().optional(),
  evidence_refs: z.array(z.string()).optional(),
  transition_hint: z.string().optional(),
});

const DchpPayloadStrictSchema = z.object({
  schema_version: z.literal('dchp/1.0'),
  pack_id: z.string().min(1),
  project_id: z.string().nullable(),
  room_id: z.string().min(1),
  run_id: z.string().min(1),
  revision: z.number().int().min(1),
  status: z.enum(['draft', 'approved', 'superseded']),
  content_hash: z.string().min(1),
  created_at: z.string().min(1),
  meta: z.object({
    title: z.string().min(1),
    one_line_pitch: z.string().min(1),
    origin_mode: z.enum(['project', 'quick_chat']),
    preset_type: z.enum([
      'generic_brief',
      'article_longform',
      'short_video_script',
      'xiaohongshu_note',
      'product_prd',
    ]),
    language: z.string().min(1),
  }),
  intent: z.object({
    objective: z.string().min(1),
    cta: z.string().optional(),
    success_metrics: z.array(z.string()).optional(),
    target_audience: z.object({
      persona: z.string().min(1),
      pain_points: z.array(z.string()),
      sophistication_level: z
        .enum(['beginner', 'practitioner', 'expert', 'executive'])
        .optional(),
      consumption_context: z.string().optional(),
    }),
  }),
  core_strategy: z.object({
    thesis: z.string().min(1),
    differentiation: z.string().optional(),
    key_messages: z.array(
      z.object({
        id: z.string().min(1),
        claim: z.string().min(1),
        supporting_angle: z.string().optional(),
        priority: z.enum(['must_have', 'should_have', 'optional']),
      }),
    ),
  }),
  structure: z.object({
    sections: z.array(DchpSectionSchema).min(1),
    preset_payload: z.record(z.unknown()).optional(),
  }),
  style_and_guardrails: z.object({
    tone_voice: z.string().min(1),
    style_do: z.array(z.string()).optional(),
    style_dont: z.array(z.string()).optional(),
    hard_constraints: z.array(z.string()),
    negative_constraints: z.array(z.string()),
  }),
  references: z.array(
    z.object({
      ref_id: z.string().min(1),
      title: z.string().min(1),
      snippet_or_uri: z.string(),
      source_type: z.enum(['user_upload', 'web_verified', 'model_hypothesis']),
      credibility: z.enum(['high', 'medium', 'unverified_needs_check']),
      usage_note: z.string().optional(),
    }),
  ),
  decision_log: z.object({
    participants: z.array(
      z.object({
        role_id: z.string().min(1),
        role_name: z.string().min(1),
        role_type: z
          .enum(['moderator', 'specialist', 'critic', 'synthesizer'])
          .optional(),
        model_id: z.string().min(1),
      }),
    ),
    adopted: z.array(
      z.object({
        topic: z.string().min(1),
        decision: z.string().min(1),
        proposed_by: z.string().optional(),
        rationale: z.string().optional(),
        decided_by: z.enum(['consensus', 'human_override', 'moderator']),
      }),
    ),
    rejected: z.array(
      z.object({
        topic: z.string().min(1),
        rejected_option: z.string().min(1),
        proposed_by: z.string().optional(),
        rejection_reason: z.string().min(1),
        promote_to_negative_constraint: z.boolean(),
      }),
    ),
    open_questions: z
      .array(
        z.object({
          question: z.string().min(1),
          handling_mode: z.enum(['creator_discretion', 'ask_human_first']),
          suggested_default: z.string().optional(),
        }),
      )
      .optional(),
  }),
  handoff_directives: z
    .object({
      creator_role_hint: z.string().optional(),
      execution_checklist: z.array(z.string()).optional(),
      feedback_endpoint: z.string().optional(),
    })
    .optional(),
});

// ==================== 工具函数 ====================

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readStr(
  obj: Record<string, unknown> | undefined,
  keys: string[],
  fallback = '',
): string {
  if (!obj) return fallback;
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  }
  return fallback;
}

function readStrArray(
  obj: Record<string, unknown> | undefined,
  keys: string[],
): string[] {
  if (!obj) return [];
  for (const key of keys) {
    const val = obj[key];
    if (Array.isArray(val)) {
      return val
        .map((item) => (typeof item === 'string' ? item.trim() : ''))
        .filter((s) => s.length > 0);
    }
    if (typeof val === 'string' && val.trim().length > 0) {
      return val
        .split(/\r?\n|；|;/)
        .map((s) => s.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((s) => s.length > 0);
    }
  }
  return [];
}

function dedupeStrings(items: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of items) {
    const cleaned = raw.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(cleaned);
    }
  }
  return result;
}

function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

function getSortedProposalVersions(
  blackboard: BlackboardState,
): ProposalVersion[] {
  const list = blackboard.proposalVersions ?? [];
  return [...list].sort((a, b) => a.version - b.version);
}

interface ProposalExtractedHints {
  objective?: string;
  audience?: string;
  painPoints: string[];
  thesis?: string;
  constraints: string[];
}

/**
 * 从圆桌最新白板（Proposal vN）的 contentMd 中启发式提取受众、痛点、目标、主论点与约束。
 */
function extractHintsFromProposal(
  proposal: ProposalVersion | null,
): ProposalExtractedHints {
  const hints: ProposalExtractedHints = {
    painPoints: [],
    constraints: [],
  };
  if (!proposal) return hints;

  const lines = stripThinkBlocks(proposal.contentMd).split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.replace(/^[-*•>\d.)\s]+/, '').trim();
    if (!line) continue;

    const cleanVal = (pattern: RegExp): string | null => {
      const m = line.match(pattern);
      if (!m || !m[1]) return null;
      return m[1].replace(/^\*{1,2}|\*{1,2}$/g, '').trim();
    };

    if (!hints.objective) {
      const obj = cleanVal(
        /^(?:\*{0,2})(?:核心目标|项目目标|传播目标|业务目标)(?:\*{0,2})[:：]\s*(.+)$/,
      );
      if (obj) hints.objective = obj;
    }
    if (!hints.audience) {
      const aud = cleanVal(
        /^(?:\*{0,2})(?:目标受众|目标读者|核心人群|受众画像)(?:\*{0,2})[:：]\s*(.+)$/,
      );
      if (aud) hints.audience = aud;
    }
    if (!hints.thesis) {
      const th = cleanVal(
        /^(?:\*{0,2})(?:核心论点|主论点|核心主张|唯一主论点|一句话主张|核心定位)(?:\*{0,2})[:：]\s*(.+)$/,
      );
      if (th) hints.thesis = th;
    }

    const pain = cleanVal(
      /^(?:\*{0,2})(?:核心痛点|受众痛点|用户痛点|痛点)(?:\*{0,2})[:：]\s*(.+)$/,
    );
    if (pain) {
      hints.painPoints.push(
        ...pain
          .split(/[；;、]/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 2),
      );
    }

    const constraint = cleanVal(
      /^(?:\*{0,2})(?:硬性约束|红线|禁区|约束边界)(?:\*{0,2})[:：]\s*(.+)$/,
    );
    if (constraint) {
      hints.constraints.push(
        ...constraint
          .split(/[；;]/)
          .map((s) => s.trim())
          .filter((s) => s.length >= 2),
      );
    }
  }

  hints.painPoints = dedupeStrings(hints.painPoints);
  hints.constraints = dedupeStrings(hints.constraints);
  return hints;
}

/**
 * 从圆桌锋芒挑战（challenge）或质疑文本中提取明确被否决的平庸方向，用于沉淀至 rejected 与 negative_constraints。
 */
function extractRejectedDirectionsFromNote(
  note: RoundtableNote,
): Array<{ rejectedOption: string; reason: string }> {
  const results: Array<{ rejectedOption: string; reason: string }> = [];
  const sources = [note.speechBubble, note.proposalDelta].filter(
    (s): s is string => typeof s === 'string' && s.trim().length > 0,
  );
  const combined = sources.join('；');
  if (!combined) return results;

  const rejectionRegex =
    /(?:否决|淘汰|弃用|放弃|砍掉|删掉|去掉|不要采用|避免采用|禁止采用|严禁采用|不要走|别走|避免走|不要写成|避免写成|禁止|严禁|不应采用)\s*[「“"『]?([^，。；;!！?？\n」”"』]{3,42})[」”"』]?/g;

  const seen = new Set<string>();
  let match: RegExpExecArray | null;
  while ((match = rejectionRegex.exec(combined)) !== null) {
    const rawTarget = (match[1] ?? '')
      .replace(/^(那种|这种|任何|盲目|单纯|传统的|老套的)/, '')
      .trim();
    if (rawTarget.length < 3) continue;
    const key = rawTarget.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const reason =
      note.proposalDelta?.trim() && note.proposalDelta.trim() !== rawTarget
        ? `第 ${note.round} 轮 ${note.roleName} 锋芒挑战指出需规避并收敛替代方向：${note.proposalDelta.trim().slice(0, 120)}`
        : `第 ${note.round} 轮 ${note.roleName} 锋芒挑战明确否决该方向`;
    results.push({ rejectedOption: rawTarget, reason });
  }

  return results;
}

/**
 * 按房间读取全部自定义任务（含指派角色名与覆盖模型名）。
 */
export function loadRoomTasksByRoomId(roomId: string): RoomTaskDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT t.*,
              r.name AS assignee_role_name,
              p.name AS override_provider_name
       FROM room_tasks t
       LEFT JOIN roles r ON r.id = t.assignee_role_id
       LEFT JOIN model_providers p ON p.id = t.override_provider_id
       WHERE t.room_id = ?
       ORDER BY t.sort_order ASC, t.created_at ASC`,
    )
    .all(roomId) as DbRow[];

  return rows.map((row) => ({
    ...mapRoomTaskRow(row),
    assigneeRoleName: row.assignee_role_name
      ? String(row.assignee_role_name)
      : null,
    overrideProviderName: row.override_provider_name
      ? String(row.override_provider_name)
      : null,
  }));
}

/**
 * 按房间读取最近 30 条董事长 Reaction 互动记录（含目标角色名）。
 */
export function loadRoomReactionsByRoomId(roomId: string): RoomReactionDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT rr.*, r.name AS target_role_name
       FROM room_reactions rr
       LEFT JOIN roles r ON r.id = rr.target_role_id
       WHERE rr.room_id = ?
       ORDER BY rr.created_at DESC
       LIMIT 30`,
    )
    .all(roomId) as DbRow[];

  return rows.map((row) => ({
    ...mapRoomReactionRow(row),
    targetRoleName: row.target_role_name ? String(row.target_role_name) : null,
  }));
}

function mergeHumanSignals(
  blackboardSignals: string[] | undefined,
  reactions: RoomReactionDTO[],
): string[] {
  const raw: string[] = [...(blackboardSignals ?? [])];
  for (const r of reactions) {
    const meta = REACTION_META[r.kind];
    if (!meta) continue;
    if (!meta.turnsIntoSignal && !r.note?.trim()) continue;
    const target = r.targetRoleName ? `@${r.targetRoleName}` : '当前方案';
    const notePart = r.note?.trim() ? `：${r.note.trim()}` : '';
    const candidate = `${meta.signalPrefix}（${target}）${notePart}`;
    // 若 blackboard.humanSignals 已经包含该备注核心文本则不重复拼接
    const noteTrim = r.note?.trim();
    const alreadyCovered = raw.some((existing) => {
      if (existing.trim() === candidate) return true;
      if (noteTrim && existing.includes(noteTrim) && existing.includes(meta.signalPrefix)) {
        return true;
      }
      return false;
    });
    if (!alreadyCovered) {
      raw.push(candidate);
    }
  }
  return dedupeStrings(raw);
}

/**
 * 统一加载圆桌演进、自定义任务与董事长互动信号上下文（供编译、Approve 重渲染与 MCP 共享）。
 */
export function loadHandoffRenderContext(
  roomId: string,
  runId: string,
  blackboard?: BlackboardState,
): RoundtableRenderContext | undefined {
  let bb: Partial<BlackboardState> | undefined = blackboard;
  if (!bb) {
    const db = getDb();
    const row = db
      .prepare('SELECT blackboard_json FROM runs WHERE id = ?')
      .get(runId) as DbRow | undefined;
    if (row?.blackboard_json) {
      bb = safeJsonParse<Partial<BlackboardState>>(
        row.blackboard_json as string,
        {},
      );
    }
  }

  const proposalVersions = Array.isArray(bb?.proposalVersions)
    ? bb.proposalVersions
    : [];
  const roundtableNotes = Array.isArray(bb?.roundtableNotes)
    ? bb.roundtableNotes
    : [];
  const completedCustomTasks = Array.isArray(bb?.completedCustomTasks)
    ? bb.completedCustomTasks
    : [];
  const roomTasks = loadRoomTasksByRoomId(roomId);

  // 合并黑板与数据库中的 reactions（按 id 去重）
  const dbReactions = loadRoomReactionsByRoomId(roomId);
  const reactionMap = new Map<string, RoomReactionDTO>();
  for (const r of dbReactions) {
    reactionMap.set(r.id, r);
  }
  for (const r of bb?.reactions ?? []) {
    if (!reactionMap.has(r.id)) {
      reactionMap.set(r.id, r);
    }
  }
  const reactions = Array.from(reactionMap.values());
  const humanSignals = mergeHumanSignals(bb?.humanSignals, reactions);

  if (
    proposalVersions.length === 0 &&
    roundtableNotes.length === 0 &&
    roomTasks.length === 0 &&
    completedCustomTasks.length === 0 &&
    humanSignals.length === 0 &&
    reactions.length === 0
  ) {
    return undefined;
  }

  return {
    proposalVersions,
    roundtableNotes,
    roomTasks,
    completedCustomTasks,
    humanSignals,
    reactions,
  };
}

interface NormalizedCustomTaskOutcome {
  taskId: string;
  title: string;
  priority: 'P0' | 'P1' | 'P2';
  assigneeRoleName: string;
  summary: string;
  mergedToBoard: boolean;
}

const PRIORITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2 };

function collectCompletedCustomTaskOutcomes(
  roomTasks: RoomTaskDTO[],
  completedInBlackboard: CompletedCustomTaskSummary[],
): NormalizedCustomTaskOutcome[] {
  const byId = new Map<string, NormalizedCustomTaskOutcome>();

  for (const t of roomTasks) {
    if (t.status === 'DONE' && (t.outputSummary?.trim() || t.mergedToBoard)) {
      byId.set(t.id, {
        taskId: t.id,
        title: t.title.trim(),
        priority: t.priority,
        assigneeRoleName:
          t.assigneeRoleName?.trim() ||
          (t.assigneeRoleId ? t.assigneeRoleId : '全体合伙人共议'),
        summary: t.outputSummary?.trim() || t.description.trim() || `已完成专项任务「${t.title}」`,
        mergedToBoard: t.mergedToBoard,
      });
    }
  }

  for (const c of completedInBlackboard) {
    const existing = byId.get(c.taskId);
    if (existing) {
      existing.mergedToBoard = true;
      if (c.summary?.trim() && c.summary.trim().length > existing.summary.length) {
        existing.summary = c.summary.trim();
      }
      if (c.assigneeRoleName?.trim()) {
        existing.assigneeRoleName = c.assigneeRoleName.trim();
      }
    } else if (c.title?.trim() && c.summary?.trim()) {
      byId.set(c.taskId, {
        taskId: c.taskId,
        title: c.title.trim(),
        priority: 'P1',
        assigneeRoleName: c.assigneeRoleName?.trim() || '全体合伙人共议',
        summary: c.summary.trim(),
        mergedToBoard: true,
      });
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1),
  );
}

function classifyHumanSignals(signals: string[]): {
  hardConstraintSignals: string[];
  adoptedSignals: string[];
  rejectedSignals: Array<{ option: string; reason: string }>;
  openQuestionSignals: string[];
} {
  const hardConstraintSignals: string[] = [];
  const adoptedSignals: string[] = [];
  const rejectedSignals: Array<{ option: string; reason: string }> = [];
  const openQuestionSignals: string[] = [];

  for (const raw of signals) {
    const sig = raw.trim();
    if (!sig) continue;

    const isDoubt = /(存疑|质疑|待核查|待核实|需核实|疑问|doubt)/i.test(sig);
    const isReject =
      /(否决|淘汰|禁止|严禁|不要采用|不要写|别写|删掉|砍掉|放弃|避免采用)/.test(sig);
    const isAdoptOrFocus =
      /(采纳|聚焦|拍板|必须|务必|重点|强调|保留|突出|优先|落实|adopt|focus)/i.test(sig);

    if (isReject) {
      const m = sig.match(
        /(?:否决|淘汰|禁止|严禁|不要采用|不要写|别写|删掉|砍掉|放弃|避免采用)\s*[「“"『]?([^，。；;!！?？\n」”"』]{2,42})[」”"』]?/,
      );
      const option = m?.[1]?.trim() || sig;
      rejectedSignals.push({
        option,
        reason: `董事长现场信号明确否决/禁止：${sig}`,
      });
    }

    if (isDoubt) {
      openQuestionSignals.push(sig);
    }

    if (isAdoptOrFocus && !isDoubt) {
      hardConstraintSignals.push(
        sig.startsWith('[董事长') || sig.startsWith('董事长')
          ? sig
          : `董事长重点指令：${sig}`,
      );
      if (/(采纳|拍板|adopt)/i.test(sig)) {
        adoptedSignals.push(sig);
      }
    }
  }

  return {
    hardConstraintSignals: dedupeStrings(hardConstraintSignals),
    adoptedSignals: dedupeStrings(adoptedSignals),
    rejectedSignals,
    openQuestionSignals: dedupeStrings(openQuestionSignals),
  };
}

/**
 * 从终审 LLM 原始文本中容错提取 JSON 对象（支持 fenced code block 与 jsonrepair）。
 */
function tryExtractDraftFromText(
  synthesizerText: string,
): { draft: Record<string, unknown> | null; repaired: boolean } {
  const cleaned = stripThinkBlocks(synthesizerText);
  if (!cleaned) return { draft: null, repaired: false };

  const candidates: string[] = [];
  const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fencedRegex.exec(cleaned)) !== null) {
    if (match[1]?.trim()) {
      candidates.push(match[1].trim());
    }
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      if (isRecord(parsed)) {
        return { draft: parsed, repaired: false };
      }
    } catch {
      try {
        const repaired = jsonrepair(candidate);
        const parsed = JSON.parse(repaired);
        if (isRecord(parsed)) {
          return { draft: parsed, repaired: true };
        }
      } catch {
        // 尝试下一个候选块
      }
    }
  }

  return { draft: null, repaired: false };
}

function parseMarkdownHeadingsToSections(markdown: string): DchpSection[] {
  const cleaned = stripThinkBlocks(markdown);
  const sections: DchpSection[] = [];
  if (!cleaned) return sections;

  const headingRegex = /^#{2,3}\s+(.+)$/gm;
  const matches: Array<{ title: string; index: number; length: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = headingRegex.exec(cleaned)) !== null) {
    matches.push({
      title: m[1].replace(/[*`#]/g, '').trim(),
      index: m.index,
      length: m[0].length,
    });
  }

  for (let i = 0; i < matches.length && sections.length < 8; i++) {
    const curr = matches[i];
    const next = matches[i + 1];
    const body = cleaned
      .slice(curr.index + curr.length, next ? next.index : cleaned.length)
      .trim();

    if (
      !curr.title ||
      /^(元信息|参考|决策日志|metadata|改动日志|changelog)/i.test(curr.title)
    ) {
      continue;
    }

    const bulletPoints = body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => /^[-*•]|\d+[.)]\s/.test(line))
      .map((line) => line.replace(/^([-*•]|\d+[.)])\s*/, '').trim())
      .filter((line) => line.length > 0)
      .slice(0, 6);

    const firstParagraph = body
      .split(/\r?\n\r?\n/)
      .map((p) => p.replace(/^>\s*/, '').replace(/\r?\n/g, ' ').trim())
      .find((p) => p.length > 0);

    const keyPoints =
      bulletPoints.length > 0
        ? bulletPoints
        : firstParagraph
          ? [firstParagraph.slice(0, 240)]
          : [`围绕「${curr.title}」展开核心论证与实例说明`];

    sections.push({
      section_id: `sec_${String(sections.length + 1).padStart(2, '0')}`,
      title: curr.title,
      goal: firstParagraph
        ? firstParagraph.slice(0, 140)
        : `完成「${curr.title}」核心内容阐述`,
      key_points: keyPoints,
    });
  }

  return sections;
}

/**
 * 当终审 LLM 未吐出 JSON 时，从终审正文、圆桌最新白板 (Proposal vN)、黑板与子任务中确定性提炼章节大纲。
 */
function extractSectionsFromMarkdown(
  markdown: string,
  blackboard: BlackboardState,
  subtasks: SubtaskDTO[],
  latestProposal: ProposalVersion | null,
): { sections: DchpSection[]; usedProposalFallback: boolean } {
  const fromSynthesizer = parseMarkdownHeadingsToSections(markdown);
  const fromProposal = latestProposal
    ? parseMarkdownHeadingsToSections(latestProposal.contentMd)
    : [];

  // 圆桌模式下若终审正文未给出清晰多节大纲，优先采纳演进收敛后的最新白板 Proposal vN
  if (
    fromProposal.length > 0 &&
    fromSynthesizer.length < 2 &&
    fromProposal.length >= fromSynthesizer.length
  ) {
    return { sections: fromProposal, usedProposalFallback: true };
  }

  if (fromSynthesizer.length > 0) {
    return { sections: fromSynthesizer, usedProposalFallback: false };
  }

  if (fromProposal.length > 0) {
    return { sections: fromProposal, usedProposalFallback: true };
  }

  const sections: DchpSection[] = [];

  if (
    latestProposal &&
    (latestProposal.summary || latestProposal.changelog.length > 0)
  ) {
    sections.push({
      section_id: 'sec_01',
      title: latestProposal.title || '核心共识方案',
      goal: latestProposal.summary || '基于合伙人圆桌最新白板执行创作',
      key_points:
        latestProposal.changelog.length > 0
          ? latestProposal.changelog
          : [latestProposal.contentMd.slice(0, 240) || latestProposal.summary],
    });
    return { sections, usedProposalFallback: true };
  }

  if (blackboard.taskSummaries.length > 0) {
    for (const [idx, task] of blackboard.taskSummaries.entries()) {
      sections.push({
        section_id: `sec_${String(idx + 1).padStart(2, '0')}`,
        title: task.title,
        goal: task.summary || `整合 ${task.roleName} 的专项交付成果`,
        key_points:
          task.keyPoints.length > 0
            ? task.keyPoints
            : [task.summary || `展开「${task.title}」的核心论据`],
      });
    }
  }

  if (sections.length === 0 && subtasks.length > 0) {
    for (const [idx, st] of subtasks.entries()) {
      sections.push({
        section_id: `sec_${String(idx + 1).padStart(2, '0')}`,
        title: st.title,
        goal: st.outputSummary || st.description || `完成「${st.title}」模块`,
        key_points: [
          st.outputSummary || st.description || `围绕「${st.title}」给出具体分析`,
        ],
      });
    }
  }

  if (sections.length === 0) {
    const cleaned = stripThinkBlocks(markdown);
    const fallbackSnippet =
      cleaned.slice(0, 240) ||
      blackboard.problemBrief ||
      blackboard.userPrompt ||
      '核心议题拆解与执行方案';
    sections.push({
      section_id: 'sec_01',
      title: '核心方案与执行主体',
      goal: '系统呈现核心结论、支撑论据与可执行落地步骤',
      key_points: [fallbackSnippet],
    });
  }

  return { sections, usedProposalFallback: false };
}

/**
 * 为 5 种体裁生成结构合理的 preset_payload 兜底骨架（当终审草案未提供完整 preset_payload 时补齐）。
 */
function buildDefaultPresetPayload(
  presetType: PresetType,
  title: string,
  thesis: string,
  sections: DchpSection[],
  cta?: string,
): Record<string, unknown> {
  switch (presetType) {
    case 'article_longform':
      return {
        title_candidates: [
          title,
          `深度拆解：${title}`,
          `${thesis.slice(0, 32)}${thesis.length > 32 ? '…' : ''}`,
        ],
        word_count_range: '2000-3500字',
        lead_hook: `用反常识现象或受众高频痛点切入，前 150 字抛明主论点：${thesis}`,
        chapters: sections.map((s) => ({
          section_id: s.section_id,
          h2: s.title,
          core_argument: s.goal,
          target_words: s.target_length || '500-700字',
        })),
        ending_cta: cta || '引导读者在评论区分享实践案例或收藏转发',
      };
    case 'short_video_script':
      return {
        duration_seconds_target: 60,
        aspect_ratio: '9:16',
        hook_0_3s: `前 3 秒抛出冲突/结果前置句：${thesis.slice(0, 48)}`,
        bgm_pacing: '紧凑干脆，反转处配合轻音效卡点',
        storyboard_shots: sections.map((s, idx) => ({
          shot_no: idx + 1,
          section_id: s.section_id,
          timecode: `${idx * 12}s-${(idx + 1) * 12}s`,
          visual_desc: `画面聚焦「${s.title}」，配合关键信息大字幕卡片`,
          narration_focus: s.goal,
          on_screen_text: s.key_points[0]?.slice(0, 24) || s.title,
        })),
      };
    case 'xiaohongshu_note':
      return {
        title_options: [
          title.slice(0, 20),
          `一文看懂：${title.slice(0, 15)}`,
        ],
        cover_slide: {
          headline: title.slice(0, 18),
          subheadline: thesis.slice(0, 30),
          visual_hint: '高对比亮色卡片排版，大字清晰、留白克制',
        },
        carousel_slides: sections.map((s, idx) => ({
          page_no: idx + 2,
          section_id: s.section_id,
          headline: s.title,
          bullets: s.key_points.slice(0, 3),
        })),
        hashtags: ['#干货分享', '#深度思考', '#效率提升'],
        pinned_comment_hook: cta || '你在实际操作中遇到过哪一步卡点？评论区交流',
      };
    case 'product_prd':
      return {
        problem_statement: thesis,
        scope_modules: sections.map((s) => ({
          section_id: s.section_id,
          module_name: s.title,
          user_value: s.goal,
          requirements: s.key_points,
        })),
        acceptance_criteria: [
          '关键流程可端到端跑通并具备清晰的异常提示与降级体验',
          '严格遵守硬性边界与非目标（Non-Goals）清单',
        ],
      };
    case 'generic_brief':
    default:
      return {
        deliverable_format: 'structured_markdown_document',
        section_count: sections.length,
        primary_cta: cta || '按分节目标产出清晰可执行成稿',
      };
  }
}

/**
 * 稳定键序序列化并计算 SHA-256 内容指纹（忽略 content_hash 与 created_at）。
 */
function canonicalizeForHash(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  if (isRecord(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = canonicalizeForHash(value[key]);
    }
    return sorted;
  }
  return value;
}

export function computeDchpContentHash(payload: DchpHandoffPayload): string {
  const clone: Record<string, unknown> = { ...payload };
  delete clone.content_hash;
  delete clone.created_at;
  const serialized = JSON.stringify(canonicalizeForHash(clone));
  return crypto.createHash('sha256').update(serialized, 'utf8').digest('hex');
}

// ==================== 核心编译入口 ====================

export async function compileAndSaveHandoff(
  input: CompileHandoffInput,
): Promise<CompileHandoffResult> {
  const db = getDb();
  const warnings: string[] = [];
  const now = new Date().toISOString();
  const presetInfo = PRESET_META[input.presetType] ?? PRESET_META.generic_brief;

  // 1. 解析终审草案（结构化对象 -> 正文内嵌 JSON/jsonrepair -> Markdown+黑板降级）
  let draft: Record<string, unknown> | null = null;
  if (isRecord(input.synthesizerDraft) && Object.keys(input.synthesizerDraft).length > 0) {
    draft = input.synthesizerDraft;
  } else {
    const extracted = tryExtractDraftFromText(input.synthesizerText);
    if (extracted.draft) {
      draft = extracted.draft;
      if (extracted.repaired) {
        warnings.push('终审 JSON 存在轻微格式偏差，已通过 jsonrepair 自动修复。');
      }
    } else if (input.synthesizerText.trim().length > 0) {
      warnings.push(
        '终审输出未包含完整 JSON 草案，已自动从终审 Markdown 正文与黑板状态确定性提炼结构化交付包。',
      );
    } else {
      warnings.push('终审正文为空，已从协作黑板与子任务摘要兜底汇编交付包。');
    }
  }

  // 2. 确定 revision 与历史包状态
  let revision = 1;
  let prevPackToSupersede: string | null = null;
  if (input.previousPackId) {
    const prevRow = db
      .prepare('SELECT id, revision FROM handoff_packs WHERE id = ?')
      .get(input.previousPackId) as DbRow | undefined;
    if (prevRow) {
      revision = Number(prevRow.revision ?? 1) + 1;
      prevPackToSupersede = String(prevRow.id);
    } else {
      warnings.push(`未找到上一版本包 ${input.previousPackId}，已按房间最大版本号递增。`);
    }
  }
  if (!prevPackToSupersede) {
    const maxRow = db
      .prepare(
        'SELECT MAX(revision) AS max_rev FROM handoff_packs WHERE room_id = ?',
      )
      .get(input.roomId) as DbRow | undefined;
    const currentMax = Number(maxRow?.max_rev ?? 0);
    revision = Math.max(revision, currentMax + 1);
  }

  const packId = `dchp_${ulid()}`;
  const draftMeta = isRecord(draft?.meta) ? draft.meta : undefined;
  const draftIntent = isRecord(draft?.intent) ? draft.intent : undefined;
  const draftStrategy = isRecord(draft?.core_strategy)
    ? draft.core_strategy
    : isRecord(draft?.coreStrategy)
      ? draft.coreStrategy
      : undefined;
  const draftStructure = isRecord(draft?.structure) ? draft.structure : undefined;
  const draftStyle = isRecord(draft?.style_and_guardrails)
    ? draft.style_and_guardrails
    : isRecord(draft?.styleAndGuardrails)
      ? draft.styleAndGuardrails
      : undefined;
  const draftDecisionLog = isRecord(draft?.decision_log)
    ? draft.decision_log
    : isRecord(draft?.decisionLog)
      ? draft.decisionLog
      : undefined;
  const draftDirectives = isRecord(draft?.handoff_directives)
    ? draft.handoff_directives
    : isRecord(draft?.handoffDirectives)
      ? draft.handoffDirectives
      : undefined;

  // 0. 读取合伙人圆桌演进 + V4 房间自定义任务 + 董事长互动信号上下文
  const renderContext = loadHandoffRenderContext(
    input.roomId,
    input.runId,
    input.blackboard,
  );
  const proposalVersions = getSortedProposalVersions(input.blackboard);
  const latestProposal =
    proposalVersions.length > 0
      ? proposalVersions[proposalVersions.length - 1]
      : null;
  const roundtableNotes = input.blackboard.roundtableNotes ?? [];
  const proposalHints = extractHintsFromProposal(latestProposal);
  const roomTasks = renderContext?.roomTasks ?? [];
  const completedCustomTasks = collectCompletedCustomTaskOutcomes(
    roomTasks,
    input.blackboard.completedCustomTasks ?? [],
  );
  const todoCustomTasks = roomTasks
    .filter((t) => t.status === 'TODO' || t.status === 'RUNNING')
    .sort(
      (a, b) => (PRIORITY_RANK[a.priority] ?? 1) - (PRIORITY_RANK[b.priority] ?? 1),
    );
  const humanSignals = renderContext?.humanSignals ?? [];
  const classifiedSignals = classifyHumanSignals(humanSignals);

  // 3. 提炼 meta
  const title =
    readStr(draftMeta, ['title']) ||
    readStr(draft ?? undefined, ['title']) ||
    latestProposal?.title?.trim() ||
    input.roomTitle.trim() ||
    input.blackboard.userPrompt.slice(0, 48).trim() ||
    '未命名决策方案';

  const fallbackPitch =
    latestProposal?.summary?.trim() ||
    input.blackboard.problemBrief.trim() ||
    stripThinkBlocks(input.synthesizerText)
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*|^>\s*(核心结论[:：]?\s*)?/, '').trim())
      .find((l) => l.length >= 8) ||
    input.blackboard.userPrompt.trim() ||
    title;

  const oneLinePitch = (
    readStr(draftMeta, ['one_line_pitch', 'oneLinePitch', 'summary']) ||
    readStr(draft ?? undefined, ['one_line_pitch', 'summary']) ||
    fallbackPitch
  ).slice(0, 200);

  // 4. 提炼 intent
  const draftAudience = isRecord(draftIntent?.target_audience)
    ? draftIntent.target_audience
    : isRecord(draftIntent?.targetAudience)
      ? draftIntent.targetAudience
      : undefined;

  const sophisticationRaw = readStr(draftAudience, [
    'sophistication_level',
    'sophisticationLevel',
  ]);
  const sophisticationLevel =
    sophisticationRaw === 'beginner' ||
    sophisticationRaw === 'practitioner' ||
    sophisticationRaw === 'expert' ||
    sophisticationRaw === 'executive'
      ? sophisticationRaw
      : undefined;

  const draftPainPoints = readStrArray(draftAudience, [
    'pain_points',
    'painPoints',
  ]);

  const intent: DchpIntent = {
    objective:
      readStr(draftIntent, ['objective', 'goal']) ||
      input.blackboard.goals.join('；') ||
      proposalHints.objective ||
      latestProposal?.summary ||
      input.blackboard.problemBrief ||
      input.blackboard.userPrompt ||
      `完成「${title}」的高质量内容方案`,
    cta: readStr(draftIntent, ['cta']) || undefined,
    success_metrics: readStrArray(draftIntent, ['success_metrics', 'successMetrics']),
    target_audience: {
      persona:
        readStr(draftAudience, ['persona', 'description']) ||
        readStr(draftIntent, ['audience']) ||
        proposalHints.audience ||
        '关注本议题的核心目标读者/决策者（请在创作时结合语气设定微调）',
      pain_points: dedupeStrings(
        draftPainPoints.length > 0 ? draftPainPoints : proposalHints.painPoints,
      ),
      sophistication_level: sophisticationLevel,
      consumption_context:
        readStr(draftAudience, ['consumption_context', 'consumptionContext']) ||
        undefined,
    },
  };
  if (intent.success_metrics?.length === 0) {
    delete intent.success_metrics;
  }

  // 5. 提炼 core_strategy
  const rawKeyMessages = Array.isArray(draftStrategy?.key_messages)
    ? draftStrategy.key_messages
    : Array.isArray(draftStrategy?.keyMessages)
      ? draftStrategy.keyMessages
      : [];

  const keyMessages: DchpKeyMessage[] = [];
  for (const [idx, item] of rawKeyMessages.entries()) {
    if (typeof item === 'string' && item.trim()) {
      keyMessages.push({
        id: `km_${idx + 1}`,
        claim: item.trim(),
        priority: idx === 0 ? 'must_have' : 'should_have',
      });
    } else if (isRecord(item)) {
      const claim = readStr(item, ['claim', 'message', 'point', 'title']);
      if (!claim) continue;
      const prioRaw = readStr(item, ['priority']);
      const priority: DchpKeyMessage['priority'] =
        prioRaw === 'must_have' || prioRaw === 'should_have' || prioRaw === 'optional'
          ? prioRaw
          : idx === 0
            ? 'must_have'
            : 'should_have';
      keyMessages.push({
        id: readStr(item, ['id'], `km_${idx + 1}`),
        claim,
        supporting_angle:
          readStr(item, ['supporting_angle', 'supportingAngle', 'angle']) ||
          undefined,
        priority,
      });
    }
  }

  // 圆桌模式下若草案缺失 key_messages，优先从最新白板 Proposal vN 的 changelog 提炼共识亮点
  if (keyMessages.length === 0 && latestProposal && latestProposal.changelog.length > 0) {
    for (const [idx, change] of latestProposal.changelog.slice(0, 5).entries()) {
      const claim = change.trim();
      if (!claim) continue;
      keyMessages.push({
        id: `km_${idx + 1}`,
        claim,
        supporting_angle: `提炼自圆桌最新白板 Proposal v${latestProposal.version}`,
        priority: idx < 2 ? 'must_have' : 'should_have',
      });
    }
  }

  if (keyMessages.length === 0 && input.blackboard.taskSummaries.length > 0) {
    for (const [idx, ts] of input.blackboard.taskSummaries.slice(0, 5).entries()) {
      const claim = ts.summary || ts.keyPoints[0] || ts.title;
      if (!claim) continue;
      keyMessages.push({
        id: `km_${idx + 1}`,
        claim,
        supporting_angle: `来自 ${ts.roleName} 专项输出`,
        priority: idx < 2 ? 'must_have' : 'should_have',
      });
    }
  }

  // V4：把高优/已合入的董事长自定义任务成果融入 core_strategy.key_messages（避免遗漏专项交付要点）
  for (const outcome of completedCustomTasks) {
    const shouldPromoteToKeyMsg =
      keyMessages.length === 0 || outcome.priority === 'P0' || outcome.mergedToBoard;
    if (!shouldPromoteToKeyMsg) continue;
    const dup = keyMessages.some(
      (m) =>
        m.claim.includes(outcome.title) ||
        outcome.summary.includes(m.claim) ||
        m.claim.includes(outcome.summary.slice(0, 24)),
    );
    if (!dup && keyMessages.length < 8) {
      keyMessages.push({
        id: `km_task_${keyMessages.length + 1}`,
        claim: `${outcome.title}：${outcome.summary.slice(0, 160)}`,
        supporting_angle: `董事长自定义任务成果（${outcome.priority} · ${outcome.assigneeRoleName}）`,
        priority: outcome.priority === 'P0' || outcome.mergedToBoard ? 'must_have' : 'should_have',
      });
    }
  }

  const coreStrategy: DchpCoreStrategy = {
    thesis:
      readStr(draftStrategy, ['thesis', 'main_thesis', 'core_argument']) ||
      proposalHints.thesis ||
      latestProposal?.summary ||
      oneLinePitch,
    differentiation:
      readStr(draftStrategy, ['differentiation', 'unique_angle']) || undefined,
    key_messages: keyMessages,
  };

  // 6. 提炼 structure.sections 与 preset_payload
  const rawSections = Array.isArray(draftStructure?.sections)
    ? draftStructure.sections
    : Array.isArray(draft?.sections)
      ? draft.sections
      : [];

  const sections: DchpSection[] = [];
  for (const [idx, item] of rawSections.entries()) {
    if (!isRecord(item)) continue;
    const secTitle = readStr(item, ['title', 'heading', 'name']);
    if (!secTitle) continue;
    const secGoal =
      readStr(item, ['goal', 'objective', 'summary']) ||
      `清晰完成「${secTitle}」模块的核心表达`;
    const keyPoints = dedupeStrings(
      readStrArray(item, ['key_points', 'keyPoints', 'points', 'bullets']),
    );
    sections.push({
      section_id: readStr(
        item,
        ['section_id', 'sectionId', 'id'],
        `sec_${String(idx + 1).padStart(2, '0')}`,
      ),
      title: secTitle,
      goal: secGoal,
      key_points: keyPoints.length > 0 ? keyPoints : [secGoal],
      target_length:
        readStr(item, ['target_length', 'targetLength', 'length']) || undefined,
      evidence_refs: readStrArray(item, ['evidence_refs', 'evidenceRefs']),
      transition_hint:
        readStr(item, ['transition_hint', 'transitionHint']) || undefined,
    });
  }

  let finalSections: DchpSection[];
  if (sections.length > 0) {
    finalSections = sections.map((s) => {
      if (s.evidence_refs && s.evidence_refs.length === 0) {
        const { evidence_refs: _, ...rest } = s;
        return rest;
      }
      return s;
    });
  } else {
    const extracted = extractSectionsFromMarkdown(
      input.synthesizerText,
      input.blackboard,
      input.subtasks,
      latestProposal,
    );
    finalSections = extracted.sections;
    if (extracted.usedProposalFallback && latestProposal) {
      warnings.push(
        `已自动优先从合伙人圆桌最新白板 Proposal v${latestProposal.version} 提炼结构化章节大纲。`,
      );
    }

    // V4 降级模式信息兜底：若已完成自定义任务的核心结论尚未体现在章节大纲中，自动吸收增补
    if (completedCustomTasks.length > 0) {
      const existingText = finalSections
        .map((s) => `${s.title} ${s.goal} ${s.key_points.join(' ')}`)
        .join(' ')
        .toLowerCase();
      const uncoveredTasks = completedCustomTasks.filter(
        (t) => !existingText.includes(t.title.toLowerCase()),
      );
      if (uncoveredTasks.length > 0) {
        finalSections.push({
          section_id: `sec_${String(finalSections.length + 1).padStart(2, '0')}`,
          title: '董事长专项任务交付与落地细化',
          goal: '完整融入讨论期间定向派发并验收的专项自定义任务核心成果',
          key_points: uncoveredTasks.map(
            (t) => `[${t.priority}] ${t.title}（${t.assigneeRoleName}）：${t.summary}`,
          ),
        });
      }
    }
  }

  const rawPresetPayload = isRecord(draftStructure?.preset_payload)
    ? draftStructure.preset_payload
    : isRecord(draftStructure?.presetPayload)
      ? draftStructure.presetPayload
      : isRecord(draft?.preset_payload)
        ? draft.preset_payload
        : undefined;

  const presetPayload =
    rawPresetPayload && Object.keys(rawPresetPayload).length > 0
      ? rawPresetPayload
      : buildDefaultPresetPayload(
          input.presetType,
          title,
          coreStrategy.thesis,
          finalSections,
          intent.cta,
        );

  // 7. 确定性组装 references（防 LLM 伪造高可信度）
  const references: DchpReference[] = [];
  const refMap = new Map<string, DchpReference>();

  for (const doc of input.referenceDocs) {
    const ref: DchpReference = {
      ref_id: doc.refId || `ref_${references.length + 1}`,
      title: doc.title,
      snippet_or_uri: doc.content,
      source_type: doc.sourceType,
      credibility: doc.credibility,
    };
    references.push(ref);
    refMap.set(ref.ref_id, ref);
  }

  const draftRefs = Array.isArray(draft?.references) ? draft.references : [];
  for (const item of draftRefs) {
    if (!isRecord(item)) continue;
    const refId = readStr(item, ['ref_id', 'refId', 'id']);
    const usageNote = readStr(item, ['usage_note', 'usageNote']);
    if (refId && refMap.has(refId)) {
      if (usageNote) {
        refMap.get(refId)!.usage_note = usageNote;
      }
      continue;
    }
    const refTitle = readStr(item, ['title', 'name']);
    const snippet = readStr(item, ['snippet_or_uri', 'snippetOrUri', 'content', 'uri']);
    if (!refTitle && !snippet) continue;

    // LLM 自行提出但不在项目真实素材里的条目，一律降级为待核实推演
    references.push({
      ref_id: refId || `ref_hyp_${references.length + 1}`,
      title: refTitle || '模型讨论推演参考',
      snippet_or_uri: snippet || refTitle,
      source_type: 'model_hypothesis',
      credibility: 'unverified_needs_check',
      usage_note:
        usageNote || '由模型讨论中补充提及，创作引用前须核实或加限定表述',
    });
  }

  // 8. 确定性组装 decision_log（参与者 + 采纳 + 否决 + 未决留白）
  const participants = input.participants.map((p) => ({
    role_id: p.roleId,
    role_name: p.roleName,
    role_type: p.roleType,
    model_id: p.modelName || 'unknown',
  }));

  const adopted: DchpDecisionLog['adopted'] = [];
  const adoptedKeys = new Set<string>();
  const pushAdopted = (item: DchpDecisionLog['adopted'][number]) => {
    const key = `${item.topic}::${item.decision}`.toLowerCase();
    if (!adoptedKeys.has(key)) {
      adoptedKeys.add(key);
      adopted.push(item);
    }
  };

  for (const d of input.blackboard.adoptedDecisions) {
    pushAdopted({
      topic: d.topic,
      decision: d.decision,
      proposed_by: d.proposedBy,
      rationale: d.rationale,
      decided_by: d.decidedBy,
    });
  }

  if (Array.isArray(draftDecisionLog?.adopted)) {
    for (const item of draftDecisionLog.adopted) {
      if (!isRecord(item)) continue;
      const topic = readStr(item, ['topic', 'title']);
      const decision = readStr(item, ['decision', 'conclusion']);
      if (!topic || !decision) continue;
      const byRaw = readStr(item, ['decided_by', 'decidedBy']);
      const decided_by =
        byRaw === 'consensus' || byRaw === 'human_override' || byRaw === 'moderator'
          ? byRaw
          : 'consensus';
      pushAdopted({
        topic,
        decision,
        proposed_by: readStr(item, ['proposed_by', 'proposedBy']) || undefined,
        rationale: readStr(item, ['rationale', 'reason']) || undefined,
        decided_by,
      });
    }
  }

  const rejected: DchpDecisionLog['rejected'] = [];
  const rejectedKeys = new Set<string>();
  const pushRejected = (item: DchpDecisionLog['rejected'][number]) => {
    const key = `${item.topic}::${item.rejected_option}`.toLowerCase();
    if (!rejectedKeys.has(key)) {
      rejectedKeys.add(key);
      rejected.push(item);
    }
  };

  for (const r of input.blackboard.rejectedDecisions) {
    pushRejected({
      topic: r.topic,
      rejected_option: r.rejectedOption,
      proposed_by: r.proposedBy,
      rejection_reason: r.rejectionReason,
      promote_to_negative_constraint: r.promoteToNegativeConstraint,
    });
  }

  if (Array.isArray(draftDecisionLog?.rejected)) {
    for (const item of draftDecisionLog.rejected) {
      if (!isRecord(item)) continue;
      const topic = readStr(item, ['topic', 'title'], '讨论否决项');
      const rejectedOption = readStr(item, [
        'rejected_option',
        'rejectedOption',
        'option',
      ]);
      const reason = readStr(
        item,
        ['rejection_reason', 'rejectionReason', 'reason'],
        '经红队评审/终审判定不适用本方案',
      );
      if (!rejectedOption) continue;
      const promote =
        typeof item.promote_to_negative_constraint === 'boolean'
          ? item.promote_to_negative_constraint
          : typeof item.promoteToNegativeConstraint === 'boolean'
            ? item.promoteToNegativeConstraint
            : true;
      pushRejected({
        topic,
        rejected_option: rejectedOption,
        proposed_by: readStr(item, ['proposed_by', 'proposedBy']) || undefined,
        rejection_reason: reason,
        promote_to_negative_constraint: promote,
      });
    }
  }

  // 把红队高危质疑中未单独写入 rejected 的约束类风险沉淀为参考采纳/否决记录
  for (const critique of input.blackboard.critiques) {
    if (critique.severity === 'blocker' && critique.challenge.trim()) {
      if (critique.resolved) {
        pushAdopted({
          topic: `红队关键质疑化解 (${critique.category})`,
          decision: critique.suggestion || `已修正：${critique.challenge}`,
          proposed_by: critique.authorRoleName,
          rationale: critique.challenge,
          decided_by: 'moderator',
        });
      }
    }
  }

  // 合伙人圆桌模式：沉淀各轮锋芒挑战收敛项、内部自发协调约定与明确否决方向
  const maxProposalRound = latestProposal?.round ?? 0;
  for (const note of roundtableNotes) {
    // 1) challenge 立场：有明确改进增量或被后续白板收敛 -> 写入 adopted；同时提取显式否决平庸方向 -> 写入 rejected
    if (note.stance === 'challenge') {
      const converged =
        maxProposalRound >= note.round || note.proposalDelta.trim().length > 0;
      if (converged && (note.proposalDelta.trim() || note.speechBubble.trim())) {
        const targetSuffix = note.targetRoleName
          ? `（${note.roleName} → ${note.targetRoleName}）`
          : `（${note.roleName}）`;
        pushAdopted({
          topic: `圆桌第 ${note.round} 轮锋芒挑战收敛${targetSuffix}`,
          decision: note.proposalDelta.trim() || note.speechBubble.trim(),
          proposed_by: note.roleName,
          rationale: note.speechBubble.trim() || undefined,
          decided_by: 'consensus',
        });
      }

      const extractedRejects = extractRejectedDirectionsFromNote(note);
      for (const rej of extractedRejects) {
        pushRejected({
          topic: `圆桌第 ${note.round} 轮淘汰方向`,
          rejected_option: rej.rejectedOption,
          proposed_by: note.targetRoleName || '初版讨论分支',
          rejection_reason: rej.reason,
          promote_to_negative_constraint: true,
        });
      }
    }

    // 2) 内部自发协调约定 -> 写入 adopted，便于下游 JSON 直接读取协调结论
    if (
      note.stance === 'coordinate' ||
      (typeof note.coordinationNote === 'string' &&
        note.coordinationNote.trim().length > 0)
    ) {
      const pair = note.targetRoleName
        ? `${note.roleName} ↔ ${note.targetRoleName}`
        : note.roleName;
      const decisionText =
        note.coordinationNote?.trim() ||
        note.proposalDelta.trim() ||
        note.speechBubble.trim();
      if (decisionText) {
        pushAdopted({
          topic: `合伙人内部协调（${pair}）`,
          decision: decisionText,
          proposed_by: note.roleName,
          rationale:
            note.proposalDelta.trim() || note.speechBubble.trim() || undefined,
          decided_by: 'consensus',
        });
      }
    }
  }

  // V4：沉淀已完成/已合入的董事长自定义任务成果与高优采纳信号
  for (const outcome of completedCustomTasks) {
    pushAdopted({
      topic: `董事长自定义任务成果（${outcome.priority} · ${outcome.title}）`,
      decision: outcome.summary,
      proposed_by: outcome.assigneeRoleName,
      rationale: outcome.mergedToBoard
        ? '已由董事长审阅并一键合入中央白板共识'
        : '由董事长定向派发并完成专项执行交付',
      decided_by: 'human_override',
    });
  }

  for (const sig of classifiedSignals.adoptedSignals) {
    pushAdopted({
      topic: '董事长现场拍板采纳信号',
      decision: sig,
      proposed_by: '董事长 (Chair)',
      rationale: '会议现场 Reaction 标亮并注入讨论黑板信号',
      decided_by: 'human_override',
    });
  }

  for (const rejSig of classifiedSignals.rejectedSignals) {
    pushRejected({
      topic: '董事长现场标亮否决方向',
      rejected_option: rejSig.option,
      proposed_by: '会议现场信号',
      rejection_reason: rejSig.reason,
      promote_to_negative_constraint: true,
    });
  }

  const openQuestions: NonNullable<DchpDecisionLog['open_questions']> = [];
  const openQKeys = new Set<string>();
  const pushOpenQ = (q: NonNullable<DchpDecisionLog['open_questions']>[number]) => {
    const key = q.question.toLowerCase();
    if (!openQKeys.has(key)) {
      openQKeys.add(key);
      openQuestions.push(q);
    }
  };

  for (const oq of input.blackboard.openQuestions) {
    pushOpenQ({
      question: oq.question,
      handling_mode: oq.handlingMode,
      suggested_default: oq.suggestedDefault,
    });
  }
  const draftOpenQ = Array.isArray(draftDecisionLog?.open_questions)
    ? draftDecisionLog.open_questions
    : Array.isArray(draftDecisionLog?.openQuestions)
      ? draftDecisionLog.openQuestions
      : [];
  for (const item of draftOpenQ) {
    if (!isRecord(item)) continue;
    const question = readStr(item, ['question', 'item']);
    if (!question) continue;
    const modeRaw = readStr(item, ['handling_mode', 'handlingMode']);
    pushOpenQ({
      question,
      handling_mode:
        modeRaw === 'ask_human_first' ? 'ask_human_first' : 'creator_discretion',
      suggested_default:
        readStr(item, ['suggested_default', 'suggestedDefault']) || undefined,
    });
  }

  // V4：将董事长“逻辑存疑 / 待核查”信号写入 open_questions，提醒创作前核实
  for (const doubtSig of classifiedSignals.openQuestionSignals) {
    pushOpenQ({
      question: doubtSig,
      handling_mode: 'ask_human_first',
      suggested_default:
        '创作前请核查该存疑点或补充限定表述，避免直接当作既定事实背书',
    });
  }

  // 9. 提炼 style_and_guardrails（自动吸收否决项与董事长高权重信号）
  const promotedNegatives = rejected
    .filter((r) => r.promote_to_negative_constraint)
    .map((r) => `不要采用「${r.rejected_option}」（原因：${r.rejection_reason}）`);

  const hardConstraints = dedupeStrings([
    ...input.blackboard.constraints,
    ...proposalHints.constraints,
    ...classifiedSignals.hardConstraintSignals,
    ...readStrArray(draftStyle, ['hard_constraints', 'hardConstraints']),
  ]);

  const negativeConstraints = dedupeStrings([
    ...readStrArray(draftStyle, ['negative_constraints', 'negativeConstraints']),
    ...promotedNegatives,
  ]);

  const styleDo = dedupeStrings(readStrArray(draftStyle, ['style_do', 'styleDo']));
  const styleDont = dedupeStrings([
    ...readStrArray(draftStyle, ['style_dont', 'styleDont']),
    ...(readStrArray(draftStyle, ['style_dont', 'styleDont']).length === 0
      ? ['避免“总而言之”“综上所述”“赋能”“毋庸置疑”等空洞 AI 腔套话']
      : []),
  ]);

  const styleAndGuardrails: DchpStyleAndGuardrails = {
    tone_voice:
      readStr(draftStyle, ['tone_voice', 'toneVoice', 'tone']) ||
      '专业克制、观点锋利、结构清晰、面向真实读者去说教',
    ...(styleDo.length > 0 ? { style_do: styleDo } : {}),
    ...(styleDont.length > 0 ? { style_dont: styleDont } : {}),
    hard_constraints:
      hardConstraints.length > 0
        ? hardConstraints
        : ['严格忠于核心论点与目标受众，不编造未经核实的数据或案例'],
    negative_constraints: negativeConstraints,
  };

  // 10. 提炼 handoff_directives（含将 TODO 自定义任务转为 Antigravity 必落实自检项）
  const todoTaskChecklist = todoCustomTasks.map((t) => {
    const descPart = t.description.trim()
      ? `（要求：${t.description.trim().slice(0, 80)}）`
      : '';
    return `[董事长待办任务 · ${t.priority}] ${t.title}${descPart} — 请在创作中务必落实`;
  });

  const draftChecklist = dedupeStrings(
    readStrArray(draftDirectives, ['execution_checklist', 'executionChecklist']),
  );
  const baseChecklist =
    draftChecklist.length > 0
      ? draftChecklist
      : [
          '确认唯一主论点贯穿全文、逻辑闭环无自相矛盾',
          '逐条核对 negative_constraints，确保已否决方案与禁用套话零出现',
          '核对参考资料可信度：未核实推演必须加限定词或标注待确认',
          `确认成品严格符合 ${presetInfo.label} (${input.presetType}) 体裁结构`,
        ];

  const handoffDirectives: DchpHandoffDirectives = {
    creator_role_hint:
      readStr(draftDirectives, ['creator_role_hint', 'creatorRoleHint']) ||
      `资深${presetInfo.label}创作者（Antigravity 执行模式）`,
    execution_checklist: dedupeStrings([...todoTaskChecklist, ...baseChecklist]),
    feedback_endpoint: `/api/handoffs/${packId}/feedback`,
  };

  // 11. 组装最终 DchpHandoffPayload + 计算内容指纹 + Zod 终检
  const payload: DchpHandoffPayload = {
    schema_version: 'dchp/1.0',
    pack_id: packId,
    project_id: input.projectId ?? null,
    room_id: input.roomId,
    run_id: input.runId,
    revision,
    status: 'draft',
    content_hash: '',
    created_at: now,
    meta: {
      title,
      one_line_pitch: oneLinePitch,
      origin_mode: input.projectId ? 'project' : 'quick_chat',
      preset_type: input.presetType,
      language: readStr(draftMeta, ['language'], 'zh-CN'),
    },
    intent,
    core_strategy: coreStrategy,
    structure: {
      sections: finalSections,
      preset_payload: presetPayload,
    },
    style_and_guardrails: styleAndGuardrails,
    references,
    decision_log: {
      participants,
      adopted,
      rejected,
      ...(openQuestions.length > 0 ? { open_questions: openQuestions } : {}),
    },
    handoff_directives: handoffDirectives,
  };

  payload.content_hash = computeDchpContentHash(payload);

  const strictCheck = DchpPayloadStrictSchema.safeParse(payload);
  if (!strictCheck.success) {
    for (const issue of strictCheck.error.issues.slice(0, 5)) {
      warnings.push(
        `Schema 校验告警 [${issue.path.join('.')}]: ${issue.message}`,
      );
    }
  }

  // 12. 确定性渲染三份文档（融合圆桌演进、自定义任务成果与董事长高权重信号）
  const rendered = renderHandoffDocuments(payload, renderContext);

  // 13. 事务写入 SQLite handoff_packs 表并置旧包 superseded
  db.exec('BEGIN');
  try {
    if (prevPackToSupersede) {
      db.prepare(
        `UPDATE handoff_packs
         SET status = 'superseded', updated_at = ?
         WHERE id = ?`,
      ).run(now, prevPackToSupersede);
    } else {
      db.prepare(
        `UPDATE handoff_packs
         SET status = 'superseded', updated_at = ?
         WHERE room_id = ? AND status = 'draft'`,
      ).run(now, input.roomId);
    }

    db.prepare(
      `INSERT INTO handoff_packs (
        id, project_id, room_id, run_id, revision, status, preset_type, title,
        payload_json, brief_md, creation_prompt_md, decision_log_md,
        content_hash, validation_warnings_json, exported_workspace_path,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    ).run(
      packId,
      input.projectId ?? null,
      input.roomId,
      input.runId,
      revision,
      'draft',
      input.presetType,
      title,
      JSON.stringify(payload),
      rendered.briefMd,
      rendered.creationPromptMd,
      rendered.decisionLogMd,
      payload.content_hash,
      JSON.stringify(warnings),
      now,
      now,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  let pack: HandoffPackDTO = {
    id: packId,
    projectId: input.projectId ?? null,
    roomId: input.roomId,
    runId: input.runId,
    revision,
    status: 'draft',
    presetType: input.presetType,
    title,
    payload,
    briefMd: rendered.briefMd,
    creationPromptMd: rendered.creationPromptMd,
    decisionLogMd: rendered.decisionLogMd,
    contentHash: payload.content_hash,
    validationWarnings: warnings,
    exportedWorkspacePath: null,
    createdAt: now,
    updatedAt: now,
  };

  // 14. 若开启自动同步，原子写入 Antigravity 本地工作区目录（失败不阻塞落库）
  let workspacePath: string | null = null;
  const shouldAutoSync =
    input.autoSyncWorkspace ?? getAppSettings().autoSyncToWorkspace;
  if (shouldAutoSync) {
    try {
      workspacePath = await syncHandoffToWorkspace(pack);
      pack = {
        ...pack,
        exportedWorkspacePath: workspacePath,
        updatedAt: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      warnings.push(`自动同步 Antigravity 本地目录失败（不影响已保存方案）：${msg}`);
      db.prepare(
        `UPDATE handoff_packs SET validation_warnings_json = ?, updated_at = ? WHERE id = ?`,
      ).run(JSON.stringify(warnings), new Date().toISOString(), pack.id);
      pack = { ...pack, validationWarnings: warnings };
    }
  }

  return {
    pack,
    workspacePath,
    warnings,
  };
}

// ==================== 交付包仓储查询与视图投影 ====================

export function getHandoffPackById(packId: string): HandoffPackDTO | null {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM handoff_packs WHERE id = ?')
    .get(packId) as DbRow | undefined;
  return row ? mapHandoffPackRow(row) : null;
}

export interface ListHandoffFilters {
  projectId?: string;
  roomId?: string;
  status?: HandoffStatus;
  limit?: number;
}

export function listHandoffPacks(
  filters: ListHandoffFilters = {},
): HandoffPackDTO[] {
  const db = getDb();
  const conditions: string[] = [];
  const params: Array<string | number> = [];

  if (filters.projectId) {
    conditions.push('project_id = ?');
    params.push(filters.projectId);
  }
  if (filters.roomId) {
    conditions.push('room_id = ?');
    params.push(filters.roomId);
  }
  if (filters.status) {
    conditions.push('status = ?');
    params.push(filters.status);
  }

  const whereClause =
    conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const limit = Math.min(Math.max(filters.limit ?? 50, 1), 200);
  params.push(limit);

  const rows = db
    .prepare(
      `SELECT * FROM handoff_packs
       ${whereClause}
       ORDER BY created_at DESC, revision DESC
       LIMIT ?`,
    )
    .all(...params) as DbRow[];

  return rows.map(mapHandoffPackRow);
}

/**
 * 读取最新交付包：默认优先取最新 approved，若暂无 approved 则回退至最新 draft/任意非空包。
 */
export function getLatestHandoffPack(
  options: { projectId?: string; roomId?: string; preferApproved?: boolean } = {},
): HandoffPackDTO | null {
  const preferApproved = options.preferApproved ?? true;
  if (preferApproved) {
    const approved = listHandoffPacks({
      projectId: options.projectId,
      roomId: options.roomId,
      status: 'approved',
      limit: 1,
    });
    if (approved.length > 0) return approved[0];
  }
  const anyLatest = listHandoffPacks({
    projectId: options.projectId,
    roomId: options.roomId,
    limit: 1,
  });
  return anyLatest[0] ?? null;
}

/**
 * 人工定稿（draft -> approved），重新渲染并更新内容指纹；可选同步到本地目录。
 */
export async function approveHandoffPack(
  packId: string,
  options: { syncWorkspace?: boolean; workspaceDir?: string } = {},
): Promise<{ pack: HandoffPackDTO; workspacePath: string | null } | null> {
  const existing = getHandoffPackById(packId);
  if (!existing) return null;

  const now = new Date().toISOString();
  const updatedPayload: DchpHandoffPayload = {
    ...existing.payload,
    status: 'approved',
  };
  updatedPayload.content_hash = computeDchpContentHash(updatedPayload);
  const renderContext = loadHandoffRenderContext(existing.roomId, existing.runId);
  const prevDefaultRendered = renderHandoffDocuments(existing.payload, renderContext);
  const rendered = renderHandoffDocuments(updatedPayload, renderContext);
  const briefWasCustomEdited = existing.briefMd !== prevDefaultRendered.briefMd;
  const promptWasCustomEdited =
    existing.creationPromptMd !== prevDefaultRendered.creationPromptMd;

  const finalBriefMd = briefWasCustomEdited
    ? existing.briefMd.replace(
        /(\|\s*(?:状态|Status)\s*\|\s*)(?:`?)(?:draft|方案草稿)(?:`?)(\s*\|)/gi,
        '$1`approved`$2',
      )
    : rendered.briefMd;
  const finalCreationPromptMd = promptWasCustomEdited
    ? existing.creationPromptMd.replace(
        /(\|\s*(?:状态|Status)\s*\|\s*)(?:`?)(?:draft|方案草稿)(?:`?)(\s*\|)/gi,
        '$1`approved`$2',
      )
    : rendered.creationPromptMd;

  const db = getDb();
  db.exec('BEGIN');
  try {
    // 同房间之前已 approved 的旧版本标记为 superseded
    db.prepare(
      `UPDATE handoff_packs
       SET status = 'superseded', updated_at = ?
       WHERE room_id = ? AND id != ? AND status = 'approved'`,
    ).run(now, existing.roomId, packId);

    db.prepare(
      `UPDATE handoff_packs
       SET status = 'approved',
           payload_json = ?,
           brief_md = ?,
           creation_prompt_md = ?,
           decision_log_md = ?,
           content_hash = ?,
           updated_at = ?
       WHERE id = ?`,
    ).run(
      JSON.stringify(updatedPayload),
      finalBriefMd,
      finalCreationPromptMd,
      rendered.decisionLogMd,
      updatedPayload.content_hash,
      now,
      packId,
    );
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  let updatedPack: HandoffPackDTO = {
    ...existing,
    status: 'approved',
    payload: updatedPayload,
    briefMd: finalBriefMd,
    creationPromptMd: finalCreationPromptMd,
    decisionLogMd: rendered.decisionLogMd,
    contentHash: updatedPayload.content_hash,
    updatedAt: now,
  };

  let workspacePath: string | null = updatedPack.exportedWorkspacePath;
  const shouldSync =
    options.syncWorkspace ?? getAppSettings().autoSyncToWorkspace;
  if (shouldSync) {
    workspacePath = await syncHandoffToWorkspace(
      updatedPack,
      options.workspaceDir,
    );
    updatedPack = {
      ...updatedPack,
      exportedWorkspacePath: workspacePath,
      updatedAt: new Date().toISOString(),
    };
  }

  return { pack: updatedPack, workspacePath };
}

/**
 * 在线直接编辑保存方案文档标题、正文（BRIEF.md）或通用执行提示词（CREATION_PROMPT.md）。
 * 若更新了 title，同步写入 payload_json.meta.title 并重算 content_hash。
 */
export function updateHandoffPackContent(
  packId: string,
  input: UpdateHandoffContentInput,
): HandoffPackDTO | null {
  const existing = getHandoffPackById(packId);
  if (!existing) return null;

  const nextTitle =
    input.title !== undefined && input.title.trim()
      ? input.title.trim()
      : existing.title;
  const nextBriefMd =
    input.briefMd !== undefined ? input.briefMd : existing.briefMd;
  const nextCreationPromptMd =
    input.creationPromptMd !== undefined
      ? input.creationPromptMd
      : existing.creationPromptMd;

  const updatedPayload: DchpHandoffPayload =
    nextTitle !== existing.title
      ? {
          ...existing.payload,
          meta: {
            ...existing.payload.meta,
            title: nextTitle,
          },
        }
      : { ...existing.payload };
  updatedPayload.content_hash = computeDchpContentHash(updatedPayload);

  const now = new Date().toISOString();
  getDb()
    .prepare(
      `UPDATE handoff_packs
       SET title = ?,
           payload_json = ?,
           brief_md = ?,
           creation_prompt_md = ?,
           content_hash = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      nextTitle,
      JSON.stringify(updatedPayload),
      nextBriefMd,
      nextCreationPromptMd,
      updatedPayload.content_hash,
      now,
      packId,
    );

  return getHandoffPackById(packId);
}

/**
 * 渐进式披露视图：summary（极省 Token，供下游先扫全貌再按需展开）
 */
export function buildHandoffSummaryView(pack: HandoffPackDTO) {
  return {
    id: pack.id,
    projectId: pack.projectId,
    roomId: pack.roomId,
    runId: pack.runId,
    revision: pack.revision,
    status: pack.status,
    presetType: pack.presetType,
    title: pack.title,
    oneLinePitch: pack.payload.meta.one_line_pitch,
    thesis: pack.payload.core_strategy.thesis,
    objective: pack.payload.intent.objective,
    audiencePersona: pack.payload.intent.target_audience.persona,
    hardConstraintsCount: pack.payload.style_and_guardrails.hard_constraints.length,
    negativeConstraintsCount:
      pack.payload.style_and_guardrails.negative_constraints.length,
    sections: pack.payload.structure.sections.map((s) => ({
      section_id: s.section_id,
      title: s.title,
      goal: s.goal,
      target_length: s.target_length,
      key_points_count: s.key_points.length,
    })),
    exportedWorkspacePath: pack.exportedWorkspacePath,
    contentHash: pack.contentHash,
    createdAt: pack.createdAt,
    updatedAt: pack.updatedAt,
  };
}

/**
 * 渐进式披露视图：section（只拉取单章大纲 + 关联证据 + 必要红线，专供分段长文创作省 Token）
 */
export function buildHandoffSectionView(
  pack: HandoffPackDTO,
  sectionId: string,
) {
  const section = pack.payload.structure.sections.find(
    (s) => s.section_id === sectionId,
  );
  if (!section) return null;

  const refIds = new Set(section.evidence_refs ?? []);
  const linkedRefs = pack.payload.references.filter((r) => refIds.has(r.ref_id));

  return {
    pack_id: pack.id,
    revision: pack.revision,
    status: pack.status,
    title: pack.title,
    thesis: pack.payload.core_strategy.thesis,
    section,
    linked_references: linkedRefs,
    style_and_guardrails: pack.payload.style_and_guardrails,
  };
}
