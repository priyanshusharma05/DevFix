/**
 * DevFix AI Engine - Deep Agent
 *
 * Multi-step reasoning agent for intricate architectural and runtime bugs.
 * Handles cross-module stack traces, failing integration tests, and AST summaries.
 * Employs self-questioning and token-budgeted reasoning passes.
 */

import { BaseAgent } from './BaseAgent';
import { AgentOptions } from './BaseAgent';
import { ILLMProvider } from '../providers/LLMProvider';
import { CodeContext, AgentMode, ChatMessage } from '../core/types';
import { SYSTEM_PROMPT_DEEP } from '../prompts/systemPrompts';
import { buildDeepAnalysisPrompt } from '../prompts/templates';

export class DeepAgent extends BaseAgent {
  public readonly mode: AgentMode = 'deep';

  constructor(provider: ILLMProvider, options?: AgentOptions) {
    super(provider, {
      ...options,
      maxRetries: options?.maxRetries ?? 3,
    });
  }

  protected buildMessages(
    context: CodeContext,
    userRequest?: string
  ): ChatMessage[] {
    return [
      {
        role: 'system',
        content: SYSTEM_PROMPT_DEEP,
      },
      {
        role: 'user',
        content: buildDeepAnalysisPrompt(context, userRequest),
      },
    ];
  }
}
