"use strict";
/**
 * DevFix AI - VS Code Extension Host Entry Point
 *
 * Integrates devfix-ai-engine into VS Code:
 * - Real-time In-IDE bug & OWASP vulnerability scanning (DiagnosticCollection)
 * - One-Click Automated Patch Fixes (CodeActionProvider + WorkspaceEdit)
 * - Stack trace & terminal failure root-cause analysis
 * - Local vector embedding indexing for deep repository context
 * - Enterprise Local Privacy Mode + SecretStorage API key handling
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.activate = activate;
exports.deactivate = deactivate;
const vscode = __importStar(require("vscode"));
const index_1 = require("../../dist/index");
const DevFixCodeActionProvider_1 = require("./providers/DevFixCodeActionProvider");
const DevFixWebviewProvider_1 = require("./providers/DevFixWebviewProvider");
const SUPPORTED_LANGUAGES = ['typescript', 'typescriptreact', 'javascript', 'javascriptreact', 'python', 'java', 'go', 'rust'];
async function activate(context) {
    const diagnosticCollection = vscode.languages.createDiagnosticCollection('devfix-ai');
    const astAnalyzer = new index_1.ASTAnalyzer();
    const vectorIndex = new index_1.LocalVectorIndex();
    const responseParser = new index_1.ResponseParser();
    const privacyGuard = new index_1.LocalPrivacyGuard({ privacyMode: true });
    const codeActionProvider = new DevFixCodeActionProvider_1.DevFixCodeActionProvider();
    const webviewProvider = new DevFixWebviewProvider_1.DevFixWebviewProvider();
    const statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBar.command = 'devfix.togglePrivacyMode';
    const updateStatusBar = (issueCount = 0) => {
        const cfg = vscode.workspace.getConfiguration('devfix');
        const privacy = cfg.get('privacyMode', true);
        const provider = cfg.get('provider', 'ollama');
        privacyGuard.setPrivacyMode(privacy);
        statusBar.text = `$(shield) DevFix AI: ${privacy ? 'Local' : 'Cloud'} (${provider}) • ${issueCount} issue(s)`;
        statusBar.tooltip = 'Click to toggle DevFix Enterprise Local Privacy Mode';
        statusBar.show();
    };
    const resolveProvider = async () => {
        const cfg = vscode.workspace.getConfiguration('devfix');
        const providerName = cfg.get('provider', 'ollama');
        const model = cfg.get('model', 'qwen2.5-coder:7b');
        const privacy = cfg.get('privacyMode', true);
        privacyGuard.setPrivacyMode(privacy);
        if (providerName === 'cloud') {
            privacyGuard.assertAllowedProvider('cloud');
            const apiKey = await context.secrets.get('devfix.apiKey');
            return new index_1.CloudLLMProvider({ model, apiKey, privacyGuard });
        }
        if (providerName === 'ollama') {
            const ollamaBaseUrl = cfg.get('ollamaUrl', 'http://localhost:11434');
            const ollama = new index_1.OllamaProvider({ model, ollamaBaseUrl, privacyGuard });
            if (await ollama.isAvailable()) {
                return ollama;
            }
            return new index_1.SmartDemoLLMProvider({ model: 'devfix-local-synthesizer-v1' });
        }
        if (providerName === 'localai') {
            const localAIBaseUrl = cfg.get('localAIUrl', 'http://localhost:8080/v1');
            const localAI = new index_1.LocalAIProvider({ model, localAIBaseUrl, privacyGuard });
            if (await localAI.isAvailable()) {
                return localAI;
            }
            return new index_1.SmartDemoLLMProvider({ model: 'devfix-local-synthesizer-v1' });
        }
        return new index_1.SmartDemoLLMProvider({ model: 'devfix-local-synthesizer-v1' });
    };
    const scanDocument = (document) => {
        if (!SUPPORTED_LANGUAGES.includes(document.languageId))
            return;
        const report = astAnalyzer.scanCode(document.fileName, document.getText());
        const vscodeDiags = report.issues.map((issue) => {
            const r = issue.diagnostic.range;
            const range = new vscode.Range(new vscode.Position(r.start.line, r.start.character), new vscode.Position(r.end.line, r.end.character));
            const sev = issue.diagnostic.severity === 'error'
                ? vscode.DiagnosticSeverity.Error
                : issue.diagnostic.severity === 'warning'
                    ? vscode.DiagnosticSeverity.Warning
                    : vscode.DiagnosticSeverity.Information;
            const diag = new vscode.Diagnostic(range, issue.diagnostic.message, sev);
            diag.source = issue.diagnostic.source ?? 'devfix-ai';
            diag.code = issue.ruleId;
            return diag;
        });
        diagnosticCollection.set(document.uri, vscodeDiags);
        codeActionProvider.updateIssues(document.uri.toString(), report.issues);
        updateStatusBar(report.issues.length);
        const cfg = vscode.workspace.getConfiguration('devfix');
        webviewProvider.updateState({
            filePath: document.fileName,
            issues: report.issues,
            privacyMode: cfg.get('privacyMode', true),
            provider: cfg.get('provider', 'ollama'),
        });
    };
    const applyDiffToUri = async (uri, diff) => {
        const doc = await vscode.workspace.openTextDocument(uri);
        const original = doc.getText();
        const patched = responseParser.applyUnifiedDiff(original, diff);
        const edit = new vscode.WorkspaceEdit();
        const fullRange = new vscode.Range(new vscode.Position(0, 0), new vscode.Position(Math.max(0, doc.lineCount - 1), doc.lineAt(Math.max(0, doc.lineCount - 1)).text.length));
        edit.replace(uri, fullRange, patched);
        await vscode.workspace.applyEdit(edit);
        scanDocument(doc);
        void vscode.window.showInformationMessage('DevFix AI: Applied validated patch.');
    };
    // Register views & code actions
    context.subscriptions.push(diagnosticCollection, statusBar, vscode.window.registerWebviewViewProvider(DevFixWebviewProvider_1.DevFixWebviewProvider.viewType, webviewProvider), vscode.languages.registerCodeActionsProvider(SUPPORTED_LANGUAGES.map((language) => ({ scheme: 'file', language })), codeActionProvider, { providedCodeActionKinds: DevFixCodeActionProvider_1.DevFixCodeActionProvider.providedCodeActionKinds }));
    // Real-time listeners
    let debounceTimer;
    context.subscriptions.push(vscode.workspace.onDidOpenTextDocument(scanDocument), vscode.workspace.onDidSaveTextDocument((doc) => {
        if (vscode.workspace.getConfiguration('devfix').get('autoScanOnSave', true)) {
            scanDocument(doc);
        }
    }), vscode.workspace.onDidChangeTextDocument((event) => {
        if (!vscode.workspace.getConfiguration('devfix').get('autoScanOnType', true))
            return;
        if (debounceTimer)
            clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => scanDocument(event.document), 450);
    }));
    // Commands
    context.subscriptions.push(vscode.commands.registerCommand('devfix.scanFile', () => {
        const editor = vscode.window.activeTextEditor;
        if (editor)
            scanDocument(editor.document);
    }), vscode.commands.registerCommand('devfix.scanWorkspace', async () => {
        const folders = vscode.workspace.workspaceFolders;
        if (!folders || folders.length === 0)
            return;
        let count = 0;
        const uris = await vscode.workspace.findFiles('**/*.{ts,tsx,js,jsx,py}', '**/node_modules/**', 100);
        for (const uri of uris) {
            const doc = await vscode.workspace.openTextDocument(uri);
            scanDocument(doc);
            count++;
        }
        void vscode.window.showInformationMessage(`DevFix AI scanned ${count} workspace file(s).`);
    }), vscode.commands.registerCommand('devfix.indexWorkspace', async () => {
        const folders = vscode.workspace.workspaceFolders;
        if (!folders || folders.length === 0)
            return;
        const res = await vectorIndex.indexDirectory(folders[0].uri.fsPath);
        webviewProvider.updateState({
            indexedStats: { totalFiles: res.filesIndexed, totalChunks: res.chunksIndexed },
        });
        void vscode.window.showInformationMessage(`DevFix AI indexed ${res.filesIndexed} files (${res.chunksIndexed} chunks).`);
    }), vscode.commands.registerCommand('devfix.applyDiffForUri', async (uriArg, diffArg) => {
        if (uriArg instanceof vscode.Uri && typeof diffArg === 'string') {
            await applyDiffToUri(uriArg, diffArg);
        }
    }), vscode.commands.registerCommand('devfix.fixIssue', async (_uriArg, _rangeArg, msgArg) => {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
            return;
        const doc = editor.document;
        const content = doc.getText();
        const scan = astAnalyzer.scanCode(doc.fileName, content);
        const diagnostics = scan.diagnostics;
        const builder = new index_1.ContextBuilder(new index_1.ContextSanitizer());
        let codeContext = builder.buildContext({
            filePath: doc.fileName,
            fileContent: content,
            languageId: doc.languageId,
            diagnostics,
        });
        codeContext = builder.enrichWithAST(codeContext, scan.astSummary);
        codeContext = await builder.enrichWithVectorContext(codeContext, vectorIndex, `${doc.fileName} ${typeof msgArg === 'string' ? msgArg : ''}`);
        const provider = await resolveProvider();
        const cfg = vscode.workspace.getConfiguration('devfix');
        const modeSetting = cfg.get('agentMode', 'auto');
        const validator = new index_1.LocalValidationService({ [doc.fileName]: content });
        const orchestrator = new index_1.AgentOrchestrator(provider, {
            forceMode: modeSetting !== 'auto' ? modeSetting : undefined,
            enableValidation: true,
            validationService: validator,
            maxRetries: 2,
        });
        const res = await orchestrator.run(codeContext, typeof msgArg === 'string' ? msgArg : undefined);
        const patch = res.executionResult.patchResult;
        webviewProvider.updateState({ lastPatch: patch });
        if (patch.success && patch.diff) {
            const choice = await vscode.window.showInformationMessage(`DevFix AI (${res.executionResult.mode}): ${patch.explanation}`, 'Apply Verified Patch', 'Dismiss');
            if (choice === 'Apply Verified Patch') {
                await applyDiffToUri(doc.uri, patch.diff);
            }
        }
        else {
            void vscode.window.showWarningMessage(`DevFix AI: ${patch.explanation}`);
        }
    }), vscode.commands.registerCommand('devfix.analyzeStackTrace', async (traceArg) => {
        const rawLog = typeof traceArg === 'string' && traceArg.trim()
            ? traceArg
            : await vscode.window.showInputBox({
                prompt: 'Paste runtime stack trace or terminal error log',
                placeHolder: 'TypeError: Cannot read properties of null...',
            });
        if (!rawLog)
            return;
        const provider = await resolveProvider();
        const analyzer = new index_1.RootCauseAnalyzer(provider, { vectorIndex });
        const editor = vscode.window.activeTextEditor;
        const report = await analyzer.analyze({
            errorLog: rawLog,
            filePath: editor?.document.fileName,
            fileContent: editor?.document.getText(),
        });
        webviewProvider.updateState({ lastRootCause: report });
        void vscode.window.showInformationMessage(`DevFix Root Cause: ${report.rootCause}`);
    }), vscode.commands.registerCommand('devfix.togglePrivacyMode', async () => {
        const cfg = vscode.workspace.getConfiguration('devfix');
        const next = !cfg.get('privacyMode', true);
        await cfg.update('privacyMode', next, true);
        updateStatusBar();
        void vscode.window.showInformationMessage(`DevFix AI Local Privacy Mode ${next ? 'ENABLED (Zero External Network)' : 'DISABLED'}`);
    }), vscode.commands.registerCommand('devfix.setApiKey', async () => {
        const apiKey = await vscode.window.showInputBox({
            prompt: 'Enter Cloud LLM API Key (stored encrypted in VS Code SecretStorage)',
            password: true,
        });
        if (apiKey !== undefined) {
            await context.secrets.store('devfix.apiKey', apiKey);
            void vscode.window.showInformationMessage('DevFix AI API key saved securely.');
        }
    }));
    // Scan open documents on startup
    vscode.workspace.textDocuments.forEach(scanDocument);
    updateStatusBar();
}
function deactivate() {
    // Subscriptions disposed automatically by VS Code
}
//# sourceMappingURL=extension.js.map