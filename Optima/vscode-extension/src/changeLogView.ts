import * as vscode from 'vscode';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { ChangeRow, loadRows, toCsv } from './changeLogRows';
import { MARKDOWN_CSS } from './markdownView';

export interface PanelActions {
  clear(project: string): Promise<boolean>;
}

/** Full Change Log: filters, pagination, open file at line, CSV export, clear. Live-updates. */
export class ChangeLogPanel {
  private static readonly panels = new Map<string, ChangeLogPanel>();

  static show(project: string, root: string, actions: PanelActions): void {
    const existing = ChangeLogPanel.panels.get(root);
    if (existing) { existing.panel.reveal(vscode.ViewColumn.Active); existing.refresh(); return; }
    ChangeLogPanel.panels.set(root, new ChangeLogPanel(project, root, actions));
  }

  /** Refresh every open Change Log panel (cheap: each reads one local file). */
  static refreshAll(): void { for (const p of ChangeLogPanel.panels.values()) { p.refresh(); } }

  /** Called when a project's log changes. */
  static refreshFor(root: string): void {
    for (const [r, p] of ChangeLogPanel.panels) {
      if (path.resolve(r).toLowerCase() === path.resolve(root).toLowerCase()) { p.refresh(); }
    }
  }

  private readonly panel: vscode.WebviewPanel;

  private constructor(private readonly project: string, private readonly root: string, private readonly actions: PanelActions) {
    this.panel = vscode.window.createWebviewPanel('optima.changeLog', `Optima: Change Log — ${project}`, vscode.ViewColumn.Active, {
      enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true,
    });
    this.panel.onDidDispose(() => ChangeLogPanel.panels.delete(root));
    this.panel.webview.onDidReceiveMessage((m) => { this.onMessage(m).catch((e) => vscode.window.showErrorMessage(`Optima: ${e}`)); });
    this.panel.webview.html = this.html();
  }

  refresh(): void {
    void this.panel.webview.postMessage({ type: 'rows', rows: loadRows(this.root) });
  }

  private async onMessage(m: { type: string; file?: string; line?: number; rows?: ChangeRow[] }): Promise<void> {
    if (m.type === 'ready') { this.refresh(); return; }
    if (m.type === 'open' && typeof m.file === 'string') {
      const full = path.join(this.root, m.file);
      if (!fs.existsSync(full)) { void vscode.window.showInformationMessage(`${m.file} no longer exists.`); return; }
      const doc = await vscode.workspace.openTextDocument(full);
      const line = Math.max(0, Math.min((m.line ?? 1) - 1, doc.lineCount - 1));
      await vscode.window.showTextDocument(doc, { selection: new vscode.Range(line, 0, line, 0), preview: false });
      return;
    }
    if (m.type === 'export' && Array.isArray(m.rows)) {
      const target = await vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(path.join(this.root, `${this.project}_change_log.csv`)),
        filters: { CSV: ['csv'] },
      });
      if (!target) { return; }
      await fs.promises.writeFile(target.fsPath, toCsv(m.rows), 'utf8');
      void vscode.window.showInformationMessage(`Exported ${m.rows.length} row(s) to ${target.fsPath}`);
      return;
    }
    if (m.type === 'clear') {
      const ok = await this.actions.clear(this.project);
      if (ok) { this.refresh(); }
    }
  }

  private html(): string {
    const nonce = crypto.randomBytes(16).toString('base64');
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>
  body { font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); color: var(--vscode-foreground);
    background: var(--vscode-editor-background); padding: 12px 20px 24px; margin: 0; }
  .bar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 10px; position: sticky; top: 0;
    background: var(--vscode-editor-background); padding: 6px 0; z-index: 2; }
  .bar .title { font-weight: 600; margin-right: 8px; }
  .grow { flex: 1; }
  input, select { background: var(--vscode-input-background); color: var(--vscode-input-foreground);
    border: 1px solid var(--vscode-input-border, transparent); padding: 2px 6px; font-family: inherit; font-size: 12px; }
  button { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border: none;
    border-radius: 2px; padding: 3px 10px; cursor: pointer; font-family: inherit; font-size: 12px; }
  button:hover { background: var(--vscode-button-hoverBackground); }
  button.secondary { background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground); }
  button:disabled { opacity: 0.5; cursor: default; }
  .summary { margin: 2px 0 10px; color: var(--vscode-descriptionForeground); }
  .md tbody tr { cursor: pointer; }
  .md tbody tr:hover { background: var(--vscode-list-hoverBackground); }
  .tag { display: inline-block; margin-left: 6px; padding: 0 5px; border: 1px dashed var(--vscode-descriptionForeground);
    border-radius: 3px; font-size: 10px; color: var(--vscode-descriptionForeground); font-style: italic; }
  .confirmed { font-size: 10px; margin-left: 4px; color: var(--vscode-descriptionForeground); }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .pager { display: flex; gap: 8px; align-items: center; margin-top: 10px; }
  .empty { color: var(--vscode-descriptionForeground); padding: 12px 0; }
${MARKDOWN_CSS}
</style>
</head>
<body>
<div class="bar">
  <span class="title">Change Log — ${this.project.replace(/[<>&"]/g, '')}</span>
  <label>Editor <select id="f-editor">
    <option value="">All</option><option value="user">User</option><option value="ai">AI Agent (all)</option>
    <option value="confirmed">AI Agent (confirmed)</option><option value="likely">AI Agent (likely)</option>
  </select></label>
  <input id="f-file" type="search" placeholder="Search file..." size="18">
  <label>From <input id="f-from" type="date"></label>
  <label>To <input id="f-to" type="date"></label>
  <span class="grow"></span>
  <button id="export" class="secondary" title="Save the filtered rows as CSV">Export CSV</button>
  <button id="clear" class="secondary" title="Delete this project's change history">Clear history</button>
</div>
<div class="summary" id="summary"></div>
<div class="md"><div class="table-wrap" id="table"></div></div>
<div class="pager"><button id="prev" class="secondary">&#x2039; Newer</button><span id="page"></span><button id="next" class="secondary">Older &#x203A;</button></div>
<script nonce="${nonce}">
(function () {
  var vscode = acquireVsCodeApi();
  var PAGE = 50, all = [], filtered = [], page = 0;
  var USER = 'User', LIKELY = 'AI Agent (likely)';
  function el(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }
  function dayStart(v) { var p = v.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]).getTime(); }
  function matchesEditor(r, f) {
    if (!f) { return true; }
    if (f === 'user') { return r.editor === USER; }
    if (f === 'ai') { return r.editor !== USER; }
    if (f === 'likely') { return r.editor === LIKELY; }
    if (f === 'confirmed') { return r.editor !== USER && r.editor !== LIKELY; }
    return true;
  }
  function apply() {
    var fe = el('f-editor').value, ff = el('f-file').value.trim().toLowerCase();
    var from = el('f-from').value ? dayStart(el('f-from').value) : null;
    var to = el('f-to').value ? dayStart(el('f-to').value) + 86400000 : null;
    filtered = all.filter(function (r) {
      var t = Date.parse(r.iso);
      return matchesEditor(r, fe) && (!ff || r.file.toLowerCase().indexOf(ff) !== -1) &&
        (from === null || t >= from) && (to === null || t < to);
    });
    var maxPage = Math.max(0, Math.ceil(filtered.length / PAGE) - 1);
    if (page > maxPage) { page = maxPage; }
    vscode.setState({ editor: fe, file: el('f-file').value, from: el('f-from').value, to: el('f-to').value });
    paint();
  }
  function editorCell(r) {
    if (r.likely) { return 'AI Agent<span class="tag" title="Inferred: changed without keyboard or mouse activity, or on disk">likely</span>'; }
    if (r.editor === USER) { return 'User'; }
    return esc(r.editor) + '<span class="confirmed" title="Confirmed">&#x2713;</span>';
  }
  function paint() {
    var user = 0, ai = 0, likely = 0;
    filtered.forEach(function (r) { if (r.editor === USER) { user++; } else { ai++; if (r.likely) { likely++; } } });
    el('summary').textContent = 'User: ' + user + ' change' + (user === 1 ? '' : 's') + ', AI Agent: ' + ai +
      ' (' + (ai - likely) + ' confirmed, ' + likely + ' likely)' + (filtered.length !== all.length ? '  \\u2014 filtered from ' + all.length : '');
    if (!filtered.length) {
      el('table').innerHTML = '<div class="empty">' + (all.length ? 'No changes match these filters.' : 'No changes recorded yet.') + '</div>';
    } else {
      var start = page * PAGE, rows = filtered.slice(start, start + PAGE);
      var h = '<table><thead><tr><th class="num">Sr. no.</th><th>Editor</th><th>Date &amp; time</th><th>File</th><th>Lines</th><th>Lines +/&#x2212;</th></tr></thead><tbody>';
      rows.forEach(function (r, i) {
        h += '<tr data-i="' + (start + i) + '" title="' + (r.deleted ? 'File deleted' : 'Open ' + esc(r.file) + ' at line ' + r.line) + '">' +
          '<td class="num">' + (start + i + 1) + '</td><td>' + editorCell(r) + '</td><td>' + esc(r.time) + '</td>' +
          '<td>' + esc(r.file) + '</td><td>' + esc(r.lines) + '</td><td class="num">' + esc(r.pm) + '</td></tr>';
      });
      el('table').innerHTML = h + '</tbody></table>';
    }
    var pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    el('page').textContent = 'Page ' + (page + 1) + ' of ' + pages;
    el('prev').disabled = page === 0;
    el('next').disabled = page >= pages - 1;
  }
  el('table').addEventListener('click', function (ev) {
    var tr = ev.target.closest ? ev.target.closest('tr[data-i]') : null;
    if (!tr) { return; }
    var r = filtered[+tr.getAttribute('data-i')];
    if (r && !r.deleted) { vscode.postMessage({ type: 'open', file: r.file, line: r.line }); }
  });
  ['f-editor', 'f-file', 'f-from', 'f-to'].forEach(function (id) {
    el(id).addEventListener('input', function () { page = 0; apply(); });
    el(id).addEventListener('change', function () { page = 0; apply(); });
  });
  el('prev').addEventListener('click', function () { if (page > 0) { page--; paint(); } });
  el('next').addEventListener('click', function () { page++; paint(); });
  el('export').addEventListener('click', function () { vscode.postMessage({ type: 'export', rows: filtered }); });
  el('clear').addEventListener('click', function () { vscode.postMessage({ type: 'clear' }); });
  window.addEventListener('message', function (ev) {
    if (ev.data && ev.data.type === 'rows') { all = ev.data.rows || []; apply(); }
  });
  var st = vscode.getState() || {};
  el('f-editor').value = st.editor || ''; el('f-file').value = st.file || '';
  el('f-from').value = st.from || ''; el('f-to').value = st.to || '';
  vscode.postMessage({ type: 'ready' });
})();
</script>
</body>
</html>`;
  }
}
