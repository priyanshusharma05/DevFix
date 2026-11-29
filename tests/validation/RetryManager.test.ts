import { expect } from 'chai';
import {
  MockLLMProvider,
  RetryManager,
  LocalValidationService,
  IValidationService,
  CodeContext,
} from '../../src';

describe('Phase 5: RetryManager & LocalValidationService', () => {
  const baseContext: CodeContext = {
    filePath: 'src/calc.ts',
    fileContent: 'export function eq(a: number, b: number) {\n  return a == b;\n}',
    diagnostics: [],
  };

  it('succeeds on attempt 0 when validation passes immediately', async () => {
    const provider = new MockLLMProvider({ model: 'mock-model' });
    provider.enqueueResponse(
      JSON.stringify({
        status: 'success',
        explanation: 'Used strict equality',
        diff: '--- a/src/calc.ts\n+++ b/src/calc.ts\n@@ -1,3 +1,3 @@\n export function eq(a: number, b: number) {\n-  return a == b;\n+  return a === b;\n }',
        filesChanged: ['src/calc.ts'],
      })
    );

    const validationService = new LocalValidationService({
      [baseContext.filePath]: baseContext.fileContent,
    });
    const retryManager = new RetryManager({ maxRetries: 3 });

    const { result, attempts } = await retryManager.executeWithRetry(
      provider,
      validationService,
      baseContext,
      [{ role: 'user', content: 'Fix equality' }]
    );

    expect(result.success).to.be.true;
    expect(result.isValidated).to.be.true;
    expect(result.retryCount).to.equal(0);
    expect(attempts).to.have.lengthOf(1);
  });

  it('self-corrects on attempt 2 after initial syntax/validation error', async function () {
    this.timeout(15000);
    const provider = new MockLLMProvider({ model: 'mock-model' });

    // Attempt 0: introduces syntax error (unclosed paren)
    provider.enqueueResponse(
      JSON.stringify({
        status: 'success',
        explanation: 'Bad initial patch',
        diff: '--- a/src/calc.ts\n+++ b/src/calc.ts\n@@ -1,3 +1,3 @@\n export function eq(a: number, b: number) {\n-  return a == b;\n+  return (a === b;\n }',
        filesChanged: ['src/calc.ts'],
      })
    );

    // Attempt 1: fixed patch
    provider.enqueueResponse(
      JSON.stringify({
        status: 'success',
        explanation: 'Corrected patch after syntax error feedback',
        diff: '--- a/src/calc.ts\n+++ b/src/calc.ts\n@@ -1,3 +1,3 @@\n export function eq(a: number, b: number) {\n-  return a == b;\n+  return a === b;\n }',
        filesChanged: ['src/calc.ts'],
      })
    );

    const validationService = new LocalValidationService({
      [baseContext.filePath]: baseContext.fileContent,
    });
    const retryManager = new RetryManager({ maxRetries: 3 });

    const { result, attempts } = await retryManager.executeWithRetry(
      provider,
      validationService,
      baseContext,
      [{ role: 'user', content: 'Fix equality' }]
    );

    expect(result.success).to.be.true;
    expect(result.isValidated).to.be.true;
    expect(result.retryCount).to.equal(1);
    expect(attempts).to.have.lengthOf(2);
    expect(attempts[0].validationResult.isValid).to.be.false;
    expect(attempts[1].validationResult.isValid).to.be.true;
    // Verify self-correction prompt included assistant history + validation feedback
    expect(provider.requestHistory[1].messages.some((m) => m.role === 'assistant')).to.be.true;
    expect(provider.requestHistory[1].messages.at(-1)?.content).to.include('Syntax error');
  });

  it('gracefully reports failure when maxRetries is exhausted', async () => {
    const provider = new MockLLMProvider({ model: 'mock-model' });
    const badPatch = JSON.stringify({
      status: 'success',
      explanation: 'Still broken',
      diff: '--- a/src/calc.ts\n+++ b/src/calc.ts\n@@ -1,3 +1,3 @@\n export function eq(a: number, b: number) {\n-  return a == b;\n+  return a === b;\n }',
      filesChanged: ['src/calc.ts'],
    });
    provider.enqueueResponse(badPatch);
    provider.enqueueResponse(badPatch);
    provider.enqueueResponse(badPatch);

    const alwaysFailValidator: IValidationService = {
      async validatePatch() {
        return { isValid: false, errors: ['Unit test assertion failed'] };
      },
    };

    const retryManager = new RetryManager({ maxRetries: 2 });
    const { result, attempts } = await retryManager.executeWithRetry(
      provider,
      alwaysFailValidator,
      baseContext,
      [{ role: 'user', content: 'Fix' }]
    );

    expect(result.success).to.be.false;
    expect(result.isValidated).to.be.false;
    expect(result.retryCount).to.equal(2);
    expect(attempts).to.have.lengthOf(3);
    expect(result.validationErrors).to.include('Unit test assertion failed');
  });
});
