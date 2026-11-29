/**
 * DevFix AI Engine - Provider Factory
 *
 * Creates and manages LLM provider instances. Supports runtime switching
 * between cloud and local providers. Enforces privacy mode constraints via LocalPrivacyGuard.
 */

import { ILLMProvider } from './LLMProvider';
import { CloudLLMProvider, CloudProviderConfig } from './CloudProvider';
import { OllamaProvider, OllamaProviderConfig } from './OllamaProvider';
import { LocalAIProvider, LocalAIProviderConfig } from './LocalAIProvider';
import { MockLLMProvider } from './MockProvider';
import { LLMConfig, ProviderType } from '../core/types';
import { DevFixError } from '../core/errors';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface ProviderFactoryOptions {
  /** When true, only local providers (ollama, localai, mock) are permitted */
  privacyMode?: boolean;
  /** Default provider type to use */
  defaultProvider?: ProviderType;
  /** Optional custom privacy guard instance */
  privacyGuard?: LocalPrivacyGuard;
}

export class ProviderFactory {
  private readonly options: ProviderFactoryOptions;
  private readonly privacyGuard: LocalPrivacyGuard;
  private providers: Map<string, ILLMProvider> = new Map();

  constructor(options: ProviderFactoryOptions = {}) {
    this.options = options;
    this.privacyGuard = options.privacyGuard ?? new LocalPrivacyGuard({
      privacyMode: options.privacyMode ?? false,
    });
  }

  public getPrivacyGuard(): LocalPrivacyGuard {
    return this.privacyGuard;
  }

  public getProvider(type: ProviderType, config: LLMConfig): ILLMProvider {
    this.privacyGuard.assertAllowedProvider(type);

    const key = `${type}:${config.model}:${config.baseUrl ?? 'default'}`;

    if (this.providers.has(key)) {
      return this.providers.get(key)!;
    }

    const provider = this.createProvider(type, config);
    this.providers.set(key, provider);
    return provider;
  }

  public getDefaultProvider(config: LLMConfig): ILLMProvider {
    const type = this.options.defaultProvider ?? (this.privacyGuard.isPrivacyModeEnabled() ? 'ollama' : 'cloud');
    return this.getProvider(type, config);
  }

  public createProvider(type: ProviderType, config: LLMConfig): ILLMProvider {
    this.privacyGuard.assertAllowedProvider(type);

    switch (type) {
      case 'cloud':
        return new CloudLLMProvider({
          ...(config as CloudProviderConfig),
          privacyGuard: this.privacyGuard,
        });
      case 'ollama':
        return new OllamaProvider({
          ...(config as OllamaProviderConfig),
          privacyGuard: this.privacyGuard,
        });
      case 'localai':
        return new LocalAIProvider({
          ...(config as LocalAIProviderConfig),
          privacyGuard: this.privacyGuard,
        });
      case 'mock':
        return new MockLLMProvider(config);
      default:
        throw new DevFixError(`Unknown provider type: ${type}`, 'INVALID_PROVIDER');
    }
  }

  public isPrivacyMode(): boolean {
    return this.privacyGuard.isPrivacyModeEnabled();
  }

  public setPrivacyMode(enabled: boolean): void {
    this.privacyGuard.setPrivacyMode(enabled);
    if (enabled) {
      for (const [key, provider] of this.providers.entries()) {
        if (provider.providerType === 'cloud') {
          this.providers.delete(key);
        }
      }
    }
  }

  public getAllowedProviders(): ProviderType[] {
    if (this.privacyGuard.isPrivacyModeEnabled()) {
      return ['ollama', 'localai', 'mock'];
    }
    return ['cloud', 'ollama', 'localai', 'mock'];
  }

  public clearCache(): void {
    this.providers.clear();
  }
}
