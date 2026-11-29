/**
 * DevFix AI Engine - Web Search Tool
 *
 * Provider-agnostic web search integration (Mock, DuckDuckGo Instant Answer, SearXNG).
 * Respects LocalPrivacyGuard (blocks external lookups in Local Privacy Mode)
 * and treats all fetched content as strictly UNTRUSTED sanitized data.
 */

import { IWebSearchService, IWebSearchResult } from '../core/contracts';
import { ContextSanitizer } from '../context/ContextSanitizer';
import { LocalPrivacyGuard } from '../security/LocalPrivacyGuard';

export interface WebSearchOptions {
  /** Maximum number of results to return (default: 5) */
  maxResults?: number;
  /** Request timeout in milliseconds (default: 10000) */
  timeoutMs?: number;
  /** Optional privacy guard blocking outbound search in Local Mode */
  privacyGuard?: LocalPrivacyGuard;
}

export interface SanitizedSearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
}

/**
 * Mock web search service for offline/testing use.
 */
export class MockWebSearchService implements IWebSearchService {
  private responses: Map<string, IWebSearchResult[]> = new Map();
  private shouldFail = false;

  public setResponse(query: string, results: IWebSearchResult[]): void {
    this.responses.set(query.toLowerCase(), results);
  }

  public setShouldFail(fail: boolean): void {
    this.shouldFail = fail;
  }

  public async search(
    query: string,
    options?: { limit?: number }
  ): Promise<IWebSearchResult[]> {
    if (this.shouldFail) {
      throw new Error('Simulated web search service failure');
    }
    const exact = this.responses.get(query.toLowerCase());
    if (exact) {
      return exact.slice(0, options?.limit ?? 5);
    }
    for (const [key, results] of this.responses.entries()) {
      if (query.toLowerCase().includes(key) || key.includes(query.toLowerCase())) {
        return results.slice(0, options?.limit ?? 5);
      }
    }
    return [];
  }
}

/**
 * DuckDuckGo Instant Answer API adapter (no API key required).
 */
export class DuckDuckGoWebSearchService implements IWebSearchService {
  private readonly timeoutMs: number;
  private readonly privacyGuard?: LocalPrivacyGuard;

  constructor(options?: { timeoutMs?: number; privacyGuard?: LocalPrivacyGuard }) {
    this.timeoutMs = options?.timeoutMs ?? 8000;
    this.privacyGuard = options?.privacyGuard;
  }

  public async search(
    query: string,
    options?: { limit?: number }
  ): Promise<IWebSearchResult[]> {
    const endpoint = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    this.privacyGuard?.assertAllowedUrl(endpoint, 'DuckDuckGoWebSearchService.search');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(endpoint, { signal: controller.signal });
      if (!res.ok) return [];

      const json = (await res.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
      };

      const results: IWebSearchResult[] = [];
      if (json.AbstractText && json.AbstractURL) {
        results.push({
          title: json.Heading || query,
          url: json.AbstractURL,
          snippet: json.AbstractText,
        });
      }

      for (const topic of json.RelatedTopics ?? []) {
        if (topic.Text && topic.FirstURL) {
          results.push({
            title: topic.Text.split(' - ')[0] ?? query,
            url: topic.FirstURL,
            snippet: topic.Text,
          });
        }
      }

      return results.slice(0, options?.limit ?? 5);
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Self-hosted SearXNG JSON search adapter (works with localhost SearXNG in Privacy Mode!).
 */
export class SearXNGWebSearchService implements IWebSearchService {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private readonly privacyGuard?: LocalPrivacyGuard;

  constructor(baseUrl = 'http://localhost:8888', options?: { timeoutMs?: number; privacyGuard?: LocalPrivacyGuard }) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.timeoutMs = options?.timeoutMs ?? 8000;
    this.privacyGuard = options?.privacyGuard;
  }

  public async search(
    query: string,
    options?: { limit?: number }
  ): Promise<IWebSearchResult[]> {
    const endpoint = `${this.baseUrl}/search?q=${encodeURIComponent(query)}&format=json`;
    this.privacyGuard?.assertAllowedUrl(endpoint, 'SearXNGWebSearchService.search');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(endpoint, { signal: controller.signal });
      if (!res.ok) return [];

      const json = (await res.json()) as {
        results?: Array<{ title?: string; url?: string; content?: string; publishedDate?: string }>;
      };

      return (json.results ?? [])
        .slice(0, options?.limit ?? 5)
        .map((r) => ({
          title: r.title ?? 'Result',
          url: r.url ?? '',
          snippet: r.content ?? '',
          publishedDate: r.publishedDate,
        }));
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * Web search tool that wraps IWebSearchService with sanitization & privacy controls.
 */
export class WebSearchTool {
  private readonly searchService: IWebSearchService;
  private readonly sanitizer: ContextSanitizer;
  private readonly privacyGuard?: LocalPrivacyGuard;
  private readonly options: { maxResults: number; timeoutMs: number };

  constructor(
    searchService: IWebSearchService,
    sanitizer?: ContextSanitizer,
    options?: WebSearchOptions
  ) {
    this.searchService = searchService;
    this.sanitizer = sanitizer ?? new ContextSanitizer();
    this.privacyGuard = options?.privacyGuard;
    this.options = {
      maxResults: options?.maxResults ?? 5,
      timeoutMs: options?.timeoutMs ?? 10000,
    };
  }

  public async searchForError(errorMessage: string): Promise<SanitizedSearchResult[]> {
    const query = this.buildErrorQuery(errorMessage);
    return this.search(query);
  }

  public async searchDocumentation(topic: string, language?: string): Promise<SanitizedSearchResult[]> {
    const query = language ? `${topic} ${language} documentation` : `${topic} documentation`;
    return this.search(query);
  }

  public async search(query: string): Promise<SanitizedSearchResult[]> {
    try {
      if (
        this.privacyGuard?.isPrivacyModeEnabled() &&
        !(this.searchService instanceof MockWebSearchService)
      ) {
        // Under strict Privacy Mode, skip external web calls gracefully unless local/mock
        if (this.searchService instanceof DuckDuckGoWebSearchService) {
          return [];
        }
      }

      const results = await this.searchService.search(query, {
        limit: this.options.maxResults,
      });

      return results.map((r) => this.sanitizeResult(r));
    } catch {
      return [];
    }
  }

  public formatResultsForPrompt(results: SanitizedSearchResult[]): string {
    if (results.length === 0) {
      return 'No relevant web results found.';
    }

    const formatted = results
      .map((r, i) => `${i + 1}. [${r.title}](${r.url})\n   ${r.snippet}`)
      .join('\n\n');

    return this.sanitizer.wrapUntrustedContent(
      formatted,
      'WEB_SEARCH_RESULTS'
    );
  }

  private buildErrorQuery(errorMessage: string): string {
    let query = errorMessage
      .replace(/\bat\s+[\w./\\:]+:\d+:\d+/g, '')
      .replace(/\b[A-Z]:\\[\w\\./]+/g, '')
      .replace(/\/[\w./]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    if (query.length > 150) {
      query = query.substring(0, 150);
    }

    return query;
  }

  private sanitizeResult(result: IWebSearchResult): SanitizedSearchResult {
    return {
      title: this.sanitizer.escapeBoundaryTags(this.sanitizer.sanitizeCode(result.title)),
      url: result.url,
      snippet: this.sanitizer.escapeBoundaryTags(this.sanitizer.sanitizeCode(result.snippet)),
      publishedDate: result.publishedDate,
    };
  }
}
