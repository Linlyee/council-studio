/**
 * 内置 MCP Server（Model Context Protocol — Streamable HTTP JSON-RPC 2.0）
 *
 * 挂接路径：`/mcp`
 * 专供 Antigravity 及任意支持 Streamable HTTP 的 MCP 客户端直连读取决策方案、
 * 校验创作草稿红线与回流局部修订反馈。
 */
import crypto from 'node:crypto';
import { Hono } from 'hono';
import type { CreationFeedbackInput, HandoffPackDTO, HandoffStatus } from '../../../shared/types';
import {
  buildHandoffSectionView,
  buildHandoffSummaryView,
  getHandoffPackById,
  getLatestHandoffPack,
  listHandoffPacks,
  loadHandoffRenderContext,
} from './compiler';
import { recordCreationFeedback, validateDraftAgainstHandoff } from './validator';

const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'] as const;
const SERVER_INFO = {
  name: 'council-studio',
  version: '1.0.0',
};

const SERVER_INSTRUCTIONS = `你已连接到 Council Studio（智策工坊）多模型协同决策平台。
推荐内容创作工作流：
1. 调用 list_handoffs 或直接读取资源 council://handoffs/latest/brief 查看最新决策方案；
2. 动笔前调用 get_creation_prompt（或使用 Prompt create_from_handoff）获取编译版创作指令，务必遵守 <hard_constraints> 与 <negative_constraints>；
3. 成稿后调用 validate_draft_against_handoff 对照方案红线、字数限制与已否决角度自动质检；
4. 若创作中发现缺素材、逻辑断层或约束冲突，调用 submit_creation_feedback 生成定向修订指令回流讨论室。`;

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface JsonRpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

function makeError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: data !== undefined ? { code, message, data } : { code, message },
  };
}

function makeResult(id: string | number | null, result: unknown): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    result,
  };
}

function makeToolSuccess(text: string, structuredContent?: unknown) {
  return {
    content: [{ type: 'text', text }],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
    isError: false,
  };
}

function makeToolError(message: string) {
  return {
    content: [{ type: 'text', text: message }],
    isError: true,
  };
}

function resolvePackByIdOrLatest(packId?: string): HandoffPackDTO | null {
  const cleaned = packId?.trim();
  if (!cleaned || cleaned.toLowerCase() === 'latest') {
    return getLatestHandoffPack({ preferApproved: true });
  }
  return getHandoffPackById(cleaned);
}

// ==================== MCP 元数据声明 ====================

const MCP_TOOLS = [
  {
    name: 'list_handoffs',
    description:
      '列出 Council Studio 中已生成的决策交付包（DCHP v1.0），支持按项目、房间或状态筛选。',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: {
          type: 'string',
          description: '可选：按项目 ID 筛选',
        },
        room_id: {
          type: 'string',
          description: '可选：按讨论室 ID 筛选',
        },
        status: {
          type: 'string',
          enum: ['draft', 'approved', 'superseded'],
          description: '可选：按交付包状态筛选',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          default: 10,
          description: '最多返回条数，默认 10',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_handoff_pack',
    description:
      '按渐进式粒度读取决策交付包：summary（极简概览）、full（完整 DCHP JSON 与方案书）或 section（仅单章大纲与关联证据，省 Token）。不传 pack_id 默认取最新定稿。',
    inputSchema: {
      type: 'object',
      properties: {
        pack_id: {
          type: 'string',
          description: '交付包 ID；省略或传 "latest" 自动读取最新方案',
        },
        view: {
          type: 'string',
          enum: ['summary', 'full', 'section'],
          default: 'summary',
          description: '返回粒度视图',
        },
        section_id: {
          type: 'string',
          description: '当 view="section" 时必填，例如 sec_01',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'get_creation_prompt',
    description:
      '直接获取为 Antigravity 深度优化的编译版创作执行指令（CREATION_PROMPT.md），包含首尾高注意力约束、防否决项复活清单与 <reference_data> 隔离素材。',
    inputSchema: {
      type: 'object',
      properties: {
        pack_id: {
          type: 'string',
          description: '交付包 ID；省略或传 "latest" 自动读取最新方案',
        },
        include_decision_log: {
          type: 'boolean',
          default: false,
          description: '是否附带完整决策采纳/否决审计日志（默认关闭以防上下文噪声）',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'validate_draft_against_handoff',
    description:
      '对照决策包的硬约束（字数/必含/禁词）、已否决角度（防否决项复活）、禁用 AI 套话、大纲章节覆盖与未核实素材风险，对创作草稿进行自动质检并给出逐条修正建议。',
    inputSchema: {
      type: 'object',
      required: ['draft_text'],
      properties: {
        pack_id: {
          type: 'string',
          description: '交付包 ID；省略或传 "latest" 自动对照最新方案',
        },
        draft_text: {
          type: 'string',
          description: '待质检的创作草稿正文',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'submit_creation_feedback',
    description:
      '创作过程中遇到缺素材、逻辑断层、约束冲突或需要讨论组复审初稿时，将结构化反馈回传至 Council Studio，并返回可直接发回讨论室的增量修订指令。',
    inputSchema: {
      type: 'object',
      required: ['feedback_type', 'creator_notes'],
      properties: {
        pack_id: {
          type: 'string',
          description: '原交付包 ID；省略或传 "latest" 自动关联最新方案',
        },
        feedback_type: {
          type: 'string',
          enum: [
            'missing_evidence',
            'logic_gap',
            'constraint_conflict',
            'style_mismatch',
            'draft_review_request',
          ],
          description: '反馈分类',
        },
        affected_section_ids: {
          type: 'array',
          items: { type: 'string' },
          description: '受影响的章节 ID 列表（如 ["sec_02"]）',
        },
        creator_notes: {
          type: 'string',
          description: '具体卡点说明与期望调整方向',
        },
        draft_excerpt: {
          type: 'string',
          description: '可选：受影响的局部草稿片段',
        },
      },
      additionalProperties: false,
    },
  },
];

const MCP_RESOURCE_TEMPLATES = [
  {
    uriTemplate: 'council://handoffs/{packId}/brief',
    name: '决策方案书 (BRIEF.md)',
    description: '指定交付包的人类可读完整方案书（Markdown）',
    mimeType: 'text/markdown',
  },
  {
    uriTemplate: 'council://handoffs/{packId}/schema',
    name: 'DCHP v1.0 协议载荷 (handoff.json)',
    description: '指定交付包的机器友好 JSON 唯一事实源',
    mimeType: 'application/json',
  },
  {
    uriTemplate: 'council://handoffs/{packId}/decisions',
    name: '决策审计、任务状态与信号留痕 (DECISION_LOG.md)',
    description:
      '指定交付包的完整角色参会、采纳/否决、圆桌白板演进、自定义任务执行状态表与董事长标亮信号留痕',
    mimeType: 'text/markdown',
  },
];

const MCP_PROMPTS = [
  {
    name: 'create_from_handoff',
    description:
      '加载指定（或最新）Council Studio 决策交付包，自动拼装 Antigravity 最佳创作上下文与执行自检指令。',
    arguments: [
      {
        name: 'pack_id',
        description: '可选：交付包 ID，不填默认取最新定稿方案',
        required: false,
      },
      {
        name: 'style_override',
        description: '可选：临时覆盖或补充的语气/篇幅/平台要求',
        required: false,
      },
    ],
  },
];

// ==================== 方法分发处理 ====================

function handleToolsCall(
  name: string,
  args: Record<string, unknown>,
) {
  switch (name) {
    case 'list_handoffs': {
      const projectId =
        typeof args.project_id === 'string' && args.project_id.trim()
          ? args.project_id.trim()
          : undefined;
      const roomId =
        typeof args.room_id === 'string' && args.room_id.trim()
          ? args.room_id.trim()
          : undefined;
      const statusRaw =
        typeof args.status === 'string' && args.status.trim()
          ? args.status.trim()
          : undefined;
      const status =
        statusRaw === 'draft' ||
        statusRaw === 'approved' ||
        statusRaw === 'superseded'
          ? (statusRaw as HandoffStatus)
          : undefined;
      const limit =
        typeof args.limit === 'number' && Number.isFinite(args.limit)
          ? Math.min(Math.max(Math.floor(args.limit), 1), 50)
          : 10;

      const packs = listHandoffPacks({ projectId, roomId, status, limit });
      const items = packs.map(buildHandoffSummaryView);
      const summaryText =
        items.length === 0
          ? '当前暂无符合条件的决策交付包。请先在 Council Studio 讨论室完成一次收敛生成。'
          : [
              `共找到 ${items.length} 个决策交付包：`,
              ...items.map(
                (p, i) =>
                  `${i + 1}. [${p.id}] ${p.title} (v${p.revision} · ${p.status} · ${p.presetType}) — 主论点：${p.thesis}`,
              ),
            ].join('\n');

      return makeToolSuccess(summaryText, { total: items.length, items });
    }

    case 'get_handoff_pack': {
      const packId = typeof args.pack_id === 'string' ? args.pack_id : undefined;
      const pack = resolvePackByIdOrLatest(packId);
      if (!pack) {
        return makeToolError(
          packId
            ? `未找到交付包：${packId}`
            : '当前尚无任何可用的决策交付包。',
        );
      }

      const view =
        typeof args.view === 'string' ? args.view.trim().toLowerCase() : 'summary';

      if (view === 'section') {
        const sectionId =
          typeof args.section_id === 'string' ? args.section_id.trim() : '';
        if (!sectionId) {
          return makeToolError(
            `view="section" 时必须提供 section_id。当前可用章节：${pack.payload.structure.sections.map((s) => `${s.section_id}(${s.title})`).join(', ')}`,
          );
        }
        const sectionData = buildHandoffSectionView(pack, sectionId);
        if (!sectionData) {
          return makeToolError(
            `交付包 ${pack.id} 中不存在章节 ${sectionId}。可用章节：${pack.payload.structure.sections.map((s) => s.section_id).join(', ')}`,
          );
        }
        return makeToolSuccess(JSON.stringify(sectionData, null, 2), sectionData);
      }

      if (view === 'full') {
        const ctx = loadHandoffRenderContext(pack.roomId, pack.runId);
        const customTasks = (ctx?.roomTasks ?? []).map((t) => ({
          id: t.id,
          title: t.title,
          priority: t.priority,
          status: t.status,
          origin: t.origin,
          assignee: t.assigneeRoleName || (t.assigneeRoleId ? t.assigneeRoleId : '全体合伙人共议'),
          merged_to_board: t.mergedToBoard,
          output_summary: t.outputSummary,
        }));
        const humanSignals = ctx?.humanSignals ?? [];
        const fullData = {
          pack_id: pack.id,
          revision: pack.revision,
          status: pack.status,
          exported_workspace_path: pack.exportedWorkspacePath,
          payload: pack.payload,
          brief_md: pack.briefMd,
          ...(customTasks.length > 0 ? { custom_tasks: customTasks } : {}),
          ...(humanSignals.length > 0 ? { human_signals: humanSignals } : {}),
        };
        return makeToolSuccess(JSON.stringify(fullData, null, 2), fullData);
      }

      const ctx = loadHandoffRenderContext(pack.roomId, pack.runId);
      const roomTasks = ctx?.roomTasks ?? [];
      const humanSignals = ctx?.humanSignals ?? [];
      const summary = {
        ...buildHandoffSummaryView(pack),
        ...(roomTasks.length > 0
          ? {
              customTasksSummary: {
                total: roomTasks.length,
                done: roomTasks.filter((t) => t.status === 'DONE').length,
                todo: roomTasks.filter((t) => t.status === 'TODO' || t.status === 'RUNNING').length,
                mergedToBoard: roomTasks.filter((t) => t.mergedToBoard).length,
                items: roomTasks.map((t) => ({
                  id: t.id,
                  priority: t.priority,
                  title: t.title,
                  status: t.status,
                  mergedToBoard: t.mergedToBoard,
                })),
              },
            }
          : {}),
        ...(humanSignals.length > 0 ? { humanSignals } : {}),
      };
      return makeToolSuccess(JSON.stringify(summary, null, 2), summary);
    }

    case 'get_creation_prompt': {
      const packId = typeof args.pack_id === 'string' ? args.pack_id : undefined;
      const pack = resolvePackByIdOrLatest(packId);
      if (!pack) {
        return makeToolError(
          packId
            ? `未找到交付包：${packId}`
            : '当前尚无任何可用的决策交付包。',
        );
      }
      const includeLog = args.include_decision_log === true;
      const text = includeLog
        ? `${pack.creationPromptMd}\n\n---\n\n${pack.decisionLogMd}`
        : pack.creationPromptMd;

      return makeToolSuccess(text, {
        pack_id: pack.id,
        revision: pack.revision,
        status: pack.status,
        preset_type: pack.presetType,
        title: pack.title,
      });
    }

    case 'validate_draft_against_handoff': {
      const packId = typeof args.pack_id === 'string' ? args.pack_id : undefined;
      const draftText =
        typeof args.draft_text === 'string' ? args.draft_text.trim() : '';
      if (!draftText) {
        return makeToolError('参数 draft_text 不能为空，请传入待校验的草稿正文。');
      }
      const pack = resolvePackByIdOrLatest(packId);
      if (!pack) {
        return makeToolError(
          packId
            ? `未找到交付包：${packId}`
            : '当前尚无任何可用的决策交付包。',
        );
      }

      const report = validateDraftAgainstHandoff(pack, draftText);
      const lines: string[] = [
        `# 草稿合规质检报告 · ${report.title} (v${report.revision})`,
        `- **结论**：${report.passed ? '✅ 通过' : '❌ 未通过'}（综合分：${report.score}/100）`,
        `- **摘要**：${report.summary}`,
        `- **字数统计**：有效字数 ${report.stats.nonWhitespaceChars} 字，共 ${report.stats.paragraphCount} 段`,
      ];
      if (report.violations.length > 0) {
        lines.push('', '## 检出问题清单');
        for (const [idx, v] of report.violations.entries()) {
          const tag = v.severity === 'blocker' ? '[BLOCKER]' : '[WARNING]';
          lines.push(
            `${idx + 1}. ${tag} (${v.category}) 规则：${v.rule}\n   - 建议：${v.suggestion}${v.excerpt ? `\n   - 命中片段：${v.excerpt}` : ''}`,
          );
        }
      }
      lines.push('', '## 章节大纲覆盖情况');
      for (const cov of report.sectionCoverage) {
        lines.push(
          `- ${cov.covered ? '✅' : '⚠️'} [${cov.sectionId}] ${cov.title}${cov.matchedKeywords.length ? `（命中：${cov.matchedKeywords.join(', ')}）` : ''}`,
        );
      }

      return makeToolSuccess(lines.join('\n'), report);
    }

    case 'submit_creation_feedback': {
      const packId = typeof args.pack_id === 'string' ? args.pack_id : undefined;
      const pack = resolvePackByIdOrLatest(packId);
      if (!pack) {
        return makeToolError(
          packId
            ? `未找到交付包：${packId}`
            : '当前尚无任何可用的决策交付包。',
        );
      }

      const feedbackType = args.feedback_type;
      const validTypes = [
        'missing_evidence',
        'logic_gap',
        'constraint_conflict',
        'style_mismatch',
        'draft_review_request',
      ];
      if (typeof feedbackType !== 'string' || !validTypes.includes(feedbackType)) {
        return makeToolError(
          `无效的 feedback_type，必须是以下之一：${validTypes.join(', ')}`,
        );
      }

      const creatorNotes =
        typeof args.creator_notes === 'string' ? args.creator_notes.trim() : '';
      if (!creatorNotes) {
        return makeToolError('参数 creator_notes 不能为空。');
      }

      const affectedSectionIds = Array.isArray(args.affected_section_ids)
        ? args.affected_section_ids.filter(
            (s): s is string => typeof s === 'string' && s.trim().length > 0,
          )
        : undefined;

      const draftExcerpt =
        typeof args.draft_excerpt === 'string' ? args.draft_excerpt : undefined;

      const recorded = recordCreationFeedback(pack, {
        feedbackType: feedbackType as CreationFeedbackInput['feedbackType'],
        affectedSectionIds,
        creatorNotes,
        draftExcerpt,
      });

      const responseText = [
        recorded.message,
        '',
        '建议直接发回讨论室的定向修订指令：',
        '---',
        recorded.suggestedPrompt,
      ].join('\n');

      return makeToolSuccess(responseText, recorded);
    }

    default:
      return null;
  }
}

function handleResourcesList() {
  const resources: Array<{
    uri: string;
    name: string;
    description: string;
    mimeType: string;
  }> = [
    {
      uri: 'council://handoffs/latest/brief',
      name: '最新决策方案书 (LATEST BRIEF.md)',
      description: '最新已定稿（或最新草稿）决策交付包的人类可读方案书',
      mimeType: 'text/markdown',
    },
    {
      uri: 'council://handoffs/latest/schema',
      name: '最新 DCHP v1.0 协议载荷 (LATEST handoff.json)',
      description: '最新交付包的机器友好 JSON Schema 载荷',
      mimeType: 'application/json',
    },
  ];

  const recentPacks = listHandoffPacks({ limit: 15 });
  for (const pack of recentPacks) {
    resources.push(
      {
        uri: `council://handoffs/${pack.id}/brief`,
        name: `[v${pack.revision}] ${pack.title} · BRIEF.md`,
        description: `${pack.status} · ${pack.presetType} 方案书`,
        mimeType: 'text/markdown',
      },
      {
        uri: `council://handoffs/${pack.id}/schema`,
        name: `[v${pack.revision}] ${pack.title} · handoff.json`,
        description: `${pack.status} · DCHP v1.0 机器协议`,
        mimeType: 'application/json',
      },
      {
        uri: `council://handoffs/${pack.id}/decisions`,
        name: `[v${pack.revision}] ${pack.title} · DECISION_LOG.md`,
        description: '角色采纳/否决与分歧审计日志',
        mimeType: 'text/markdown',
      },
    );
  }

  return { resources };
}

function handleResourceRead(uri: string):
  | { ok: true; contents: Array<{ uri: string; mimeType: string; text: string }> }
  | { ok: false; code: number; message: string } {
  const match = uri.match(
    /^council:\/\/handoffs\/([^/]+)\/(brief|schema|decisions|prompt)$/,
  );
  if (!match) {
    return {
      ok: false,
      code: -32602,
      message: `不支持的资源 URI：${uri}。合法格式如 council://handoffs/latest/brief`,
    };
  }

  const targetId = match[1];
  const resourceKind = match[2];
  const pack = resolvePackByIdOrLatest(targetId);
  if (!pack) {
    return {
      ok: false,
      code: -32002,
      message:
        targetId === 'latest'
          ? '当前尚无任何已生成的决策交付包'
          : `未找到交付包：${targetId}`,
    };
  }

  if (resourceKind === 'schema') {
    return {
      ok: true,
      contents: [
        {
          uri,
          mimeType: 'application/json',
          text: JSON.stringify(pack.payload, null, 2),
        },
      ],
    };
  }

  if (resourceKind === 'decisions') {
    return {
      ok: true,
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: pack.decisionLogMd,
        },
      ],
    };
  }

  if (resourceKind === 'prompt') {
    return {
      ok: true,
      contents: [
        {
          uri,
          mimeType: 'text/markdown',
          text: pack.creationPromptMd,
        },
      ],
    };
  }

  return {
    ok: true,
    contents: [
      {
        uri,
        mimeType: 'text/markdown',
        text: pack.briefMd,
      },
    ],
  };
}

function handlePromptGet(
  name: string,
  args: Record<string, unknown>,
):
  | { ok: true; result: unknown }
  | { ok: false; code: number; message: string } {
  if (name !== 'create_from_handoff') {
    return { ok: false, code: -32602, message: `未知 Prompt：${name}` };
  }

  const packId = typeof args.pack_id === 'string' ? args.pack_id : undefined;
  const styleOverride =
    typeof args.style_override === 'string' ? args.style_override.trim() : '';
  const pack = resolvePackByIdOrLatest(packId);
  if (!pack) {
    return {
      ok: false,
      code: -32602,
      message: packId
        ? `未找到交付包：${packId}`
        : '当前尚无可用交付包，请先在 Council Studio 生成方案。',
    };
  }

  const extraSection = styleOverride
    ? `\n\n<user_style_override>\n用户本次临时补充/覆盖的风格与要求：\n${styleOverride}\n</user_style_override>`
    : '';

  return {
    ok: true,
    result: {
      description: `基于 Council Studio 交付包 ${pack.id} (v${pack.revision})「${pack.title}」启动创作`,
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text: `${pack.creationPromptMd}${extraSection}`,
          },
        },
      ],
    },
  };
}

function processSingleJsonRpc(
  req: JsonRpcRequest,
): { response: JsonRpcResponse | null; sessionId?: string } {
  if (!req || typeof req !== 'object' || req.jsonrpc !== '2.0' || typeof req.method !== 'string') {
    return {
      response: makeError(
        req?.id ?? null,
        -32600,
        'Invalid Request: 必须提供 jsonrpc="2.0" 与 method 字段',
      ),
    };
  }

  const isNotification = req.id === undefined;
  const id = req.id ?? null;
  const params =
    req.params && typeof req.params === 'object' ? req.params : {};

  // MCP 通知类消息无需响应载荷
  if (
    req.method === 'notifications/initialized' ||
    req.method.startsWith('notifications/')
  ) {
    return { response: isNotification ? null : makeResult(id, {}) };
  }

  switch (req.method) {
    case 'initialize': {
      const requestedVersion =
        typeof params.protocolVersion === 'string'
          ? params.protocolVersion
          : SUPPORTED_PROTOCOL_VERSIONS[0];
      const negotiatedVersion = (
        SUPPORTED_PROTOCOL_VERSIONS as readonly string[]
      ).includes(requestedVersion)
        ? requestedVersion
        : SUPPORTED_PROTOCOL_VERSIONS[0];

      const sessionId = `cs_mcp_${crypto.randomBytes(12).toString('hex')}`;
      return {
        sessionId,
        response: makeResult(id, {
          protocolVersion: negotiatedVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: false, listChanged: false },
            prompts: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions: SERVER_INSTRUCTIONS,
        }),
      };
    }

    case 'ping':
      return { response: makeResult(id, {}) };

    case 'tools/list':
      return { response: makeResult(id, { tools: MCP_TOOLS }) };

    case 'tools/call': {
      const toolName = typeof params.name === 'string' ? params.name : '';
      const toolArgs =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        return {
          response: makeError(id, -32602, 'tools/call 缺少 name 参数'),
        };
      }
      const toolResult = handleToolsCall(toolName, toolArgs);
      if (!toolResult) {
        return {
          response: makeError(id, -32601, `未知 MCP Tool：${toolName}`),
        };
      }
      return { response: makeResult(id, toolResult) };
    }

    case 'resources/list':
      return { response: makeResult(id, handleResourcesList()) };

    case 'resources/templates/list':
      return {
        response: makeResult(id, { resourceTemplates: MCP_RESOURCE_TEMPLATES }),
      };

    case 'resources/read': {
      const uri = typeof params.uri === 'string' ? params.uri.trim() : '';
      if (!uri) {
        return {
          response: makeError(id, -32602, 'resources/read 缺少 uri 参数'),
        };
      }
      const res = handleResourceRead(uri);
      if (!res.ok) {
        return { response: makeError(id, res.code, res.message) };
      }
      return { response: makeResult(id, { contents: res.contents }) };
    }

    case 'prompts/list':
      return { response: makeResult(id, { prompts: MCP_PROMPTS }) };

    case 'prompts/get': {
      const promptName = typeof params.name === 'string' ? params.name : '';
      const promptArgs =
        params.arguments && typeof params.arguments === 'object'
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!promptName) {
        return {
          response: makeError(id, -32602, 'prompts/get 缺少 name 参数'),
        };
      }
      const res = handlePromptGet(promptName, promptArgs);
      if (!res.ok) {
        return { response: makeError(id, res.code, res.message) };
      }
      return { response: makeResult(id, res.result) };
    }

    default:
      if (isNotification) return { response: null };
      return {
        response: makeError(id, -32601, `Method not found: ${req.method}`),
      };
  }
}

// ==================== Hono Router 导出 ====================

export function createMcpRouter(): Hono {
  const app = new Hono();

  // 支持 CORS 预检与 MCP 标准自定义请求头
  app.use('*', async (c, next) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    c.header(
      'Access-Control-Allow-Headers',
      'Content-Type, Accept, Mcp-Session-Id, MCP-Protocol-Version, Authorization',
    );
    c.header('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (c.req.method === 'OPTIONS') {
      return c.body(null, 204);
    }
    await next();
  });

  app.get('/', (c) => {
    return c.json({
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      transport: 'streamable-http',
      protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
      usage: '请通过 POST /mcp 发送 JSON-RPC 2.0 请求（兼容 Antigravity MCP Streamable HTTP 客户端）。',
    });
  });

  app.delete('/', (c) => {
    return c.body(null, 204);
  });

  app.post('/', async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return c.json(
        makeError(null, -32700, 'Parse error: 请求体不是合法 JSON'),
        400,
      );
    }

    const incomingSessionId = c.req.header('mcp-session-id');

    // 支持 JSON-RPC Batch 请求
    if (Array.isArray(body)) {
      if (body.length === 0) {
        return c.json(makeError(null, -32600, 'Invalid Request: 空批次数组'), 400);
      }
      const responses: JsonRpcResponse[] = [];
      let assignedSessionId: string | undefined;
      for (const item of body) {
        const out = processSingleJsonRpc(item as JsonRpcRequest);
        if (out.sessionId) assignedSessionId = out.sessionId;
        if (out.response) responses.push(out.response);
      }
      const sessionId = assignedSessionId || incomingSessionId;
      if (sessionId) {
        c.header('Mcp-Session-Id', sessionId);
      }
      if (responses.length === 0) {
        return c.body(null, 202);
      }
      return c.json(responses, 200);
    }

    const out = processSingleJsonRpc(body as JsonRpcRequest);
    const sessionId = out.sessionId || incomingSessionId;
    if (sessionId) {
      c.header('Mcp-Session-Id', sessionId);
    }
    if (!out.response) {
      return c.body(null, 202);
    }
    return c.json(out.response, 200);
  });

  return app;
}
