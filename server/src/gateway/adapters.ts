import { sanitizeLogText } from '../crypto';
import { parseRetryAfterMs } from './limiter';
import {
  GatewayError,
  estimateCostUsd,
  estimateTokens,
  isOpenAiOSeriesModel,
  isReasoningModelName,
} from './types';
import type {
  GatewayMessage,
  UnifiedStreamChunk,
  UnifiedTurnRequest,
} from './types';

// ==================== 流式 <think>...</think> 状态机剥离器 ====================

export class ThinkTagSplitter {
  private inThink = false;
  private carry = '';

  push(chunk: string): Array<{ type: 'reasoning_delta' | 'text_delta'; text: string }> {
    const out: Array<{ type: 'reasoning_delta' | 'text_delta'; text: string }> = [];
    if (!chunk) return out;

    let buf = this.carry + chunk;
    this.carry = '';

    while (buf.length > 0) {
      if (!this.inThink) {
        const openIdx = buf.toLowerCase().indexOf('<think>');
        if (openIdx >= 0) {
          if (openIdx > 0) {
            out.push({ type: 'text_delta', text: buf.slice(0, openIdx) });
          }
          buf = buf.slice(openIdx + '<think>'.length);
          this.inThink = true;
          continue;
        }
        // 保留可能是 "<think>" 前缀的尾部字符等待下一块
        const partialIdx = this.findPartialSuffix(buf, '<think>');
        if (partialIdx >= 0) {
          if (partialIdx > 0) {
            out.push({ type: 'text_delta', text: buf.slice(0, partialIdx) });
          }
          this.carry = buf.slice(partialIdx);
          break;
        }
        out.push({ type: 'text_delta', text: buf });
        break;
      } else {
        const closeIdx = buf.toLowerCase().indexOf('</think>');
        if (closeIdx >= 0) {
          if (closeIdx > 0) {
            out.push({ type: 'reasoning_delta', text: buf.slice(0, closeIdx) });
          }
          buf = buf.slice(closeIdx + '</think>'.length);
          this.inThink = false;
          continue;
        }
        const partialIdx = this.findPartialSuffix(buf, '</think>');
        if (partialIdx >= 0) {
          if (partialIdx > 0) {
            out.push({ type: 'reasoning_delta', text: buf.slice(0, partialIdx) });
          }
          this.carry = buf.slice(partialIdx);
          break;
        }
        out.push({ type: 'reasoning_delta', text: buf });
        break;
      }
    }

    return out;
  }

  flush(): Array<{ type: 'reasoning_delta' | 'text_delta'; text: string }> {
    if (!this.carry) return [];
    const leftover = this.carry;
    this.carry = '';
    return [{ type: this.inThink ? 'reasoning_delta' : 'text_delta', text: leftover }];
  }

  private findPartialSuffix(text: string, tag: string): number {
    const lower = text.toLowerCase();
    const maxLen = Math.min(lower.length, tag.length - 1);
    for (let len = maxLen; len >= 1; len -= 1) {
      if (lower.endsWith(tag.slice(0, len))) {
        return text.length - len;
      }
    }
    return -1;
  }
}

// ==================== 通用 SSE 行流读取器 ====================

async function* readSsePayloads(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncIterable<{ event?: string; data: string }> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let currentEvent: string | undefined;
  let dataLines: string[] = [];

  try {
    while (true) {
      if (signal?.aborted) {
        throw new GatewayError('ABORTED', '流式读取已取消');
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (line === '') {
          if (dataLines.length > 0) {
            yield { event: currentEvent, data: dataLines.join('\n') };
            dataLines = [];
          }
          currentEvent = undefined;
          continue;
        }
        if (line.startsWith(':')) continue;
        if (line.startsWith('event:')) {
          currentEvent = line.slice('event:'.length).trim();
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice('data:'.length).trimStart());
        }
      }
    }

    if (buffer.trim()) {
      const trimmed = buffer.trim();
      if (trimmed.startsWith('data:')) {
        dataLines.push(trimmed.slice('data:'.length).trimStart());
      }
    }
    if (dataLines.length > 0) {
      yield { event: currentEvent, data: dataLines.join('\n') };
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore cancel errors
    }
    reader.releaseLock();
  }
}

async function throwHttpGatewayError(res: Response, providerLabel: string): Promise<never> {
  const status = res.status;
  const rawBody = await res.text().catch(() => '');
  const snippet = sanitizeLogText(rawBody).slice(0, 320);
  const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));

  if (status === 401 || status === 403) {
    throw new GatewayError(
      'AUTH_FAILED',
      `${providerLabel} 鉴权失败 (HTTP ${status})：请检查 API Key 或权限配置。${snippet ? ` 详情: ${snippet}` : ''}`,
      { retryable: false, status },
    );
  }
  if (status === 429) {
    throw new GatewayError(
      'RATE_LIMIT',
      `${providerLabel} 触发限流 (HTTP 429)。${snippet ? ` 详情: ${snippet}` : ''}`,
      { retryable: true, status, retryAfterMs },
    );
  }
  if (
    status === 400 &&
    /context|maximum|token limit|too long/i.test(rawBody)
  ) {
    throw new GatewayError(
      'CONTEXT_OVERFLOW',
      `${providerLabel} 上下文超出模型限制 (HTTP 400)：${snippet}`,
      { retryable: false, status },
    );
  }
  if (status >= 500) {
    throw new GatewayError(
      'UPSTREAM_5XX',
      `${providerLabel} 上游服务异常 (HTTP ${status})：${snippet}`,
      { retryable: true, status, retryAfterMs },
    );
  }
  throw new GatewayError(
    'INVALID_CONFIG',
    `${providerLabel} 请求失败 (HTTP ${status})：${snippet || res.statusText}`,
    { retryable: false, status },
  );
}

// ==================== 1. OpenAI-Compatible 适配器 ====================

function resolveOpenAiEndpoint(baseUrl: string): string {
  const clean = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  if (clean.endsWith('/chat/completions')) return clean;
  if (clean.endsWith('/v1') || clean.endsWith('/v1beta') || /\/v\d+$/.test(clean)) {
    return `${clean}/chat/completions`;
  }
  return `${clean}/v1/chat/completions`;
}

export async function* streamOpenAiCompatible(
  req: UnifiedTurnRequest,
  signal: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  const startedAt = Date.now();
  const { provider } = req;
  const endpoint = resolveOpenAiEndpoint(provider.baseUrl);
  const oSeries = isOpenAiOSeriesModel(provider.modelName);
  const isReasoning =
    Boolean(provider.capabilities.isReasoning) ||
    isReasoningModelName(provider.modelName);

  const mappedMessages = req.messages.map((m) => ({
    role: oSeries && m.role === 'system' ? 'developer' : m.role,
    content: m.content,
  }));

  const buildPayload = (includeStreamOptions: boolean): Record<string, unknown> => {
    const body: Record<string, unknown> = {
      model: provider.modelName,
      messages: mappedMessages,
      stream: true,
    };

    if (includeStreamOptions) {
      body.stream_options = { include_usage: true };
    }

    const maxTokens = req.maxTokens ?? provider.defaultParams.maxTokens;
    if (maxTokens && maxTokens > 0) {
      if (oSeries) {
        body.max_completion_tokens = maxTokens;
      } else {
        body.max_tokens = maxTokens;
      }
    }

    if (!oSeries) {
      const temp = req.temperature ?? provider.defaultParams.temperature;
      if (typeof temp === 'number') body.temperature = temp;
      const topP = req.topP ?? provider.defaultParams.topP;
      if (typeof topP === 'number') body.top_p = topP;
    }

    if (req.jsonMode && provider.capabilities.supportsJsonSchema !== false && !isReasoning) {
      body.response_format = { type: 'json_object' };
    }

    // 本地 Ollama 通过 /v1 兼容接口时透传可选上下文窗口参数
    if (provider.defaultParams.numCtx && /11434|ollama/i.test(endpoint)) {
      body.options = { num_ctx: provider.defaultParams.numCtx };
    }

    return body;
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  };
  if (provider.apiKey) {
    headers.Authorization = `Bearer ${provider.apiKey}`;
  }
  if (/openrouter\.ai/i.test(endpoint)) {
    headers['HTTP-Referer'] = 'https://council-studio.local';
    headers['X-Title'] = 'Council Studio';
  }

  let res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(buildPayload(true)),
    signal,
  });

  // 兼容部分不支持 stream_options 的第三方中转站，自动降级重试 1 次
  if (res.status === 400) {
    const errText = await res.clone().text().catch(() => '');
    if (/stream_options|response_format/i.test(errText)) {
      const fallbackBody = buildPayload(false);
      delete fallbackBody.response_format;
      res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(fallbackBody),
        signal,
      });
    }
  }

  if (!res.ok) {
    await throwHttpGatewayError(res, `OpenAI 兼容端点 (${provider.modelName})`);
  }

  if (!res.body) {
    throw new GatewayError('UPSTREAM_5XX', '上游响应体为空', { retryable: true });
  }

  const shouldSplitThink = provider.capabilities.stripThinkTags !== false;
  const splitter = new ThinkTagSplitter();
  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let cachedTokens = 0;
  let totalReasoningChars = '';
  let totalContentChars = '';

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    // 少数代理强制返回非流式 JSON，优雅兼容
    const json = (await res.json()) as Record<string, unknown>;
    const choices = (json.choices as Array<Record<string, unknown>>) || [];
    const msg = (choices[0]?.message as Record<string, unknown>) || {};
    const rText = String(msg.reasoning_content ?? msg.reasoning ?? '');
    const cText = String(msg.content ?? '');
    if (rText) {
      totalReasoningChars += rText;
      yield { type: 'reasoning_delta', text: rText };
    }
    if (cText) {
      const pieces = shouldSplitThink
        ? [...splitter.push(cText), ...splitter.flush()]
        : [{ type: 'text_delta' as const, text: cText }];
      for (const p of pieces) {
        if (p.type === 'reasoning_delta') totalReasoningChars += p.text;
        else totalContentChars += p.text;
        yield p;
      }
    }
    const usage = json.usage as Record<string, unknown> | undefined;
    if (usage) {
      promptTokens = Number(usage.prompt_tokens ?? 0);
      completionTokens = Number(usage.completion_tokens ?? 0);
    }
  } else {
    for await (const frame of readSsePayloads(res.body, signal)) {
      if (frame.data === '[DONE]') break;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(frame.data) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (parsed.error && typeof parsed.error === 'object') {
        const errObj = parsed.error as Record<string, unknown>;
        throw new GatewayError(
          'UPSTREAM_5XX',
          sanitizeLogText(String(errObj.message || '上游流式返回错误')),
          { retryable: false },
        );
      }

      const usage = parsed.usage as Record<string, unknown> | undefined;
      if (usage) {
        promptTokens = Number(usage.prompt_tokens ?? promptTokens);
        completionTokens = Number(usage.completion_tokens ?? completionTokens);
        const promptDetails = usage.prompt_tokens_details as Record<string, unknown> | undefined;
        const compDetails = usage.completion_tokens_details as Record<string, unknown> | undefined;
        if (promptDetails?.cached_tokens) {
          cachedTokens = Number(promptDetails.cached_tokens);
        }
        if (compDetails?.reasoning_tokens) {
          reasoningTokens = Number(compDetails.reasoning_tokens);
        }
      }

      const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
      const choice = choices?.[0];
      if (!choice) continue;

      const delta = (choice.delta as Record<string, unknown>) || {};
      const reasoningPiece =
        typeof delta.reasoning_content === 'string'
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string'
            ? delta.reasoning
            : '';

      if (reasoningPiece) {
        totalReasoningChars += reasoningPiece;
        yield { type: 'reasoning_delta', text: reasoningPiece };
      }

      const contentPiece = typeof delta.content === 'string' ? delta.content : '';
      if (contentPiece) {
        const pieces = shouldSplitThink
          ? splitter.push(contentPiece)
          : [{ type: 'text_delta' as const, text: contentPiece }];
        for (const p of pieces) {
          if (p.type === 'reasoning_delta') totalReasoningChars += p.text;
          else totalContentChars += p.text;
          yield p;
        }
      }
    }

    for (const p of splitter.flush()) {
      if (p.type === 'reasoning_delta') totalReasoningChars += p.text;
      else totalContentChars += p.text;
      yield p;
    }
  }

  if (promptTokens === 0) {
    promptTokens = estimateTokens(req.messages.map((m) => m.content).join('\n'));
  }
  if (completionTokens === 0) {
    completionTokens = estimateTokens(totalContentChars + totalReasoningChars);
  }
  if (reasoningTokens === 0 && totalReasoningChars) {
    reasoningTokens = estimateTokens(totalReasoningChars);
  }

  yield {
    type: 'usage',
    usage: {
      promptTokens,
      completionTokens,
      reasoningTokens,
      cachedTokens,
      estimatedCostUsd: estimateCostUsd(
        promptTokens,
        completionTokens,
        provider.pricing,
      ),
      latencyMs: Date.now() - startedAt,
    },
  };
}

// ==================== 2. Anthropic Messages API 适配器 ====================

function resolveAnthropicEndpoint(baseUrl: string): string {
  const clean = (baseUrl || 'https://api.anthropic.com').replace(/\/+$/, '');
  if (clean.endsWith('/messages')) return clean;
  if (clean.endsWith('/v1')) return `${clean}/messages`;
  return `${clean}/v1/messages`;
}

/**
 * Anthropic 严格要求 user/assistant 严格交替且首条为 user，合并连续同角色消息防 400。
 */
function normalizeAnthropicMessages(messages: GatewayMessage[]): {
  systemText: string;
  convo: Array<{ role: 'user' | 'assistant'; content: string }>;
} {
  const systemParts: string[] = [];
  const convo: Array<{ role: 'user' | 'assistant'; content: string }> = [];

  for (const m of messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const last = convo.at(-1);
    if (last && last.role === role) {
      last.content = `${last.content}\n\n${m.content}`;
    } else {
      convo.push({ role, content: m.content });
    }
  }

  if (convo.length === 0) {
    convo.push({ role: 'user', content: '请开始分析。' });
  } else if (convo[0].role !== 'user') {
    convo.unshift({ role: 'user', content: '请基于上述上下文继续。' });
  }

  return { systemText: systemParts.join('\n\n'), convo };
}

export async function* streamAnthropic(
  req: UnifiedTurnRequest,
  signal: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  const startedAt = Date.now();
  const { provider } = req;
  const endpoint = resolveAnthropicEndpoint(provider.baseUrl);
  const { systemText, convo } = normalizeAnthropicMessages(req.messages);

  const thinkingBudget =
    req.thinkingBudget ?? provider.defaultParams.thinkingBudget ?? 0;
  const maxTokens = Math.max(
    req.maxTokens ?? provider.defaultParams.maxTokens ?? 2048,
    thinkingBudget > 0 ? thinkingBudget + 1024 : 256,
  );

  const body: Record<string, unknown> = {
    model: provider.modelName,
    max_tokens: maxTokens,
    messages: convo,
    stream: true,
  };

  if (systemText) {
    body.system = systemText;
  }

  if (thinkingBudget >= 1024) {
    body.thinking = { type: 'enabled', budget_tokens: thinkingBudget };
  } else {
    const temp = req.temperature ?? provider.defaultParams.temperature;
    if (typeof temp === 'number') body.temperature = temp;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': provider.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    await throwHttpGatewayError(res, `Anthropic (${provider.modelName})`);
  }
  if (!res.body) {
    throw new GatewayError('UPSTREAM_5XX', 'Anthropic 响应体为空', { retryable: true });
  }

  let promptTokens = 0;
  let completionTokens = 0;
  let totalReasoning = '';
  let totalContent = '';

  for await (const frame of readSsePayloads(res.body, signal)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      continue;
    }

    const evtType = String(parsed.type || frame.event || '');
    if (evtType === 'error') {
      const errObj = (parsed.error as Record<string, unknown>) || {};
      throw new GatewayError(
        'UPSTREAM_5XX',
        sanitizeLogText(String(errObj.message || 'Anthropic 流错误')),
        { retryable: false },
      );
    }

    if (evtType === 'message_start') {
      const msg = parsed.message as Record<string, unknown> | undefined;
      const usage = msg?.usage as Record<string, unknown> | undefined;
      if (usage?.input_tokens) promptTokens = Number(usage.input_tokens);
    } else if (evtType === 'message_delta') {
      const usage = parsed.usage as Record<string, unknown> | undefined;
      if (usage?.output_tokens) completionTokens = Number(usage.output_tokens);
    } else if (evtType === 'content_block_delta') {
      const delta = parsed.delta as Record<string, unknown> | undefined;
      const dType = String(delta?.type || '');
      if (dType === 'thinking_delta' && typeof delta?.thinking === 'string') {
        totalReasoning += delta.thinking;
        yield { type: 'reasoning_delta', text: delta.thinking };
      } else if (dType === 'text_delta' && typeof delta?.text === 'string') {
        totalContent += delta.text;
        yield { type: 'text_delta', text: delta.text };
      }
    }
  }

  if (promptTokens === 0) {
    promptTokens = estimateTokens(req.messages.map((m) => m.content).join('\n'));
  }
  if (completionTokens === 0) {
    completionTokens = estimateTokens(totalContent + totalReasoning);
  }

  yield {
    type: 'usage',
    usage: {
      promptTokens,
      completionTokens,
      reasoningTokens: estimateTokens(totalReasoning),
      cachedTokens: 0,
      estimatedCostUsd: estimateCostUsd(
        promptTokens,
        completionTokens,
        provider.pricing,
      ),
      latencyMs: Date.now() - startedAt,
    },
  };
}

// ==================== 3. Google Gemini GenerateContent SSE 适配器 ====================

function resolveGeminiEndpoint(baseUrl: string, modelName: string): string {
  const clean = (
    baseUrl || 'https://generativelanguage.googleapis.com/v1beta'
  ).replace(/\/+$/, '');
  const cleanModel = modelName.replace(/^models\//, '');
  if (clean.includes(':streamGenerateContent')) {
    return clean.includes('alt=sse') ? clean : `${clean}${clean.includes('?') ? '&' : '?'}alt=sse`;
  }
  const baseWithVersion = /\/v1(beta|alpha)?$/.test(clean)
    ? clean
    : `${clean}/v1beta`;
  return `${baseWithVersion}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`;
}

export async function* streamGemini(
  req: UnifiedTurnRequest,
  signal: AbortSignal,
): AsyncIterable<UnifiedStreamChunk> {
  const startedAt = Date.now();
  const { provider } = req;
  const endpoint = resolveGeminiEndpoint(provider.baseUrl, provider.modelName);

  const systemParts: string[] = [];
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

  for (const m of req.messages) {
    if (m.role === 'system') {
      if (m.content.trim()) systemParts.push(m.content.trim());
      continue;
    }
    const role: 'user' | 'model' = m.role === 'assistant' ? 'model' : 'user';
    const last = contents.at(-1);
    if (last && last.role === role) {
      last.parts.push({ text: m.content });
    } else {
      contents.push({ role, parts: [{ text: m.content }] });
    }
  }

  if (contents.length === 0) {
    contents.push({ role: 'user', parts: [{ text: '请开始分析。' }] });
  }

  const generationConfig: Record<string, unknown> = {};
  const temp = req.temperature ?? provider.defaultParams.temperature;
  if (typeof temp === 'number') generationConfig.temperature = temp;
  const topP = req.topP ?? provider.defaultParams.topP;
  if (typeof topP === 'number') generationConfig.topP = topP;
  const maxTokens = req.maxTokens ?? provider.defaultParams.maxTokens;
  if (maxTokens && maxTokens > 0) generationConfig.maxOutputTokens = maxTokens;
  if (req.jsonMode) {
    generationConfig.responseMimeType = 'application/json';
  }

  const body: Record<string, unknown> = {
    contents,
    generationConfig,
  };
  if (systemParts.length > 0) {
    body.systemInstruction = {
      parts: [{ text: systemParts.join('\n\n') }],
    };
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (provider.apiKey) {
    headers['x-goog-api-key'] = provider.apiKey;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    await throwHttpGatewayError(res, `Gemini (${provider.modelName})`);
  }
  if (!res.body) {
    throw new GatewayError('UPSTREAM_5XX', 'Gemini 响应体为空', { retryable: true });
  }

  let promptTokens = 0;
  let completionTokens = 0;
  let reasoningTokens = 0;
  let totalReasoning = '';
  let totalContent = '';
  let gotAnyCandidateText = false;
  let blockedReason = '';

  for await (const frame of readSsePayloads(res.body, signal)) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      continue;
    }

    const promptFeedback = parsed.promptFeedback as Record<string, unknown> | undefined;
    if (promptFeedback?.blockReason) {
      blockedReason = String(promptFeedback.blockReason);
    }

    const usageMeta = parsed.usageMetadata as Record<string, unknown> | undefined;
    if (usageMeta) {
      promptTokens = Number(usageMeta.promptTokenCount ?? promptTokens);
      completionTokens = Number(usageMeta.candidatesTokenCount ?? completionTokens);
      if (usageMeta.thoughtsTokenCount) {
        reasoningTokens = Number(usageMeta.thoughtsTokenCount);
      }
    }

    const candidates = parsed.candidates as Array<Record<string, unknown>> | undefined;
    const candidate = candidates?.[0];
    if (!candidate) continue;

    const finishReason = String(candidate.finishReason || '');
    if (finishReason === 'SAFETY' || finishReason === 'RECITATION' || finishReason === 'PROHIBITED_CONTENT') {
      blockedReason = finishReason;
    }

    const content = candidate.content as Record<string, unknown> | undefined;
    const parts = (content?.parts as Array<Record<string, unknown>>) || [];
    for (const part of parts) {
      const text = typeof part.text === 'string' ? part.text : '';
      if (!text) continue;
      gotAnyCandidateText = true;
      if (part.thought === true) {
        totalReasoning += text;
        yield { type: 'reasoning_delta', text };
      } else {
        totalContent += text;
        yield { type: 'text_delta', text };
      }
    }
  }

  if (!gotAnyCandidateText && blockedReason) {
    throw new GatewayError(
      'CONTENT_FILTER',
      `Gemini 安全策略拦截了本次响应 (${blockedReason})，请调整议题表述或切换其他模型`,
      { retryable: false },
    );
  }

  if (promptTokens === 0) {
    promptTokens = estimateTokens(req.messages.map((m) => m.content).join('\n'));
  }
  if (completionTokens === 0) {
    completionTokens = estimateTokens(totalContent + totalReasoning);
  }

  yield {
    type: 'usage',
    usage: {
      promptTokens,
      completionTokens,
      reasoningTokens: reasoningTokens || estimateTokens(totalReasoning),
      cachedTokens: 0,
      estimatedCostUsd: estimateCostUsd(
        promptTokens,
        completionTokens,
        provider.pricing,
      ),
      latencyMs: Date.now() - startedAt,
    },
  };
}
