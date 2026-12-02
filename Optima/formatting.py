"""
Markdown table parsing and plain-text rendering for human-facing output.

Optima tools return markdown, which is the right format for AI agents over MCP.
This module makes that markdown readable for humans in plain-text surfaces
(the terminal via cli.py, and the VS Code output channel via the TypeScript twin
in vscode-extension/src/format.ts), and provides md_table() so tools can emit
proper GFM tables.

Table detection follows markdown-it's GFM table rule (the renderer the VS Code
extension uses), with one deliberate difference: a pipe inside an `inline code`
span does not split a cell. The extension re-serializes tables with those pipes
escaped before handing them to markdown-it, so every surface agrees.

Behaviour must match format.ts: tests/format_cases.json holds the cases both
test suites run.
"""
from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field

# ---------------------------------------------------------------------------
# Data model
# ---------------------------------------------------------------------------


@dataclass
class Table:
    headers: list[str]
    aligns: list[str]          # "", "left", "center" or "right" per column
    rows: list[list[str]] = field(default_factory=list)


@dataclass
class Segment:
    type: str                  # "text", "code" (fenced block, left verbatim) or "table"
    lines: list[str] = field(default_factory=list)
    table: Table | None = None


# ---------------------------------------------------------------------------
# Display width
# ---------------------------------------------------------------------------

_ZERO_WIDTH_CATEGORIES = ("Mn", "Me", "Cf", "Cc")
_VS16 = "\ufe0f"


def char_width(ch: str) -> int:
    """Terminal columns for one code point: 0 for marks/format/control, 2 for wide/fullwidth, else 1."""
    if unicodedata.category(ch) in _ZERO_WIDTH_CATEGORIES:
        return 0
    if unicodedata.east_asian_width(ch) in ("W", "F"):
        return 2
    return 1


def display_width(text: str) -> int:
    """Columns `text` occupies. Emoji presentation (VS16) widens a preceding narrow character to 2."""
    width = 0
    last = 0
    for ch in text:
        if ch == _VS16:
            if last == 1:
                width += 1
                last = 2
            continue
        w = char_width(ch)
        width += w
        if w:
            last = w
    return width


# ---------------------------------------------------------------------------
# Inline markup
# ---------------------------------------------------------------------------

# **bold**: content must not start/end with whitespace or contain the delimiter; markers must not be escaped.
_BOLD_STAR = re.compile(r"(?<!\\)\*\*(?=[^\s*])((?:(?!\*\*).)+?)(?<=[^\s\\])\*\*")
# __bold__: conservative so identifiers survive (__init__.py, snake__case are left alone).
_BOLD_UNDERSCORE = re.compile(
    r"(?<![A-Za-z0-9_\\])__(?=[^\s_])((?:(?!__).)+?)(?<=[^\s_\\])__(?![A-Za-z0-9_]|\.[A-Za-z0-9])"
)
_PLACEHOLDER = re.compile("\ue000(\\d+)\ue001")


def _find_code_close(text: str, start: int, run: int) -> int:
    """Index of the next backtick run of exactly `run` length at or after `start`, or -1."""
    k = start
    n = len(text)
    while k < n:
        if text[k] == "`":
            m = k
            while m < n and text[m] == "`":
                m += 1
            if m - k == run:
                return k
            k = m
        else:
            k += 1
    return -1


def _code_content(raw: str) -> str:
    # CommonMark: strip one space from each side if both are present and content is not all spaces.
    if len(raw) >= 2 and raw[0] == " " and raw[-1] == " " and raw.strip(" "):
        return raw[1:-1]
    return raw


def strip_inline(text: str, bold=None) -> str:
    """
    Remove inline-code backticks and **bold** / __bold__ markers, keeping the text.
    `bold`, if given, is called with each bold span's text and its result is used instead
    (cli.py passes an ANSI wrapper). Code span content is never altered.
    """
    codes: list[str] = []
    out: list[str] = []
    i = 0
    n = len(text)
    while i < n:
        ch = text[i]
        if ch == "\\" and i + 1 < n and text[i + 1] == "`":
            out.append(text[i:i + 2])
            i += 2
            continue
        if ch == "`":
            j = i
            while j < n and text[j] == "`":
                j += 1
            close = _find_code_close(text, j, j - i)
            if close < 0:
                out.append(text[i:j])
                i = j
                continue
            out.append(f"\ue000{len(codes)}\ue001")
            codes.append(_code_content(text[j:close]))
            i = close + (j - i)
            continue
        out.append(ch)
        i += 1
    s = "".join(out)
    repl = (lambda m: bold(m.group(1))) if bold else (lambda m: m.group(1))
    s = _BOLD_STAR.sub(repl, s)
    s = _BOLD_UNDERSCORE.sub(repl, s)
    return _PLACEHOLDER.sub(lambda m: codes[int(m.group(1))], s)


# ---------------------------------------------------------------------------
# Block structure
# ---------------------------------------------------------------------------

_FENCE_OPEN = re.compile(r"^ {0,3}(`{3,}|~{3,})")
_HR = re.compile(r"^ {0,3}([*_-])(?:[ \t]*\1){2,}[ \t]*$")
_LIST = re.compile(r"^ {0,3}(?:[*+-]|\d{1,9}[.)])(?:[ \t]|$)")
_HEADING = re.compile(r"^ {0,3}#{1,6}(?:[ \t]|$)")
_BLOCKQUOTE = re.compile(r"^ {0,3}>")
_SEP_CELL = re.compile(r"^:?-+:?$")


def _indent(line: str) -> int:
    n = 0
    for ch in line:
        if ch == " ":
            n += 1
        elif ch == "\t":
            n += 4 - (n % 4)
        else:
            break
    return n


def _is_fence_close(line: str, fence: str) -> bool:
    m = re.match(r"^ {0,3}(`+|~+)[ \t]*$", line)
    return bool(m) and m.group(1)[0] == fence[0] and len(m.group(1)) >= len(fence)


def _terminates_table(line: str) -> bool:
    """Block starts that end a table body (markdown-it uses the blockquote terminator set)."""
    return bool(
        _FENCE_OPEN.match(line) or _BLOCKQUOTE.match(line) or _HR.match(line)
        or _LIST.match(line) or _HEADING.match(line)
    )


def split_row(line: str) -> list[str]:
    """
    Split one table row into trimmed cells. `\\|` is a literal pipe; a pipe inside an
    inline code span does not split. One leading and one trailing pipe are optional.
    """
    s = line.strip()
    cells: list[str] = []
    cur: list[str] = []
    i = 0
    n = len(s)
    while i < n:
        ch = s[i]
        if ch == "\\" and i + 1 < n and s[i + 1] == "|":
            cur.append("|")
            i += 2
            continue
        if ch == "\\" and i + 1 < n and s[i + 1] == "`":
            cur.append(s[i:i + 2])
            i += 2
            continue
        if ch == "`":
            j = i
            while j < n and s[j] == "`":
                j += 1
            close = _find_code_close(s, j, j - i)
            if close < 0:
                cur.append(s[i:j])
                i = j
                continue
            end = close + (j - i)
            cur.append(s[i:end].replace("\\|", "|"))
            i = end
            continue
        if ch == "|":
            cells.append("".join(cur))
            cur = []
            i += 1
            continue
        cur.append(ch)
        i += 1
    cells.append("".join(cur))
    if cells and cells[0] == "":
        cells.pop(0)
    if cells and cells[-1] == "":
        cells.pop()
    return [c.strip() for c in cells]


def parse_separator(line: str) -> list[str] | None:
    """Alignments from a delimiter row (|---|:--:|), or None if `line` is not one."""
    if _indent(line) >= 4:
        return None
    s = line.lstrip(" \t")
    if len(s) < 2 or s[0] not in "|-:" or (s[1] not in "|-:" and s[1] not in " \t"):
        return None
    if s[0] == "-" and s[1] in " \t":
        return None
    if any(c not in "|-: \t" for c in s):
        return None
    parts = s.split("|")
    aligns: list[str] = []
    for idx, part in enumerate(parts):
        t = part.strip()
        if not t:
            if idx == 0 or idx == len(parts) - 1:
                continue
            return None
        if not _SEP_CELL.match(t):
            return None
        if t.endswith(":"):
            aligns.append("center" if t.startswith(":") else "right")
        elif t.startswith(":"):
            aligns.append("left")
        else:
            aligns.append("")
    return aligns


def _try_table(lines: list[str], i: int) -> tuple[Table, int] | None:
    """Parse a table whose header is lines[i]. Returns (table, index after it) or None."""
    if i + 1 >= len(lines):
        return None
    header = lines[i]
    if "|" not in header or _indent(header) >= 4 or not header.strip():
        return None
    aligns = parse_separator(lines[i + 1])
    if aligns is None:
        return None
    headers = split_row(header)
    if not headers or len(headers) != len(aligns):
        return None
    ncol = len(headers)
    rows: list[list[str]] = []
    j = i + 2
    while j < len(lines):
        line = lines[j]
        if not line.strip() or _indent(line) >= 4 or _terminates_table(line):
            break
        cells = split_row(line)[:ncol]
        cells += [""] * (ncol - len(cells))
        rows.append(cells)
        j += 1
    return Table(headers, aligns, rows), j


def parse_segments(text: str) -> list[Segment]:
    """Split markdown into text, fenced-code and table segments. Text is never modified."""
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    segs: list[Segment] = []

    def push(kind: str, line: str) -> None:
        if segs and segs[-1].type == kind:
            segs[-1].lines.append(line)
        else:
            segs.append(Segment(kind, [line]))

    i = 0
    fence: str | None = None
    while i < len(lines):
        line = lines[i]
        if fence is not None:
            push("code", line)
            if _is_fence_close(line, fence):
                fence = None
            i += 1
            continue
        m = _FENCE_OPEN.match(line)
        if m:
            fence = m.group(1)
            push("code", line)
            i += 1
            continue
        parsed = _try_table(lines, i)
        if parsed:
            table, nxt = parsed
            segs.append(Segment("table", lines[i:nxt], table))
            i = nxt
            continue
        push("text", line)
        i += 1
    return segs


def find_tables(text: str) -> list[Table]:
    return [s.table for s in parse_segments(text) if s.type == "table" and s.table]


# ---------------------------------------------------------------------------
# Building tables (for tool output)
# ---------------------------------------------------------------------------


def _escape_cell(value) -> str:
    s = "" if value is None else str(value)
    s = s.replace("\r\n", " ").replace("\n", " ").replace("\r", " ")
    return s.replace("|", "\\|").strip()


def _sep_cell(align: str) -> str:
    return {"left": ":---", "center": ":---:", "right": "---:"}.get(align, "---")


def md_table(headers: list, rows: list[list], aligns: list[str] | None = None) -> str:
    """Build a GFM table. Pipes in cells are escaped and newlines flattened. No trailing newline."""
    ncol = len(headers)
    aligns = list(aligns or []) + [""] * ncol
    out = [
        "| " + " | ".join(_escape_cell(h) for h in headers) + " |",
        "|" + "|".join(_sep_cell(a) for a in aligns[:ncol]) + "|",
    ]
    for row in rows:
        cells = list(row)[:ncol] + [""] * (ncol - len(row))
        out.append("| " + " | ".join(_escape_cell(c) for c in cells) + " |")
    return "\n".join(out)


# ---------------------------------------------------------------------------
# Plain-text rendering
# ---------------------------------------------------------------------------

BOX_STYLES = {
    "unicode": {"tl": "┌", "tm": "┬", "tr": "┐", "ml": "├", "mm": "┼", "mr": "┤",
                "bl": "└", "bm": "┴", "br": "┘", "h": "─", "v": "│"},
    "ascii":   {"tl": "+", "tm": "+", "tr": "+", "ml": "+", "mm": "+", "mr": "+",
                "bl": "+", "bm": "+", "br": "+", "h": "-", "v": "|"},
}


def _pad(display: str, plain_width: int, width: int, align: str) -> str:
    gap = max(0, width - plain_width)
    if align == "right":
        return " " * gap + display
    if align == "center":
        left = gap // 2
        return " " * left + display + " " * (gap - left)
    return display + " " * gap


def table_width(table: Table) -> int:
    """Width of the boxed rendering: column widths + 3 per column + 1."""
    widths = _column_widths(table)
    return sum(widths) + 3 * len(widths) + 1


def _column_widths(table: Table) -> list[int]:
    widths = [display_width(strip_inline(h)) for h in table.headers]
    for row in table.rows:
        for c, cell in enumerate(row):
            widths[c] = max(widths[c], display_width(strip_inline(cell)))
    return widths


def render_box(table: Table, style: str = "unicode", bold=None) -> list[str]:
    b = BOX_STYLES[style]
    widths = _column_widths(table)

    def border(left: str, mid: str, right: str) -> str:
        return left + mid.join(b["h"] * (w + 2) for w in widths) + right

    def line(cells: list[str], header: bool) -> str:
        parts = []
        for c, cell in enumerate(cells):
            plain = strip_inline(cell)
            if header and bold:
                shown = bold(plain)
            else:
                shown = strip_inline(cell, bold=bold)
            parts.append(" " + _pad(shown, display_width(plain), widths[c], table.aligns[c]) + " ")
        return b["v"] + b["v"].join(parts) + b["v"]

    out = [border(b["tl"], b["tm"], b["tr"]), line(table.headers, True), border(b["ml"], b["mm"], b["mr"])]
    out += [line(r, False) for r in table.rows]
    out.append(border(b["bl"], b["bm"], b["br"]))
    return out


def render_records(table: Table, bold=None) -> list[str]:
    """Vertical layout for tables too wide to box: one 'Header: value' block per row."""
    labels = [strip_inline(h) or f"Column {i + 1}" for i, h in enumerate(table.headers)]
    lw = max(display_width(lab) for lab in labels)
    rows = table.rows or [[""] * len(labels)]
    out: list[str] = []
    for r, row in enumerate(rows):
        if r:
            out.append("")
        for lab, cell in zip(labels, row):
            shown_label = bold(lab + ":") if bold else lab + ":"
            pad = " " * (lw - display_width(lab))
            value = strip_inline(cell, bold=bold)
            out.append((shown_label + pad + " " + value).rstrip())
    return out


def render_table(table: Table, max_width: int | None = None, style: str = "unicode", bold=None) -> list[str]:
    if max_width is not None and table_width(table) > max_width:
        return render_records(table, bold=bold)
    return render_box(table, style=style, bold=bold)


def render_plain(text: str, max_width: int | None = 120, style: str = "unicode", bold=None) -> str:
    """
    Markdown -> readable plain text: tables become boxed tables (or vertical records when
    wider than max_width); ** / __ bold markers and inline-code backticks are removed (or
    bold is applied through `bold`); fenced code blocks and everything else stay as-is.
    """
    out: list[str] = []
    for seg in parse_segments(text):
        if seg.type == "table" and seg.table is not None:
            out.extend(render_table(seg.table, max_width=max_width, style=style, bold=bold))
        elif seg.type == "code":
            out.extend(seg.lines)
        else:
            for line in seg.lines:
                if bold and _HEADING.match(line):
                    out.append(bold(strip_inline(line)))
                else:
                    out.append(strip_inline(line, bold=bold))
    return "\n".join(out)
