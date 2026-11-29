/**
 * DevFix AI Engine - Engine Configuration & Validation
 *
 * Central configuration model, defaults, and runtime validation.
 */

import { AgentMode, LLMConfig, ProviderType } from './types';
import { DevFixError } from './errors';

export interface DevFixEngineConfig {
  providerType: ProviderType;
  llm: LLMConfig;
  defaultMode: AgentMode | 'auto';
  privacyMode: boolean;
  maxRetries: number;
  enableValidation: boolean;
  enableWebSearch: boolean;
  enableEncryption: boolean;
  encryptionPassphrase?: string;
  maxContextChars: number;
}

export const DEFAULT_ENGINE_CONFIG: DevFixEngineConfig = {
  providerType: 'ollama',
  llm: {
    model: 'qwen2.5-coder:7b',
    temperature: 0.1,
    maxTokens: 2048,
    timeoutMs: 30000,
  },
  defaultMode: 'auto',
  privacyMode: true,
  maxRetries: 3,
  enableValidation: true,
  enableWebSearch: false,
  enableEncryption: false,
  maxContextChars: 100000,
};

export function createEngineConfig(
  overrides: Partial<DevFixEngineConfig> = {}
): DevFixEngineConfig {
  const merged: DevFixEngineConfig = {
    ...DEFAULT_ENGINE_CONFIG,
    ...overrides,
    llm: {
      ...DEFAULT_ENGINE_CONFIG.llm,
      ...(overrides.llm ?? {}),
    },
  };

  validateEngineConfig(merged);
  return merged;
}

export function validateEngineConfig(config: DevFixEngineConfig): void {
  const validProviders: ProviderType[] = ['cloud', 'ollama', 'localai', 'mock'];
  if (!validProviders.includes(config.providerType)) {
    throw new DevFixError(
      `Invalid providerType "${config.providerType}". Must be one of: ${validProviders.join(', ')}`,
      'INVALID_CONFIG'
    );
  }

  if (config.privacyMode && config.providerType === 'cloud') {
    throw new DevFixError(
      'Invalid configuration: cloud provider cannot be used when privacyMode is enabled.',
      'PRIVACY_VIOLATION'
    );
  }

  if (config.maxRetries < 0 || !Number.isInteger(config.maxRetries) || config.maxRetries > 10) {
    throw new DevFixError('maxRetries must be an integer between 0 and 10.', 'INVALID_CONFIG');
  }

  if (config.enableEncryption && (!config.encryptionPassphrase || config.encryptionPassphrase.length < 8)) {
    throw new DevFixError(
      'encryptionPassphrase (at least 8 chars) is required when enableEncryption is true.',
      'INVALID_CONFIG'
    );
  }

  if (config.maxContextChars <= 0) {
    throw new DevFixError('maxContextChars must be a positive integer.', 'INVALID_CONFIG');
  }
}
