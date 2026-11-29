#!/usr/bin/env node
/**
 * DevFix AI — Autonomous AI-Driven Bug Detection & Debugging VS Code Extension Engine
 *
 * Commands:
 *   demo              Run full end-to-end demonstration of all 5 DevFix AI objectives
 *   scan <path>       Scan a file or directory for bugs, memory leaks & OWASP vulnerabilities
 *   trace <logFile>   Parse a runtime stack trace / test log and diagnose root cause
 *   fix <file>        Generate & validate a unified diff fix for a file (--apply to write)
 *   serve [port]      Start the DevFix AI Local Web Workbench (default: http://127.0.0.1:4848)
 *   help              Show this help message
 */

import * as fs from 'fs';
import * as path from 'path';
import {
  ASTAnalyzer,
  StackTraceParser,
  LocalVectorIndex,
  LocalValidationService,
  ContextBuilder,
  ContextSanitizer,
  AgentOrchestrator,
  RootCauseAnalyzer,
  TaskNotesGenerator,
  LocalPrivacyGuard,
  ResponseParser,
} from '../index';
import {
  DevFixWorkbenchServer,
  SAMPLE_BUGGY_FILES,
  SmartDemoLLMProvider,
} from '../server/DevFixWorkbenchServer';

// ─── ANSI colour helpers (no external deps) ──────────────────────────────────
const C = {
  reset:   '\x1b[0m',
  bold:    '\x1b[1m',
  dim:     '\x1b[2m',
  cyan:    '\x1b[36m',
  green:   '\x1b[32m',
  yellow:  '\x1b[33m',
  red:     '\x1b[31m',
  magenta: '\x1b[35m',
  blue:    '\x1b[34m',
  white:   '\x1b[97m',
  bgBlue:  '\x1b[44m',
  bgGreen: '\x1b[42m',
};

const bold    = (s: string) => `${C.bold}${s}${C.reset}`;
const cyan    = (s: string) => `${C.cyan}${s}${C.reset}`;
const green   = (s: string) => `${C.green}${s}${C.reset}`;
const yellow  = (s: string) => `${C.yellow}${s}${C.reset}`;
const red     = (s: string) => `${C.red}${s}${C.reset}`;
const magenta = (s: string) => `${C.magenta}${s}${C.reset}`;
const dim     = (s: string) => `${C.dim}${s}${C.reset}`;
const blue    = (s: string) => `${C.blue}${s}${C.reset}`;

function printBanner(): void {
  console.log('');
  console.log(cyan('  ██████╗ ███████╗██╗   ██╗███████╗██╗██╗  ██╗'));
  console.log(cyan('  ██╔══██╗██╔════╝██║   ██║██╔════╝██║╚██╗██╔╝'));
  console.log(cyan('  ██║  ██║█████╗  ██║   ██║█████╗  ██║ ╚███╔╝ '));
  console.log(cyan('  ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║ ██╔██╗ '));
  console.log(cyan('  ██████╔╝███████╗ ╚████╔╝ ██║     ██║██╔╝ ██╗'));
  console.log(cyan('  ╚═════╝ ╚══════╝  ╚═══╝  ╚═╝     ╚═╝╚═╝  ╚═╝'));
  console.log('');
  console.log(bold('  DevFix AI') + dim(' — Autonomous Bug Detection & Debugging'));
  console.log(dim('  ─────────────────────────────────────────────'));
  console.log('');
}

function printStep(icon: string, label: string, msg: string): void {
  console.log(`  ${icon}  ${bold(cyan(label))} ${msg}`);
}

function printSubItem(icon: string, msg: string): void {
  console.log(`       ${icon} ${msg}`);
}

function printSectionHeader(title: string): void {
  console.log('');
  console.log(`  ${bold(blue('▶'))} ${bold(white(title))}`);
  console.log(dim('  ' + '─'.repeat(60)));
}

function white(s: string): string { return `${C.white}${s}${C.reset}`; }

function formatSeverity(sev: string): string {
  if (sev === 'error')   return red(`[✖ ERROR]`);
  if (sev === 'warning') return yellow(`[⚠ WARN] `);
  return dim(`[ℹ INFO] `);
}

function spinner(msg: string): () => void {
  const frames = ['⠋','⠙','⠹','⠸','⠼','⠴','⠦','⠧','⠇','⠏'];
  let i = 0;
  const id = setInterval(() => {
    process.stdout.write(`\r  ${cyan(frames[i % frames.length])} ${dim(msg)}`);
    i++;
  }, 80);
  return () => {
    clearInterval(id);
    process.stdout.write('\r' + ' '.repeat(msg.length + 10) + '\r');
  };
}

// ─────────────────────────────────────────────────────────────────────────────

async function runDemo(): Promise<void> {
  printBanner();
  console.log(bold('  Running full end-to-end demo of all 5 DevFix AI objectives…'));
  console.log('');

  // ── Objective 5: Enterprise Privacy & Encryption ──────────────────────────
  printSectionHeader('Objective 5 — Enterprise Privacy & Encryption');
  const privacyGuard = new LocalPrivacyGuard({ privacyMode: true });
  printStep('🔒', 'Privacy Mode:', privacyGuard.isPrivacyModeEnabled() ? green('STRICT LOCAL ONLY') : yellow('CLOUD ALLOWED'));
  try {
    privacyGuard.assertAllowedUrl('https://api.openai.com/v1/chat/completions');
  } catch (err) {
    printSubItem('✔', dim('Outbound guard: ') + red((err as Error).message.split('.')[0] + '.'));
  }

  // ── Objective 4: Deep Repository Context ──────────────────────────────────
  printSectionHeader('Objective 4 — Deep Repository Context (Vector Embeddings)');
  let stopSpin = spinner('Indexing repository files…');
  const vectorIndex = new LocalVectorIndex();
  const indexStats = await vectorIndex.indexFiles(
    SAMPLE_BUGGY_FILES.map((s) => ({ filePath: s.filePath, content: s.content }))
  );
  stopSpin();
  printStep('📚', 'Indexed:', `${green(String(indexStats.filesIndexed))} files  →  ${green(String(indexStats.chunksIndexed))} vector chunks`);
  const related = await vectorIndex.queryContext('SQL query authenticateUser session', { topK: 2 });
  printSubItem('✔', `Top context hit: ${cyan(related[0]?.filePath ?? 'n/a')}  ${dim(`(similarity: ${(related[0]?.similarity * 100).toFixed(1)}%)`)}`);

  // ── Objective 1: Real-Time Bug & Security Scanning ────────────────────────
  printSectionHeader('Objective 1 — Real-Time In-IDE Bug & Security Scanning');
  const analyzer = new ASTAnalyzer();
  const authSample = SAMPLE_BUGGY_FILES[0];
  stopSpin = spinner(`Scanning ${authSample.filePath}…`);
  const scanReport = analyzer.scanCode(authSample.filePath, authSample.content);
  stopSpin();
  printStep('🔍', 'Scanned:', `${cyan(authSample.filePath)}  →  ${red(String(scanReport.issues.length))} issue(s)  ${dim(`(${scanReport.scanDurationMs}ms)`)}`);
  for (const issue of scanReport.issues) {
    const loc = `Line ${issue.diagnostic.range.start.line + 1}`;
    console.log(`       ${formatSeverity(issue.diagnostic.severity)} ${yellow(issue.ruleId)} ${dim(loc)}`);
    console.log(`            ${dim(issue.diagnostic.message)}`);
  }

  // ── Objective 3: Stack Trace Root-Cause Analysis ──────────────────────────
  printSectionHeader('Objective 3 — Stack Trace & Root-Cause Analysis');
  const orderSample = SAMPLE_BUGGY_FILES[1];
  const provider = new SmartDemoLLMProvider();
  const stackParser = new StackTraceParser();
  const parsedTrace = stackParser.parse(orderSample.sampleStackTrace ?? '');
  stopSpin = spinner('Analyzing stack trace…');
  const rootCauseAnalyzer = new RootCauseAnalyzer(provider, { vectorIndex });
  const rcaReport = await rootCauseAnalyzer.analyze({
    errorLog: orderSample.sampleStackTrace ?? '',
    filePath: orderSample.filePath,
    fileContent: orderSample.content,
  });
  stopSpin();
  printStep('🧠', 'Error:', `${red(parsedTrace.errorType)} at ${cyan(rcaReport.exactLocation?.filePath ?? '?')}${dim(':' + String(rcaReport.exactLocation?.line ?? '?'))}`);
  printSubItem('⚑', bold('Root cause: ') + dim(rcaReport.rootCause));
  printSubItem('⚙', bold('Suggested fix: ') + dim(rcaReport.suggestedApproach));

  // ── Objective 2: Automated Patch Fix ──────────────────────────────────────
  printSectionHeader('Objective 2 — One-Click Automated Patch Fix & Self-Correction');
  const orderScan = analyzer.scanCode(orderSample.filePath, orderSample.content);
  const contextBuilder = new ContextBuilder(new ContextSanitizer());
  let codeContext = contextBuilder.buildContext({
    filePath: orderSample.filePath,
    fileContent: orderSample.content,
    diagnostics: orderScan.diagnostics,
    stackTrace: orderSample.sampleStackTrace,
  });
  codeContext = contextBuilder.enrichWithAST(codeContext, orderScan.astSummary);
  codeContext = await contextBuilder.enrichWithVectorContext(codeContext, vectorIndex, 'calculateOrderTotal items');

  const validator = new LocalValidationService({ [orderSample.filePath]: orderSample.content });
  const orchestrator = new AgentOrchestrator(provider, {
    enableValidation: true,
    validationService: validator,
    maxRetries: 2,
  });

  stopSpin = spinner('Generating & validating patch…');
  const result = await orchestrator.run(codeContext, 'Fix null crash and NaN comparison bugs');
  stopSpin();
  const patch = result.executionResult.patchResult;

  printStep('🤖', 'Agent Mode:', `${magenta(result.executionResult.mode.toUpperCase())}  ${dim(`(complexity score: ${result.complexityAssessment.score})`)}`);
  printSubItem(patch.isValidated ? '✔' : '✖',
    `Patch validated: ${patch.isValidated ? green('YES') : red('NO')}   retries: ${patch.retryCount}   time: ${dim(patch.durationMs + 'ms')}`);

  console.log('');
  console.log(dim('  ┌─ Unified Diff ─────────────────────────────────────────────'));
  for (const line of patch.diff.split('\n')) {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      console.log('  ' + green(line));
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      console.log('  ' + red(line));
    } else if (line.startsWith('@@')) {
      console.log('  ' + cyan(line));
    } else {
      console.log('  ' + dim(line));
    }
  }
  console.log(dim('  └────────────────────────────────────────────────────────────'));

  // Apply patch and re-scan
  const responseParser = new ResponseParser();
  const patchedCode = responseParser.applyUnifiedDiff(orderSample.content, patch.diff);
  const postScan = analyzer.scanCode(orderSample.filePath, patchedCode);
  printSubItem('✔', `Post-patch re-scan: ${green(String(postScan.issues.length))} issues remaining`);

  // Task Notes + Encryption
  const notesGen = new TaskNotesGenerator();
  const note = notesGen.createNote({
    userRequest: 'Fix null crash and NaN comparison bugs',
    context: codeContext,
    patchResult: patch,
    complexityAssessment: result.complexityAssessment,
    executionDurationMs: result.executionResult.executionTimeMs,
  });
  const encrypted = notesGen.encryptNote(note, 'enterprise-secret-key-2026');
  const decrypted = notesGen.decryptNote(encrypted, 'enterprise-secret-key-2026');
  printSubItem('🔐', `Task note encrypted (${cyan(encrypted.algorithm)}) — round-trip ${green('✔')} ID: ${dim(decrypted.id)}`);

  console.log('');
  console.log(green('  ✔ Demo completed cleanly.') + '  All 5 objectives demonstrated successfully.');
  console.log('');
}

// ─── Scan command ─────────────────────────────────────────────────────────────
async function runScan(targetPath: string): Promise<void> {
  printBanner();
  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved)) {
    console.error(red(`  ✖ Target not found: ${resolved}`));
    process.exit(1);
  }

  const analyzer = new ASTAnalyzer();
  const files: string[] = [];

  const collect = (p: string): void => {
    const stat = fs.statSync(p);
    if (stat.isDirectory()) {
      for (const entry of fs.readdirSync(p)) {
        if (['node_modules', 'dist', '.git'].includes(entry)) continue;
        collect(path.join(p, entry));
      }
    } else if (/\.(ts|tsx|js|jsx|py|java|go|rs)$/i.test(p)) {
      files.push(p);
    }
  };

  collect(resolved);
  console.log(`  ${bold('🔍 Scanning')} ${cyan(resolved)}…\n`);

  let totalIssues = 0;
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    const report = analyzer.scanCode(file, content);
    if (report.issues.length > 0) {
      console.log(`  ${bold(yellow(path.relative(process.cwd(), file)))}  ${dim(`(${report.issues.length} issue(s))`)}`);
      for (const issue of report.issues) {
        totalIssues++;
        const loc = `Line ${issue.diagnostic.range.start.line + 1}`;
        console.log(`    ${formatSeverity(issue.diagnostic.severity)} ${yellow(issue.ruleId)} ${dim(loc)}`);
        console.log(`         ${dim(issue.diagnostic.message)}`);
      }
      console.log('');
    }
  }

  const summary = totalIssues === 0
    ? green(`  ✔ Clean! Scanned ${files.length} file(s) — no issues found.`)
    : red(`  ✖ Found ${totalIssues} issue(s) across ${files.length} file(s).`);
  console.log(summary);
  console.log('');
}

// ─── Serve command ────────────────────────────────────────────────────────────
async function runServe(portArg?: string): Promise<void> {
  printBanner();
  const port = portArg ? parseInt(portArg, 10) : 4848;
  console.log(`  ${bold('🚀 Starting DevFix AI Workbench')} on port ${cyan(String(port))}…\n`);
  const server = new DevFixWorkbenchServer({ port, privacyMode: true });
  const info = await server.start();
  console.log(`  ${green('✔')} Workbench live at ${bold(cyan(info.url))}`);
  console.log(`  ${dim('Press Ctrl+C to stop.')}\n`);
}

// ─── Help ─────────────────────────────────────────────────────────────────────
function printHelp(): void {
  printBanner();
  console.log(bold('  USAGE'));
  console.log(`    ${cyan('npx ts-node src/cli/devfix.ts')} ${yellow('<command>')} ${dim('[options]')}\n`);
  console.log(bold('  COMMANDS'));
  const cmds: [string, string][] = [
    ['demo',          'Run full end-to-end demo of all 5 DevFix AI objectives'],
    ['scan <path>',   'Scan a file or folder for bugs, leaks & OWASP vulnerabilities'],
    ['trace <log>',   'Parse a stack trace / test log and diagnose root cause'],
    ['fix <file>',    'Generate & validate a patch diff  (add --apply to write it)'],
    ['serve [port]',  'Start the interactive Web Workbench  (default port: 4848)'],
    ['help',          'Show this help message'],
  ];
  for (const [cmd, desc] of cmds) {
    console.log(`    ${yellow(cmd.padEnd(20))} ${dim(desc)}`);
  }
  console.log('');
  console.log(bold('  EXAMPLES'));
  console.log(`    ${dim('$')} npx ts-node src/cli/devfix.ts demo`);
  console.log(`    ${dim('$')} npx ts-node src/cli/devfix.ts scan src/`);
  console.log(`    ${dim('$')} npx ts-node src/cli/devfix.ts fix src/auth.ts --apply`);
  console.log(`    ${dim('$')} npx ts-node src/cli/devfix.ts serve 3000`);
  console.log('');
}

// ─── Main ─────────────────────────────────────────────────────────────────────
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const command = args[0] ?? 'demo';

  switch (command) {
    case 'demo':
      await runDemo();
      break;
    case 'scan':
      await runScan(args[1] ?? '.');
      break;
    case 'serve':
      await runServe(args[1]);
      break;
    case 'help':
    case '--help':
    case '-h':
      printHelp();
      break;
    case 'trace': {
      const logPath = args[1];
      if (!logPath || !fs.existsSync(logPath)) {
        console.error(red('  Usage: devfix trace <logfile>'));
        process.exit(1);
      }
      printBanner();
      const rawLog = fs.readFileSync(logPath, 'utf8');
      const rca = new RootCauseAnalyzer(new SmartDemoLLMProvider());
      const stopSpin = spinner('Analysing stack trace…');
      const report = await rca.analyze({ errorLog: rawLog });
      stopSpin();
      console.log(JSON.stringify(report, null, 2));
      break;
    }
    case 'fix': {
      const filePath = args[1];
      const shouldApply = args.includes('--apply');
      if (!filePath || !fs.existsSync(filePath)) {
        console.error(red('  Usage: devfix fix <file> [--apply]'));
        process.exit(1);
      }
      printBanner();
      console.log(`  ${bold('⚙  Generating patch for')} ${cyan(filePath)}…\n`);
      const content = fs.readFileSync(filePath, 'utf8');
      const analyzer = new ASTAnalyzer();
      const scan = analyzer.scanCode(filePath, content);
      const context = new ContextBuilder().buildContext({
        filePath,
        fileContent: content,
        diagnostics: scan.diagnostics,
      });
      const validator = new LocalValidationService({ [filePath]: content });
      const orchestrator = new AgentOrchestrator(new SmartDemoLLMProvider(), {
        enableValidation: true,
        validationService: validator,
      });
      const stopSpin = spinner('Running agent…');
      const res = await orchestrator.run(context, 'Fix all detected issues');
      stopSpin();
      const patch = res.executionResult.patchResult;
      console.log(`  ${bold('Explanation:')} ${dim(patch.explanation)}`);
      console.log('');
      for (const line of patch.diff.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) {
          console.log('  ' + green(line));
        } else if (line.startsWith('-') && !line.startsWith('---')) {
          console.log('  ' + red(line));
        } else {
          console.log('  ' + dim(line));
        }
      }
      if (shouldApply && patch.success && patch.diff) {
        const patched = new ResponseParser().applyUnifiedDiff(content, patch.diff);
        fs.writeFileSync(filePath, patched, 'utf8');
        console.log(`\n  ${green('✔')} Applied validated patch to ${cyan(filePath)}`);
      }
      break;
    }
    default:
      printHelp();
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(red('\n  ✖ Fatal error:'), (err as Error).message);
    process.exit(1);
  });
}
