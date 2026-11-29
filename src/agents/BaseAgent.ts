/**
 * DevFix AI Engine - Base Agent
 *
 * Abstract base class for all agent modes (Instant, Smart, Deep).
 * Provides shared lifecycle management, prompt-injection checking,
 * telemetry, and response processing.
 */

import { ILLMProvider } from '../providers/LLMProvider';
import { IValidationService } from '../core/contracts';
import { CodeContext, PatchResult, AgentMode, ChatMessage } from '../core/types';
import { ResponseParser } from '../response/ResponseParser';
import { RetryManager } from '../validation/RetryManager';
import { ContextSanitizer } from '../context/ContextSanitizer';

export interface AgentOptions {
  /** Maximum retry attempts for validation loop */
  maxRetries?: number;
  /** Whether to run validation on generated patches */
  enableValidation?: boolean;
  /** Validation service instance (required if enableValidation is true) */
  validationService?: IValidationService;
  /** Enable prompt injection screening on explicit user requests (default: true) */
  enableInjectionDetection?: boolean;
}

export interface AgentExecutionResult {
  patchResult: PatchResult;
  mode: AgentMode;
  executionTimeMs: number;
  promptTokensUsed?: number;
  completionTokensUsed?: number;
}

export abstract class BaseAgent {
  public abstract readonly mode: AgentMode;
  protected readonly provider: ILLMProvider;
  protected readonly responseParser: ResponseParser;
  protected readonly retryManager: RetryManager;
  protected readonly sanitizer: ContextSanitizer;
  protected readonly options: AgentOptions;

  constructor(provider: ILLMProvider, options?: AgentOptions) {
    this.provider = provider;
    this.options = options ?? {};
    this.responseParser = new ResponseParser();
    this.sanitizer = new ContextSanitizer({
      enableInjectionDetection: options?.enableInjectionDetection ?? true,
    });
    this.retryManager = new RetryManager({
      maxRetries: options?.maxRetries ?? 3,
    });
  }

  public async execute(
    context: CodeContext,
    userRequest?: string
  ): Promise<AgentExecutionResult> {
    const startTime = Date.now();

    if (userRequest) {
      this.sanitizer.detectInjection(userRequest);
    }

    const messages = this.buildMessages(context, userRequest);

    let patchResult: PatchResult;
    let promptTokensUsed: number | undefined;
    let completionTokensUsed: number | undefined;

    if (this.options.enableValidation && this.options.validationService) {
      const { result } = await this.retryManager.executeWithRetry(
        this.provider,
        this.options.validationService,
        context,
        messages
      );
      patchResult = result;
    } else {
      const response = await this.provider.complete({
        messages,
        responseFormat: 'json_object',
      });

      promptTokensUsed = response.usage?.promptTokens;
      completionTokensUsed = response.usage?.completionTokens;

      const parsed = this.responseParser.parseResponse(response.content);
      patchResult = this.responseParser.toPatchResult(parsed, {
        model: response.model,
        provider: response.provider as string,
        durationMs: Date.now() - startTime,
        retryCount: 0,
        isValidated: false,
      });
    }

    return {
      patchResult,
      mode: this.mode,
      executionTimeMs: Date.now() - startTime,
      promptTokensUsed,
      completionTokensUsed,
    };
  }

  public async generateFix(
    context: CodeContext,
    userRequest?: string
  ): Promise<PatchResult> {
    const res = await this.execute(context, userRequest);
    return res.patchResult;
  }

  protected abstract buildMessages(
    context: CodeContext,
    userRequest?: string
  ): ChatMessage[];
}
