import { ulid } from 'ulid';
import { z } from 'zod';
import { REACTION_META } from '../../../shared/types';
import type {
  ApprovePlanInput,
  BlackboardState,
  ContinueRoundInput,
  CreateReactionInput,
  DispatchRoomTaskInput,
  HandoffPackDTO,
  OfficeActorState,
  PresetType,
  ProjectDTO,
  ProposalVersion,
  ProviderSnapshot,
  ReactionKind,
  RoleDTO,
  RoomAttachmentInput,
  RoomDTO,
  RoomDetailDTO,
  RoomParticipantDTO,
  RoomReactionDTO,
  RoomTaskDTO,
  RoundtableNote,
  RunDTO,
  RunStage,
  SubtaskDTO,
  SubtaskStatus,
  TurnDTO,
  UsageStats,
} from '../../../shared/types';
import { sanitizeLogText } from '../crypto';
import {
  SEED_DEMO_PROVIDER_ID,
  createEmptyBlackboard,
  getAppSettings,
  getDb,
  mapHandoffPackRow,
  mapParticipantRow,
  mapProjectRow,
  mapProviderRow,
  mapRoleRow,
  mapRoomRow,
  mapRoomReactionRow,
  mapRoomTaskRow,
  mapRunRow,
  mapSubtaskRow,
  mapTurnRow,
} from '../db';
import type { DbRow } from '../db';
import {
  GatewayError,
  generateStructured,
  resolveProviderById,
  streamTurn,
} from '../gateway';
import type { DemoSimulationContext, ResolvedProvider } from '../gateway';
import type { CompileHandoffInput, CompileHandoffResult } from '../handoff/contract';
import { roomEventBus } from './eventBus';
import {
  buildCrossReviewMessages,
  buildCustomTaskMessages,
  buildExecuteMessages,
  buildIntakeMessages,
  buildIntakeRepairMessages,
  buildRoundtableDebateMessages,
  buildRoundtablePitchMessages,
  buildSynthesizeMessages,
  buildWhiteboardMergeMessages,
  extractCoreSummary,
  extractCritiquesFromText,
  mergeReferenceDocsWithAttachments,
  parseRoundtableResponse,
} from './prompts';

// ==================== 动态引用 @agent-bridge 的 Handoff Compiler ====================

type CompileAndSaveHandoffFn = (
  input: CompileHandoffInput,
) => Promise<CompileHandoffResult>;

let injectedCompiler: CompileAndSaveHandoffFn | null = null;

/** 允许测试环境按需注入自定义 Handoff Compiler */
export function setHandoffCompilerForTest(fn: CompileAndSaveHandoffFn | null): void {
  injectedCompiler = fn;
}

async function invokeHandoffCompiler(
  input: CompileHandoffInput,
): Promise<CompileHandoffResult> {
  if (injectedCompiler) {
    return injectedCompiler(input);
  }
  const mod = await import('../handoff/index');
  return mod.compileAndSaveHandoff(input);
}

// ==================== 结构化校验 Schema ====================

function createIntakePlanSchema(validRoleIds: Set<string>) {
  return z.object({
    problemBrief: z.string().min(4, 'problemBrief 不能为空'),
    goals: z.array(z.string().min(1)).default([]),
    constraints: z.array(z.string().min(1)).default([]),
    subtasks: z
      .array(
        z.object({
          title: z.string().min(2, '子任务标题过短').max(80),
          description: z.string().min(4, '子任务说明过短'),
          assigneeRoleId: z
            .string()
            .refine((id) => validRoleIds.has(id), {
              message: 'assigneeRoleId 不在当前房间参会角色白名单内',
            }),
        }),
      )
      .min(1, '至少需要拆出 1 条子任务')
      .max(5, '扁平并行任务最多 5 条'),
  });
}

const LooseJsonObjectSchema = z.record(z.string(), z.unknown());

const WhiteboardMergeSchema = z.object({
  title: z.string().min(2).max(120),
  summary: z.string().min(4).max(600),
  changelog: z.array(z.string().min(1)).default([]),
  contentMd: z.string().min(20),
});

// ==================== 房间上下文加载器 ====================

export interface LoadedParticipant {
  participant: RoomParticipantDTO;
  role: RoleDTO;
  provider: ResolvedProvider;
}

export interface LoadedRoomContext {
  room: RoomDTO;
  project: ProjectDTO | null;
  participants: LoadedParticipant[];
  moderator: LoadedParticipant;
  synthesizer: LoadedParticipant;
}

function resolveEffectiveProviderForParticipant(
  role: RoleDTO,
  overrideProviderId: string | null,
): ResolvedProvider {
  const candidates = [
    overrideProviderId,
    role.defaultProviderId,
    role.fallbackProviderId,
    SEED_DEMO_PROVIDER_ID,
  ].filter((id): id is string => Boolean(id));

  for (const id of candidates) {
    try {
      return resolveProviderById(id);
    } catch {
      continue;
    }
  }
  return resolveProviderById(SEED_DEMO_PROVIDER_ID);
}

export function loadRoomContext(roomId: string): LoadedRoomContext {
  const db = getDb();
  const roomRow = db
    .prepare('SELECT * FROM rooms WHERE id = ?')
    .get(roomId) as DbRow | undefined;
  if (!roomRow) {
    throw new Error(`讨论室不存在 (roomId=${roomId})`);
  }
  const room = mapRoomRow(roomRow);

  let project: ProjectDTO | null = null;
  if (room.projectId) {
    const pRow = db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(room.projectId) as DbRow | undefined;
    if (pRow) project = mapProjectRow(pRow);
  }

  const partRows = db
    .prepare(
      `SELECT * FROM room_participants WHERE room_id = ? AND is_active = 1 ORDER BY join_order ASC`,
    )
    .all(roomId) as DbRow[];

  const participants: LoadedParticipant[] = [];
  for (const pRow of partRows) {
    const part = mapParticipantRow(pRow);
    const rRow = db
      .prepare('SELECT * FROM roles WHERE id = ?')
      .get(part.roleId) as DbRow | undefined;
    if (!rRow) continue;
    const role = mapRoleRow(rRow);
    const provider = resolveEffectiveProviderForParticipant(
      role,
      part.overrideProviderId,
    );
    participants.push({ participant: part, role, provider });
  }

  if (participants.length === 0) {
    // 兜底：若房间没有参会角色，加载全局预设角色防止崩坏
    const fallbackRoles = db
      .prepare('SELECT * FROM roles ORDER BY is_preset DESC, created_at ASC LIMIT 4')
      .all() as DbRow[];
    for (let i = 0; i < fallbackRoles.length; i += 1) {
      const role = mapRoleRow(fallbackRoles[i]);
      const provider = resolveEffectiveProviderForParticipant(role, null);
      participants.push({
        participant: {
          id: `auto_${role.id}`,
          roomId,
          roleId: role.id,
          overrideProviderId: null,
          isActive: true,
          joinOrder: i,
        },
        role,
        provider,
      });
    }
  }

  const moderator =
    participants.find((p) => p.role.id === room.moderatorRoleId) ||
    participants.find((p) => p.role.roleType === 'moderator') ||
    participants[0];

  const synthesizer =
    participants.find((p) => p.role.id === room.synthesizerRoleId) ||
    participants.find((p) => p.role.roleType === 'synthesizer') ||
    participants[participants.length - 1];

  return { room, project, participants, moderator, synthesizer };
}

export function getRoomDetail(roomId: string): RoomDetailDTO | null {
  const db = getDb();
  const roomRow = db
    .prepare('SELECT * FROM rooms WHERE id = ?')
    .get(roomId) as DbRow | undefined;
  if (!roomRow) return null;

  const room = mapRoomRow(roomRow);
  let project: ProjectDTO | null = null;
  if (room.projectId) {
    const pRow = db
      .prepare('SELECT * FROM projects WHERE id = ?')
      .get(room.projectId) as DbRow | undefined;
    if (pRow) project = mapProjectRow(pRow);
  }

  const partRows = db
    .prepare(
      `SELECT * FROM room_participants WHERE room_id = ? ORDER BY join_order ASC`,
    )
    .all(roomId) as DbRow[];

  const roleMap = new Map<string, RoleDTO>();
  const providerRows = db.prepare('SELECT * FROM model_providers').all() as DbRow[];
  const providerMap = new Map(providerRows.map((r) => [String(r.id), mapProviderRow(r)]));

  const enrichedParticipants: RoomParticipantDTO[] = [];
  for (const row of partRows) {
    const part = mapParticipantRow(row);
    const rRow = db.prepare('SELECT * FROM roles WHERE id = ?').get(part.roleId) as
      | DbRow
      | undefined;
    if (rRow) {
      const role = mapRoleRow(rRow);
      role.defaultProvider = role.defaultProviderId
        ? providerMap.get(role.defaultProviderId) ?? null
        : null;
      roleMap.set(role.id, role);
      const effId =
        part.overrideProviderId ||
        role.defaultProviderId ||
        role.fallbackProviderId ||
        SEED_DEMO_PROVIDER_ID;
      part.role = role;
      part.effectiveProvider = providerMap.get(effId) ?? null;
    }
    enrichedParticipants.push(part);
  }
  room.participants = enrichedParticipants;

  const runs = (
    db
      .prepare('SELECT * FROM runs WHERE room_id = ? ORDER BY started_at DESC')
      .all(roomId) as DbRow[]
  ).map(mapRunRow);

  const activeRun = runs[0] ?? null;
  room.latestRun = activeRun;

  const subtasks: SubtaskDTO[] = activeRun
    ? (
        db
          .prepare(
            'SELECT * FROM subtasks WHERE run_id = ? ORDER BY sort_order ASC, created_at ASC',
          )
          .all(activeRun.id) as DbRow[]
      ).map((r) => {
        const st = mapSubtaskRow(r);
        st.assigneeRoleName = roleMap.get(st.assigneeRoleId)?.name;
        return st;
      })
    : [];

  const turns: TurnDTO[] = (
    db
      .prepare('SELECT * FROM turns WHERE room_id = ? ORDER BY created_at ASC')
      .all(roomId) as DbRow[]
  ).map((r) => {
    const t = mapTurnRow(r);
    if (t.roleId) {
      let role = roleMap.get(t.roleId);
      if (!role) {
        const rr = db.prepare('SELECT * FROM roles WHERE id = ?').get(t.roleId) as
          | DbRow
          | undefined;
        if (rr) {
          role = mapRoleRow(rr);
          roleMap.set(role.id, role);
        }
      }
      t.roleName = role?.name ?? null;
      t.roleType = role?.roleType ?? null;
    }
    return t;
  });

  const handoffPacks: HandoffPackDTO[] = (
    db
      .prepare('SELECT * FROM handoff_packs WHERE room_id = ? ORDER BY revision DESC, created_at DESC')
      .all(roomId) as DbRow[]
  ).map(mapHandoffPackRow);

  const tasks = listRoomTasks(roomId);
  const reactions = listRoomReactions(roomId, 30);

  return {
    room,
    project,
    runs,
    activeRun,
    subtasks,
    turns,
    handoffPacks,
    tasks,
    reactions,
  };
}

export function listRoomTasks(roomId: string): RoomTaskDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM room_tasks WHERE room_id = ? ORDER BY sort_order ASC, created_at ASC`,
    )
    .all(roomId) as DbRow[];

  if (rows.length === 0) return [];

  const roleRows = db.prepare('SELECT id, name FROM roles').all() as DbRow[];
  const roleNameMap = new Map(roleRows.map((r) => [String(r.id), String(r.name)]));
  const provRows = db
    .prepare('SELECT id, name, model_name FROM model_providers')
    .all() as DbRow[];
  const provNameMap = new Map(
    provRows.map((p) => [
      String(p.id),
      `${String(p.name)} (${String(p.model_name)})`,
    ]),
  );

  return rows.map((r) => {
    const dto = mapRoomTaskRow(r);
    dto.assigneeRoleName = dto.assigneeRoleId
      ? roleNameMap.get(dto.assigneeRoleId) ?? null
      : null;
    dto.overrideProviderName = dto.overrideProviderId
      ? provNameMap.get(dto.overrideProviderId) ?? null
      : null;
    return dto;
  });
}

export function getRoomTaskById(roomId: string, taskId: string): RoomTaskDTO | null {
  return listRoomTasks(roomId).find((t) => t.id === taskId) ?? null;
}

export function listRoomReactions(roomId: string, limit = 30): RoomReactionDTO[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT * FROM room_reactions WHERE room_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .all(roomId, limit) as DbRow[];

  if (rows.length === 0) return [];

  const roleRows = db.prepare('SELECT id, name FROM roles').all() as DbRow[];
  const roleNameMap = new Map(roleRows.map((r) => [String(r.id), String(r.name)]));

  return rows
    .map((r) => {
      const dto = mapRoomReactionRow(r);
      dto.targetRoleName = dto.targetRoleId
        ? roleNameMap.get(dto.targetRoleId) ?? null
        : null;
      return dto;
    })
    .reverse();
}

export function getEnrichedParticipant(
  roomId: string,
  roleId: string,
): RoomParticipantDTO | null {
  const db = getDb();
  const partRow = db
    .prepare(
      'SELECT * FROM room_participants WHERE room_id = ? AND role_id = ?',
    )
    .get(roomId, roleId) as DbRow | undefined;
  if (!partRow) return null;

  const part = mapParticipantRow(partRow);
  const roleRow = db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) as
    | DbRow
    | undefined;
  if (roleRow) {
    const role = mapRoleRow(roleRow);
    const providerRows = db.prepare('SELECT * FROM model_providers').all() as DbRow[];
    const providerMap = new Map(
      providerRows.map((r) => [String(r.id), mapProviderRow(r)]),
    );
    role.defaultProvider = role.defaultProviderId
      ? providerMap.get(role.defaultProviderId) ?? null
      : null;
    const effId =
      part.overrideProviderId ||
      role.defaultProviderId ||
      role.fallbackProviderId ||
      SEED_DEMO_PROVIDER_ID;
    part.role = role;
    part.effectiveProvider = providerMap.get(effId) ?? null;
  }
  return part;
}

// ==================== 运行时控制句柄与核心编排引擎 ====================

interface ActiveRunControl {
  controller: AbortController;
  forceConverge: boolean;
}

class CouncilEngine {
  private activeControls = new Map<string, ActiveRunControl>();

  /** 供测试等待后台状态机进入稳态（如 PLAN_REVIEW / FINALIZED / ABORTED / FAILED） */
  private runPromises = new Map<string, Promise<void>>();

  /** 供测试等待异步自定义专项任务执行完成 */
  private taskPromises = new Map<string, Promise<void>>();

  async waitForRunIdle(runId: string): Promise<void> {
    const p = this.runPromises.get(runId);
    if (p) await p;
  }

  async waitForTaskIdle(taskId: string): Promise<void> {
    const p = this.taskPromises.get(taskId);
    if (p) await p;
  }

  private getControl(runId: string): ActiveRunControl {
    let ctrl = this.activeControls.get(runId);
    if (!ctrl || ctrl.controller.signal.aborted) {
      ctrl = { controller: new AbortController(), forceConverge: false };
      this.activeControls.set(runId, ctrl);
    }
    return ctrl;
  }

  private clearControl(runId: string): void {
    this.activeControls.delete(runId);
    this.runPromises.delete(runId);
  }

  private setRoomStatus(
    roomId: string,
    status: RoomDTO['status'],
  ): void {
    const db = getDb();
    db.prepare('UPDATE rooms SET status = ?, updated_at = ? WHERE id = ?').run(
      status,
      new Date().toISOString(),
      roomId,
    );
  }

  private getRun(runId: string): RunDTO {
    const row = getDb()
      .prepare('SELECT * FROM runs WHERE id = ?')
      .get(runId) as DbRow | undefined;
    if (!row) throw new Error(`运行实例不存在 (runId=${runId})`);
    return mapRunRow(row);
  }

  private listSubtasks(runId: string, roleNameMap?: Map<string, string>): SubtaskDTO[] {
    const rows = getDb()
      .prepare(
        'SELECT * FROM subtasks WHERE run_id = ? ORDER BY sort_order ASC, created_at ASC',
      )
      .all(runId) as DbRow[];
    return rows.map((r) => {
      const st = mapSubtaskRow(r);
      if (roleNameMap) {
        st.assigneeRoleName = roleNameMap.get(st.assigneeRoleId);
      }
      return st;
    });
  }

  private updateRunStage(
    runId: string,
    roomId: string,
    stage: RunStage,
    opts?: {
      round?: number;
      errorMessage?: string | null;
      finished?: boolean;
      message?: string;
    },
  ): RunDTO {
    const db = getDb();
    const current = this.getRun(runId);
    const nextRound = opts?.round ?? current.currentRound;
    const finishedAt = opts?.finished ? new Date().toISOString() : current.finishedAt;
    const errorMessage =
      opts?.errorMessage !== undefined ? opts.errorMessage : current.errorMessage;

    db.prepare(
      `UPDATE runs SET stage = ?, current_round = ?, error_message = ?, finished_at = ? WHERE id = ?`,
    ).run(stage, nextRound, errorMessage, finishedAt, runId);

    const updated = this.getRun(runId);
    roomEventBus.publish({
      type: 'run.stage_changed',
      roomId,
      runId,
      stage: updated.stage,
      round: updated.currentRound,
      totalTokens: updated.totalTokens,
      totalCostUsd: updated.totalCostUsd,
      message: opts?.message,
      timestamp: new Date().toISOString(),
    });
    return updated;
  }

  private saveBlackboard(runId: string, roomId: string, blackboard: BlackboardState): void {
    blackboard.updatedAt = new Date().toISOString();
    getDb()
      .prepare('UPDATE runs SET blackboard_json = ? WHERE id = ?')
      .run(JSON.stringify(blackboard), runId);

    roomEventBus.publish({
      type: 'blackboard.updated',
      roomId,
      runId,
      blackboard,
      timestamp: blackboard.updatedAt,
    });
  }

  private emitOfficeActor(
    roomId: string,
    runId: string,
    actorPatch: Omit<OfficeActorState, 'updatedAt'>,
  ): OfficeActorState {
    const now = new Date().toISOString();
    const actor: OfficeActorState = { ...actorPatch, updatedAt: now };

    const run = this.getRun(runId);
    const bb = run.blackboard;
    const actors = bb.officeActors ? [...bb.officeActors] : [];
    const idx = actors.findIndex((a) => a.roleId === actor.roleId);
    if (idx >= 0) actors[idx] = actor;
    else actors.push(actor);
    bb.officeActors = actors;
    bb.updatedAt = now;

    getDb()
      .prepare('UPDATE runs SET blackboard_json = ? WHERE id = ?')
      .run(JSON.stringify(bb), runId);

    roomEventBus.publish({
      type: 'office.actor_state',
      roomId,
      runId,
      actor,
      timestamp: now,
    });
    return actor;
  }

  private resetAllActorsToIdle(
    roomId: string,
    runId: string,
    ctx: LoadedRoomContext,
    bubble?: string,
  ): void {
    for (const p of ctx.participants) {
      this.emitOfficeActor(roomId, runId, {
        roleId: p.role.id,
        roleName: p.role.name,
        modelName: p.provider.modelName,
        activity: 'idle',
        zone: 'seat',
        speechBubble: bubble,
      });
    }
  }

  private emitProposalVersion(
    roomId: string,
    runId: string,
    proposal: ProposalVersion,
  ): void {
    const run = this.getRun(runId);
    const bb = run.blackboard;
    bb.proposalVersions = [...(bb.proposalVersions ?? []), proposal];
    if (!bb.problemBrief) {
      bb.problemBrief = proposal.summary;
    }
    this.saveBlackboard(runId, roomId, bb);

    roomEventBus.publish({
      type: 'proposal.version_updated',
      roomId,
      runId,
      proposal,
      timestamp: proposal.createdAt,
    });
  }

  private addRunUsage(runId: string, usage: UsageStats | null): RunDTO {
    if (!usage) return this.getRun(runId);
    const db = getDb();
    const addedTokens =
      (usage.promptTokens || 0) +
      (usage.completionTokens || 0);
    const addedCost = usage.estimatedCostUsd || 0;
    db.prepare(
      `UPDATE runs SET total_tokens = total_tokens + ?, total_cost_usd = total_cost_usd + ? WHERE id = ?`,
    ).run(addedTokens, addedCost, runId);
    return this.getRun(runId);
  }

  private createTurnRecord(params: {
    roomId: string;
    runId: string;
    stage: RunStage;
    round: number;
    senderType: TurnDTO['senderType'];
    role?: RoleDTO | null;
    provider?: ResolvedProvider | null;
    contentText?: string;
    status?: TurnDTO['status'];
  }): TurnDTO {
    const db = getDb();
    const id = `turn_${ulid()}`;
    const now = new Date().toISOString();
    const snapshot: ProviderSnapshot | null = params.provider
      ? {
          providerId: params.provider.id,
          providerName: params.provider.name,
          providerType: params.provider.providerType,
          modelName: params.provider.modelName,
        }
      : null;

    db.prepare(
      `INSERT INTO turns (
        id, room_id, run_id, stage, round, sender_type, role_id,
        provider_snapshot_json, reasoning_text, content_text,
        structured_payload_json, usage_json, status, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, NULL, NULL, ?, NULL, ?)`,
    ).run(
      id,
      params.roomId,
      params.runId,
      params.stage,
      params.round,
      params.senderType,
      params.role?.id ?? null,
      snapshot ? JSON.stringify(snapshot) : null,
      params.contentText ?? '',
      params.status ?? 'STREAMING',
      now,
    );

    const turn: TurnDTO = {
      id,
      roomId: params.roomId,
      runId: params.runId,
      stage: params.stage,
      round: params.round,
      senderType: params.senderType,
      roleId: params.role?.id ?? null,
      roleName: params.role?.name ?? null,
      roleType: params.role?.roleType ?? null,
      providerSnapshot: snapshot,
      reasoningText: '',
      contentText: params.contentText ?? '',
      structuredPayload: null,
      usage: null,
      status: params.status ?? 'STREAMING',
      errorMessage: null,
      createdAt: now,
    };

    roomEventBus.publish({
      type: 'turn.started',
      roomId: params.roomId,
      runId: params.runId,
      turn,
      timestamp: now,
    });

    return turn;
  }

  private finalizeTurnRecord(
    turn: TurnDTO,
    patch: {
      reasoningText: string;
      contentText: string;
      structuredPayload?: Record<string, unknown> | null;
      usage?: UsageStats | null;
      status: TurnDTO['status'];
      errorMessage?: string | null;
    },
  ): TurnDTO {
    getDb()
      .prepare(
        `UPDATE turns
         SET reasoning_text = ?, content_text = ?, structured_payload_json = ?,
             usage_json = ?, status = ?, error_message = ?
         WHERE id = ?`,
      )
      .run(
        patch.reasoningText,
        patch.contentText,
        patch.structuredPayload ? JSON.stringify(patch.structuredPayload) : null,
        patch.usage ? JSON.stringify(patch.usage) : null,
        patch.status,
        patch.errorMessage ?? null,
        turn.id,
      );

    const updated: TurnDTO = {
      ...turn,
      reasoningText: patch.reasoningText,
      contentText: patch.contentText,
      structuredPayload: patch.structuredPayload ?? null,
      usage: patch.usage ?? null,
      status: patch.status,
      errorMessage: patch.errorMessage ?? null,
    };

    roomEventBus.publish({
      type: 'turn.completed',
      roomId: updated.roomId,
      runId: updated.runId || '',
      turn: updated,
      timestamp: new Date().toISOString(),
    });

    return updated;
  }

  private updateSubtaskStatus(
    roomId: string,
    subtaskId: string,
    patch: {
      status: SubtaskStatus;
      outputSummary?: string | null;
      outputTurnId?: string | null;
      errorMessage?: string | null;
    },
    roleNameMap?: Map<string, string>,
  ): SubtaskDTO {
    const db = getDb();
    const now = new Date().toISOString();
    const existing = db
      .prepare('SELECT * FROM subtasks WHERE id = ?')
      .get(subtaskId) as DbRow;
    const prev = mapSubtaskRow(existing);

    db.prepare(
      `UPDATE subtasks
       SET status = ?, output_summary = ?, output_turn_id = ?, error_message = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      patch.status,
      patch.outputSummary !== undefined ? patch.outputSummary : prev.outputSummary,
      patch.outputTurnId !== undefined ? patch.outputTurnId : prev.outputTurnId,
      patch.errorMessage !== undefined ? patch.errorMessage : prev.errorMessage,
      now,
      subtaskId,
    );

    const updated = mapSubtaskRow(
      db.prepare('SELECT * FROM subtasks WHERE id = ?').get(subtaskId) as DbRow,
    );
    if (roleNameMap) {
      updated.assigneeRoleName = roleNameMap.get(updated.assigneeRoleId);
    }

    roomEventBus.publish({
      type: 'board.task_updated',
      roomId,
      runId: updated.runId,
      subtask: updated,
      timestamp: now,
    });
    return updated;
  }

  private buildRoleNameMap(ctx: LoadedRoomContext): Map<string, string> {
    return new Map(ctx.participants.map((p) => [p.role.id, p.role.name]));
  }

  // ==================== 公开动作 1：启动新一轮 Run ====================

  startRun(
    roomId: string,
    prompt: string,
    opts?: {
      outputPreset?: PresetType;
      requirePlanApproval?: boolean;
      roundtableRounds?: number;
      pauseBetweenRounds?: boolean;
      attachments?: RoomAttachmentInput[];
    },
  ): { run: RunDTO; triggerTurn: TurnDTO } {
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      throw new Error('请输入要讨论的议题或指示内容');
    }

    const incomingAttachments = normalizeIncomingAttachments(opts?.attachments);

    const ctx = loadRoomContext(roomId);
    const db = getDb();
    const now = new Date().toISOString();
    const isRoundtable = ctx.room.orchestrationMode === 'partner_roundtable';

    const preset =
      opts?.outputPreset ||
      ctx.room.config.outputPreset ||
      ctx.project?.outputPreset ||
      'generic_brief';

    // 若调用方临时覆盖了运行参数，同步回写房间配置保持一致
    const nextConfig = {
      ...ctx.room.config,
      outputPreset: preset,
      requirePlanApproval:
        opts?.requirePlanApproval ?? ctx.room.config.requirePlanApproval,
      roundtableRounds:
        opts?.roundtableRounds ?? ctx.room.config.roundtableRounds ?? 2,
      pauseBetweenRounds:
        opts?.pauseBetweenRounds ?? ctx.room.config.pauseBetweenRounds ?? false,
    };
    db.prepare('UPDATE rooms SET config_json = ?, status = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(nextConfig),
      'running',
      now,
      roomId,
    );

    const runId = `run_${ulid()}`;
    const triggerTurnId = `turn_${ulid()}`;
    const initialStage: RunStage = isRoundtable ? 'ROUNDTABLE_PITCH' : 'INTAKE';

    // P2 根治：同一讨论室已有历史 Run 时，本次输入属于追问/插话，绝不覆写原主课题 userPrompt，
    // 而是锁定房间原主课题，并将本次追问作为高优先级人类指示写入 humanNotes 驱动团队深度回应。
    const prevRunRow = db
      .prepare('SELECT * FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    const prevRun = prevRunRow ? mapRunRow(prevRunRow) : null;
    const isFollowUpPrompt = Boolean(prevRun);
    const canonicalUserPrompt = isFollowUpPrompt
      ? prevRun!.blackboard.userPrompt?.trim() || ctx.room.title || cleanPrompt
      : cleanPrompt;

    const attachmentLabel =
      incomingAttachments.length > 0
        ? `[附件: ${incomingAttachments.map((a) => a.name).join('、')}]`
        : '';
    const turnDisplayText = attachmentLabel
      ? `${cleanPrompt}\n\n${attachmentLabel}`
      : cleanPrompt;

    const blackboard = createEmptyBlackboard(canonicalUserPrompt, preset);
    if (isFollowUpPrompt && prevRun) {
      blackboard.problemBrief = prevRun.blackboard.problemBrief || '';
      blackboard.goals = [...(prevRun.blackboard.goals ?? [])];
      blackboard.constraints = [...(prevRun.blackboard.constraints ?? [])];
      blackboard.humanNotes = [...(prevRun.blackboard.humanNotes ?? []), turnDisplayText];
    }

    // 持久化并继承随身参考附件（按文件名去重覆写，最多保留最近 8 份，向模型注入时统一经过 <reference_data> XML 隔离）
    const mergedAttachments = mergeRoomAttachments(
      prevRun?.blackboard.attachments,
      incomingAttachments,
    );
    if (mergedAttachments.length > 0) {
      blackboard.attachments = mergedAttachments;
    }

    if (ctx.project?.constraints?.length) {
      blackboard.constraints = Array.from(
        new Set([...blackboard.constraints, ...ctx.project.constraints]),
      );
    }
    // 继承本房间历史 Reaction 语义信号与已完成专项任务成果，使新讨论直接承接董事长意图
    const existingReactions = listRoomReactions(roomId, 20);
    if (existingReactions.length > 0) {
      blackboard.reactions = existingReactions;
      blackboard.humanSignals = existingReactions
        .filter((r) => REACTION_META[r.kind]?.turnsIntoSignal || Boolean(r.note))
        .map((r) => formatReactionSignalText(r));
    }
    const roomTasks = listRoomTasks(roomId);
    const mergedTasks = roomTasks.filter((t) => t.status === 'DONE' && t.outputSummary);
    if (mergedTasks.length > 0) {
      blackboard.completedCustomTasks = mergedTasks.map((t) => ({
        taskId: t.id,
        title: t.title,
        assigneeRoleName: t.assigneeRoleName || '全体合伙人共议',
        summary: t.outputSummary!,
        mergedAt: t.updatedAt,
      }));
    }
    if (isRoundtable) {
      blackboard.officeActors = ctx.participants.map((p) => ({
        roleId: p.role.id,
        roleName: p.role.name,
        modelName: p.provider.modelName,
        activity: 'idle',
        zone: 'seat',
        updatedAt: now,
      }));
    }

    db.prepare(
      `INSERT INTO runs (
        id, room_id, trigger_turn_id, stage, current_round, revision,
        blackboard_json, total_tokens, total_cost_usd, error_message, started_at, finished_at
      ) VALUES (?, ?, ?, ?, 1, 1, ?, 0, 0, NULL, ?, NULL)`,
    ).run(runId, roomId, triggerTurnId, initialStage, JSON.stringify(blackboard), now);

    db.prepare(
      `INSERT INTO turns (
        id, room_id, run_id, stage, round, sender_type, role_id,
        provider_snapshot_json, reasoning_text, content_text,
        structured_payload_json, usage_json, status, error_message, created_at
      ) VALUES (?, ?, ?, ?, 1, 'human', NULL, NULL, '', ?, NULL, NULL, 'COMPLETED', NULL, ?)`,
    ).run(triggerTurnId, roomId, runId, initialStage, turnDisplayText, now);

    const run = this.getRun(runId);
    const triggerTurn = mapTurnRow(
      db.prepare('SELECT * FROM turns WHERE id = ?').get(triggerTurnId) as DbRow,
    );

    roomEventBus.publish({
      type: 'turn.completed',
      roomId,
      runId,
      turn: triggerTurn,
      timestamp: now,
    });

    const runner = isRoundtable
      ? this.runPartnerRoundtableFromPitch(roomId, runId)
      : this.runFromIntake(roomId, runId);

    const p = runner.catch((err) => {
      this.handleFatalRunError(roomId, runId, err);
    });
    this.runPromises.set(runId, p);

    return { run, triggerTurn };
  }

  // ==================== 顶尖合伙人圆桌办公室（Partner Roundtable）状态机 ====================

  private async runPartnerRoundtableFromPitch(
    roomId: string,
    runId: string,
  ): Promise<void> {
    const ctrl = this.getControl(runId);
    const ctx = loadRoomContext(roomId);
    const allRoles = ctx.participants.map((p) => p.role);

    this.updateRunStage(runId, roomId, 'ROUNDTABLE_PITCH', {
      round: 1,
      message: '第 1 轮 · 各位顶尖合伙人正在座位独立构思整套项目全局方案…',
    });

    // 全员入座进入独立思考态
    for (const p of ctx.participants) {
      this.emitOfficeActor(roomId, runId, {
        roleId: p.role.id,
        roleName: p.role.name,
        modelName: p.provider.modelName,
        activity: 'thinking',
        zone: 'seat',
        stance: 'propose',
        speechBubble: '正在从全局视角独立构思整套方案…',
      });
    }

    const roundNotes: RoundtableNote[] = [];
    const roundFullTexts: Array<{ roleName: string; stance: string; text: string }> = [];

    // 第 1 轮全员盲发并行提案（消除首轮跟风锚定）
    await Promise.allSettled(
      ctx.participants.map(async (participant, idx) => {
        if (ctrl.controller.signal.aborted) return;
        const currentRun = this.getRun(runId);
        const peers = ctx.participants
          .filter((p) => p.role.id !== participant.role.id)
          .map((p) => ({ id: p.role.id, name: p.role.name }));

        const turn = this.createTurnRecord({
          roomId,
          runId,
          stage: 'ROUNDTABLE_PITCH',
          round: 1,
          senderType: 'role',
          role: participant.role,
          provider: participant.provider,
          status: 'STREAMING',
        });

        const messages = buildRoundtablePitchMessages({
          role: participant.role,
          participants: allRoles,
          project: ctx.project,
          blackboard: currentRun.blackboard,
          customTasks: listRoomTasks(roomId),
        });

        let reasoningText = '';
        let rawContentText = '';
        let usage: UsageStats | null = null;
        let announcedPresenting = false;

        try {
          for await (const chunk of streamTurn(
            {
              provider: participant.provider,
              messages,
              temperature: participant.role.paramOverrides.temperature ?? 0.6,
              maxTokens: participant.role.paramOverrides.maxTokens ?? 1800,
              ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
              totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 180_000,
              demoContext: {
                stage: 'ROUNDTABLE_PITCH',
                roleType: participant.role.roleType,
                roleId: participant.role.id,
                roleName: participant.role.name,
                userPrompt: currentRun.blackboard.userPrompt,
                outputPreset: currentRun.blackboard.outputPreset,
                round: 1,
                speakerIndex: idx,
                participants: ctx.participants.map((p) => ({
                  roleId: p.role.id,
                  roleName: p.role.name,
                  roleType: p.role.roleType,
                  tagline: p.role.tagline,
                })),
              },
            },
            ctrl.controller.signal,
          )) {
            if (chunk.type === 'reasoning_delta') {
              reasoningText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: participant.role.id,
                channel: 'reasoning',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });
            } else if (chunk.type === 'text_delta') {
              rawContentText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: participant.role.id,
                channel: 'content',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });

              if (!announcedPresenting && rawContentText.length >= 24) {
                const bubbleMatch = rawContentText.match(/\[(?:气泡|bubble)\s*[:：]\s*(.+?)\]/i);
                if (bubbleMatch || rawContentText.length >= 90) {
                  announcedPresenting = true;
                  this.emitOfficeActor(roomId, runId, {
                    roleId: participant.role.id,
                    roleName: participant.role.name,
                    modelName: participant.provider.modelName,
                    activity: 'presenting',
                    zone: 'whiteboard',
                    stance: 'propose',
                    speechBubble: (
                      bubbleMatch?.[1]?.trim() || '走近白板分享我的全局提案…'
                    ).slice(0, 48),
                  });
                }
              }
            } else if (chunk.type === 'usage') {
              usage = chunk.usage;
            } else if (chunk.type === 'error') {
              throw new GatewayError(chunk.code, chunk.message, {
                retryable: chunk.retryable,
                status: chunk.status,
              });
            }
          }

          this.addRunUsage(runId, usage);
          const parsed = parseRoundtableResponse(rawContentText, peers, 'propose');
          const completedTurn = this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText: parsed.cleanContent,
            structuredPayload: {
              stance: parsed.stance,
              targetRoleId: parsed.targetRoleId,
              targetRoleName: parsed.targetRoleName,
              speechBubble: parsed.speechBubble,
              proposalDelta: parsed.proposalDelta,
              coordinationNote: parsed.coordinationNote,
            },
            usage,
            status: 'COMPLETED',
          });

          const note: RoundtableNote = {
            turnId: completedTurn.id,
            round: 1,
            roleId: participant.role.id,
            roleName: participant.role.name,
            stance: 'propose',
            speechBubble: parsed.speechBubble,
            proposalDelta: parsed.proposalDelta,
            createdAt: new Date().toISOString(),
          };
          roundNotes.push(note);
          roundFullTexts.push({
            roleName: participant.role.name,
            stance: 'propose',
            text: parsed.cleanContent,
          });

          // 写入黑板圆桌记录与兼容摘要
          const latestRun = this.getRun(runId);
          const bb = latestRun.blackboard;
          bb.roundtableNotes = [...(bb.roundtableNotes ?? []), note];
          const { keyPoints } = extractCoreSummary(parsed.cleanContent);
          bb.taskSummaries.push({
            subtaskId: `pitch_${participant.role.id}`,
            title: `${participant.role.name} · 全局方案主张`,
            roleId: participant.role.id,
            roleName: participant.role.name,
            status: 'DONE',
            summary: parsed.proposalDelta,
            keyPoints,
            turnId: completedTurn.id,
            updatedAt: note.createdAt,
          });
          this.saveBlackboard(runId, roomId, bb);

          this.emitOfficeActor(roomId, runId, {
            roleId: participant.role.id,
            roleName: participant.role.name,
            modelName: participant.provider.modelName,
            activity: 'presenting',
            zone: 'whiteboard',
            stance: 'propose',
            speechBubble: parsed.speechBubble,
          });
        } catch (err) {
          const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
          this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText: rawContentText,
            usage,
            status: ctrl.controller.signal.aborted ? 'ABORTED' : 'ERROR',
            errorMessage: msg,
          });
          this.emitOfficeActor(roomId, runId, {
            roleId: participant.role.id,
            roleName: participant.role.name,
            modelName: participant.provider.modelName,
            activity: 'idle',
            zone: 'seat',
            speechBubble: '本轮提案受阻，待恢复…',
          });
        }
      }),
    );

    if (ctrl.controller.signal.aborted) return;

    // 合成中央白板 Proposal v1
    await this.mergeWhiteboardVersion(
      roomId,
      runId,
      ctx,
      1,
      roundNotes,
      roundFullTexts,
      ctrl,
    );

    if (ctrl.controller.signal.aborted) return;

    if (ctrl.forceConverge || this.checkBudgetExceeded(ctx, this.getRun(runId), roomId)) {
      await this.runSynthesizeStage(roomId, runId);
      return;
    }

    const debateRounds = Math.max(1, Math.min(3, ctx.room.config.roundtableRounds ?? 2));
    if (ctx.room.config.pauseBetweenRounds && debateRounds >= 1) {
      this.setRoomStatus(roomId, 'awaiting_human');
      roomEventBus.publish({
        type: 'run.hitl_required',
        roomId,
        runId,
        reason: 'ROUND_CHECKPOINT',
        stage: 'ROUNDTABLE_PITCH',
        message: '中央白板 v1 已融合完成，您可以补充指示后点击「继续下一轮交锋」或直接拍板定稿。',
        timestamp: new Date().toISOString(),
      });
      this.clearControl(runId);
      return;
    }

    await this.runRoundtableDebateRounds(roomId, runId, 2);
  }

  private async runRoundtableDebateRounds(
    roomId: string,
    runId: string,
    startRound: number,
  ): Promise<void> {
    const ctrl = this.getControl(runId);
    const ctx = loadRoomContext(roomId);
    const allRoles = ctx.participants.map((p) => p.role);
    const debateRounds = Math.max(1, Math.min(3, ctx.room.config.roundtableRounds ?? 2));
    const maxRound = 1 + debateRounds;

    for (let round = startRound; round <= maxRound; round += 1) {
      if (ctrl.controller.signal.aborted) return;
      if (ctrl.forceConverge) {
        await this.runSynthesizeStage(roomId, runId);
        return;
      }

      const currentRun = this.getRun(runId);
      const currentProposal = currentRun.blackboard.proposalVersions?.at(-1);
      if (!currentProposal) {
        break;
      }

      this.updateRunStage(runId, roomId, 'ROUNDTABLE_DEBATE', {
        round,
        message: `第 ${round} 轮 · 各位合伙人围绕白板 v${currentProposal.version} 展开直面交锋与协同演进…`,
      });

      // 全员回到圆桌座位聆听准备
      this.resetAllActorsToIdle(roomId, runId, ctx);

      // 安排本轮发言顺序：第 2 轮优先让锋芒挑战合伙人开炮破局，后续轮次轮转发言顺序
      const orderedParticipants = [...ctx.participants];
      if (round === 2) {
        const challengerIdx = orderedParticipants.findIndex(
          (p) =>
            p.role.roleType === 'critic' ||
            p.role.id.includes('challenger') ||
            p.role.name.includes('挑战') ||
            p.role.name.includes('陆鸣'),
        );
        if (challengerIdx > 0) {
          const [ch] = orderedParticipants.splice(challengerIdx, 1);
          orderedParticipants.unshift(ch);
        }
      } else if (orderedParticipants.length > 1) {
        const shift = (round - 1) % orderedParticipants.length;
        orderedParticipants.push(...orderedParticipants.splice(0, shift));
      }

      const roundNotes: RoundtableNote[] = [];
      const roundFullTexts: Array<{ roleName: string; stance: string; text: string }> = [];
      let allAlignedThisRound = true;
      let completedSpeakers = 0;

      // 串行接力发言：每位合伙人都能看到刚才桌对面说的话并实时 @回应 或发起内部协调！
      for (let idx = 0; idx < orderedParticipants.length; idx += 1) {
        if (ctrl.controller.signal.aborted) return;
        if (ctrl.forceConverge) break;

        const speaker = orderedParticipants[idx];
        const peers = ctx.participants
          .filter((p) => p.role.id !== speaker.role.id)
          .map((p) => ({ id: p.role.id, name: p.role.name }));

        this.emitOfficeActor(roomId, runId, {
          roleId: speaker.role.id,
          roleName: speaker.role.name,
          modelName: speaker.provider.modelName,
          activity: 'thinking',
          zone: 'seat',
          speechBubble: `正在审阅白板 v${currentProposal.version} 与同伴观点…`,
        });

        const turn = this.createTurnRecord({
          roomId,
          runId,
          stage: 'ROUNDTABLE_DEBATE',
          round,
          senderType: 'role',
          role: speaker.role,
          provider: speaker.provider,
          status: 'STREAMING',
        });

        const messages = buildRoundtableDebateMessages({
          role: speaker.role,
          participants: allRoles,
          project: ctx.project,
          blackboard: this.getRun(runId).blackboard,
          currentProposal,
          round,
          maxRounds: debateRounds,
          recentNotesThisRound: roundNotes,
        });

        let reasoningText = '';
        let rawContentText = '';
        let usage: UsageStats | null = null;
        let liveSpeakingEmitted = false;
        let lastTargetRoleId: string | undefined;

        try {
          for await (const chunk of streamTurn(
            {
              provider: speaker.provider,
              messages,
              temperature: speaker.role.paramOverrides.temperature ?? 0.55,
              maxTokens: speaker.role.paramOverrides.maxTokens ?? 1400,
              ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
              totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 150_000,
              demoContext: {
                stage: 'ROUNDTABLE_DEBATE',
                roleType: speaker.role.roleType,
                roleId: speaker.role.id,
                roleName: speaker.role.name,
                userPrompt: currentRun.blackboard.userPrompt,
                outputPreset: currentRun.blackboard.outputPreset,
                round,
                speakerIndex: idx,
                currentProposalVersion: currentProposal.version,
                currentProposalMd: currentProposal.contentMd,
                participants: ctx.participants.map((p) => ({
                  roleId: p.role.id,
                  roleName: p.role.name,
                  roleType: p.role.roleType,
                  tagline: p.role.tagline,
                })),
                recentPeerUtterances: roundNotes.map((n) => ({
                  roleId: n.roleId,
                  roleName: n.roleName,
                  speechBubble: n.speechBubble,
                })),
              },
            },
            ctrl.controller.signal,
          )) {
            if (chunk.type === 'reasoning_delta') {
              reasoningText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: speaker.role.id,
                channel: 'reasoning',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });
            } else if (chunk.type === 'text_delta') {
              rawContentText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: speaker.role.id,
                channel: 'content',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });

              // 流式首部一旦捕获到气泡/回应对象，立刻驱动办公室实时对话弧线与伙伴响应动画
              if (
                !liveSpeakingEmitted &&
                (/\[(?:气泡|bubble)\s*[:：][^\]]+\]/i.test(rawContentText) ||
                  rawContentText.length >= 110)
              ) {
                liveSpeakingEmitted = true;
                const partial = parseRoundtableResponse(rawContentText, peers, 'build_on');
                const isCoord = partial.stance === 'coordinate';
                this.emitOfficeActor(roomId, runId, {
                  roleId: speaker.role.id,
                  roleName: speaker.role.name,
                  modelName: speaker.provider.modelName,
                  activity: isCoord ? 'coordinating' : 'speaking',
                  zone: isCoord ? 'huddle' : 'seat',
                  stance: partial.stance,
                  targetRoleId: partial.targetRoleId,
                  targetRoleName: partial.targetRoleName,
                  speechBubble: partial.speechBubble,
                });

                if (partial.targetRoleId) {
                  lastTargetRoleId = partial.targetRoleId;
                  const targetP = ctx.participants.find(
                    (p) => p.role.id === partial.targetRoleId,
                  );
                  if (targetP) {
                    this.emitOfficeActor(roomId, runId, {
                      roleId: targetP.role.id,
                      roleName: targetP.role.name,
                      modelName: targetP.provider.modelName,
                      activity: 'responding',
                      zone: isCoord ? 'huddle' : 'seat',
                      targetRoleId: speaker.role.id,
                      targetRoleName: speaker.role.name,
                      speechBubble: isCoord
                        ? `收到 ${speaker.role.name.split(/[·\s]/)[0]} 协同提议，正在对接细化…`
                        : `正在聆听 ${speaker.role.name.split(/[·\s]/)[0]} 的观点…`,
                    });
                  }
                }
              }
            } else if (chunk.type === 'usage') {
              usage = chunk.usage;
            } else if (chunk.type === 'error') {
              throw new GatewayError(chunk.code, chunk.message, {
                retryable: chunk.retryable,
                status: chunk.status,
              });
            }
          }

          this.addRunUsage(runId, usage);
          const parsed = parseRoundtableResponse(rawContentText, peers, 'build_on');
          completedSpeakers += 1;
          if (parsed.stance !== 'align') {
            allAlignedThisRound = false;
          }

          const completedTurn = this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText: parsed.cleanContent,
            structuredPayload: {
              stance: parsed.stance,
              targetRoleId: parsed.targetRoleId,
              targetRoleName: parsed.targetRoleName,
              speechBubble: parsed.speechBubble,
              proposalDelta: parsed.proposalDelta,
              coordinationNote: parsed.coordinationNote,
            },
            usage,
            status: 'COMPLETED',
          });

          const isCoord = parsed.stance === 'coordinate';
          this.emitOfficeActor(roomId, runId, {
            roleId: speaker.role.id,
            roleName: speaker.role.name,
            modelName: speaker.provider.modelName,
            activity: isCoord ? 'coordinating' : 'speaking',
            zone: isCoord ? 'huddle' : 'seat',
            stance: parsed.stance,
            targetRoleId: parsed.targetRoleId,
            targetRoleName: parsed.targetRoleName,
            speechBubble: parsed.speechBubble,
          });

          if (parsed.targetRoleId && parsed.targetRoleId !== lastTargetRoleId) {
            const targetP = ctx.participants.find(
              (p) => p.role.id === parsed.targetRoleId,
            );
            if (targetP) {
              this.emitOfficeActor(roomId, runId, {
                roleId: targetP.role.id,
                roleName: targetP.role.name,
                modelName: targetP.provider.modelName,
                activity: 'responding',
                zone: isCoord ? 'huddle' : 'seat',
                targetRoleId: speaker.role.id,
                targetRoleName: speaker.role.name,
                speechBubble: isCoord ? '结对细化已同步！' : '已收到意见',
              });
            }
          }

          const note: RoundtableNote = {
            turnId: completedTurn.id,
            round,
            roleId: speaker.role.id,
            roleName: speaker.role.name,
            stance: parsed.stance,
            targetRoleId: parsed.targetRoleId,
            targetRoleName: parsed.targetRoleName,
            speechBubble: parsed.speechBubble,
            proposalDelta: parsed.proposalDelta,
            coordinationNote: parsed.coordinationNote,
            createdAt: new Date().toISOString(),
          };
          roundNotes.push(note);
          roundFullTexts.push({
            roleName: speaker.role.name,
            stance: parsed.stance,
            text: parsed.cleanContent,
          });

          // 同步写入黑板（质疑类同步记入 critiques，便于审计留痕与终审裁决）
          const latestRun = this.getRun(runId);
          const bb = latestRun.blackboard;
          bb.roundtableNotes = [...(bb.roundtableNotes ?? []), note];
          if (parsed.stance === 'challenge') {
            bb.critiques.push({
              id: `rt_crit_${round}_${idx + 1}`,
              authorRoleId: speaker.role.id,
              authorRoleName: speaker.role.name,
              severity: 'major',
              category: 'logic',
              challenge: parsed.speechBubble,
              suggestion: parsed.proposalDelta,
              resolved: false,
            });
          }
          this.saveBlackboard(runId, roomId, bb);
        } catch (err) {
          const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
          this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText: rawContentText,
            usage,
            status: ctrl.controller.signal.aborted ? 'ABORTED' : 'ERROR',
            errorMessage: msg,
          });
          this.emitOfficeActor(roomId, runId, {
            roleId: speaker.role.id,
            roleName: speaker.role.name,
            modelName: speaker.provider.modelName,
            activity: 'idle',
            zone: 'seat',
          });
          if (ctrl.controller.signal.aborted) return;
        }
      }

      if (ctrl.controller.signal.aborted) return;

      // 本轮交锋结束，将新吸收的亮点、修正与内部协调成果升级写入中央白板 Proposal v(k+1)
      if (roundFullTexts.length > 0) {
        await this.mergeWhiteboardVersion(
          roomId,
          runId,
          ctx,
          round,
          roundNotes,
          roundFullTexts,
          ctrl,
        );
      }

      if (ctrl.controller.signal.aborted) return;

      // 早停共识：本轮所有合伙人均选择 align，说明已高度收敛无硬伤，直接终审！
      if (completedSpeakers > 0 && allAlignedThisRound) {
        break;
      }

      if (ctrl.forceConverge || this.checkBudgetExceeded(ctx, this.getRun(runId), roomId)) {
        break;
      }

      // 若开启轮间暂停闸门且还有剩余交锋轮次，则停下来等待人类插话或放行
      if (ctx.room.config.pauseBetweenRounds && round < maxRound) {
        const latestV = this.getRun(runId).blackboard.proposalVersions?.at(-1)?.version ?? round;
        this.setRoomStatus(roomId, 'awaiting_human');
        roomEventBus.publish({
          type: 'run.hitl_required',
          roomId,
          runId,
          reason: 'ROUND_CHECKPOINT',
          stage: 'ROUNDTABLE_DEBATE',
          message: `第 ${round} 轮交锋完成，中央白板已升级至 v${latestV}。您可以插话给出方向后继续下一轮，或直接拍板定稿。`,
          timestamp: new Date().toISOString(),
        });
        this.clearControl(runId);
        return;
      }
    }

    if (ctrl.controller.signal.aborted) return;
    await this.runSynthesizeStage(roomId, runId);
  }

  private async mergeWhiteboardVersion(
    roomId: string,
    runId: string,
    ctx: LoadedRoomContext,
    round: number,
    roundNotes: RoundtableNote[],
    roundFullTexts: Array<{ roleName: string; stance: string; text: string }>,
    ctrl: ActiveRunControl,
  ): Promise<ProposalVersion> {
    const currentRun = this.getRun(runId);
    const prevProposal = currentRun.blackboard.proposalVersions?.at(-1) ?? null;
    const nextVersion = (prevProposal?.version ?? 0) + 1;
    // 轮换主笔合伙人执笔写白板
    const scribe = ctx.participants[(round - 1) % ctx.participants.length];

    this.emitOfficeActor(roomId, runId, {
      roleId: scribe.role.id,
      roleName: scribe.role.name,
      modelName: scribe.provider.modelName,
      activity: 'writing_board',
      zone: 'whiteboard',
      speechBubble: `正在将第 ${round} 轮讨论融合上中央白板 v${nextVersion}…`,
    });

    const messages = buildWhiteboardMergeMessages({
      scribe: scribe.role,
      project: ctx.project,
      blackboard: currentRun.blackboard,
      previousProposal: prevProposal,
      round,
      roundNotes,
      roundFullTexts,
    });

    const contributors = Array.from(
      new Set(
        roundNotes.length > 0
          ? roundNotes.map((n) => n.roleName)
          : ctx.participants.map((p) => p.role.name),
      ),
    );

    const canonicalTopic =
      ctx.room.title?.trim() || currentRun.blackboard.userPrompt;
    let proposal: ProposalVersion | null = null;
    try {
      const merged = await generateStructured(
        {
          provider: scribe.provider,
          messages,
          temperature: 0.35,
          maxTokens: 2200,
          ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
          totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 150_000,
          demoContext: {
            stage: round === 1 ? 'ROUNDTABLE_PITCH' : 'ROUNDTABLE_DEBATE',
            roleType: scribe.role.roleType,
            roleId: scribe.role.id,
            roleName: scribe.role.name,
            userPrompt: canonicalTopic,
            outputPreset: currentRun.blackboard.outputPreset,
            round,
            isWhiteboardMerge: true,
            currentProposalVersion: prevProposal?.version ?? 0,
            currentProposalMd: prevProposal?.contentMd,
            expectsJson: true,
            participants: ctx.participants.map((p) => ({
              roleId: p.role.id,
              roleName: p.role.name,
              roleType: p.role.roleType,
              tagline: p.role.tagline,
            })),
          },
        },
        WhiteboardMergeSchema,
        { signal: ctrl.controller.signal },
      );

      this.addRunUsage(runId, merged.usage);
      if (merged.ok && merged.data) {
        // 防止追问插话（如 "@林深 ..."）意外篡改中央白板主标题
        const rawTitle = merged.data.title.trim();
        const safeTitle =
          !rawTitle || rawTitle.startsWith('@')
            ? `${canonicalTopic.slice(0, 28)} · 方案白板 v${nextVersion}`
            : rawTitle;
        proposal = {
          version: nextVersion,
          round,
          title: safeTitle,
          summary: merged.data.summary,
          contentMd: merged.data.contentMd,
          changelog: merged.data.changelog ?? [],
          contributors,
          createdAt: new Date().toISOString(),
        };
      }
    } catch {
      // 若白板融合调用异常，平滑走确定性聚合兜底，确保方案演进不断链
    }

    if (!proposal) {
      const fallbackMd = [
        `# ${ctx.room.title} · 圆桌白板 v${nextVersion}`,
        '',
        ...roundNotes.map(
          (n) =>
            `## ${n.roleName}（${n.stance}）\n> ${n.speechBubble}\n\n${n.proposalDelta}${n.coordinationNote ? `\n\n- **内部协调**：${n.coordinationNote}` : ''}`,
        ),
      ].join('\n\n');

      proposal = {
        version: nextVersion,
        round,
        title: `${ctx.room.title} · 圆桌方案白板 v${nextVersion}`,
        summary: `融合第 ${round} 轮 ${contributors.length} 位合伙人观点形成的 v${nextVersion} 方案。`,
        contentMd: fallbackMd,
        changelog: roundNotes.map((n) => `${n.roleName}: ${n.speechBubble}`).slice(0, 6),
        contributors,
        createdAt: new Date().toISOString(),
      };
    }

    this.emitProposalVersion(roomId, runId, proposal);
    this.emitOfficeActor(roomId, runId, {
      roleId: scribe.role.id,
      roleName: scribe.role.name,
      modelName: scribe.provider.modelName,
      activity: 'idle',
      zone: 'seat',
      speechBubble: `中央白板已更新至 v${nextVersion}！`,
    });

    return proposal;
  }

  /**
   * 公开动作（圆桌轮间闸门）：人类插话补充后继续下一轮交锋，或直接拍板定稿。
   */
  continueRound(
    roomId: string,
    runId: string,
    input: ContinueRoundInput,
  ): RunDTO {
    const run = this.getRun(runId);
    if (run.roomId !== roomId) {
      throw new Error('runId 与 roomId 不匹配');
    }
    if (run.stage !== 'ROUNDTABLE_PITCH' && run.stage !== 'ROUNDTABLE_DEBATE') {
      throw new Error(
        `当前阶段为 ${run.stage}，仅在圆桌轮间暂停（ROUNDTABLE_PITCH / ROUNDTABLE_DEBATE）时可继续下一轮`,
      );
    }
    const roomRow = getDb()
      .prepare('SELECT status FROM rooms WHERE id = ?')
      .get(roomId) as DbRow | undefined;
    const roomStatus = roomRow ? String(roomRow.status) : '';
    if (this.activeControls.has(runId) || roomStatus !== 'awaiting_human') {
      throw new Error('当前圆桌正在进行中，尚未到达轮间暂停检查点，请等待本轮完成');
    }

    const now = new Date().toISOString();
    const noteText = input.humanNote?.trim() || '';
    const incomingAttachments = normalizeIncomingAttachments(input.attachments);
    const attachmentLabel =
      incomingAttachments.length > 0
        ? `[附件: ${incomingAttachments.map((a) => a.name).join('、')}]`
        : '';

    if (incomingAttachments.length > 0) {
      run.blackboard.attachments = mergeRoomAttachments(
        run.blackboard.attachments,
        incomingAttachments,
      );
    }

    if (noteText || attachmentLabel) {
      const displayText = noteText && attachmentLabel
        ? `${noteText}\n\n${attachmentLabel}`
        : noteText || `补充参考资料\n\n${attachmentLabel}`;
      run.blackboard.humanNotes.push(displayText);
      this.saveBlackboard(runId, roomId, run.blackboard);

      const humanTurnId = `turn_${ulid()}`;
      getDb()
        .prepare(
          `INSERT INTO turns (
            id, room_id, run_id, stage, round, sender_type, role_id,
            provider_snapshot_json, reasoning_text, content_text,
            structured_payload_json, usage_json, status, error_message, created_at
          ) VALUES (?, ?, ?, ?, ?, 'human', NULL, NULL, '', ?, NULL, NULL, 'COMPLETED', NULL, ?)`,
        )
        .run(humanTurnId, roomId, runId, run.stage, run.currentRound, displayText, now);

      const humanTurn = mapTurnRow(
        getDb().prepare('SELECT * FROM turns WHERE id = ?').get(humanTurnId) as DbRow,
      );
      roomEventBus.publish({
        type: 'turn.completed',
        roomId,
        runId,
        turn: humanTurn,
        timestamp: now,
      });
    }

    this.setRoomStatus(roomId, 'running');
    const runner = input.finalizeNow
      ? this.runSynthesizeStage(roomId, runId)
      : this.runRoundtableDebateRounds(roomId, runId, run.currentRound + 1);

    const p = runner.catch((err) => {
      this.handleFatalRunError(roomId, runId, err);
    });
    this.runPromises.set(runId, p);
    return this.getRun(runId);
  }

  // ==================== 阶段 1：INTAKE 破题与分工 ====================

  private async runFromIntake(roomId: string, runId: string): Promise<void> {
    const ctrl = this.getControl(runId);
    const ctx = loadRoomContext(roomId);
    const roleNameMap = this.buildRoleNameMap(ctx);
    const run = this.getRun(runId);
    const blackboard = run.blackboard;

    this.updateRunStage(runId, roomId, 'INTAKE', {
      round: 1,
      message: '主持人正在破题并制定扁平并行分工方案…',
    });

    let subtasksToCreate: Array<{
      title: string;
      description: string;
      assigneeRoleId: string;
    }> = [];

    if (ctx.room.orchestrationMode === 'parallel_brainstorm') {
      // 并行发散模式：确定性为每个非终审角色（若少于 2 人则全部）直接分配平行发散视角，省一轮分工调用
      const pool = ctx.participants.filter((p) => p.role.roleType !== 'synthesizer');
      const targets = pool.length >= 2 ? pool : ctx.participants;
      blackboard.problemBrief = `并行发散模式：围绕「${blackboard.userPrompt.slice(0, 80)}」，由 ${targets.length} 个角色盲发独立提案后交由红队审视并收敛定稿。`;
      subtasksToCreate = targets.slice(0, 5).map((p) => ({
        title: `${p.role.name} · 独立视角提案`,
        description: `基于你的角色定位（${p.role.tagline || p.role.roleType}），针对议题「${blackboard.userPrompt}」提出独立、锐利且可落地的核心方案。`,
        assigneeRoleId: p.role.id,
      }));
    } else {
      // 自主分工模式（delegated_council）：由强编排脑输出结构化分工，带三层兜底
      const moderator = ctx.moderator;
      const validRoleIds = new Set(ctx.participants.map((p) => p.role.id));
      const intakeSchema = createIntakePlanSchema(validRoleIds);

      const turn = this.createTurnRecord({
        roomId,
        runId,
        stage: 'INTAKE',
        round: 1,
        senderType: 'role',
        role: moderator.role,
        provider: moderator.provider,
        status: 'STREAMING',
      });

      const intakeMessages = buildIntakeMessages({
        moderator: moderator.role,
        participants: ctx.participants.map((p) => p.role),
        project: ctx.project,
        preset: blackboard.outputPreset,
        userPrompt: blackboard.userPrompt,
        customTasks: listRoomTasks(roomId),
        humanSignals: blackboard.humanSignals,
        attachments: blackboard.attachments,
      });

      const demoContext: DemoSimulationContext = {
        stage: 'INTAKE',
        roleType: moderator.role.roleType,
        roleId: moderator.role.id,
        roleName: moderator.role.name,
        userPrompt: blackboard.userPrompt,
        outputPreset: blackboard.outputPreset,
        participants: ctx.participants.map((p) => ({
          roleId: p.role.id,
          roleName: p.role.name,
          roleType: p.role.roleType,
          tagline: p.role.tagline,
        })),
        expectsJson: true,
      };

      let result = await generateStructured(
        {
          provider: moderator.provider,
          messages: intakeMessages,
          temperature: 0.3,
          maxTokens: 1200,
          demoContext,
          ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
          totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 120_000,
        },
        intakeSchema,
        {
          signal: ctrl.controller.signal,
          onDelta: (channel, delta) => {
            roomEventBus.publish({
              type: 'turn.delta',
              roomId,
              runId,
              turnId: turn.id,
              roleId: moderator.role.id,
              channel,
              delta,
              timestamp: new Date().toISOString(),
            });
          },
        },
      );

      this.addRunUsage(runId, result.usage);

      // 二层兜底：若首次 JSON 校验失败，携精准错误自修重试 1 次
      if (!result.ok && !ctrl.controller.signal.aborted) {
        const repairMessages = buildIntakeRepairMessages(
          intakeMessages,
          result.rawText,
          result.validationError || 'JSON 格式不合规范',
          Array.from(validRoleIds),
        );
        const repaired = await generateStructured(
          {
            provider: moderator.provider,
            messages: repairMessages,
            temperature: 0.1,
            maxTokens: 1200,
            ttftTimeoutMs: 45_000,
            totalTimeoutMs: 90_000,
          },
          intakeSchema,
          { signal: ctrl.controller.signal },
        );
        this.addRunUsage(runId, repaired.usage);
        if (repaired.ok) {
          result = repaired;
        }
      }

      if (result.ok && result.data) {
        blackboard.problemBrief = result.data.problemBrief;
        blackboard.goals = result.data.goals ?? [];
        blackboard.constraints = Array.from(
          new Set([...blackboard.constraints, ...(result.data.constraints ?? [])]),
        );
        subtasksToCreate = result.data.subtasks;

        const readablePlan = [
          `> 核心结论：${result.data.problemBrief}`,
          '',
          '### 协同分工方案',
          ...result.data.subtasks.map(
            (st, idx) =>
              `${idx + 1}. **${st.title}** — 指派给 **${roleNameMap.get(st.assigneeRoleId) || st.assigneeRoleId}**：${st.description}`,
          ),
        ].join('\n');

        this.finalizeTurnRecord(turn, {
          reasoningText: result.reasoningText,
          contentText: readablePlan,
          structuredPayload: result.data as unknown as Record<string, unknown>,
          usage: result.usage,
          status: 'COMPLETED',
        });
      } else {
        // 三层兜底：降级为按参会角色确定性生成平行视角任务，绝不因弱模型格式崩溃卡死！
        const nonSynth = ctx.participants.filter(
          (p) => p.role.roleType !== 'synthesizer',
        );
        const fallbackPool = nonSynth.length >= 2 ? nonSynth : ctx.participants;
        blackboard.problemBrief = `围绕「${blackboard.userPrompt.slice(0, 80)}」启动默认平行视角协作（编排 JSON 校验已自动降级容错）。`;
        subtasksToCreate = fallbackPool.slice(0, 5).map((p) => ({
          title: `${p.role.name} · 专项分析`,
          description: `请从「${p.role.name}」的定位出发，围绕「${blackboard.userPrompt}」输出清晰、可落地的建议。`,
          assigneeRoleId: p.role.id,
        }));

        this.finalizeTurnRecord(turn, {
          reasoningText: result.reasoningText,
          contentText: `> 核心结论：已采用安全容错分工模式，将议题平行拆解给 ${subtasksToCreate.length} 位参会角色独立分析。\n\n（注：主持人原始输出未严格满足 JSON Schema：${result.validationError || '格式异常'}，系统已自动降级为平行分工。）`,
          usage: result.usage,
          status: 'COMPLETED',
        });
      }
    }

    if (ctrl.controller.signal.aborted) return;

    // 落库 subtasks 并广播到中栏动态任务板
    const db = getDb();
    const now = new Date().toISOString();
    const createdSubtasks: SubtaskDTO[] = [];

    for (let i = 0; i < subtasksToCreate.length; i += 1) {
      const st = subtasksToCreate[i];
      const stId = `sub_${ulid()}`;
      db.prepare(
        `INSERT INTO subtasks (
          id, run_id, title, description, assignee_role_id, depends_on_json,
          status, output_summary, output_turn_id, error_message, sort_order, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '[]', 'PENDING', NULL, NULL, NULL, ?, ?, ?)`,
      ).run(stId, runId, st.title, st.description, st.assigneeRoleId, i, now, now);

      const dto: SubtaskDTO = {
        id: stId,
        runId,
        title: st.title,
        description: st.description,
        assigneeRoleId: st.assigneeRoleId,
        assigneeRoleName: roleNameMap.get(st.assigneeRoleId),
        dependsOn: [],
        status: 'PENDING',
        outputSummary: null,
        outputTurnId: null,
        errorMessage: null,
        sortOrder: i,
        createdAt: now,
        updatedAt: now,
      };
      createdSubtasks.push(dto);

      roomEventBus.publish({
        type: 'board.task_updated',
        roomId,
        runId,
        subtask: dto,
        timestamp: now,
      });
    }

    this.saveBlackboard(runId, roomId, blackboard);

    // 若用户点击了立即收敛，直接进入 SYNTHESIZE
    if (ctrl.forceConverge) {
      await this.runSynthesizeStage(roomId, runId);
      return;
    }

    // 阶段 2：分工审批闸门（PLAN_REVIEW）
    if (ctx.room.config.requirePlanApproval) {
      this.updateRunStage(runId, roomId, 'PLAN_REVIEW', {
        message: '分工方案已就绪，请在中栏任务板审阅/微调后点击确认放行。',
      });
      this.setRoomStatus(roomId, 'awaiting_human');

      roomEventBus.publish({
        type: 'run.hitl_required',
        roomId,
        runId,
        reason: 'PLAN_REVIEW',
        stage: 'PLAN_REVIEW',
        message: '编排器已完成破题分工，您可增删任务或改派角色后启动并行盲发执行。',
        subtasks: createdSubtasks,
        timestamp: new Date().toISOString(),
      });
      // 暂停等待人工调用 approvePlanAndContinue
      this.clearControl(runId);
      return;
    }

    await this.runFromExecute(roomId, runId);
  }

  // ==================== 公开动作 2：人工审阅分工并放行 ====================

  approvePlanAndContinue(
    roomId: string,
    runId: string,
    input: ApprovePlanInput,
  ): { run: RunDTO; subtasks: SubtaskDTO[] } {
    const db = getDb();
    const run = this.getRun(runId);
    if (run.roomId !== roomId) {
      throw new Error('runId 与 roomId 不匹配');
    }
    if (run.stage !== 'PLAN_REVIEW') {
      throw new Error(`当前阶段为 ${run.stage}，仅在 PLAN_REVIEW 阶段可执行分工放行`);
    }

    const ctx = loadRoomContext(roomId);
    const roleNameMap = this.buildRoleNameMap(ctx);
    const validRoleIds = new Set(ctx.participants.map((p) => p.role.id));
    const now = new Date().toISOString();

    if (input.humanNote?.trim()) {
      run.blackboard.humanNotes.push(input.humanNote.trim());
      this.saveBlackboard(runId, roomId, run.blackboard);
    }

    if (input.subtasks && input.subtasks.length > 0) {
      const existing = this.listSubtasks(runId, roleNameMap);
      const keepIds = new Set<string>();

      for (let i = 0; i < input.subtasks.length; i += 1) {
        const patch = input.subtasks[i];
        const assigneeRoleId = validRoleIds.has(patch.assigneeRoleId)
          ? patch.assigneeRoleId
          : ctx.participants[0].role.id;
        const status: SubtaskStatus = patch.enabled === false ? 'SKIPPED' : 'PENDING';

        if (patch.id && existing.some((e) => e.id === patch.id)) {
          keepIds.add(patch.id);
          db.prepare(
            `UPDATE subtasks
             SET title = ?, description = ?, assignee_role_id = ?, depends_on_json = ?,
                 status = ?, sort_order = ?, updated_at = ?
             WHERE id = ? AND run_id = ?`,
          ).run(
            patch.title.trim(),
            patch.description.trim(),
            assigneeRoleId,
            JSON.stringify(patch.dependsOn ?? []),
            status,
            i,
            now,
            patch.id,
            runId,
          );
        } else {
          const newId = `sub_${ulid()}`;
          keepIds.add(newId);
          db.prepare(
            `INSERT INTO subtasks (
              id, run_id, title, description, assignee_role_id, depends_on_json,
              status, output_summary, output_turn_id, error_message, sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?, ?)`,
          ).run(
            newId,
            runId,
            patch.title.trim(),
            patch.description.trim(),
            assigneeRoleId,
            JSON.stringify(patch.dependsOn ?? []),
            status,
            i,
            now,
            now,
          );
        }
      }

      // 删除用户移除的子任务
      for (const old of existing) {
        if (!keepIds.has(old.id)) {
          db.prepare('DELETE FROM subtasks WHERE id = ?').run(old.id);
        }
      }
    }

    const updatedSubtasks = this.listSubtasks(runId, roleNameMap);
    for (const st of updatedSubtasks) {
      roomEventBus.publish({
        type: 'board.task_updated',
        roomId,
        runId,
        subtask: st,
        timestamp: now,
      });
    }

    this.setRoomStatus(roomId, 'running');
    const p = this.runFromExecute(roomId, runId).catch((err) => {
      this.handleFatalRunError(roomId, runId, err);
    });
    this.runPromises.set(runId, p);

    return { run: this.getRun(runId), subtasks: updatedSubtasks };
  }

  // ==================== 阶段 3~5：盲发并行执行 -> 红队挑刺 -> 终审编译 ====================

  private async runFromExecute(roomId: string, runId: string): Promise<void> {
    const ctrl = this.getControl(runId);
    const ctx = loadRoomContext(roomId);
    const roleNameMap = this.buildRoleNameMap(ctx);

    this.updateRunStage(runId, roomId, 'EXECUTE', {
      round: 1,
      message: '各角色已进入盲发并行执行阶段（彼此隔离初稿防锚定）…',
    });

    const pendingSubtasks = this.listSubtasks(runId, roleNameMap).filter(
      (st) => st.status === 'PENDING',
    );

    // 盲发并发执行：Promise.allSettled 确保单节点超时/失败绝不卡死全队
    await Promise.allSettled(
      pendingSubtasks.map((st) =>
        this.executeSingleSubtask(roomId, runId, st, ctx, ctrl.controller.signal),
      ),
    );

    if (ctrl.controller.signal.aborted) return;

    // 刷新黑板汇总 & 预算检查
    const afterExecRun = this.getRun(runId);
    if (this.checkBudgetExceeded(ctx, afterExecRun, roomId)) {
      await this.runSynthesizeStage(roomId, runId);
      return;
    }

    if (ctrl.forceConverge) {
      await this.runSynthesizeStage(roomId, runId);
      return;
    }

    // 阶段 4：红队挑刺 / 交叉评审（有界 maxDebateRounds）
    const maxRounds = Math.max(0, Math.min(3, ctx.room.config.maxDebateRounds ?? 1));
    if (maxRounds > 0) {
      await this.runCrossReviewStage(roomId, runId, ctx, maxRounds, ctrl);
    }

    if (ctrl.controller.signal.aborted) return;

    // 阶段 5：终审收敛 + 最终方案文档与通用执行提示词编译
    await this.runSynthesizeStage(roomId, runId);
  }

  private async executeSingleSubtask(
    roomId: string,
    runId: string,
    subtask: SubtaskDTO,
    ctx: LoadedRoomContext,
    signal: AbortSignal,
    overrideProviderId?: string,
  ): Promise<SubtaskDTO> {
    const roleNameMap = this.buildRoleNameMap(ctx);
    const participant =
      ctx.participants.find((p) => p.role.id === subtask.assigneeRoleId) ||
      ctx.participants[0];

    const provider = overrideProviderId
      ? resolveProviderById(overrideProviderId)
      : participant.provider;

    this.updateSubtaskStatus(
      roomId,
      subtask.id,
      { status: 'RUNNING', errorMessage: null },
      roleNameMap,
    );

    const currentRun = this.getRun(runId);
    const turn = this.createTurnRecord({
      roomId,
      runId,
      stage: 'EXECUTE',
      round: 1,
      senderType: 'role',
      role: participant.role,
      provider,
      status: 'STREAMING',
    });

    const messages = buildExecuteMessages({
      role: participant.role,
      subtask,
      project: ctx.project,
      blackboard: currentRun.blackboard,
    });

    let reasoningText = '';
    let contentText = '';
    let usage: UsageStats | null = null;

    try {
      for await (const chunk of streamTurn(
        {
          provider,
          messages,
          temperature: participant.role.paramOverrides.temperature,
          maxTokens: participant.role.paramOverrides.maxTokens ?? 1800,
          ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
          totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 180_000,
          demoContext: {
            stage: 'EXECUTE',
            roleType: participant.role.roleType,
            roleId: participant.role.id,
            roleName: participant.role.name,
            userPrompt: currentRun.blackboard.userPrompt,
            subtaskTitle: subtask.title,
            subtaskDescription: subtask.description,
            outputPreset: currentRun.blackboard.outputPreset,
          },
        },
        signal,
      )) {
        if (chunk.type === 'reasoning_delta') {
          reasoningText += chunk.text;
          roomEventBus.publish({
            type: 'turn.delta',
            roomId,
            runId,
            turnId: turn.id,
            roleId: participant.role.id,
            channel: 'reasoning',
            delta: chunk.text,
            timestamp: new Date().toISOString(),
          });
        } else if (chunk.type === 'text_delta') {
          contentText += chunk.text;
          roomEventBus.publish({
            type: 'turn.delta',
            roomId,
            runId,
            turnId: turn.id,
            roleId: participant.role.id,
            channel: 'content',
            delta: chunk.text,
            timestamp: new Date().toISOString(),
          });
        } else if (chunk.type === 'usage') {
          usage = chunk.usage;
        } else if (chunk.type === 'error') {
          throw new GatewayError(chunk.code, chunk.message, {
            retryable: chunk.retryable,
            status: chunk.status,
          });
        }
      }

      this.addRunUsage(runId, usage);
      const completedTurn = this.finalizeTurnRecord(turn, {
        reasoningText,
        contentText,
        usage,
        status: 'COMPLETED',
      });

      const { summary, keyPoints } = extractCoreSummary(contentText);
      const updatedSubtask = this.updateSubtaskStatus(
        roomId,
        subtask.id,
        {
          status: 'DONE',
          outputSummary: summary,
          outputTurnId: completedTurn.id,
          errorMessage: null,
        },
        roleNameMap,
      );

      // 将提炼后的摘要合并写回黑板（不覆写其他并行任务）
      const latestRun = this.getRun(runId);
      const bb = latestRun.blackboard;
      const idx = bb.taskSummaries.findIndex((t) => t.subtaskId === subtask.id);
      const summaryEntry = {
        subtaskId: subtask.id,
        title: subtask.title,
        roleId: participant.role.id,
        roleName: participant.role.name,
        status: 'DONE' as SubtaskStatus,
        summary,
        keyPoints,
        turnId: completedTurn.id,
        updatedAt: new Date().toISOString(),
      };
      if (idx >= 0) bb.taskSummaries[idx] = summaryEntry;
      else bb.taskSummaries.push(summaryEntry);
      this.saveBlackboard(runId, roomId, bb);

      return updatedSubtask;
    } catch (err) {
      const gErr =
        err instanceof GatewayError
          ? err
          : new GatewayError(
              signal.aborted ? 'ABORTED' : 'NETWORK_ERROR',
              sanitizeLogText(err instanceof Error ? err.message : String(err)),
            );

      const isAborted = gErr.code === 'ABORTED' || signal.aborted;
      const isTimeout = gErr.code === 'TIMEOUT';
      const nextSubStatus: SubtaskStatus = isAborted
        ? 'ABORTED'
        : isTimeout
          ? 'TIMED_OUT'
          : 'FAILED';

      this.finalizeTurnRecord(turn, {
        reasoningText,
        contentText,
        usage,
        status: isAborted ? 'ABORTED' : 'ERROR',
        errorMessage: gErr.message,
      });

      return this.updateSubtaskStatus(
        roomId,
        subtask.id,
        {
          status: nextSubStatus,
          outputTurnId: turn.id,
          errorMessage: gErr.message,
        },
        roleNameMap,
      );
    }
  }

  private async runCrossReviewStage(
    roomId: string,
    runId: string,
    ctx: LoadedRoomContext,
    maxRounds: number,
    ctrl: ActiveRunControl,
  ): Promise<void> {
    // 优先由红队批判者主导交叉评审；若无 critic，则挑选非终审的其他角色执行红队视角审查
    const critics = ctx.participants.filter((p) => p.role.roleType === 'critic');
    const reviewers =
      critics.length > 0
        ? critics
        : [
            ctx.participants.find((p) => p.role.id !== ctx.synthesizer.role.id) ||
              ctx.participants[0],
          ];

    for (let round = 1; round <= maxRounds; round += 1) {
      if (ctrl.controller.signal.aborted || ctrl.forceConverge) return;

      this.updateRunStage(runId, roomId, 'CROSS_REVIEW', {
        round,
        message: `第 ${round}/${maxRounds} 轮红队交叉挑刺进行中（严禁商业互吹）…`,
      });

      const currentRun = this.getRun(runId);
      if (currentRun.blackboard.taskSummaries.length === 0) {
        return;
      }

      let hasBlocker = false;
      let allApproved = true;

      for (const reviewer of reviewers) {
        if (ctrl.controller.signal.aborted || ctrl.forceConverge) return;

        const turn = this.createTurnRecord({
          roomId,
          runId,
          stage: 'CROSS_REVIEW',
          round,
          senderType: 'role',
          role: reviewer.role,
          provider: reviewer.provider,
          status: 'STREAMING',
        });

        const messages = buildCrossReviewMessages({
          role: reviewer.role,
          project: ctx.project,
          blackboard: this.getRun(runId).blackboard,
          round,
        });

        let reasoningText = '';
        let contentText = '';
        let usage: UsageStats | null = null;

        try {
          for await (const chunk of streamTurn(
            {
              provider: reviewer.provider,
              messages,
              temperature: reviewer.role.paramOverrides.temperature ?? 0.3,
              maxTokens: reviewer.role.paramOverrides.maxTokens ?? 1000,
              ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
              totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 120_000,
              demoContext: {
                stage: 'CROSS_REVIEW',
                roleType: reviewer.role.roleType,
                roleId: reviewer.role.id,
                roleName: reviewer.role.name,
                userPrompt: currentRun.blackboard.userPrompt,
                outputPreset: currentRun.blackboard.outputPreset,
              },
            },
            ctrl.controller.signal,
          )) {
            if (chunk.type === 'reasoning_delta') {
              reasoningText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: reviewer.role.id,
                channel: 'reasoning',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });
            } else if (chunk.type === 'text_delta') {
              contentText += chunk.text;
              roomEventBus.publish({
                type: 'turn.delta',
                roomId,
                runId,
                turnId: turn.id,
                roleId: reviewer.role.id,
                channel: 'content',
                delta: chunk.text,
                timestamp: new Date().toISOString(),
              });
            } else if (chunk.type === 'usage') {
              usage = chunk.usage;
            } else if (chunk.type === 'error') {
              throw new GatewayError(chunk.code, chunk.message);
            }
          }

          this.addRunUsage(runId, usage);
          const extracted = extractCritiquesFromText(
            contentText,
            reviewer.role.id,
            reviewer.role.name,
          );

          this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText,
            structuredPayload: {
              approvedWithoutIssues: extracted.approvedWithoutIssues,
              critiqueCount: extracted.critiques.length,
            },
            usage,
            status: 'COMPLETED',
          });

          if (!extracted.approvedWithoutIssues) {
            allApproved = false;
            const latestRun = this.getRun(runId);
            const bb = latestRun.blackboard;
            bb.critiques.push(...extracted.critiques);
            for (const rej of extracted.rejectedOptions) {
              bb.rejectedDecisions.push({
                topic: '红队评审否决',
                rejectedOption: rej.option,
                proposedBy: reviewer.role.name,
                rejectionReason: rej.reason,
                promoteToNegativeConstraint: true,
              });
            }
            this.saveBlackboard(runId, roomId, bb);
            if (extracted.critiques.some((c) => c.severity === 'blocker')) {
              hasBlocker = true;
            }
          }
        } catch (err) {
          const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
          this.finalizeTurnRecord(turn, {
            reasoningText,
            contentText,
            usage,
            status: ctrl.controller.signal.aborted ? 'ABORTED' : 'ERROR',
            errorMessage: msg,
          });
          if (ctrl.controller.signal.aborted) return;
        }
      }

      // 早停熔断：无阻塞级硬伤或评审直接通过时，立即短路进入终审，杜绝废话轮次
      if (allApproved || !hasBlocker) {
        return;
      }

      if (this.checkBudgetExceeded(ctx, this.getRun(runId), roomId)) {
        return;
      }
    }
  }

  private async runSynthesizeStage(roomId: string, runId: string): Promise<void> {
    const ctrl = this.getControl(runId);
    const ctx = loadRoomContext(roomId);
    const synthesizer = ctx.synthesizer;
    const roleNameMap = this.buildRoleNameMap(ctx);

    this.updateRunStage(runId, roomId, 'SYNTHESIZE', {
      message: '正在把大家的共识整理成最终方案文档与通用创作提示词…',
    });

    const currentRun = this.getRun(runId);
    const turn = this.createTurnRecord({
      roomId,
      runId,
      stage: 'SYNTHESIZE',
      round: currentRun.currentRound,
      senderType: 'role',
      role: synthesizer.role,
      provider: synthesizer.provider,
      status: 'STREAMING',
    });

    const messages = buildSynthesizeMessages({
      synthesizer: synthesizer.role,
      project: ctx.project,
      blackboard: currentRun.blackboard,
    });

    const structResult = await generateStructured(
      {
        provider: synthesizer.provider,
        messages,
        temperature: synthesizer.role.paramOverrides.temperature ?? 0.3,
        maxTokens: synthesizer.role.paramOverrides.maxTokens ?? 2600,
        ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
        totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 180_000,
        demoContext: {
          stage: 'SYNTHESIZE',
          roleType: synthesizer.role.roleType,
          roleId: synthesizer.role.id,
          roleName: synthesizer.role.name,
          userPrompt: currentRun.blackboard.userPrompt,
          outputPreset: currentRun.blackboard.outputPreset,
          expectsJson: true,
        },
      },
      LooseJsonObjectSchema,
      {
        signal: ctrl.controller.signal,
        onDelta: (channel, delta) => {
          roomEventBus.publish({
            type: 'turn.delta',
            roomId,
            runId,
            turnId: turn.id,
            roleId: synthesizer.role.id,
            channel,
            delta,
            timestamp: new Date().toISOString(),
          });
        },
      },
    );

    if (ctrl.controller.signal.aborted) return;

    this.addRunUsage(runId, structResult.usage);

    // 调用 @agent-bridge 的 Handoff Compiler 编译、校验、渲染、落库并按配置原子写入本地目录
    const db = getDb();
    const allSubtasks = this.listSubtasks(runId, roleNameMap);
    const allTurns = (
      db
        .prepare('SELECT * FROM turns WHERE run_id = ? ORDER BY created_at ASC')
        .all(runId) as DbRow[]
    ).map(mapTurnRow);

    const prevPackRow = db
      .prepare(
        'SELECT id FROM handoff_packs WHERE room_id = ? ORDER BY revision DESC LIMIT 1',
      )
      .get(roomId) as DbRow | undefined;

    const settings = getAppSettings();
    const compiled = await invokeHandoffCompiler({
      roomId,
      runId,
      projectId: ctx.room.projectId,
      roomTitle: ctx.room.title,
      presetType: currentRun.blackboard.outputPreset,
      blackboard: currentRun.blackboard,
      subtasks: allSubtasks,
      turns: allTurns,
      participants: ctx.participants.map((p) => ({
        roleId: p.role.id,
        roleName: p.role.name,
        roleType: p.role.roleType,
        modelName: p.provider.modelName,
      })),
      referenceDocs: mergeReferenceDocsWithAttachments(
        ctx.project?.referenceDocs,
        currentRun.blackboard.attachments,
      ),
      synthesizerDraft: structResult.ok ? structResult.data ?? null : null,
      synthesizerText: structResult.rawText,
      previousPackId: prevPackRow ? String(prevPackRow.id) : null,
      autoSyncWorkspace: settings.autoSyncToWorkspace,
    });

    // 在讨论流中展示干净自然的定稿提示（零官腔、零特定工具强绑定）
    const synthSummaryMd = [
      `大家的想法已经收拢定稿了——**「${compiled.pack.title}」(v${compiled.pack.revision})**，整理出 ${compiled.pack.payload.structure?.sections?.length ?? 0} 个核心章节和 ${compiled.pack.payload.style_and_guardrails?.negative_constraints?.length ?? 0} 条避坑红线，点开「方案文档」就能随时查阅、复制通用执行提示词或导出文件。`,
      compiled.workspacePath
        ? `已顺手同步一份到本地目录：\`${compiled.workspacePath}\``
        : '',
      compiled.warnings.length > 0
        ? `小提醒：${compiled.warnings.join('；')}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n');

    this.finalizeTurnRecord(turn, {
      reasoningText: structResult.reasoningText,
      contentText: synthSummaryMd,
      structuredPayload: structResult.data ?? null,
      usage: structResult.usage,
      status: 'COMPLETED',
    });

    roomEventBus.publish({
      type: 'handoff.published',
      roomId,
      runId,
      pack: compiled.pack,
      timestamp: new Date().toISOString(),
    });

    if (ctx.room.orchestrationMode === 'partner_roundtable') {
      this.resetAllActorsToIdle(
        roomId,
        runId,
        ctx,
        `方案 v${compiled.pack.revision} 已整理好，随时查看导出！`,
      );
    }

    this.updateRunStage(runId, roomId, 'FINALIZED', {
      finished: true,
      message: `团队已收敛定稿（v${compiled.pack.revision}），最终方案文档已就绪。`,
    });
    this.setRoomStatus(roomId, 'finalized');
    this.clearControl(runId);
  }

  private checkBudgetExceeded(
    ctx: LoadedRoomContext,
    run: RunDTO,
    roomId: string,
  ): boolean {
    const maxUsd = ctx.room.config.maxBudgetUsd ?? 1.5;
    const maxTokens = ctx.room.config.maxTotalTokens ?? 80_000;
    if (
      (maxUsd > 0 && run.totalCostUsd >= maxUsd) ||
      (maxTokens > 0 && run.totalTokens >= maxTokens)
    ) {
      roomEventBus.publish({
        type: 'run.hitl_required',
        roomId,
        runId: run.id,
        reason: 'BUDGET_WARNING',
        stage: run.stage,
        message: '已触发本场 Token/预算熔断上限，系统自动跳过多余辩论并直接进入终审收敛。',
        budget: {
          totalTokens: run.totalTokens,
          totalCostUsd: run.totalCostUsd,
          maxBudgetUsd: maxUsd,
          maxTotalTokens: maxTokens,
        },
        timestamp: new Date().toISOString(),
      });
      return true;
    }
    return false;
  }

  // ==================== 公开动作 3：急停 / 立即收敛 / 单节点重试 ====================

  abortRun(roomId: string, runId: string): RunDTO {
    const run = this.getRun(runId);
    if (run.roomId !== roomId) {
      throw new Error('runId 与 roomId 不匹配');
    }

    const ctrl = this.activeControls.get(runId);
    if (ctrl) {
      ctrl.controller.abort();
    }

    const ctx = loadRoomContext(roomId);
    const roleNameMap = this.buildRoleNameMap(ctx);
    const subtasks = this.listSubtasks(runId, roleNameMap);
    for (const st of subtasks) {
      if (st.status === 'PENDING' || st.status === 'RUNNING') {
        this.updateSubtaskStatus(
          roomId,
          st.id,
          { status: 'ABORTED', errorMessage: '已由用户手动急停' },
          roleNameMap,
        );
      }
    }

    const updated = this.updateRunStage(runId, roomId, 'ABORTED', {
      finished: true,
      errorMessage: '用户手动急停当前协作',
      message: '已急停所有在途模型请求，已完成成果保留在黑板中。',
    });
    if (ctx.room.orchestrationMode === 'partner_roundtable') {
      this.resetAllActorsToIdle(roomId, runId, ctx);
    }
    this.setRoomStatus(roomId, 'idle');
    this.clearControl(runId);
    return updated;
  }

  forceConverge(roomId: string, runId: string): RunDTO {
    const run = this.getRun(runId);
    if (run.roomId !== roomId) {
      throw new Error('runId 与 roomId 不匹配');
    }
    if (run.stage === 'FINALIZED') {
      return run;
    }

    const existingCtrl = this.activeControls.get(runId);
    if (existingCtrl && run.stage !== 'PLAN_REVIEW') {
      existingCtrl.forceConverge = true;
      // 若正在评审或执行末尾，标记尽快收敛；如当前仍在跑则让本步自然落盘后立即收敛
      return run;
    }

    // 若处于 PLAN_REVIEW / 圆桌轮间暂停 / ABORTED / FAILED，直接基于当前黑板异步触发终审编译
    this.setRoomStatus(roomId, 'running');
    const p = this.runSynthesizeStage(roomId, runId).catch((err) => {
      this.handleFatalRunError(roomId, runId, err);
    });
    this.runPromises.set(runId, p);
    return this.getRun(runId);
  }

  async retrySubtask(
    roomId: string,
    runId: string,
    subtaskId: string,
    overrideProviderId?: string,
  ): Promise<SubtaskDTO> {
    const run = this.getRun(runId);
    if (run.roomId !== roomId) {
      throw new Error('runId 与 roomId 不匹配');
    }
    const ctx = loadRoomContext(roomId);
    const roleNameMap = this.buildRoleNameMap(ctx);
    const subtask = this.listSubtasks(runId, roleNameMap).find(
      (s) => s.id === subtaskId,
    );
    if (!subtask) {
      throw new Error(`子任务不存在 (subtaskId=${subtaskId})`);
    }

    const retryController = new AbortController();
    return this.executeSingleSubtask(
      roomId,
      runId,
      subtask,
      ctx,
      retryController.signal,
      overrideProviderId,
    );
  }

  // ==================== V4 公开动作：全模式自定义任务派发 / 合入白板 / Reaction 互动 ====================

  /**
   * 同步刷新最新 Run 黑板中某位小人的展示模型名（配合模型热切换接口）。
   */
  syncParticipantModelOnBoard(
    roomId: string,
    roleId: string,
    newModelName: string,
  ): void {
    const db = getDb();
    const latestRunRow = db
      .prepare('SELECT id FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    if (!latestRunRow) return;
    const run = this.getRun(String(latestRunRow.id));
    const actors = run.blackboard.officeActors;
    if (!actors || actors.length === 0) return;
    const target = actors.find((a) => a.roleId === roleId);
    if (!target) return;
    this.emitOfficeActor(roomId, run.id, {
      ...target,
      modelName: newModelName,
    });
  }

  /**
   * 中途增减参会小人时，同步刷新最新 Run 黑板中的 officeActors 列表，让 3D 办公室实时平滑入座/离场。
   */
  syncRoomParticipantsOnBoard(roomId: string): void {
    const db = getDb();
    const latestRunRow = db
      .prepare('SELECT id FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    if (!latestRunRow) return;

    const run = this.getRun(String(latestRunRow.id));
    const ctx = loadRoomContext(roomId);
    const now = new Date().toISOString();
    const prevActors = new Map(
      (run.blackboard.officeActors ?? []).map((actor) => [actor.roleId, actor]),
    );

    const nextActors: OfficeActorState[] = ctx.participants.map((p) => {
      const prev = prevActors.get(p.role.id);
      if (prev) {
        return {
          ...prev,
          roleName: p.role.name,
          modelName: p.provider.modelName,
          updatedAt: now,
        };
      }
      return {
        roleId: p.role.id,
        roleName: p.role.name,
        modelName: p.provider.modelName,
        activity: 'idle',
        zone: 'seat',
        updatedAt: now,
      };
    });

    const bb: BlackboardState = {
      ...run.blackboard,
      officeActors: nextActors,
      updatedAt: now,
    };
    this.saveBlackboard(run.id, roomId, bb);
  }

  /**
   * 获取房间最新 Run；若空讨论室尚无 Run，自动创建一条承载白板/专项任务的轻量 Run。
   */
  private getOrCreateLatestRun(roomId: string, seedTitle?: string): RunDTO {
    const db = getDb();
    const existingRow = db
      .prepare('SELECT * FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    if (existingRow) {
      return mapRunRow(existingRow);
    }

    const ctx = loadRoomContext(roomId);
    const now = new Date().toISOString();
    const runId = `run_${ulid()}`;
    const preset =
      ctx.room.config.outputPreset || ctx.project?.outputPreset || 'generic_brief';
    const blackboard = createEmptyBlackboard(seedTitle || ctx.room.title, preset);
    blackboard.problemBrief = seedTitle || ctx.room.title;
    blackboard.officeActors = ctx.participants.map((p) => ({
      roleId: p.role.id,
      roleName: p.role.name,
      modelName: p.provider.modelName,
      activity: 'idle',
      zone: 'seat',
      updatedAt: now,
    }));

    const stage: RunStage =
      ctx.room.orchestrationMode === 'partner_roundtable'
        ? 'ROUNDTABLE_DEBATE'
        : 'EXECUTE';

    db.prepare(
      `INSERT INTO runs (
        id, room_id, trigger_turn_id, stage, current_round, revision,
        blackboard_json, total_tokens, total_cost_usd, error_message, started_at, finished_at
      ) VALUES (?, ?, NULL, ?, 1, 1, ?, 0, 0, NULL, ?, NULL)`,
    ).run(runId, roomId, stage, JSON.stringify(blackboard), now);

    return this.getRun(runId);
  }

  /**
   * V4 核心玩法：一键派小人（或全员共议）执行自定义专项任务，立即返回 RUNNING 态任务并在后台流式驱动 3D 办公室动画。
   */
  dispatchCustomTask(
    roomId: string,
    taskId: string,
    input?: DispatchRoomTaskInput,
  ): RoomTaskDTO {
    const db = getDb();
    const existing = getRoomTaskById(roomId, taskId);
    if (!existing) {
      throw new Error(`自定义任务不存在 (taskId=${taskId})`);
    }

    const now = new Date().toISOString();
    const nextAssigneeId =
      input && input.assigneeRoleId !== undefined
        ? input.assigneeRoleId
        : existing.assigneeRoleId;
    const nextOverrideProviderId =
      input && input.overrideProviderId !== undefined
        ? input.overrideProviderId
        : existing.overrideProviderId;

    if (nextOverrideProviderId) {
      const provExists = db
        .prepare('SELECT id FROM model_providers WHERE id = ?')
        .get(nextOverrideProviderId);
      if (!provExists) {
        throw new Error(`指定的临时模型不存在 (providerId=${nextOverrideProviderId})`);
      }
    }

    const activeRun = this.getOrCreateLatestRun(roomId, existing.title);

    db.prepare(
      `UPDATE room_tasks
       SET assignee_role_id = ?, override_provider_id = ?, run_id = ?,
           status = 'RUNNING', updated_at = ?
       WHERE id = ? AND room_id = ?`,
    ).run(nextAssigneeId, nextOverrideProviderId, activeRun.id, now, taskId, roomId);

    const runningTask = getRoomTaskById(roomId, taskId)!;
    roomEventBus.publish({
      type: 'task.updated',
      roomId,
      runId: activeRun.id,
      task: runningTask,
      timestamp: now,
    });

    const p = this.runCustomTaskExecution(roomId, activeRun.id, runningTask).catch(
      (err) => {
        const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
        const failNow = new Date().toISOString();
        getDb()
          .prepare(
            `UPDATE room_tasks SET status = 'FAILED', output_summary = ?, updated_at = ? WHERE id = ?`,
          )
          .run(`执行失败：${msg}`, failNow, taskId);
        const failedTask = getRoomTaskById(roomId, taskId);
        if (failedTask) {
          roomEventBus.publish({
            type: 'task.updated',
            roomId,
            runId: activeRun.id,
            task: failedTask,
            timestamp: failNow,
          });
        }
      },
    );
    this.taskPromises.set(taskId, p);
    return runningTask;
  }

  private async runCustomTaskExecution(
    roomId: string,
    runId: string,
    task: RoomTaskDTO,
  ): Promise<void> {
    const ctx = loadRoomContext(roomId);
    const db = getDb();
    const preset =
      ctx.room.config.outputPreset || ctx.project?.outputPreset || 'generic_brief';

    // 确定执行者列表：单人指派 vs 全体共议（前 2~3 位活跃合伙人快速接力）
    let executors: LoadedParticipant[] = [];
    const isGroupConsensus = !task.assigneeRoleId;

    if (task.assigneeRoleId) {
      const found = ctx.participants.find((p) => p.role.id === task.assigneeRoleId);
      if (found) {
        executors = [found];
      } else {
        const rRow = db
          .prepare('SELECT * FROM roles WHERE id = ?')
          .get(task.assigneeRoleId) as DbRow | undefined;
        if (rRow) {
          const role = mapRoleRow(rRow);
          const provider = resolveEffectiveProviderForParticipant(
            role,
            task.overrideProviderId,
          );
          executors = [
            {
              participant: {
                id: `adhoc_${role.id}`,
                roomId,
                roleId: role.id,
                overrideProviderId: task.overrideProviderId,
                isActive: true,
                joinOrder: 99,
              },
              role,
              provider,
            },
          ];
        } else {
          executors = [ctx.participants[0]];
        }
      }
    } else {
      executors = ctx.participants.slice(0, Math.min(ctx.participants.length, 3));
    }

    const priorConsensusNotes: Array<{ roleName: string; summary: string }> = [];
    let lastTurnId: string | null = null;
    const shortTitle = task.title.slice(0, 26);

    for (let i = 0; i < executors.length; i += 1) {
      const exec = executors[i];
      const effectiveProvider = task.overrideProviderId
        ? resolveProviderById(task.overrideProviderId)
        : exec.provider;
      const runNow = this.getRun(runId);

      // 1. 驱动 3D 小人进入思考状态
      this.emitOfficeActor(roomId, runId, {
        roleId: exec.role.id,
        roleName: exec.role.name,
        modelName: effectiveProvider.modelName,
        activity: 'thinking',
        zone: 'seat',
        stance: 'propose',
        speechBubble: `接到董事长任务：${shortTitle}`,
      });

      const turn = this.createTurnRecord({
        roomId,
        runId,
        stage:
          ctx.room.orchestrationMode === 'partner_roundtable'
            ? 'ROUNDTABLE_DEBATE'
            : 'EXECUTE',
        round: runNow.currentRound,
        senderType: 'role',
        role: exec.role,
        provider: effectiveProvider,
        status: 'STREAMING',
      });

      const messages = buildCustomTaskMessages({
        role: exec.role,
        task,
        project: ctx.project,
        preset,
        blackboard: runNow.blackboard,
        priorConsensusNotes,
      });

      let reasoningText = '';
      let contentText = '';
      let usage: UsageStats | null = null;
      let movedToWhiteboard = false;
      const controller = new AbortController();

      try {
        for await (const chunk of streamTurn(
          {
            provider: effectiveProvider,
            messages,
            temperature: exec.role.paramOverrides.temperature ?? 0.55,
            maxTokens: exec.role.paramOverrides.maxTokens ?? 1600,
            ttftTimeoutMs: ctx.room.config.ttftTimeoutMs ?? 60_000,
            totalTimeoutMs: ctx.room.config.turnTimeoutMs ?? 150_000,
            demoContext: {
              stage: 'EXECUTE',
              roleType: exec.role.roleType,
              roleId: exec.role.id,
              roleName: exec.role.name,
              userPrompt: runNow.blackboard.userPrompt || task.title,
              outputPreset: preset,
              speakerIndex: i,
              isCustomTaskDispatch: true,
              customTaskTitle: task.title,
              customTaskDescription: task.description,
              customTaskPriority: task.priority,
              isGroupConsensusTask: isGroupConsensus,
              recentPeerUtterances: priorConsensusNotes.map((n, idx) => ({
                roleId: executors[idx]?.role.id || '',
                roleName: n.roleName,
                speechBubble: n.summary,
              })),
            },
          },
          controller.signal,
        )) {
          if (chunk.type === 'reasoning_delta') {
            reasoningText += chunk.text;
            roomEventBus.publish({
              type: 'turn.delta',
              roomId,
              runId,
              turnId: turn.id,
              roleId: exec.role.id,
              channel: 'reasoning',
              delta: chunk.text,
              timestamp: new Date().toISOString(),
            });
          } else if (chunk.type === 'text_delta') {
            contentText += chunk.text;
            roomEventBus.publish({
              type: 'turn.delta',
              roomId,
              runId,
              turnId: turn.id,
              roleId: exec.role.id,
              channel: 'content',
              delta: chunk.text,
              timestamp: new Date().toISOString(),
            });

            if (!movedToWhiteboard && contentText.length >= 20) {
              movedToWhiteboard = true;
              this.emitOfficeActor(roomId, runId, {
                roleId: exec.role.id,
                roleName: exec.role.name,
                modelName: effectiveProvider.modelName,
                activity: 'presenting',
                zone: 'whiteboard',
                stance: isGroupConsensus && i > 0 ? 'build_on' : 'propose',
                speechBubble: `正在向白板呈报专项任务：${shortTitle}`,
              });
            }
          } else if (chunk.type === 'usage') {
            usage = chunk.usage;
          } else if (chunk.type === 'error') {
            throw new GatewayError(chunk.code, chunk.message, {
              retryable: chunk.retryable,
              status: chunk.status,
            });
          }
        }

        this.addRunUsage(runId, usage);
        const { summary } = extractCoreSummary(contentText);
        const bubble = summary.slice(0, 44) || `已完成专项任务：${shortTitle}`;

        this.finalizeTurnRecord(turn, {
          reasoningText,
          contentText,
          structuredPayload: {
            stance: isGroupConsensus && i > 0 ? 'build_on' : 'propose',
            speechBubble: bubble,
            proposalDelta: summary,
            customTaskId: task.id,
            customTaskTitle: task.title,
            priority: task.priority,
          },
          usage,
          status: 'COMPLETED',
        });

        priorConsensusNotes.push({ roleName: exec.role.name, summary });
        lastTurnId = turn.id;

        // 小人归座
        this.emitOfficeActor(roomId, runId, {
          roleId: exec.role.id,
          roleName: exec.role.name,
          modelName: effectiveProvider.modelName,
          activity: 'idle',
          zone: 'seat',
          speechBubble: `专项任务「${shortTitle}」已完成！`,
        });
      } catch (err) {
        const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
        this.finalizeTurnRecord(turn, {
          reasoningText,
          contentText,
          usage,
          status: 'ERROR',
          errorMessage: msg,
        });
        this.emitOfficeActor(roomId, runId, {
          roleId: exec.role.id,
          roleName: exec.role.name,
          modelName: effectiveProvider.modelName,
          activity: 'idle',
          zone: 'seat',
          speechBubble: '专项任务执行遇到异常',
        });
        throw err;
      }
    }

    const combinedSummary = isGroupConsensus
      ? priorConsensusNotes
          .map((n) => `【${n.roleName.split(/[·\s]/)[0]}】${n.summary}`)
          .join('；')
          .slice(0, 520)
      : (priorConsensusNotes[0]?.summary ?? '专项任务已完成');

    const doneNow = new Date().toISOString();
    db.prepare(
      `UPDATE room_tasks
       SET status = 'DONE', output_summary = ?, output_turn_id = ?, run_id = ?, updated_at = ?
       WHERE id = ? AND room_id = ?`,
    ).run(combinedSummary, lastTurnId, runId, doneNow, task.id, roomId);

    const updatedTask = getRoomTaskById(roomId, task.id)!;
    roomEventBus.publish({
      type: 'task.updated',
      roomId,
      runId,
      task: updatedTask,
      timestamp: doneNow,
    });
    this.taskPromises.delete(task.id);
  }

  /**
   * V4 核心玩法：将已完成的专项任务成果一键合入最新 Run 黑板并升版中央白板 Proposal v(N+1)。
   */
  mergeCustomTaskToBoard(
    roomId: string,
    taskId: string,
  ): { task: RoomTaskDTO; proposal: ProposalVersion } {
    const db = getDb();
    const task = getRoomTaskById(roomId, taskId);
    if (!task) {
      throw new Error(`自定义任务不存在 (taskId=${taskId})`);
    }
    if (task.status !== 'DONE') {
      throw new Error('仅已完成的自定义任务可合入中央白板共识，请先派小人执行完成');
    }

    const ctx = loadRoomContext(roomId);
    const run = this.getOrCreateLatestRun(roomId, task.title);
    const bb = run.blackboard;
    const now = new Date().toISOString();

    const assigneeName = task.assigneeRoleName || '全体合伙人共议';
    const turnRow = task.outputTurnId
      ? (db.prepare('SELECT content_text FROM turns WHERE id = ?').get(task.outputTurnId) as
          | DbRow
          | undefined)
      : undefined;
    const detailMd = turnRow
      ? String(turnRow.content_text ?? '').trim()
      : task.outputSummary || '';

    // 写入 completedCustomTasks（同 taskId 幂等覆写）
    const existingList = bb.completedCustomTasks ? [...bb.completedCustomTasks] : [];
    const entry = {
      taskId: task.id,
      title: task.title,
      assigneeRoleName: assigneeName,
      summary: task.outputSummary || detailMd.slice(0, 220),
      mergedAt: now,
    };
    const idx = existingList.findIndex((item) => item.taskId === task.id);
    if (idx >= 0) existingList[idx] = entry;
    else existingList.push(entry);
    bb.completedCustomTasks = existingList;

    // 驱动执笔小人走近白板写入新版本
    const scribe =
      ctx.participants.find((p) => p.role.id === task.assigneeRoleId) ||
      ctx.participants[0];
    this.emitOfficeActor(roomId, run.id, {
      roleId: scribe.role.id,
      roleName: scribe.role.name,
      modelName: scribe.provider.modelName,
      activity: 'writing_board',
      zone: 'whiteboard',
      speechBubble: `正在将专项任务「${task.title.slice(0, 18)}」合入中央白板…`,
    });

    const prevProposal = bb.proposalVersions?.at(-1) ?? null;
    const nextVersion = (prevProposal?.version ?? 0) + 1;
    const baseContent = prevProposal
      ? prevProposal.contentMd
      : `# ${ctx.room.title} · 联合方案白板 (v${nextVersion})\n\n> 核心议题：${bb.userPrompt || ctx.room.title}`;

    const mergedSection = [
      `## 专项深化增补：[${task.priority}] ${task.title}（${assigneeName}）`,
      detailMd || task.outputSummary || '（已完成专项深化）',
    ].join('\n\n');

    const contributors = Array.from(
      new Set([...(prevProposal?.contributors ?? []), assigneeName]),
    );

    const nextProposal: ProposalVersion = {
      version: nextVersion,
      round: run.currentRound,
      title: `${ctx.room.title} · 方案白板 v${nextVersion}`,
      summary: `已将董事长专项任务 [${task.priority}]「${task.title}」成果（${assigneeName}）正式合入中央白板共识。`,
      contentMd: `${baseContent}\n\n---\n\n${mergedSection}`,
      changelog: [
        `合入董事长自定义专项任务 [${task.priority}]「${task.title}」（负责：${assigneeName}）`,
        ...(task.outputSummary ? [`核心增量：${task.outputSummary.slice(0, 160)}`] : []),
      ],
      contributors,
      createdAt: now,
    };

    // 持久化黑板、广播白板升版事件
    bb.proposalVersions = [...(bb.proposalVersions ?? []), nextProposal];
    this.saveBlackboard(run.id, roomId, bb);
    roomEventBus.publish({
      type: 'proposal.version_updated',
      roomId,
      runId: run.id,
      proposal: nextProposal,
      timestamp: now,
    });

    db.prepare(
      `UPDATE room_tasks SET merged_to_board = 1, run_id = ?, updated_at = ? WHERE id = ? AND room_id = ?`,
    ).run(run.id, now, task.id, roomId);

    const updatedTask = getRoomTaskById(roomId, task.id)!;
    roomEventBus.publish({
      type: 'task.updated',
      roomId,
      runId: run.id,
      task: updatedTask,
      timestamp: now,
    });

    this.emitOfficeActor(roomId, run.id, {
      roleId: scribe.role.id,
      roleName: scribe.role.name,
      modelName: scribe.provider.modelName,
      activity: 'idle',
      zone: 'seat',
      speechBubble: `已升版至中央白板 v${nextVersion}！`,
    });

    return { task: updatedTask, proposal: nextProposal };
  }

  /**
   * V4 董事长互动 Reaction 信号引擎：落库、广播粒子互动、注入语义信号到黑板并触发小人即时动作反馈。
   */
  recordReaction(roomId: string, input: CreateReactionInput): RoomReactionDTO {
    const db = getDb();
    const roomExists = db.prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
    if (!roomExists) {
      throw new Error(`讨论室不存在 (roomId=${roomId})`);
    }

    const normalizedKind: ReactionKind =
      input.kind === 'clap'
        ? 'applause'
        : input.kind === 'alert'
          ? 'doubt'
          : input.kind;
    const meta = REACTION_META[normalizedKind];
    const now = new Date().toISOString();
    const id = `react_${ulid()}`;

    const latestRunRow = db
      .prepare('SELECT id FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    const latestRunId = latestRunRow ? String(latestRunRow.id) : null;

    let targetRoleName: string | null = null;
    if (input.targetRoleId) {
      const rRow = db
        .prepare('SELECT name FROM roles WHERE id = ?')
        .get(input.targetRoleId) as DbRow | undefined;
      targetRoleName = rRow ? String(rRow.name) : null;
    }

    const cleanNote = input.note?.trim() || null;

    db.prepare(
      `INSERT INTO room_reactions (
        id, room_id, run_id, kind, emoji, label,
        target_role_id, target_turn_id, note, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      roomId,
      latestRunId,
      normalizedKind,
      meta.emoji,
      meta.label,
      input.targetRoleId ?? null,
      input.targetTurnId ?? null,
      cleanNote,
      now,
    );

    const reaction: RoomReactionDTO = {
      id,
      roomId,
      runId: latestRunId,
      kind: normalizedKind,
      emoji: meta.emoji,
      label: meta.label,
      targetRoleId: input.targetRoleId ?? null,
      targetRoleName,
      targetTurnId: input.targetTurnId ?? null,
      note: cleanNote,
      createdAt: now,
    };

    roomEventBus.publish({
      type: 'office.reaction',
      roomId,
      runId: latestRunId ?? undefined,
      reaction,
      timestamp: now,
    });

    // 若存在活跃/最近 Run，同步更新黑板信号与 3D 小人即时互动反馈
    if (latestRunId) {
      const run = this.getRun(latestRunId);
      const bb = run.blackboard;
      bb.reactions = [...(bb.reactions ?? []).slice(-29), reaction];

      if (meta.turnsIntoSignal || cleanNote) {
        const signalText = formatReactionSignalText(reaction);
        bb.humanSignals = [...(bb.humanSignals ?? []).slice(-19), signalText];
      }
      this.saveBlackboard(latestRunId, roomId, bb);

      // 触发被点名小人的即时互动动作（咖啡角邀请会呼应两位伙伴短暂进入 huddle！）
      const ctx = loadRoomContext(roomId);
      if (input.targetRoleId) {
        const targetP = ctx.participants.find((p) => p.role.id === input.targetRoleId);
        if (targetP) {
          if (normalizedKind === 'coffee') {
            const buddy = ctx.participants.find((p) => p.role.id !== targetP.role.id);
            this.emitOfficeActor(roomId, latestRunId, {
              roleId: targetP.role.id,
              roleName: targetP.role.name,
              modelName: targetP.provider.modelName,
              activity: 'coordinating',
              zone: 'huddle',
              stance: 'coordinate',
              targetRoleId: buddy?.role.id,
              targetRoleName: buddy?.role.name,
              speechBubble: cleanNote
                ? `☕ 咖啡角深聊：${cleanNote.slice(0, 26)}`
                : '☕ 收到董事长邀请，去咖啡角碰一下细节！',
            });
            if (buddy) {
              this.emitOfficeActor(roomId, latestRunId, {
                roleId: buddy.role.id,
                roleName: buddy.role.name,
                modelName: buddy.provider.modelName,
                activity: 'responding',
                zone: 'huddle',
                targetRoleId: targetP.role.id,
                targetRoleName: targetP.role.name,
                speechBubble: '☕ 来啦，一起深挖一下！',
              });
            }
          } else {
            this.emitOfficeActor(roomId, latestRunId, {
              roleId: targetP.role.id,
              roleName: targetP.role.name,
              modelName: targetP.provider.modelName,
              activity: 'responding',
              zone: 'seat',
              speechBubble: `${meta.emoji} 收到董事长「${meta.label}」${cleanNote ? `：${cleanNote.slice(0, 24)}` : '！'}`,
            });
          }
        }
      } else if (
        (normalizedKind === 'applause' || normalizedKind === 'fire') &&
        ctx.participants.length > 0
      ) {
        const lead = ctx.participants[0];
        this.emitOfficeActor(roomId, latestRunId, {
          roleId: lead.role.id,
          roleName: lead.role.name,
          modelName: lead.provider.modelName,
          activity: 'responding',
          zone: 'seat',
          speechBubble: `${meta.emoji} 收到董事长鼓励，全员继续冲刺！`,
        });
      }
    }

    return reaction;
  }

  private handleFatalRunError(roomId: string, runId: string, err: unknown): void {
    const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
    const current = this.getRun(runId);
    if (current.stage === 'ABORTED') return;

    roomEventBus.publish({
      type: 'run.error',
      roomId,
      runId,
      code: err instanceof GatewayError ? err.code : 'ORCHESTRATOR_ERROR',
      message: msg,
      recoverable: true,
      timestamp: new Date().toISOString(),
    });

    this.updateRunStage(runId, roomId, 'FAILED', {
      finished: true,
      errorMessage: msg,
      message: `编排流程中断：${msg}`,
    });
    this.setRoomStatus(roomId, 'idle');
    this.clearControl(runId);
  }
}

export const councilEngine = new CouncilEngine();

function formatReactionSignalText(reaction: RoomReactionDTO): string {
  const meta = REACTION_META[reaction.kind];
  const targetPart = reaction.targetRoleName
    ? `（针对 ${reaction.targetRoleName}）`
    : '';
  const notePart = reaction.note ? `：${reaction.note}` : '';
  return `${meta.emoji} ${meta.signalPrefix}${targetPart}${notePart}`;
}

function normalizeIncomingAttachments(
  attachments?: RoomAttachmentInput[],
): RoomAttachmentInput[] {
  if (!attachments || attachments.length === 0) return [];
  return attachments
    .filter((att) => Boolean(att && att.name?.trim()))
    .slice(0, 5)
    .map((att) => ({
      name: att.name.trim().slice(0, 120),
      content: String(att.content ?? '').slice(0, 15_000),
    }));
}

function mergeRoomAttachments(
  existing: RoomAttachmentInput[] | undefined,
  incoming: RoomAttachmentInput[],
): RoomAttachmentInput[] {
  const merged = new Map<string, RoomAttachmentInput>();
  for (const att of existing ?? []) {
    if (att && att.name?.trim()) {
      merged.set(att.name.trim(), {
        name: att.name.trim(),
        content: String(att.content ?? ''),
      });
    }
  }
  for (const att of incoming) {
    merged.delete(att.name);
    merged.set(att.name, att);
  }
  return Array.from(merged.values()).slice(-8);
}
