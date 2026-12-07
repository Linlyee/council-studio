import type {
  ProviderCapabilities,
  ProviderDefaultParams,
  ProviderPricing,
  ProviderType,
  RoleType,
  RunStage,
  UsageStats,
} from '../../../shared/types';

export interface GatewayMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ResolvedProvider {
  id: string;
  name: string;
  providerType: ProviderType;
  baseUrl: string;
  /** 仅在内存调用瞬间解密使用，绝不打印或透传给前端 */
  apiKey: string;
  modelName: string;
  defaultParams: ProviderDefaultParams;
  capabilities: ProviderCapabilities;
  concurrencyLimit: number;
  pricing: ProviderPricing;
}

export interface DemoSimulationContext {
  stage: RunStage;
  roleType: RoleType;
  roleId: string;
  roleName: string;
  userPrompt: string;
  subtaskTitle?: string;
  subtaskDescription?: string;
  outputPreset?: string;
  participants?: Array<{
    roleId: string;
    roleName: string;
    roleType: RoleType;
    tagline?: string;
  }>;
  blackboardSummary?: string;
  expectsJson?: boolean;
  /** 圆桌模式专属模拟上下文 */
  round?: number;
  speakerIndex?: number;
  isWhiteboardMerge?: boolean;
  currentProposalVersion?: number;
  currentProposalMd?: string;
  recentPeerUtterances?: Array<{
    roleId: string;
    roleName: string;
    speechBubble: string;
  }>;
  /** V4 董事长自定义专项任务定向执行上下文 */
  isCustomTaskDispatch?: boolean;
  customTaskTitle?: string;
  customTaskDescription?: string;
  customTaskPriority?: string;
  isGroupConsensusTask?: boolean;
}

export interface UnifiedTurnRequest {
  provider: ResolvedProvider;
  messages: GatewayMessage[];
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinkingBudget?: number;
  /** 若提供且厂商支持，启用原生 JSON 输出模式 */
  jsonMode?: boolean;
  /** 可选 JSON Schema（部分支持 strict schema 的厂商使用） */
  jsonSchema?: {
    name: string;
    schema: Record<string, unknown>;
  };
  /** 仅用于 demo_simulator 生成高度贴合真实议题与角色身份的演示流 */
  demoContext?: DemoSimulationContext;
  /** 首字超时（ms），默认 60_000 */
  ttftTimeoutMs?: number;
  /** 整轮超时（ms），默认 180_000 */
  totalTimeoutMs?: number;
}

export type GatewayErrorCode =
  | 'AUTH_FAILED'
  | 'RATE_LIMIT'
  | 'CONTEXT_OVERFLOW'
  | 'TIMEOUT'
  | 'CONTENT_FILTER'
  | 'UPSTREAM_5XX'
  | 'NETWORK_ERROR'
  | 'INVALID_CONFIG'
  | 'ABORTED';

export type UnifiedStreamChunk =
  | { type: 'reasoning_delta'; text: string }
  | { type: 'text_delta'; text: string }
  | { type: 'usage'; usage: UsageStats }
  | {
      type: 'error';
      code: GatewayErrorCode;
      message: string;
      retryable: boolean;
      status?: number;
    };

export class GatewayError extends Error {
  readonly code: GatewayErrorCode;
  readonly retryable: boolean;
  readonly status?: number;
  readonly retryAfterMs?: number;

  constructor(
    code: GatewayErrorCode,
    message: string,
    opts?: { retryable?: boolean; status?: number; retryAfterMs?: number },
  ) {
    super(message);
    this.name = 'GatewayError';
    this.code = code;
    this.retryable = opts?.retryable ?? false;
    this.status = opts?.status;
    this.retryAfterMs = opts?.retryAfterMs;
  }
}

/**
 * 粗略但稳定的 Token 估算（兼容中英文混合文本：中文约 1.5 字/token，英文约 4 字符/token）。
 * 仅在部分中转站未回传 usage 时用于兜底统计与预算熔断。
 */
export function estimateTokens(text: string): number {
  if (!text) return 0;
  let cjkCount = 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount += 1;
    }
  }
  const otherCount = text.length - cjkCount;
  return Math.max(1, Math.ceil(cjkCount * 0.72 + otherCount * 0.28));
}

export function estimateCostUsd(
  promptTokens: number,
  completionTokens: number,
  pricing?: ProviderPricing,
): number {
  const inPrice = pricing?.inputPer1M ?? 0;
  const outPrice = pricing?.outputPer1M ?? 0;
  if (inPrice <= 0 && outPrice <= 0) return 0;
  const cost =
    (promptTokens / 1_000_000) * inPrice +
    (completionTokens / 1_000_000) * outPrice;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

/**
 * 判断模型名是否为典型 Reasoning 推理模型（如 OpenAI o1/o3/o4-mini、DeepSeek-R1/reasoner、QwQ）。
 */
export function isReasoningModelName(modelName: string): boolean {
  const m = modelName.toLowerCase();
  return (
    /^o[134]($|[-_])/.test(m) ||
    m.includes('/o1') ||
    m.includes('/o3') ||
    m.includes('/o4') ||
    m.includes('deepseek-reasoner') ||
    m.includes('deepseek-r1') ||
    m.includes('qwq')
  );
}

/**
 * 判断模型名是否为 OpenAI o1/o3/o4 系列（不支持 temperature/top_p，且需 max_completion_tokens 与 developer role）。
 */
export function isOpenAiOSeriesModel(modelName: string): boolean {
  const m = modelName.toLowerCase();
  return /(^|\/)o[134]($|[-_])/.test(m);
}
