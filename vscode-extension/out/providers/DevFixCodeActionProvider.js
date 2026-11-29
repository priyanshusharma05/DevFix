"use strict";
/**
 * DevFix AI - VS Code CodeActionProvider
 *
 * Supplies One-Click Automated Patch Fixes in the VS Code lightbulb menu
 * for diagnostics flagged by DevFix AI or the language server.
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
exports.DevFixCodeActionProvider = void 0;
const vscode = __importStar(require("vscode"));
class DevFixCodeActionProvider {
    static providedCodeActionKinds = [
        vscode.CodeActionKind.QuickFix,
    ];
    issueMap = new Map();
    updateIssues(uriString, issues) {
        this.issueMap.set(uriString, issues);
    }
    provideCodeActions(document, range, context) {
        const actions = [];
        const docIssues = this.issueMap.get(document.uri.toString()) ?? [];
        for (const diagnostic of context.diagnostics) {
            // 1. Direct deterministic quick fix if scanner provided one
            const matchedIssue = docIssues.find((issue) => issue.diagnostic.range.start.line === diagnostic.range.start.line &&
                String(issue.ruleId) === String(diagnostic.code));
            if (matchedIssue?.quickFixDiff) {
                const instantFix = new vscode.CodeAction(`DevFix AI: Apply Instant Quick Fix (${matchedIssue.ruleId})`, vscode.CodeActionKind.QuickFix);
                instantFix.diagnostics = [diagnostic];
                instantFix.isPreferred = true;
                instantFix.command = {
                    title: 'Apply DevFix Quick Patch',
                    command: 'devfix.applyDiffForUri',
                    arguments: [document.uri, matchedIssue.quickFixDiff],
                };
                actions.push(instantFix);
            }
            // 2. Full AI-driven root-cause & validated patch fix
            const aiFix = new vscode.CodeAction(`DevFix AI: Generate Verified AI Fix (${diagnostic.code ?? 'issue'})`, vscode.CodeActionKind.QuickFix);
            aiFix.diagnostics = [diagnostic];
            aiFix.command = {
                title: 'Generate Verified AI Fix',
                command: 'devfix.fixIssue',
                arguments: [document.uri, range, diagnostic.message],
            };
            actions.push(aiFix);
        }
        return actions;
    }
}
exports.DevFixCodeActionProvider = DevFixCodeActionProvider;
//# sourceMappingURL=DevFixCodeActionProvider.js.map