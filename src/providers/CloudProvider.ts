/**
 * DevFix AI Engine - Cloud LLM Provider
 *
 * OpenAI-compatible Cloud LLM provider supporting OpenAI, Anthropic (via proxy),
 * Gemini, and any OpenAI-compatible endpoint. Implements exponential backoff retry,
 * rate limit detection, privacy guard checks, and normalized error handling.
 */

import { BaseLLMProvider } from './LLMProvider';
import { LLMConfig, LLMRequest, LLMResponse, ProviderType, ChatMessage } from '../core/types';
import {
  AuthenticationError,
  RateLimitError,
  ProviderError,
  MalformedResponseError,
} from '../core/errors';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface CloudProviderConfig extends LLMConfig {
  /** Maximum number of retry attempts on transient failures (default: 3) */
  maxRetries?: number;
  /** Initial backoff delay in ms for exponential retry (default: 1000) */
  initialBackoffMs?: number;
  /** Maximum backoff delay in ms (default: 30000) */
  maxBackoffMs?: number;
  /** Optional privacy guard to prevent external network calls in Local Mode */
  privacyGuard?: LocalPrivacyGuard;
}

interface OpenAIMessage {
  role: string;
  content: string;
  name?: string;
}

interface OpenAIChoice {
  index: number;
  message: { role: string; content: string };
  finish_reason: string;
}

interface OpenAIUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

interface OpenAIResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: OpenAIChoice[];
  usage?: OpenAIUsage;
}

export class CloudLLMProvider extends BaseLLMProvider {
  public readonly providerName = 'cloud';
  public readonly providerType: ProviderType = 'cloud';

  private readonly maxRetries: number;
  private readonly initialBackoffMs: number;
  private readonly maxBackoffMs: number;
  private readonly privacyGuard?: LocalPrivacyGuard;

  constructor(config: CloudProviderConfig) {
    super(config);
    this.maxRetries = config.maxRetries ?? 3;
    this.initialBackoffMs = config.initialBackoffMs ?? 1000;
    this.maxBackoffMs = config.maxBackoffMs ?? 30000;
    this.privacyGuard = config.privacyGuard;
  }

  public async isAvailable(): Promise<boolean> {
    try {
      const baseUrl = this.config.baseUrl ?? 'https://api.openai.com/v1';
      this.privacyGuard?.assertAllowedUrl(baseUrl, 'CloudLLMProvider.isAvailable');

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5000);

      try {
        const response = await fetch(`${baseUrl}/models`, {
          method: 'GET',
          headers: this.buildHeaders(),
          signal: controller.signal,
        });
        return response.ok || response.status === 401;
      } finally {
        clearTimeout(timer);
      }
    } catch {
      return false;
    }
  }

  protected async executeChat(
    request: LLMRequest,
    effectiveConfig: LLMConfig,
    signal: AbortSignal
  ): Promise<LLMResponse> {
    const baseUrl = effectiveConfig.baseUrl ?? 'https://api.openai.com/v1';
    const url = `${baseUrl}/chat/completions`;

    this.privacyGuard?.assertAllowedProvider(this.providerType);
    this.privacyGuard?.assertAllowedUrl(url, 'CloudLLMProvider.complete');

    const body = this.buildRequestBody(request, effectiveConfig);
    const headers = this.buildHeaders(effectiveConfig);

    let lastError: Error | null = null;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (signal.aborted) {
        throw new Error('Operation aborted due to timeout');
      }

      try {
        const startTime = Date.now();

        const response = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal,
        });

        if (!response.ok) {
          const errorBody = await response.text().catch(() => '');

          if (response.status === 401 || response.status === 403) {
            throw new AuthenticationError(this.providerName);
          }

          if (response.status === 429) {
            const retryAfter = response.headers.get('retry-after');
            const retryAfterMs = retryAfter ? parseInt(retryAfter, 10) * 1000 : undefined;

            if (attempt < this.maxRetries) {
              await this.backoff(attempt, signal);
              continue;
            }
            throw new RateLimitError(this.providerName, retryAfterMs);
          }

          if (response.status >= 500 && attempt < this.maxRetries) {
            await this.backoff(attempt, signal);
            continue;
          }

          throw new ProviderError(
            `Cloud API returned HTTP ${response.status}: ${errorBody.substring(0, 200)}`,
            this.providerName,
            response.status
          );
        }

        const json = (await response.json()) as OpenAIResponse;
        const durationMs = Date.now() - startTime;

        return this.parseResponse(json, effectiveConfig, durationMs);
      } catch (err) {
        if (
          err instanceof AuthenticationError ||
          err instanceof RateLimitError ||
          err instanceof ProviderError ||
          err instanceof MalformedResponseError
        ) {
          throw err;
        }

        if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw err;
        }

        lastError = err instanceof Error ? err : new Error(String(err));

        if (attempt < this.maxRetries) {
          await this.backoff(attempt, signal);
          continue;
        }
      }
    }

    throw lastError ?? new ProviderError('Cloud provider request failed after retries', this.providerName);
  }

  private buildRequestBody(
    request: LLMRequest,
    config: LLMConfig
  ): Record<string, unknown> {
    const messages: OpenAIMessage[] = request.messages.map((m: ChatMessage) => ({
      role: m.role,
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
    }));

    const body: Record<string, unknown> = {
      model: config.model,
      messages,
    };

    if (config.temperature !== undefined) body.temperature = config.temperature;
    if (config.maxTokens !== undefined) body.max_tokens = config.maxTokens;
    if (config.topP !== undefined) body.top_p = config.topP;
    if (config.stop !== undefined) body.stop = config.stop;

    if (request.responseFormat === 'json_object') {
      body.response_format = { type: 'json_object' };
    }

    return body;
  }

  private buildHeaders(config?: LLMConfig): Record<string, string> {
    const cfg = config ?? this.config;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (cfg.apiKey) {
      headers['Authorization'] = `Bearer ${cfg.apiKey}`;
    }

    if (cfg.organization) {
      headers['OpenAI-Organization'] = cfg.organization;
    }

    if (cfg.headers) {
      Object.assign(headers, cfg.headers);
    }

    return headers;
  }

  private parseResponse(
    json: OpenAIResponse,
    config: LLMConfig,
    durationMs: number
  ): LLMResponse {
    if (!json.choices || json.choices.length === 0) {
      throw new MalformedResponseError(
        'Cloud API returned response with no choices',
        JSON.stringify(json).substring(0, 500)
      );
    }

    const choice = json.choices[0];

    return {
      content: choice.message?.content ?? '',
      model: json.model ?? config.model,
      provider: this.providerName,
      usage: json.usage
        ? {
            promptTokens: json.usage.prompt_tokens ?? 0,
            completionTokens: json.usage.completion_tokens ?? 0,
            totalTokens: json.usage.total_tokens ?? 0,
          }
        : undefined,
      finishReason: choice.finish_reason ?? 'stop',
      durationMs,
      raw: json,
    };
  }

  private async backoff(attempt: number, signal: AbortSignal): Promise<void> {
    if (signal.aborted) {
      throw new Error('Operation aborted during backoff');
    }

    const delay = Math.min(
      this.initialBackoffMs * Math.pow(2, attempt) + Math.random() * 500,
      this.maxBackoffMs
    );

    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new Error('Operation aborted during backoff'));
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, delay);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  }
}

export { CloudLLMProvider as CloudProvider };
