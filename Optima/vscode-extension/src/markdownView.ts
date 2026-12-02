import * as vscode from 'vscode';
import * as crypto from 'crypto';
import { isSafeExternalLink, renderMarkdown } from './markdownRender';

/**
 * Shared styles for rendered tool output (sidebar and the "Optima: <tool>" panel),
 * the http(s)-only link opener, and the formatted-output WebviewPanel.
 * Note: keep apostrophes out of the HTML/CSS/JS template literals below.
 */

export const MARKDOWN_CSS = `
  .md { font-family: var(--vscode-font-family); line-height: 1.45; overflow-wrap: break-word; }
  .md > :first-child { margin-top: 0; }
  .md > :last-child { margin-bottom: 0; }
  .md p, .md ul, .md ol, .md pre, .md blockquote, .md .table-wrap { margin: 0 0 8px; }
  .md h1, .md h2, .md h3, .md h4, .md h5, .md h6 { margin: 10px 0 6px; font-weight: 600; line-height: 1.25; }
  .md h1 { font-size: 1.25em; }
  .md h2 { font-size: 1.15em; }
  .md h3 { font-size: 1.05em; }
  .md h4, .md h5, .md h6 { font-size: 1em; }
  .md ul, .md ol { padding-left: 18px; }
  .md li { margin: 1px 0; }
  .md code {
    font-family: var(--vscode-editor-font-family, monospace);
    font-size: 0.92em;
    background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.15));
    padding: 0 3px;
    border-radius: 3px;
  }
  .md pre {
    background: var(--vscode-textCodeBlock-background, rgba(127,127,127,0.15));
    padding: 6px 8px;
    border-radius: 3px;
    overflow-x: auto;
  }
  .md pre code { background: none; padding: 0; white-space: pre; font-size: 0.92em; }
  .md blockquote {
    border-left: 3px solid var(--vscode-textBlockQuote-border, rgba(127,127,127,0.5));
    background: var(--vscode-textBlockQuote-background, transparent);
    padding: 2px 8px;
  }
  .md hr { border: none; border-top: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.35)); margin: 8px 0; }
  .md a { color: var(--vscode-textLink-foreground); text-decoration: none; cursor: pointer; }
  .md a:hover { color: var(--vscode-textLink-activeForeground); text-decoration: underline; }
  .md .table-wrap { overflow-x: auto; max-width: 100%; }
  .md table { border-collapse: collapse; width: max-content; }
  .md th, .md td {
    border: 1px solid var(--vscode-panel-border, rgba(127,127,127,0.35));
    padding: 3px 8px;
    text-align: left;
    vertical-align: top;
    max-width: 36em;
  }
  .md th {
    font-weight: 600;
    background: var(--vscode-keybindingTable-headerBackground, rgba(127,127,127,0.14));
  }
  .md tbody tr:nth-child(even) { background: var(--vscode-keybindingTable-rowsBackground, rgba(127,127,127,0.06)); }
  .raw {
    font-family: var(--vscode-editor-font-family, monospace);
    white-space: pre-wrap;
    word-break: break-word;
  }
  .seg { display: inline-flex; border: 1px solid var(--vscode-button-secondaryBackground, rgba(127,127,127,0.4)); border-radius: 2px; overflow: hidden; }
  .seg button { border-radius: 0; background: transparent; color: var(--vscode-foreground); }
  .seg button.active { background: var(--vscode-button-secondaryBackground, rgba(127,127,127,0.35)); color: var(--vscode-button-secondaryForeground, var(--vscode-foreground)); }
`;

/** Open a link from rendered output: http(s) only, everything else is ignored. */
export function openLinkFromWebview(href: unknown): void {
  if (!isSafeExternalLink(href)) { return; }
  void vscode.env.openExternal(vscode.Uri.parse(href, true));
}

const panels = new Map<string, vscode.WebviewPanel>();

/** Open (or update) the "Optima: <title>" panel showing `raw` rendered as markdown. */
export function openFormattedPanel(title: string, raw: string): void {
  const label = `Optima: ${title || 'Output'}`;
  let panel = panels.get(label);
  if (panel) {
    panel.reveal(vscode.ViewColumn.Active);
  } else {
    panel = vscode.window.createWebviewPanel('optima.formattedOutput', label, vscode.ViewColumn.Active, {
      enableScripts: true,
      enableFindWidget: true,
      retainContextWhenHidden: false,
    });
    panels.set(label, panel);
    const p = panel;
    p.onDidDispose(() => { if (panels.get(label) === p) { panels.delete(label); } });
    p.webview.onDidReceiveMessage((msg: { type?: string; href?: unknown; text?: unknown }) => {
      if (msg.type === 'openLink') { openLinkFromWebview(msg.href); }
      if (msg.type === 'copyText' && typeof msg.text === 'string') {
        void vscode.env.clipboard.writeText(msg.text);
        vscode.window.setStatusBarMessage('Optima: output copied', 2000);
      }
    });
  }
  panel.webview.html = panelHtml(label, raw);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function panelHtml(label: string, raw: string): string {
  const nonce = crypto.randomBytes(16).toString('base64');
  const html = renderMarkdown(raw);
  // Raw text travels as JSON inside a non-executable script tag; "<" is escaped so it cannot close the tag.
  const rawJson = JSON.stringify(raw).replace(/</g, '\\u003c');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<title>${escapeHtml(label)}</title>
<style>
  body {
    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size);
    color: var(--vscode-foreground);
    background: var(--vscode-editor-background);
    padding: 12px 20px 24px;
    margin: 0;
  }
  .bar { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; position: sticky; top: 0;
    background: var(--vscode-editor-background); padding: 6px 0; z-index: 2; }
  .bar .title { font-weight: 600; flex: 1; }
  button {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border: none; border-radius: 2px; padding: 3px 10px; cursor: pointer;
    font-family: var(--vscode-font-family); font-size: 12px;
  }
  button:hover { background: var(--vscode-button-hoverBackground); }
  #content.raw { font-size: var(--vscode-editor-font-size, 12px); }
${MARKDOWN_CSS}
</style>
</head>
<body>
<div class="bar">
  <span class="title">${escapeHtml(label)}</span>
  <span class="seg"><button data-view="rendered">Rendered</button><button data-view="raw">Raw</button></span>
  <button id="copy">Copy</button>
</div>
<div id="content" class="md">${html}</div>
<script type="application/json" id="raw-data">${rawJson}</script>
<script nonce="${nonce}">
(function () {
  var vscode = acquireVsCodeApi();
  var raw = JSON.parse(document.getElementById('raw-data').textContent || '""');
  var html = document.getElementById('content').innerHTML;
  var state = vscode.getState() || {};
  var mode = state.viewMode === 'raw' ? 'raw' : 'rendered';
  function paint() {
    var el = document.getElementById('content');
    if (mode === 'raw') { el.className = 'raw'; el.textContent = raw; }
    else { el.className = 'md'; el.innerHTML = html; }
    var btns = document.querySelectorAll('[data-view]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.toggle('active', btns[i].getAttribute('data-view') === mode);
    }
  }
  var views = document.querySelectorAll('[data-view]');
  for (var i = 0; i < views.length; i++) {
    views[i].addEventListener('click', function (ev) {
      mode = ev.currentTarget.getAttribute('data-view');
      vscode.setState({ viewMode: mode });
      paint();
    });
  }
  document.getElementById('copy').addEventListener('click', function () {
    vscode.postMessage({ type: 'copyText', text: raw });
  });
  document.addEventListener('click', function (ev) {
    var a = ev.target && ev.target.closest ? ev.target.closest('a') : null;
    if (!a) { return; }
    ev.preventDefault();
    vscode.postMessage({ type: 'openLink', href: a.getAttribute('href') || '' });
  });
  paint();
})();
</script>
</body>
</html>`;
}
