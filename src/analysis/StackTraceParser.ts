/**
 * DevFix AI Engine - Stack Trace & Terminal Log Parser
 *
 * Parses runtime crash logs, unit test failures (Mocha, Jest, Vitest, Pytest),
 * and compiler diagnostics (tsc, Node, Python, Java) down to exact file paths and lines.
 */

import { CodeContext, Diagnostic } from '../core/types';

export type LogLanguage = 'node' | 'typescript' | 'python' | 'java' | 'test' | 'unknown';

export interface StackFrame {
  filePath: string;
  line: number; // 1-based line number
  column?: number; // 1-based column number
  functionName?: string;
  isInternal: boolean;
  raw: string;
}

export interface TestFailureEntry {
  testName: string;
  errorMessage: string;
  expected?: string;
  actual?: string;
  location?: StackFrame;
}

export interface ParsedStackTrace {
  language: LogLanguage;
  errorType: string;
  errorMessage: string;
  frames: StackFrame[];
  primaryLocation?: StackFrame;
  compilerErrors: Array<{
    filePath: string;
    line: number;
    column: number;
    code: string;
    message: string;
  }>;
  testFailures: TestFailureEntry[];
  rawLog: string;
}

export class StackTraceParser {
  /**
   * Parses raw terminal output, crash stack traces, or test failure logs.
   */
  public parse(rawLog: string): ParsedStackTrace {
    const lines = rawLog.replace(/\r\n/g, '\n').split('\n');
    const frames: StackFrame[] = [];
    const compilerErrors: ParsedStackTrace['compilerErrors'] = [];
    const testFailures: TestFailureEntry[] = [];

    let errorType = 'Error';
    let errorMessage = '';
    let language: LogLanguage = 'unknown';

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];

      // 1. TypeScript compiler errors: src/foo.ts(12,5): error TS2322: Type 'string' ...
      const tscParen = line.match(
        /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/
      );
      if (tscParen) {
        language = 'typescript';
        compilerErrors.push({
          filePath: tscParen[1].trim(),
          line: parseInt(tscParen[2], 10),
          column: parseInt(tscParen[3], 10),
          code: tscParen[4],
          message: tscParen[5].trim(),
        });
        continue;
      }

      const tscColon = line.match(
        /^(.+?):(\d+):(\d+)\s+-\s+error\s+(TS\d+):\s+(.+)$/
      );
      if (tscColon) {
        language = 'typescript';
        compilerErrors.push({
          filePath: tscColon[1].trim(),
          line: parseInt(tscColon[2], 10),
          column: parseInt(tscColon[3], 10),
          code: tscColon[4],
          message: tscColon[5].trim(),
        });
        continue;
      }

      // 2. Node.js / V8 Error header: TypeError: Cannot read properties of undefined
      const nodeErrHeader = line.match(
        /^\s*([A-Z][A-Za-z0-9_]*(?:Error|Exception)):\s+(.+)$/
      );
      if (nodeErrHeader && !errorMessage) {
        errorType = nodeErrHeader[1];
        errorMessage = nodeErrHeader[2].trim();
        if (language === 'unknown') language = 'node';
        continue;
      }

      // 3. Node.js / JS / TS stack frames:
      //    at fnName (C:\path\file.ts:42:15)
      //    at C:\path\file.ts:42:15
      const nodeFrameWithFn = line.match(
        /^\s*at\s+(.+?)\s+\((.+?):(\d+):(\d+)\)\s*$/
      );
      if (nodeFrameWithFn) {
        if (language === 'unknown') language = 'node';
        const filePath = nodeFrameWithFn[2].trim();
        frames.push({
          functionName: nodeFrameWithFn[1].trim(),
          filePath,
          line: parseInt(nodeFrameWithFn[3], 10),
          column: parseInt(nodeFrameWithFn[4], 10),
          isInternal: this.isInternalFrame(filePath),
          raw: line,
        });
        continue;
      }

      const nodeFrameNoFn = line.match(/^\s*at\s+(.+?):(\d+):(\d+)\s*$/);
      if (nodeFrameNoFn) {
        if (language === 'unknown') language = 'node';
        const filePath = nodeFrameNoFn[1].trim();
        frames.push({
          filePath,
          line: parseInt(nodeFrameNoFn[2], 10),
          column: parseInt(nodeFrameNoFn[3], 10),
          isInternal: this.isInternalFrame(filePath),
          raw: line,
        });
        continue;
      }

      // 4. Python traceback frames: File "app.py", line 14, in process_order
      const pyFrame = line.match(
        /^\s*File\s+"([^"]+)",\s+line\s+(\d+)(?:,\s+in\s+(.+))?$/
      );
      if (pyFrame) {
        language = 'python';
        const filePath = pyFrame[1].trim();
        frames.push({
          filePath,
          line: parseInt(pyFrame[2], 10),
          functionName: pyFrame[3]?.trim(),
          isInternal: this.isInternalFrame(filePath),
          raw: line,
        });
        continue;
      }

      // 5. Java stack frames: at com.app.Service.run(Service.java:88)
      const javaFrame = line.match(
        /^\s*at\s+([A-Za-z0-9_.$]+)\(([^:]+):(\d+)\)\s*$/
      );
      if (javaFrame) {
        language = 'java';
        const filePath = javaFrame[2].trim();
        frames.push({
          functionName: javaFrame[1].trim(),
          filePath,
          line: parseInt(javaFrame[3], 10),
          isInternal: this.isInternalFrame(filePath) || javaFrame[1].startsWith('java.'),
          raw: line,
        });
        continue;
      }

      // 6. Test runner failing blocks (Mocha / Jest): "1) Suite test name:" or "● Suite › test"
      const mochaFail = line.match(/^\s*\d+\)\s+(.+?):?\s*$/);
      if (mochaFail) {
        language = 'test';
        const nextErr = lines[i + 1]?.trim() ?? '';
        testFailures.push({
          testName: mochaFail[1].trim(),
          errorMessage: nextErr,
        });
        continue;
      }

      const jestFail = line.match(/^\s*●\s+(.+)$/);
      if (jestFail) {
        language = 'test';
        const nextErr = lines[i + 1]?.trim() ?? '';
        testFailures.push({
          testName: jestFail[1].trim(),
          errorMessage: nextErr,
        });
      }
    }

    if (!errorMessage && compilerErrors.length > 0) {
      errorType = compilerErrors[0].code;
      errorMessage = compilerErrors[0].message;
    } else if (!errorMessage && testFailures.length > 0) {
      errorType = 'TestFailure';
      errorMessage = testFailures[0].errorMessage || testFailures[0].testName;
    }

    // Attach primary user-code frame
    const primaryLocation =
      frames.find((f) => !f.isInternal) ??
      frames[0] ??
      (compilerErrors.length > 0
        ? {
            filePath: compilerErrors[0].filePath,
            line: compilerErrors[0].line,
            column: compilerErrors[0].column,
            isInternal: false,
            raw: '',
          }
        : undefined);

    if (testFailures.length > 0 && primaryLocation && !testFailures[0].location) {
      testFailures[0].location = primaryLocation;
    }

    return {
      language,
      errorType,
      errorMessage,
      frames,
      primaryLocation,
      compilerErrors,
      testFailures,
      rawLog,
    };
  }

  /**
   * Converts a ParsedStackTrace into IDE Diagnostic objects (0-indexed lines/cols).
   */
  public toDiagnostics(parsed: ParsedStackTrace): Diagnostic[] {
    const diagnostics: Diagnostic[] = [];

    for (const ce of parsed.compilerErrors) {
      const lineIdx = Math.max(0, ce.line - 1);
      const colIdx = Math.max(0, ce.column - 1);
      diagnostics.push({
        message: ce.message,
        severity: 'error',
        code: ce.code,
        source: 'tsc',
        range: {
          start: { line: lineIdx, character: colIdx },
          end: { line: lineIdx, character: colIdx + 1 },
        },
      });
    }

    if (diagnostics.length === 0 && parsed.primaryLocation) {
      const lineIdx = Math.max(0, parsed.primaryLocation.line - 1);
      const colIdx = Math.max(0, (parsed.primaryLocation.column ?? 1) - 1);
      diagnostics.push({
        message: `${parsed.errorType}: ${parsed.errorMessage}`,
        severity: 'error',
        code: parsed.errorType,
        source: 'stack-trace',
        range: {
          start: { line: lineIdx, character: colIdx },
          end: { line: lineIdx, character: colIdx + 1 },
        },
      });
    }

    return diagnostics;
  }

  /**
   * Builds a CodeContext directly from a stack trace and target file contents.
   */
  public buildContextFromLog(
    rawLog: string,
    fileContentResolver: (filePath: string) => string | undefined
  ): CodeContext | null {
    const parsed = this.parse(rawLog);
    const targetPath = parsed.primaryLocation?.filePath;
    if (!targetPath) {
      return null;
    }

    const fileContent = fileContentResolver(targetPath) ?? '';
    return {
      filePath: targetPath,
      fileContent,
      diagnostics: this.toDiagnostics(parsed),
      stackTrace: rawLog,
      testFailure: parsed.testFailures.length > 0 ? rawLog : undefined,
    };
  }

  private isInternalFrame(filePath: string): boolean {
    const normalized = filePath.replace(/\\/g, '/');
    return (
      normalized.startsWith('node:') ||
      normalized.includes('/node_modules/') ||
      normalized.includes('internal/modules') ||
      normalized.startsWith('<anonymous>') ||
      normalized.includes('/site-packages/') ||
      normalized.includes('python3.')
    );
  }
}
