/**
 * DevFix AI Engine - Intelligent Offline Patch Synthesizer & Interactive Workbench Server
 *
 * Provides:
 * 1. Sample buggy workspace files demonstrating OWASP security, memory leaks,
 *    logic flaws, runtime stack traces, and failing unit tests.
 * 2. SmartDemoLLMProvider: Generates deterministic, validated unified diffs
 *    offline (or bridges to real Ollama / LocalAI / Cloud LLM when available).
 * 3. DevFixWorkbenchServer: Zero-dependency local HTTP workbench UI on Node.js
 *    for scanning code, tracing crashes, querying local vector embeddings,
 *    generating & validating one-click patches, and exporting encrypted task notes.
 */

import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import { BaseLLMProvider, ILLMProvider } from '../providers/LLMProvider';
import { OllamaProvider } from '../providers/OllamaProvider';
import { LocalAIProvider } from '../providers/LocalAIProvider';
import { CloudLLMProvider } from '../providers/CloudProvider';
import { LLMConfig, LLMRequest, LLMResponse, ProviderType, CodeContext } from '../core/types';
import { ASTAnalyzer } from '../analysis/ASTAnalyzer';
import { StackTraceParser } from '../analysis/StackTraceParser';
import { LocalVectorIndex } from '../embeddings/LocalVectorIndex';
import { LocalValidationService } from '../validation/LocalValidationService';
import { ContextBuilder } from '../context/ContextBuilder';
import { ContextSanitizer } from '../context/ContextSanitizer';
import { ComplexityDetector } from '../agents/ComplexityDetector';
import { AgentOrchestrator } from '../agents/AgentOrchestrator';
import { RootCauseAnalyzer } from '../agents/RootCauseAnalyzer';
import { TaskNotesGenerator } from '../notes/TaskNotes';
import { LocalPrivacyGuard, EnterpriseEncryption } from '../security/LocalPrivacyGuard';
import { ResponseParser } from '../response/ResponseParser';

export interface SampleBuggyFile {
  filePath: string;
  title: string;
  description: string;
  content: string;
  sampleStackTrace?: string;
}

export const SAMPLE_BUGGY_FILES: SampleBuggyFile[] = [
  {
    filePath: 'samples/auth-service.ts',
    title: 'Auth Service (OWASP SQLi + Hardcoded Secret + Weak Random + Timer Leak)',
    description: 'Contains OWASP A03 SQL Injection, A02 hardcoded credential, insecure Math.random() token, and uncleaned setInterval.',
    content: [
      "import * as crypto from 'crypto';",
      '',
      "const JWT_SECRET = 'super_secret_hardcoded_key_12345';",
      '',
      'export class AuthService {',
      '  private activeSessions = new Map<string, number>();',
      '',
      '  constructor(private readonly db: { query: (sql: string, params?: unknown[]) => Promise<unknown[]> }) {',
      '    setInterval(() => {',
      '      this.pruneExpiredSessions();',
      '    }, 60000);',
      '  }',
      '',
      '  async authenticateUser(email: string): Promise<unknown[]> {',
      '    const rows = await this.db.query(`SELECT id, role FROM users WHERE email = \'${email}\'`);',
      '    return rows;',
      '  }',
      '',
      '  generateSessionToken(): string {',
      '    const token = Math.random().toString(36).substring(2);',
      '    return token;',
      '  }',
      '',
      '  private pruneExpiredSessions(): void {',
      '    const now = Date.now();',
      '    for (const [id, exp] of this.activeSessions.entries()) {',
      '      if (exp < now) this.activeSessions.delete(id);',
      '    }',
      '  }',
      '}',
    ].join('\n'),
  },
  {
    filePath: 'samples/order-calculator.ts',
    title: 'Order Calculator (NaN Comparison + Loose Equality + Null Dereference Crash)',
    description: 'Causes TypeError runtime crash and silent logic bugs with NaN === NaN and == coercion.',
    content: [
      'export interface OrderItem {',
      '  sku: string;',
      '  price: number;',
      '  quantity: number;',
      '}',
      '',
      'export interface OrderPayload {',
      '  id: string;',
      '  items: OrderItem[];',
      '  discountCode?: string;',
      '}',
      '',
      'export function calculateOrderTotal(order: OrderPayload | null, taxRate: number): number {',
      '  let subtotal = 0;',
      '  for (const item of order.items) {',
      '    if (item.price === NaN || item.quantity == 0) {',
      '      continue;',
      '    }',
      '    subtotal += item.price * item.quantity;',
      '  }',
      '  return Number((subtotal * (1 + taxRate)).toFixed(2));',
      '}',
    ].join('\n'),
    sampleStackTrace: [
      'TypeError: Cannot read properties of null (reading \'items\')',
      '    at calculateOrderTotal (samples/order-calculator.ts:15:27)',
      '    at checkoutHandler (src/routes/checkout.ts:44:19)',
      '    at processTicksAndRejections (node:internal/process/task_queues:95:5)',
    ].join('\n'),
  },
  {
    filePath: 'samples/file-viewer.ts',
    title: 'File Viewer (Path Traversal + Eval + XSS + Empty Catch)',
    description: 'Exhibits OWASP A01 Path Traversal, A03 eval(), DOM XSS via innerHTML, and silent catch block.',
    content: [
      "import * as fs from 'fs';",
      "import * as path from 'path';",
      '',
      'export function loadUserReport(req: { query: { name: string } }): string {',
      '  const targetPath = path.join("/var/reports", req.query.name);',
      '  try {',
      '    const raw = fs.readFileSync(targetPath, "utf8");',
      '    return raw;',
      '  } catch (err) {}',
      '  return "";',
      '}',
      '',
      'export function renderBanner(container: { innerHTML: string }, title: string): void {',
      '  container.innerHTML = `<h1>${title}</h1>`;',
      '}',
      '',
      'export function parseDynamicFilter(expr: string): unknown {',
      '  return eval(`(${expr})`);',
      '}',
    ].join('\n'),
  },
];

/**
 * Offline-capable LLM provider that synthesizes genuine, context-aware unified diffs
 * from detected diagnostics & source patterns for deterministic demos and fallback.
 */
export class SmartDemoLLMProvider extends BaseLLMProvider {
  public readonly providerName = 'devfix-offline-synthesizer';
  public readonly providerType: ProviderType = 'mock';

  constructor(config: LLMConfig = { model: 'devfix-local-synthesizer-v1', temperature: 0.1 }) {
    super(config);
  }

  public async isAvailable(): Promise<boolean> {
    return true;
  }

  protected async executeChat(
    request: LLMRequest,
    effectiveConfig: LLMConfig,
    _signal: AbortSignal
  ): Promise<LLMResponse> {
    const userPrompt = [...request.messages].reverse().find((m) => m.role === 'user')?.content ?? '';

    // Check if this is a Root-Cause Analysis request
    if (request.messages[0]?.content.includes('"suggestedApproach"')) {
      return {
        content: JSON.stringify(this.synthesizeRootCause(userPrompt)),
        model: effectiveConfig.model,
        provider: this.providerName,
        usage: { promptTokens: 180, completionTokens: 140, totalTokens: 320 },
        finishReason: 'stop',
        durationMs: 18,
      };
    }

    const synthesized = this.synthesizeFixFromPrompt(userPrompt);
    return {
      content: JSON.stringify(synthesized),
      model: effectiveConfig.model,
      provider: this.providerName,
      usage: { promptTokens: 240, completionTokens: 190, totalTokens: 430 },
      finishReason: 'stop',
      durationMs: 24,
    };
  }

  private synthesizeRootCause(prompt: string): Record<string, unknown> {
    const isNull = /Cannot read propert|undefined|null/i.test(prompt);
    const isSql = /SQL|query|injection/i.test(prompt);
    const isType = /TS\d+|Type '.*' is not assignable/i.test(prompt);

    return {
      rootCause: isNull
        ? 'Missing null/undefined guard before accessing nested object property.'
        : isSql
          ? 'Unsanitized user input interpolated directly into SQL query string.'
          : isType
            ? 'Static type mismatch between expected interface contract and supplied argument.'
            : 'Unhandled edge-case or state invariant violation at the primary stack frame.',
      category: isSql ? 'security' : isType ? 'type' : 'runtime',
      severity: 'high',
      explanation: isNull
        ? 'The execution failed because the receiver value was null or undefined at runtime before property access. Adding an early guard prevents the crash.'
        : 'The failing line processes unvalidated input or incompatible state. Adding explicit validation resolves the root cause safely.',
      suggestedApproach: isNull
        ? 'Add an early null check (if (!order) return 0;) or optional chaining with a safe default.'
        : 'Validate inputs at the function boundary and apply minimal defensive checks.',
      relatedPatterns: ['Null-safety boundary checks', 'Input validation', 'Fail-fast error handling'],
    };
  }

  private synthesizeFixFromPrompt(prompt: string): Record<string, unknown> {
    const fileMatch = prompt.match(/## Target File:\s*([^\n\r]+)/);
    const filePath = (fileMatch?.[1] ?? 'file.ts').trim();
    const codeMatch = prompt.match(/<UNTRUSTED_SOURCE_CODE>[\s\S]*?-->\n([\s\S]*?)\n<\/UNTRUSTED_SOURCE_CODE>/);
    const source = codeMatch?.[1] ?? '';

    const lines = source.split('\n');
    const fixedLines = [...lines];
    const reasons: string[] = [];

    for (let i = 0; i < fixedLines.length; i++) {
      let line = fixedLines[i];

      // 1. Fix NaN === NaN -> Number.isNaN(...)
      if (/([A-Za-z_$\w.]+)\s*===\s*NaN\b/.test(line)) {
        line = line.replace(/([A-Za-z_$\w.]+)\s*===\s*NaN\b/g, 'Number.isNaN($1)');
        reasons.push('replaced direct NaN equality with Number.isNaN()');
      }

      // 2. Fix loose equality == -> ===
      if (/([^!=])==([^=])/.test(line) && !/==\s*null\b/.test(line)) {
        line = line.replace(/([^!=])==([^=])/g, '$1===$2');
        reasons.push('upgraded loose == comparison to strict ===');
      }

      // 3. Fix Math.random() token generation -> crypto.randomUUID()
      if (/Math\.random\s*\(\)/.test(line) && /(token|secret|id|session)/i.test(line)) {
        line = line.replace(/Math\.random\(\)\.toString\(36\)\.substring\(2\)/, 'crypto.randomUUID()');
        if (line === fixedLines[i]) {
          line = line.replace(/Math\.random\(\)/, 'crypto.randomInt(0, Number.MAX_SAFE_INTEGER)');
        }
        reasons.push('replaced insecure Math.random() with cryptographically secure crypto.randomUUID()');
      }

      // 4. Fix SQL interpolation in db.query
      const sqlMatch = line.match(/(\s*)(.+?\.)query\(`([^`]*?)\$\{([^}]+)\}([^`]*?)`\)/);
      if (sqlMatch) {
        const indent = sqlMatch[1];
        const prefix = sqlMatch[2];
        const before = sqlMatch[3].replace(/['"]$/, '');
        const varName = sqlMatch[4].trim();
        const after = sqlMatch[5].replace(/^['"]/, '');
        line = `${indent}${prefix}query(\`${before}?${after}\`, [${varName}])`;
        reasons.push('converted interpolated SQL string into parameterized query');
      }

      // 5. Fix hardcoded secret
      if (/(?:JWT_SECRET|password|secret|apiKey|api_key)\s*[:=]\s*['"][^'"]{8,}['"]/i.test(line) && !/process\.env/.test(line)) {
        line = line.replace(/(['"][^'"]{8,}['"])/, "process.env.DEVFIX_APP_SECRET ?? ''");
        reasons.push('removed hardcoded secret in favor of environment variable lookup');
      }

      // 6. Fix eval(...) -> JSON.parse(...)
      if (/\beval\s*\(/.test(line)) {
        line = line.replace(/\beval\s*\([^)]+\)/, 'JSON.parse(expr)');
        reasons.push('eliminated unsafe eval() execution in favor of JSON.parse()');
      }

      // 7. Fix innerHTML -> textContent
      if (/\.innerHTML\s*=/.test(line)) {
        line = line.replace(/\.innerHTML\s*=\s*`<h1>\$\{([^}]+)\}<\/h1>`/, '.textContent = $1');
        if (line === fixedLines[i]) {
          line = line.replace(/\.innerHTML\s*=/, '.textContent =');
        }
        reasons.push('replaced unsafe innerHTML sink with textContent to prevent XSS');
      }

      // 8. Fix empty catch block
      if (/catch\s*\(([^)]+)\)\s*\{\s*\}/.test(line)) {
        line = line.replace(/catch\s*\(([^)]+)\)\s*\{\s*\}/, 'catch ($1) { console.error($1); }');
        reasons.push('added error logging inside empty catch block');
      }

      fixedLines[i] = line;
    }

    // 9. Fix null dereference on order.items if mentioned in prompt
    if (/Cannot read properties of null.*items|order\.items/.test(prompt)) {
      const idx = fixedLines.findIndex((l) => /for\s*\(.*order\.items/.test(l));
      if (idx !== -1 && !fixedLines.some((l) => /if\s*\(\s*!order\s*\)/.test(l))) {
        fixedLines.splice(idx, 0, '  if (!order || !Array.isArray(order.items)) { return 0; }');
        reasons.push('added null/array guard for order before iterating order.items');
      }
    }

    // 10. Fix an interval that has no lifecycle cleanup.
    const timerIdx = fixedLines.findIndex((l) => /\bsetInterval\s*\(/.test(l));
    if (timerIdx !== -1 && !fixedLines.some((l) => /\bclearInterval\s*\(/.test(l))) {
      fixedLines[timerIdx] = fixedLines[timerIdx].replace(
        /^(\s*)setInterval\s*\(/,
        '$1this.cleanupTimer = setInterval('
      );

      const classIdx = fixedLines.findIndex((l) => /\bclass\s+\w+/.test(l));
      if (classIdx !== -1 && !fixedLines.some((l) => /\bcleanupTimer\b/.test(l))) {
        fixedLines.splice(classIdx + 1, 0, '  private cleanupTimer: ReturnType<typeof setInterval>;');
      }

      const constructorIdx = fixedLines.findIndex((l) => /\bconstructor\s*\(/.test(l));
      if (constructorIdx !== -1) {
        let depth = 0;
        let constructorEnd = -1;
        for (let i = constructorIdx; i < fixedLines.length; i++) {
          depth += (fixedLines[i].match(/{/g) ?? []).length;
          depth -= (fixedLines[i].match(/}/g) ?? []).length;
          if (i > constructorIdx && depth === 0) {
            constructorEnd = i;
            break;
          }
        }
        if (constructorEnd !== -1) {
          fixedLines.splice(
            constructorEnd + 1,
            0,
            '',
            '  public dispose(): void {',
            '    clearInterval(this.cleanupTimer);',
            '  }'
          );
          reasons.push('stored the interval handle and added a dispose cleanup method');
        }
      }
    }

    // 11. Fix path traversal on path.join("/var/reports", req.query.name)
    const pathIdx = fixedLines.findIndex((l) => /path\.join\([^,]+,\s*req\.query\./.test(l));
    if (pathIdx !== -1) {
      fixedLines[pathIdx] = fixedLines[pathIdx].replace(
        /path\.join\(([^,]+),\s*(req\.query\.[A-Za-z_]\w*)\)/,
        'path.resolve($1, path.basename($2))'
      );
      reasons.push('sanitized user-supplied filename with path.basename() to prevent path traversal');
    }

    const diff = this.buildUnifiedDiff(filePath, lines, fixedLines);

    if (!diff) {
      return {
        status: 'cannot_fix',
        explanation: 'No deterministic automated transformation matched this snippet; configure Ollama or a Cloud LLM key for open-ended reasoning fixes.',
        rootCause: 'Requires semantic LLM reasoning beyond local rule synthesizer.',
        diff: '',
        filesChanged: [],
        confidence: 0.4,
      };
    }

    return {
      status: 'success',
      explanation: `Automated DevFix patch: ${Array.from(new Set(reasons)).join('; ')}.`,
      rootCause: `Detected ${reasons.length} issue(s) across static AST/security rules and runtime trace.`,
      diff,
      filesChanged: [filePath],
      confidence: 0.94,
    };
  }

  private buildUnifiedDiff(filePath: string, oldLines: string[], newLines: string[]): string {
    // Handle line additions/modifications cleanly into a single unified diff hunk
    const hasChanges =
      oldLines.length !== newLines.length ||
      oldLines.some((l, idx) => l !== newLines[idx]);

    if (!hasChanges) return '';

    // Find first and last changed region
    let firstDiff = 0;
    while (
      firstDiff < oldLines.length &&
      firstDiff < newLines.length &&
      oldLines[firstDiff] === newLines[firstDiff]
    ) {
      firstDiff++;
    }

    let oldEnd = oldLines.length - 1;
    let newEnd = newLines.length - 1;
    while (
      oldEnd >= firstDiff &&
      newEnd >= firstDiff &&
      oldLines[oldEnd] === newLines[newEnd]
    ) {
      oldEnd--;
      newEnd--;
    }

    const contextBefore = Math.max(0, firstDiff - 2);
    const oldContextAfter = Math.min(oldLines.length - 1, oldEnd + 2);
    const newContextAfter = Math.min(newLines.length - 1, newEnd + 2);

    const hunkLines: string[] = [];
    for (let i = contextBefore; i < firstDiff; i++) {
      hunkLines.push(` ${oldLines[i]}`);
    }
    for (let i = firstDiff; i <= oldEnd; i++) {
      hunkLines.push(`-${oldLines[i]}`);
    }
    for (let i = firstDiff; i <= newEnd; i++) {
      hunkLines.push(`+${newLines[i]}`);
    }
    for (let i = oldEnd + 1; i <= oldContextAfter; i++) {
      hunkLines.push(` ${oldLines[i]}`);
    }

    const oldCount = oldContextAfter - contextBefore + 1;
    const newCount = newContextAfter - contextBefore + 1;

    return [
      `--- a/${filePath}`,
      `+++ b/${filePath}`,
      `@@ -${contextBefore + 1},${oldCount} +${contextBefore + 1},${newCount} @@`,
      ...hunkLines,
    ].join('\n');
  }
}

export interface WorkbenchServerOptions {
  port?: number;
  host?: string;
  workspaceRoot?: string;
  privacyMode?: boolean;
}

export class DevFixWorkbenchServer {
  private readonly port: number;
  private readonly host: string;
  private readonly workspaceRoot: string;
  private readonly privacyGuard: LocalPrivacyGuard;
  private readonly astAnalyzer: ASTAnalyzer;
  private readonly stackTraceParser: StackTraceParser;
  private readonly vectorIndex: LocalVectorIndex;
  private readonly complexityDetector: ComplexityDetector;
  private readonly taskNotesGenerator: TaskNotesGenerator;
  private readonly responseParser: ResponseParser;
  private server: http.Server | null = null;
  private indexedOnBoot = false;

  constructor(options: WorkbenchServerOptions = {}) {
    this.port = options.port ?? 4848;
    this.host = options.host ?? '127.0.0.1';
    this.workspaceRoot = options.workspaceRoot ?? process.cwd();
    this.privacyGuard = new LocalPrivacyGuard({ privacyMode: options.privacyMode ?? true });
    this.astAnalyzer = new ASTAnalyzer();
    this.stackTraceParser = new StackTraceParser();
    this.vectorIndex = new LocalVectorIndex();
    this.complexityDetector = new ComplexityDetector();
    this.taskNotesGenerator = new TaskNotesGenerator();
    this.responseParser = new ResponseParser();
  }

  public async ensureIndexed(): Promise<{ filesIndexed: number; chunksIndexed: number }> {
    if (this.indexedOnBoot) {
      const stats = this.vectorIndex.getStats();
      return { filesIndexed: stats.totalFiles, chunksIndexed: stats.totalChunks };
    }

    let totalFiles = 0;
    let totalChunks = 0;

    // Index built-in samples
    const sampleRes = await this.vectorIndex.indexFiles(
      SAMPLE_BUGGY_FILES.map((s) => ({ filePath: s.filePath, content: s.content }))
    );
    totalFiles += sampleRes.filesIndexed;
    totalChunks += sampleRes.chunksIndexed;

    // Index workspace src directory if present
    const srcDir = path.join(this.workspaceRoot, 'src');
    if (fs.existsSync(srcDir)) {
      const wsRes = await this.vectorIndex.indexDirectory(srcDir);
      totalFiles += wsRes.filesIndexed;
      totalChunks += wsRes.chunksIndexed;
    }

    this.indexedOnBoot = true;
    return { filesIndexed: totalFiles, chunksIndexed: totalChunks };
  }

  public async start(): Promise<{ url: string; port: number }> {
    await this.ensureIndexed();

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    return new Promise((resolve, reject) => {
      this.server!.on('error', reject);
      this.server!.listen(this.port, this.host, () => {
        const address = this.server!.address();
        const actualPort = typeof address === 'object' && address ? address.port : this.port;
        resolve({
          url: `http://${this.host}:${actualPort}`,
          port: actualPort,
        });
      });
    });
  }

  public async stop(): Promise<void> {
    if (!this.server) return;
    return new Promise((resolve, reject) => {
      this.server!.close((err) => {
        if (err) reject(err);
        else {
          this.server = null;
          resolve();
        }
      });
    });
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const method = req.method ?? 'GET';
    const urlPath = (req.url ?? '/').split('?')[0];

    try {
      if (method === 'GET' && urlPath === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(this.renderWorkbenchHTML());
        return;
      }

      if (method === 'GET' && urlPath === '/api/health') {
        const stats = this.vectorIndex.getStats();
        this.sendJSON(res, 200, {
          status: 'ok',
          privacyMode: this.privacyGuard.isPrivacyModeEnabled(),
          vectorIndex: stats,
          samples: SAMPLE_BUGGY_FILES.map((s) => ({
            filePath: s.filePath,
            title: s.title,
            description: s.description,
          })),
        });
        return;
      }

      if (method === 'GET' && urlPath === '/api/samples') {
        this.sendJSON(res, 200, { samples: SAMPLE_BUGGY_FILES });
        return;
      }

      if (method === 'POST' && urlPath === '/api/scan') {
        const body = await this.readJSONBody<{ filePath?: string; content?: string }>(req);
        const filePath = body.filePath ?? 'untitled.ts';
        const content = body.content ?? '';
        const report = this.astAnalyzer.scanCode(filePath, content);
        this.sendJSON(res, 200, report);
        return;
      }

      if (method === 'POST' && urlPath === '/api/trace') {
        const body = await this.readJSONBody<{
          errorLog?: string;
          filePath?: string;
          fileContent?: string;
        }>(req);
        const errorLog = body.errorLog ?? '';
        const parsed = this.stackTraceParser.parse(errorLog);
        const provider = await this.selectProvider('synthesizer');
        const analyzer = new RootCauseAnalyzer(provider, { vectorIndex: this.vectorIndex });
        const report = await analyzer.analyze({
          errorLog,
          filePath: body.filePath,
          fileContent: body.fileContent,
        });
        this.sendJSON(res, 200, { parsed, report });
        return;
      }

      if (method === 'POST' && urlPath === '/api/index/query') {
        const body = await this.readJSONBody<{ query?: string; topK?: number }>(req);
        await this.ensureIndexed();
        const chunks = await this.vectorIndex.queryContext(body.query ?? '', {
          topK: body.topK ?? 5,
          minSimilarity: 0.05,
        });
        this.sendJSON(res, 200, {
          stats: this.vectorIndex.getStats(),
          chunks,
        });
        return;
      }

      if (method === 'POST' && urlPath === '/api/fix') {
        const body = await this.readJSONBody<{
          filePath?: string;
          content?: string;
          stackTrace?: string;
          userRequest?: string;
          mode?: 'auto' | 'instant' | 'smart' | 'deep';
          providerChoice?: 'synthesizer' | 'ollama' | 'localai' | 'cloud';
          model?: string;
          apiKey?: string;
          privacyMode?: boolean;
          encryptNote?: boolean;
          passphrase?: string;
        }>(req);

        if (typeof body.privacyMode === 'boolean') {
          this.privacyGuard.setPrivacyMode(body.privacyMode);
        }

        const filePath = body.filePath ?? 'untitled.ts';
        const content = body.content ?? '';
        const scan = this.astAnalyzer.scanCode(filePath, content);

        const contextBuilder = new ContextBuilder(new ContextSanitizer());
        let codeContext: CodeContext = contextBuilder.buildContext({
          filePath,
          fileContent: content,
          diagnostics: scan.diagnostics,
          stackTrace: body.stackTrace,
        });
        codeContext = contextBuilder.enrichWithAST(codeContext, scan.astSummary);
        codeContext = await contextBuilder.enrichWithVectorContext(
          codeContext,
          this.vectorIndex,
          `${filePath} ${scan.diagnostics.map((d) => d.message).join(' ')}`
        );

        const provider = await this.selectProvider(
          body.providerChoice ?? 'synthesizer',
          body.model,
          body.apiKey
        );

        const validationService = new LocalValidationService({ [filePath]: content });
        const orchestrator = new AgentOrchestrator(provider, {
          forceMode: body.mode && body.mode !== 'auto' ? body.mode : undefined,
          enableValidation: true,
          validationService,
          maxRetries: 2,
        });

        const orchResult = await orchestrator.run(
          codeContext,
          body.userRequest || 'Fix all detected syntax, security, memory, and logic issues.'
        );

        let patchedContent: string | null = null;
        if (orchResult.executionResult.patchResult.diff) {
          try {
            patchedContent = this.responseParser.applyUnifiedDiff(
              content,
              orchResult.executionResult.patchResult.diff
            );
          } catch {
            patchedContent = null;
          }
        }

        const note = this.taskNotesGenerator.createNote({
          userRequest: body.userRequest || 'Automated bug & security fix',
          context: codeContext,
          patchResult: orchResult.executionResult.patchResult,
          complexityAssessment: orchResult.complexityAssessment,
          executionDurationMs: orchResult.executionResult.executionTimeMs,
        });

        let encryptedNote: unknown = undefined;
        if (body.encryptNote && body.passphrase && body.passphrase.length >= 8) {
          encryptedNote = EnterpriseEncryption.encrypt(
            this.taskNotesGenerator.formatAsJSON(note),
            body.passphrase
          );
        }

        this.sendJSON(res, 200, {
          scan,
          complexity: orchResult.complexityAssessment,
          modeUsed: orchResult.executionResult.mode,
          patchResult: orchResult.executionResult.patchResult,
          patchedContent,
          taskNote: note,
          taskNoteMarkdown: this.taskNotesGenerator.formatAsMarkdown(note),
          encryptedNote,
        });
        return;
      }

      if (method === 'POST' && urlPath === '/api/privacy') {
        const body = await this.readJSONBody<{ privacyMode: boolean }>(req);
        this.privacyGuard.setPrivacyMode(!!body.privacyMode);
        this.sendJSON(res, 200, {
          privacyMode: this.privacyGuard.isPrivacyModeEnabled(),
          blockedAttempts: this.privacyGuard.getBlockedAttempts(),
        });
        return;
      }

      this.sendJSON(res, 404, { error: 'Not Found' });
    } catch (err) {
      this.sendJSON(res, 400, {
        error: err instanceof Error ? err.message : String(err),
        code: (err as { code?: string }).code ?? 'WORKBENCH_ERROR',
      });
    }
  }

  private async selectProvider(
    choice: 'synthesizer' | 'ollama' | 'localai' | 'cloud',
    model?: string,
    apiKey?: string
  ): Promise<ILLMProvider> {
    if (choice === 'ollama') {
      this.privacyGuard.assertAllowedProvider('ollama');
      return new OllamaProvider({
        model: model || 'qwen2.5-coder:7b',
        privacyGuard: this.privacyGuard,
      });
    }
    if (choice === 'localai') {
      this.privacyGuard.assertAllowedProvider('localai');
      return new LocalAIProvider({
        model: model || 'gpt-4',
        privacyGuard: this.privacyGuard,
      });
    }
    if (choice === 'cloud') {
      this.privacyGuard.assertAllowedProvider('cloud');
      return new CloudLLMProvider({
        model: model || 'gpt-4o',
        apiKey: apiKey || process.env.OPENAI_API_KEY,
        privacyGuard: this.privacyGuard,
      });
    }
    return new SmartDemoLLMProvider({ model: model || 'devfix-local-synthesizer-v1' });
  }

  private sendJSON(res: http.ServerResponse, status: number, payload: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  }

  private async readJSONBody<T>(req: http.IncomingMessage): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        try {
          const raw = Buffer.concat(chunks).toString('utf8').trim();
          resolve((raw ? JSON.parse(raw) : {}) as T);
        } catch (err) {
          reject(err);
        }
      });
      req.on('error', reject);
    });
  }

  private renderWorkbenchHTML(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>DevFix AI — Autonomous Debugging Workbench</title>
<style>
  :root {
    --bg: #0b1020; --panel: #131a2e; --panel-2: #19223c; --border: #283457;
    --text: #e6ecf7; --muted: #93a3c7; --accent: #38bdf8; --green: #22c55e;
    --red: #f87171; --amber: #fbbf24; --purple: #a78bfa;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: 'Segoe UI', system-ui, -apple-system, sans-serif; background: var(--bg); color: var(--text); }
  header {
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
    flex-wrap: wrap; padding: 14px 24px; background: var(--panel); border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 12px; min-width: 0; }
  .logo { width: 34px; height: 34px; border-radius: 8px; background: linear-gradient(135deg, #38bdf8, #818cf8); display: grid; place-items: center; font-weight: 800; color: #061224; }
  .brand h1 { font-size: 16px; margin: 0; }
  .brand p { font-size: 12px; margin: 0; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .controls { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; margin-left: auto; }
  select, input, button, textarea {
    background: var(--panel-2); color: var(--text); border: 1px solid var(--border);
    border-radius: 6px; padding: 7px 11px; font-size: 13px;
  }
  button { cursor: pointer; font-weight: 600; transition: all .15s; }
  button.primary { background: linear-gradient(135deg, #0284c7, #4f46e5); border-color: transparent; }
  button.primary:hover { filter: brightness(1.12); }
  button.success { background: #15803d; border-color: transparent; }
  .badge { font-size: 11px; padding: 3px 8px; border-radius: 999px; font-weight: 600; }
  .badge.privacy-on { background: rgba(34,197,94,.15); color: var(--green); border: 1px solid rgba(34,197,94,.4); }
  .badge.privacy-off { background: rgba(251,191,36,.15); color: var(--amber); border: 1px solid rgba(251,191,36,.4); }
  .grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 16px; padding: 16px 24px; min-height: calc(100vh - 66px); }
  .grid > div { min-width: 0; }
  .card { background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .card h2 { font-size: 13px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); margin: 0; display: flex; justify-content: space-between; align-items: center; }
  textarea.code { width: 100%; min-height: 290px; font-family: 'Cascadia Code', Consolas, monospace; font-size: 12.5px; line-height: 1.5; resize: vertical; }
  textarea.trace { width: 100%; min-height: 92px; font-family: 'Cascadia Code', Consolas, monospace; font-size: 12px; }
  .issue-list { display: flex; flex-direction: column; gap: 8px; max-height: 240px; overflow: auto; }
  .issue { padding: 9px 11px; border-radius: 7px; background: var(--panel-2); border-left: 3px solid var(--amber); font-size: 12.5px; }
  .issue.error { border-left-color: var(--red); }
  .issue .meta { font-size: 11px; color: var(--muted); margin-bottom: 3px; display: flex; gap: 8px; flex-wrap: wrap; }
  pre.diff { background: #070b16; border: 1px solid var(--border); border-radius: 7px; padding: 11px; font-family: 'Cascadia Code', Consolas, monospace; font-size: 12px; overflow: auto; max-height: 250px; margin: 0; white-space: pre; }
  .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
  .tab { background: transparent; border: 1px solid transparent; padding: 5px 10px; font-size: 12px; color: var(--muted); }
  .tab.active { background: var(--panel-2); border-color: var(--border); color: var(--text); }
  .hidden { display: none !important; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .stat { font-size: 12px; color: var(--accent); }
  @media (max-width: 1050px) {
    header { align-items: flex-start; }
    .controls { margin-left: 0; width: 100%; }
    .grid { grid-template-columns: 1fr; }
  }
  @media (max-width: 640px) {
    header, .grid { padding-left: 12px; padding-right: 12px; }
    .card h2 { align-items: flex-start; flex-direction: column; gap: 8px; }
    .brand p { white-space: normal; }
  }
</style>
</head>
<body>
<header>
  <div class="brand">
    <div class="logo">DF</div>
    <div>
      <h1>DevFix AI Workbench</h1>
      <p>Autonomous AST Bug Scanner • Stack Trace Diagnostics • Vector Context • One-Click Verified Patches</p>
    </div>
  </div>
  <div class="controls">
    <span id="privacyBadge" class="badge privacy-on">Local Privacy Mode: ON</span>
    <button onclick="togglePrivacy()">Toggle Privacy</button>
    <select id="providerSelect">
      <option value="synthesizer">Local Synthesizer (Instant Offline)</option>
      <option value="ollama">Ollama (localhost:11434)</option>
      <option value="localai">LocalAI (localhost:8080)</option>
      <option value="cloud">Cloud LLM (OpenAI Compatible)</option>
    </select>
    <select id="modeSelect">
      <option value="auto">Agent: Auto (Complexity Detector)</option>
      <option value="instant">Instant Mode (&lt;8s)</option>
      <option value="smart">Smart Mode (Vector Context)</option>
      <option value="deep">Deep Mode (Multi-Step)</option>
    </select>
  </div>
</header>

<div class="grid">
  <div style="display:flex; flex-direction:column; gap:16px;">
    <div class="card">
      <h2>
        <span>Source Editor</span>
        <span class="row">
          <select id="sampleSelect" onchange="loadSample()"></select>
          <button onclick="runScan()">Scan Code</button>
          <button class="primary" onclick="runFix()">One-Click AI Fix</button>
        </span>
      </h2>
      <input id="filePathInput" value="samples/auth-service.ts" placeholder="File path" />
      <textarea id="codeEditor" class="code" spellcheck="false"></textarea>
    </div>

    <div class="card">
      <h2>
        <span>Stack Trace / Terminal Log Analyzer</span>
        <button onclick="analyzeTrace()">Trace Root Cause</button>
      </h2>
      <textarea id="traceInput" class="trace" placeholder="Paste crash stack trace, tsc error, or test failure output..."></textarea>
      <div id="traceResult" style="font-size:12.5px; color:var(--muted);"></div>
    </div>
  </div>

  <div style="display:flex; flex-direction:column; gap:16px;">
    <div class="card">
      <h2>
        <span>Real-Time In-IDE Diagnostics</span>
        <span id="scanStats" class="stat">Ready</span>
      </h2>
      <div id="issueList" class="issue-list"></div>
    </div>

    <div class="card" style="flex:1;">
      <div class="tabs">
        <button class="tab active" onclick="switchTab('patch', this)">Verified Patch Diff</button>
        <button class="tab" onclick="switchTab('vector', this)">Vector Context</button>
        <button class="tab" onclick="switchTab('notes', this)">Task Notes</button>
      </div>

      <div id="tab-patch" style="display:flex; flex-direction:column; gap:8px;">
        <div id="patchMeta" style="font-size:12.5px; color:var(--muted);">Click "One-Click AI Fix" to generate &amp; validate a patch.</div>
        <pre id="diffPreview" class="diff">// Patch unified diff will appear here</pre>
        <div class="row">
          <button id="applyBtn" class="success" onclick="applyPatchedCode()" disabled>Apply Patch to Editor</button>
          <span id="validationBadge" class="badge hidden"></span>
        </div>
      </div>

      <div id="tab-vector" class="hidden" style="display:flex; flex-direction:column; gap:8px;">
        <div class="row">
          <input id="vectorQuery" style="flex:1;" placeholder="Query local repository embeddings..." value="authenticateUser SQL query session" />
          <button onclick="queryVector()">Search Index</button>
        </div>
        <div id="vectorResults" class="issue-list"></div>
      </div>

      <div id="tab-notes" class="hidden" style="display:flex; flex-direction:column; gap:8px;">
        <pre id="notesPreview" class="diff">Run a fix to generate structured Task Notes.</pre>
      </div>
    </div>
  </div>
</div>

<script>
let samples = [];
let latestPatchedContent = null;
let privacyMode = true;

async function init() {
  const res = await fetch('/api/samples');
  const data = await res.json();
  samples = data.samples || [];
  const sel = document.getElementById('sampleSelect');
  sel.innerHTML = samples.map((s, idx) => '<option value="' + idx + '">' + s.title + '</option>').join('');
  if (samples.length) loadSample();
  queryVector();
}

function loadSample() {
  const idx = Number(document.getElementById('sampleSelect').value || 0);
  const sample = samples[idx];
  if (!sample) return;
  document.getElementById('filePathInput').value = sample.filePath;
  document.getElementById('codeEditor').value = sample.content;
  document.getElementById('traceInput').value = sample.sampleStackTrace || '';
  runScan();
}

async function runScan() {
  const filePath = document.getElementById('filePathInput').value;
  const content = document.getElementById('codeEditor').value;
  const res = await fetch('/api/scan', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ filePath, content })
  });
  const report = await res.json();
  document.getElementById('scanStats').textContent = report.issues.length + ' issue(s) • ' + report.scanDurationMs + 'ms';
  const list = document.getElementById('issueList');
  if (!report.issues.length) {
    list.innerHTML = '<div class="issue" style="border-left-color:var(--green)">No bugs or security vulnerabilities detected.</div>';
    return;
  }
  list.innerHTML = report.issues.map(i => {
    const d = i.diagnostic;
    const cls = d.severity === 'error' ? 'issue error' : 'issue';
    return '<div class="' + cls + '">' +
      '<div class="meta"><strong>' + i.ruleId + '</strong><span>[' + i.category + ']</span><span>Line ' + (d.range.start.line + 1) + '</span>' + (i.owaspTag ? '<span style="color:var(--red)">' + i.owaspTag + '</span>' : '') + '</div>' +
      '<div>' + escapeHtml(d.message) + '</div>' +
      (i.suggestion ? '<div style="color:var(--accent);margin-top:4px;">Fix: ' + escapeHtml(i.suggestion) + '</div>' : '') +
    '</div>';
  }).join('');
}

async function runFix() {
  const filePath = document.getElementById('filePathInput').value;
  const content = document.getElementById('codeEditor').value;
  const stackTrace = document.getElementById('traceInput').value.trim() || undefined;
  const mode = document.getElementById('modeSelect').value;
  const providerChoice = document.getElementById('providerSelect').value;
  document.getElementById('patchMeta').textContent = 'Running DevFix AI Agent + Validation Loop...';
  const res = await fetch('/api/fix', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ filePath, content, stackTrace, mode, providerChoice, privacyMode })
  });
  const data = await res.json();
  if (data.error) {
    document.getElementById('patchMeta').innerHTML = '<span style="color:var(--red)">' + escapeHtml(data.error) + '</span>';
    return;
  }
  const p = data.patchResult;
  latestPatchedContent = data.patchedContent;
  document.getElementById('applyBtn').disabled = !latestPatchedContent;
  document.getElementById('patchMeta').innerHTML =
    '<strong>Mode:</strong> ' + data.modeUsed.toUpperCase() + ' (complexity score ' + data.complexity.score + ') • ' +
    '<strong>Validated:</strong> ' + (p.isValidated ? 'YES' : 'NO') + ' • ' +
    '<strong>Retries:</strong> ' + p.retryCount + '<br>' + escapeHtml(p.explanation);
  document.getElementById('diffPreview').textContent = p.diff || '// No diff generated';
  document.getElementById('notesPreview').textContent = data.taskNoteMarkdown || '';
}

function applyPatchedCode() {
  if (!latestPatchedContent) return;
  document.getElementById('codeEditor').value = latestPatchedContent;
  latestPatchedContent = null;
  document.getElementById('applyBtn').disabled = true;
  runScan();
}

async function analyzeTrace() {
  const errorLog = document.getElementById('traceInput').value;
  const filePath = document.getElementById('filePathInput').value;
  const fileContent = document.getElementById('codeEditor').value;
  const res = await fetch('/api/trace', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ errorLog, filePath, fileContent })
  });
  const data = await res.json();
  const r = data.report;
  const loc = r.exactLocation ? r.exactLocation.filePath + ':' + r.exactLocation.line : 'Unknown location';
  document.getElementById('traceResult').innerHTML =
    '<strong style="color:var(--red)">Root Cause (' + escapeHtml(loc) + '):</strong> ' + escapeHtml(r.rootCause) +
    '<br><strong>Approach:</strong> ' + escapeHtml(r.suggestedApproach);
}

async function queryVector() {
  const query = document.getElementById('vectorQuery').value;
  const res = await fetch('/api/index/query', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ query, topK: 4 })
  });
  const data = await res.json();
  document.getElementById('vectorResults').innerHTML = (data.chunks || []).map(c =>
    '<div class="issue"><div class="meta"><strong>' + escapeHtml(c.filePath) + '</strong><span>Lines ' + c.startLine + '-' + c.endLine + '</span><span>Similarity ' + (c.similarity * 100).toFixed(1) + '%</span></div>' +
    '<pre style="margin:4px 0 0;font-size:11px;overflow:auto;">' + escapeHtml(c.content.slice(0, 220)) + '</pre></div>'
  ).join('');
}

async function togglePrivacy() {
  privacyMode = !privacyMode;
  await fetch('/api/privacy', {
    method: 'POST', headers: {'Content-Type':'application/json'},
    body: JSON.stringify({ privacyMode })
  });
  const b = document.getElementById('privacyBadge');
  b.textContent = 'Local Privacy Mode: ' + (privacyMode ? 'ON' : 'OFF');
  b.className = 'badge ' + (privacyMode ? 'privacy-on' : 'privacy-off');
}

function switchTab(name, btn) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
  ['patch','vector','notes'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== name);
  });
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

init();
</script>
</body>
</html>`;
  }
}
