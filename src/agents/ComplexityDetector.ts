/**
 * DevFix AI Engine - Complexity Detector
 *
 * Analyzes code context to determine the complexity level of a debugging task.
 * Routes to the appropriate agent mode: Instant, Smart, or Deep.
 */

import { CodeContext, ComplexityLevel, AgentMode, Diagnostic } from '../core/types';

export interface ComplexityFactors {
  diagnosticCount: number;
  hasMultipleSeverities: boolean;
  hasRelatedFiles: boolean;
  relatedFileCount: number;
  hasStackTrace: boolean;
  hasTestFailure: boolean;
  hasRetrievedChunks: boolean;
  fileLineCount: number;
  errorSeverityCount: number;
  warningSeverityCount: number;
  crossFileReferences: boolean;
}

export interface ComplexityAssessment {
  level: ComplexityLevel;
  recommendedMode: AgentMode;
  factors: ComplexityFactors;
  score: number;
  reasoning: string;
}

export class ComplexityDetector {
  /**
   * Weights for complexity scoring.
   */
  private readonly weights = {
    diagnosticCount: 2,
    multipleSeverities: 3,
    relatedFiles: 5,
    stackTrace: 8,
    testFailure: 10,
    retrievedChunks: 4,
    largeFile: 3,
    multipleErrors: 6,
    crossFile: 7,
  };

  /**
   * Thresholds for complexity level determination.
   */
  private readonly thresholds = {
    simple: 10,  // Score <= 10 → simple (InstantAgent)
    medium: 25,  // Score <= 25 → medium (SmartAgent)
    // Score > 25 → complex (DeepAgent)
  };

  /**
   * Analyzes a CodeContext and determines complexity level.
   */
  public assess(context: CodeContext): ComplexityAssessment {
    const factors = this.extractFactors(context);
    const score = this.calculateScore(factors);
    const level = this.scoreToLevel(score);
    const recommendedMode = this.levelToMode(level);
    const reasoning = this.buildReasoning(factors, score, level);

    return {
      level,
      recommendedMode,
      factors,
      score,
      reasoning,
    };
  }

  /**
   * Direct mode recommendation from context.
   */
  public recommendMode(context: CodeContext): AgentMode {
    return this.assess(context).recommendedMode;
  }

  /**
   * Extracts complexity factors from context.
   */
  private extractFactors(context: CodeContext): ComplexityFactors {
    const severities = new Set(context.diagnostics.map((d: Diagnostic) => d.severity));
    const errorCount = context.diagnostics.filter((d: Diagnostic) => d.severity === 'error').length;
    const warningCount = context.diagnostics.filter((d: Diagnostic) => d.severity === 'warning').length;

    // Check for cross-file references in diagnostics
    const crossFileReferences = context.diagnostics.some(
      (d: Diagnostic) => d.relatedInformation && d.relatedInformation.length > 0
    );

    return {
      diagnosticCount: context.diagnostics.length,
      hasMultipleSeverities: severities.size > 1,
      hasRelatedFiles: (context.relatedFiles?.length ?? 0) > 0,
      relatedFileCount: context.relatedFiles?.length ?? 0,
      hasStackTrace: !!context.stackTrace,
      hasTestFailure: !!context.testFailure,
      hasRetrievedChunks: (context.retrievedChunks?.length ?? 0) > 0,
      fileLineCount: context.fileContent.split('\n').length,
      errorSeverityCount: errorCount,
      warningSeverityCount: warningCount,
      crossFileReferences,
    };
  }

  /**
   * Calculates a numerical complexity score from factors.
   */
  private calculateScore(factors: ComplexityFactors): number {
    let score = 0;

    // Base diagnostic score
    score += Math.min(factors.diagnosticCount * this.weights.diagnosticCount, 10);

    // Multiple severity types indicate broader issues
    if (factors.hasMultipleSeverities) {
      score += this.weights.multipleSeverities;
    }

    // Related files indicate cross-file concern
    if (factors.hasRelatedFiles) {
      score += this.weights.relatedFiles;
      score += Math.min(factors.relatedFileCount - 1, 3); // Extra points per file
    }

    // Stack trace indicates runtime issue
    if (factors.hasStackTrace) {
      score += this.weights.stackTrace;
    }

    // Test failure indicates integration-level issue
    if (factors.hasTestFailure) {
      score += this.weights.testFailure;
    }

    // Retrieved chunks suggest broader context needed
    if (factors.hasRetrievedChunks) {
      score += this.weights.retrievedChunks;
    }

    // Large files are inherently more complex
    if (factors.fileLineCount > 300) {
      score += this.weights.largeFile;
    }

    // Multiple error-level diagnostics
    if (factors.errorSeverityCount > 2) {
      score += this.weights.multipleErrors;
    }

    // Cross-file references in diagnostics
    if (factors.crossFileReferences) {
      score += this.weights.crossFile;
    }

    return score;
  }

  /**
   * Maps numerical score to complexity level.
   */
  private scoreToLevel(score: number): ComplexityLevel {
    if (score <= this.thresholds.simple) return 'simple';
    if (score <= this.thresholds.medium) return 'medium';
    return 'complex';
  }

  /**
   * Maps complexity level to agent mode.
   */
  private levelToMode(level: ComplexityLevel): AgentMode {
    switch (level) {
      case 'simple':
        return 'instant';
      case 'medium':
        return 'smart';
      case 'complex':
        return 'deep';
    }
  }

  /**
   * Builds human-readable reasoning for the complexity assessment.
   */
  private buildReasoning(
    factors: ComplexityFactors,
    score: number,
    level: ComplexityLevel
  ): string {
    const reasons: string[] = [];

    if (factors.diagnosticCount === 0) {
      reasons.push('No diagnostics reported');
    } else if (factors.diagnosticCount === 1) {
      reasons.push('Single diagnostic to address');
    } else {
      reasons.push(`${factors.diagnosticCount} diagnostics to analyze`);
    }

    if (factors.hasStackTrace) reasons.push('Stack trace present (runtime error)');
    if (factors.hasTestFailure) reasons.push('Test failure detected');
    if (factors.crossFileReferences) reasons.push('Cross-file dependencies involved');
    if (factors.relatedFileCount > 2) reasons.push(`${factors.relatedFileCount} related files in context`);
    if (factors.fileLineCount > 300) reasons.push('Large source file');

    return `Complexity: ${level} (score: ${score}). ${reasons.join('; ')}.`;
  }
}
