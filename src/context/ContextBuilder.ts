/**
 * DevFix AI Engine - Context Builder
 *
 * Assembles multi-source context (diagnostics, AST summaries, retrieved chunks,
 * stack traces) into a normalized CodeContext structure suitable for agents.
 * Integrates with ContextSanitizer for defense-in-depth processing.
 */

import { CodeContext, Diagnostic, Range } from '../core/types';
import { IASTSummary, IVectorIndexService } from '../core/contracts';
import { ContextSanitizer } from './ContextSanitizer';

export interface ContextBuilderOptions {
  /** Maximum number of related files to include */
  maxRelatedFiles?: number;
  /** Maximum number of vector-retrieved chunks to include */
  maxRetrievedChunks?: number;
  /** Minimum similarity threshold for vector retrieval (0-1) */
  minSimilarity?: number;
  /** Maximum total context size in characters (to stay within token limits) */
  maxContextChars?: number;
}

export class ContextBuilder {
  private readonly sanitizer: ContextSanitizer;
  private readonly options: Required<ContextBuilderOptions>;

  constructor(
    sanitizer?: ContextSanitizer,
    options?: ContextBuilderOptions
  ) {
    this.sanitizer = sanitizer ?? new ContextSanitizer();
    this.options = {
      maxRelatedFiles: options?.maxRelatedFiles ?? 5,
      maxRetrievedChunks: options?.maxRetrievedChunks ?? 10,
      minSimilarity: options?.minSimilarity ?? 0.3,
      maxContextChars: options?.maxContextChars ?? 100000,
    };
  }

  public buildContext(params: {
    filePath: string;
    fileContent: string;
    languageId?: string;
    selection?: Range;
    diagnostics: Diagnostic[];
    relatedFiles?: Array<{ filePath: string; content: string; reason?: string }>;
    stackTrace?: string;
    testFailure?: string;
  }): CodeContext {
    const sanitized = this.sanitizer.sanitizeFullContext({
      fileContent: params.fileContent,
      filePath: params.filePath,
      relatedFiles: params.relatedFiles,
      stackTrace: params.stackTrace,
      testFailure: params.testFailure,
    });

    const relatedFiles = sanitized.sanitizedRelated.slice(0, this.options.maxRelatedFiles);

    return this.truncateContext({
      filePath: params.filePath,
      fileContent: sanitized.sanitizedContent,
      languageId: params.languageId ?? this.detectLanguage(params.filePath),
      selection: params.selection,
      diagnostics: params.diagnostics,
      relatedFiles,
      stackTrace: sanitized.sanitizedStackTrace,
      testFailure: sanitized.sanitizedTestFailure,
    });
  }

  public async enrichWithVectorContext(
    context: CodeContext,
    vectorService: IVectorIndexService,
    query: string
  ): Promise<CodeContext> {
    const chunks = await vectorService.queryContext(query, {
      topK: this.options.maxRetrievedChunks,
      minSimilarity: this.options.minSimilarity,
    });

    const sanitizedChunks = chunks
      .filter((c) => !this.sanitizer.isSensitiveFile(c.filePath))
      .map((c) => ({
        filePath: c.filePath,
        content: this.sanitizer.sanitizeCode(c.content),
        similarity: c.similarity,
      }));

    return this.truncateContext({
      ...context,
      retrievedChunks: sanitizedChunks,
    });
  }

  public enrichWithAST(
    context: CodeContext,
    astSummary: IASTSummary
  ): CodeContext {
    const astInfoLines: string[] = [];
    if (astSummary.enclosingSymbol) {
      astInfoLines.push(
        `Enclosing ${astSummary.enclosingSymbol.kind}: ${astSummary.enclosingSymbol.name} ` +
        `(lines ${astSummary.enclosingSymbol.range.start.line + 1}-${astSummary.enclosingSymbol.range.end.line + 1})`
      );
    }
    if (astSummary.referencedSymbols.length > 0) {
      astInfoLines.push(`Referenced symbols: ${astSummary.referencedSymbols.join(', ')}`);
    }
    if (astSummary.modifiedDependencies && astSummary.modifiedDependencies.length > 0) {
      astInfoLines.push(`Imports/Dependencies: ${astSummary.modifiedDependencies.join(', ')}`);
    }

    if (astInfoLines.length === 0) {
      return context;
    }

    const astRelated = {
      filePath: astSummary.filePath,
      content: astInfoLines.join('\n'),
      reason: 'AST symbol & dependency summary',
    };

    return this.truncateContext({
      ...context,
      relatedFiles: [...(context.relatedFiles ?? []), astRelated].slice(
        0,
        this.options.maxRelatedFiles
      ),
    });
  }

  public truncateContext(context: CodeContext): CodeContext {
    let totalChars = context.fileContent.length;
    const maxChars = this.options.maxContextChars;

    if (totalChars > maxChars) {
      return {
        ...context,
        fileContent: context.fileContent.substring(0, maxChars) + '\n... [TRUNCATED]',
        relatedFiles: [],
        retrievedChunks: [],
      };
    }

    const trimmedRelated: typeof context.relatedFiles = [];
    for (const file of context.relatedFiles ?? []) {
      if (totalChars + file.content.length > maxChars) break;
      totalChars += file.content.length;
      trimmedRelated.push(file);
    }

    const trimmedChunks: typeof context.retrievedChunks = [];
    for (const chunk of context.retrievedChunks ?? []) {
      if (totalChars + chunk.content.length > maxChars) break;
      totalChars += chunk.content.length;
      trimmedChunks.push(chunk);
    }

    return {
      ...context,
      relatedFiles: trimmedRelated,
      retrievedChunks: trimmedChunks,
    };
  }

  public detectLanguage(filePath: string): string {
    const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
    const languageMap: Record<string, string> = {
      ts: 'typescript',
      tsx: 'typescriptreact',
      js: 'javascript',
      jsx: 'javascriptreact',
      mjs: 'javascript',
      cjs: 'javascript',
      py: 'python',
      java: 'java',
      rs: 'rust',
      go: 'go',
      cpp: 'cpp',
      c: 'c',
      cs: 'csharp',
      rb: 'ruby',
      php: 'php',
      swift: 'swift',
      kt: 'kotlin',
      scala: 'scala',
      html: 'html',
      css: 'css',
      json: 'json',
      yaml: 'yaml',
      yml: 'yaml',
      md: 'markdown',
      sql: 'sql',
      sh: 'shellscript',
      bash: 'shellscript',
      ps1: 'powershell',
    };
    return languageMap[ext] ?? ext;
  }
}
