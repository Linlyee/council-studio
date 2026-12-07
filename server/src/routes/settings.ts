import path from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import { getAppSettings, updateAppSettings } from '../db';

const UpdateSettingsSchema = z.object({
  antigravityWorkspaceDir: z.string().trim().min(1, '本地工作区目录不能为空').max(400).optional(),
  autoSyncToWorkspace: z.boolean().optional(),
  defaultMaxDebateRounds: z.number().int().min(0).max(3).optional(),
  defaultMaxBudgetUsd: z.number().min(0.05).max(100).optional(),
  defaultRequirePlanApproval: z.boolean().optional(),
});

export function createSettingsRouter(): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json(getAppSettings());
  });

  app.patch('/', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateSettingsSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const patch = { ...parsed.data };
    if (patch.antigravityWorkspaceDir) {
      patch.antigravityWorkspaceDir = path.resolve(patch.antigravityWorkspaceDir);
    }

    const updated = updateAppSettings(patch);
    return c.json(updated);
  });

  return app;
}
