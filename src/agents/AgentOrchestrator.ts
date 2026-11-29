/**
 * DevFix AI Engine - Agent Orchestrator
 *
 * Top-level orchestrator that selects the appropriate agent mode
 * based on complexity detection, runs the agent, and produces the final result.
 */

import { ILLMProvider } from '../providers/LLMProvider';
import { IValidationService } from '../core/contracts';
import { CodeContext, PatchResult, AgentMode } from '../core/types';
import { ComplexityDetector, ComplexityAssessment } from './ComplexityDetector';
import { InstantAgent } from './InstantAgent';
import { SmartAgent } from './SmartAgent';
import { DeepAgent } from './DeepAgent';
import { BaseAgent, AgentOptions, AgentExecutionResult } from './BaseAgent';

export interface OrchestratorOptions {
  /** Override automatic mode selection */
  forceMode?: AgentMode;
  /** Maximum retry attempts for validation */
  maxRetries?: number;
  /** Enable patch validation */
  enableValidation?: boolean;
  /** Validation service instance */
  validationService?: IValidationService;
}

export interface OrchestratorResult {
  executionResult: AgentExecutionResult;
  complexityAssessment: ComplexityAssessment;
  modeOverridden: boolean;
}

export class AgentOrchestrator {
  private readonly provider: ILLMProvider;
  private readonly complexityDetector: ComplexityDetector;
  private readonly options: OrchestratorOptions;

  constructor(provider: ILLMProvider, options?: OrchestratorOptions) {
    this.provider = provider;
    this.complexityDetector = new ComplexityDetector();
    this.options = options ?? {};
  }

  /**
   * Runs the full debugging workflow: assess → select agent → execute → return result.
   */
  public async run(
    context: CodeContext,
    userRequest?: string
  ): Promise<OrchestratorResult> {
    // Assess complexity
    const assessment = this.complexityDetector.assess(context);

    // Determine mode
    const selectedMode = this.options.forceMode ?? assessment.recommendedMode;
    const modeOverridden = !!this.options.forceMode && this.options.forceMode !== assessment.recommendedMode;

    // Create agent
    const agent = this.createAgent(selectedMode);

    // Execute
    const executionResult = await agent.execute(context, userRequest);

    return {
      executionResult,
      complexityAssessment: assessment,
      modeOverridden,
    };
  }

  /**
   * Creates the appropriate agent for the given mode.
   */
  private createAgent(mode: AgentMode): BaseAgent {
    const agentOptions: AgentOptions = {
      maxRetries: this.options.maxRetries,
      enableValidation: this.options.enableValidation,
      validationService: this.options.validationService,
    };

    switch (mode) {
      case 'instant':
        return new InstantAgent(this.provider, agentOptions);
      case 'smart':
        return new SmartAgent(this.provider, agentOptions);
      case 'deep':
        return new DeepAgent(this.provider, agentOptions);
      default:
        return new InstantAgent(this.provider, agentOptions);
    }
  }
}
