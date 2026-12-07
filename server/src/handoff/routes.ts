/**
 * Handoffs REST API 路由（挂接路径：/api/handoffs）
 *
 * 严格对齐 server/src/handoff/contract.ts 与前端 client/src/lib/api.ts。
 */
import path from 'node:path';
import { Hono } from 'hono';
import { z } from 'zod';
import type { HandoffStatus } from '../../../shared/types';
import { getAppSettings } from '../db/index';
import {
  approveHandoffPack,
  buildHandoffSectionView,
  buildHandoffSummaryView,
  getHandoffPackById,
  listHandoffPacks,
  updateHandoffPackContent,
} from './compiler';
import { recordCreationFeedback, validateDraftAgainstHandoff } from './validator';
import { syncHandoffToWorkspace } from './workspaceSync';
import { buildHandoffZip } from './zipBuilder';

const StatusEnum = z.enum(['draft', 'approved', 'superseded']);

const ApproveBodySchema = z
  .object({
    syncWorkspace: z.boolean().optional(),
    workspaceDir: z.string().trim().min(1).optional(),
  })
  .optional();

const SyncBodySchema = z
  .object({
    workspaceDir: z.string().trim().min(1).optional(),
  })
  .optional();

const FeedbackBodySchema = z.object({
  feedbackType: z.enum([
    'missing_evidence',
    'logic_gap',
    'constraint_conflict',
    'style_mismatch',
    'draft_review_request',
  ]),
  affectedSectionIds: z.array(z.string().trim().min(1)).optional(),
  creatorNotes: z.string().trim().min(1, '请填写具体创作反馈或卡点说明'),
  draftExcerpt: z.string().optional(),
});

const ValidateDraftBodySchema = z.object({
  draftText: z.string().trim().min(1, '请提供待校验的草稿正文'),
});

const UpdateHandoffContentBodySchema = z
  .object({
    title: z.string().trim().min(1, '方案标题不能为空').max(160).optional(),
    briefMd: z.string().max(120_000, '方案正文超过长度上限').optional(),
    creationPromptMd: z.string().max(120_000, '执行提示词超过长度上限').optional(),
  })
  .refine(
    (data) =>
      data.title !== undefined ||
      data.briefMd !== undefined ||
      data.creationPromptMd !== undefined,
    { message: '请至少提供 title、briefMd 或 creationPromptMd 之一' },
  );

function resolveMcpEndpointUrl(
  requestUrl: string,
  hostHeader?: string | null,
  protoHeader?: string | null,
): string {
  const port = process.env.PORT?.trim() || '3001';
  const rawHost = hostHeader?.trim();
  if (rawHost) {
    const lowerHost = rawHost.toLowerCase();
    const isLocalHost =
      lowerHost.startsWith('localhost:') ||
      lowerHost === 'localhost' ||
      lowerHost.startsWith('127.0.0.1:') ||
      lowerHost === '127.0.0.1';
    if (!isLocalHost) {
      const proto = protoHeader?.split(',')[0]?.trim() || 'http';
      return `${proto}://${rawHost}/mcp`;
    }
  }
  try {
    const parsed = new URL(requestUrl);
    if (
      parsed.hostname !== 'localhost' &&
      parsed.hostname !== '127.0.0.1'
    ) {
      return `${parsed.protocol}//${parsed.host}/mcp`;
    }
  } catch {
    // 回退到标准本机后端端口
  }
  return `http://127.0.0.1:${port}/mcp`;
}

export function createHandoffsRouter(): Hono {
  const app = new Hono();

  /**
   * GET /api/handoffs — 列出交付包（支持 ?projectId=&roomId=&status=&limit=）
   */
  app.get('/', (c) => {
    const projectId = c.req.query('projectId')?.trim() || undefined;
    const roomId = c.req.query('roomId')?.trim() || undefined;
    const statusRaw = c.req.query('status')?.trim();
    const limitRaw = c.req.query('limit');

    let status: HandoffStatus | undefined;
    if (statusRaw) {
      const parsedStatus = StatusEnum.safeParse(statusRaw);
      if (!parsedStatus.success) {
        return c.json(
          { error: `无效的 status 参数：${statusRaw}`, code: 'INVALID_STATUS' },
          400,
        );
      }
      status = parsedStatus.data;
    }

    const limit = limitRaw ? Number(limitRaw) : undefined;
    const handoffs = listHandoffPacks({
      projectId,
      roomId,
      status,
      limit: Number.isFinite(limit) ? limit : 50,
    });

    return c.json({
      handoffs,
      total: handoffs.length,
    });
  });

  /**
   * GET /api/handoffs/mcp-config — 返回适配当前服务地址的 Antigravity MCP 配置片段
   * 注意：必须注册在 `/:packId` 之前！
   */
  app.get('/mcp-config', (c) => {
    const settings = getAppSettings();
    const mcpUrl = resolveMcpEndpointUrl(
      c.req.url,
      c.req.header('x-forwarded-host') || c.req.header('host'),
      c.req.header('x-forwarded-proto'),
    );

    const serverName = 'council-studio';
    const mcpConfigJson = {
      mcpServers: {
        [serverName]: {
          serverUrl: mcpUrl,
        },
      },
    };

    const snippet = JSON.stringify(mcpConfigJson, null, 2);
    const normalizedWorkspace = path
      .resolve(settings.antigravityWorkspaceDir)
      .replace(/\\/g, '/');

    return c.json({
      mcpUrl,
      endpoint: mcpUrl,
      serverName,
      transport: 'streamable-http',
      protocolVersions: ['2025-03-26', '2024-11-05'],
      mcpConfigJson,
      config: mcpConfigJson,
      snippet,
      workspaceDir: settings.antigravityWorkspaceDir,
      latestFiles: {
        latestMd: `${normalizedWorkspace}/LATEST.md`,
        latestJson: `${normalizedWorkspace}/LATEST.json`,
      },
      instructions: [
        `方式一（MCP 原生直连）：在 Antigravity 的 MCP 配置文件（mcp_config.json）中合并上方 JSON 片段，保存后刷新 MCP 服务器列表即可直接调用 council-studio 工具。`,
        `方式二（零配置本地目录直读）：点击「写入本地工作区」后，直接在 Antigravity 对话中引用 ${normalizedWorkspace}/LATEST.md 即可开始创作。`,
        `方式三（创作质检与回流）：成稿后在 Antigravity 中调用 validate_draft_against_handoff 核验硬约束与否决项，遇卡点可调用 submit_creation_feedback 回传讨论室修订。`,
      ],
      capabilities: {
        tools: [
          'list_handoffs',
          'get_handoff_pack',
          'get_creation_prompt',
          'validate_draft_against_handoff',
          'submit_creation_feedback',
        ],
        resources: [
          'council://handoffs/latest/brief',
          'council://handoffs/latest/schema',
          'council://handoffs/{packId}/brief',
          'council://handoffs/{packId}/schema',
          'council://handoffs/{packId}/decisions',
        ],
        prompts: ['create_from_handoff'],
      },
    });
  });

  /**
   * GET /api/handoffs/:packId — 获取单个交付包详情（支持 ?view=summary|full|section&sectionId=）
   */
  app.get('/:packId', (c) => {
    const packId = c.req.param('packId');
    const pack = getHandoffPackById(packId);
    if (!pack) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    const view = (c.req.query('view') || 'full').trim().toLowerCase();
    if (view === 'summary') {
      return c.json({
        view: 'summary',
        summary: buildHandoffSummaryView(pack),
      });
    }

    if (view === 'section') {
      const sectionId = c.req.query('sectionId')?.trim() || '';
      if (!sectionId) {
        return c.json(
          {
            error: 'view=section 时必须提供 sectionId 查询参数',
            code: 'MISSING_SECTION_ID',
          },
          400,
        );
      }
      const sectionView = buildHandoffSectionView(pack, sectionId);
      if (!sectionView) {
        return c.json(
          {
            error: `交付包 ${packId} 中未找到章节：${sectionId}`,
            code: 'SECTION_NOT_FOUND',
          },
          404,
        );
      }
      return c.json({
        view: 'section',
        ...sectionView,
      });
    }

    return c.json({ pack });
  });

  /**
   * PATCH /api/handoffs/:packId — 在线直接编辑保存方案标题、正文或通用执行提示词
   */
  app.patch('/:packId', async (c) => {
    const packId = c.req.param('packId');
    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: '请求体不是合法 JSON', code: 'INVALID_JSON' }, 400);
    }

    const parsed = UpdateHandoffContentBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || '参数校验失败',
          code: 'INVALID_PARAMS',
        },
        400,
      );
    }

    const updated = updateHandoffPackContent(packId, parsed.data);
    if (!updated) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    return c.json({ ok: true, pack: updated });
  });

  /**
   * POST /api/handoffs/:packId/approve — 人工定稿（draft -> approved，并可同步本地目录）
   */
  app.post('/:packId/approve', async (c) => {
    const packId = c.req.param('packId');
    let rawBody: unknown = undefined;
    try {
      const text = await c.req.text();
      if (text.trim()) {
        rawBody = JSON.parse(text);
      }
    } catch {
      return c.json({ error: '请求体不是合法 JSON', code: 'INVALID_JSON' }, 400);
    }

    const parsed = ApproveBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || '参数校验失败',
          code: 'INVALID_PARAMS',
        },
        400,
      );
    }

    try {
      const result = await approveHandoffPack(packId, parsed.data ?? {});
      if (!result) {
        return c.json(
          { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
          404,
        );
      }
      return c.json({
        ok: true,
        pack: result.pack,
        workspacePath: result.workspacePath,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '定稿同步失败';
      return c.json({ error: message, code: 'APPROVE_FAILED' }, 500);
    }
  });

  /**
   * POST /api/handoffs/:packId/sync — 立即原子写入 Antigravity 本地目录
   */
  app.post('/:packId/sync', async (c) => {
    const packId = c.req.param('packId');
    const pack = getHandoffPackById(packId);
    if (!pack) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    let rawBody: unknown = undefined;
    try {
      const text = await c.req.text();
      if (text.trim()) {
        rawBody = JSON.parse(text);
      }
    } catch {
      return c.json({ error: '请求体不是合法 JSON', code: 'INVALID_JSON' }, 400);
    }

    const parsed = SyncBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || '参数校验失败',
          code: 'INVALID_PARAMS',
        },
        400,
      );
    }

    try {
      const workspacePath = await syncHandoffToWorkspace(
        pack,
        parsed.data?.workspaceDir,
      );
      const refreshed = getHandoffPackById(packId) ?? {
        ...pack,
        exportedWorkspacePath: workspacePath,
      };
      return c.json({
        ok: true,
        workspacePath,
        pack: refreshed,
        files: [
          path.join(workspacePath, 'CREATION_PROMPT.md'),
          path.join(workspacePath, 'BRIEF.md'),
          path.join(workspacePath, 'handoff.json'),
          path.join(workspacePath, 'DECISION_LOG.md'),
        ],
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : '本地目录写入失败';
      return c.json({ error: message, code: 'WORKSPACE_SYNC_FAILED' }, 500);
    }
  });

  /**
   * GET /api/handoffs/:packId/zip — 下载标准 .zip 交付包
   */
  app.get('/:packId/zip', (c) => {
    const packId = c.req.param('packId');
    const pack = getHandoffPackById(packId);
    if (!pack) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    const archive = buildHandoffZip(pack);
    const asciiFallback = `${pack.id}-v${pack.revision}.zip`;
    const encodedUtf8Name = encodeURIComponent(archive.filename);

    return new Response(Buffer.from(archive.bytes), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodedUtf8Name}`,
        'Content-Length': String(archive.bytes.byteLength),
        'Cache-Control': 'no-store',
      },
    });
  });

  /**
   * POST /api/handoffs/:packId/validate — 校验创作草稿是否满足硬约束与否决项（REST 镜像接口）
   */
  app.post('/:packId/validate', async (c) => {
    const packId = c.req.param('packId');
    const pack = getHandoffPackById(packId);
    if (!pack) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: '请求体不是合法 JSON', code: 'INVALID_JSON' }, 400);
    }

    const parsed = ValidateDraftBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || '参数校验失败',
          code: 'INVALID_PARAMS',
        },
        400,
      );
    }

    const report = validateDraftAgainstHandoff(pack, parsed.data.draftText);
    return c.json(report);
  });

  /**
   * POST /api/handoffs/:packId/feedback — 接收下游创作反馈并生成增量修订提示词
   */
  app.post('/:packId/feedback', async (c) => {
    const packId = c.req.param('packId');
    const pack = getHandoffPackById(packId);
    if (!pack) {
      return c.json(
        { error: `未找到交付包：${packId}`, code: 'HANDOFF_NOT_FOUND' },
        404,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json({ error: '请求体不是合法 JSON', code: 'INVALID_JSON' }, 400);
    }

    const parsed = FeedbackBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return c.json(
        {
          error: parsed.error.issues[0]?.message || '反馈参数校验失败',
          code: 'INVALID_PARAMS',
        },
        400,
      );
    }

    const result = recordCreationFeedback(pack, parsed.data);
    return c.json(result, 201);
  });

  return app;
}
