/**
 * DevFix AI Engine - Root-Cause Analysis Engine
 *
 * Combines StackTraceParser, ASTAnalyzer, optional LocalVectorIndex,
 * optional WebSearchTool, and ILLMProvider to produce structured root-cause
 * reports for runtime crashes and unit test failures down to exact lines.
 */

import { ILLMProvider } from '../providers/LLMProvider';
import { IVectorIndexService, RetrievedChunk } from '../core/contracts';
import { StackTraceParser, ParsedStackTrace } from '../analysis/StackTraceParser';
import { ASTAnalyzer } from '../analysis/ASTAnalyzer';
import { ROOT_CAUSE_ANALYSIS_PROMPT } from '../prompts/systemPrompts';
import { ContextSanitizer } from '../context/ContextSanitizer';
import { WebSearchTool } from '../tools/WebSearch';

export type BugRootCategory =
  | 'syntax'
  | 'logic'
  | 'runtime'
  | 'type'
  | 'concurrency'
  | 'security'
  | 'performance'
  | 'configuration';

export interface RootCauseReport {
  rootCause: string;
  category: BugRootCategory;
  severity: 'critical' | 'high' | 'medium' | 'low';
  explanation: string;
  suggestedApproach: string;
  relatedPatterns: string[];
  parsedTrace: ParsedStackTrace;
  exactLocation?: {
    filePath: string;
    line: number;
    column?: number;
    enclosingSymbol?: string;
  };
  retrievedChunks: RetrievedChunk[];
  durationMs: number;
}

export class RootCauseAnalyzer {
  private readonly provider: ILLMProvider;
  private readonly stackTraceParser: StackTraceParser;
  private readonly astAnalyzer: ASTAnalyzer;
  private readonly sanitizer: ContextSanitizer;
  private readonly vectorIndex?: IVectorIndexService;
  private readonly webSearchTool?: WebSearchTool;

  constructor(
    provider: ILLMProvider,
    options?: {
      vectorIndex?: IVectorIndexService;
      webSearchTool?: WebSearchTool;
    }
  ) {
    this.provider = provider;
    this.stackTraceParser = new StackTraceParser();
    this.astAnalyzer = new ASTAnalyzer();
    this.sanitizer = new ContextSanitizer();
    this.vectorIndex = options?.vectorIndex;
    this.webSearchTool = options?.webSearchTool;
  }

  /**
   * Diagnoses a crash log, stack trace, or failing unit test output.
   */
  public async analyze(params: {
    errorLog: string;
    filePath?: string;
    fileContent?: string;
  }): Promise<RootCauseReport> {
    const startTime = Date.now();
    const parsedTrace = this.stackTraceParser.parse(params.errorLog);

    const targetFile = params.filePath ?? parsedTrace.primaryLocation?.filePath;
    const targetLine = parsedTrace.primaryLocation?.line;

    let enclosingSymbol: string | undefined;
    if (targetFile && params.fileContent) {
      const ast = this.astAnalyzer.analyzeAST(
        targetFile,
        params.fileContent,
        targetLine ? Math.max(0, targetLine - 1) : undefined
      );
      enclosingSymbol = ast.enclosingSymbol?.name;
    }

    let retrievedChunks: RetrievedChunk[] = [];
    if (this.vectorIndex) {
      const query = `${parsedTrace.errorType} ${parsedTrace.errorMessage} ${enclosingSymbol ?? ''}`.trim();
      retrievedChunks = await this.vectorIndex.queryContext(query, { topK: 4, minSimilarity: 0.1 });
    }

    let webContext = '';
    if (this.webSearchTool && parsedTrace.errorMessage) {
      const webResults = await this.webSearchTool.searchForError(
        `${parsedTrace.errorType} ${parsedTrace.errorMessage}`
      );
      if (webResults.length > 0) {
        webContext = `\n## External Documentation References:\n${this.webSearchTool.formatResultsForPrompt(webResults)}`;
      }
    }

    const promptSections: string[] = [
      `## Error Summary:\n${parsedTrace.errorType}: ${parsedTrace.errorMessage}`,
      `## Parsed Stack Trace:\n${this.sanitizer.wrapUntrustedContent(params.errorLog, 'STACK_TRACE')}`,
    ];

    if (targetFile && params.fileContent) {
      promptSections.push(
        `## Source File (${targetFile}${targetLine ? ` around line ${targetLine}` : ''}):\n` +
        this.sanitizer.wrapUntrustedContent(params.fileContent, 'SOURCE_CODE')
      );
    }

    if (retrievedChunks.length > 0) {
      promptSections.push(
        `## Related Repository Chunks:\n` +
        retrievedChunks
          .map((c) => `${c.filePath} (lines ${c.startLine}-${c.endLine}):\n${this.sanitizer.wrapUntrustedContent(c.content, 'CHUNK')}`)
          .join('\n\n')
      );
    }

    if (webContext) {
      promptSections.push(webContext);
    }

    const response = await this.provider.complete({
      messages: [
        { role: 'system', content: ROOT_CAUSE_ANALYSIS_PROMPT },
        { role: 'user', content: promptSections.join('\n\n') },
      ],
      responseFormat: 'json_object',
    });

    const parsedJson = this.parseAnalysisJSON(response.content, parsedTrace);

    return {
      ...parsedJson,
      parsedTrace,
      exactLocation: targetFile && targetLine
        ? {
            filePath: targetFile,
            line: targetLine,
            column: parsedTrace.primaryLocation?.column,
            enclosingSymbol,
          }
        : undefined,
      retrievedChunks,
      durationMs: Date.now() - startTime,
    };
  }

  private parseAnalysisJSON(
    raw: string,
    parsedTrace: ParsedStackTrace
  ): Omit<RootCauseReport, 'parsedTrace' | 'exactLocation' | 'retrievedChunks' | 'durationMs'> {
    try {
      const cleaned = raw.trim().replace(/^```(?:json)?\s*\n?/, '').replace(/```$/, '').trim();
      const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
      const data = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned) as Record<string, unknown>;

      return {
        rootCause:
          typeof data.rootCause === 'string'
            ? data.rootCause
            : `${parsedTrace.errorType}: ${parsedTrace.errorMessage}`,
        category: this.normalizeCategory(data.category),
        severity: this.normalizeSeverity(data.severity),
        explanation:
          typeof data.explanation === 'string'
            ? data.explanation
            : 'Analysis completed.',
        suggestedApproach:
          typeof data.suggestedApproach === 'string'
            ? data.suggestedApproach
            : 'Inspect the highlighted stack frame and validate null/type guards.',
        relatedPatterns: Array.isArray(data.relatedPatterns)
          ? data.relatedPatterns.filter((p): p is string => typeof p === 'string')
          : [],
      };
    } catch {
      return {
        rootCause: `${parsedTrace.errorType}: ${parsedTrace.errorMessage}`,
        category: 'runtime',
        severity: 'high',
        explanation: raw.substring(0, 500),
        suggestedApproach: 'Review the primary failing frame and surrounding input state.',
        relatedPatterns: [],
      };
    }
  }

  private normalizeCategory(val: unknown): BugRootCategory {
    const valid: BugRootCategory[] = [
      'syntax',
      'logic',
      'runtime',
      'type',
      'concurrency',
      'security',
      'performance',
      'configuration',
    ];
    return typeof val === 'string' && valid.includes(val as BugRootCategory)
      ? (val as BugRootCategory)
      : 'runtime';
  }

  private normalizeSeverity(val: unknown): 'critical' | 'high' | 'medium' | 'low' {
    if (val === 'critical' || val === 'high' || val === 'medium' || val === 'low') {
      return val;
    }
    return 'high';
  }
}
