/**
 * DevFix AI Engine - Smart Agent
 *
 * Complexity-aware debugging agent that incorporates semantic project context.
 * Ingests related files, vector-retrieved chunks, and cross-file dependencies
 * to produce detailed diagnostic reasoning and multi-file patches.
 */

import { BaseAgent } from './BaseAgent';
import { AgentOptions } from './BaseAgent';
import { ILLMProvider } from '../providers/LLMProvider';
import { CodeContext, AgentMode, ChatMessage } from '../core/types';
import { SYSTEM_PROMPT_SMART } from '../prompts/systemPrompts';
import { buildSmartFixPrompt } from '../prompts/templates';

export class SmartAgent extends BaseAgent {
  public readonly mode: AgentMode = 'smart';

  constructor(provider: ILLMProvider, options?: AgentOptions) {
    super(provider, {
      ...options,
      maxRetries: options?.maxRetries ?? 2,
    });
  }

  protected buildMessages(
    context: CodeContext,
    userRequest?: string
  ): ChatMessage[] {
    return [
      {
        role: 'system',
        content: SYSTEM_PROMPT_SMART,
      },
      {
        role: 'user',
        content: buildSmartFixPrompt(context, userRequest),
      },
    ];
  }
}
