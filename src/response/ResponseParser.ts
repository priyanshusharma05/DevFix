/**
 * DevFix AI Engine - Response Parser & Unified Diff Applier
 *
 * Validates and parses LLM responses into structured PatchResult objects.
 * Handles JSON extraction from markdown code blocks, unified diff validation,
 * deterministic unified diff application, and malformed response recovery.
 */

import { PatchResult } from '../core/types';
import { MalformedResponseError, ValidationError } from '../core/errors';

export interface ParsedLLMResponse {
  status: 'success' | 'needs_info' | 'cannot_fix';
  explanation: string;
  rootCause?: string;
  diff: string;
  filesChanged: string[];
  confidence?: number;
}

interface DiffHunk {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: string[];
}

export class ResponseParser {
  public parseResponse(rawContent: string): ParsedLLMResponse {
    const jsonString = this.extractJSON(rawContent);

    try {
      const parsed = JSON.parse(jsonString);
      return this.validateParsedResponse(parsed);
    } catch (err) {
      throw new MalformedResponseError(
        `Failed to parse LLM response as JSON: ${err instanceof Error ? err.message : String(err)}`,
        rawContent.substring(0, 500)
      );
    }
  }

  public toPatchResult(
    parsed: ParsedLLMResponse,
    metadata: {
      model: string;
      provider: string;
      durationMs: number;
      retryCount?: number;
      isValidated?: boolean;
      validationErrors?: string[];
    }
  ): PatchResult {
    return {
      success: parsed.status === 'success' && parsed.diff.length > 0,
      explanation: parsed.explanation,
      rootCause: parsed.rootCause,
      diff: parsed.diff,
      filesChanged: parsed.filesChanged,
      isValidated: metadata.isValidated ?? false,
      validationErrors: metadata.validationErrors,
      retryCount: metadata.retryCount ?? 0,
      model: metadata.model,
      provider: metadata.provider,
      durationMs: metadata.durationMs,
    };
  }

  public validateDiff(diff: string): { isValid: boolean; errors: string[] } {
    const errors: string[] = [];

    if (!diff || diff.trim().length === 0) {
      return { isValid: true, errors: [] };
    }

    const lines = diff.replace(/\r\n/g, '\n').split('\n');
    let hasHeader = false;
    let hasHunkHeader = false;
    let hasChanges = false;

    for (const line of lines) {
      if (line.startsWith('---') || line.startsWith('+++')) {
        hasHeader = true;
      } else if (line.startsWith('@@')) {
        hasHunkHeader = true;
        if (!/^@@\s+-\d+(?:,\d+)?\s+\+\d+(?:,\d+)?\s+@@/.test(line)) {
          errors.push(`Invalid hunk header format: ${line}`);
        }
      } else if (line.startsWith('+') || line.startsWith('-')) {
        hasChanges = true;
      }
    }

    if (!hasHeader) {
      errors.push('Diff missing file headers (--- / +++ lines)');
    }

    if (!hasHunkHeader) {
      errors.push('Diff missing hunk headers (@@ lines)');
    }

    if (!hasChanges) {
      errors.push('Diff contains no actual changes (no + or - lines)');
    }

    return { isValid: errors.length === 0, errors };
  }

  public extractFilesFromDiff(diff: string): string[] {
    const files = new Set<string>();
    const lines = diff.replace(/\r\n/g, '\n').split('\n');

    for (const line of lines) {
      const match = line.match(/^\+\+\+\s+(?:b\/)?(.+)$/);
      if (match && match[1].trim() !== '/dev/null') {
        files.add(match[1].trim());
      }
    }

    return Array.from(files);
  }

  public applyUnifiedDiff(originalContent: string, diff: string): string {
    const validation = this.validateDiff(diff);
    if (!validation.isValid) {
      throw new ValidationError('Cannot apply invalid unified diff', validation.errors);
    }

    if (!diff || diff.trim().length === 0) {
      return originalContent;
    }

    const lineEnding = originalContent.includes('\r\n') ? '\r\n' : '\n';
    const sourceLines = originalContent.replace(/\r\n/g, '\n').split('\n');
    const hunks = this.parseHunks(diff);

    if (hunks.length === 0) {
      throw new ValidationError('Unified diff contains no hunks to apply', ['No hunks found']);
    }

    const resultLines: string[] = [];
    let sourceCursor = 0;

    for (const hunk of hunks) {
      const expectedStart = Math.max(0, hunk.oldStart - 1);
      const matchIndex = this.findHunkPosition(sourceLines, hunk, expectedStart, sourceCursor);

      if (matchIndex === -1) {
        throw new ValidationError(
          `Failed to apply hunk at line ${hunk.oldStart}: context lines do not match target file`,
          [`Hunk context mismatch near line ${hunk.oldStart}`]
        );
      }

      while (sourceCursor < matchIndex) {
        resultLines.push(sourceLines[sourceCursor++]);
      }

      for (const hunkLine of hunk.lines) {
        if (hunkLine.startsWith(' ')) {
          resultLines.push(sourceLines[sourceCursor++]);
        } else if (hunkLine.startsWith('-')) {
          sourceCursor++;
        } else if (hunkLine.startsWith('+')) {
          resultLines.push(hunkLine.slice(1));
        }
      }
    }

    while (sourceCursor < sourceLines.length) {
      resultLines.push(sourceLines[sourceCursor++]);
    }

    return resultLines.join(lineEnding);
  }

  private parseHunks(diff: string): DiffHunk[] {
    const lines = diff.replace(/\r\n/g, '\n').split('\n');
    const hunks: DiffHunk[] = [];
    let currentHunk: DiffHunk | null = null;

    for (const line of lines) {
      if (line.startsWith('diff ') || line.startsWith('index ') || line.startsWith('---') || line.startsWith('+++')) {
        continue;
      }

      const hunkMatch = line.match(/^@@\s+-(\d+)(?:,(\d+))?\s+\+(\d+)(?:,(\d+))?\s+@@/);
      if (hunkMatch) {
        if (currentHunk) {
          hunks.push(currentHunk);
        }
        currentHunk = {
          oldStart: parseInt(hunkMatch[1], 10),
          oldCount: hunkMatch[2] !== undefined ? parseInt(hunkMatch[2], 10) : 1,
          newStart: parseInt(hunkMatch[3], 10),
          newCount: hunkMatch[4] !== undefined ? parseInt(hunkMatch[4], 10) : 1,
          lines: [],
        };
        continue;
      }

      if (currentHunk) {
        if (line.startsWith(' ') || line.startsWith('+') || line.startsWith('-')) {
          currentHunk.lines.push(line);
        } else if (line.startsWith('\\')) {
          continue;
        }
      }
    }

    if (currentHunk) {
      hunks.push(currentHunk);
    }

    return hunks;
  }

  private findHunkPosition(
    sourceLines: string[],
    hunk: DiffHunk,
    expectedStart: number,
    minIndex: number
  ): number {
    const oldLines = hunk.lines
      .filter((l) => l.startsWith(' ') || l.startsWith('-'))
      .map((l) => l.slice(1));

    if (oldLines.length === 0) {
      return Math.max(minIndex, Math.min(expectedStart, sourceLines.length));
    }

    const matchesAt = (startIdx: number): boolean => {
      if (startIdx < minIndex || startIdx + oldLines.length > sourceLines.length) {
        return false;
      }
      for (let i = 0; i < oldLines.length; i++) {
        if (!this.linesMatch(sourceLines[startIdx + i], oldLines[i])) {
          return false;
        }
      }
      return true;
    };

    if (matchesAt(expectedStart)) {
      return expectedStart;
    }

    const maxOffset = Math.max(sourceLines.length, 50);
    for (let offset = 1; offset <= maxOffset; offset++) {
      if (matchesAt(expectedStart - offset)) return expectedStart - offset;
      if (matchesAt(expectedStart + offset)) return expectedStart + offset;
    }

    return -1;
  }

  /**
   * Source sent to an LLM is intentionally redacted. A generated diff may
   * therefore contain a redaction marker in a removed line while the local
   * file still contains the original credential. Treat only those markers as
   * wildcards while applying the patch; all other diff lines remain exact.
   */
  private linesMatch(actual: string, expected: string): boolean {
    if (actual === expected) return true;

    const marker = /\*{3}[A-Z0-9_]*REDACTED\*{3}/g;
    if (!marker.test(expected)) return false;

    marker.lastIndex = 0;
    let pattern = '^';
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = marker.exec(expected)) !== null) {
      pattern += this.escapeRegExp(expected.slice(cursor, match.index));
      pattern += '[^\\r\\n]*?';
      cursor = match.index + match[0].length;
    }
    pattern += this.escapeRegExp(expected.slice(cursor));
    pattern += '$';

    return new RegExp(pattern).test(actual);
  }

  private escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private extractJSON(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith('{')) {
      return trimmed;
    }

    const jsonBlockMatch = trimmed.match(/```(?:json)?\s*\n?([\s\S]*?)```/);
    if (jsonBlockMatch) {
      return jsonBlockMatch[1].trim();
    }

    const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      return jsonMatch[0];
    }

    throw new MalformedResponseError(
      'Could not extract JSON from LLM response',
      raw.substring(0, 500)
    );
  }

  private validateParsedResponse(parsed: unknown): ParsedLLMResponse {
    if (!parsed || typeof parsed !== 'object') {
      throw new MalformedResponseError('Parsed response is not an object');
    }

    const obj = parsed as Record<string, unknown>;

    const status = obj.status as string;
    if (!['success', 'needs_info', 'cannot_fix'].includes(status)) {
      if (obj.diff && typeof obj.diff === 'string' && obj.diff.length > 0) {
        obj.status = 'success';
      } else {
        obj.status = 'cannot_fix';
      }
    }

    const explanation = typeof obj.explanation === 'string' ? obj.explanation : '';
    const rootCause = typeof obj.rootCause === 'string' ? obj.rootCause : undefined;
    const diff = typeof obj.diff === 'string' ? obj.diff : '';

    let filesChanged: string[] = [];
    if (Array.isArray(obj.filesChanged)) {
      filesChanged = obj.filesChanged.filter((f): f is string => typeof f === 'string');
    } else if (diff) {
      filesChanged = this.extractFilesFromDiff(diff);
    }

    const confidence =
      typeof obj.confidence === 'number' ? Math.min(1, Math.max(0, obj.confidence)) : undefined;

    return {
      status: (obj.status as ParsedLLMResponse['status']) ?? 'cannot_fix',
      explanation,
      rootCause,
      diff,
      filesChanged,
      confidence,
    };
  }
}
