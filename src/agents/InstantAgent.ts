/**
 * DevFix AI Engine - Instant Agent
 *
 * Ultra-fast, single-call patch generation optimized for sub-8-second turnaround.
 * Consumes active file source code and targeted diagnostic markers.
 * Produces structured JSON with explanation and unified diff.
 */

import { BaseAgent } from './BaseAgent';
import { AgentOptions } from './BaseAgent';
import { ILLMProvider } from '../providers/LLMProvider';
import { CodeContext, AgentMode, ChatMessage } from '../core/types';
import { SYSTEM_PROMPT_INSTANT } from '../prompts/systemPrompts';
import { buildInstantFixPrompt } from '../prompts/templates';

export class InstantAgent extends BaseAgent {
  public readonly mode: AgentMode = 'instant';

  constructor(provider: ILLMProvider, options?: AgentOptions) {
    super(provider, {
      ...options,
      maxRetries: options?.maxRetries ?? 1, // Instant mode: minimal retries
    });
  }

  protected buildMessages(
    context: CodeContext,
    userRequest?: string
  ): ChatMessage[] {
    return [
      {
        role: 'system',
        content: SYSTEM_PROMPT_INSTANT,
      },
      {
        role: 'user',
        content: buildInstantFixPrompt(context, userRequest),
      },
    ];
  }
}
