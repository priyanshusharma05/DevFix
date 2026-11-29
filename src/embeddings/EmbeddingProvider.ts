/**
 * DevFix AI Engine - Embedding Provider
 *
 * Text chunk embedding generation conforming to the vector indexing contract.
 * Supports cloud embeddings (OpenAI-compatible), local Ollama embeddings,
 * and deterministic feature-hashed local embeddings for offline semantic indexing.
 */

import { DevFixError, ProviderError } from '../core/errors';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface EmbeddingConfig {
  /** Embedding model identifier (e.g., 'text-embedding-3-small', 'nomic-embed-text') */
  model: string;
  /** API endpoint for embedding generation */
  baseUrl?: string;
  /** API key for cloud embedding services */
  apiKey?: string;
  /** Embedding vector dimensions */
  dimensions?: number;
  /** Request timeout in milliseconds */
  timeoutMs?: number;
  /** Maximum batch size for batch embedding requests */
  maxBatchSize?: number;
  /** Optional privacy guard */
  privacyGuard?: LocalPrivacyGuard;
}

export interface EmbeddingResult {
  vector: number[];
  tokenCount?: number;
  model: string;
}

export interface BatchEmbeddingResult {
  embeddings: EmbeddingResult[];
  totalTokens: number;
  model: string;
  durationMs: number;
}

export interface IEmbeddingProvider {
  embed(text: string): Promise<EmbeddingResult>;
  embedBatch(texts: string[]): Promise<BatchEmbeddingResult>;
  getDimensions(): number;
  isAvailable(): Promise<boolean>;
}

/**
 * Cloud-based embedding provider using OpenAI-compatible API.
 */
export class CloudEmbeddingProvider implements IEmbeddingProvider {
  private readonly config: EmbeddingConfig;
  private readonly privacyGuard?: LocalPrivacyGuard;

  constructor(config: EmbeddingConfig) {
    if (!config.model) {
      throw new DevFixError('Embedding model must be specified', 'INVALID_CONFIG');
    }
    this.privacyGuard = config.privacyGuard;
    this.config = {
      baseUrl: 'https://api.openai.com/v1',
      dimensions: 1536,
      timeoutMs: 15000,
      maxBatchSize: 100,
      ...config,
    };
  }

  public async embed(text: string): Promise<EmbeddingResult> {
    const result = await this.embedBatch([text]);
    return result.embeddings[0];
  }

  public async embedBatch(texts: string[]): Promise<BatchEmbeddingResult> {
    if (texts.length === 0) {
      throw new DevFixError('Cannot embed empty batch', 'INVALID_REQUEST');
    }

    if (texts.length > this.config.maxBatchSize!) {
      throw new DevFixError(
        `Batch size ${texts.length} exceeds maximum ${this.config.maxBatchSize}`,
        'INVALID_REQUEST'
      );
    }

    const url = `${this.config.baseUrl}/embeddings`;
    this.privacyGuard?.assertAllowedUrl(url, 'CloudEmbeddingProvider.embedBatch');

    const startTime = Date.now();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.config.apiKey) {
      headers['Authorization'] = `Bearer ${this.config.apiKey}`;
    }

    const body: Record<string, unknown> = {
      model: this.config.model,
      input: texts,
    };
    if (this.config.dimensions) {
      body.dimensions = this.config.dimensions;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.timeoutMs!);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errorBody = await response.text().catch(() => '');
        throw new ProviderError(
          `Embedding API returned HTTP ${response.status}: ${errorBody.substring(0, 200)}`,
          'embedding',
          response.status
        );
      }

      const json = (await response.json()) as {
        data: Array<{ embedding: number[]; index: number }>;
        usage?: { prompt_tokens: number; total_tokens: number };
        model: string;
      };

      const embeddings: EmbeddingResult[] = json.data
        .sort((a, b) => a.index - b.index)
        .map((item) => ({
          vector: item.embedding,
          model: json.model,
        }));

      return {
        embeddings,
        totalTokens: json.usage?.total_tokens ?? 0,
        model: json.model,
        durationMs: Date.now() - startTime,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  public getDimensions(): number {
    return this.config.dimensions ?? 1536;
  }

  public async isAvailable(): Promise<boolean> {
    try {
      this.privacyGuard?.assertAllowedUrl(`${this.config.baseUrl}/models`, 'CloudEmbeddingProvider.isAvailable');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const headers: Record<string, string> = {};
        if (this.config.apiKey) {
          headers['Authorization'] = `Bearer ${this.config.apiKey}`;
        }
        const response = await fetch(`${this.config.baseUrl}/models`, {
          method: 'GET',
          headers,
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
}

/**
 * Local offline embedding provider using signed identifier & bigram feature hashing.
 * Produces deterministic, L2-normalized vectors that preserve lexical and symbol
 * similarity across source code chunks with zero external network calls.
 */
export class LocalEmbeddingProvider implements IEmbeddingProvider {
  private readonly dimensions: number;
  private readonly model: string;

  constructor(dimensions: number = 384, model: string = 'devfix-local-feature-hash-v1') {
    this.dimensions = dimensions;
    this.model = model;
  }

  public async embed(text: string): Promise<EmbeddingResult> {
    const vector = this.generateSemanticFeatureVector(text);
    return {
      vector,
      tokenCount: Math.ceil(text.length / 4),
      model: this.model,
    };
  }

  public async embedBatch(texts: string[]): Promise<BatchEmbeddingResult> {
    const startTime = Date.now();
    const embeddings = await Promise.all(texts.map((t) => this.embed(t)));
    return {
      embeddings,
      totalTokens: embeddings.reduce((sum, e) => sum + (e.tokenCount ?? 0), 0),
      model: this.model,
      durationMs: Date.now() - startTime,
    };
  }

  public getDimensions(): number {
    return this.dimensions;
  }

  public async isAvailable(): Promise<boolean> {
    return true;
  }

  private generateSemanticFeatureVector(text: string): number[] {
    const vector: number[] = new Array(this.dimensions).fill(0);
    const tokens = this.tokenizeCode(text);

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      this.projectToken(vector, token, 1.0);

      // Include adjacent token bigrams for phrase/context sensitivity
      if (i + 1 < tokens.length) {
        this.projectToken(vector, `${token}::${tokens[i + 1]}`, 0.5);
      }
    }

    const norm = Math.sqrt(vector.reduce((sum, v) => sum + v * v, 0));
    if (norm > 0) {
      for (let i = 0; i < this.dimensions; i++) {
        vector[i] /= norm;
      }
    }

    return vector;
  }

  private tokenizeCode(text: string): string[] {
    const rawIdentifiers = text.match(/[A-Za-z_][A-Za-z0-9_]*|\d+/g) ?? [];
    const tokens: string[] = [];

    for (const ident of rawIdentifiers) {
      const lower = ident.toLowerCase();
      tokens.push(lower);

      // Split camelCase and snake_case into sub-tokens for richer code similarity
      const subTokens = ident
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .split(/[_\s]+/)
        .map((s) => s.toLowerCase())
        .filter((s) => s.length >= 2);

      if (subTokens.length > 1) {
        for (const sub of subTokens) {
          tokens.push(sub);
        }
      }
    }

    return tokens;
  }

  private projectToken(vector: number[], token: string, weight: number): void {
    const h1 = this.fnv1aHash(token, 2166136261);
    const h2 = this.fnv1aHash(token, 16777619);
    const idx = Math.abs(h1) % this.dimensions;
    const sign = (h2 & 1) === 0 ? 1 : -1;
    vector[idx] += sign * weight;
  }

  private fnv1aHash(str: string, seed: number): number {
    let hash = seed >>> 0;
    for (let i = 0; i < str.length; i++) {
      hash ^= str.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
  }
}
