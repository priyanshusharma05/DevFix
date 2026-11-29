/**
 * DevFix AI Engine - LocalAI Provider
 *
 * Connects to a LocalAI server running an OpenAI-compatible local endpoint.
 * Default URL: http://localhost:8080/v1
 * Enforces localhost isolation via LocalPrivacyGuard.
 */

import { BaseLLMProvider } from './LLMProvider';
import { LLMConfig, LLMRequest, LLMResponse, ProviderType, ChatMessage } from '../core/types';
import { ProviderError, MalformedResponseError } from '../core/errors';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface LocalAIProviderConfig extends LLMConfig {
  /** LocalAI server base URL (default: http://localhost:8080/v1) */
  localAIBaseUrl?: string;
  /** Optional privacy guard enforcing local-only endpoints */
  privacyGuard?: LocalPrivacyGuard;
}

interface LocalAIChoice {
  index: number;
  message: { role: string; content: string };
  finish_reason: string;
}

interface LocalAIUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
}

interface LocalAIResponse {
  id: string;
  object: string;
  created: number;
  model: string;
  choices: LocalAIChoice[];
  usage?: LocalAIUsage;
}

export class LocalAIProvider extends BaseLLMProvider {
  public readonly providerName = 'localai';
  public readonly providerType: ProviderType = 'localai';

  private readonly localAIBaseUrl: string;
  private readonly privacyGuard: LocalPrivacyGuard;

  constructor(config: LocalAIProviderConfig) {
    super(config);
    this.localAIBaseUrl = (config.localAIBaseUrl ?? config.baseUrl ?? 'http://localhost:8080/v1').replace(/\/+$/, '');
    this.privacyGuard = config.privacyGuard ?? new LocalPrivacyGuard({ privacyMode: true });
  }

  public async isAvailable(): Promise<boolean> {
    try {
      this.privacyGuard.assertAllowedUrl(`${this.localAIBaseUrl}/models`, 'LocalAIProvider.isAvailable');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);

      try {
        const response = await fetch(`${this.localAIBaseUrl}/models`, {
          method: 'GET',
          signal: controller.signal,
        });
        return response.ok;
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
    const baseUrl = (effectiveConfig.baseUrl ?? this.localAIBaseUrl).replace(/\/+$/, '');
    const url = `${baseUrl}/chat/completions`;

    this.privacyGuard.assertAllowedUrl(url, 'LocalAIProvider.complete');

    const messages = request.messages.map((m: ChatMessage) => ({
      role: m.role,
      content: m.content,
      ...(m.name ? { name: m.name } : {}),
    }));

    const body: Record<string, unknown> = {
      model: effectiveConfig.model,
      messages,
    };

    if (effectiveConfig.temperature !== undefined) body.temperature = effectiveConfig.temperature;
    if (effectiveConfig.maxTokens !== undefined) body.max_tokens = effectiveConfig.maxTokens;
    if (effectiveConfig.topP !== undefined) body.top_p = effectiveConfig.topP;
    if (effectiveConfig.stop !== undefined) body.stop = effectiveConfig.stop;

    if (request.responseFormat === 'json_object') {
      body.response_format = { type: 'json_object' };
    }

    const startTime = Date.now();

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new ProviderError(
          `LocalAI returned HTTP ${response.status}: ${errorBody.substring(0, 200)}`,
          this.providerName,
          response.status
        );
      }

      const json = (await response.json()) as LocalAIResponse;
      const durationMs = Date.now() - startTime;

      return this.parseResponse(json, effectiveConfig, durationMs);
    } catch (err) {
      if (err instanceof ProviderError) throw err;

      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('ECONNREFUSED') || message.includes('fetch failed')) {
        throw new ProviderError(
          'LocalAI server not running or unreachable. Start it with: local-ai run',
          this.providerName,
          undefined,
          err
        );
      }
      throw err;
    }
  }

  private parseResponse(
    json: LocalAIResponse,
    config: LLMConfig,
    durationMs: number
  ): LLMResponse {
    if (!json.choices || json.choices.length === 0) {
      throw new MalformedResponseError(
        'LocalAI returned response with no choices',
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
}
