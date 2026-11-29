/**
 * DevFix AI Engine - Retry Manager
 *
 * Orchestrates the validation and self-correction feedback loop:
 * 1. Agent generates a patch
 * 2. Structural diff check & IValidationService verification
 * 3. If valid → return validated result
 * 4. If invalid → build self-correction prompt with errors → retry
 * 5. Repeat until success or max retries exhausted
 */

import { ILLMProvider } from '../providers/LLMProvider';
import { IValidationService, ValidationResult } from '../core/contracts';
import { CodeContext, PatchResult, ChatMessage } from '../core/types';
import { ResponseParser } from '../response/ResponseParser';
import { buildTargetedSelfCorrectionPrompt } from '../prompts/selfCorrection';

export interface RetryManagerOptions {
  /** Maximum number of retry attempts (default: 3) */
  maxRetries?: number;
  /** Whether to validate diffs structurally before sending to validation service */
  validateDiffStructure?: boolean;
}

export interface RetryAttempt {
  attempt: number;
  diff: string;
  validationResult: ValidationResult;
  durationMs: number;
}

export class RetryManager {
  private readonly maxRetries: number;
  private readonly validateDiffStructure: boolean;
  private readonly responseParser: ResponseParser;

  constructor(options?: RetryManagerOptions) {
    this.maxRetries = options?.maxRetries ?? 3;
    this.validateDiffStructure = options?.validateDiffStructure ?? true;
    this.responseParser = new ResponseParser();
  }

  public async executeWithRetry(
    provider: ILLMProvider,
    validationService: IValidationService,
    context: CodeContext,
    initialMessages: ChatMessage[]
  ): Promise<{ result: PatchResult; attempts: RetryAttempt[] }> {
    const attempts: RetryAttempt[] = [];
    const startTime = Date.now();
    let currentMessages = [...initialMessages];
    let lastExplanation = '';
    let lastRootCause: string | undefined;

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      const attemptStart = Date.now();

      const response = await provider.complete({
        messages: currentMessages,
        responseFormat: 'json_object',
      });

      const parsed = this.responseParser.parseResponse(response.content);
      lastExplanation = parsed.explanation;
      lastRootCause = parsed.rootCause;

      if (!parsed.diff || parsed.status !== 'success') {
        const result = this.responseParser.toPatchResult(parsed, {
          model: response.model,
          provider: response.provider as string,
          durationMs: Date.now() - startTime,
          retryCount: attempt,
          isValidated: false,
        });
        return { result, attempts };
      }

      if (this.validateDiffStructure) {
        const diffValidation = this.responseParser.validateDiff(parsed.diff);
        if (!diffValidation.isValid) {
          const attemptRecord: RetryAttempt = {
            attempt,
            diff: parsed.diff,
            validationResult: {
              isValid: false,
              errors: diffValidation.errors,
            },
            durationMs: Date.now() - attemptStart,
          };
          attempts.push(attemptRecord);

          if (attempt < this.maxRetries) {
            currentMessages = this.buildCorrectionMessages(
              currentMessages,
              response.content,
              diffValidation.errors,
              undefined,
              parsed.diff,
              attempt + 1,
              context
            );
          }
          continue;
        }
      }

      const validationResult = await validationService.validatePatch(
        context.filePath,
        parsed.diff
      );

      const attemptRecord: RetryAttempt = {
        attempt,
        diff: parsed.diff,
        validationResult,
        durationMs: Date.now() - attemptStart,
      };
      attempts.push(attemptRecord);

      if (validationResult.isValid) {
        const result = this.responseParser.toPatchResult(parsed, {
          model: response.model,
          provider: response.provider as string,
          durationMs: Date.now() - startTime,
          retryCount: attempt,
          isValidated: true,
          validationErrors: undefined,
        });
        return { result, attempts };
      }

      if (attempt < this.maxRetries) {
        currentMessages = this.buildCorrectionMessages(
          currentMessages,
          response.content,
          validationResult.errors,
          validationResult.warnings,
          parsed.diff,
          attempt + 1,
          context
        );
      }
    }

    const lastAttempt = attempts[attempts.length - 1];
    const result: PatchResult = {
      success: false,
      explanation: lastExplanation || 'Fix generation failed after maximum retry attempts.',
      rootCause: lastRootCause,
      diff: lastAttempt?.diff ?? '',
      filesChanged: lastAttempt ? this.responseParser.extractFilesFromDiff(lastAttempt.diff) : [],
      isValidated: false,
      validationErrors: lastAttempt?.validationResult.errors ?? ['Maximum retries exhausted'],
      retryCount: this.maxRetries,
      model: provider.getConfig().model,
      provider: provider.providerName,
      durationMs: Date.now() - startTime,
    };

    return { result, attempts };
  }

  private buildCorrectionMessages(
    previousMessages: ChatMessage[],
    previousAssistantContent: string,
    errors: string[],
    warnings: string[] | undefined,
    previousDiff: string,
    attemptNumber: number,
    context: CodeContext
  ): ChatMessage[] {
    const correctionContent = buildTargetedSelfCorrectionPrompt({
      validationErrors: errors,
      validationWarnings: warnings,
      previousDiff,
      attemptNumber,
      maxRetries: this.maxRetries,
      codeContext: context,
    });

    return [
      ...previousMessages,
      {
        role: 'assistant' as const,
        content: previousAssistantContent,
      },
      {
        role: 'user' as const,
        content: correctionContent,
      },
    ];
  }
}
