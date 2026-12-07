/**
 * Council Studio · 智策工坊 — 唯一共享契约层 (Single Source of Truth)
 * 前后端、编排引擎、数据库映射与 Antigravity Handoff / MCP 桥接全部引用本文件。
 */

// ==================== 核心基础枚举 ====================

export type ProviderType =
  | 'demo_simulator'
  | 'openai_compatible'
  | 'anthropic'
  | 'gemini';

export type ProviderScope = 'global' | 'role_private';

export type RoleType = 'moderator' | 'specialist' | 'critic' | 'synthesizer';

export type OrchestrationMode =
  | 'partner_roundtable'
  | 'delegated_council'
  | 'parallel_brainstorm';

export type RunStage =
  | 'INTAKE'
  | 'PLAN_REVIEW'
  | 'ROUNDTABLE_PITCH'
  | 'EXECUTE'
  | 'ROUNDTABLE_DEBATE'
  | 'CROSS_REVIEW'
  | 'SYNTHESIZE'
  | 'FINALIZED'
  | 'FAILED'
  | 'ABORTED';

export type SubtaskStatus =
  | 'PENDING'
  | 'RUNNING'
  | 'DONE'
  | 'TIMED_OUT'
  | 'FAILED'
  | 'SKIPPED'
  | 'ABORTED';

export type TurnSenderType = 'human' | 'role' | 'system';

export type TurnStatus = 'STREAMING' | 'COMPLETED' | 'ABORTED' | 'ERROR';

export type HandoffStatus = 'draft' | 'approved' | 'superseded';

export type PresetType =
  | 'generic_brief'
  | 'article_longform'
  | 'short_video_script'
  | 'xiaohongshu_note'
  | 'product_prd';

export type SourceType = 'user_upload' | 'web_verified' | 'model_hypothesis';

export type CredibilityLevel = 'high' | 'medium' | 'unverified_needs_check';

export type HitlReason =
  | 'PLAN_REVIEW'
  | 'ROUND_CHECKPOINT'
  | 'BUDGET_WARNING'
  | 'UNRESOLVED_CONFLICT';

// ==================== 顶尖合伙人圆桌办公室类型 ====================

export type RoundtableStance =
  | 'propose'
  | 'build_on'
  | 'challenge'
  | 'align'
  | 'coordinate';

export type OfficeActorActivity =
  | 'idle'
  | 'thinking'
  | 'presenting'
  | 'speaking'
  | 'responding'
  | 'coordinating'
  | 'writing_board';

export type OfficeActorZone = 'seat' | 'whiteboard' | 'huddle';

export interface OfficeActorState {
  roleId: string;
  roleName: string;
  modelName: string;
  activity: OfficeActorActivity;
  zone: OfficeActorZone;
  stance?: RoundtableStance;
  targetRoleId?: string;
  targetRoleName?: string;
  speechBubble?: string;
  updatedAt: string;
}

export interface ProposalVersion {
  version: number;
  round: number;
  title: string;
  summary: string;
  contentMd: string;
  changelog: string[];
  contributors: string[];
  createdAt: string;
}

export interface RoundtableNote {
  turnId: string;
  round: number;
  roleId: string;
  roleName: string;
  stance: RoundtableStance;
  targetRoleId?: string;
  targetRoleName?: string;
  speechBubble: string;
  proposalDelta: string;
  coordinationNote?: string;
  createdAt: string;
}

export const ROUNDTABLE_STANCE_META: Record<
  RoundtableStance,
  { label: string; enLabel: string; verb: string }
> = {
  propose: { label: '全景提案', enLabel: 'Propose', verb: '提出整体主张' },
  build_on: { label: '吸收深化', enLabel: 'Build On', verb: '基于伙伴方案深化' },
  challenge: { label: '锋芒质疑', enLabel: 'Challenge', verb: '指出硬伤并破局' },
  align: { label: '达成共识', enLabel: 'Align', verb: '确认共识无硬伤' },
  coordinate: { label: '内部协调', enLabel: 'Coordinate', verb: '发起双人协同细化' },
};

// ==================== 预设元信息（前后端共用） ====================

export interface PresetMetaItem {
  id: PresetType;
  label: string;
  enLabel: string;
  description: string;
}

export const PRESET_META: Record<PresetType, PresetMetaItem> = {
  generic_brief: {
    id: 'generic_brief',
    label: '通用决策方案书',
    enLabel: 'Generic Brief',
    description: '适用于策略分析、活动策划、研究报告与通用内容创作',
  },
  article_longform: {
    id: 'article_longform',
    label: '深度长文 / 公众号',
    enLabel: 'Longform Article',
    description: '含标题候选、开篇钩子、分章字数与核心论点结构',
  },
  short_video_script: {
    id: 'short_video_script',
    label: '短视频口播 / 分镜脚本',
    enLabel: 'Short Video Script',
    description: '含前 3 秒黄金钩子、情绪反转节点与镜头口播节奏',
  },
  xiaohongshu_note: {
    id: 'xiaohongshu_note',
    label: '小红书爆款图文',
    enLabel: 'Xiaohongshu Note',
    description: '含封面大字、多页信息卡结构、正文配文与互动首评',
  },
  product_prd: {
    id: 'product_prd',
    label: '产品需求文档 (PRD)',
    enLabel: 'Product PRD',
    description: '含问题定义、用户场景、功能边界、验收指标与取舍记录',
  },
};

export const ROLE_TYPE_META: Record<
  RoleType,
  { label: string; enLabel: string; badgeText: string }
> = {
  moderator: { label: '主持人 / 编排统筹', enLabel: 'Moderator', badgeText: '分工' },
  specialist: { label: '领域专家 / 执行者', enLabel: 'Specialist', badgeText: '提案' },
  critic: { label: '红队批判者', enLabel: 'Critic', badgeText: '质疑' },
  synthesizer: { label: '终审主编 / 裁决者', enLabel: 'Synthesizer', badgeText: '裁决' },
};

export const RUN_STAGE_META: Record<
  RunStage,
  { label: string; enLabel: string; order: number }
> = {
  INTAKE: { label: '破题分工', enLabel: 'Intake', order: 1 },
  PLAN_REVIEW: { label: '分工确认', enLabel: 'Plan Gate', order: 2 },
  ROUNDTABLE_PITCH: { label: '围桌提案', enLabel: 'Roundtable Pitch', order: 2 },
  EXECUTE: { label: '盲发执行', enLabel: 'Execute', order: 3 },
  ROUNDTABLE_DEBATE: { label: '交锋演进', enLabel: 'Roundtable Debate', order: 4 },
  CROSS_REVIEW: { label: '红队挑刺', enLabel: 'Cross Review', order: 4 },
  SYNTHESIZE: { label: '终审收敛', enLabel: 'Synthesize', order: 5 },
  FINALIZED: { label: '已定稿', enLabel: 'Finalized', order: 6 },
  FAILED: { label: '执行失败', enLabel: 'Failed', order: 7 },
  ABORTED: { label: '已中止', enLabel: 'Aborted', order: 8 },
};

// ==================== 模型与 API 连接池 DTO ====================

export interface ProviderDefaultParams {
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinkingBudget?: number;
  numCtx?: number;
}

export interface ProviderCapabilities {
  isReasoning?: boolean;
  supportsJsonSchema?: boolean;
  stripThinkTags?: boolean;
  contextWindow?: number;
}

export interface ProviderPricing {
  /** 每百万输入 Token 价格（USD） */
  inputPer1M?: number;
  /** 每百万输出 Token 价格（USD） */
  outputPer1M?: number;
}

export interface UsageStats {
  promptTokens: number;
  completionTokens: number;
  reasoningTokens?: number;
  cachedTokens?: number;
  estimatedCostUsd: number;
  latencyMs?: number;
}

/**
 * 绝对不包含明文 apiKey！前端仅能读取 hasApiKey 与脱敏后的 keyPreview。
 */
export interface ModelProviderDTO {
  id: string;
  name: string;
  providerType: ProviderType;
  scope: ProviderScope;
  baseUrl: string;
  hasApiKey: boolean;
  keyPreview: string;
  modelName: string;
  defaultParams: ProviderDefaultParams;
  capabilities: ProviderCapabilities;
  concurrencyLimit: number;
  pricing: ProviderPricing;
  createdAt: string;
  updatedAt: string;
}

export interface CreateModelProviderInput {
  name: string;
  providerType: ProviderType;
  scope?: ProviderScope;
  baseUrl?: string;
  apiKey?: string;
  modelName: string;
  defaultParams?: ProviderDefaultParams;
  capabilities?: ProviderCapabilities;
  concurrencyLimit?: number;
  pricing?: ProviderPricing;
}

export interface UpdateModelProviderInput {
  name?: string;
  providerType?: ProviderType;
  baseUrl?: string;
  /** 不传或传 undefined 表示保持原密钥不变；传空字符串 "" 表示清空密钥 */
  apiKey?: string;
  modelName?: string;
  defaultParams?: ProviderDefaultParams;
  capabilities?: ProviderCapabilities;
  concurrencyLimit?: number;
  pricing?: ProviderPricing;
}

export interface ProbeProviderResult {
  ok: boolean;
  latencyMs: number;
  modelName: string;
  sampleText?: string;
  detectedReasoning?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

// ==================== 角色工坊 DTO ====================

export interface RoleDTO {
  id: string;
  name: string;
  avatar: string;
  tagline: string;
  roleType: RoleType;
  systemPrompt: string;
  capabilities: string[];
  defaultProviderId: string | null;
  fallbackProviderId: string | null;
  activeStages: RunStage[];
  paramOverrides: ProviderDefaultParams;
  isPreset: boolean;
  createdAt: string;
  updatedAt: string;
  /** 可选扩展：服务端列表查询时可顺带附带当前绑定模型摘要 */
  defaultProvider?: ModelProviderDTO | null;
}

/**
 * 在角色卡中内联填写「此角色专属 API」时使用：
 * 后端会静默在 model_providers 表写入一条 scope='role_private' 的加密记录，
 * 并将其 ID 写入 roles.default_provider_id，严禁在 roles 表重复存储密钥。
 */
export interface InlinePrivateProviderInput {
  name?: string;
  providerType: Exclude<ProviderType, 'demo_simulator'>;
  baseUrl?: string;
  apiKey?: string;
  modelName: string;
  defaultParams?: ProviderDefaultParams;
  capabilities?: ProviderCapabilities;
}

export interface CreateRoleInput {
  name: string;
  avatar?: string;
  tagline?: string;
  roleType: RoleType;
  systemPrompt: string;
  capabilities?: string[];
  defaultProviderId?: string | null;
  fallbackProviderId?: string | null;
  activeStages?: RunStage[];
  paramOverrides?: ProviderDefaultParams;
  inlinePrivateProvider?: InlinePrivateProviderInput;
}

export interface UpdateRoleInput {
  name?: string;
  avatar?: string;
  tagline?: string;
  roleType?: RoleType;
  systemPrompt?: string;
  capabilities?: string[];
  defaultProviderId?: string | null;
  fallbackProviderId?: string | null;
  activeStages?: RunStage[];
  paramOverrides?: ProviderDefaultParams;
  inlinePrivateProvider?: InlinePrivateProviderInput;
}

// ==================== 项目空间与背景资料 DTO ====================

export interface ReferenceDoc {
  refId: string;
  title: string;
  content: string;
  sourceType: SourceType;
  credibility: CredibilityLevel;
  sizeBytes: number;
  createdAt: string;
}

export interface ProjectDTO {
  id: string;
  title: string;
  goal: string;
  outputPreset: PresetType;
  constraints: string[];
  referenceDocs: ReferenceDoc[];
  rollingMemoryMd: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectInput {
  title: string;
  goal?: string;
  outputPreset?: PresetType;
  constraints?: string[];
  referenceDocs?: Array<{
    title: string;
    content: string;
    sourceType?: SourceType;
    credibility?: CredibilityLevel;
  }>;
}

export interface UpdateProjectInput {
  title?: string;
  goal?: string;
  outputPreset?: PresetType;
  constraints?: string[];
  referenceDocs?: ReferenceDoc[];
  rollingMemoryMd?: string;
}

// ==================== 讨论室、协作黑板、运行实例与发言 DTO ====================

export interface RoomConfig {
  maxDebateRounds: number;
  maxBudgetUsd: number;
  maxTotalTokens: number;
  requirePlanApproval: boolean;
  outputPreset: PresetType;
  /** 圆桌交锋演进轮数（仅 partner_roundtable 使用，默认 2，范围 1~3） */
  roundtableRounds?: number;
  /** 开启后每轮圆桌演进完成暂停，等待人类插话拍板再继续（默认 false） */
  pauseBetweenRounds?: boolean;
  ttftTimeoutMs?: number;
  turnTimeoutMs?: number;
}

export interface RoomParticipantDTO {
  id: string;
  roomId: string;
  roleId: string;
  overrideProviderId: string | null;
  isActive: boolean;
  joinOrder: number;
  role?: RoleDTO;
  effectiveProvider?: ModelProviderDTO | null;
}

export interface RoomDTO {
  id: string;
  /** 为 null 表示 Quick Spark 快速议事房间；可一键升格关联至正式项目 */
  projectId: string | null;
  title: string;
  orchestrationMode: OrchestrationMode;
  moderatorRoleId: string | null;
  synthesizerRoleId: string | null;
  config: RoomConfig;
  status: 'idle' | 'running' | 'awaiting_human' | 'finalized';
  createdAt: string;
  updatedAt: string;
  participants?: RoomParticipantDTO[];
  latestRun?: RunDTO | null;
}

export interface RoomAttachmentInput {
  name: string;
  content: string;
}

export interface CreateRoomInput {
  projectId?: string | null;
  title?: string;
  orchestrationMode?: OrchestrationMode;
  roleIds: string[];
  moderatorRoleId?: string | null;
  synthesizerRoleId?: string | null;
  participantOverrides?: Record<string, string | null>;
  config?: Partial<RoomConfig>;
  /** 可选：Quick Spark 创建房间时直接带入首句需求立即开跑 */
  initialPrompt?: string;
  /** 可选：创建讨论室时预置的董事长自定义任务议程 */
  initialTasks?: CreateRoomTaskInput[];
  /** 可选：随讨论附带的参考资料文件（仅注入模型侧并经 XML 安全隔离，绝不刷屏聊天正文） */
  attachments?: RoomAttachmentInput[];
}

export interface UpdateRoomInput {
  title?: string;
  orchestrationMode?: OrchestrationMode;
  moderatorRoleId?: string | null;
  synthesizerRoleId?: string | null;
  roleIds?: string[];
  participantOverrides?: Record<string, string | null>;
  config?: Partial<RoomConfig>;
}

export interface ContinueRoomInput {
  prompt: string;
  outputPreset?: PresetType;
  requirePlanApproval?: boolean;
  orchestrationMode?: OrchestrationMode;
  roundtableRounds?: number;
  pauseBetweenRounds?: boolean;
  /** 可选：追问或续聊时随身附加的参考资料文件 */
  attachments?: RoomAttachmentInput[];
}

// ==================== V4 全模式自定义任务 & 董事长 Reaction 契约 ====================

export type CustomTaskPriority = 'P0' | 'P1' | 'P2';

export type CustomTaskOrigin = 'human_custom' | 'from_message' | 'ai_planned';

export type CustomTaskStatus = 'TODO' | 'RUNNING' | 'DONE' | 'FAILED';

export interface RoomTaskDTO {
  id: string;
  roomId: string;
  runId: string | null;
  title: string;
  description: string;
  priority: CustomTaskPriority;
  status: CustomTaskStatus;
  origin: CustomTaskOrigin;
  /** 为 null 表示指派给全体合伙人共议 */
  assigneeRoleId: string | null;
  assigneeRoleName?: string | null;
  overrideProviderId: string | null;
  overrideProviderName?: string | null;
  outputSummary: string | null;
  outputTurnId: string | null;
  mergedToBoard: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateRoomTaskInput {
  title: string;
  description?: string;
  priority?: CustomTaskPriority;
  origin?: CustomTaskOrigin;
  assigneeRoleId?: string | null;
  overrideProviderId?: string | null;
  sortOrder?: number;
}

export interface UpdateRoomTaskInput {
  title?: string;
  description?: string;
  priority?: CustomTaskPriority;
  status?: CustomTaskStatus;
  assigneeRoleId?: string | null;
  overrideProviderId?: string | null;
  sortOrder?: number;
}

export interface DispatchRoomTaskInput {
  assigneeRoleId?: string | null;
  overrideProviderId?: string | null;
}

export type ReactionKind =
  | 'fire'
  | 'adopt'
  | 'doubt'
  | 'coffee'
  | 'focus'
  | 'applause';

export interface ReactionMetaItem {
  kind: ReactionKind;
  emoji: string;
  label: string;
  enLabel: string;
  color: string;
  turnsIntoSignal: boolean;
  signalPrefix: string;
}

export const REACTION_META: Record<ReactionKind, ReactionMetaItem> = {
  fire: {
    kind: 'fire',
    emoji: '🔥',
    label: '精彩切入',
    enLabel: 'Sharp Insight',
    color: '#F97316',
    turnsIntoSignal: false,
    signalPrefix: '董事长赞赏精彩切入',
  },
  adopt: {
    kind: 'adopt',
    emoji: '💡',
    label: '采纳进白板',
    enLabel: 'Adopt to Board',
    color: '#2563EB',
    turnsIntoSignal: true,
    signalPrefix: '董事长拍板采纳',
  },
  doubt: {
    kind: 'doubt',
    emoji: '⚠️',
    label: '逻辑存疑',
    enLabel: 'Needs Verification',
    color: '#F59E0B',
    turnsIntoSignal: true,
    signalPrefix: '董事长质疑待核查',
  },
  coffee: {
    kind: 'coffee',
    emoji: '☕',
    label: '咖啡角深聊',
    enLabel: 'Coffee Huddle',
    color: '#8B5CF6',
    turnsIntoSignal: true,
    signalPrefix: '董事长邀请咖啡角深聊',
  },
  focus: {
    kind: 'focus',
    emoji: '🎯',
    label: '聚焦落地',
    enLabel: 'Focus Execution',
    color: '#059669',
    turnsIntoSignal: true,
    signalPrefix: '董事长强调聚焦落地',
  },
  applause: {
    kind: 'applause',
    emoji: '👏',
    label: '全体鼓掌',
    enLabel: 'Applause',
    color: '#0EA5E9',
    turnsIntoSignal: false,
    signalPrefix: '董事长全体致谢',
  },
};

export interface RoomReactionDTO {
  id: string;
  roomId: string;
  runId: string | null;
  kind: ReactionKind;
  emoji: string;
  label: string;
  targetRoleId: string | null;
  targetRoleName?: string | null;
  targetTurnId: string | null;
  note: string | null;
  createdAt: string;
}

export interface CreateReactionInput {
  /** 支持规范枚举及前端口语别名（'clap' -> 'applause'，'alert' -> 'doubt'） */
  kind: ReactionKind | 'clap' | 'alert';
  targetRoleId?: string | null;
  targetTurnId?: string | null;
  note?: string | null;
}

export interface CompletedCustomTaskSummary {
  taskId: string;
  title: string;
  assigneeRoleName: string;
  summary: string;
  mergedAt: string;
}

export interface BlackboardTaskSummary {
  subtaskId: string;
  title: string;
  roleId: string;
  roleName: string;
  status: SubtaskStatus;
  summary: string;
  keyPoints: string[];
  turnId: string | null;
  updatedAt: string;
}

export interface BlackboardCritiqueItem {
  id: string;
  authorRoleId: string;
  authorRoleName: string;
  targetSubtaskId?: string | null;
  severity: 'blocker' | 'major' | 'minor';
  category: 'logic' | 'evidence' | 'audience' | 'constraint' | 'missing';
  challenge: string;
  suggestion: string;
  resolved?: boolean;
}

export interface BlackboardDecisionItem {
  topic: string;
  decision: string;
  proposedBy?: string;
  rationale: string;
  decidedBy: 'consensus' | 'human_override' | 'moderator';
}

export interface BlackboardRejectedItem {
  topic: string;
  rejectedOption: string;
  proposedBy?: string;
  rejectionReason: string;
  promoteToNegativeConstraint: boolean;
}

export interface BlackboardOpenQuestion {
  question: string;
  handlingMode: 'creator_discretion' | 'ask_human_first';
  suggestedDefault?: string;
}

export interface BlackboardState {
  problemBrief: string;
  userPrompt: string;
  outputPreset: PresetType;
  goals: string[];
  constraints: string[];
  taskSummaries: BlackboardTaskSummary[];
  critiques: BlackboardCritiqueItem[];
  adoptedDecisions: BlackboardDecisionItem[];
  rejectedDecisions: BlackboardRejectedItem[];
  openQuestions: BlackboardOpenQuestion[];
  humanNotes: string[];
  /** 圆桌模式中央白板版本演化历史（v1 -> v2 -> v3） */
  proposalVersions?: ProposalVersion[];
  /** 圆桌模式合伙人交锋/回应/自发协调结构化记录 */
  roundtableNotes?: RoundtableNote[];
  /** 办公室动画实时角色状态快照 */
  officeActors?: OfficeActorState[];
  /** 董事长通过 Reaction 轮盘或快捷操作注入的轻量语义信号 */
  humanSignals?: string[];
  /** 房间内董事长发送的互动 Reaction 记录 */
  reactions?: RoomReactionDTO[];
  /** 已完成并合入中央白板的自定义专项任务摘要 */
  completedCustomTasks?: CompletedCustomTaskSummary[];
  /** 随讨论附带的参考附件（持久保留最近 8 份，注入模型时统一走 <reference_data> XML 安全隔离） */
  attachments?: RoomAttachmentInput[];
  updatedAt: string;
}

export interface RunDTO {
  id: string;
  roomId: string;
  triggerTurnId: string | null;
  stage: RunStage;
  currentRound: number;
  revision: number;
  blackboard: BlackboardState;
  totalTokens: number;
  totalCostUsd: number;
  errorMessage: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface SubtaskDTO {
  id: string;
  runId: string;
  title: string;
  description: string;
  assigneeRoleId: string;
  assigneeRoleName?: string;
  dependsOn: string[];
  status: SubtaskStatus;
  outputSummary: string | null;
  outputTurnId: string | null;
  errorMessage: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface ProviderSnapshot {
  providerId: string;
  providerName: string;
  providerType: ProviderType;
  modelName: string;
}

export interface TurnDTO {
  id: string;
  roomId: string;
  runId: string | null;
  stage: RunStage | null;
  round: number;
  senderType: TurnSenderType;
  roleId: string | null;
  roleName?: string | null;
  roleType?: RoleType | null;
  providerSnapshot: ProviderSnapshot | null;
  /** 独立存储思考链（<think> / reasoning_content / Claude thinking），严禁直接污染下游上下文 */
  reasoningText: string;
  contentText: string;
  structuredPayload: Record<string, unknown> | null;
  usage: UsageStats | null;
  status: TurnStatus;
  errorMessage: string | null;
  createdAt: string;
}

// ==================== DCHP v1.0 决策交付包契约（Antigravity Handoff） ====================

export interface DchpMeta {
  title: string;
  one_line_pitch: string;
  origin_mode: 'project' | 'quick_chat';
  preset_type: PresetType;
  language: string;
}

export interface DchpTargetAudience {
  persona: string;
  pain_points: string[];
  sophistication_level?: 'beginner' | 'practitioner' | 'expert' | 'executive';
  consumption_context?: string;
}

export interface DchpIntent {
  objective: string;
  cta?: string;
  success_metrics?: string[];
  target_audience: DchpTargetAudience;
}

export interface DchpKeyMessage {
  id: string;
  claim: string;
  supporting_angle?: string;
  priority: 'must_have' | 'should_have' | 'optional';
}

export interface DchpCoreStrategy {
  thesis: string;
  differentiation?: string;
  key_messages: DchpKeyMessage[];
}

export interface DchpSection {
  section_id: string;
  title: string;
  goal: string;
  key_points: string[];
  target_length?: string;
  evidence_refs?: string[];
  transition_hint?: string;
}

export interface DchpStructure {
  sections: DchpSection[];
  preset_payload?: Record<string, unknown>;
}

export interface DchpStyleAndGuardrails {
  tone_voice: string;
  style_do?: string[];
  style_dont?: string[];
  hard_constraints: string[];
  negative_constraints: string[];
}

export interface DchpReference {
  ref_id: string;
  title: string;
  snippet_or_uri: string;
  source_type: SourceType;
  credibility: CredibilityLevel;
  usage_note?: string;
}

export interface DchpDecisionParticipant {
  role_id: string;
  role_name: string;
  role_type?: RoleType;
  model_id: string;
}

export interface DchpDecisionLog {
  participants: DchpDecisionParticipant[];
  adopted: Array<{
    topic: string;
    decision: string;
    proposed_by?: string;
    rationale?: string;
    decided_by: 'consensus' | 'human_override' | 'moderator';
  }>;
  rejected: Array<{
    topic: string;
    rejected_option: string;
    proposed_by?: string;
    rejection_reason: string;
    promote_to_negative_constraint: boolean;
  }>;
  open_questions?: Array<{
    question: string;
    handling_mode: 'creator_discretion' | 'ask_human_first';
    suggested_default?: string;
  }>;
}

export interface DchpHandoffDirectives {
  creator_role_hint?: string;
  execution_checklist?: string[];
  feedback_endpoint?: string;
}

/**
 * Decision-to-Creation Handoff Pack v1.0 (SSOT)
 * 按 #11 红队裁决：project_id 允许为 null（兼容 Quick Spark 快速议事），并补充 room_id / run_id 溯源。
 */
export interface DchpHandoffPayload {
  schema_version: 'dchp/1.0';
  pack_id: string;
  project_id: string | null;
  room_id: string;
  run_id: string;
  revision: number;
  status: HandoffStatus;
  content_hash: string;
  created_at: string;
  meta: DchpMeta;
  intent: DchpIntent;
  core_strategy: DchpCoreStrategy;
  structure: DchpStructure;
  style_and_guardrails: DchpStyleAndGuardrails;
  references: DchpReference[];
  decision_log: DchpDecisionLog;
  handoff_directives?: DchpHandoffDirectives;
}

export interface HandoffPackDTO {
  id: string;
  projectId: string | null;
  roomId: string;
  runId: string;
  revision: number;
  status: HandoffStatus;
  presetType: PresetType;
  title: string;
  payload: DchpHandoffPayload;
  briefMd: string;
  creationPromptMd: string;
  decisionLogMd: string;
  contentHash: string;
  validationWarnings: string[];
  exportedWorkspacePath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UpdateHandoffContentInput {
  title?: string;
  briefMd?: string;
  creationPromptMd?: string;
}

export interface CreationFeedbackInput {
  feedbackType:
    | 'missing_evidence'
    | 'logic_gap'
    | 'constraint_conflict'
    | 'style_mismatch'
    | 'draft_review_request';
  affectedSectionIds?: string[];
  creatorNotes: string;
  draftExcerpt?: string;
}

// ==================== 全局设置 DTO ====================

export interface AppSettingsDTO {
  antigravityWorkspaceDir: string;
  autoSyncToWorkspace: boolean;
  defaultMaxDebateRounds: number;
  defaultMaxBudgetUsd: number;
  defaultRequirePlanApproval: boolean;
  updatedAt: string;
}

export interface UpdateAppSettingsInput {
  antigravityWorkspaceDir?: string;
  autoSyncToWorkspace?: boolean;
  defaultMaxDebateRounds?: number;
  defaultMaxBudgetUsd?: number;
  defaultRequirePlanApproval?: boolean;
}

// ==================== 实时多路 SSE 事件协议 ====================

interface SseEventBase {
  seq?: number;
  roomId: string;
  runId: string;
  timestamp: string;
}

export interface RunStageChangedEvent extends SseEventBase {
  type: 'run.stage_changed';
  stage: RunStage;
  round: number;
  totalTokens: number;
  totalCostUsd: number;
  message?: string;
}

export interface BoardTaskUpdatedEvent extends SseEventBase {
  type: 'board.task_updated';
  subtask: SubtaskDTO;
}

export interface TurnStartedEvent extends SseEventBase {
  type: 'turn.started';
  turn: TurnDTO;
}

export interface TurnDeltaEvent extends SseEventBase {
  type: 'turn.delta';
  turnId: string;
  roleId: string | null;
  channel: 'reasoning' | 'content';
  delta: string;
}

export interface TurnCompletedEvent extends SseEventBase {
  type: 'turn.completed';
  turn: TurnDTO;
}

export interface RunHitlRequiredEvent extends SseEventBase {
  type: 'run.hitl_required';
  reason: HitlReason;
  stage: RunStage;
  message: string;
  subtasks?: SubtaskDTO[];
  budget?: {
    totalTokens: number;
    totalCostUsd: number;
    maxBudgetUsd: number;
    maxTotalTokens: number;
  };
}

export interface BlackboardUpdatedEvent extends SseEventBase {
  type: 'blackboard.updated';
  blackboard: BlackboardState;
}

export interface HandoffPublishedEvent extends SseEventBase {
  type: 'handoff.published';
  pack: HandoffPackDTO;
}

export interface RunErrorEvent extends SseEventBase {
  type: 'run.error';
  code: string;
  message: string;
  recoverable: boolean;
}

export interface OfficeActorStateEvent extends SseEventBase {
  type: 'office.actor_state';
  actor: OfficeActorState;
}

export interface ProposalVersionUpdatedEvent extends SseEventBase {
  type: 'proposal.version_updated';
  proposal: ProposalVersion;
}

export interface TaskUpdatedEvent {
  seq?: number;
  type: 'task.updated';
  roomId: string;
  runId?: string;
  task: RoomTaskDTO;
  timestamp: string;
}

export interface TaskDeletedEvent {
  seq?: number;
  type: 'task.deleted';
  roomId: string;
  runId?: string;
  taskId: string;
  timestamp: string;
}

export interface OfficeReactionEvent {
  seq?: number;
  type: 'office.reaction';
  roomId: string;
  runId?: string;
  reaction: RoomReactionDTO;
  timestamp: string;
}

export interface ParticipantUpdatedEvent {
  seq?: number;
  type: 'participant.updated';
  roomId: string;
  runId?: string;
  participant: RoomParticipantDTO;
  timestamp: string;
}

export type RoomSseEvent =
  | RunStageChangedEvent
  | BoardTaskUpdatedEvent
  | TurnStartedEvent
  | TurnDeltaEvent
  | TurnCompletedEvent
  | RunHitlRequiredEvent
  | BlackboardUpdatedEvent
  | OfficeActorStateEvent
  | ProposalVersionUpdatedEvent
  | TaskUpdatedEvent
  | TaskDeletedEvent
  | OfficeReactionEvent
  | ParticipantUpdatedEvent
  | HandoffPublishedEvent
  | RunErrorEvent;

// ==================== 人工介入与任务板操作契约 ====================

export interface ContinueRoundInput {
  humanNote?: string;
  /** 为 true 时跳过剩余圆桌轮次，直接基于当前白板定稿编译 */
  finalizeNow?: boolean;
  /** 可选：轮间暂停插话时随身附带的参考资料文件 */
  attachments?: RoomAttachmentInput[];
}

export interface PlanApprovalSubtaskPatch {
  id?: string;
  title: string;
  description: string;
  assigneeRoleId: string;
  dependsOn?: string[];
  enabled?: boolean;
}

export interface ApprovePlanInput {
  subtasks?: PlanApprovalSubtaskPatch[];
  humanNote?: string;
}

export interface RoomDetailDTO {
  room: RoomDTO;
  project: ProjectDTO | null;
  runs: RunDTO[];
  activeRun: RunDTO | null;
  subtasks: SubtaskDTO[];
  turns: TurnDTO[];
  handoffPacks: HandoffPackDTO[];
  tasks: RoomTaskDTO[];
  reactions: RoomReactionDTO[];
}
