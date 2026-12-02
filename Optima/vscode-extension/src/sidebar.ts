import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { OptimaStatusBar } from './status_bar';
import {
  CATEGORY_ORDER, LiveViolation, OptimaRunner, RunResult, ToolInfo, findRegisteredProject, readRegistry,
} from './optimaRunner';
import {
  CANCELLED, defaultForParam, describeError, executeTool, getTool, preflight, registerWorkspace, runNamedTool,
  workspaceInfo,
} from './commands';
import { renderMarkdown } from './markdownRender';
import { MARKDOWN_CSS, openFormattedPanel, openLinkFromWebview } from './markdownView';
import { ChangeLogPanel } from './changeLogView';
import { sidebarData } from './changeLogRows';
import { isTracked, loadRegistry } from './changelogCore';
import { changeHookInstalled } from './changeTracking';

interface SidebarMessage {
  type: string;
  eventId?: string;
  tool?: string;
  args?: unknown;
  force?: boolean;
  text?: string;
  href?: string;
  title?: string;
}

/** Output payload for the webview: raw markdown (for Raw view and Copy) plus host-rendered HTML. */
interface RenderedOutput {
  raw: string;
  html: string;
  title: string;
}

interface RegistryProject {
  path: string;
  registered_at: string;
  last_loaded: string;
  spec_format: string;
}

interface Registry {
  projects: Record<string, RegistryProject>;
}

interface DriftEvent {
  id: string;
  project: string;
  commit_hash: string;
  commit_message: string;
  timestamp: string;
  severity: string;
  violations: { rule: string; evidence: string; severity: string; suggestion?: string }[];
  summary: string;
  resolved: boolean;
}

export class SidebarProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'optima.mainView';

  private _view?: vscode.WebviewView;
  private _projectName: string | null = null;
  private _projectPath: string | null = null;
  private readonly _outputChannel: vscode.OutputChannel;
  private _cmdRunning = false;
  private _globalState: vscode.Memento | null = null;
  private static readonly HOOK_BANNER_KEY = 'optima.changeLog.hookBannerDismissed';

  /** Memento for one-time UI state (the Claude Code hook banner). Set by extension.ts. */
  setGlobalState(state: vscode.Memento): void { this._globalState = state; }

  constructor(
    private readonly _statusBar: OptimaStatusBar,
    private readonly _runner: OptimaRunner,
    outputChannel: vscode.OutputChannel,
  ) {
    this._outputChannel = outputChannel;
  }

  /** Log an unexpected failure to the Optima output channel (never swallow it). */
  logError(context: string, e: unknown): void {
    this._outputChannel.appendLine(`[Optima] ${context} failed: ${describeError(e)}`);
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtmlContent();

    webviewView.onDidDispose(() => { this._view = undefined; });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) { this.refresh().catch((e) => this.logError('Sidebar refresh', e)); }
    });

    webviewView.webview.onDidReceiveMessage((msg: SidebarMessage) => {
      this._handleMessage(msg).catch((e) => this.logError(`Sidebar action '${msg.type}'`, e));
    });
  }

  private async _handleMessage(msg: SidebarMessage): Promise<void> {
    {
      switch (msg.type) {
        case 'webviewError':
          this._outputChannel.appendLine(`[Optima] Sidebar script error: ${msg.text ?? 'unknown'}`);
          break;
        case 'webviewReady':
          this._outputChannel.appendLine('[Optima] webviewReady received — running refresh');
          await this.refresh();
          break;
        case 'refresh':           await this.refresh(); break;
        case 'runDriftCheck':     await this.runDriftCheck(); break;
        case 'loadSessionContext':await this.loadSessionContext(); break;
        case 'openSpec':          await this._openSpec(); break;
        case 'validateSpec':      await this.validateSpec(); break;
        case 'exportSpec':        await this.exportSpec(); break;
        case 'syncClaudeMd':      await this.syncClaudeMd(); break;
        case 'resolveViolation':
          if (msg.eventId) { await this._resolveViolation(msg.eventId); }
          break;
        case 'viewDrift':
          if (msg.eventId) { await this._viewDrift(msg.eventId); }
          break;
        case 'addDecision':
          await this._addDecision();
          break;
        case 'reloadWindow':
          vscode.commands.executeCommand('workbench.action.reloadWindow');
          break;
        // --- Commands section (agent-free tool runner) ---
        case 'cmdLoadTools':
          await this._sendTools(!!msg.force);
          break;
        case 'cmdRun':
          if (msg.tool) { await this._runFromSidebar(msg.tool, msg.args, false); }
          break;
        case 'cmdQuick':
          if (msg.tool) { await this._runFromSidebar(msg.tool, {}, true); }
          break;
        case 'registerWorkspace':
          await this.registerWorkspace();
          break;
        case 'copyText':
          if (typeof msg.text === 'string') {
            await vscode.env.clipboard.writeText(msg.text);
            vscode.window.setStatusBarMessage('Optima: output copied', 2000);
          }
          break;
        case 'openLink':
          openLinkFromWebview(msg.href);
          break;
        // --- Change Log section ---
        case 'clToggle':        await this._toggleTracking(); break;
        case 'clOpenFull':      this.openChangeLog(); break;
        case 'clInstallHook':   await this._installChangeHook(); break;
        case 'clDismissBanner':
          await this._globalState?.update(SidebarProvider.HOOK_BANNER_KEY, true);
          this.updateChangeLog();
          break;
        case 'clOpenFile':
          if (typeof msg.text === 'string' && this._projectPath) {
            await this._openFileAt(path.join(this._projectPath, msg.text), Number(msg.title) || 1);
          }
          break;
        case 'openPanel':
          if (typeof msg.text === 'string') {
            openFormattedPanel(typeof msg.title === 'string' && msg.title ? msg.title : 'Output', msg.text);
          }
          break;
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Commands section
  // ---------------------------------------------------------------------------

  /** Register the open workspace (InputBox for name), then refresh the sidebar. */
  async registerWorkspace(): Promise<void> {
    const result = await registerWorkspace(this._runner, this._outputChannel);
    if (result) {
      this._postResult(result);
      await this.refresh();
    }
  }

  private _sendRegistration(): void {
    const ws = workspaceInfo();
    this._post('registration', {
      hasWorkspace: !!ws.folder,
      registered: !!ws.registeredName,
      name: ws.registeredName,
      folder: ws.folder,
      folderName: ws.folderName,
    });
  }

  private async _sendTools(force: boolean): Promise<void> {
    const ws = workspaceInfo();
    try {
      const tools = await this._runner.listTools(force);
      const order = (c: string) => { const i = CATEGORY_ORDER.indexOf(c); return i < 0 ? CATEGORY_ORDER.length : i; };
      const sorted = [...tools].sort((a, b) => order(a.category) - order(b.category));
      const prefills: Record<string, Record<string, string>> = {};
      for (const t of sorted) {
        const m: Record<string, string> = {};
        for (const p of t.params) {
          const v = defaultForParam(t, p, ws);
          if (v !== undefined) { m[p.name] = v; }
        }
        prefills[t.name] = m;
      }
      const view = sorted.map(t => ({
        ...t,
        summary: t.description.split(/\n\s*\n/)[0].replace(/\s+/g, ' ').trim(),
      }));
      this._post('cmdTools', { tools: view, prefills, error: null });
    } catch (e) {
      this._post('cmdTools', { tools: [], prefills: {}, error: describeError(e) });
    }
  }

  private async _runFromSidebar(name: string, rawArgs: unknown, quick: boolean): Promise<void> {
    const fail = (error: string, cancelled = false) =>
      this._post('cmdResult', { ok: false, tool: name, output: '', error, duration_ms: 0, cancelled });
    if (this._cmdRunning) { fail('Another Optima command is still running.'); return; }
    this._cmdRunning = true;
    try {
      let tool: ToolInfo;
      try {
        tool = await getTool(this._runner, name);
      } catch (e) {
        fail(describeError(e));
        return;
      }
      const args: Record<string, unknown> = {};
      if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
        Object.assign(args, rawArgs as Record<string, unknown>);
      }
      if (quick) {
        const ws = workspaceInfo();
        for (const p of tool.params.filter(x => x.required)) {
          const v = defaultForParam(tool, p, ws);
          if (v === undefined) {
            fail(`Open a project folder in VS Code to run ${name}.`);
            return;
          }
          args[p.name] = v;
        }
      }
      const blocked = await preflight(this._runner, tool, this._outputChannel);
      if (blocked) { fail(blocked, blocked === CANCELLED); return; }
      this._post('cmdRunning', { tool: name });
      const result: RunResult = await executeTool(this._runner, tool, args, this._outputChannel);
      this._postResult(result);
      if (tool.writes) { await this.refresh(); }
    } catch (e) {
      fail(describeError(e));
    } finally {
      this._cmdRunning = false;
    }
  }

  // ---------------------------------------------------------------------------
  // Public API consumed by extension.ts
  // ---------------------------------------------------------------------------

  async refresh(): Promise<void> {
    this._detectProject();
    this._sendRegistration();
    void this._sendTools(false);
    this.updateChangeLog();
    if (!this._projectName || !this._projectPath) {
      this._post('updateSpec', null);
      this._statusBar.setNoProject();
      return;
    }
    this._outputChannel.appendLine('[Optima] Calling _loadSpec() for: ' + this._projectPath);
    await this._loadSpec();
    this._outputChannel.appendLine('[Optima] _loadSpec() completed');
  }

  private async _loadSpec(): Promise<void> {
    this._outputChannel.appendLine('[Optima] _loadSpec start — path: ' + this._projectPath);
    try {
      const spec = this._readSpecYaml(this._projectPath!);
      this._outputChannel.appendLine('[Optima] spec keys found: ' + Object.keys(spec).join(', '));
      this._post('updateSpec', { name: this._projectName, path: this._projectPath, spec });
      this._loadDriftHistory();
      this._statusBar.setClean(this._projectName!);
    } catch (e) {
      this.logError('Loading spec', e);
      this._output(`Error loading spec: ${describeError(e)}`);
    }
  }

  /**
   * Read trackpilot.yaml for the sidebar's spec explorer (display only; never written here).
   * A missing file gives {}; a file that does not parse is reported and gives {}.
   */
  private _readSpecYaml(projectPath: string): Record<string, unknown> {
    for (const fname of ['trackpilot.yaml', 'trackpilot.yml']) {
      const fpath = path.join(projectPath, fname);
      if (!fs.existsSync(fpath)) { continue; }
      try {
        const data = yaml.load(fs.readFileSync(fpath, 'utf8'));
        return data && typeof data === 'object' && !Array.isArray(data) ? data as Record<string, unknown> : {};
      } catch (e) {
        this.logError(`Parsing ${fpath}`, e);
        return {};
      }
    }
    return {};
  }

  /**
   * Run one of the sidebar's tool buttons through cli.py and show the result (rendered
   * markdown in OUTPUT, plain text in the output channel). Returns null if not run.
   */
  private async _runTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<RunResult | null> {
    let result: RunResult | null;
    try {
      result = await runNamedTool(this._runner, name, args, this._outputChannel);
    } catch (e) {
      this.logError(name, e);
      this._output(`${name} failed: ${describeError(e)}`, name);
      return null;
    }
    if (!result) { return null; }
    this._output(result.ok ? result.output : `Error: ${result.error ?? 'unknown error'}`, name);
    return result;
  }

  private _noProject(): boolean {
    if (this._projectName && this._projectPath) { return false; }
    this._output('No registered Optima project for this workspace. Register it first.');
    return true;
  }

  async runDriftCheck(): Promise<void> {
    if (this._noProject()) { return; }
    const pname = this._projectName!;
    this._statusBar.setScanning(pname);
    const result = await this._runTool('detect_drift', { project: pname, commits: 1 });
    this._loadDriftHistory();
    const text = result?.ok ? result.output.toLowerCase() : '';
    if (text.includes('violation') && !text.includes('no violation')) {
      this._statusBar.setWarning(pname, 1);
    } else {
      this._statusBar.setClean(pname);
    }
  }

  async loadSessionContext(): Promise<void> {
    if (this._noProject()) { return; }
    await this._runTool('get_session_context', { project: this._projectName });
  }

  async validateSpec(): Promise<void> {
    if (this._noProject()) { return; }
    await this._runTool('validate_spec', { project_path: this._projectName });
  }

  async exportSpec(): Promise<void> {
    if (this._noProject()) { return; }
    await this._runTool('export_spec', { project: this._projectName, format: 'markdown' });
  }

  /**
   * Regenerate CLAUDE.md with sync_agent (the agent-config generator). sync_agent itself backs
   * up an existing CLAUDE.md to ~/.optima/backups when its content changes, and says so in
   * its output, so the extension does not make a copy of its own.
   */
  async syncClaudeMd(): Promise<void> {
    if (this._noProject()) { return; }
    const result = await this._runTool('sync_agent', { project: this._projectName, agent: 'claude' });
    if (result?.ok) { await this.refresh(); }
  }

  updateLiveViolations(violations: LiveViolation[]): void {
    this._post('updateLiveViolations', violations);
  }

  /** After a commit: run detect_drift without prompts and log the result. */
  async onNewCommit(): Promise<void> {
    if (!this._projectName) { return; }
    const pname = this._projectName;
    this._statusBar.setScanning(pname);
    try {
      const tool = await getTool(this._runner, 'detect_drift');
      const result = await executeTool(this._runner, tool, { project: pname, commits: 1 }, this._outputChannel);
      this._output(result.ok ? result.output : `Error: ${result.error ?? 'unknown error'}`, 'detect_drift');
      this._loadDriftHistory();
    } catch (e) {
      this.logError('Drift check after commit', e);
    } finally {
      this._statusBar.setClean(pname);
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private _detectProject(): void {
    this._projectName = null;
    this._projectPath = null;
    try {
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length === 0) { return; }
      const wsPath = folders[0].uri.fsPath;
      this._outputChannel.appendLine(`[Optima] Workspace path: ${wsPath}`);
      // Normalized comparison (absolute, unified slashes, no trailing separator, case-folded on Windows).
      const match = findRegisteredProject(wsPath);
      if (match) {
        this._projectName = match.name;
        this._projectPath = match.path;
        this._outputChannel.appendLine(`[Optima] Matched: ${match.name}`);
        return;
      }
      this._outputChannel.appendLine(`[Optima] No match found among ${Object.keys(readRegistry()).length} registered project(s).`);
    } catch (e) {
      this._outputChannel.appendLine(`[Optima] Registry error: ${e}`);
    }
  }

  private _loadDriftHistory(): void {
    const logPath = path.join(os.homedir(), '.optima', 'drift_log.json');
    try {
      const raw = fs.readFileSync(logPath, 'utf8');
      const log = JSON.parse(raw) as { events: DriftEvent[] };
      const pname = this._projectName;
      if (!pname) { return; }
      const events = (log.events ?? [])
        .filter(e => e.project?.toLowerCase() === pname.toLowerCase() && !e.resolved)
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
        .slice(0, 10);
      this._post('updateDrift', { events, lastChecked: new Date().toISOString() });
    } catch (e) {
      // No drift log yet is normal; anything else (bad JSON, permissions) is reported.
      if ((e as NodeJS.ErrnoException)?.code !== 'ENOENT') { this.logError(`Reading ${logPath}`, e); }
      this._post('updateDrift', { events: [], lastChecked: null });
    }
  }

  private async _openSpec(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders) { return; }
    const wsPath = folders[0].uri.fsPath;
    for (const fname of ['trackpilot.yaml', 'trackpilot.yml', 'CLAUDE.md']) {
      const fpath = path.join(wsPath, fname);
      if (fs.existsSync(fpath)) {
        const doc = await vscode.workspace.openTextDocument(fpath);
        await vscode.window.showTextDocument(doc);
        return;
      }
    }
    vscode.window.showInformationMessage('No spec file found in workspace root.');
  }

  private async _resolveViolation(eventId: string): Promise<void> {
    if (this._noProject()) { return; }
    const result = await this._runTool('mark_drift_resolved', { project: this._projectName, event_id: eventId });
    if (result) { this._loadDriftHistory(); }
  }

  private async _viewDrift(eventId: string): Promise<void> {
    const logPath = path.join(os.homedir(), '.optima', 'drift_log.json');
    try {
      const raw = fs.readFileSync(logPath, 'utf8');
      const log = JSON.parse(raw) as { events: DriftEvent[] };
      const event = (log.events ?? []).find(e => e.id === eventId);
      if (!event) { this._output(`Event ${eventId} not found.`); return; }
      const lines = [
        `=== Drift Event ${event.id} ===`,
        `Commit:   ${event.commit_hash} — ${event.commit_message}`,
        `Time:     ${event.timestamp}`,
        `Severity: ${event.severity.toUpperCase()}`,
        `Summary:  ${event.summary}`,
        '',
        ...event.violations.map((v, i) =>
          `[${i + 1}] ${v.severity.toUpperCase()}: ${v.rule}\n    Evidence: ${v.evidence}\n    Fix: ${v.suggestion ?? 'n/a'}`
        ),
      ];
      this._output(lines.join('\n'), 'Drift Event');
    } catch (e) {
      this.logError('Reading drift log', e);
      this._output(`Error reading drift log: ${describeError(e)}`);
    }
  }

  /** Ask for a decision and reason, then call add_decision (the server writes the YAML). */
  private async _addDecision(): Promise<void> {
    if (this._noProject()) { return; }
    const decision = await vscode.window.showInputBox({ title: 'Optima: Add Decision', prompt: 'Decision summary' });
    if (!decision || !decision.trim()) { return; }
    const reason = await vscode.window.showInputBox({ title: 'Optima: Add Decision', prompt: 'Reason (optional)' });
    if (reason === undefined) { return; }
    const result = await this._runTool('add_decision', {
      project: this._projectName,
      decision: decision.trim(),
      reason: reason.trim(),
      made_by: os.userInfo().username,
    });
    if (result?.ok) { await this.refresh(); }
  }

  // ---------------------------------------------------------------------------
  // Change Log section
  // ---------------------------------------------------------------------------

  /** The workspace project's root (for the change-log watcher in extension.ts). */
  get projectRoot(): string | null { return this._projectPath; }

  /** Send today's counts and the latest rows to the sidebar. Cheap: reads the local log file. */
  updateChangeLog(): void {
    try {
      const name = this._projectName;
      const root = this._projectPath;
      const tracked = name ? isTracked(loadRegistry()[name]) : false;
      const dismissed = !!this._globalState?.get<boolean>(SidebarProvider.HOOK_BANNER_KEY, false);
      this._post('updateChangeLog', sidebarData(name, root, tracked, changeHookInstalled(root), dismissed));
    } catch (e) {
      this.logError('Change Log refresh', e);
    }
  }

  openChangeLog(): void {
    if (!this._projectName || !this._projectPath) {
      void vscode.window.showInformationMessage('Register this workspace with Optima to see its Change Log.');
      return;
    }
    ChangeLogPanel.show(this._projectName, this._projectPath, { clear: (p) => this._clearChangeLog(p) });
  }

  private async _toggleTracking(): Promise<void> {
    if (!this._projectName) { return; }
    const enabled = !isTracked(loadRegistry()[this._projectName]);
    const result = await this._runner.runTool('set_change_tracking', { project: this._projectName, enabled });
    if (!result.ok) { void vscode.window.showErrorMessage(`Optima: ${result.error ?? 'could not change tracking'}`); }
    this.updateChangeLog();
  }

  private async _clearChangeLog(project: string): Promise<boolean> {
    const pick = await vscode.window.showWarningMessage(
      `Delete the whole Change Log of ${project}? History and file snapshots are removed; this cannot be undone.`,
      { modal: true }, 'Clear history');
    if (pick !== 'Clear history') { return false; }
    const result = await this._runner.runTool('clear_change_log', { project });
    if (!result.ok) { void vscode.window.showErrorMessage(`Optima: ${result.error ?? 'could not clear the change log'}`); return false; }
    this.updateChangeLog();
    return true;
  }

  private async _installChangeHook(): Promise<void> {
    const pick = await vscode.window.showInformationMessage(
      'Install the Optima hook in your Claude Code user settings (~/.claude/settings.json)? Claude Code edits are then logged as confirmed. Existing settings are backed up and kept.',
      { modal: true }, 'Install');
    if (pick !== 'Install') { return; }
    const result = await this._runner.runTool('install_change_hook', { scope: 'user' });
    if (result.ok) {
      void vscode.window.showInformationMessage(result.output.split('\n')[0]);
    } else {
      void vscode.window.showErrorMessage(`Optima: ${result.error ?? 'could not install the hook'}`);
    }
    this.updateChangeLog();
  }

  private async _openFileAt(file: string, line: number): Promise<void> {
    if (!fs.existsSync(file)) { void vscode.window.showInformationMessage(`${path.basename(file)} no longer exists.`); return; }
    const doc = await vscode.workspace.openTextDocument(file);
    const l = Math.max(0, Math.min(line - 1, doc.lineCount - 1));
    await vscode.window.showTextDocument(doc, { selection: new vscode.Range(l, 0, l, 0), preview: false });
  }

  private _post(type: string, data: unknown): void {
    if (this._view?.webview) {
      this._view.webview.postMessage({ type, data });
    }
  }

  /** Render markdown in the extension host (markdown-it, html disabled) and send raw + HTML. */
  private _rendered(text: string, title: string): RenderedOutput {
    const raw = typeof text === 'string' ? text : String(text);
    let html = '';
    try {
      html = renderMarkdown(raw);
    } catch (e) {
      this._outputChannel.appendLine(`[Optima] markdown render failed: ${describeError(e)}`);
    }
    return { raw, html, title };
  }

  /** Show text in the OUTPUT panel. `title` names the "Open in panel" tab. */
  private _output(text: string, title = 'Output'): void {
    this._post('updateOutput', this._rendered(text, title));
  }

  /** Show a tool run result in the COMMANDS section (HTML only for successful output). */
  private _postResult(result: RunResult): void {
    const html = result.ok && result.output ? this._rendered(result.output, result.tool ?? 'Output').html : '';
    this._post('cmdResult', { ...result, html });
  }

  // ---------------------------------------------------------------------------
  // HTML
  // ---------------------------------------------------------------------------

  private _getHtmlContent(): string {
    const problem = this._runner.installProblem();
    if (problem) {
      this._outputChannel.appendLine(`[Optima] Not set up: ${problem}`);
      return this._getNotConfiguredHtml();
    }
    return this._getNormalHtml();
  }

  private _getNotConfiguredHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    padding: 16px 12px;
  }
  .setup-icon {
    font-size: 28px;
    margin-bottom: 12px;
    display: block;
    opacity: 0.7;
  }
  h2 {
    font-size: 13px;
    font-weight: bold;
    margin-bottom: 10px;
    color: var(--vscode-foreground);
  }
  p {
    font-size: 11px;
    line-height: 1.6;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 14px;
  }
  code {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 10px;
    background: var(--vscode-input-background);
    padding: 1px 4px;
    border-radius: 2px;
  }
  button {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none;
    border-radius: 2px;
    padding: 6px 12px;
    font-size: 11px;
    cursor: pointer;
    font-family: var(--vscode-font-family);
    width: 100%;
  }
  button:hover { background: var(--vscode-button-hoverBackground); }
</style>
</head>
<body>
<span class="setup-icon">&#x2B21;</span>
<h2>Optima Setup Needed</h2>
<p>Optima's Python environment wasn't found. Run the installer in your Optima folder, then reload VS Code.</p>
<p>
  On <strong>Windows</strong>: run <code>install.bat</code><br>
  On <strong>Mac/Linux</strong>: run <code>install.sh</code>
</p>
<button onclick="sendMsg('reloadWindow')">Reload Window</button>
<script>
var vscode = acquireVsCodeApi();
function sendMsg(type) { vscode.postMessage({ type: type }); }
</script>
</body>
</html>`;
  }

  private _getNormalHtml(): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-sideBar-background);
    overflow-x: hidden;
  }
  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 10px;
    background: var(--vscode-sideBarSectionHeader-background);
    border-bottom: 1px solid var(--vscode-sideBarSectionHeader-background);
    position: sticky;
    top: 0;
    z-index: 10;
  }
  .header .title { font-weight: bold; font-size: 11px; letter-spacing: 1px; }
  .section {
    border-bottom: 1px solid var(--vscode-sideBarSectionHeader-background);
    padding: 8px 10px;
  }
  .section-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 10px;
    font-weight: bold;
    letter-spacing: 0.8px;
    color: var(--vscode-descriptionForeground);
    margin-bottom: 6px;
    text-transform: uppercase;
  }
  .section-header .right { display: flex; align-items: center; gap: 6px; }
  .muted { color: var(--vscode-descriptionForeground); font-size: 11px; }
  .cl-row { padding: 3px 0; border-bottom: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.2)); cursor: pointer; font-size: 11px; }
  .cl-row:hover { background: var(--vscode-list-hoverBackground); }
  .cl-row .cl-file { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cl-row .cl-meta { color: var(--vscode-descriptionForeground); font-size: 10px; }
  .cl-tag { display: inline-block; margin-left: 4px; padding: 0 4px; border: 1px dashed var(--vscode-descriptionForeground);
    border-radius: 3px; font-size: 9px; font-style: italic; color: var(--vscode-descriptionForeground); }
  .cl-check { font-size: 9px; color: var(--vscode-descriptionForeground); }
  .cl-banner { border: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.35)); padding: 6px; margin-bottom: 6px; font-size: 11px; }
  .cl-banner-btns { display: flex; gap: 6px; margin-top: 4px; align-items: center; }
  .link-btn { background: none !important; color: var(--vscode-textLink-foreground) !important; padding: 0 !important; }
  .cl-paused { color: var(--vscode-editorWarning-foreground); }
  button {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none;
    border-radius: 2px;
    padding: 3px 8px;
    font-size: 11px;
    cursor: pointer;
    font-family: var(--vscode-font-family);
  }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.icon-btn {
    background: transparent;
    color: var(--vscode-foreground);
    padding: 2px 6px;
    font-size: 13px;
  }
  button.icon-btn:hover { background: var(--vscode-sideBarSectionHeader-background); }
  .primary-btn {
    width: 100%;
    padding: 5px;
    margin-top: 6px;
    font-size: 12px;
  }
  .project-name { font-weight: bold; font-size: 13px; margin-bottom: 2px; }
  .project-desc { color: var(--vscode-descriptionForeground); font-size: 11px; margin-bottom: 6px; }
  .status-badge {
    display: inline-block;
    font-size: 10px;
    padding: 1px 6px;
    border-radius: 8px;
    margin-left: 6px;
    vertical-align: middle;
  }
  .badge-active   { background: var(--vscode-testing-iconPassed, #3c9142); color: #fff; }
  .badge-planning { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .badge-on-hold  { background: var(--vscode-statusBarItem-warningBackground, #7d5c00); color: #fff; }
  .badge-complete { background: var(--vscode-descriptionForeground); color: var(--vscode-sideBar-background); }
  .progress-bar-wrap {
    background: var(--vscode-input-background);
    border-radius: 3px;
    height: 4px;
    margin: 4px 0 6px;
    overflow: hidden;
  }
  .progress-bar-fill { height: 100%; border-radius: 3px; transition: width 0.3s; }
  .fill-green  { background: var(--vscode-testing-iconPassed, #3c9142); }
  .fill-yellow { background: var(--vscode-statusBarItem-warningBackground, #7d5c00); }
  .fill-red    { background: var(--vscode-statusBarItem-errorBackground, #c72e0f); }
  .live-row { display: flex; align-items: center; gap: 6px; }
  .pulse-dot {
    width: 7px; height: 7px; border-radius: 50%;
    background: var(--vscode-testing-iconPassed, #3c9142);
    display: inline-block;
    animation: pulse 2s infinite;
  }
  .pulse-dot.warn { background: var(--vscode-statusBarItem-warningBackground, #7d5c00); }
  .pulse-dot.crit { background: var(--vscode-statusBarItem-errorBackground, #c72e0f); }
  @keyframes pulse { 0%,100%{opacity:1} 50%{opacity:0.3} }
  .last-scan { font-size: 10px; color: var(--vscode-descriptionForeground); margin-bottom: 6px; }
  .clean-msg { color: var(--vscode-testing-iconPassed, #3c9142); font-size: 11px; }
  .violation-item {
    font-size: 11px;
    padding: 4px 6px;
    margin: 2px 0;
    background: var(--vscode-input-background);
    border-radius: 2px;
    border-left: 3px solid var(--vscode-statusBarItem-warningBackground, #7d5c00);
  }
  .violation-item.crit { border-left-color: var(--vscode-statusBarItem-errorBackground, #c72e0f); }
  .violation-file { color: var(--vscode-descriptionForeground); font-size: 10px; }
  .violation-rule { font-weight: bold; }
  .sev-badge {
    display: inline-block;
    font-size: 9px;
    padding: 0 4px;
    border-radius: 6px;
    vertical-align: middle;
    margin-left: 4px;
  }
  .sev-critical { background: var(--vscode-statusBarItem-errorBackground, #c72e0f); color: #fff; }
  .sev-warning  { background: var(--vscode-statusBarItem-warningBackground, #7d5c00); color: #fff; }
  .sev-info     { background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .drift-item {
    font-size: 11px;
    padding: 5px 6px;
    margin: 3px 0;
    background: var(--vscode-input-background);
    border-radius: 2px;
  }
  .drift-hash { font-family: monospace; color: var(--vscode-descriptionForeground); }
  .drift-actions { display: flex; gap: 4px; margin-top: 3px; }
  .drift-actions button { padding: 1px 6px; font-size: 10px; }
  .collapsible { cursor: pointer; user-select: none; }
  .collapsible:hover { background: var(--vscode-sideBarSectionHeader-background); }
  .collapsible-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 4px 0;
    font-size: 11px;
    font-weight: bold;
  }
  .collapsible-content { padding: 2px 0 4px 8px; display: none; }
  .collapsible-content.open { display: block; }
  .spec-item { font-size: 11px; padding: 1px 0; }
  .spec-required { color: var(--vscode-testing-iconPassed, #3c9142); }
  .spec-prohibited { color: var(--vscode-statusBarItem-errorBackground, #c72e0f); }
  .spec-empty { color: var(--vscode-descriptionForeground); font-style: italic; }
  .actions-grid {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
    margin-top: 2px;
  }
  .actions-grid button { padding: 5px 4px; font-size: 11px; }
  .output-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 4px; }
  .output-header .btns { display: flex; gap: 4px; align-items: center; }
  .output-header .btns button { padding: 2px 6px; font-size: 10px; text-transform: none; font-weight: normal; letter-spacing: 0; }
  #output-content {
    background: var(--vscode-editor-background);
    color: var(--vscode-foreground);
    padding: 6px;
    border-radius: 2px;
    max-height: 220px;
    overflow: auto;
    border: 1px solid var(--vscode-input-border);
    animation: fadein 0.2s;
  }
  #output-content.raw, #cmd-output.raw { font-size: 10px; }
  #output-content.md, #cmd-output.md { font-size: 11px; }
${MARKDOWN_CSS}
  @keyframes fadein { from{opacity:0} to{opacity:1} }
  .count-badge {
    background: var(--vscode-badge-background);
    color: var(--vscode-badge-foreground);
    border-radius: 8px;
    padding: 0 5px;
    font-size: 10px;
    margin-left: 4px;
  }
  .decision-item { font-size: 11px; padding: 2px 0; color: var(--vscode-foreground); }
  .decision-meta { font-size: 10px; color: var(--vscode-descriptionForeground); }
  /* Commands section */
  .quick-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-bottom: 8px; }
  .quick-grid button { padding: 5px 4px; font-size: 11px; }
  button:disabled { opacity: 0.5; cursor: default; }
  .cmd-row { display: flex; gap: 4px; align-items: center; }
  .cmd-row select { flex: 1; min-width: 0; }
  select, .cmd-field input[type=text], .cmd-field input[type=number], .cmd-field textarea {
    width: 100%;
    background: var(--vscode-dropdown-background, var(--vscode-input-background));
    color: var(--vscode-dropdown-foreground, var(--vscode-input-foreground));
    border: 1px solid var(--vscode-dropdown-border, var(--vscode-input-border, transparent));
    border-radius: 2px;
    padding: 3px 4px;
    font-size: 11px;
    font-family: var(--vscode-font-family);
  }
  .cmd-field textarea { min-height: 48px; resize: vertical; }
  .cmd-desc { font-size: 11px; color: var(--vscode-descriptionForeground); margin: 6px 0; line-height: 1.4; }
  .cmd-flag { display: inline-block; font-size: 9px; padding: 0 5px; border-radius: 6px; margin-right: 4px;
    background: var(--vscode-badge-background); color: var(--vscode-badge-foreground); }
  .cmd-flag.warn { background: var(--vscode-statusBarItem-warningBackground, #7d5c00); color: #fff; }
  .cmd-field { margin: 5px 0; }
  .cmd-field label { display: block; font-size: 10px; font-weight: bold; margin-bottom: 2px; }
  .cmd-field .hint { font-size: 10px; color: var(--vscode-descriptionForeground); margin-top: 1px; }
  .cmd-status { display: flex; align-items: center; gap: 6px; font-size: 11px; margin: 6px 0 4px; min-height: 16px; }
  .cmd-status .ok { color: var(--vscode-testing-iconPassed, #3c9142); font-weight: bold; }
  .cmd-status .err { color: var(--vscode-errorForeground, #c72e0f); font-weight: bold; }
  .spinner { display: inline-block; width: 10px; height: 10px; border-radius: 50%;
    border: 2px solid var(--vscode-descriptionForeground); border-top-color: transparent;
    animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  #cmd-output {
    background: var(--vscode-editor-background);
    color: var(--vscode-foreground);
    padding: 6px;
    border-radius: 2px;
    max-height: 320px;
    overflow: auto;
    border: 1px solid var(--vscode-input-border, transparent);
  }
  .register-box { font-size: 11px; line-height: 1.5; }
</style>
</head>
<body>

<div class="header">
  <span class="title">&#x2B21; OPTIMA</span>
  <div class="header-actions">
    <button class="icon-btn" onclick="sendMsg('refresh')" title="Refresh">&#x21BA;</button>
  </div>
</div>

<!-- PROJECT -->
<div class="section" id="project-section">
  <div id="project-content"><p class="muted">Loading...</p></div>
</div>

<!-- COMMANDS (agent-free tool runner) -->
<div class="section" id="commands-section">
  <div class="section-header">
    <span>COMMANDS</span>
    <button class="icon-btn" id="cmd-refresh" title="Reload command list">&#x21BA;</button>
  </div>
  <div class="quick-grid">
    <button data-quick="health_check">Health</button>
    <button data-quick="get_session_context">Session Context</button>
    <button data-quick="detect_drift">Detect Drift</button>
    <button data-quick="sync_all_agents">Sync All Agents</button>
  </div>
  <div class="cmd-row">
    <select id="cmd-select" title="Optima command"><option value="">Loading commands...</option></select>
  </div>
  <div id="cmd-desc" class="cmd-desc"></div>
  <div id="cmd-params"></div>
  <button id="cmd-run" class="primary-btn" disabled>Run</button>
  <div class="cmd-status" id="cmd-status"></div>
  <div class="output-header" id="cmd-output-header" style="display:none">
    <span class="muted" style="font-size:10px">RESULT</span>
    <div class="btns">
      <span class="seg"><button data-view="rendered" title="Show formatted output">Rendered</button><button data-view="raw" title="Show raw markdown">Raw</button></span>
      <button data-copy="cmd" title="Copy raw markdown">Copy</button>
      <button data-open="cmd" title="Open in panel">&#x2197;</button>
    </div>
  </div>
  <div id="cmd-output" class="raw" style="display:none"></div>
</div>

<!-- LIVE SPEC MONITOR -->
<div class="section">
  <div class="section-header">
    <span>LIVE SPEC MONITOR</span>
    <div class="right live-row">
      <span class="pulse-dot" id="pulse-dot"></span>
      <span style="font-size:10px">LIVE</span>
    </div>
  </div>
  <div class="last-scan" id="last-scan">Last scan: never</div>
  <div id="violations-content"><p class="muted">Save a source file to check it against tech_stack.prohibited (no AI).</p></div>
</div>

<!-- COMMIT DRIFT -->
<div class="section">
  <div class="section-header">
    <span>COMMIT DRIFT</span>
    <button onclick="sendMsg('runDriftCheck')">[ Check ]</button>
  </div>
  <div id="drift-last-checked" class="muted" style="font-size:10px;margin-bottom:4px"></div>
  <div id="drift-content"><p class="muted">Not checked yet.</p></div>
</div>

<!-- CHANGE LOG -->
<div class="section" id="changelog-section">
  <div class="section-header">
    <span>CHANGE LOG</span>
    <div class="right">
      <button id="cl-toggle" title="Pause or resume change tracking for this project">Pause</button>
      <button id="cl-open" title="Open the full Change Log">Open full log</button>
    </div>
  </div>
  <div id="cl-banner" class="cl-banner" style="display:none">
    <div>Record Claude Code edits as <strong>confirmed</strong> AI changes.</div>
    <div class="cl-banner-btns">
      <button id="cl-install">Install Claude Code hook (recommended)</button>
      <button id="cl-dismiss" class="link-btn">Not now</button>
    </div>
  </div>
  <div id="cl-counts" class="muted" style="margin-bottom:4px"></div>
  <div id="cl-rows"><p class="muted">No changes recorded yet.</p></div>
</div>

<!-- SPEC EXPLORER -->
<div class="section">
  <div class="section-header">
    <span>SPEC</span>
    <button onclick="sendMsg('openSpec')">[ Edit ]</button>
  </div>
  <div id="spec-content"><p class="muted">No spec loaded.</p></div>
</div>

<!-- QUICK ACTIONS -->
<div class="section">
  <div class="section-header"><span>QUICK ACTIONS</span></div>
  <div class="actions-grid">
    <button id="btn-add-decision" onclick="runAction('addDecision')">&#x271A; Add Decision</button>
    <button id="btn-validate"     onclick="runAction('validateSpec')">&#x2714; Validate</button>
    <button id="btn-export"       onclick="runAction('exportSpec')">&#x2191; Export</button>
    <button id="btn-sync"         onclick="runAction('syncClaudeMd')">&#x27F3; Sync CLAUDE.md</button>
  </div>
</div>

<!-- OUTPUT PANEL -->
<div class="section">
  <div class="output-header section-header">
    <span>OUTPUT</span>
    <div class="btns">
      <span class="seg"><button data-view="rendered" title="Show formatted output">Rendered</button><button data-view="raw" title="Show raw markdown">Raw</button></span>
      <button data-copy="main" title="Copy raw markdown">Copy</button>
      <button data-open="main" title="Open in panel">&#x2197;</button>
      <button onclick="clearOutput()" title="Clear">&#x2715;</button>
    </div>
  </div>
  <div id="output-content" class="raw">Ready.</div>
</div>

<script>
try {
  var vscode = acquireVsCodeApi();
  var state = {
    spec: null,
    drift: { events: [], lastChecked: null },
    violations: [],
    lastScanTime: null,
    registration: null
  };

  function sendMsg(type, extra) {
    var msg = Object.assign({ type: type }, extra || {});
    vscode.postMessage(msg);
  }

  function runAction(type) {
    var btnMap = {
      addDecision: 'btn-add-decision',
      validateSpec: 'btn-validate',
      exportSpec: 'btn-export',
      syncClaudeMd: 'btn-sync'
    };
    var btnId = btnMap[type];
    if (btnId) {
      var btn = document.getElementById(btnId);
      if (btn) { btn.textContent = '...'; btn.disabled = true; }
    }
    sendMsg(type);
    setTimeout(function() {
      if (btnId) {
        var btn2 = document.getElementById(btnId);
        if (btn2) {
          btn2.disabled = false;
          var labels = {
            addDecision: '&#x271A; Add Decision',
            validateSpec: '&#x2714; Validate',
            exportSpec: '&#x2191; Export',
            syncClaudeMd: '&#x27F3; Sync CLAUDE.md'
          };
          btn2.innerHTML = labels[type] || type;
        }
      }
    }, 3000);
  }

  setInterval(function() { updateLastScanDisplay(); }, 30000);

  window.addEventListener('message', function(event) {
    var msg = event.data;
    console.log('[Optima webview] received message:', msg.type);
    if (msg.type === 'updateSpec' || msg.type === 'updateProject') {
      state.spec = msg.data;
      renderProject();
      renderSpecExplorer();
      var sec = document.getElementById('project-content');
      console.log('[Optima webview] project-content innerHTML length:', sec ? sec.innerHTML.length : 'element not found');
    } else if (msg.type === 'ping') {
      console.log('[Optima webview] ping received:', msg.data);
    } else if (msg.type === 'updateDrift') {
      state.drift = msg.data;
      renderDrift();
    } else if (msg.type === 'updateLiveViolations') {
      state.violations = msg.data || [];
      state.lastScanTime = Date.now();
      renderViolations();
      updateLastScanDisplay();
    } else if (msg.type === 'updateOutput') {
      setOutput(msg.data || {});
      resetActionButtons();
    } else if (msg.type === 'registration') {
      state.registration = msg.data;
      if (!state.spec) { renderProject(); }
    } else if (msg.type === 'updateChangeLog') {
      renderChangeLog(msg.data || {});
    } else if (msg.type === 'cmdTools') {
      cmdRenderTools(msg.data || {});
    } else if (msg.type === 'cmdRunning') {
      cmdSetRunning(true, msg.data && msg.data.tool);
    } else if (msg.type === 'cmdResult') {
      cmdShowResult(msg.data || {});
    }
  });

  // ---------------- Commands section ----------------
  var cmd = { tools: [], prefills: {}, running: false };
  var LONG_TEXT_PARAMS = ['content', 'reason', 'note', 'decision'];

  function cmdFind(name) {
    for (var i = 0; i < cmd.tools.length; i++) { if (cmd.tools[i].name === name) { return cmd.tools[i]; } }
    return null;
  }

  function cmdClear(el) { while (el && el.firstChild) { el.removeChild(el.firstChild); } }

  function cmdRenderTools(data) {
    cmd.tools = data.tools || [];
    cmd.prefills = data.prefills || {};
    var sel = document.getElementById('cmd-select');
    var prev = sel.value;
    cmdClear(sel);
    var ph = document.createElement('option');
    ph.value = '';
    ph.textContent = data.error ? 'Could not load commands' : 'Choose a command (' + cmd.tools.length + ')';
    sel.appendChild(ph);
    var groups = {};
    var order = [];
    cmd.tools.forEach(function(t) {
      if (!groups[t.category]) { groups[t.category] = []; order.push(t.category); }
      groups[t.category].push(t);
    });
    order.forEach(function(cat) {
      var g = document.createElement('optgroup');
      g.label = cat;
      groups[cat].forEach(function(t) {
        var o = document.createElement('option');
        o.value = t.name;
        o.textContent = t.name + (t.writes ? '  (modifies files)' : '');
        g.appendChild(o);
      });
      sel.appendChild(g);
    });
    if (prev && cmdFind(prev)) { sel.value = prev; }
    var quick = document.querySelectorAll('[data-quick]');
    for (var i = 0; i < quick.length; i++) {
      quick[i].disabled = cmd.running || !cmdFind(quick[i].getAttribute('data-quick'));
    }
    cmdRenderParams();
    if (data.error) { cmdShowResult({ ok: false, tool: null, output: '', error: data.error, duration_ms: 0 }); }
  }

  function cmdRenderParams() {
    var sel = document.getElementById('cmd-select');
    var t = cmdFind(sel.value);
    var desc = document.getElementById('cmd-desc');
    var box = document.getElementById('cmd-params');
    var run = document.getElementById('cmd-run');
    cmdClear(desc);
    cmdClear(box);
    run.disabled = !t || cmd.running;
    if (!t) { return; }
    if (t.writes) { var f1 = document.createElement('span'); f1.className = 'cmd-flag warn'; f1.textContent = 'modifies files'; desc.appendChild(f1); }
    if (t.needs_groq) { var f2 = document.createElement('span'); f2.className = 'cmd-flag'; f2.textContent = 'AI (Groq)'; desc.appendChild(f2); }
    if (t.long_running) { var f3 = document.createElement('span'); f3.className = 'cmd-flag'; f3.textContent = 'may be slow'; desc.appendChild(f3); }
    desc.appendChild(document.createTextNode(t.summary || t.description || ''));
    var pre = cmd.prefills[t.name] || {};
    t.params.forEach(function(p) {
      var wrap = document.createElement('div');
      wrap.className = 'cmd-field';
      var id = 'cmdp-' + p.name;
      var label = document.createElement('label');
      label.htmlFor = id;
      label.textContent = p.name + (p.required ? ' *' : '');
      wrap.appendChild(label);
      var input;
      var hasDefault = !p.required && p.default !== null && p.default !== undefined && p.default !== '';
      if (p.enum && p.enum.length) {
        input = document.createElement('select');
        if (!p.required) {
          var d = document.createElement('option');
          d.value = '';
          d.textContent = hasDefault ? '(default: ' + p.default + ')' : '(default)';
          input.appendChild(d);
        }
        p.enum.forEach(function(v) {
          var o = document.createElement('option');
          o.value = v;
          o.textContent = v;
          input.appendChild(o);
        });
        if (pre[p.name] && p.enum.indexOf(pre[p.name]) >= 0) { input.value = pre[p.name]; }
      } else if (p.type === 'boolean') {
        input = document.createElement('input');
        input.type = 'checkbox';
        input.checked = !!p.default;
      } else if (LONG_TEXT_PARAMS.indexOf(p.name) >= 0) {
        input = document.createElement('textarea');
        input.value = pre[p.name] || '';
      } else {
        input = document.createElement('input');
        input.type = (p.type === 'integer' || p.type === 'number') ? 'number' : 'text';
        input.value = pre[p.name] || '';
      }
      if (hasDefault && input.tagName !== 'SELECT') { input.placeholder = 'default: ' + p.default; }
      input.id = id;
      input.title = p.description || p.name;
      wrap.appendChild(input);
      if (p.description) {
        var hint = document.createElement('div');
        hint.className = 'hint';
        hint.textContent = p.description;
        wrap.appendChild(hint);
      }
      box.appendChild(wrap);
    });
  }

  function cmdCollectArgs(t) {
    var args = {};
    var problems = [];
    t.params.forEach(function(p) {
      var el = document.getElementById('cmdp-' + p.name);
      if (!el) { return; }
      if (p.type === 'boolean') { args[p.name] = !!el.checked; return; }
      var v = String(el.value || '').trim();
      if (v === '') {
        if (p.required) { problems.push(p.name + ' is required'); }
        return;
      }
      if (p.type === 'integer' || p.type === 'number') {
        var n = Number(v);
        if (isNaN(n) || (p.type === 'integer' && Math.floor(n) !== n)) { problems.push(p.name + ' must be a number'); return; }
        args[p.name] = n;
      } else {
        args[p.name] = v;
      }
    });
    return { args: args, problems: problems };
  }

  function cmdSetRunning(on, toolName) {
    cmd.running = on;
    var run = document.getElementById('cmd-run');
    var sel = document.getElementById('cmd-select');
    var quick = document.querySelectorAll('[data-quick]');
    for (var i = 0; i < quick.length; i++) { quick[i].disabled = on || !cmdFind(quick[i].getAttribute('data-quick')); }
    sel.disabled = on;
    run.disabled = on || !cmdFind(sel.value);
    run.textContent = on ? 'Running...' : 'Run';
    if (on) {
      var st = document.getElementById('cmd-status');
      cmdClear(st);
      var sp = document.createElement('span');
      sp.className = 'spinner';
      st.appendChild(sp);
      st.appendChild(document.createTextNode('Running ' + (toolName || '') + '...'));
    }
  }

  function cmdShowResult(r) {
    cmdSetRunning(false);
    var st = document.getElementById('cmd-status');
    cmdClear(st);
    if (r.cancelled) { st.appendChild(document.createTextNode('Cancelled.')); return; }
    var mark = document.createElement('span');
    mark.className = r.ok ? 'ok' : 'err';
    mark.textContent = r.ok ? '✓' : '✗';
    st.appendChild(mark);
    var info = ' ' + (r.tool || 'Optima') + (r.duration_ms ? ' · ' + (r.duration_ms >= 1000 ? (r.duration_ms / 1000).toFixed(1) + 's' : r.duration_ms + ' ms') : '');
    st.appendChild(document.createTextNode(info));
    var out = document.getElementById('cmd-output');
    outputs.cmd = r.ok
      ? { raw: r.output || '(no output)', html: r.html || '', title: r.tool || 'Output' }
      : { raw: r.error || 'Unknown error', html: '', title: r.tool || 'Output' };
    paintOutput('cmd');
    out.style.display = 'block';
    document.getElementById('cmd-output-header').style.display = 'flex';
    out.scrollTop = 0;
  }

  function cmdRunSelected() {
    if (cmd.running) { return; }
    var t = cmdFind(document.getElementById('cmd-select').value);
    if (!t) { return; }
    var c = cmdCollectArgs(t);
    if (c.problems.length) {
      cmdShowResult({ ok: false, tool: t.name, output: '', error: c.problems.join('; '), duration_ms: 0 });
      return;
    }
    cmdSetRunning(true, t.name);
    sendMsg('cmdRun', { tool: t.name, args: c.args });
  }

  function cmdRunQuick(name) {
    if (cmd.running || !cmdFind(name)) { return; }
    cmdSetRunning(true, name);
    sendMsg('cmdQuick', { tool: name });
  }

  document.getElementById('cmd-select').addEventListener('change', cmdRenderParams);
  document.getElementById('cmd-run').addEventListener('click', cmdRunSelected);
  document.getElementById('cmd-refresh').addEventListener('click', function() {
    var sel = document.getElementById('cmd-select');
    cmdClear(sel);
    var o = document.createElement('option');
    o.value = '';
    o.textContent = 'Loading commands...';
    sel.appendChild(o);
    sendMsg('cmdLoadTools', { force: true });
  });
  // ---------------- Rendered output (shared by RESULT and OUTPUT) ----------------
  // html is rendered by markdown-it in the extension host with raw HTML disabled.
  // Copy always sends the raw markdown; the view mode is remembered in webview state.
  var savedState = vscode.getState() || {};
  var viewMode = savedState.viewMode === 'raw' ? 'raw' : 'rendered';
  var OUT_IDS = { main: 'output-content', cmd: 'cmd-output' };
  var outputs = {
    main: { raw: 'Ready.', html: '', title: 'Output' },
    cmd: { raw: '', html: '', title: 'Output' }
  };

  function paintOutput(key) {
    var el = document.getElementById(OUT_IDS[key]);
    var o = outputs[key];
    if (!el || !o) { return; }
    if (viewMode === 'rendered' && o.html) {
      el.className = 'md';
      el.innerHTML = o.html;
    } else {
      el.className = 'raw';
      el.textContent = o.raw;
    }
  }

  function paintToggles() {
    var btns = document.querySelectorAll('[data-view]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-view') === viewMode);
    }
  }

  function setViewMode(mode) {
    viewMode = mode === 'raw' ? 'raw' : 'rendered';
    var st = vscode.getState() || {};
    st.viewMode = viewMode;
    vscode.setState(st);
    paintToggles();
    paintOutput('main');
    paintOutput('cmd');
  }

  (function() {
    var views = document.querySelectorAll('[data-view]');
    for (var i = 0; i < views.length; i++) {
      views[i].addEventListener('click', function(ev) { setViewMode(ev.currentTarget.getAttribute('data-view')); });
    }
    var copies = document.querySelectorAll('[data-copy]');
    for (var j = 0; j < copies.length; j++) {
      copies[j].addEventListener('click', function(ev) {
        var o = outputs[ev.currentTarget.getAttribute('data-copy')];
        if (o && o.raw) { sendMsg('copyText', { text: o.raw }); }
      });
    }
    var opens = document.querySelectorAll('[data-open]');
    for (var k = 0; k < opens.length; k++) {
      opens[k].addEventListener('click', function(ev) {
        var o = outputs[ev.currentTarget.getAttribute('data-open')];
        if (o && o.raw) { sendMsg('openPanel', { text: o.raw, title: o.title }); }
      });
    }
    paintToggles();
  })();

  // Links in rendered output: never navigate the webview; ask the extension to open http(s) only.
  document.addEventListener('click', function(ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a') : null;
    if (!a) { return; }
    ev.preventDefault();
    var href = a.getAttribute('href') || '';
    if (/^https?:/i.test(href)) { sendMsg('openLink', { href: href }); }
  });
  (function() {
    var quick = document.querySelectorAll('[data-quick]');
    for (var i = 0; i < quick.length; i++) {
      (function(btn) {
        btn.disabled = true;
        btn.addEventListener('click', function() { cmdRunQuick(btn.getAttribute('data-quick')); });
      })(quick[i]);
    }
  })();

  function resetActionButtons() {
    var defs = [
      ['btn-add-decision', '&#x271A; Add Decision'],
      ['btn-validate',     '&#x2714; Validate'],
      ['btn-export',       '&#x2191; Export'],
      ['btn-sync',         '&#x27F3; Sync CLAUDE.md']
    ];
    defs.forEach(function(d) {
      var el = document.getElementById(d[0]);
      if (el) { el.disabled = false; el.innerHTML = d[1]; }
    });
  }

  function renderProject() {
    var el = document.getElementById('project-content');
    if (!el) { return; }
    if (!state.spec) {
      var reg = state.registration;
      if (reg && !reg.hasWorkspace) {
        el.innerHTML = '<p class="muted">Open a folder in VS Code to use Optima with a project.</p>';
        return;
      }
      if (reg && reg.registered) {
        el.innerHTML = '<p class="muted">Loading project ' + esc(reg.name) + '...</p>';
        return;
      }
      el.innerHTML =
        '<div class="register-box">' +
          '<p class="muted">This workspace' + (reg && reg.folderName ? ' (<b>' + esc(reg.folderName) + '</b>)' : '') +
          ' is not registered with Optima yet.</p>' +
          '<button class="primary-btn" id="btn-register-ws">Register this workspace</button>' +
        '</div>';
      var rb = document.getElementById('btn-register-ws');
      if (rb) { rb.addEventListener('click', function() { sendMsg('registerWorkspace'); }); }
      return;
    }
    var d = state.spec;
    var raw = d.spec || {};
    var proj = raw.project || {};
    var name = d.name || proj.name || 'Unknown';
    var desc = proj.description || '';
    var status = proj.status || 'planning';
    var badgeClass = 'badge-' + status.replace('-', '-').replace(' ', '-');

    var coverage = calcCoverage(raw);
    var fillClass = coverage >= 80 ? 'fill-green' : coverage >= 50 ? 'fill-yellow' : 'fill-red';

    el.innerHTML =
      '<div class="project-name">' + esc(name) +
        '<span class="status-badge ' + esc(badgeClass) + '">' + esc(status) + '</span>' +
      '</div>' +
      (desc ? '<div class="project-desc">' + esc(desc) + '</div>' : '') +
      '<div class="progress-bar-wrap"><div class="progress-bar-fill ' + fillClass + '" style="width:' + coverage + '%"></div></div>' +
      '<div class="muted" style="font-size:10px;margin-bottom:4px">Spec coverage: ' + coverage + '%</div>' +
      '<button class="primary-btn" onclick="sendMsg(&apos;loadSessionContext&apos;)">Load Session Context</button>';
  }

  function calcCoverage(raw) {
    if (!raw) { return 0; }
    var areas = ['goals', 'tech_stack', 'architecture', 'features', 'conventions'];
    var filled = areas.filter(function(k) {
      var v = raw[k];
      if (!v) { return false; }
      if (typeof v === 'object') {
        return Object.keys(v).some(function(kk) {
          var arr = v[kk];
          return Array.isArray(arr) ? arr.length > 0 : !!arr;
        });
      }
      return true;
    });
    return Math.round((filled.length / areas.length) * 100);
  }

  function renderViolations() {
    var el = document.getElementById('violations-content');
    var dot = document.getElementById('pulse-dot');
    if (!el) { return; }
    var viols = state.violations || [];
    if (viols.length === 0) {
      if (dot) { dot.className = 'pulse-dot'; }
      el.innerHTML = '<p class="clean-msg">&#x2713; Last saved file follows tech_stack.prohibited</p>';
      return;
    }
    var hasCrit = viols.some(function(v) { return v.severity === 'critical'; });
    if (dot) { dot.className = hasCrit ? 'pulse-dot crit' : 'pulse-dot warn'; }
    var html = '';
    viols.slice(0, 15).forEach(function(v) {
      html += '<div class="violation-item ' + (v.severity === 'critical' ? 'crit' : '') + '">' +
        '<div class="violation-file">' + esc(v.file) + ':' + v.line + '</div>' +
        '<div class="violation-rule">' + esc(v.rule) +
          '<span class="sev-badge sev-' + esc(v.severity) + '">' + esc(v.severity) + '</span>' +
        '</div>' +
        '<div class="muted" style="font-size:10px">' + esc(v.evidence) + '</div>' +
      '</div>';
    });
    el.innerHTML = html;
  }

  function renderDrift() {
    var lcEl = document.getElementById('drift-last-checked');
    var el = document.getElementById('drift-content');
    if (!el) { return; }
    var d = state.drift || {};
    if (d.lastChecked && lcEl) {
      lcEl.textContent = 'Last checked: ' + new Date(d.lastChecked).toLocaleTimeString();
    }
    var events = d.events || [];
    var unresolved = events.filter(function(e) { return !e.resolved; });
    if (unresolved.length === 0) {
      el.innerHTML = '<p class="clean-msg">&#x2713; No unresolved violations</p>';
      return;
    }
    var html = '';
    unresolved.slice(0, 10).forEach(function(e) {
      var date = e.timestamp ? e.timestamp.slice(0, 10) : '';
      var msg = e.commit_message ? e.commit_message.split('\\n')[0].slice(0, 50) : '';
      html += '<div class="drift-item">' +
        '<div><span class="drift-hash">' + esc(e.commit_hash) + '</span> ' + esc(msg) +
          '<span class="sev-badge sev-' + esc(e.severity) + '">' + esc(e.severity) + '</span>' +
        '</div>' +
        '<div class="muted" style="font-size:10px">' + esc(date) + ' &#x2014; ' + esc(e.summary) + '</div>' +
        '<div class="drift-actions">' +
          '<button onclick="viewDrift(&apos;' + esc(e.id) + '&apos;)">View</button>' +
          '<button onclick="resolveDrift(&apos;' + esc(e.id) + '&apos;)">Resolve</button>' +
        '</div>' +
      '</div>';
    });
    el.innerHTML = html;
  }

  // ---------------- Change Log section ----------------
  function renderChangeLog(d) {
    var tog = document.getElementById('cl-toggle');
    var counts = document.getElementById('cl-counts');
    var rowsEl = document.getElementById('cl-rows');
    var banner = document.getElementById('cl-banner');
    if (!rowsEl) { return; }
    if (!d.project) {
      tog.style.display = 'none';
      counts.textContent = '';
      banner.style.display = 'none';
      rowsEl.innerHTML = '<p class="muted">Register this workspace to record who changes what.</p>';
      return;
    }
    tog.style.display = '';
    tog.textContent = d.tracked ? 'Pause' : 'Resume';
    banner.style.display = d.showHookBanner ? '' : 'none';
    var t = d.today || { user: 0, ai: 0, likely: 0 };
    counts.innerHTML = (d.tracked ? '' : '<span class="cl-paused">&#x23F8; Paused. </span>') +
      'Today: User ' + t.user + ' &#xB7; AI Agent ' + t.ai + (t.likely ? ' (' + t.likely + ' likely)' : '');
    var rows = d.rows || [];
    if (!rows.length) { rowsEl.innerHTML = '<p class="muted">No changes recorded yet.</p>'; return; }
    var html = '';
    rows.forEach(function(r, i) {
      var who = r.likely ? 'AI Agent<span class="cl-tag" title="Inferred">likely</span>'
        : (r.editor === 'User' ? 'User' : esc(r.editor) + ' <span class="cl-check" title="Confirmed">&#x2713;</span>');
      html += '<div class="cl-row" data-cl="' + i + '" title="' + (r.deleted ? 'File deleted' : 'Open at line ' + r.line) + '">' +
        '<div class="cl-file">' + esc(r.file) + '</div>' +
        '<div class="cl-meta">' + who + ' &#xB7; ' + esc(r.time) + ' &#xB7; ' + esc(r.lines) + ' &#xB7; ' + esc(r.pm) + '</div></div>';
    });
    rowsEl.innerHTML = html;
    var items = rowsEl.querySelectorAll('[data-cl]');
    for (var k = 0; k < items.length; k++) {
      items[k].addEventListener('click', function(ev) {
        var r = rows[+ev.currentTarget.getAttribute('data-cl')];
        if (r && !r.deleted) { sendMsg('clOpenFile', { text: r.file, title: String(r.line) }); }
      });
    }
  }
  document.getElementById('cl-toggle').addEventListener('click', function() { sendMsg('clToggle'); });
  document.getElementById('cl-open').addEventListener('click', function() { sendMsg('clOpenFull'); });
  document.getElementById('cl-install').addEventListener('click', function() { sendMsg('clInstallHook'); });
  document.getElementById('cl-dismiss').addEventListener('click', function() { sendMsg('clDismissBanner'); });

  function viewDrift(id) { sendMsg('viewDrift', { eventId: id }); }
  function resolveDrift(id) { sendMsg('resolveViolation', { eventId: id }); }

  function renderSpecExplorer() {
    var el = document.getElementById('spec-content');
    if (!el || !state.spec) { return; }
    var raw = (state.spec && state.spec.spec) || {};
    var html = '';

    html += makeCollapsible('Goals', renderGoals(raw.goals));
    html += makeCollapsible('Tech Stack', renderTechStack(raw.tech_stack));
    html += makeCollapsible('Architecture', renderArch(raw.architecture));
    html += makeCollapsible('Features', renderFeatures(raw.features));
    html += makeCollapsible('Decisions', renderDecisions(raw.architecture), decisionCount(raw));
    html += makeCollapsible('Conventions', renderConventions(raw.conventions));

    el.innerHTML = html;
  }

  function makeCollapsible(title, content, badge) {
    var id = 'col-' + title.toLowerCase().replace(/\s/g, '-');
    var badgeHtml = badge ? '<span class="count-badge">' + badge + '</span>' : '';
    return '<div class="collapsible" onclick="toggleCol(&apos;' + id + '&apos;)">' +
      '<div class="collapsible-header"><span>' + title + badgeHtml + '</span><span>&#x25BE;</span></div>' +
    '</div>' +
    '<div class="collapsible-content" id="' + id + '">' + content + '</div>';
  }

  function toggleCol(id) {
    var el = document.getElementById(id);
    if (el) { el.className = el.className.includes('open') ? 'collapsible-content' : 'collapsible-content open'; }
  }

  function renderGoals(goals) {
    if (!goals) { return '<p class="spec-empty">Not defined</p>'; }
    var items = [];
    (goals.primary || []).forEach(function(g) { items.push('<div class="spec-item">' + esc(g) + '</div>'); });
    (goals.secondary || []).forEach(function(g) { items.push('<div class="spec-item muted">' + esc(g) + '</div>'); });
    return items.length ? items.join('') : '<p class="spec-empty">Not defined</p>';
  }

  function renderTechStack(ts) {
    if (!ts) { return '<p class="spec-empty">Not defined</p>'; }
    var html = '';
    if (ts.required && ts.required.length) {
      html += '<div class="muted" style="font-size:10px;margin-top:2px">Required</div>';
      ts.required.forEach(function(r) { html += '<div class="spec-item spec-required">&#x2713; ' + esc(r) + '</div>'; });
    }
    if (ts.prohibited && ts.prohibited.length) {
      html += '<div class="muted" style="font-size:10px;margin-top:4px">Prohibited</div>';
      ts.prohibited.forEach(function(p) { html += '<div class="spec-item spec-prohibited">&#x2717; ' + esc(p) + '</div>'; });
    }
    return html || '<p class="spec-empty">Not defined</p>';
  }

  function renderArch(arch) {
    if (!arch) { return '<p class="spec-empty">Not defined</p>'; }
    var html = '';
    if (arch.pattern) { html += '<div class="spec-item">' + esc(arch.pattern) + '</div>'; }
    if (arch.constraints && arch.constraints.length) {
      html += '<div class="muted" style="font-size:10px;margin-top:4px">Constraints</div>';
      arch.constraints.forEach(function(c) { html += '<div class="spec-item">&#x2022; ' + esc(c) + '</div>'; });
    }
    return html || '<p class="spec-empty">Not defined</p>';
  }

  function renderFeatures(feat) {
    if (!feat) { return '<p class="spec-empty">Not defined</p>'; }
    var html = '';
    if (feat.in_scope && feat.in_scope.length) {
      html += '<div class="muted" style="font-size:10px">In scope</div>';
      feat.in_scope.forEach(function(f) { html += '<div class="spec-item spec-required">&#x2713; ' + esc(f) + '</div>'; });
    }
    if (feat.out_of_scope && feat.out_of_scope.length) {
      html += '<div class="muted" style="font-size:10px;margin-top:4px">Out of scope</div>';
      feat.out_of_scope.forEach(function(f) { html += '<div class="spec-item spec-prohibited">&#x2717; ' + esc(f) + '</div>'; });
    }
    return html || '<p class="spec-empty">Not defined</p>';
  }

  function decisionCount(raw) {
    var d = raw && raw.architecture && raw.architecture.decisions;
    return (d && d.length) ? d.length : 0;
  }

  function renderDecisions(arch) {
    if (!arch || !arch.decisions || !arch.decisions.length) { return '<p class="spec-empty">Not defined</p>'; }
    return arch.decisions.map(function(d, i) {
      if (typeof d === 'string') { return '<div class="decision-item">' + (i+1) + '. ' + esc(d) + '</div>'; }
      return '<div class="decision-item">' + (i+1) + '. ' + esc(d.decision || '') +
        '<div class="decision-meta">' +
          (d.date ? d.date + ' ' : '') +
          (d.made_by ? '&#x2014; ' + esc(d.made_by) : '') +
          (d.reason ? '<br>' + esc(d.reason) : '') +
        '</div>' +
      '</div>';
    }).join('');
  }

  function renderConventions(conv) {
    if (!conv) { return '<p class="spec-empty">Not defined</p>'; }
    var items = [];
    (conv.naming || []).forEach(function(c) { items.push('<div class="spec-item">&#x2022; ' + esc(c) + '</div>'); });
    (conv.file_structure || []).forEach(function(c) { items.push('<div class="spec-item">&#x2022; ' + esc(c) + '</div>'); });
    (conv.other || []).forEach(function(c) { items.push('<div class="spec-item">&#x2022; ' + esc(c) + '</div>'); });
    return items.length ? items.join('') : '<p class="spec-empty">Not defined</p>';
  }

  function updateLastScanDisplay() {
    var el = document.getElementById('last-scan');
    if (!el) { return; }
    if (!state.lastScanTime) { el.textContent = 'Last scan: never'; return; }
    var sec = Math.floor((Date.now() - state.lastScanTime) / 1000);
    el.textContent = sec < 60 ? 'Last scan: ' + sec + 's ago' : 'Last scan: ' + Math.floor(sec/60) + 'm ago';
  }

  function setOutput(data) {
    var el = document.getElementById('output-content');
    if (!el) { return; }
    outputs.main = typeof data === 'string'
      ? { raw: data, html: '', title: 'Output' }
      : { raw: data.raw || '', html: data.html || '', title: data.title || 'Output' };
    paintOutput('main');
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = 'fadein 0.2s';
    el.scrollTop = 0;
  }

  function clearOutput() {
    outputs.main = { raw: '', html: '', title: 'Output' };
    paintOutput('main');
  }

  function esc(s) {
    if (s == null) { return ''; }
    return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  // Signal to the extension host that the webview JS is ready to receive messages.
  vscode.postMessage({ type: 'webviewReady' });
  console.log('[Optima webview] webviewReady sent');
} catch(e) {
  console.error('[Optima webview] Script error:', e);
  if (typeof vscode !== 'undefined') { vscode.postMessage({ type: 'webviewError', text: String(e && e.stack || e) }); }
}
window.addEventListener('error', function(ev) {
  if (typeof vscode !== 'undefined') { vscode.postMessage({ type: 'webviewError', text: String(ev.message) + ' (' + ev.filename + ':' + ev.lineno + ')' }); }
});
</script>
</body>
</html>`;
  }
}
