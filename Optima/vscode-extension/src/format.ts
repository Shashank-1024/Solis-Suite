/**
 * Markdown table parsing and plain-text rendering for human-facing output.
 *
 * TypeScript twin of formatting.py in the Optima root: the two must behave the same
 * (tests/format_cases.json holds the cases both test suites run).
 *
 * Table detection follows markdown-it's GFM table rule, with one deliberate difference:
 * a pipe inside an `inline code` span does not split a cell. normalizeTablesForMarkdownIt()
 * re-serializes tables with those pipes escaped so markdown-it renders the same cells.
 */
import { WIDE, ZERO_WIDTH } from './widthTables';

export type Align = '' | 'left' | 'center' | 'right';

export interface Table {
  headers: string[];
  aligns: Align[];
  rows: string[][];
}

export interface Segment {
  type: 'text' | 'code' | 'table';
  lines: string[];
  table?: Table;
}

export type BoldFn = (s: string) => string;

// ---------------------------------------------------------------------------
// Display width
// ---------------------------------------------------------------------------

function inRanges(table: readonly number[], cp: number): boolean {
  let lo = 0;
  let hi = table.length / 2 - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cp < table[mid * 2]) { hi = mid - 1; }
    else if (cp > table[mid * 2 + 1]) { lo = mid + 1; }
    else { return true; }
  }
  return false;
}

/** Terminal columns for one code point: 0 for marks/format/control, 2 for wide/fullwidth, else 1. */
export function charWidth(cp: number): number {
  if (inRanges(ZERO_WIDTH, cp)) { return 0; }
  if (inRanges(WIDE, cp)) { return 2; }
  return 1;
}

/** Columns `text` occupies. Emoji presentation (VS16) widens a preceding narrow character to 2. */
export function displayWidth(text: string): number {
  let width = 0;
  let last = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    if (cp === 0xfe0f) {
      if (last === 1) { width += 1; last = 2; }
      continue;
    }
    const w = charWidth(cp);
    width += w;
    if (w) { last = w; }
  }
  return width;
}

// ---------------------------------------------------------------------------
// Inline markup
// ---------------------------------------------------------------------------

const BOLD_STAR = /(?<!\\)\*\*(?=[^\s*])((?:(?!\*\*).)+?)(?<=[^\s\\])\*\*/g;
const BOLD_UNDERSCORE = /(?<![A-Za-z0-9_\\])__(?=[^\s_])((?:(?!__).)+?)(?<=[^\s_\\])__(?![A-Za-z0-9_]|\.[A-Za-z0-9])/g;
const PLACEHOLDER = /\ue000(\d+)\ue001/g;

function findCodeClose(text: string, start: number, run: number): number {
  let k = start;
  const n = text.length;
  while (k < n) {
    if (text[k] === '`') {
      let m = k;
      while (m < n && text[m] === '`') { m++; }
      if (m - k === run) { return k; }
      k = m;
    } else {
      k++;
    }
  }
  return -1;
}

function codeContent(raw: string): string {
  if (raw.length >= 2 && raw[0] === ' ' && raw[raw.length - 1] === ' ' && raw.replace(/ /g, '') !== '') {
    return raw.slice(1, -1);
  }
  return raw;
}

/**
 * Remove inline-code backticks and **bold** / __bold__ markers, keeping the text.
 * `bold`, if given, is applied to each bold span's text. Code span content is never altered.
 */
export function stripInline(text: string, bold?: BoldFn): string {
  const codes: string[] = [];
  let out = '';
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '\\' && i + 1 < n && text[i + 1] === '`') { out += text.slice(i, i + 2); i += 2; continue; }
    if (ch === '`') {
      let j = i;
      while (j < n && text[j] === '`') { j++; }
      const close = findCodeClose(text, j, j - i);
      if (close < 0) { out += text.slice(i, j); i = j; continue; }
      out += '\ue000' + codes.length + '\ue001';
      codes.push(codeContent(text.slice(j, close)));
      i = close + (j - i);
      continue;
    }
    out += ch;
    i++;
  }
  const repl = (_m: string, inner: string) => (bold ? bold(inner) : inner);
  out = out.replace(BOLD_STAR, repl).replace(BOLD_UNDERSCORE, repl);
  return out.replace(PLACEHOLDER, (_m, idx: string) => codes[Number(idx)]);
}

// ---------------------------------------------------------------------------
// Block structure
// ---------------------------------------------------------------------------

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const HR = /^ {0,3}([*_-])(?:[ \t]*\1){2,}[ \t]*$/;
const LIST = /^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
const BLOCKQUOTE = /^ {0,3}>/;
const SEP_CELL = /^:?-+:?$/;

function indentOf(line: string): number {
  let n = 0;
  for (const ch of line) {
    if (ch === ' ') { n++; }
    else if (ch === '\t') { n += 4 - (n % 4); }
    else { break; }
  }
  return n;
}

function isFenceClose(line: string, fence: string): boolean {
  const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
  return !!m && m[1][0] === fence[0] && m[1].length >= fence.length;
}

function terminatesTable(line: string): boolean {
  return FENCE_OPEN.test(line) || BLOCKQUOTE.test(line) || HR.test(line) || LIST.test(line) || HEADING.test(line);
}

/** Python-compatible strip of spaces/tabs and other whitespace on both ends. */
function strip(s: string): string { return s.trim(); }

/**
 * Split one table row into trimmed cells. `\|` is a literal pipe; a pipe inside an
 * inline code span does not split. One leading and one trailing pipe are optional.
 */
export function splitRow(line: string): string[] {
  const s = strip(line);
  const cells: string[] = [];
  let cur = '';
  let i = 0;
  const n = s.length;
  while (i < n) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < n && s[i + 1] === '|') { cur += '|'; i += 2; continue; }
    if (ch === '\\' && i + 1 < n && s[i + 1] === '`') { cur += s.slice(i, i + 2); i += 2; continue; }
    if (ch === '`') {
      let j = i;
      while (j < n && s[j] === '`') { j++; }
      const close = findCodeClose(s, j, j - i);
      if (close < 0) { cur += s.slice(i, j); i = j; continue; }
      const end = close + (j - i);
      cur += s.slice(i, end).split('\\|').join('|');
      i = end;
      continue;
    }
    if (ch === '|') { cells.push(cur); cur = ''; i++; continue; }
    cur += ch;
    i++;
  }
  cells.push(cur);
  if (cells.length && cells[0] === '') { cells.shift(); }
  if (cells.length && cells[cells.length - 1] === '') { cells.pop(); }
  return cells.map(strip);
}

/** Alignments from a delimiter row (|---|:--:|), or null if `line` is not one. */
export function parseSeparator(line: string): Align[] | null {
  if (indentOf(line) >= 4) { return null; }
  const s = line.replace(/^[ \t]+/, '');
  if (s.length < 2 || !'|-:'.includes(s[0]) || (!'|-:'.includes(s[1]) && !' \t'.includes(s[1]))) { return null; }
  if (s[0] === '-' && ' \t'.includes(s[1])) { return null; }
  for (const c of s) { if (!'|-: \t'.includes(c)) { return null; } }
  const parts = s.split('|');
  const aligns: Align[] = [];
  for (let idx = 0; idx < parts.length; idx++) {
    const t = strip(parts[idx]);
    if (!t) {
      if (idx === 0 || idx === parts.length - 1) { continue; }
      return null;
    }
    if (!SEP_CELL.test(t)) { return null; }
    if (t.endsWith(':')) { aligns.push(t.startsWith(':') ? 'center' : 'right'); }
    else if (t.startsWith(':')) { aligns.push('left'); }
    else { aligns.push(''); }
  }
  return aligns;
}

function tryTable(lines: string[], i: number): { table: Table; next: number } | null {
  if (i + 1 >= lines.length) { return null; }
  const header = lines[i];
  if (!header.includes('|') || indentOf(header) >= 4 || !strip(header)) { return null; }
  const aligns = parseSeparator(lines[i + 1]);
  if (!aligns) { return null; }
  const headers = splitRow(header);
  if (!headers.length || headers.length !== aligns.length) { return null; }
  const ncol = headers.length;
  const rows: string[][] = [];
  let j = i + 2;
  while (j < lines.length) {
    const line = lines[j];
    if (!strip(line) || indentOf(line) >= 4 || terminatesTable(line)) { break; }
    const cells = splitRow(line).slice(0, ncol);
    while (cells.length < ncol) { cells.push(''); }
    rows.push(cells);
    j++;
  }
  return { table: { headers, aligns, rows }, next: j };
}

/** Split markdown into text, fenced-code and table segments. Text is never modified. */
export function parseSegments(text: string): Segment[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const segs: Segment[] = [];
  const push = (type: 'text' | 'code', line: string) => {
    const last = segs[segs.length - 1];
    if (last && last.type === type) { last.lines.push(line); } else { segs.push({ type, lines: [line] }); }
  };
  let i = 0;
  let fence: string | null = null;
  while (i < lines.length) {
    const line = lines[i];
    if (fence !== null) {
      push('code', line);
      if (isFenceClose(line, fence)) { fence = null; }
      i++;
      continue;
    }
    const m = FENCE_OPEN.exec(line);
    if (m) { fence = m[1]; push('code', line); i++; continue; }
    const parsed = tryTable(lines, i);
    if (parsed) {
      segs.push({ type: 'table', lines: lines.slice(i, parsed.next), table: parsed.table });
      i = parsed.next;
      continue;
    }
    push('text', line);
    i++;
  }
  return segs;
}

export function findTables(text: string): Table[] {
  return parseSegments(text).filter(s => s.type === 'table' && s.table).map(s => s.table!);
}

// ---------------------------------------------------------------------------
// Building / re-serializing tables
// ---------------------------------------------------------------------------

function escapeCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value);
  return strip(s.replace(/\r\n|\n|\r/g, ' ').split('|').join('\\|'));
}

function sepCell(a: Align): string {
  return a === 'left' ? ':---' : a === 'center' ? ':---:' : a === 'right' ? '---:' : '---';
}

/** Build a GFM table. Pipes in cells are escaped and newlines flattened. No trailing newline. */
export function mdTable(headers: unknown[], rows: unknown[][], aligns: Align[] = []): string {
  const ncol = headers.length;
  const al: Align[] = [...aligns];
  while (al.length < ncol) { al.push(''); }
  const out = [
    '| ' + headers.map(escapeCell).join(' | ') + ' |',
    '|' + al.slice(0, ncol).map(sepCell).join('|') + '|',
  ];
  for (const row of rows) {
    const cells = row.slice(0, ncol);
    while (cells.length < ncol) { cells.push(''); }
    out.push('| ' + cells.map(escapeCell).join(' | ') + ' |');
  }
  return out.join('\n');
}

/**
 * Re-serialize every detected table so markdown-it sees the same cells this parser does
 * (pipes inside code spans escaped, rows padded). Non-table text is returned unchanged.
 */
export function normalizeTablesForMarkdownIt(text: string): string {
  const out: string[] = [];
  for (const seg of parseSegments(text)) {
    if (seg.type === 'table' && seg.table) {
      out.push(mdTable(seg.table.headers, seg.table.rows, seg.table.aligns));
    } else {
      out.push(...seg.lines);
    }
  }
  return out.join('\n');
}

// ---------------------------------------------------------------------------
// Plain-text rendering
// ---------------------------------------------------------------------------

export type BoxStyle = 'unicode' | 'ascii';

const BOX: Record<BoxStyle, Record<string, string>> = {
  unicode: { tl: '┌', tm: '┬', tr: '┐', ml: '├', mm: '┼', mr: '┤', bl: '└', bm: '┴', br: '┘', h: '─', v: '│' },
  ascii:   { tl: '+', tm: '+', tr: '+', ml: '+', mm: '+', mr: '+', bl: '+', bm: '+', br: '+', h: '-', v: '|' },
};

function pad(display: string, plainWidth: number, width: number, align: Align): string {
  const gap = Math.max(0, width - plainWidth);
  if (align === 'right') { return ' '.repeat(gap) + display; }
  if (align === 'center') {
    const left = Math.floor(gap / 2);
    return ' '.repeat(left) + display + ' '.repeat(gap - left);
  }
  return display + ' '.repeat(gap);
}

function columnWidths(table: Table): number[] {
  const widths = table.headers.map(h => displayWidth(stripInline(h)));
  for (const row of table.rows) {
    row.forEach((cell, c) => { widths[c] = Math.max(widths[c], displayWidth(stripInline(cell))); });
  }
  return widths;
}

/** Width of the boxed rendering: column widths + 3 per column + 1. */
export function tableWidth(table: Table): number {
  const w = columnWidths(table);
  return w.reduce((a, b) => a + b, 0) + 3 * w.length + 1;
}

export function renderBox(table: Table, style: BoxStyle = 'unicode', bold?: BoldFn): string[] {
  const b = BOX[style];
  const widths = columnWidths(table);
  const border = (l: string, m: string, r: string) => l + widths.map(w => b.h.repeat(w + 2)).join(m) + r;
  const line = (cells: string[], header: boolean) => b.v + cells.map((cell, c) => {
    const plain = stripInline(cell);
    const shown = header && bold ? bold(plain) : stripInline(cell, bold);
    return ' ' + pad(shown, displayWidth(plain), widths[c], table.aligns[c]) + ' ';
  }).join(b.v) + b.v;
  return [
    border(b.tl, b.tm, b.tr),
    line(table.headers, true),
    border(b.ml, b.mm, b.mr),
    ...table.rows.map(r => line(r, false)),
    border(b.bl, b.bm, b.br),
  ];
}

/** Vertical layout for tables too wide to box: one "Header: value" block per row. */
export function renderRecords(table: Table, bold?: BoldFn): string[] {
  const labels = table.headers.map((h, i) => stripInline(h) || `Column ${i + 1}`);
  const lw = Math.max(...labels.map(displayWidth));
  const rows = table.rows.length ? table.rows : [labels.map(() => '')];
  const out: string[] = [];
  rows.forEach((row, r) => {
    if (r) { out.push(''); }
    labels.forEach((lab, c) => {
      const shownLabel = bold ? bold(lab + ':') : lab + ':';
      const value = stripInline(row[c] ?? '', bold);
      out.push((shownLabel + ' '.repeat(lw - displayWidth(lab)) + ' ' + value).replace(/\s+$/, ''));
    });
  });
  return out;
}

export function renderTable(table: Table, maxWidth: number | null = null, style: BoxStyle = 'unicode', bold?: BoldFn): string[] {
  if (maxWidth !== null && tableWidth(table) > maxWidth) { return renderRecords(table, bold); }
  return renderBox(table, style, bold);
}

/**
 * Markdown -> readable plain text: tables become boxed tables (or vertical records when
 * wider than maxWidth); bold markers and inline-code backticks are removed; fenced code
 * blocks and everything else stay as-is.
 */
export function renderPlain(text: string, maxWidth: number | null = 120, style: BoxStyle = 'unicode', bold?: BoldFn): string {
  const out: string[] = [];
  for (const seg of parseSegments(text)) {
    if (seg.type === 'table' && seg.table) {
      out.push(...renderTable(seg.table, maxWidth, style, bold));
    } else if (seg.type === 'code') {
      out.push(...seg.lines);
    } else {
      for (const line of seg.lines) {
        out.push(bold && HEADING.test(line) ? bold(stripInline(line)) : stripInline(line, bold));
      }
    }
  }
  return out.join('\n');
}
