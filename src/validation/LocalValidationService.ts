/**
 * DevFix AI Engine - Local Validation Service
 *
 * Implements IValidationService for verifying proposed patches or full file content:
 * 1. Verifies unified diff syntax & hunk applicability against registered original files
 * 2. Runs real AST / compiler syntax verification on patched code
 * 3. Runs security & bug regression scanning via ASTAnalyzer
 * 4. Optionally executes a custom verification hook (e.g. linter/test callback)
 */

import { IValidationService, ValidationResult } from '../core/contracts';
import { ResponseParser } from '../response/ResponseParser';
import { ASTAnalyzer } from '../analysis/ASTAnalyzer';

export type CustomPatchValidator = (
  filePath: string,
  patchedContent: string
) => Promise<{ isValid: boolean; errors: string[]; warnings?: string[] }>;

export interface LocalValidationServiceOptions {
  /** Reject patches that introduce new critical security/syntax issues */
  blockNewErrors?: boolean;
  /** Optional custom verifier callback (e.g. test runner / eslint) */
  customValidator?: CustomPatchValidator;
}

export class LocalValidationService implements IValidationService {
  private readonly fileRegistry: Map<string, string> = new Map();
  private readonly responseParser: ResponseParser;
  private readonly astAnalyzer: ASTAnalyzer;
  private readonly options: LocalValidationServiceOptions;

  constructor(
    initialFiles?: Record<string, string>,
    options: LocalValidationServiceOptions = {}
  ) {
    this.responseParser = new ResponseParser();
    this.astAnalyzer = new ASTAnalyzer();
    this.options = {
      blockNewErrors: options.blockNewErrors ?? true,
      customValidator: options.customValidator,
    };

    if (initialFiles) {
      this.registerFiles(initialFiles);
    }
  }

  public registerFile(filePath: string, content: string): void {
    this.fileRegistry.set(this.normalizePath(filePath), content);
  }

  public registerFiles(files: Record<string, string>): void {
    for (const [filePath, content] of Object.entries(files)) {
      this.registerFile(filePath, content);
    }
  }

  public async validatePatch(
    filePath: string,
    proposedContentOrDiff: string
  ): Promise<ValidationResult> {
    const startTime = Date.now();
    const errors: string[] = [];
    const warnings: string[] = [];

    const isUnifiedDiff =
      proposedContentOrDiff.includes('---') &&
      proposedContentOrDiff.includes('+++') &&
      proposedContentOrDiff.includes('@@');

    let patchedContent = proposedContentOrDiff;

    if (isUnifiedDiff) {
      const diffCheck = this.responseParser.validateDiff(proposedContentOrDiff);
      if (!diffCheck.isValid) {
        return {
          isValid: false,
          errors: diffCheck.errors,
          executionTimeMs: Date.now() - startTime,
        };
      }

      const originalContent = this.getOriginalContent(filePath);
      if (originalContent !== undefined) {
        try {
          patchedContent = this.responseParser.applyUnifiedDiff(
            originalContent,
            proposedContentOrDiff
          );
        } catch (err) {
          return {
            isValid: false,
            errors: [err instanceof Error ? err.message : String(err)],
            executionTimeMs: Date.now() - startTime,
          };
        }
      } else {
        // No original file registered: structural diff check passed
        return {
          isValid: true,
          errors: [],
          warnings: ['Original file not registered; validated unified diff structure only.'],
          executionTimeMs: Date.now() - startTime,
        };
      }
    }

    // Syntax & bug scan on patched content
    const scanReport = this.astAnalyzer.scanCode(filePath, patchedContent);

    const syntaxErrors = scanReport.issues.filter((i) => i.category === 'syntax');
    for (const se of syntaxErrors) {
      errors.push(
        `Syntax error at line ${se.diagnostic.range.start.line + 1}: ${se.diagnostic.message}`
      );
    }

    if (this.options.blockNewErrors) {
      const criticalSecurity = scanReport.issues.filter(
        (i) => i.category === 'security' && i.diagnostic.severity === 'error'
      );
      for (const sec of criticalSecurity) {
        errors.push(
          `Security issue [${sec.ruleId}] at line ${sec.diagnostic.range.start.line + 1}: ${sec.diagnostic.message}`
        );
      }
    }

    for (const issue of scanReport.issues) {
      if (issue.diagnostic.severity === 'warning') {
        warnings.push(
          `[${issue.ruleId}] line ${issue.diagnostic.range.start.line + 1}: ${issue.diagnostic.message}`
        );
      }
    }

    if (errors.length === 0 && this.options.customValidator) {
      const customRes = await this.options.customValidator(filePath, patchedContent);
      errors.push(...customRes.errors);
      if (customRes.warnings) {
        warnings.push(...customRes.warnings);
      }
    }

    return {
      isValid: errors.length === 0,
      errors,
      warnings: warnings.length > 0 ? warnings : undefined,
      executionTimeMs: Date.now() - startTime,
    };
  }

  /**
   * Applies a diff and returns the resulting source content if registered.
   */
  public previewPatchedContent(filePath: string, diff: string): string | null {
    const original = this.getOriginalContent(filePath);
    if (original === undefined) return null;
    return this.responseParser.applyUnifiedDiff(original, diff);
  }

  private getOriginalContent(filePath: string): string | undefined {
    const normalized = this.normalizePath(filePath);
    if (this.fileRegistry.has(normalized)) {
      return this.fileRegistry.get(normalized);
    }
    const base = normalized.split('/').pop() ?? '';
    for (const [key, val] of this.fileRegistry.entries()) {
      if (key.endsWith(`/${base}`) || key === base) {
        return val;
      }
    }
    return undefined;
  }

  private normalizePath(p: string): string {
    return p.replace(/\\/g, '/');
  }
}
