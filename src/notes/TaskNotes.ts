/**
 * DevFix AI Engine - Task Notes Generator
 *
 * Compiles structured records of each debugging session including
 * root cause analysis, fix rationale, diff preview, validation status,
 * web search references, execution duration, and optional AES-256-GCM encryption.
 */

import { TaskNote, PatchResult, CodeContext } from '../core/types';
import { ComplexityAssessment } from '../agents/ComplexityDetector';
import { SanitizedSearchResult } from '../tools/WebSearch';
import { ContextSanitizer } from '../context/ContextSanitizer';
import { EnterpriseEncryption, EncryptedPayload } from '../security/LocalPrivacyGuard';

let noteCounter = 0;

function generateId(): string {
  noteCounter++;
  const timestamp = Date.now().toString(36);
  const counter = noteCounter.toString(36).padStart(4, '0');
  return `devfix-${timestamp}-${counter}`;
}

export class TaskNotesGenerator {
  private readonly sanitizer: ContextSanitizer;

  constructor(sanitizer?: ContextSanitizer) {
    this.sanitizer = sanitizer ?? new ContextSanitizer();
  }

  public createNote(params: {
    userRequest: string;
    context: CodeContext;
    patchResult: PatchResult;
    complexityAssessment?: ComplexityAssessment;
    webSearchResults?: SanitizedSearchResult[];
    executionDurationMs: number;
  }): TaskNote {
    const {
      userRequest,
      context,
      patchResult,
      complexityAssessment,
      webSearchResults,
      executionDurationMs,
    } = params;

    return {
      id: generateId(),
      timestamp: new Date().toISOString(),
      userRequestSummary: this.sanitizer.sanitizeCode(this.summarizeRequest(userRequest)),
      problemDescription: this.sanitizer.sanitizeCode(
        this.buildProblemDescription(context, complexityAssessment)
      ),
      aiExplanation: this.sanitizer.sanitizeCode(patchResult.explanation),
      proposedChanges: patchResult.filesChanged.map((f) => `Modified: ${f}`),
      validationOutcome: patchResult.isValidated
        ? 'PASSED'
        : patchResult.validationErrors
          ? 'FAILED'
          : 'SKIPPED',
      retryCount: patchResult.retryCount,
      model: patchResult.model,
      provider: patchResult.provider,
      webSearchReferences: webSearchResults?.map((r) => ({
        title: this.sanitizer.sanitizeCode(r.title),
        url: r.url,
        snippet: this.sanitizer.sanitizeCode(r.snippet),
      })),
      executionDurationMs,
    };
  }

  public formatAsMarkdown(note: TaskNote): string {
    const lines: string[] = [
      '# DevFix AI Task Report',
      `**ID:** ${note.id}`,
      `**Timestamp:** ${note.timestamp}`,
      `**Model:** ${note.model} (${note.provider})`,
      `**Duration:** ${note.executionDurationMs}ms`,
      `**Validation:** ${note.validationOutcome}`,
      `**Retries:** ${note.retryCount}`,
      '',
      '## Request',
      note.userRequestSummary,
      '',
      '## Problem',
      note.problemDescription,
      '',
      '## AI Analysis',
      note.aiExplanation,
      '',
    ];

    if (note.proposedChanges.length > 0) {
      lines.push('## Changes');
      note.proposedChanges.forEach((c) => lines.push(`- ${c}`));
      lines.push('');
    }

    if (note.webSearchReferences && note.webSearchReferences.length > 0) {
      lines.push('## References');
      note.webSearchReferences.forEach((r) => {
        lines.push(`- [${r.title}](${r.url}): ${r.snippet}`);
      });
      lines.push('');
    }

    return lines.join('\n');
  }

  public formatAsJSON(note: TaskNote): string {
    return JSON.stringify(note, null, 2);
  }

  /**
   * Encrypts a TaskNote at rest with AES-256-GCM for enterprise storage.
   */
  public encryptNote(note: TaskNote, passphrase: string): EncryptedPayload {
    return EnterpriseEncryption.encrypt(this.formatAsJSON(note), passphrase);
  }

  /**
   * Decrypts an encrypted TaskNote back to an object.
   */
  public decryptNote(payload: EncryptedPayload, passphrase: string): TaskNote {
    const json = EnterpriseEncryption.decrypt(payload, passphrase);
    return JSON.parse(json) as TaskNote;
  }

  private summarizeRequest(request: string): string {
    if (request.length <= 200) return request;
    return request.substring(0, 197) + '...';
  }

  private buildProblemDescription(
    context: CodeContext,
    assessment?: ComplexityAssessment
  ): string {
    const parts: string[] = [];
    parts.push(`File: ${context.filePath}`);

    if (context.diagnostics.length > 0) {
      const errorCount = context.diagnostics.filter((d) => d.severity === 'error').length;
      const warningCount = context.diagnostics.filter((d) => d.severity === 'warning').length;
      parts.push(`Diagnostics: ${errorCount} errors, ${warningCount} warnings`);
    }

    if (context.stackTrace) parts.push('Stack trace present');
    if (context.testFailure) parts.push('Test failure detected');

    if (assessment) {
      parts.push(`Complexity: ${assessment.level} (score: ${assessment.score})`);
      parts.push(`Agent mode: ${assessment.recommendedMode}`);
    }

    return parts.join(' | ');
  }
}
