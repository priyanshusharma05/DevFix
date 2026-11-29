import { expect } from 'chai';
import {
  ASTAnalyzer,
  ContextBuilder,
  LocalVectorIndex,
  LocalValidationService,
  AgentOrchestrator,
  ResponseParser,
  TaskNotesGenerator,
  DevFixWorkbenchServer,
  SmartDemoLLMProvider,
  SAMPLE_BUGGY_FILES,
} from '../../src';

describe('Phase 10: End-to-End Flow & Workbench Integration', () => {
  it('executes full end-to-end pipeline: scan -> vector context -> fix -> validate -> apply -> verify clean', async function () {
    this.timeout(20000);
    const sample = SAMPLE_BUGGY_FILES[1]; // order-calculator.ts
    const analyzer = new ASTAnalyzer();
    const initialScan = analyzer.scanCode(sample.filePath, sample.content);
    expect(initialScan.issues.length).to.be.greaterThan(0);

    const vectorIndex = new LocalVectorIndex();
    await vectorIndex.indexFiles(
      SAMPLE_BUGGY_FILES.map((s) => ({ filePath: s.filePath, content: s.content }))
    );

    const builder = new ContextBuilder();
    let ctx = builder.buildContext({
      filePath: sample.filePath,
      fileContent: sample.content,
      diagnostics: initialScan.diagnostics,
      stackTrace: sample.sampleStackTrace,
    });
    ctx = builder.enrichWithAST(ctx, initialScan.astSummary);
    ctx = await builder.enrichWithVectorContext(ctx, vectorIndex, 'calculateOrderTotal items');

    const provider = new SmartDemoLLMProvider();
    const validator = new LocalValidationService({ [sample.filePath]: sample.content });
    const orchestrator = new AgentOrchestrator(provider, {
      enableValidation: true,
      validationService: validator,
    });

    const orchResult = await orchestrator.run(ctx, 'Fix null crash and NaN/equality bugs');
    const patch = orchResult.executionResult.patchResult;

    expect(patch.success).to.be.true;
    expect(patch.isValidated).to.be.true;
    expect(patch.diff).to.include('Number.isNaN');

    const patchedCode = new ResponseParser().applyUnifiedDiff(sample.content, patch.diff);
    const postScan = analyzer.scanCode(sample.filePath, patchedCode);
    expect(postScan.issues).to.have.lengthOf(0);

    const note = new TaskNotesGenerator().createNote({
      userRequest: 'Fix null crash and NaN/equality bugs',
      context: ctx,
      patchResult: patch,
      complexityAssessment: orchResult.complexityAssessment,
      executionDurationMs: orchResult.executionResult.executionTimeMs,
    });
    expect(note.validationOutcome).to.equal('PASSED');
  });

  it('validates and applies the sanitized auth-service patch without retaining its known issues', async function () {
    this.timeout(20000);
    const sample = SAMPLE_BUGGY_FILES[0];
    const analyzer = new ASTAnalyzer();
    const initialScan = analyzer.scanCode(sample.filePath, sample.content);
    const context = new ContextBuilder().buildContext({
      filePath: sample.filePath,
      fileContent: sample.content,
      diagnostics: initialScan.diagnostics,
    });
    const orchestrator = new AgentOrchestrator(new SmartDemoLLMProvider(), {
      enableValidation: true,
      validationService: new LocalValidationService({ [sample.filePath]: sample.content }),
    });

    const patch = (await orchestrator.run(context, 'Fix all detected issues')).executionResult.patchResult;
    expect(patch.isValidated).to.be.true;

    const patched = new ResponseParser().applyUnifiedDiff(sample.content, patch.diff);
    expect(analyzer.scanCode(sample.filePath, patched).issues).to.have.lengthOf(0);
  });

  it('serves interactive Workbench HTTP API endpoints cleanly', async function () {
    this.timeout(20000);
    const server = new DevFixWorkbenchServer({ port: 0, privacyMode: true });
    const { url } = await server.start();

    try {
      const healthRes = await fetch(`${url}/api/health`);
      expect(healthRes.status).to.equal(200);
      const health = (await healthRes.json()) as { status: string; privacyMode: boolean };
      expect(health.status).to.equal('ok');
      expect(health.privacyMode).to.be.true;

      const fixRes = await fetch(`${url}/api/fix`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filePath: SAMPLE_BUGGY_FILES[1].filePath,
          content: SAMPLE_BUGGY_FILES[1].content,
          stackTrace: SAMPLE_BUGGY_FILES[1].sampleStackTrace,
        }),
      });
      expect(fixRes.status).to.equal(200);
      const fixData = (await fixRes.json()) as {
        patchResult: { success: boolean; isValidated: boolean };
        patchedContent: string;
      };
      expect(fixData.patchResult.success).to.be.true;
      expect(fixData.patchResult.isValidated).to.be.true;
      expect(fixData.patchedContent).to.include('Number.isNaN');
    } finally {
      await server.stop();
    }
  });
});
