import { Hono } from 'hono';
import { ulid } from 'ulid';
import { z } from 'zod';
import { encryptSecret, maskApiKey, validateBaseUrl } from '../crypto';
import { SEED_DEMO_PROVIDER_ID, getDb, mapProviderRow } from '../db';
import type { DbRow } from '../db';
import { probeEndpoint } from '../gateway';

const ProviderTypeSchema = z.enum([
  'demo_simulator',
  'openai_compatible',
  'anthropic',
  'gemini',
]);

const DefaultParamsSchema = z
  .object({
    temperature: z.number().min(0).max(2).optional(),
    topP: z.number().min(0).max(1).optional(),
    maxTokens: z.number().int().min(16).max(128000).optional(),
    thinkingBudget: z.number().int().min(0).max(64000).optional(),
    numCtx: z.number().int().min(512).max(262144).optional(),
  })
  .optional();

const CapabilitiesSchema = z
  .object({
    isReasoning: z.boolean().optional(),
    supportsJsonSchema: z.boolean().optional(),
    stripThinkTags: z.boolean().optional(),
    contextWindow: z.number().int().min(1024).max(2000000).optional(),
  })
  .optional();

const PricingSchema = z
  .object({
    inputPer1M: z.number().min(0).max(1000).optional(),
    outputPer1M: z.number().min(0).max(1000).optional(),
  })
  .optional();

const CreateProviderSchema = z.object({
  name: z.string().trim().min(1, '请填写连接配置名称').max(80),
  providerType: ProviderTypeSchema,
  scope: z.enum(['global', 'role_private']).optional(),
  baseUrl: z.string().trim().optional(),
  apiKey: z.string().optional(),
  modelName: z.string().trim().min(1, '请填写模型标识 (modelName)').max(120),
  defaultParams: DefaultParamsSchema,
  capabilities: CapabilitiesSchema,
  concurrencyLimit: z.number().int().min(1).max(16).optional(),
  pricing: PricingSchema,
});

const UpdateProviderSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  providerType: ProviderTypeSchema.optional(),
  baseUrl: z.string().trim().optional(),
  apiKey: z.string().optional(),
  modelName: z.string().trim().min(1).max(120).optional(),
  defaultParams: DefaultParamsSchema,
  capabilities: CapabilitiesSchema,
  concurrencyLimit: z.number().int().min(1).max(16).optional(),
  pricing: PricingSchema,
});

const DEFAULT_BASE_BY_TYPE: Record<string, string> = {
  demo_simulator: 'demo://council-simulator',
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

export function createProvidersRouter(): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const includePrivate = c.req.query('includePrivate') === 'true';
    const db = getDb();
    const rows = (
      includePrivate
        ? db
            .prepare(
              `SELECT * FROM model_providers ORDER BY CASE WHEN provider_type='demo_simulator' THEN 0 ELSE 1 END, created_at DESC`,
            )
            .all()
        : db
            .prepare(
              `SELECT * FROM model_providers WHERE scope = 'global' ORDER BY CASE WHEN provider_type='demo_simulator' THEN 0 ELSE 1 END, created_at DESC`,
            )
            .all()
    ) as DbRow[];

    return c.json(rows.map(mapProviderRow));
  });

  app.post('/', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = CreateProviderSchema.safeParse(raw);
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
    const rawBaseUrl = input.baseUrl || DEFAULT_BASE_BY_TYPE[input.providerType] || '';
    let normalizedBaseUrl = rawBaseUrl;
    let isLocal = false;

    if (input.providerType !== 'demo_simulator') {
      const check = validateBaseUrl(rawBaseUrl);
      if (!check.ok) {
        return c.json({ error: check.error, code: 'SSRF_BLOCKED' }, 400);
      }
      normalizedBaseUrl = check.normalizedUrl;
      isLocal = check.isLocal;
    }

    const rawKey = (input.apiKey ?? '').trim();
    const encrypted = rawKey
      ? encryptSecret(rawKey)
      : { ciphertext: '', iv: '', authTag: '' };
    const keyPreview =
      input.providerType === 'demo_simulator'
        ? '内置免配置'
        : rawKey
          ? maskApiKey(rawKey)
          : isLocal
            ? '本地免 Key'
            : '';

    const id = `prov_${ulid()}`;
    const now = new Date().toISOString();
    const concurrency = input.concurrencyLimit ?? (isLocal ? 1 : 4);

    const db = getDb();
    db.prepare(
      `INSERT INTO model_providers (
        id, name, provider_type, scope, base_url,
        api_key_ciphertext, api_key_iv, api_key_tag, key_preview,
        model_name, default_params_json, capabilities_json,
        concurrency_limit, pricing_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.name,
      input.providerType,
      input.scope ?? 'global',
      normalizedBaseUrl,
      encrypted.ciphertext,
      encrypted.iv,
      encrypted.authTag,
      keyPreview,
      input.modelName,
      JSON.stringify(input.defaultParams ?? {}),
      JSON.stringify(input.capabilities ?? {}),
      concurrency,
      JSON.stringify(input.pricing ?? {}),
      now,
      now,
    );

    const created = db
      .prepare('SELECT * FROM model_providers WHERE id = ?')
      .get(id) as DbRow;
    return c.json(mapProviderRow(created), 201);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const existingRow = db
      .prepare('SELECT * FROM model_providers WHERE id = ?')
      .get(id) as DbRow | undefined;
    if (!existingRow) {
      return c.json({ error: '模型配置不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateProviderSchema.safeParse(raw);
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
    const prev = mapProviderRow(existingRow);
    const nextType =
      id === SEED_DEMO_PROVIDER_ID
        ? 'demo_simulator'
        : (input.providerType ?? prev.providerType);

    let nextBaseUrl = input.baseUrl !== undefined ? input.baseUrl : prev.baseUrl;
    let isLocal = false;
    if (nextType !== 'demo_simulator') {
      const check = validateBaseUrl(nextBaseUrl || DEFAULT_BASE_BY_TYPE[nextType]);
      if (!check.ok) {
        return c.json({ error: check.error, code: 'SSRF_BLOCKED' }, 400);
      }
      nextBaseUrl = check.normalizedUrl;
      isLocal = check.isLocal;
    }

    let nextCipher = String(existingRow.api_key_ciphertext ?? '');
    let nextIv = String(existingRow.api_key_iv ?? '');
    let nextTag = String(existingRow.api_key_tag ?? '');
    let nextPreview = String(existingRow.key_preview ?? '');

    if (input.apiKey !== undefined && nextType !== 'demo_simulator') {
      const trimmedKey = input.apiKey.trim();
      if (trimmedKey === '') {
        nextCipher = '';
        nextIv = '';
        nextTag = '';
        nextPreview = isLocal ? '本地免 Key' : '';
      } else {
        const enc = encryptSecret(trimmedKey);
        nextCipher = enc.ciphertext;
        nextIv = enc.iv;
        nextTag = enc.authTag;
        nextPreview = maskApiKey(trimmedKey);
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE model_providers
       SET name = ?, provider_type = ?, base_url = ?,
           api_key_ciphertext = ?, api_key_iv = ?, api_key_tag = ?, key_preview = ?,
           model_name = ?, default_params_json = ?, capabilities_json = ?,
           concurrency_limit = ?, pricing_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.name ?? prev.name,
      nextType,
      nextBaseUrl,
      nextCipher,
      nextIv,
      nextTag,
      nextPreview,
      input.modelName ?? prev.modelName,
      JSON.stringify(input.defaultParams ?? prev.defaultParams),
      JSON.stringify(input.capabilities ?? prev.capabilities),
      input.concurrencyLimit ?? prev.concurrencyLimit,
      JSON.stringify(input.pricing ?? prev.pricing),
      now,
      id,
    );

    const updated = db
      .prepare('SELECT * FROM model_providers WHERE id = ?')
      .get(id) as DbRow;
    return c.json(mapProviderRow(updated));
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    if (id === SEED_DEMO_PROVIDER_ID) {
      return c.json(
        { error: '内置演示引擎不可删除，确保无 Key 时仍可随时试用', code: 'FORBIDDEN' },
        400,
      );
    }
    const db = getDb();
    const res = db.prepare('DELETE FROM model_providers WHERE id = ?').run(id);
    if (Number(res.changes) === 0) {
      return c.json({ error: '模型配置不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json({ ok: true, id });
  });

  app.post('/:id/probe', async (c) => {
    const id = c.req.param('id');
    const result = await probeEndpoint(id);
    return c.json(result);
  });

  return app;
}
