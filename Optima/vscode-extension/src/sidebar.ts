import * as vscode from 'vscode';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { OptimaClient, Violation } from './optima_client';
import { OptimaStatusBar } from './status_bar';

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

  constructor(
    private readonly _client: OptimaClient,
    private readonly _statusBar: OptimaStatusBar,
  ) {
    this._outputChannel = vscode.window.createOutputChannel('Optima');
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = this._getHtmlContent();

    webviewView.onDidDispose(() => { this._view = undefined; });

    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) { this.refresh().catch(() => undefined); }
    });

    webviewView.webview.onDidReceiveMessage(async (msg: { type: string; eventId?: string }) => {
      switch (msg.type) {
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
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Public API consumed by extension.ts
  // ---------------------------------------------------------------------------

  async refresh(): Promise<void> {
    this._detectProject();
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
      const specPath = path.join(this._projectPath!, 'trackpilot.yaml');
      this._outputChannel.appendLine('[Optima] Looking for spec at: ' + specPath);
      const spec = await this._client.getSpecJson(this._projectPath!);
      this._outputChannel.appendLine('[Optima] spec keys found: ' + Object.keys(spec).join(', '));
      this._post('updateSpec', { name: this._projectName, path: this._projectPath, spec });
      this._outputChannel.appendLine('[Optima] postMessage sent: updateSpec');
      setTimeout(() => {
        this._view?.webview.postMessage({ type: 'ping', data: 'hello' });
        this._outputChannel.appendLine('[Optima] ping sent');
      }, 500);
      this._loadDriftHistory();
      this._statusBar.setClean(this._projectName!);
    } catch (e) {
      this._outputChannel.appendLine('[Optima] _loadSpec ERROR: ' + (e as Error).message);
      this._post('updateOutput', `Error loading spec: ${e}`);
    }
  }

  async runDriftCheck(): Promise<void> {
    if (!this._projectName) { this._post('updateOutput', 'No project detected.'); return; }
    this._statusBar.setScanning(this._projectName);
    this._post('updateOutput', 'Running drift check...');
    try {
      const result = await this._client.detectDrift(this._projectName);
      this._post('updateOutput', result);
      this._loadDriftHistory();
      const hasViolations = result.toLowerCase().includes('violation') && !result.toLowerCase().includes('no violation');
      if (hasViolations) {
        this._statusBar.setWarning(this._projectName, 1);
      } else {
        this._statusBar.setClean(this._projectName);
      }
    } catch (e) {
      this._post('updateOutput', `Drift check failed: ${e}`);
      this._statusBar.setClean(this._projectName);
    }
  }

  async loadSessionContext(): Promise<void> {
    if (!this._projectName) { this._post('updateOutput', 'No project detected.'); return; }
    this._post('updateOutput', 'Loading session context...');
    try {
      const result = await this._client.getSessionContext(this._projectName);
      this._post('updateOutput', result);
    } catch (e) {
      this._post('updateOutput', `Error: ${e}`);
    }
  }

  async validateSpec(): Promise<void> {
    if (!this._projectPath) { this._post('updateOutput', 'No project detected.'); return; }
    this._post('updateOutput', 'Validating spec...');
    try {
      const result = await this._client.validateSpec(this._projectPath);
      this._post('updateOutput', result);
    } catch (e) {
      this._post('updateOutput', `Validation error: ${e}`);
    }
  }

  async exportSpec(): Promise<void> {
    if (!this._projectName) { this._post('updateOutput', 'No project detected.'); return; }
    this._post('updateOutput', 'Exporting spec as Markdown...');
    try {
      const result = await this._client.exportSpec(this._projectName, 'markdown');
      this._post('updateOutput', result);
    } catch (e) {
      this._post('updateOutput', `Export failed: ${e}`);
    }
  }

  async syncClaudeMd(): Promise<void> {
    if (!this._projectName) { this._post('updateOutput', 'No project detected.'); return; }
    this._post('updateOutput', 'Syncing CLAUDE.md...');
    try {
      const result = await this._client.exportSpec(this._projectName, 'claudemd');
      this._post('updateOutput', result);
    } catch (e) {
      this._post('updateOutput', `Sync failed: ${e}`);
    }
  }

  updateLiveViolations(violations: Violation[]): void {
    this._post('updateLiveViolations', violations);
  }

  async onNewCommit(): Promise<void> {
    if (!this._projectName) { return; }
    this._statusBar.setScanning(this._projectName);
    try {
      const result = await this._client.detectDrift(this._projectName);
      this._post('updateOutput', result);
      this._loadDriftHistory();
      this._statusBar.setClean(this._projectName);
    } catch {
      this._statusBar.setClean(this._projectName ?? '');
    }
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private _normPath(p: string): string {
    return path.normalize(p).toLowerCase().replace(/[\\/]+$/, '');
  }

  private _detectProject(): void {
    this._projectName = null;
    this._projectPath = null;
    const registryPath = path.join(os.homedir(), '.optima', 'registry.json');
    try {
      const registry = JSON.parse(fs.readFileSync(registryPath, 'utf8')) as Registry;
      const folders = vscode.workspace.workspaceFolders;
      if (!folders || folders.length === 0) { return; }
      const wsPath = folders[0].uri.fsPath;
      const wsNorm = this._normPath(wsPath);
      this._outputChannel.appendLine(`[Optima] Workspace path: ${wsPath}`);
      this._outputChannel.appendLine(`[Optima] Normalized:      ${wsNorm}`);
      for (const [name, proj] of Object.entries(registry.projects)) {
        const projNorm = this._normPath(proj.path);
        this._outputChannel.appendLine(`[Optima] Registry "${name}": ${proj.path} → ${projNorm}`);
        if (projNorm === wsNorm) {
          this._projectName = name;
          this._projectPath = proj.path;
          this._outputChannel.appendLine(`[Optima] Matched: ${name}`);
          return;
        }
      }
      this._outputChannel.appendLine(`[Optima] No match found.`);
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
    } catch {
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
    if (!this._projectName) { return; }
    try {
      const result = await this._client.markDriftResolved(this._projectName, eventId);
      this._post('updateOutput', result);
      this._loadDriftHistory();
    } catch (e) {
      this._post('updateOutput', `Error resolving: ${e}`);
    }
  }

  private async _viewDrift(eventId: string): Promise<void> {
    const logPath = path.join(os.homedir(), '.optima', 'drift_log.json');
    try {
      const raw = fs.readFileSync(logPath, 'utf8');
      const log = JSON.parse(raw) as { events: DriftEvent[] };
      const event = (log.events ?? []).find(e => e.id === eventId);
      if (!event) { this._post('updateOutput', `Event ${eventId} not found.`); return; }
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
      this._post('updateOutput', lines.join('\n'));
    } catch (e) {
      this._post('updateOutput', `Error reading drift log: ${e}`);
    }
  }

  private async _addDecision(): Promise<void> {
    const decision = await vscode.window.showInputBox({ prompt: 'Decision summary' });
    if (!decision) { return; }
    const reason = await vscode.window.showInputBox({ prompt: 'Reason (optional)' }) ?? '';
    const folders = vscode.workspace.workspaceFolders;
    if (!folders) { return; }
    const yamlPath = path.join(folders[0].uri.fsPath, 'trackpilot.yaml');
    if (!fs.existsSync(yamlPath)) {
      this._post('updateOutput', 'trackpilot.yaml not found in workspace root.');
      return;
    }
    try {
      const today = new Date().toISOString().slice(0, 10);
      const entry = `\n  - decision: "${decision}"\n    reason: "${reason}"\n    date: '${today}'\n    made_by: ${os.userInfo().username}`;
      let content = fs.readFileSync(yamlPath, 'utf8');
      if (content.includes('decisions:')) {
        content = content.replace(/decisions:\s*(\[\])?/, `decisions:${entry}`);
      } else {
        content += `\narchitecture:\n  decisions:${entry}\n`;
      }
      fs.writeFileSync(yamlPath, content, 'utf8');
      this._post('updateOutput', `Decision added: "${decision}"`);
      await this.refresh();
    } catch (e) {
      this._post('updateOutput', `Error adding decision: ${e}`);
    }
  }

  private _post(type: string, data: unknown): void {
    if (this._view?.webview) {
      this._view.webview.postMessage({ type, data });
    }
  }

  // ---------------------------------------------------------------------------
  // HTML
  // ---------------------------------------------------------------------------

  private _getHtmlContent(): string {
    if (!this._client.isConfigured) {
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
try {
  var vscode = acquireVsCodeApi();
  function sendMsg(type) { vscode.postMessage({ type: type }); }
} catch(e) {}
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
  .output-header .btns { display: flex; gap: 4px; }
  #output-content {
    background: var(--vscode-editor-background);
    color: var(--vscode-foreground);
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 10px;
    padding: 6px;
    border-radius: 2px;
    max-height: 220px;
    overflow-y: auto;
    white-space: pre-wrap;
    word-break: break-word;
    border: 1px solid var(--vscode-input-border);
    animation: fadein 0.2s;
  }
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
  <div id="violations-content"><p class="muted">Save a file to trigger a live check.</p></div>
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
      <button onclick="copyOutput()">Copy</button>
      <button onclick="clearOutput()">&#x2715;</button>
    </div>
  </div>
  <pre id="output-content">Ready.</pre>
</div>

<script>
try {
  var vscode = acquireVsCodeApi();
  var state = {
    spec: null,
    drift: { events: [], lastChecked: null },
    violations: [],
    lastScanTime: null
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
      setOutput(msg.data || '');
      resetActionButtons();
    }
  });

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
      el.innerHTML = '<p class="muted">No Optima project detected for this workspace.<br><span class="muted">Register with: optima: register project &lt;path&gt;</span></p>';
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
      el.innerHTML = '<p class="clean-msg">&#x2713; Clean &#x2014; all files compliant</p>';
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

  function setOutput(text) {
    var el = document.getElementById('output-content');
    if (!el) { return; }
    el.textContent = text;
    el.style.animation = 'none';
    void el.offsetWidth;
    el.style.animation = 'fadein 0.2s';
    el.scrollTop = el.scrollHeight;
  }

  function copyOutput() {
    var el = document.getElementById('output-content');
    if (el && el.textContent) { navigator.clipboard.writeText(el.textContent).catch(function(){}); }
  }

  function clearOutput() {
    var el = document.getElementById('output-content');
    if (el) { el.textContent = ''; }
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
}
</script>
</body>
</html>`;
  }
}
