/**
 * DevFix AI Engine - Public Entry Point
 */

// Core domain models, errors, config, and integration contracts
export * from './core/types';
export * from './core/errors';
export * from './core/contracts';
export * from './core/config';

// Security & enterprise privacy
export * from './security/LocalPrivacyGuard';

// LLM Providers & Factory
export * from './providers/LLMProvider';
export * from './providers/MockProvider';
export * from './providers/CloudProvider';
export * from './providers/OllamaProvider';
export * from './providers/LocalAIProvider';
export * from './providers/ProviderFactory';

// Context & Prompt Engineering
export * from './context/ContextSanitizer';
export * from './context/ContextBuilder';
export * from './prompts/systemPrompts';
export * from './prompts/templates';
export * from './prompts/selfCorrection';

// Static AST, Bug Scanning & Stack Trace Analysis
export * from './analysis/ASTAnalyzer';
export * from './analysis/StackTraceParser';

// Agents & Orchestration
export * from './agents/ComplexityDetector';
export * from './agents/BaseAgent';
export * from './agents/InstantAgent';
export * from './agents/SmartAgent';
export * from './agents/DeepAgent';
export * from './agents/AgentOrchestrator';
export * from './agents/RootCauseAnalyzer';

// Response Parsing & Validation
export * from './response/ResponseParser';
export * from './validation/RetryManager';
export * from './validation/LocalValidationService';

// Embeddings, Vector Index, Web Search & Task Notes
export * from './embeddings/EmbeddingProvider';
export * from './embeddings/LocalVectorIndex';
export * from './tools/WebSearch';
export * from './notes/TaskNotes';

// Interactive Workbench Server & Offline Demo Synthesizer
export * from './server/DevFixWorkbenchServer';
