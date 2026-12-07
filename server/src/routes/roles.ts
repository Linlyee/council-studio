import { Hono } from 'hono';
import { ulid } from 'ulid';
import { z } from 'zod';
import { encryptSecret, maskApiKey, validateBaseUrl } from '../crypto';
import {
  SEED_DEMO_PROVIDER_ID,
  getDb,
  mapProviderRow,
  mapRoleRow,
} from '../db';
import type { DbRow } from '../db';

const RoleTypeSchema = z.enum([
  'moderator',
  'specialist',
  'critic',
  'synthesizer',
]);

const RunStageSchema = z.enum([
  'INTAKE',
  'PLAN_REVIEW',
  'ROUNDTABLE_PITCH',
  'EXECUTE',
  'ROUNDTABLE_DEBATE',
  'CROSS_REVIEW',
  'SYNTHESIZE',
  'FINALIZED',
  'FAILED',
  'ABORTED',
]);

const ParamOverridesSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    maxTokens: z.number().int().min(16).max(128000).optional(),
    thinkingBudget: z.number().int().min(0).max(64000).optional(),
    numCtx: z.number().int().min(512).max(262144).optional(),
  })
  .optional();

const InlinePrivateProviderSchema = z
  .object({
    name: z.string().trim().max(80).optional(),
    providerType: z.enum(['openai_compatible', 'anthropic', 'gemini']),
    baseUrl: z.string().trim().optional(),
    apiKey: z.string().optional(),
    modelName: z.string().trim().min(1, '请填写角色专属模型名').max(120),
    defaultParams: ParamOverridesSchema,
    capabilities: z
      .object({
        isReasoning: z.boolean().optional(),
        supportsJsonSchema: z.boolean().optional(),
        stripThinkTags: z.boolean().optional(),
        contextWindow: z.number().int().optional(),
      })
      .optional(),
  })
  .optional();

const CreateRoleSchema = z.object({
  name: z.string().trim().min(1, '请填写角色名称').max(60),
  avatar: z.string().trim().max(40).optional(),
  tagline: z.string().trim().max(180).optional(),
  roleType: RoleTypeSchema,
  systemPrompt: z.string().trim().min(4, '请填写角色 System Prompt').max(8000),
  capabilities: z.array(z.string().trim().min(1)).max(12).optional(),
  defaultProviderId: z.string().nullable().optional(),
  fallbackProviderId: z.string().nullable().optional(),
  activeStages: z.array(RunStageSchema).optional(),
  paramOverrides: ParamOverridesSchema,
  inlinePrivateProvider: InlinePrivateProviderSchema,
});

const UpdateRoleSchema = CreateRoleSchema.partial();

const DEFAULT_BASE_BY_TYPE: Record<string, string> = {
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

function cleanupOrphanPrivateProvider(providerId: string | null): void {
  if (!providerId) return;
  const db = getDb();
  const roleRef = db
    .prepare(
      'SELECT id FROM roles WHERE default_provider_id = ? OR fallback_provider_id = ? LIMIT 1',
    )
    .get(providerId, providerId);
  if (roleRef) return;
  const partRef = db
    .prepare('SELECT id FROM room_participants WHERE override_provider_id = ? LIMIT 1')
    .get(providerId);
  if (partRef) return;
  db.prepare(
    `DELETE FROM model_providers WHERE id = ? AND scope = 'role_private'`,
  ).run(providerId);
}

function enrichRoleWithProvider(row: DbRow) {
  const db = getDb();
  const dto = mapRoleRow(row);
  if (dto.defaultProviderId) {
    const pRow = db
      .prepare('SELECT * FROM model_providers WHERE id = ?')
      .get(dto.defaultProviderId) as DbRow | undefined;
    dto.defaultProvider = pRow ? mapProviderRow(pRow) : null;
  } else {
    dto.defaultProvider = null;
  }
  return dto;
}

function upsertRolePrivateProvider(
  roleName: string,
  existingPrivateProviderId: string | null,
  inline: NonNullable<z.infer<typeof InlinePrivateProviderSchema>>,
): { ok: true; providerId: string } | { ok: false; error: string } {
  const rawBase = inline.baseUrl || DEFAULT_BASE_BY_TYPE[inline.providerType] || '';
  const check = validateBaseUrl(rawBase);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }

  const db = getDb();
  const now = new Date().toISOString();
  const providerName = inline.name?.trim() || `${roleName} · 专属 API`;

  if (existingPrivateProviderId) {
    const existingRow = db
      .prepare(`SELECT * FROM model_providers WHERE id = ? AND scope = 'role_private'`)
      .get(existingPrivateProviderId) as DbRow | undefined;

    if (existingRow) {
      let nextCipher = String(existingRow.api_key_ciphertext ?? '');
      let nextIv = String(existingRow.api_key_iv ?? '');
      let nextTag = String(existingRow.api_key_tag ?? '');
      let nextPreview = String(existingRow.key_preview ?? '');

      if (inline.apiKey !== undefined && inline.apiKey.trim() !== '') {
        const enc = encryptSecret(inline.apiKey.trim());
        nextCipher = enc.ciphertext;
        nextIv = enc.iv;
        nextTag = enc.authTag;
        nextPreview = maskApiKey(inline.apiKey.trim());
      }

      db.prepare(
        `UPDATE model_providers
         SET name = ?, provider_type = ?, base_url = ?,
             api_key_ciphertext = ?, api_key_iv = ?, api_key_tag = ?, key_preview = ?,
             model_name = ?, default_params_json = ?, capabilities_json = ?,
             concurrency_limit = ?, updated_at = ?
         WHERE id = ?`,
      ).run(
        providerName,
        inline.providerType,
        check.normalizedUrl,
        nextCipher,
        nextIv,
        nextTag,
        nextPreview,
        inline.modelName,
        JSON.stringify(inline.defaultParams ?? {}),
        JSON.stringify(inline.capabilities ?? {}),
        check.isLocal ? 1 : 4,
        now,
        existingPrivateProviderId,
      );
      return { ok: true, providerId: existingPrivateProviderId };
    }
  }

  const rawKey = (inline.apiKey ?? '').trim();
  const enc = rawKey
    ? encryptSecret(rawKey)
    : { ciphertext: '', iv: '', authTag: '' };
  const keyPreview = rawKey ? maskApiKey(rawKey) : check.isLocal ? '本地免 Key' : '';
  const newId = `prov_priv_${ulid()}`;

  db.prepare(
    `INSERT INTO model_providers (
      id, name, provider_type, scope, base_url,
      api_key_ciphertext, api_key_iv, api_key_tag, key_preview,
      model_name, default_params_json, capabilities_json,
      concurrency_limit, pricing_json, created_at, updated_at
    ) VALUES (?, ?, ?, 'role_private', ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', ?, ?)`,
  ).run(
    newId,
    providerName,
    inline.providerType,
    check.normalizedUrl,
    enc.ciphertext,
    enc.iv,
    enc.authTag,
    keyPreview,
    inline.modelName,
    JSON.stringify(inline.defaultParams ?? {}),
    JSON.stringify(inline.capabilities ?? {}),
    check.isLocal ? 1 : 4,
    now,
    now,
  );

  return { ok: true, providerId: newId };
}

export function createRolesRouter(): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM roles ORDER BY is_preset DESC, created_at ASC')
      .all() as DbRow[];
    return c.json(rows.map(enrichRoleWithProvider));
  });

  app.post('/', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = CreateRoleSchema.safeParse(raw);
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
    let defaultProviderId = input.defaultProviderId ?? SEED_DEMO_PROVIDER_ID;

    if (input.inlinePrivateProvider) {
      const privRes = upsertRolePrivateProvider(
        input.name,
        null,
        input.inlinePrivateProvider,
      );
      if (!privRes.ok) {
        return c.json({ error: privRes.error, code: 'SSRF_BLOCKED' }, 400);
      }
      defaultProviderId = privRes.providerId;
    }

    const id = `role_${ulid()}`;
    const now = new Date().toISOString();
    const db = getDb();

    db.prepare(
      `INSERT INTO roles (
        id, name, avatar, tagline, role_type, system_prompt,
        capabilities_json, default_provider_id, fallback_provider_id,
        active_stages_json, param_overrides_json, is_preset,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      input.name,
      input.avatar || 'Bot',
      input.tagline || '',
      input.roleType,
      input.systemPrompt,
      JSON.stringify(input.capabilities ?? []),
      defaultProviderId,
      input.fallbackProviderId ?? null,
      JSON.stringify(input.activeStages ?? ['EXECUTE', 'CROSS_REVIEW']),
      JSON.stringify(input.paramOverrides ?? {}),
      now,
      now,
    );

    const created = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as DbRow;
    return c.json(enrichRoleWithProvider(created), 201);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const existingRow = db
      .prepare('SELECT * FROM roles WHERE id = ?')
      .get(id) as DbRow | undefined;
    if (!existingRow) {
      return c.json({ error: '角色不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateRoleSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const prev = mapRoleRow(existingRow);
    const input = parsed.data;
    const nextName = input.name ?? prev.name;
    let nextDefaultProviderId =
      input.defaultProviderId !== undefined
        ? input.defaultProviderId
        : prev.defaultProviderId;

    if (input.inlinePrivateProvider) {
      const privRes = upsertRolePrivateProvider(
        nextName,
        prev.defaultProviderId,
        input.inlinePrivateProvider,
      );
      if (!privRes.ok) {
        return c.json({ error: privRes.error, code: 'SSRF_BLOCKED' }, 400);
      }
      nextDefaultProviderId = privRes.providerId;
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE roles
       SET name = ?, avatar = ?, tagline = ?, role_type = ?, system_prompt = ?,
           capabilities_json = ?, default_provider_id = ?, fallback_provider_id = ?,
           active_stages_json = ?, param_overrides_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      nextName,
      input.avatar ?? prev.avatar,
      input.tagline ?? prev.tagline,
      input.roleType ?? prev.roleType,
      input.systemPrompt ?? prev.systemPrompt,
      JSON.stringify(input.capabilities ?? prev.capabilities),
      nextDefaultProviderId,
      input.fallbackProviderId !== undefined
        ? input.fallbackProviderId
        : prev.fallbackProviderId,
      JSON.stringify(input.activeStages ?? prev.activeStages),
      JSON.stringify(input.paramOverrides ?? prev.paramOverrides),
      now,
      id,
    );

    // 若角色改绑为其他模型（如切回全局连接池），自动清理不再被引用的孤儿 role_private 凭证
    if (prev.defaultProviderId && prev.defaultProviderId !== nextDefaultProviderId) {
      cleanupOrphanPrivateProvider(prev.defaultProviderId);
    }

    const updated = db.prepare('SELECT * FROM roles WHERE id = ?').get(id) as DbRow;
    return c.json(enrichRoleWithProvider(updated));
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const existingRow = db
      .prepare('SELECT * FROM roles WHERE id = ?')
      .get(id) as DbRow | undefined;
    if (!existingRow) {
      return c.json({ error: '角色不存在', code: 'NOT_FOUND' }, 404);
    }

    const refSubtask = db
      .prepare('SELECT id FROM subtasks WHERE assignee_role_id = ? LIMIT 1')
      .get(id) as DbRow | undefined;
    if (refSubtask) {
      return c.json(
        {
          error: '该角色已被历史讨论任务引用，无法直接删除（新建讨论室时取消勾选即可）',
          code: 'ROLE_IN_USE',
        },
        409,
      );
    }

    const prevProviderId = existingRow.default_provider_id
      ? String(existingRow.default_provider_id)
      : null;

    db.prepare('DELETE FROM roles WHERE id = ?').run(id);

    // 若绑定了专属私有 API 且不再被其他角色使用，顺手清理私有密钥记录
    cleanupOrphanPrivateProvider(prevProviderId);

    return c.json({ ok: true, id });
  });

  return app;
}
