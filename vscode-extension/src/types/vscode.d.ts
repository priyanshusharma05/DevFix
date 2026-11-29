/**
 * Minimal typed declarations for the VS Code Extension API used by DevFix AI.
 * Keeps extension compilation fast and self-contained while staying 100% compatible
 * with the official VS Code Extension Host API at runtime.
 */
declare module 'vscode' {
  export interface Disposable {
    dispose(): unknown;
  }

  export interface Event<T> {
    (listener: (e: T) => unknown, thisArgs?: unknown, disposables?: Disposable[]): Disposable;
  }

  export class Uri {
    readonly scheme: string;
    readonly path: string;
    readonly fsPath: string;
    toString(): string;
    static file(path: string): Uri;
    static parse(value: string): Uri;
  }

  export class Position {
    readonly line: number;
    readonly character: number;
    constructor(line: number, character: number);
  }

  export class Range {
    readonly start: Position;
    readonly end: Position;
    constructor(start: Position, end: Position);
    constructor(startLine: number, startChar: number, endLine: number, endChar: number);
  }

  export enum DiagnosticSeverity {
    Error = 0,
    Warning = 1,
    Information = 2,
    Hint = 3,
  }

  export class Diagnostic {
    range: Range;
    message: string;
    severity: DiagnosticSeverity;
    source?: string;
    code?: string | number;
    constructor(range: Range, message: string, severity?: DiagnosticSeverity);
  }

  export interface DiagnosticCollection extends Disposable {
    readonly name: string;
    set(uri: Uri, diagnostics: readonly Diagnostic[] | undefined): void;
    delete(uri: Uri): void;
    clear(): void;
  }

  export interface TextLine {
    readonly text: string;
    readonly range: Range;
  }

  export interface TextDocument {
    readonly uri: Uri;
    readonly fileName: string;
    readonly languageId: string;
    readonly lineCount: number;
    getText(range?: Range): string;
    lineAt(line: number): TextLine;
  }

  export interface TextDocumentChangeEvent {
    readonly document: TextDocument;
  }

  export interface Selection extends Range {
    readonly active: Position;
  }

  export interface TextEditor {
    readonly document: TextDocument;
    readonly selection: Selection;
  }

  export class WorkspaceEdit {
    replace(uri: Uri, range: Range, newText: string): void;
  }

  export class CodeActionKind {
    static readonly QuickFix: CodeActionKind;
    readonly value: string;
    private constructor(value: string);
  }

  export interface Command {
    title: string;
    command: string;
    arguments?: unknown[];
  }

  export class CodeAction {
    title: string;
    kind?: CodeActionKind;
    diagnostics?: Diagnostic[];
    isPreferred?: boolean;
    edit?: WorkspaceEdit;
    command?: Command;
    constructor(title: string, kind?: CodeActionKind);
  }

  export interface CodeActionContext {
    readonly diagnostics: readonly Diagnostic[];
  }

  export interface CancellationToken {
    readonly isCancellationRequested: boolean;
  }

  export interface CodeActionProvider {
    provideCodeActions(
      document: TextDocument,
      range: Range,
      context: CodeActionContext,
      token: CancellationToken
    ): CodeAction[] | Promise<CodeAction[]>;
  }

  export interface Webview {
    html: string;
    options: { enableScripts?: boolean; localResourceRoots?: readonly Uri[] };
    readonly onDidReceiveMessage: Event<unknown>;
    postMessage(message: unknown): Promise<boolean>;
  }

  export interface WebviewView {
    readonly webview: Webview;
    show(preserveFocus?: boolean): void;
  }

  export interface WebviewViewProvider {
    resolveWebviewView(webviewView: WebviewView): void | Promise<void>;
  }

  export enum StatusBarAlignment {
    Left = 1,
    Right = 2,
  }

  export interface StatusBarItem extends Disposable {
    text: string;
    tooltip?: string;
    command?: string;
    show(): void;
    hide(): void;
  }

  export interface SecretStorage {
    get(key: string): Promise<string | undefined>;
    store(key: string, value: string): Promise<void>;
    delete(key: string): Promise<void>;
  }

  export interface ExtensionContext {
    readonly subscriptions: Disposable[];
    readonly secrets: SecretStorage;
    readonly extensionUri: Uri;
  }

  export interface WorkspaceFolder {
    readonly uri: Uri;
    readonly name: string;
  }

  export interface WorkspaceConfiguration {
    get<T>(section: string): T | undefined;
    get<T>(section: string, defaultValue: T): T;
    update(section: string, value: unknown, configurationTarget?: boolean): Promise<void>;
  }

  export namespace workspace {
    export const workspaceFolders: readonly WorkspaceFolder[] | undefined;
    export const textDocuments: readonly TextDocument[];
    export const isTrusted: boolean;
    export function getConfiguration(section?: string): WorkspaceConfiguration;
    export function applyEdit(edit: WorkspaceEdit): Promise<boolean>;
    export function findFiles(include: string, exclude?: string, maxResults?: number): Promise<Uri[]>;
    export function openTextDocument(uri: Uri): Promise<TextDocument>;
    export const onDidOpenTextDocument: Event<TextDocument>;
    export const onDidSaveTextDocument: Event<TextDocument>;
    export const onDidChangeTextDocument: Event<TextDocumentChangeEvent>;
  }

  export namespace window {
    export const activeTextEditor: TextEditor | undefined;
    export function showInformationMessage(message: string, ...items: string[]): Promise<string | undefined>;
    export function showWarningMessage(message: string, ...items: string[]): Promise<string | undefined>;
    export function showErrorMessage(message: string, ...items: string[]): Promise<string | undefined>;
    export function showInputBox(options?: { prompt?: string; placeHolder?: string; password?: boolean }): Promise<string | undefined>;
    export function createStatusBarItem(alignment?: StatusBarAlignment, priority?: number): StatusBarItem;
    export function registerWebviewViewProvider(viewId: string, provider: WebviewViewProvider): Disposable;
    export function showTextDocument(document: TextDocument, options?: { selection?: Range }): Promise<TextEditor>;
  }

  export namespace languages {
    export function createDiagnosticCollection(name?: string): DiagnosticCollection;
    export function registerCodeActionsProvider(
      selector: string | { scheme: string; language?: string } | Array<{ scheme: string }>,
      provider: CodeActionProvider,
      metadata?: { providedCodeActionKinds?: readonly CodeActionKind[] }
    ): Disposable;
  }

  export namespace commands {
    export function registerCommand(command: string, callback: (...args: unknown[]) => unknown): Disposable;
    export function executeCommand<T = unknown>(command: string, ...rest: unknown[]): Promise<T>;
  }
}
