/**
 * DevFix AI Engine - Prompt Templates
 *
 * Declarative prompt templates for bug diagnosis, code fix generation,
 * root-cause analysis, and self-correction workflows.
 */

import { CodeContext, Diagnostic } from '../core/types';
import { ContextSanitizer } from '../context/ContextSanitizer';

const sanitizer = new ContextSanitizer();

/**
 * Formats diagnostics into a human-readable string.
 */
function formatDiagnostics(diagnostics: Diagnostic[]): string {
  if (diagnostics.length === 0) return 'No diagnostics reported.';

  return diagnostics
    .map((d, i) => {
      const loc = `Line ${d.range.start.line + 1}, Col ${d.range.start.character + 1}`;
      const severity = d.severity.toUpperCase();
      const code = d.code ? ` [${d.code}]` : '';
      const source = d.source ? ` (${d.source})` : '';
      return `${i + 1}. [${severity}]${code}${source} at ${loc}: ${d.message}`;
    })
    .join('\n');
}

/**
 * Formats related files section.
 */
function formatRelatedFiles(
  files?: Array<{ filePath: string; content: string; reason?: string }>
): string {
  if (!files || files.length === 0) return '';

  return files
    .map((f) => {
      const reason = f.reason ? ` (${f.reason})` : '';
      return [
        `\n--- Related File: ${f.filePath}${reason} ---`,
        sanitizer.wrapUntrustedContent(f.content, 'RELATED_CODE'),
      ].join('\n');
    })
    .join('\n');
}

/**
 * Formats retrieved vector chunks.
 */
function formatRetrievedChunks(
  chunks?: Array<{ filePath: string; content: string; similarity: number }>
): string {
  if (!chunks || chunks.length === 0) return '';

  return [
    '\n--- Semantically Related Code Chunks ---',
    ...chunks.map(
      (c) =>
        `File: ${c.filePath} (similarity: ${(c.similarity * 100).toFixed(1)}%)\n${sanitizer.wrapUntrustedContent(c.content, 'CHUNK')}`
    ),
  ].join('\n');
}

/**
 * Builds the user message for an Instant-mode fix request.
 */
export function buildInstantFixPrompt(context: CodeContext, userRequest?: string): string {
  const sections: string[] = [];

  sections.push(`## Target File: ${context.filePath}`);
  if (context.languageId) {
    sections.push(`Language: ${context.languageId}`);
  }

  sections.push('\n## Source Code:');
  sections.push(sanitizer.wrapUntrustedContent(context.fileContent, 'SOURCE_CODE'));

  sections.push('\n## Diagnostics:');
  sections.push(formatDiagnostics(context.diagnostics));

  if (context.selection) {
    sections.push(
      `\n## Selected Region: Lines ${context.selection.start.line + 1}-${context.selection.end.line + 1}`
    );
  }

  if (userRequest) {
    sections.push(`\n## Developer Request: ${userRequest}`);
  }

  sections.push('\nGenerate a minimal, correct fix as a unified diff. Be concise.');

  return sections.join('\n');
}

/**
 * Builds the user message for a Smart-mode fix request.
 */
export function buildSmartFixPrompt(context: CodeContext, userRequest?: string): string {
  const sections: string[] = [];

  sections.push(`## Target File: ${context.filePath}`);
  if (context.languageId) {
    sections.push(`Language: ${context.languageId}`);
  }

  sections.push('\n## Source Code:');
  sections.push(sanitizer.wrapUntrustedContent(context.fileContent, 'SOURCE_CODE'));

  sections.push('\n## Diagnostics:');
  sections.push(formatDiagnostics(context.diagnostics));

  const relatedSection = formatRelatedFiles(context.relatedFiles);
  if (relatedSection) sections.push(relatedSection);

  const chunksSection = formatRetrievedChunks(context.retrievedChunks);
  if (chunksSection) sections.push(chunksSection);

  if (context.stackTrace) {
    sections.push('\n## Stack Trace:');
    sections.push(sanitizer.wrapUntrustedContent(context.stackTrace, 'STACK_TRACE'));
  }

  if (userRequest) {
    sections.push(`\n## Developer Request: ${userRequest}`);
  }

  sections.push(
    '\nAnalyze the code in context of related files. Generate a thorough fix with detailed explanation.'
  );

  return sections.join('\n');
}

/**
 * Builds the user message for a Deep-mode analysis request.
 */
export function buildDeepAnalysisPrompt(context: CodeContext, userRequest?: string): string {
  const sections: string[] = [];

  sections.push(`## Target File: ${context.filePath}`);
  if (context.languageId) {
    sections.push(`Language: ${context.languageId}`);
  }

  sections.push('\n## Source Code:');
  sections.push(sanitizer.wrapUntrustedContent(context.fileContent, 'SOURCE_CODE'));

  sections.push('\n## Diagnostics:');
  sections.push(formatDiagnostics(context.diagnostics));

  const relatedSection = formatRelatedFiles(context.relatedFiles);
  if (relatedSection) sections.push(relatedSection);

  const chunksSection = formatRetrievedChunks(context.retrievedChunks);
  if (chunksSection) sections.push(chunksSection);

  if (context.stackTrace) {
    sections.push('\n## Stack Trace:');
    sections.push(sanitizer.wrapUntrustedContent(context.stackTrace, 'STACK_TRACE'));
  }

  if (context.testFailure) {
    sections.push('\n## Test Failure Output:');
    sections.push(sanitizer.wrapUntrustedContent(context.testFailure, 'TEST_FAILURE'));
  }

  if (userRequest) {
    sections.push(`\n## Developer Request: ${userRequest}`);
  }

  sections.push(`
Perform deep multi-step reasoning:
1. OBSERVE all symptoms across the code, diagnostics, and stack trace
2. HYPOTHESIZE potential root causes
3. VERIFY each hypothesis against the evidence
4. Generate a comprehensive fix addressing the TRUE root cause
5. Consider potential regressions from the fix
`);

  return sections.join('\n');
}

/**
 * Builds the self-correction prompt after a validation failure.
 */
export function buildSelfCorrectionPrompt(
  validationErrors: string[],
  previousDiff: string,
  context: CodeContext
): string {
  return [
    '## VALIDATION FAILURE — Self-Correction Required',
    '',
    '### Validation Errors:',
    ...validationErrors.map((e, i) => `${i + 1}. ${e}`),
    '',
    '### Previous Attempted Diff:',
    '```diff',
    previousDiff,
    '```',
    '',
    '### Original Source Code:',
    sanitizer.wrapUntrustedContent(context.fileContent, 'SOURCE_CODE'),
    '',
    'Analyze the validation errors and generate a CORRECTED diff.',
    'Ensure the corrected patch:',
    '1. Fixes each validation error listed above',
    '2. Preserves all correct changes from the previous attempt',
    '3. Does not introduce new issues',
    '4. Maintains existing code style',
  ].join('\n');
}
