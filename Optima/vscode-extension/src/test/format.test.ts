/**
 * Tests for format.ts and markdownRender.ts. Uses Node's built-in test runner (no framework):
 *   npm test        (compiles, then: node --test out/test/)
 * Shared cases come from ../../tests/format_cases.json, the same file the Python suite runs.
 */
import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import * as fs from 'fs';
import * as path from 'path';
import {
  Table, displayWidth, findTables, mdTable, normalizeTablesForMarkdownIt, renderBox, renderPlain, stripInline,
} from '../format';
import { isSafeExternalLink, renderMarkdown } from '../markdownRender';

interface Case {
  name: string;
  input: string;
  tables: Table[];
  plain: string;
  plain_ascii_narrow?: string;
  plain_max_width?: number;
}
interface Fixtures { width: [string, number][]; strip_inline: [string, string][]; cases: Case[]; }

const FIXTURES: Fixtures = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '..', 'tests', 'format_cases.json'), 'utf8'));
const byName = (n: string) => FIXTURES.cases.find(c => c.name === n)!;

// --- shared cases (identical expectations to tests/test_formatting.py) ------

test('shared cases: parse', () => {
  for (const c of FIXTURES.cases) {
    assert.deepEqual(findTables(c.input), c.tables, c.name);
  }
});

test('shared cases: plain render', () => {
  for (const c of FIXTURES.cases) {
    assert.equal(renderPlain(c.input, c.plain_max_width ?? 120), c.plain, c.name);
    if (c.plain_ascii_narrow !== undefined) {
      assert.equal(renderPlain(c.input, 20, 'ascii'), c.plain_ascii_narrow, c.name);
    }
  }
});

test('shared cases: display width', () => {
  for (const [s, w] of FIXTURES.width) { assert.equal(displayWidth(s), w, JSON.stringify(s)); }
});

test('shared cases: strip inline', () => {
  for (const [s, e] of FIXTURES.strip_inline) { assert.equal(stripInline(s), e, s); }
});

// --- specific behaviours ------------------------------------------------------

test('normal table', () => {
  const [t] = findTables(byName('normal table').input);
  assert.deepEqual(t.headers, ['Name', 'Age']);
  assert.deepEqual(t.rows, [['Ann', '30'], ['Bob', '4']]);
});

test('alignment colons', () => {
  const [t] = findTables(byName('alignment colons').input);
  assert.deepEqual(t.aligns, ['left', 'center', 'right', '']);
  const box = renderBox(t);
  assert.equal(box[3], '│ left │ mid │    7 │ x │');
  assert.equal(box[4], '│ a    │  b  │ 1234 │ y │');
});

test('escaped pipe', () => {
  assert.deepEqual(findTables('| A | B |\n|---|---|\n| x \\| y | z |')[0].rows, [['x | y', 'z']]);
});

test('pipe inside backticks', () => {
  assert.deepEqual(findTables('| Cmd | Desc |\n|---|---|\n| `a|b` | d |')[0].rows, [['`a|b`', 'd']]);
});

test('uneven columns padded and trimmed', () => {
  const [t] = findTables(byName('uneven columns').input);
  assert.ok(t.rows.every(r => r.length === 3));
});

test('emoji and CJK width keep borders aligned', () => {
  assert.equal(displayWidth('東京'), 4);
  assert.equal(displayWidth('🔴 down'), 7);
  const widths = new Set(renderPlain(byName('emoji and CJK width').input).split('\n').map(displayWidth));
  assert.equal(widths.size, 1);
});

test('text without a table is unchanged', () => {
  const text = 'line one | has a pipe\n  indented line\n\nlast';
  assert.deepEqual(findTables(text), []);
  assert.equal(renderPlain(text), text);
  assert.equal(normalizeTablesForMarkdownIt(text), text);
});

test('two tables', () => {
  assert.equal(findTables(byName('two tables in one output').input).length, 2);
});

test('mdTable round trip', () => {
  const md = mdTable(['Name', 'Note'], [['a|b', 'line\nbreak'], ['only one']], ['left', '']);
  assert.equal(md.split('\n')[1], '|:---|---|');
  const [t] = findTables(md);
  assert.deepEqual(t.rows, [['a|b', 'line break'], ['only one', '']]);
});

// --- markdown-it rendering ------------------------------------------------------

test('markdown-it renders the same cells as the parser (pipe in code span)', () => {
  const html = renderMarkdown('| Cmd | Desc |\n|---|---|\n| `a|b` | d |');
  assert.match(html, /<td><code>a\|b<\/code><\/td>\s*<td>d<\/td>/);
  assert.match(html, /<div class="table-wrap"><table>/);
});

test('Windows paths keep their backslashes when rendered', () => {
  const B = String.fromCharCode(92);
  const p = ['C:', 'Users', 'me', '.optima', '_x', 'registry.json'].join(B);
  const html = renderMarkdown(`Registry: ${p}\n\n| Path | Note |\n|---|---|\n| ${p} | a ${B}| b |`);
  assert.equal(html.split(p).length - 1, 2, html);
  assert.ok(html.includes('<td>a | b</td>'), html);
});

test('alignment survives rendering', () => {
  assert.match(renderMarkdown('| R |\n|--:|\n| 1 |'), /<td style="text-align:right">1<\/td>/);
});

// --- XSS --------------------------------------------------------------------------

const ALLOWED_TAGS = new Set([
  'p', 'br', 'strong', 'em', 'code', 'pre', 'a', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'table', 'thead', 'tbody', 'tr', 'th', 'td', 'div', 'blockquote', 'hr', 's',
]);

function tagsIn(html: string): { name: string; attrs: string }[] {
  const out: { name: string; attrs: string }[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) { out.push({ name: m[1].toLowerCase(), attrs: m[2] }); }
  return out;
}

test('XSS: raw HTML, event handlers and javascript: links are inert', () => {
  const evil = [
    '<script>alert(1)</script>',
    '<img src=x onerror="alert(2)">',
    '[link](javascript:alert(3))',
    '[data](data:text/html;base64,PHNjcmlwdD5hbGVydCg0KTwvc2NyaXB0Pg==)',
    '| a | b |',
    '|---|---|',
    '| <script>alert(5)</script> | <img src=x onerror=alert(6)> |',
    '',
    '[ok](https://example.com/x?a=1&b=2)',
  ].join('\n');
  const html = renderMarkdown(evil);
  for (const t of tagsIn(html)) {
    assert.ok(ALLOWED_TAGS.has(t.name), `unexpected tag <${t.name}> in ${html}`);
    assert.doesNotMatch(t.attrs, /\bon[a-z]+\s*=/i, `event handler attribute in <${t.name}${t.attrs}>`);
    assert.doesNotMatch(t.attrs, /(javascript|vbscript|data):/i, `dangerous URL in <${t.name}${t.attrs}>`);
  }
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'script tag is shown as text');
  assert.ok(html.includes('&lt;img src=x onerror=&quot;alert(2)&quot;&gt;'), 'img tag is shown as text');
  assert.ok(html.includes('[link](javascript:alert(3))'), 'javascript: link is left as plain text');
  const anchors = [...html.matchAll(/<a\s([^>]*)>/g)].map(m => ({ attrs: m[1] }));
  assert.equal(anchors.length, 1);
  assert.match(anchors[0].attrs, /href="https:\/\/example\.com\/x\?a=1&amp;b=2"/);
});

test('only http(s) links may be opened', () => {
  assert.ok(isSafeExternalLink('https://example.com'));
  assert.ok(isSafeExternalLink('http://localhost:7842'));
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'file:///c:/x',
    'command:workbench.action.reloadWindow', 'vscode://x', '/relative', '', 42, null]) {
    assert.equal(isSafeExternalLink(bad), false, String(bad));
  }
});
