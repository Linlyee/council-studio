import { jsonrepair } from 'jsonrepair';
import type { ZodType, ZodTypeDef } from 'zod';
import type { ProbeProviderResult, UsageStats } from '../../../shared/types';
import { decryptSecret, sanitizeLogText, validateBaseUrl } from '../crypto';
import { getDb, mapProviderRow } from '../db';
import type { DbRow } from '../db';
import {
  streamAnthropic,
  streamGemini,
  streamOpenAiCompatible,
} from './adapters';
import { streamDemoSimulator } from './demoSimulator';
import { credentialLimiter, sleepWithAbort } from './limiter';
import { GatewayError, estimateTokens } from './types';
import type {
  ResolvedProvider,
  UnifiedStreamChunk,
  UnifiedTurnRequest,
} from './types';

export * from './types';

const DEFAULT_BASE_URLS: Record<string, string> = {
  demo_simulator: 'demo://council-simulator',
  openai_compatible: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com',
  gemini: 'https://generativelanguage.googleapis.com/v1beta',
};

/**
 * 从 SQLite 加载并仅在内存瞬间解密 Provider 凭据。
 */
export function resolveProviderById(providerId: string): ResolvedProvider {
  const db = getDb();
  const row = db
    .prepare('SELECT * FROM model_providers WHERE id = ?')
    .get(providerId) as DbRow | undefined;

  if (!row) {
    throw new GatewayError(
      'INVALID_CONFIG',
      `模型配置不存在 (providerId=${providerId})`,
      { retryable: false },
    );
  }

  const dto = mapProviderRow(row);
  let apiKey = '';
  if (row.api_key_ciphertext && row.api_key_iv && row.api_key_tag) {
    try {
      apiKey = decryptSecret({
        ciphertext: String(row.api_key_ciphertext),
        iv: String(row.api_key_iv),
        authTag: String(row.api_key_tag),
      });
    } catch {
      throw new GatewayError(
        'AUTH_FAILED',
        `模型「${dto.name}」的 API Key 解密失败，请检查 DATA_DIR/.master.key 或重新保存 API Key`,
        { retryable: false },
      );
    }
  }

  return {
    id: dto.id,
    name: dto.name,
    providerType: dto.providerType,
    baseUrl: dto.baseUrl || DEFAULT_BASE_URLS[dto.providerType] || '',
    apiKey,
    modelName: dto.modelName,
    defaultParams: dto.defaultParams,
    capabilities: dto.capabilities,
    concurrencyLimit: dto.concurrencyLimit,
    pricing: dto.pricing,
  };
}

/**
 * 深模块入口 1：统一多模型流式调用（含 SSRF 校验、凭证指纹限流、首字/总超时、429/5xx 指数退避重试与思考链剥离）。
 */
export async function* streamTurn(
  req: UnifiedTurnRequest,
  externalSignal?: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  const { provider } = req;

  if (provider.providerType === 'demo_simulator') {
    yield* streamDemoSimulator(req, externalSignal);
    return;
  }

  const effectiveBaseUrl =
    provider.baseUrl?.trim() || DEFAULT_BASE_URLS[provider.providerType] || '';
  const urlCheck = validateBaseUrl(effectiveBaseUrl);
  if (!urlCheck.ok) {
    throw new GatewayError('INVALID_CONFIG', urlCheck.error, { retryable: false });
  }

  const safeProvider: ResolvedProvider = {
    ...provider,
    baseUrl: urlCheck.normalizedUrl,
  };
  const safeReq: UnifiedTurnRequest = { ...req, provider: safeProvider };

  // 本地 Ollama / LM Studio 默认收敛并发为 1，云端取配置值（默认 4）
  const concurrencyLimit = urlCheck.isLocal
    ? 1
    : Math.max(1, Math.min(8, safeProvider.concurrencyLimit || 4));

  const maxAttempts = 3; // 首试 + 最多 2 次指数退避重试
  const ttftTimeoutMs = req.ttftTimeoutMs ?? 60_000;
  const totalTimeoutMs = req.totalTimeoutMs ?? 180_000;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (externalSignal?.aborted) {
      throw new GatewayError('ABORTED', '请求已取消');
    }

    const release = await credentialLimiter.acquire(
      safeProvider.baseUrl,
      safeProvider.apiKey,
      concurrencyLimit,
      externalSignal,
    );

    const attemptController = new AbortController();
    let timeoutKind: 'ttft' | 'total' | null = null;
    let firstTokenReceived = false;

    const onExternalAbort = () => attemptController.abort();
    externalSignal?.addEventListener('abort', onExternalAbort, { once: true });

    const ttftTimer = setTimeout(() => {
      if (!firstTokenReceived) {
        timeoutKind = 'ttft';
        attemptController.abort();
      }
    }, ttftTimeoutMs);

    const totalTimer = setTimeout(() => {
      timeoutKind = 'total';
      attemptController.abort();
    }, totalTimeoutMs);

    try {
      const innerStream = dispatchAdapter(safeReq, attemptController.signal);
      for await (const chunk of innerStream) {
        if (!firstTokenReceived && (chunk.type === 'text_delta' || chunk.type === 'reasoning_delta')) {
          firstTokenReceived = true;
          clearTimeout(ttftTimer);
        }
        yield chunk;
      }
      return;
    } catch (rawErr) {
      const err = normalizeError(rawErr, timeoutKind, externalSignal?.aborted);
      // 一旦已经吐出内容，不再自动静默重跑以防前端重复拼接；仅对首字前的可重试错误做退避重试
      if (!firstTokenReceived && err.retryable && attempt < maxAttempts) {
        const backoff = err.retryAfterMs ?? Math.min(12_000, 1000 * 2 ** (attempt - 1));
        release();
        clearTimeout(ttftTimer);
        clearTimeout(totalTimer);
        externalSignal?.removeEventListener('abort', onExternalAbort);
        await sleepWithAbort(backoff, externalSignal);
        continue;
      }
      throw err;
    } finally {
      clearTimeout(ttftTimer);
      clearTimeout(totalTimer);
      externalSignal?.removeEventListener('abort', onExternalAbort);
      release();
    }
  }
}

function dispatchAdapter(
  req: UnifiedTurnRequest,
  signal: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  switch (req.provider.providerType) {
    case 'openai_compatible':
      return streamOpenAiCompatible(req, signal);
    case 'anthropic':
      return streamAnthropic(req, signal);
    case 'gemini':
      return streamGemini(req, signal);
    case 'demo_simulator':
      return streamDemoSimulator(req, signal);
    default:
      throw new GatewayError(
        'INVALID_CONFIG',
        `未知的模型协议类型: ${String(req.provider.providerType)}`,
      );
  }
}

function normalizeError(
  err: unknown,
  timeoutKind: 'ttft' | 'total' | null,
  externalAborted?: boolean,
): GatewayError {
  if (externalAborted) {
    return new GatewayError('ABORTED', '用户已中止当前任务', { retryable: false });
  }
  if (timeoutKind === 'ttft') {
    return new GatewayError('TIMEOUT', '等待模型首字响应超时（TTFT Timeout）', {
      retryable: true,
    });
  }
  if (timeoutKind === 'total') {
    return new GatewayError('TIMEOUT', '模型生成总时长超时（Turn Timeout）', {
      retryable: false,
    });
  }
  if (err instanceof GatewayError) {
    return err;
  }
  const msg = sanitizeLogText(
    err instanceof Error ? err.message : String(err),
  );
  if (/abort|cancel/i.test(msg)) {
    return new GatewayError('ABORTED', msg || '请求已取消', { retryable: false });
  }
  return new GatewayError(
    'NETWORK_ERROR',
    `网络请求异常：${msg}`,
    { retryable: true },
  );
}

// ==================== 结构化 JSON 提取与修复工具 ====================

export function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function extractJsonCandidate(rawText: string): string {
  const cleaned = stripThinkBlocks(rawText);
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]?.trim()) {
    return fenced[1].trim();
  }
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket >= 0 && lastBracket > firstBracket) {
    return cleaned.slice(firstBracket, lastBracket + 1);
  }
  return cleaned;
}

export interface StructuredGenerationResult<T> {
  ok: boolean;
  data?: T;
  rawText: string;
  reasoningText: string;
  usage: UsageStats;
  validationError?: string;
}

/**
 * 深模块入口 2：结构化输出生成（含流式回调、剥离 <think>、jsonrepair 与 Zod 强校验）。
 */
export async function generateStructured<T>(
  req: UnifiedTurnRequest,
  schema: ZodType<T, ZodTypeDef, unknown>,
  opts?: {
    signal?: AbortSignal;
    onDelta?: (channel: 'reasoning' | 'content', delta: string) => void;
  },
): Promise<StructuredGenerationResult<T>> {
  let rawText = '';
  let reasoningText = '';
  let usage: UsageStats = {
    promptTokens: 0,
    completionTokens: 0,
    estimatedCostUsd: 0,
  };

  for await (const chunk of streamTurn({ ...req, jsonMode: true }, opts?.signal)) {
    if (chunk.type === 'reasoning_delta') {
      reasoningText += chunk.text;
      opts?.onDelta?.('reasoning', chunk.text);
    } else if (chunk.type === 'text_delta') {
      rawText += chunk.text;
      opts?.onDelta?.('content', chunk.text);
    } else if (chunk.type === 'usage') {
      usage = chunk.usage;
    } else if (chunk.type === 'error') {
      throw new GatewayError(chunk.code, chunk.message, {
        retryable: chunk.retryable,
        status: chunk.status,
      });
    }
  }

  if (usage.promptTokens === 0) {
    usage.promptTokens = estimateTokens(req.messages.map((m) => m.content).join('\n'));
  }
  if (usage.completionTokens === 0) {
    usage.completionTokens = estimateTokens(rawText + reasoningText);
  }

  const candidate = extractJsonCandidate(rawText);
  try {
    let parsed: unknown;
    try {
      parsed = JSON.parse(candidate);
    } catch {
      parsed = JSON.parse(jsonrepair(candidate));
    }
    const checked = schema.safeParse(parsed);
    if (checked.success) {
      return {
        ok: true,
        data: checked.data,
        rawText,
        reasoningText,
        usage,
      };
    }
    return {
      ok: false,
      rawText,
      reasoningText,
      usage,
      validationError: checked.error.issues
        .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
        .join('; '),
    };
  } catch (err) {
    return {
      ok: false,
      rawText,
      reasoningText,
      usage,
      validationError: sanitizeLogText(
        err instanceof Error ? err.message : 'JSON 解析失败',
      ),
    };
  }
}

/**
 * 深模块入口 3：配置台「一键连通性体检」。
 */
export async function probeEndpoint(providerId: string): Promise<ProbeProviderResult> {
  const startedAt = Date.now();
  let provider: ResolvedProvider;
  try {
    provider = resolveProviderById(providerId);
  } catch (err) {
    const msg = sanitizeLogText(err instanceof Error ? err.message : String(err));
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      modelName: '',
      errorCode: 'INVALID_CONFIG',
      errorMessage: msg,
    };
  }

  if (provider.providerType === 'demo_simulator') {
    return {
      ok: true,
      latencyMs: 12,
      modelName: provider.modelName,
      sampleText: 'Demo Simulator 内置演示引擎就绪（免 API Key，支持完整多角色流式协作演示）',
      detectedReasoning: true,
    };
  }

  let sampleText = '';
  let detectedReasoning = false;
  try {
    const probeController = new AbortController();
    const timer = setTimeout(() => probeController.abort(), 20_000);
    try {
      for await (const chunk of streamTurn(
        {
          provider,
          messages: [
            { role: 'user', content: '请只回复 OK 两个字母。' },
          ],
          maxTokens: 32,
          temperature: 0,
          ttftTimeoutMs: 18_000,
          totalTimeoutMs: 20_000,
        },
        probeController.signal,
      )) {
        if (chunk.type === 'reasoning_delta' && chunk.text) {
          detectedReasoning = true;
        } else if (chunk.type === 'text_delta') {
          sampleText += chunk.text;
        }
      }
    } finally {
      clearTimeout(timer);
    }

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      modelName: provider.modelName,
      sampleText: sampleText.trim().slice(0, 120) || 'OK',
      detectedReasoning,
    };
  } catch (err) {
    const gErr = err instanceof GatewayError ? err : normalizeError(err, null);
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      modelName: provider.modelName,
      errorCode: gErr.code,
      errorMessage: sanitizeLogText(gErr.message),
    };
  }
}
