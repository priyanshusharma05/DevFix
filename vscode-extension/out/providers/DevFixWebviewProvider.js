"use strict";
/**
 * DevFix AI - VS Code Sidebar Webview Provider
 *
 * Interactive sidebar view presenting real-time scan diagnostics,
 * plain-language root-cause analysis, unified patch previews with one-click apply,
 * terminal stack trace analysis, and privacy mode controls.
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
exports.DevFixWebviewProvider = void 0;
const vscode = __importStar(require("vscode"));
class DevFixWebviewProvider {
    static viewType = 'devfix.sidebarView';
    view;
    state = {
        filePath: '',
        issues: [],
        privacyMode: true,
        provider: 'ollama',
        indexedStats: { totalFiles: 0, totalChunks: 0 },
    };
    resolveWebviewView(webviewView) {
        this.view = webviewView;
        webviewView.webview.options = { enableScripts: true };
        webviewView.webview.html = this.renderHtml();
        webviewView.webview.onDidReceiveMessage(async (msg) => {
            const payload = msg;
            switch (payload.type) {
                case 'scanFile':
                    await vscode.commands.executeCommand('devfix.scanFile');
                    break;
                case 'fixIssue':
                    await vscode.commands.executeCommand('devfix.fixIssue');
                    break;
                case 'applyLastPatch':
                    if (this.state.lastPatch?.diff && vscode.window.activeTextEditor) {
                        await vscode.commands.executeCommand('devfix.applyDiffForUri', vscode.window.activeTextEditor.document.uri, this.state.lastPatch.diff);
                    }
                    break;
                case 'analyzeTrace':
                    await vscode.commands.executeCommand('devfix.analyzeStackTrace', payload.stackTrace);
                    break;
                case 'indexWorkspace':
                    await vscode.commands.executeCommand('devfix.indexWorkspace');
                    break;
                case 'togglePrivacy':
                    await vscode.commands.executeCommand('devfix.togglePrivacyMode');
                    break;
            }
        });
        this.syncWebview();
    }
    updateState(partial) {
        this.state = { ...this.state, ...partial };
        this.syncWebview();
    }
    syncWebview() {
        if (!this.view)
            return;
        void this.view.webview.postMessage({
            type: 'stateUpdate',
            state: this.state,
        });
    }
    renderHtml() {
        return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 10px; font-size: 12.5px; }
  .header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
  .pill { padding: 2px 8px; border-radius: 10px; font-size: 11px; background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none; padding: 6px 10px; border-radius: 4px; cursor: pointer; font-size: 12px; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  .btn-row { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
  .card { border: 1px solid var(--vscode-panel-border); border-radius: 6px; padding: 8px; margin-bottom: 10px; background: var(--vscode-editor-background); }
  .title { font-weight: 600; margin-bottom: 6px; text-transform: uppercase; font-size: 11px; opacity: 0.85; }
  .issue { padding: 5px 7px; border-left: 3px solid #f59e0b; margin-bottom: 6px; background: rgba(255,255,255,0.03); }
  .issue.error { border-left-color: #ef4444; }
  pre { white-space: pre-wrap; font-family: var(--vscode-editor-font-family); font-size: 11.5px; background: rgba(0,0,0,0.25); padding: 6px; border-radius: 4px; overflow-x: auto; }
  textarea { width: 100%; min-height: 70px; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border); border-radius: 4px; padding: 6px; font-family: var(--vscode-editor-font-family); font-size: 11.5px; box-sizing: border-box; }
</style>
</head>
<body>
  <div class="header">
    <strong>DevFix AI</strong>
    <span id="privacyPill" class="pill">Local Privacy: ON</span>
  </div>

  <div class="btn-row">
    <button onclick="send('scanFile')">Scan File</button>
    <button onclick="send('fixIssue')">One-Click AI Fix</button>
    <button onclick="send('indexWorkspace')">Index Repo</button>
    <button onclick="send('togglePrivacy')">Privacy Mode</button>
  </div>

  <div class="card">
    <div class="title">Active File Issues (<span id="issueCount">0</span>)</div>
    <div id="fileLabel" style="font-size:11px;opacity:0.75;margin-bottom:6px;">No active file</div>
    <div id="issuesList"></div>
  </div>

  <div class="card">
    <div class="title">Verified Patch Preview</div>
    <div id="patchSummary" style="margin-bottom:6px;">Run "One-Click AI Fix" to generate a validated patch.</div>
    <pre id="diffBox"></pre>
    <button id="applyBtn" onclick="send('applyLastPatch')" disabled>Apply Patch</button>
  </div>

  <div class="card">
    <div class="title">Stack Trace / Terminal Log</div>
    <textarea id="traceBox" placeholder="Paste crash stack trace or test failure..."></textarea>
    <button style="margin-top:6px;" onclick="analyzeTrace()">Diagnose Root Cause</button>
    <div id="rcaBox" style="margin-top:6px;"></div>
  </div>

  <script>
    const vscode = acquireVsCodeApi();
    function send(type) { vscode.postMessage({ type }); }
    function analyzeTrace() {
      vscode.postMessage({ type: 'analyzeTrace', stackTrace: document.getElementById('traceBox').value });
    }
    window.addEventListener('message', (event) => {
      const msg = event.data;
      if (msg.type !== 'stateUpdate') return;
      const s = msg.state;
      document.getElementById('privacyPill').textContent = (s.privacyMode ? 'Local Privacy: ON' : 'Cloud Allowed') + ' • ' + s.provider;
      document.getElementById('fileLabel').textContent = s.filePath || 'No active file';
      document.getElementById('issueCount').textContent = String((s.issues || []).length);
      document.getElementById('issuesList').innerHTML = (s.issues || []).map(i =>
        '<div class="issue ' + (i.diagnostic.severity === 'error' ? 'error' : '') + '">' +
        '<strong>' + i.ruleId + '</strong> (L' + (i.diagnostic.range.start.line + 1) + '): ' + i.diagnostic.message +
        '</div>'
      ).join('') || '<div>No issues found.</div>';

      if (s.lastPatch) {
        document.getElementById('patchSummary').textContent = s.lastPatch.explanation + ' [Validated: ' + s.lastPatch.isValidated + ']';
        document.getElementById('diffBox').textContent = s.lastPatch.diff || '';
        document.getElementById('applyBtn').disabled = !s.lastPatch.diff;
      }

      if (s.lastRootCause) {
        const loc = s.lastRootCause.exactLocation ? s.lastRootCause.exactLocation.filePath + ':' + s.lastRootCause.exactLocation.line : '';
        document.getElementById('rcaBox').innerHTML = '<strong>' + loc + '</strong><br>' + s.lastRootCause.rootCause;
      }
    });
  </script>
</body>
</html>`;
    }
}
exports.DevFixWebviewProvider = DevFixWebviewProvider;
//# sourceMappingURL=DevFixWebviewProvider.js.map