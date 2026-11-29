/**
 * DevFix AI Engine - Self-Correction Prompt Builder
 *
 * Constructs targeted self-correction prompts from validation errors,
 * compiler diagnostics, linter issues, or failing unit test output.
 */

import { CodeContext } from '../core/types';
import { ContextSanitizer } from '../context/ContextSanitizer';

const sanitizer = new ContextSanitizer();

export interface SelfCorrectionContext {
  validationErrors: string[];
  validationWarnings?: string[];
  previousDiff: string;
  attemptNumber: number;
  maxRetries: number;
  codeContext: CodeContext;
}

/**
 * Generates a detailed self-correction prompt feeding back compiler/linter/test errors.
 */
export function buildTargetedSelfCorrectionPrompt(ctx: SelfCorrectionContext): string {
  const sections: string[] = [
    `## VALIDATION FAILURE — Self-Correction Attempt ${ctx.attemptNumber}/${ctx.maxRetries}`,
    '',
    'Your previous patch failed automated verification. Fix EVERY error listed below:',
    '',
    '### Validation Errors:',
    ...ctx.validationErrors.map((err, i) => `${i + 1}. ${sanitizer.sanitizeCode(err)}`),
  ];

  if (ctx.validationWarnings && ctx.validationWarnings.length > 0) {
    sections.push('', '### Validation Warnings:');
    ctx.validationWarnings.forEach((w, i) => {
      sections.push(`${i + 1}. ${sanitizer.sanitizeCode(w)}`);
    });
  }

  sections.push(
    '',
    '### Previous Attempted Diff:',
    '```diff',
    ctx.previousDiff,
    '```',
    '',
    `### Target File (${ctx.codeContext.filePath}):`,
    sanitizer.wrapUntrustedContent(ctx.codeContext.fileContent, 'SOURCE_CODE'),
    '',
    'Instructions:',
    '1. Address every validation error above cleanly without introducing regressions.',
    '2. Ensure the unified diff headers (--- / +++), hunk line numbers (@@), and context lines match the target file.',
    '3. Respond strictly in the required JSON schema with the corrected diff.'
  );

  return sections.join('\n');
}
