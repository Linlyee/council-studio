import { Hono } from 'hono';
import { ulid } from 'ulid';
import { z } from 'zod';
import type { RoomParticipantDTO, RoomSseEvent } from '../../../shared/types';
import {
  SEED_DEMO_PROVIDER_ID,
  createDefaultRoomConfig,
  getAppSettings,
  getDb,
  mapParticipantRow,
  mapProjectRow,
  mapProviderRow,
  mapRoleRow,
  mapRoomRow,
  mapRunRow,
} from '../db';
import type { DbRow } from '../db';
import {
  councilEngine,
  getEnrichedParticipant,
  getRoomDetail,
  getRoomTaskById,
  listRoomReactions,
  listRoomTasks,
} from '../orchestrator/councilEngine';
import { roomEventBus } from '../orchestrator/eventBus';

const PresetTypeSchema = z.enum([
  'generic_brief',
  'article_longform',
  'short_video_script',
  'xiaohongshu_note',
  'product_prd',
]);

const RoomConfigPatchSchema = z
  .object({
    maxDebateRounds: z.number().int().min(0).max(3).optional(),
    maxBudgetUsd: z.number().min(0.05).max(100).optional(),
    maxTotalTokens: z.number().int().min(2000).max(2000000).optional(),
    requirePlanApproval: z.boolean().optional(),
    outputPreset: PresetTypeSchema.optional(),
    roundtableRounds: z.number().int().min(1).max(3).optional(),
    pauseBetweenRounds: z.boolean().optional(),
    ttftTimeoutMs: z.number().int().min(5000).max(180000).optional(),
    turnTimeoutMs: z.number().int().min(10000).max(600000).optional(),
  })
  .optional();

const OrchestrationModeSchema = z.enum([
  'partner_roundtable',
  'delegated_council',
  'parallel_brainstorm',
]);

const CustomTaskPrioritySchema = z.enum(['P0', 'P1', 'P2']);
const CustomTaskOriginSchema = z.enum(['human_custom', 'from_message', 'ai_planned']);
const CustomTaskStatusSchema = z.enum(['TODO', 'RUNNING', 'DONE', 'FAILED']);

const CreateRoomTaskSchema = z.object({
  title: z.string().trim().min(1, '任务标题不能为空').max(120),
  description: z.string().trim().max(2000).optional(),
  priority: CustomTaskPrioritySchema.optional(),
  origin: CustomTaskOriginSchema.optional(),
  assigneeRoleId: z.string().min(1).nullable().optional(),
  overrideProviderId: z.string().min(1).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

const UpdateRoomTaskSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(2000).optional(),
  priority: CustomTaskPrioritySchema.optional(),
  status: CustomTaskStatusSchema.optional(),
  assigneeRoleId: z.string().min(1).nullable().optional(),
  overrideProviderId: z.string().min(1).nullable().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});

const DispatchRoomTaskSchema = z
  .object({
    assigneeRoleId: z.string().min(1).nullable().optional(),
    overrideProviderId: z.string().min(1).nullable().optional(),
  })
  .optional();

const UpdateParticipantModelSchema = z.object({
  overrideProviderId: z.string().min(1).nullable(),
});

const RoomAttachmentSchema = z.object({
  name: z.string().trim().min(1, '附件文件名不能为空').max(120),
  content: z.string().max(15000, '单个附件正文不能超过 15000 字'),
});

const CreateReactionSchema = z.object({
  kind: z.preprocess(
    (val) => {
      if (val === 'clap') return 'applause';
      if (val === 'alert') return 'doubt';
      return val;
    },
    z.enum(['fire', 'adopt', 'doubt', 'coffee', 'focus', 'applause']),
  ),
  targetRoleId: z.string().min(1).nullable().optional(),
  targetTurnId: z.string().min(1).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
});

const CreateRoomSchema = z.object({
  projectId: z.string().nullable().optional(),
  title: z.string().trim().max(120).optional(),
  orchestrationMode: OrchestrationModeSchema.optional(),
  roleIds: z
    .array(z.string().min(1))
    .min(1, '请至少选择 1 位参会角色')
    .max(16, '单房间最多支持 16 位参会角色'),
  moderatorRoleId: z.string().nullable().optional(),
  synthesizerRoleId: z.string().nullable().optional(),
  participantOverrides: z.record(z.string(), z.string().nullable()).optional(),
  config: RoomConfigPatchSchema,
  initialPrompt: z.string().trim().max(8000).optional(),
  initialTasks: z.array(CreateRoomTaskSchema).max(15).optional(),
  attachments: z.array(RoomAttachmentSchema).max(5).optional(),
});

const UpdateRoomSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  orchestrationMode: OrchestrationModeSchema.optional(),
  moderatorRoleId: z.string().nullable().optional(),
  synthesizerRoleId: z.string().nullable().optional(),
  roleIds: z.array(z.string().min(1)).min(1).max(16).optional(),
  participantOverrides: z.record(z.string(), z.string().nullable()).optional(),
  config: RoomConfigPatchSchema,
});

const StartRunSchema = z.object({
  prompt: z.string().trim().min(1, '请输入讨论议题或修改指令').max(8000),
  outputPreset: PresetTypeSchema.optional(),
  requirePlanApproval: z.boolean().optional(),
  orchestrationMode: OrchestrationModeSchema.optional(),
  roundtableRounds: z.number().int().min(1).max(3).optional(),
  pauseBetweenRounds: z.boolean().optional(),
  attachments: z.array(RoomAttachmentSchema).max(5).optional(),
});

const ContinueRoundSchema = z
  .object({
    humanNote: z.string().trim().max(2000).optional(),
    finalizeNow: z.boolean().optional(),
    attachments: z.array(RoomAttachmentSchema).max(5).optional(),
  })
  .optional();

const ApprovePlanSchema = z.object({
  humanNote: z.string().trim().max(2000).optional(),
  subtasks: z
    .array(
      z.object({
        id: z.string().optional(),
        title: z.string().trim().min(1, '任务标题不能为空').max(120),
        description: z.string().trim().min(1, '任务说明不能为空').max(2000),
        assigneeRoleId: z.string().min(1),
        dependsOn: z.array(z.string()).optional(),
        enabled: z.boolean().optional(),
      }),
    )
    .max(8)
    .optional(),
});

const PromoteRoomSchema = z
  .object({
    title: z.string().trim().min(1).max(100).optional(),
    goal: z.string().trim().max(2000).optional(),
    outputPreset: PresetTypeSchema.optional(),
    constraints: z.array(z.string().trim().min(1)).max(30).optional(),
  })
  .optional();

const RetrySubtaskSchema = z
  .object({
    providerId: z.string().optional(),
  })
  .optional();

function formatSseFrame(event: RoomSseEvent): string {
  const lines: string[] = [];
  if (typeof event.seq === 'number') {
    lines.push(`id: ${event.seq}`);
  }
  lines.push(`data: ${JSON.stringify(event)}`);
  return `${lines.join('\n')}\n\n`;
}

export function createRoomsRouter(): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const projectId = c.req.query('projectId');
    const db = getDb();
    const roomRows = (
      projectId
        ? db
            .prepare('SELECT * FROM rooms WHERE project_id = ? ORDER BY updated_at DESC')
            .all(projectId)
        : db.prepare('SELECT * FROM rooms ORDER BY updated_at DESC LIMIT 50').all()
    ) as DbRow[];

    const roleRows = db.prepare('SELECT * FROM roles').all() as DbRow[];
    const roleMap = new Map(roleRows.map((r) => [String(r.id), mapRoleRow(r)]));
    const providerRows = db.prepare('SELECT * FROM model_providers').all() as DbRow[];
    const providerMap = new Map(
      providerRows.map((r) => [String(r.id), mapProviderRow(r)]),
    );

    const rooms = roomRows.map((rr) => {
      const room = mapRoomRow(rr);
      const partRows = db
        .prepare(
          'SELECT * FROM room_participants WHERE room_id = ? ORDER BY join_order ASC',
        )
        .all(room.id) as DbRow[];
      const participants: RoomParticipantDTO[] = partRows.map((pr) => {
        const p = mapParticipantRow(pr);
        const role = roleMap.get(p.roleId);
        if (role) {
          p.role = role;
          const effId =
            p.overrideProviderId ||
            role.defaultProviderId ||
            role.fallbackProviderId ||
            SEED_DEMO_PROVIDER_ID;
          p.effectiveProvider = providerMap.get(effId) ?? null;
        }
        return p;
      });
      room.participants = participants;

      const latestRunRow = db
        .prepare('SELECT * FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
        .get(room.id) as DbRow | undefined;
      room.latestRun = latestRunRow ? mapRunRow(latestRunRow) : null;
      return room;
    });

    return c.json(rooms);
  });

  app.post('/', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = CreateRoomSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const input = parsed.data;
    const db = getDb();
    const settings = getAppSettings();

    let projectPreset = input.config?.outputPreset;
    if (input.projectId) {
      const projRow = db
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get(input.projectId) as DbRow | undefined;
      if (!projRow) {
        return c.json({ error: '关联的项目不存在', code: 'NOT_FOUND' }, 404);
      }
      if (!projectPreset) {
        projectPreset = mapProjectRow(projRow).outputPreset;
      }
    }

    // 去重并校验角色 ID
    const uniqueRoleIds = Array.from(new Set(input.roleIds));
    const roles = uniqueRoleIds
      .map((rid) => db.prepare('SELECT * FROM roles WHERE id = ?').get(rid) as DbRow | undefined)
      .filter((r): r is DbRow => Boolean(r))
      .map(mapRoleRow);

    if (roles.length === 0) {
      return c.json({ error: '未找到有效的参会角色', code: 'VALIDATION_ERROR' }, 400);
    }

    const moderatorRoleId =
      input.moderatorRoleId ||
      roles.find((r) => r.roleType === 'moderator')?.id ||
      roles[0].id;
    const synthesizerRoleId =
      input.synthesizerRoleId ||
      roles.find((r) => r.roleType === 'synthesizer')?.id ||
      roles[roles.length - 1].id;

    const autoTitle =
      input.title ||
      (input.initialPrompt
        ? input.initialPrompt.replace(/\s+/g, ' ').slice(0, 32)
        : `智囊讨论 · ${new Date().toLocaleTimeString('zh-CN', { hour12: false })}`);

    const config = createDefaultRoomConfig({
      maxDebateRounds: settings.defaultMaxDebateRounds,
      maxBudgetUsd: settings.defaultMaxBudgetUsd,
      requirePlanApproval: settings.defaultRequirePlanApproval,
      outputPreset: projectPreset ?? 'generic_brief',
      ...input.config,
    });

    const roomId = `room_${ulid()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO rooms (
        id, project_id, title, orchestration_mode, moderator_role_id,
        synthesizer_role_id, config_json, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?)`,
    ).run(
      roomId,
      input.projectId ?? null,
      autoTitle,
      input.orchestrationMode ?? 'delegated_council',
      moderatorRoleId,
      synthesizerRoleId,
      JSON.stringify(config),
      now,
      now,
    );

    const insertPart = db.prepare(
      `INSERT INTO room_participants (
        id, room_id, role_id, override_provider_id, is_active, join_order
      ) VALUES (?, ?, ?, ?, 1, ?)`,
    );

    for (let i = 0; i < roles.length; i += 1) {
      const r = roles[i];
      const overrideId = input.participantOverrides?.[r.id] ?? null;
      insertPart.run(`part_${ulid()}`, roomId, r.id, overrideId, i);
    }

    // V4：若创建房间时预置了自定义任务，先入库确保 initialPrompt 首轮即自动感知
    if (input.initialTasks && input.initialTasks.length > 0) {
      const insertTask = db.prepare(
        `INSERT INTO room_tasks (
          id, room_id, run_id, title, description, priority, status, origin,
          assignee_role_id, override_provider_id, output_summary, output_turn_id,
          merged_to_board, sort_order, created_at, updated_at
        ) VALUES (?, ?, NULL, ?, ?, ?, 'TODO', ?, ?, ?, NULL, NULL, 0, ?, ?, ?)`,
      );
      for (let i = 0; i < input.initialTasks.length; i += 1) {
        const t = input.initialTasks[i];
        insertTask.run(
          `task_${ulid()}`,
          roomId,
          t.title,
          t.description ?? '',
          t.priority ?? 'P1',
          t.origin ?? 'human_custom',
          t.assigneeRoleId ?? null,
          t.overrideProviderId ?? null,
          t.sortOrder ?? i,
          now,
          now,
        );
      }
    }

    if (input.initialPrompt) {
      councilEngine.startRun(roomId, input.initialPrompt, {
        outputPreset: config.outputPreset,
        requirePlanApproval: config.requirePlanApproval,
        roundtableRounds: config.roundtableRounds,
        pauseBetweenRounds: config.pauseBetweenRounds,
        attachments: input.attachments,
      });
    }

    const detail = getRoomDetail(roomId);
    return c.json(detail, 201);
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const detail = getRoomDetail(id);
    if (!detail) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json(detail);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const existingRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as
      | DbRow
      | undefined;
    if (!existingRow) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateRoomSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const prev = mapRoomRow(existingRow);
    const input = parsed.data;
    const nextConfig = { ...prev.config, ...(input.config ?? {}) };
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE rooms
       SET title = ?, orchestration_mode = ?, moderator_role_id = ?,
           synthesizer_role_id = ?, config_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.title ?? prev.title,
      input.orchestrationMode ?? prev.orchestrationMode,
      input.moderatorRoleId !== undefined
        ? input.moderatorRoleId
        : prev.moderatorRoleId,
      input.synthesizerRoleId !== undefined
        ? input.synthesizerRoleId
        : prev.synthesizerRoleId,
      JSON.stringify(nextConfig),
      now,
      id,
    );

    if (input.roleIds && input.roleIds.length > 0) {
      const uniqueIds = Array.from(new Set(input.roleIds));
      const validRoles = uniqueIds
        .map(
          (rid) =>
            db.prepare('SELECT * FROM roles WHERE id = ?').get(rid) as DbRow | undefined,
        )
        .filter((r): r is DbRow => Boolean(r))
        .map(mapRoleRow);

      if (validRoles.length === 0) {
        return c.json({ error: '未找到有效的参会角色', code: 'VALIDATION_ERROR' }, 400);
      }

      if (input.participantOverrides) {
        for (const [, providerId] of Object.entries(input.participantOverrides)) {
          if (providerId) {
            const provRow = db
              .prepare('SELECT id FROM model_providers WHERE id = ?')
              .get(providerId);
            if (!provRow) {
              return c.json(
                { error: `指定的模型配置不存在 (${providerId})`, code: 'NOT_FOUND' },
                404,
              );
            }
          }
        }
      }

      const existingParts = db
        .prepare('SELECT role_id, override_provider_id FROM room_participants WHERE room_id = ?')
        .all(id) as DbRow[];
      const prevOverrideMap = new Map(
        existingParts.map((r) => [
          String(r.role_id),
          r.override_provider_id ? String(r.override_provider_id) : null,
        ]),
      );

      db.prepare('DELETE FROM room_participants WHERE room_id = ?').run(id);
      const stmt = db.prepare(
        `INSERT INTO room_participants (id, room_id, role_id, override_provider_id, is_active, join_order)
         VALUES (?, ?, ?, ?, 1, ?)`,
      );
      for (let i = 0; i < validRoles.length; i += 1) {
        const rid = validRoles[i].id;
        const hasExplicitOverride =
          input.participantOverrides &&
          Object.prototype.hasOwnProperty.call(input.participantOverrides, rid);
        const effOverride = hasExplicitOverride
          ? input.participantOverrides![rid] ?? null
          : prevOverrideMap.get(rid) ?? null;
        stmt.run(`part_${ulid()}`, id, rid, effOverride, i);
      }

      // 若原主持或终审角色已被请出房间，平滑补位为当前房间内的对应角色
      const validRoleIdSet = new Set(validRoles.map((r) => r.id));
      const currMod =
        input.moderatorRoleId !== undefined ? input.moderatorRoleId : prev.moderatorRoleId;
      const currSynth =
        input.synthesizerRoleId !== undefined
          ? input.synthesizerRoleId
          : prev.synthesizerRoleId;
      const nextMod =
        currMod && validRoleIdSet.has(currMod)
          ? currMod
          : validRoles.find((r) => r.roleType === 'moderator')?.id ?? validRoles[0].id;
      const nextSynth =
        currSynth && validRoleIdSet.has(currSynth)
          ? currSynth
          : validRoles.find((r) => r.roleType === 'synthesizer')?.id ??
            validRoles[validRoles.length - 1].id;

      db.prepare(
        'UPDATE rooms SET moderator_role_id = ?, synthesizer_role_id = ?, updated_at = ? WHERE id = ?',
      ).run(nextMod, nextSynth, now, id);

      councilEngine.syncRoomParticipantsOnBoard(id);
    } else if (input.participantOverrides) {
      // V4 修复：支持单独传 participantOverrides 热更新成员临时覆盖模型（绝不静默忽略）
      for (const [roleId, providerId] of Object.entries(input.participantOverrides)) {
        if (providerId) {
          const provRow = db
            .prepare('SELECT id FROM model_providers WHERE id = ?')
            .get(providerId);
          if (!provRow) {
            return c.json(
              { error: `指定的模型配置不存在 (${providerId})`, code: 'NOT_FOUND' },
              404,
            );
          }
        }
        const res = db
          .prepare(
            'UPDATE room_participants SET override_provider_id = ? WHERE room_id = ? AND role_id = ?',
          )
          .run(providerId ?? null, id, roleId);
        if (Number(res.changes) > 0) {
          const updatedPart = getEnrichedParticipant(id, roleId);
          if (updatedPart) {
            if (updatedPart.effectiveProvider?.modelName) {
              councilEngine.syncParticipantModelOnBoard(
                id,
                roleId,
                updatedPart.effectiveProvider.modelName,
              );
            }
            roomEventBus.publish({
              type: 'participant.updated',
              roomId: id,
              participant: updatedPart,
              timestamp: now,
            });
          }
        }
      }
    }

    const detail = getRoomDetail(id);
    return c.json(detail);
  });

  /**
   * V4 专用热切模型端点：仅覆盖本房间内该角色的临时模型，绝不污染全局 roles 表。
   */
  app.patch('/:id/participants/:roleId', async (c) => {
    const roomId = c.req.param('id');
    const roleId = c.req.param('roleId');
    const db = getDb();

    const partRow = db
      .prepare('SELECT id FROM room_participants WHERE room_id = ? AND role_id = ?')
      .get(roomId, roleId);
    if (!partRow) {
      return c.json({ error: '该讨论室中未找到指定参会角色', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateParticipantModelSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const { overrideProviderId } = parsed.data;
    if (overrideProviderId !== null) {
      const provExists = db
        .prepare('SELECT id FROM model_providers WHERE id = ?')
        .get(overrideProviderId);
      if (!provExists) {
        return c.json({ error: '指定的模型配置不存在', code: 'NOT_FOUND' }, 404);
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      'UPDATE room_participants SET override_provider_id = ? WHERE room_id = ? AND role_id = ?',
    ).run(overrideProviderId, roomId, roleId);
    db.prepare('UPDATE rooms SET updated_at = ? WHERE id = ?').run(now, roomId);

    const updatedParticipant = getEnrichedParticipant(roomId, roleId)!;
    if (updatedParticipant.effectiveProvider?.modelName) {
      councilEngine.syncParticipantModelOnBoard(
        roomId,
        roleId,
        updatedParticipant.effectiveProvider.modelName,
      );
    }

    roomEventBus.publish({
      type: 'participant.updated',
      roomId,
      participant: updatedParticipant,
      timestamp: now,
    });

    return c.json(updatedParticipant);
  });

  // ==================== V4 全模式自定义任务 CRUD + 一键派发 + 合入白板 ====================

  app.get('/:id/tasks', (c) => {
    const roomId = c.req.param('id');
    const exists = getDb().prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
    if (!exists) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json(listRoomTasks(roomId));
  });

  app.post('/:id/tasks', async (c) => {
    const roomId = c.req.param('id');
    const db = getDb();
    const exists = db.prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
    if (!exists) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = CreateRoomTaskSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const input = parsed.data;
    if (input.assigneeRoleId) {
      const roleExists = db
        .prepare('SELECT id FROM roles WHERE id = ?')
        .get(input.assigneeRoleId);
      if (!roleExists) {
        return c.json({ error: '指定的负责角色不存在', code: 'NOT_FOUND' }, 404);
      }
    }
    if (input.overrideProviderId) {
      const provExists = db
        .prepare('SELECT id FROM model_providers WHERE id = ?')
        .get(input.overrideProviderId);
      if (!provExists) {
        return c.json({ error: '指定的覆盖模型不存在', code: 'NOT_FOUND' }, 404);
      }
    }

    const maxOrderRow = db
      .prepare('SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM room_tasks WHERE room_id = ?')
      .get(roomId) as DbRow;
    const nextOrder = input.sortOrder ?? Number(maxOrderRow.max_order ?? -1) + 1;

    const latestRunRow = db
      .prepare('SELECT id FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(roomId) as DbRow | undefined;
    const runId = latestRunRow ? String(latestRunRow.id) : null;

    const taskId = `task_${ulid()}`;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO room_tasks (
        id, room_id, run_id, title, description, priority, status, origin,
        assignee_role_id, override_provider_id, output_summary, output_turn_id,
        merged_to_board, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'TODO', ?, ?, ?, NULL, NULL, 0, ?, ?, ?)`,
    ).run(
      taskId,
      roomId,
      runId,
      input.title,
      input.description ?? '',
      input.priority ?? 'P1',
      input.origin ?? 'human_custom',
      input.assigneeRoleId ?? null,
      input.overrideProviderId ?? null,
      nextOrder,
      now,
      now,
    );

    const created = getRoomTaskById(roomId, taskId)!;
    roomEventBus.publish({
      type: 'task.updated',
      roomId,
      runId: runId ?? undefined,
      task: created,
      timestamp: now,
    });

    return c.json(created, 201);
  });

  app.patch('/:id/tasks/:taskId', async (c) => {
    const roomId = c.req.param('id');
    const taskId = c.req.param('taskId');
    const db = getDb();
    const existing = getRoomTaskById(roomId, taskId);
    if (!existing) {
      return c.json({ error: '自定义任务不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateRoomTaskSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const input = parsed.data;
    if (input.assigneeRoleId) {
      const roleExists = db
        .prepare('SELECT id FROM roles WHERE id = ?')
        .get(input.assigneeRoleId);
      if (!roleExists) {
        return c.json({ error: '指定的负责角色不存在', code: 'NOT_FOUND' }, 404);
      }
    }
    if (input.overrideProviderId) {
      const provExists = db
        .prepare('SELECT id FROM model_providers WHERE id = ?')
        .get(input.overrideProviderId);
      if (!provExists) {
        return c.json({ error: '指定的覆盖模型不存在', code: 'NOT_FOUND' }, 404);
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE room_tasks
       SET title = ?, description = ?, priority = ?, status = ?,
           assignee_role_id = ?, override_provider_id = ?, sort_order = ?, updated_at = ?
       WHERE id = ? AND room_id = ?`,
    ).run(
      input.title ?? existing.title,
      input.description ?? existing.description,
      input.priority ?? existing.priority,
      input.status ?? existing.status,
      input.assigneeRoleId !== undefined ? input.assigneeRoleId : existing.assigneeRoleId,
      input.overrideProviderId !== undefined
        ? input.overrideProviderId
        : existing.overrideProviderId,
      input.sortOrder ?? existing.sortOrder,
      now,
      taskId,
      roomId,
    );

    const updated = getRoomTaskById(roomId, taskId)!;
    roomEventBus.publish({
      type: 'task.updated',
      roomId,
      runId: updated.runId ?? undefined,
      task: updated,
      timestamp: now,
    });

    return c.json(updated);
  });

  app.delete('/:id/tasks/:taskId', (c) => {
    const roomId = c.req.param('id');
    const taskId = c.req.param('taskId');
    const res = getDb()
      .prepare('DELETE FROM room_tasks WHERE id = ? AND room_id = ?')
      .run(taskId, roomId);
    if (Number(res.changes) === 0) {
      return c.json({ error: '自定义任务不存在', code: 'NOT_FOUND' }, 404);
    }

    roomEventBus.publish({
      type: 'task.deleted',
      roomId,
      taskId,
      timestamp: new Date().toISOString(),
    });
    return c.json({ ok: true, taskId });
  });

  app.post('/:id/tasks/:taskId/dispatch', async (c) => {
    const roomId = c.req.param('id');
    const taskId = c.req.param('taskId');
    const raw = await c.req.json().catch(() => ({}));
    const parsed = DispatchRoomTaskSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const task = councilEngine.dispatchCustomTask(roomId, taskId, parsed.data);
      return c.json({ ok: true, task });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'TASK_DISPATCH_FAILED' }, 400);
    }
  });

  app.post('/:id/tasks/:taskId/merge-to-board', (c) => {
    const roomId = c.req.param('id');
    const taskId = c.req.param('taskId');
    try {
      const result = councilEngine.mergeCustomTaskToBoard(roomId, taskId);
      return c.json({ ok: true, ...result });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'TASK_MERGE_FAILED' }, 400);
    }
  });

  // ==================== V4 董事长会议 Reaction 互动接口 ====================

  app.get('/:id/reactions', (c) => {
    const roomId = c.req.param('id');
    const exists = getDb().prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
    if (!exists) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json(listRoomReactions(roomId, 30));
  });

  app.post('/:id/reactions', async (c) => {
    const roomId = c.req.param('id');
    const raw = await c.req.json().catch(() => null);
    const parsed = CreateReactionSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const reaction = councilEngine.recordReaction(roomId, parsed.data);
      return c.json(reaction, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'REACTION_FAILED' }, 400);
    }
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const latestRunRow = db
      .prepare('SELECT id, stage FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
      .get(id) as DbRow | undefined;

    if (
      latestRunRow &&
      !['FINALIZED', 'FAILED', 'ABORTED'].includes(String(latestRunRow.stage))
    ) {
      try {
        councilEngine.abortRun(id, String(latestRunRow.id));
      } catch {
        // ignore abort errors during deletion
      }
    }

    const res = db.prepare('DELETE FROM rooms WHERE id = ?').run(id);
    if (Number(res.changes) === 0) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json({ ok: true, id });
  });

  /**
   * Quick Spark 一键升格为正式项目，无损保留历史讨论与交付包。
   */
  app.post('/:id/promote', async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const roomRow = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as
      | DbRow
      | undefined;
    if (!roomRow) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }
    const room = mapRoomRow(roomRow);
    if (room.projectId) {
      const existingProj = db
        .prepare('SELECT * FROM projects WHERE id = ?')
        .get(room.projectId) as DbRow | undefined;
      if (existingProj) {
        return c.json({ project: mapProjectRow(existingProj), room });
      }
    }

    const raw = await c.req.json().catch(() => ({}));
    const parsed = PromoteRoomSchema.safeParse(raw);
    const body = parsed.success ? parsed.data : {};

    const firstHumanTurn = db
      .prepare(
        `SELECT content_text FROM turns WHERE room_id = ? AND sender_type = 'human' ORDER BY created_at ASC LIMIT 1`,
      )
      .get(id) as DbRow | undefined;

    const projectId = `proj_${ulid()}`;
    const now = new Date().toISOString();
    const projTitle = body?.title || room.title;
    const projGoal =
      body?.goal || (firstHumanTurn ? String(firstHumanTurn.content_text) : '');
    const projPreset = body?.outputPreset || room.config.outputPreset;
    const projConstraints = body?.constraints ?? [];
    const nextRoomConfig = body?.outputPreset
      ? { ...room.config, outputPreset: body.outputPreset }
      : room.config;

    db.prepare(
      `INSERT INTO projects (
        id, title, goal, output_preset, constraints_json,
        reference_docs_json, rolling_memory_md, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, '[]', '', ?, ?)`,
    ).run(
      projectId,
      projTitle,
      projGoal,
      projPreset,
      JSON.stringify(projConstraints),
      now,
      now,
    );

    db.prepare(
      'UPDATE rooms SET project_id = ?, config_json = ?, updated_at = ? WHERE id = ?',
    ).run(projectId, JSON.stringify(nextRoomConfig), now, id);
    db.prepare(
      'UPDATE handoff_packs SET project_id = ?, updated_at = ? WHERE room_id = ? AND project_id IS NULL',
    ).run(projectId, now, id);

    const project = mapProjectRow(
      db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as DbRow,
    );
    const updatedRoom = mapRoomRow(
      db.prepare('SELECT * FROM rooms WHERE id = ?').get(id) as DbRow,
    );

    return c.json({ project, room: updatedRoom }, 201);
  });

  /**
   * 发起新一轮协作 Run（首句破题或基于已有讨论追加修订指令）。
   */
  app.post('/:id/runs', async (c) => {
    const id = c.req.param('id');
    const raw = await c.req.json().catch(() => null);
    const parsed = StartRunSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      if (parsed.data.orchestrationMode) {
        getDb()
          .prepare('UPDATE rooms SET orchestration_mode = ?, updated_at = ? WHERE id = ?')
          .run(parsed.data.orchestrationMode, new Date().toISOString(), id);
      }
      const result = councilEngine.startRun(id, parsed.data.prompt, {
        outputPreset: parsed.data.outputPreset,
        requirePlanApproval: parsed.data.requirePlanApproval,
        roundtableRounds: parsed.data.roundtableRounds,
        pauseBetweenRounds: parsed.data.pauseBetweenRounds,
        attachments: parsed.data.attachments,
      });
      return c.json(result, 201);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'RUN_START_FAILED' }, 400);
    }
  });

  /**
   * 圆桌模式轮间检查点放行：可附带人类插话意见继续下一轮交锋，或直接 finalizeNow 拍板定稿。
   */
  app.post('/:id/runs/:runId/continue-round', async (c) => {
    const id = c.req.param('id');
    const runId = c.req.param('runId');
    const raw = await c.req.json().catch(() => ({}));
    const parsed = ContinueRoundSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const run = councilEngine.continueRound(id, runId, parsed.data ?? {});
      return c.json({ ok: true, run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'CONTINUE_ROUND_FAILED' }, 400);
    }
  });

  app.post('/:id/runs/:runId/approve-plan', async (c) => {
    const id = c.req.param('id');
    const runId = c.req.param('runId');
    const raw = await c.req.json().catch(() => ({}));
    const parsed = ApprovePlanSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    try {
      const res = councilEngine.approvePlanAndContinue(id, runId, parsed.data);
      return c.json({ ok: true, ...res });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'APPROVE_PLAN_FAILED' }, 400);
    }
  });

  app.post('/:id/runs/:runId/abort', (c) => {
    const id = c.req.param('id');
    const runId = c.req.param('runId');
    try {
      const run = councilEngine.abortRun(id, runId);
      return c.json({ ok: true, run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'ABORT_FAILED' }, 400);
    }
  });

  app.post('/:id/runs/:runId/converge', (c) => {
    const id = c.req.param('id');
    const runId = c.req.param('runId');
    try {
      const run = councilEngine.forceConverge(id, runId);
      return c.json({ ok: true, run });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'CONVERGE_FAILED' }, 400);
    }
  });

  app.post('/:id/runs/:runId/subtasks/:subtaskId/retry', async (c) => {
    const id = c.req.param('id');
    const runId = c.req.param('runId');
    const subtaskId = c.req.param('subtaskId');
    const raw = await c.req.json().catch(() => ({}));
    const parsed = RetrySubtaskSchema.safeParse(raw);
    const providerId = parsed.success ? parsed.data?.providerId : undefined;

    try {
      const subtask = await councilEngine.retrySubtask(
        id,
        runId,
        subtaskId,
        providerId,
      );
      return c.json({ ok: true, subtask });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return c.json({ error: msg, code: 'RETRY_FAILED' }, 400);
    }
  });

  /**
   * 单条多路复用 SSE 事件流：支持 Last-Event-ID 断线续传与 15s 心跳保活。
   */
  app.get('/:id/stream', (c) => {
    const roomId = c.req.param('id');
    const db = getDb();
    const exists = db.prepare('SELECT id FROM rooms WHERE id = ?').get(roomId);
    if (!exists) {
      return c.json({ error: '讨论室不存在', code: 'NOT_FOUND' }, 404);
    }

    const lastEventHeader =
      c.req.header('last-event-id') || c.req.query('lastEventId') || '';
    const lastSeq = lastEventHeader ? Number.parseInt(lastEventHeader, 10) : NaN;

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const safeEnqueue = (chunk: string) => {
          try {
            controller.enqueue(encoder.encode(chunk));
          } catch {
            cleanup();
          }
        };

        const cleanup = () => {
          if (unsubscribe) {
            unsubscribe();
            unsubscribe = null;
          }
          if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
          }
        };

        // 1. 立即发送连接确认注释与推荐重试间隔
        safeEnqueue('retry: 2000\n: connected\n\n');

        // 2. 若携带 Last-Event-ID，先按 seq 补齐断线期间漏掉的持久化状态事件
        if (!Number.isNaN(lastSeq) && lastSeq >= 0) {
          const missed = roomEventBus.replayAfter(roomId, lastSeq);
          for (const evt of missed) {
            safeEnqueue(formatSseFrame(evt));
          }
        }

        // 3. 订阅实时多角色并行事件流
        unsubscribe = roomEventBus.subscribe(roomId, (event) => {
          safeEnqueue(formatSseFrame(event));
        });

        // 4. 15 秒心跳保活
        heartbeatTimer = setInterval(() => {
          safeEnqueue(': ping\n\n');
        }, 15_000);

        c.req.raw.signal.addEventListener('abort', () => {
          cleanup();
          try {
            controller.close();
          } catch {
            // already closed
          }
        });
      },
      cancel() {
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
        if (heartbeatTimer) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    });
  });

  return app;
}
