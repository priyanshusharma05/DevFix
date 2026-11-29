import { expect } from 'chai';
import {
  ResponseParser,
  MalformedResponseError,
  ValidationError,
} from '../../src';

describe('Phase 4/5: ResponseParser & Unified Diff Application', () => {
  const parser = new ResponseParser();

  it('parses direct JSON and markdown fenced JSON responses', () => {
    const rawFenced = [
      'Here is your patch:',
      '```json',
      JSON.stringify({
        status: 'success',
        explanation: 'Fixed equality check',
        rootCause: 'Loose == allowed coercion',
        diff: '--- a/app.ts\n+++ b/app.ts\n@@ -1,1 +1,1 @@\n-if (a == 1) {}\n+if (a === 1) {}',
        filesChanged: ['app.ts'],
        confidence: 0.95,
      }),
      '```',
    ].join('\n');

    const parsed = parser.parseResponse(rawFenced);
    expect(parsed.status).to.equal('success');
    expect(parsed.filesChanged).to.deep.equal(['app.ts']);
    expect(parsed.confidence).to.equal(0.95);
  });

  it('throws MalformedResponseError for non-JSON output', () => {
    expect(() => parser.parseResponse('Totally unparseable prose response')).to.throw(
      MalformedResponseError
    );
  });

  it('validates unified diff structure and rejects broken hunks', () => {
    const valid = parser.validateDiff(
      '--- a/foo.ts\n+++ b/foo.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;'
    );
    expect(valid.isValid).to.be.true;

    const missingHunk = parser.validateDiff('--- a/foo.ts\n+++ b/foo.ts\n-const a = 1;\n+const a = 2;');
    expect(missingHunk.isValid).to.be.false;
    expect(missingHunk.errors.join(' ')).to.include('hunk headers');
  });

  it('deterministically applies a unified diff including line-offset tolerance', () => {
    const original = [
      'function add(a: number, b: number) {',
      '  const unused = 0;',
      '  if (a == b) {',
      '    return a * 2;',
      '  }',
      '  return a + b;',
      '}',
    ].join('\n');

    const diff = [
      '--- a/math.ts',
      '+++ b/math.ts',
      '@@ -2,4 +2,4 @@',
      '   const unused = 0;',
      '-  if (a == b) {',
      '+  if (a === b) {',
      '     return a * 2;',
      '   }',
    ].join('\n');

    const patched = parser.applyUnifiedDiff(original, diff);
    expect(patched).to.include('if (a === b) {');
    expect(patched).to.not.include('if (a == b) {');
  });

  it('throws ValidationError when hunk context does not match original content', () => {
    const original = 'const z = 100;';
    const mismatchedDiff = '--- a/z.ts\n+++ b/z.ts\n@@ -1,1 +1,1 @@\n-const a = 1;\n+const a = 2;';

    expect(() => parser.applyUnifiedDiff(original, mismatchedDiff)).to.throw(ValidationError);
  });

  it('applies a sanitized diff without disclosing the original secret', () => {
    const original = "const API_SECRET = 'production-secret-value';";
    const diff = [
      '--- a/config.ts',
      '+++ b/config.ts',
      '@@ -1,1 +1,1 @@',
      "-const API_SECRET = '***SECRET_REDACTED***';",
      "+const API_SECRET = process.env.API_SECRET ?? '';",
    ].join('\n');

    expect(parser.applyUnifiedDiff(original, diff)).to.equal(
      "const API_SECRET = process.env.API_SECRET ?? '';"
    );
  });
});
