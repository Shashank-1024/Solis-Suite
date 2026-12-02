import MarkdownIt from 'markdown-it';
import { normalizeTablesForMarkdownIt } from './format';

/**
 * Markdown -> HTML for Optima tool output. Runs in the extension host; the webview
 * only receives the resulting HTML string.
 *
 * Safety: html:false escapes any raw HTML in tool output (it is shown as text, never
 * rendered), and markdown-it's default validateLink drops javascript:, vbscript:,
 * file: and non-image data: URLs. linkify is off so bare text never becomes a link.
 * Do not change these options without re-running the XSS test in src/test.
 */
const md = new MarkdownIt({ html: false, linkify: false, typographer: false, breaks: true });

// Tool output is full of Windows paths (C:\Users\me\.optima). With CommonMark backslash
// escapes, "\." and "\_" would lose their backslash. Turning the inline escape rule off keeps
// paths intact; "\|" in tables still works because the table rule splits cells itself.
md.disable('escape');

// Wrap tables so wide ones scroll horizontally instead of squashing columns.
md.renderer.rules.table_open = () => '<div class="table-wrap"><table>\n';
md.renderer.rules.table_close = () => '</table></div>\n';

export function renderMarkdown(text: string): string {
  return md.render(normalizeTablesForMarkdownIt(text ?? ''));
}

/** Only http(s) links may be opened from rendered output. */
export function isSafeExternalLink(href: unknown): href is string {
  if (typeof href !== 'string' || !href) { return false; }
  try {
    const u = new URL(href);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}
