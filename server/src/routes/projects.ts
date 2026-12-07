import { Hono } from 'hono';
import { ulid } from 'ulid';
import { z } from 'zod';
import type { ReferenceDoc } from '../../../shared/types';
import {
  getDb,
  mapHandoffPackRow,
  mapProjectRow,
  mapRoomRow,
  mapRunRow,
} from '../db';
import type { DbRow } from '../db';

const MAX_DOC_BYTES = 200 * 1024; // 单份背景资料严格限制 <= 200KB（#11 红队裁决）

const PresetTypeSchema = z.enum([
  'generic_brief',
  'article_longform',
  'short_video_script',
  'xiaohongshu_note',
  'product_prd',
]);

const ReferenceDocInputSchema = z.object({
  refId: z.string().optional(),
  title: z.string().trim().min(1, '资料标题不能为空').max(120),
  content: z
    .string()
    .min(1, '资料内容不能为空')
    .refine((val) => Buffer.byteLength(val, 'utf8') <= MAX_DOC_BYTES, {
      message: '单份背景资料不可超过 200KB',
    }),
  sourceType: z.enum(['user_upload', 'web_verified', 'model_hypothesis']).optional(),
  credibility: z.enum(['high', 'medium', 'unverified_needs_check']).optional(),
  createdAt: z.string().optional(),
});

const CreateProjectSchema = z.object({
  title: z.string().trim().min(1, '请填写项目名称').max(100),
  goal: z.string().trim().max(2000).optional(),
  outputPreset: PresetTypeSchema.optional(),
  constraints: z.array(z.string().trim().min(1)).max(30).optional(),
  referenceDocs: z.array(ReferenceDocInputSchema).max(20).optional(),
});

const UpdateProjectSchema = CreateProjectSchema.partial().extend({
  rollingMemoryMd: z.string().max(10000).optional(),
});

function normalizeReferenceDocs(
  inputs: Array<z.infer<typeof ReferenceDocInputSchema>>,
): ReferenceDoc[] {
  const now = new Date().toISOString();
  return inputs.map((d) => ({
    refId: d.refId || `ref_${ulid()}`,
    title: d.title,
    content: d.content,
    sourceType: d.sourceType ?? 'user_upload',
    credibility: d.credibility ?? 'high',
    sizeBytes: Buffer.byteLength(d.content, 'utf8'),
    createdAt: d.createdAt || now,
  }));
}

export function createProjectsRouter(): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const db = getDb();
    const rows = db
      .prepare('SELECT * FROM projects ORDER BY updated_at DESC')
      .all() as DbRow[];
    return c.json(rows.map(mapProjectRow));
  });

  app.post('/', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = CreateProjectSchema.safeParse(raw);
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
    const id = `proj_${ulid()}`;
    const now = new Date().toISOString();
    const docs = normalizeReferenceDocs(input.referenceDocs ?? []);

    const db = getDb();
    db.prepare(
      `INSERT INTO projects (
        id, title, goal, output_preset, constraints_json,
        reference_docs_json, rolling_memory_md, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)`,
    ).run(
      id,
      input.title,
      input.goal ?? '',
      input.outputPreset ?? 'generic_brief',
      JSON.stringify(input.constraints ?? []),
      JSON.stringify(docs),
      now,
      now,
    );

    const created = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as DbRow;
    return c.json(mapProjectRow(created), 201);
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const pRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | DbRow
      | undefined;
    if (!pRow) {
      return c.json({ error: '项目不存在', code: 'NOT_FOUND' }, 404);
    }

    const project = mapProjectRow(pRow);
    const roomRows = db
      .prepare('SELECT * FROM rooms WHERE project_id = ? ORDER BY updated_at DESC')
      .all(id) as DbRow[];
    const rooms = roomRows.map((rr) => {
      const room = mapRoomRow(rr);
      const latestRunRow = db
        .prepare('SELECT * FROM runs WHERE room_id = ? ORDER BY started_at DESC LIMIT 1')
        .get(room.id) as DbRow | undefined;
      room.latestRun = latestRunRow ? mapRunRow(latestRunRow) : null;
      return room;
    });

    const packRows = db
      .prepare('SELECT * FROM handoff_packs WHERE project_id = ? ORDER BY updated_at DESC')
      .all(id) as DbRow[];
    const handoffPacks = packRows.map(mapHandoffPackRow);

    return c.json({ project, rooms, handoffPacks });
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const existingRow = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
      | DbRow
      | undefined;
    if (!existingRow) {
      return c.json({ error: '项目不存在', code: 'NOT_FOUND' }, 404);
    }

    const raw = await c.req.json().catch(() => null);
    const parsed = UpdateProjectSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues.map((i) => i.message).join('；'),
          code: 'VALIDATION_ERROR',
        },
        400,
      );
    }

    const prev = mapProjectRow(existingRow);
    const input = parsed.data;
    const nextDocs =
      input.referenceDocs !== undefined
        ? normalizeReferenceDocs(input.referenceDocs)
        : prev.referenceDocs;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE projects
       SET title = ?, goal = ?, output_preset = ?, constraints_json = ?,
           reference_docs_json = ?, rolling_memory_md = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.title ?? prev.title,
      input.goal ?? prev.goal,
      input.outputPreset ?? prev.outputPreset,
      JSON.stringify(input.constraints ?? prev.constraints),
      JSON.stringify(nextDocs),
      input.rollingMemoryMd ?? prev.rollingMemoryMd,
      now,
      id,
    );

    const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as DbRow;
    return c.json(mapProjectRow(updated));
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const db = getDb();
    const res = db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    if (Number(res.changes) === 0) {
      return c.json({ error: '项目不存在', code: 'NOT_FOUND' }, 404);
    }
    return c.json({ ok: true, id });
  });

  return app;
}
