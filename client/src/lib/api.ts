import type {
  AppSettingsDTO,
  ApprovePlanInput,
  ContinueRoomInput,
  ContinueRoundInput,
  CreateModelProviderInput,
  CreateProjectInput,
  CreateReactionInput,
  CreateRoleInput,
  CreateRoomInput,
  CreateRoomTaskInput,
  CreationFeedbackInput,
  DispatchRoomTaskInput,
  HandoffPackDTO,
  ModelProviderDTO,
  PresetType,
  ProbeProviderResult,
  ProjectDTO,
  ProposalVersion,
  RoleDTO,
  RoomDetailDTO,
  RoomDTO,
  RoomParticipantDTO,
  RoomReactionDTO,
  RoomTaskDTO,
  RunDTO,
  UpdateAppSettingsInput,
  UpdateHandoffContentInput,
  UpdateModelProviderInput,
  UpdateProjectInput,
  UpdateRoleInput,
  UpdateRoomInput,
  UpdateRoomTaskInput,
} from '@shared/types';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const res = await fetch(url, {
    ...init,
    headers,
  });

  const contentType = res.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const body = isJson ? await res.json().catch(() => null) : await res.text().catch(() => '');

  if (!res.ok) {
    const errObj = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
    const message =
      (errObj && typeof errObj.error === 'string' && errObj.error) ||
      (errObj && typeof errObj.message === 'string' && errObj.message) ||
      (typeof body === 'string' && body.trim()) ||
      `请求失败 (HTTP ${res.status})`;
    const code = errObj && typeof errObj.code === 'string' ? errObj.code : undefined;
    throw new ApiError(message, res.status, code);
  }

  return body as T;
}

/** 宽容数组解包：无论后端直接返回 T[] 或 { items/data/<key>: T[] } 均可稳定解析 */
function unwrapArray<T>(raw: unknown, ...keys: string[]): T[] {
  if (Array.isArray(raw)) return raw as T[];
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const k of [...keys, 'items', 'data']) {
      if (Array.isArray(obj[k])) return obj[k] as T[];
    }
  }
  return [];
}

/** 宽容单对象解包 */
function unwrapObject<T>(raw: unknown, ...keys: string[]): T {
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    for (const k of keys) {
      if (obj[k] && typeof obj[k] === 'object') {
        return obj[k] as T;
      }
    }
  }
  return raw as T;
}

export interface McpConfigResponse {
  mcpUrl: string;
  endpoint?: string;
  serverName?: string;
  mcpConfigJson?: Record<string, unknown>;
  config?: Record<string, unknown>;
  snippet?: string;
  workspaceDir?: string;
  instructions?: string[];
  [key: string]: unknown;
}

export interface SyncHandoffResult {
  workspacePath: string;
  pack?: HandoffPackDTO;
}

export interface FeedbackSubmitResult {
  ok?: boolean;
  message?: string;
  suggestedPrompt?: string;
  [key: string]: unknown;
}

export const providersApi = {
  async list(includePrivate = true): Promise<ModelProviderDTO[]> {
    const qs = includePrivate ? '?includePrivate=true' : '';
    const raw = await requestJson<unknown>(`/api/providers${qs}`);
    return unwrapArray<ModelProviderDTO>(raw, 'providers');
  },
  async create(input: CreateModelProviderInput): Promise<ModelProviderDTO> {
    const raw = await requestJson<unknown>('/api/providers', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return unwrapObject<ModelProviderDTO>(raw, 'provider', 'data');
  },
  async update(id: string, input: UpdateModelProviderInput): Promise<ModelProviderDTO> {
    const raw = await requestJson<unknown>(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return unwrapObject<ModelProviderDTO>(raw, 'provider', 'data');
  },
  async remove(id: string): Promise<void> {
    await requestJson(`/api/providers/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  async probe(id: string): Promise<ProbeProviderResult> {
    return requestJson<ProbeProviderResult>(
      `/api/providers/${encodeURIComponent(id)}/probe`,
      { method: 'POST' },
    );
  },
};

export const rolesApi = {
  async list(): Promise<RoleDTO[]> {
    const raw = await requestJson<unknown>('/api/roles');
    return unwrapArray<RoleDTO>(raw, 'roles');
  },
  async create(input: CreateRoleInput): Promise<RoleDTO> {
    const raw = await requestJson<unknown>('/api/roles', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return unwrapObject<RoleDTO>(raw, 'role', 'data');
  },
  async update(id: string, input: UpdateRoleInput): Promise<RoleDTO> {
    const raw = await requestJson<unknown>(`/api/roles/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return unwrapObject<RoleDTO>(raw, 'role', 'data');
  },
  async remove(id: string): Promise<void> {
    await requestJson(`/api/roles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};

export const projectsApi = {
  async list(): Promise<ProjectDTO[]> {
    const raw = await requestJson<unknown>('/api/projects');
    return unwrapArray<ProjectDTO>(raw, 'projects');
  },
  async get(id: string): Promise<{
    project: ProjectDTO;
    rooms?: RoomDTO[];
    handoffPacks?: HandoffPackDTO[];
  }> {
    const raw = await requestJson<unknown>(`/api/projects/${encodeURIComponent(id)}`);
    if (raw && typeof raw === 'object' && 'project' in raw) {
      return raw as { project: ProjectDTO; rooms?: RoomDTO[]; handoffPacks?: HandoffPackDTO[] };
    }
    return { project: raw as ProjectDTO };
  },
  async create(input: CreateProjectInput): Promise<ProjectDTO> {
    const raw = await requestJson<unknown>('/api/projects', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return unwrapObject<ProjectDTO>(raw, 'project', 'data');
  },
  async update(id: string, input: UpdateProjectInput): Promise<ProjectDTO> {
    const raw = await requestJson<unknown>(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return unwrapObject<ProjectDTO>(raw, 'project', 'data');
  },
  async remove(id: string): Promise<void> {
    await requestJson(`/api/projects/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
};

export const roomsApi = {
  async list(projectId?: string): Promise<RoomDTO[]> {
    const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
    const raw = await requestJson<unknown>(`/api/rooms${qs}`);
    return unwrapArray<RoomDTO>(raw, 'rooms');
  },
  async get(id: string): Promise<RoomDetailDTO> {
    const raw = await requestJson<unknown>(`/api/rooms/${encodeURIComponent(id)}`);
    const detail = unwrapObject<RoomDetailDTO>(raw, 'data');
    return {
      room: detail.room,
      project: detail.project ?? null,
      runs: Array.isArray(detail.runs) ? detail.runs : [],
      activeRun: detail.activeRun ?? null,
      subtasks: Array.isArray(detail.subtasks) ? detail.subtasks : [],
      turns: Array.isArray(detail.turns) ? detail.turns : [],
      handoffPacks: Array.isArray(detail.handoffPacks) ? detail.handoffPacks : [],
      tasks: Array.isArray(detail.tasks) ? detail.tasks : [],
      reactions: Array.isArray(detail.reactions) ? detail.reactions : [],
    };
  },
  async create(input: CreateRoomInput): Promise<RoomDetailDTO> {
    const raw = await requestJson<unknown>('/api/rooms', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    if (raw && typeof raw === 'object' && 'room' in raw) {
      const d = raw as Partial<RoomDetailDTO> & { room: RoomDTO; run?: RunDTO | null };
      return {
        room: d.room,
        project: d.project ?? null,
        runs: Array.isArray(d.runs) ? d.runs : d.run ? [d.run] : [],
        activeRun: d.activeRun ?? d.run ?? null,
        subtasks: Array.isArray(d.subtasks) ? d.subtasks : [],
        turns: Array.isArray(d.turns) ? d.turns : [],
        handoffPacks: Array.isArray(d.handoffPacks) ? d.handoffPacks : [],
        tasks: Array.isArray(d.tasks) ? d.tasks : [],
        reactions: Array.isArray(d.reactions) ? d.reactions : [],
      };
    }
    const room = raw as RoomDTO;
    return {
      room,
      project: null,
      runs: [],
      activeRun: null,
      subtasks: [],
      turns: [],
      handoffPacks: [],
      tasks: [],
      reactions: [],
    };
  },
  async update(id: string, input: UpdateRoomInput): Promise<RoomDetailDTO> {
    const raw = await requestJson<unknown>(`/api/rooms/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    if (raw && typeof raw === 'object' && 'room' in raw) {
      const d = raw as Partial<RoomDetailDTO> & { room: RoomDTO; run?: RunDTO | null };
      return {
        room: d.room,
        project: d.project ?? null,
        runs: Array.isArray(d.runs) ? d.runs : d.run ? [d.run] : [],
        activeRun: d.activeRun ?? d.run ?? null,
        subtasks: Array.isArray(d.subtasks) ? d.subtasks : [],
        turns: Array.isArray(d.turns) ? d.turns : [],
        handoffPacks: Array.isArray(d.handoffPacks) ? d.handoffPacks : [],
        tasks: Array.isArray(d.tasks) ? d.tasks : [],
        reactions: Array.isArray(d.reactions) ? d.reactions : [],
      };
    }
    const room = unwrapObject<RoomDTO>(raw, 'room', 'data');
    return {
      room,
      project: null,
      runs: [],
      activeRun: null,
      subtasks: [],
      turns: [],
      handoffPacks: [],
      tasks: [],
      reactions: [],
    };
  },
  async remove(id: string): Promise<void> {
    await requestJson(`/api/rooms/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
  },
  async promote(
    roomId: string,
    input: { title: string; goal?: string; outputPreset?: PresetType; constraints?: string[] },
  ): Promise<{ project: ProjectDTO; room?: RoomDTO }> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/promote`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    if (raw && typeof raw === 'object' && 'project' in raw) {
      return raw as { project: ProjectDTO; room?: RoomDTO };
    }
    return { project: raw as ProjectDTO };
  },
  async startRun(
    roomId: string,
    input: ContinueRoomInput,
  ): Promise<{ run: RunDTO; triggerTurn?: unknown }> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/runs`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    if (raw && typeof raw === 'object' && 'run' in raw) {
      return raw as { run: RunDTO; triggerTurn?: unknown };
    }
    return { run: raw as RunDTO };
  },
  /** 追问/续聊语义别名，与 startRun 共用同一后端端点并透传随身附件 */
  async continueRun(
    roomId: string,
    input: ContinueRoomInput,
  ): Promise<{ run: RunDTO; triggerTurn?: unknown }> {
    return this.startRun(roomId, input);
  },
  async continueRound(
    roomId: string,
    runId: string,
    input: ContinueRoundInput,
  ): Promise<{ ok?: boolean; run?: RunDTO }> {
    return requestJson<{ ok?: boolean; run?: RunDTO }>(
      `/api/rooms/${encodeURIComponent(roomId)}/runs/${encodeURIComponent(runId)}/continue-round`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  async approvePlan(
    roomId: string,
    runId: string,
    input: ApprovePlanInput,
  ): Promise<void> {
    await requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/runs/${encodeURIComponent(runId)}/approve-plan`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
  async abortRun(roomId: string, runId: string): Promise<void> {
    await requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/runs/${encodeURIComponent(runId)}/abort`,
      { method: 'POST' },
    );
  },
  async convergeRun(roomId: string, runId: string): Promise<void> {
    await requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/runs/${encodeURIComponent(runId)}/converge`,
      { method: 'POST' },
    );
  },
  async retrySubtask(
    roomId: string,
    runId: string,
    subtaskId: string,
    providerId?: string,
  ): Promise<void> {
    await requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/runs/${encodeURIComponent(runId)}/subtasks/${encodeURIComponent(subtaskId)}/retry`,
      {
        method: 'POST',
        body: JSON.stringify(providerId ? { providerId } : {}),
      },
    );
  },
  /** V4：原地热切换单个参会角色的房间覆盖模型（不污染全局角色表） */
  async updateParticipantProvider(
    roomId: string,
    roleId: string,
    overrideProviderId: string | null,
  ): Promise<RoomParticipantDTO> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/participants/${encodeURIComponent(roleId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ overrideProviderId }),
      },
    );
    return unwrapObject<RoomParticipantDTO>(raw, 'participant', 'data');
  },
  /** V4：全模式自定义任务与议程 CRUD + 一键派小人执行 + 合入白板 */
  async listTasks(roomId: string): Promise<RoomTaskDTO[]> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks`,
    );
    return unwrapArray<RoomTaskDTO>(raw, 'tasks');
  },
  async createTask(
    roomId: string,
    input: CreateRoomTaskInput,
  ): Promise<RoomTaskDTO> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    return unwrapObject<RoomTaskDTO>(raw, 'task', 'data');
  },
  async updateTask(
    roomId: string,
    taskId: string,
    input: UpdateRoomTaskInput,
  ): Promise<RoomTaskDTO> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks/${encodeURIComponent(taskId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
    return unwrapObject<RoomTaskDTO>(raw, 'task', 'data');
  },
  async deleteTask(roomId: string, taskId: string): Promise<void> {
    await requestJson(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks/${encodeURIComponent(taskId)}`,
      { method: 'DELETE' },
    );
  },
  async dispatchTask(
    roomId: string,
    taskId: string,
    input?: DispatchRoomTaskInput,
  ): Promise<{ ok: boolean; task: RoomTaskDTO }> {
    return requestJson<{ ok: boolean; task: RoomTaskDTO }>(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks/${encodeURIComponent(taskId)}/dispatch`,
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      },
    );
  },
  async mergeTaskToBoard(
    roomId: string,
    taskId: string,
  ): Promise<{ ok: boolean; task: RoomTaskDTO; proposal: ProposalVersion }> {
    return requestJson<{ ok: boolean; task: RoomTaskDTO; proposal: ProposalVersion }>(
      `/api/rooms/${encodeURIComponent(roomId)}/tasks/${encodeURIComponent(taskId)}/merge-to-board`,
      { method: 'POST' },
    );
  },
  /** V4：董事长互动 Reaction */
  async listReactions(roomId: string): Promise<RoomReactionDTO[]> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/reactions`,
    );
    return unwrapArray<RoomReactionDTO>(raw, 'reactions');
  },
  async createReaction(
    roomId: string,
    input: CreateReactionInput,
  ): Promise<RoomReactionDTO> {
    const raw = await requestJson<unknown>(
      `/api/rooms/${encodeURIComponent(roomId)}/reactions`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    return unwrapObject<RoomReactionDTO>(raw, 'reaction', 'data');
  },
};

export const handoffsApi = {
  async list(params?: {
    projectId?: string;
    roomId?: string;
    status?: string;
  }): Promise<HandoffPackDTO[]> {
    const sp = new URLSearchParams();
    if (params?.projectId) sp.set('projectId', params.projectId);
    if (params?.roomId) sp.set('roomId', params.roomId);
    if (params?.status) sp.set('status', params.status);
    const qs = sp.toString() ? `?${sp.toString()}` : '';
    const raw = await requestJson<unknown>(`/api/handoffs${qs}`);
    return unwrapArray<HandoffPackDTO>(raw, 'handoffs', 'packs');
  },
  async get(packId: string): Promise<HandoffPackDTO> {
    const raw = await requestJson<unknown>(
      `/api/handoffs/${encodeURIComponent(packId)}`,
    );
    return unwrapObject<HandoffPackDTO>(raw, 'pack', 'handoff', 'data');
  },
  async updateContent(
    packId: string,
    input: UpdateHandoffContentInput,
  ): Promise<HandoffPackDTO> {
    const raw = await requestJson<unknown>(
      `/api/handoffs/${encodeURIComponent(packId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(input),
      },
    );
    return unwrapObject<HandoffPackDTO>(raw, 'pack', 'handoff', 'data');
  },
  async getMcpConfig(): Promise<McpConfigResponse> {
    return requestJson<McpConfigResponse>('/api/handoffs/mcp-config');
  },
  async approve(
    packId: string,
    options?: { syncWorkspace?: boolean },
  ): Promise<{ pack: HandoffPackDTO; workspacePath?: string | null }> {
    const raw = await requestJson<unknown>(
      `/api/handoffs/${encodeURIComponent(packId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(options ?? { syncWorkspace: true }),
      },
    );
    if (raw && typeof raw === 'object' && 'pack' in raw) {
      return raw as { pack: HandoffPackDTO; workspacePath?: string | null };
    }
    return { pack: raw as HandoffPackDTO };
  },
  async sync(packId: string, workspaceDir?: string): Promise<SyncHandoffResult> {
    const raw = await requestJson<unknown>(
      `/api/handoffs/${encodeURIComponent(packId)}/sync`,
      {
        method: 'POST',
        body: JSON.stringify(workspaceDir ? { workspaceDir } : {}),
      },
    );
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      return {
        workspacePath: String(obj.workspacePath ?? obj.path ?? ''),
        pack: obj.pack as HandoffPackDTO | undefined,
      };
    }
    return { workspacePath: '' };
  },
  downloadZipUrl(packId: string): string {
    return `/api/handoffs/${encodeURIComponent(packId)}/zip`;
  },
  async submitFeedback(
    packId: string,
    input: CreationFeedbackInput,
  ): Promise<FeedbackSubmitResult> {
    return requestJson<FeedbackSubmitResult>(
      `/api/handoffs/${encodeURIComponent(packId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },
};

export const settingsApi = {
  async get(): Promise<AppSettingsDTO> {
    const raw = await requestJson<unknown>('/api/settings');
    return unwrapObject<AppSettingsDTO>(raw, 'settings', 'data');
  },
  async update(input: UpdateAppSettingsInput): Promise<AppSettingsDTO> {
    const raw = await requestJson<unknown>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(input),
    });
    return unwrapObject<AppSettingsDTO>(raw, 'settings', 'data');
  },
};
