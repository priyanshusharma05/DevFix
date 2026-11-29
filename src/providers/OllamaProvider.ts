/**
 * DevFix AI Engine - Ollama Local LLM Provider
 *
 * Connects to a locally running Ollama instance at http://localhost:11434/api/chat.
 * Enforces localhost isolation via LocalPrivacyGuard when active.
 */

import { BaseLLMProvider } from './LLMProvider';
import { LLMConfig, LLMRequest, LLMResponse, ProviderType, ChatMessage } from '../core/types';
import { ProviderError, MalformedResponseError } from '../core/errors';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface OllamaProviderConfig extends LLMConfig {
  /** Ollama server URL (default: http://localhost:11434) */
  ollamaBaseUrl?: string;
  /** Optional privacy guard enforcing local-only endpoints */
  privacyGuard?: LocalPrivacyGuard;
}

interface OllamaMessage {
  role: string;
  content: string;
}

interface OllamaChatResponse {
  model: string;
  created_at: string;
  message: OllamaMessage;
  done: boolean;
  total_duration?: number;
  load_duration?: number;
  prompt_eval_count?: number;
  eval_count?: number;
  eval_duration?: number;
}

export class OllamaProvider extends BaseLLMProvider {
  public readonly providerName = 'ollama';
  public readonly providerType: ProviderType = 'ollama';

  private readonly ollamaBaseUrl: string;
  private readonly privacyGuard: LocalPrivacyGuard;

  constructor(config: OllamaProviderConfig) {
    super(config);
    this.ollamaBaseUrl = (config.ollamaBaseUrl ?? config.baseUrl ?? 'http://localhost:11434').replace(/\/+$/, '');
    this.privacyGuard = config.privacyGuard ?? new LocalPrivacyGuard({ privacyMode: true });
  }

  public async isAvailable(): Promise<boolean> {
    try {
      this.privacyGuard.assertAllowedUrl(`${this.ollamaBaseUrl}/api/tags`, 'OllamaProvider.isAvailable');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);

      try {
        const response = await fetch(`${this.ollamaBaseUrl}/api/tags`, {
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
    const baseUrl = (effectiveConfig.baseUrl ?? this.ollamaBaseUrl).replace(/\/+$/, '');
    const url = `${baseUrl}/api/chat`;

    this.privacyGuard.assertAllowedUrl(url, 'OllamaProvider.complete');

    const messages: OllamaMessage[] = request.messages.map((m: ChatMessage) => ({
      role: m.role,
      content: m.content,
    }));

    const options: Record<string, unknown> = {};
    if (effectiveConfig.temperature !== undefined) {
      options.temperature = effectiveConfig.temperature;
    }
    if (effectiveConfig.maxTokens !== undefined) {
      options.num_predict = effectiveConfig.maxTokens;
    }
    if (effectiveConfig.topP !== undefined) {
      options.top_p = effectiveConfig.topP;
    }

    const body: Record<string, unknown> = {
      model: effectiveConfig.model,
      messages,
      stream: false,
      options,
    };

    if (effectiveConfig.stop !== undefined) {
      body.stop = effectiveConfig.stop;
    }

    if (request.responseFormat === 'json_object') {
      body.format = 'json';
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
          `Ollama returned HTTP ${response.status}: ${errorBody.substring(0, 200)}`,
          this.providerName,
          response.status
        );
      }

      const json = (await response.json()) as OllamaChatResponse;
      const durationMs = Date.now() - startTime;

      return this.parseResponse(json, effectiveConfig, durationMs);
    } catch (err) {
      if (err instanceof ProviderError) throw err;

      const message = err instanceof Error ? err.message : String(err);
      if (message.includes('ECONNREFUSED') || message.includes('fetch failed')) {
        throw new ProviderError(
          'Ollama server not running or unreachable. Start it with: ollama serve',
          this.providerName,
          undefined,
          err
        );
      }
      throw err;
    }
  }

  private parseResponse(
    json: OllamaChatResponse,
    config: LLMConfig,
    durationMs: number
  ): LLMResponse {
    if (!json.message || typeof json.message.content !== 'string') {
      throw new MalformedResponseError(
        'Ollama returned response without valid message content',
        JSON.stringify(json).substring(0, 500)
      );
    }

    const promptTokens = json.prompt_eval_count ?? 0;
    const completionTokens = json.eval_count ?? 0;

    return {
      content: json.message.content,
      model: json.model ?? config.model,
      provider: this.providerName,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens: promptTokens + completionTokens,
      },
      finishReason: json.done ? 'stop' : 'length',
      durationMs,
      raw: json,
    };
  }
}
