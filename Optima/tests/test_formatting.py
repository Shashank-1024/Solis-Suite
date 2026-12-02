"""
Tests for formatting.py (markdown table parsing + plain-text rendering).

Shared cases live in tests/format_cases.json and are also run by the TypeScript
suite (vscode-extension/src/test/format.test.ts), so both parsers stay in step.

Run:  python tests/test_formatting.py      (or: pytest tests/test_formatting.py)
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

import formatting as f  # noqa: E402

CASES = json.loads((ROOT / "tests" / "format_cases.json").read_text(encoding="utf-8"))


def _as_dict(t: f.Table) -> dict:
    return {"headers": t.headers, "aligns": t.aligns, "rows": t.rows}


def _case(name: str) -> dict:
    for c in CASES["cases"]:
        if c["name"] == name:
            return c
    raise KeyError(name)


# --- shared cases -----------------------------------------------------------

def test_shared_cases_parse():
    for c in CASES["cases"]:
        got = [_as_dict(t) for t in f.find_tables(c["input"])]
        assert got == c["tables"], f"{c['name']}: {got!r} != {c['tables']!r}"


def test_shared_cases_render():
    for c in CASES["cases"]:
        width = c.get("plain_max_width", 120)
        assert f.render_plain(c["input"], max_width=width) == c["plain"], c["name"]
        if "plain_ascii_narrow" in c:
            got = f.render_plain(c["input"], max_width=20, style="ascii")
            assert got == c["plain_ascii_narrow"], c["name"]


def test_shared_display_width():
    for s, w in CASES["width"]:
        assert f.display_width(s) == w, (s, f.display_width(s), w)


def test_shared_strip_inline():
    for s, expected in CASES["strip_inline"]:
        assert f.strip_inline(s) == expected, (s, f.strip_inline(s), expected)


# --- the specific behaviours asked for ----------------------------------------

def test_normal_table():
    (t,) = f.find_tables(_case("normal table")["input"])
    assert t.headers == ["Name", "Age"] and t.rows == [["Ann", "30"], ["Bob", "4"]]


def test_alignment_colons():
    (t,) = f.find_tables(_case("alignment colons")["input"])
    assert t.aligns == ["left", "center", "right", ""]
    box = f.render_box(t)
    assert box[3] == "│ left │ mid │    7 │ x │"      # right-aligned 7, centred "mid"
    assert box[4] == "│ a    │  b  │ 1234 │ y │"


def test_escaped_pipe():
    (t,) = f.find_tables("| A | B |\n|---|---|\n| x \\| y | z |")
    assert t.rows == [["x | y", "z"]]


def test_pipe_inside_backticks():
    (t,) = f.find_tables("| Cmd | Desc |\n|---|---|\n| `a|b` | d |")
    assert t.rows == [["`a|b`", "d"]]
    assert "│ a|b " in f.render_plain("| Cmd | Desc |\n|---|---|\n| `a|b` | d |")


def test_uneven_columns_are_padded_and_trimmed():
    (t,) = f.find_tables(_case("uneven columns")["input"])
    assert all(len(r) == 3 for r in t.rows)
    assert t.rows[0] == ["1", "", ""] and t.rows[1] == ["1", "2", "3"]


def test_emoji_and_cjk_width():
    assert f.display_width("東京") == 4
    assert f.display_width("🔴 down") == 7
    assert f.display_width("⚠\ufe0f") == 2
    lines = f.render_plain(_case("emoji and CJK width")["input"]).splitlines()
    # Every boxed line has the same display width, so the right border lines up.
    assert len({f.display_width(line) for line in lines}) == 1


def test_text_without_table_is_untouched_except_inline_markers():
    text = "line one | has a pipe\n  indented line\n\nlast"
    assert f.find_tables(text) == []
    assert f.render_plain(text) == text


def test_two_tables():
    assert len(f.find_tables(_case("two tables in one output")["input"])) == 2


def test_fenced_code_is_left_verbatim():
    text = "```\n**x** `y`\n| A | B |\n|---|---|\n```"
    assert f.find_tables(text) == []
    assert f.render_plain(text) == text


def test_wide_table_uses_records():
    c = _case("wide table switches to records")
    out = f.render_plain(c["input"], max_width=60)
    assert "┌" not in out and out.startswith("Project:    Optima")
    assert "┌" in f.render_plain(c["input"], max_width=200)


def test_ansi_bold_padding_ignores_escape_codes():
    bold = lambda s: f"\x1b[1m{s}\x1b[22m"  # noqa: E731
    lines = f.render_plain("| A | B |\n|---|---|\n| **x** | yy |", bold=bold).splitlines()
    assert "\x1b[1mx\x1b[22m" in lines[3]
    plain = [line.replace("\x1b[1m", "").replace("\x1b[22m", "") for line in lines]
    assert len({f.display_width(line) for line in plain}) == 1


def test_md_table_round_trip():
    md = f.md_table(["Name", "Note"], [["a|b", "line\nbreak"], ["only one"]], ["left", ""])
    assert md.splitlines()[1] == "|:---|---|"
    (t,) = f.find_tables(md)
    assert t.rows == [["a|b", "line break"], ["only one", ""]]
    assert t.aligns == ["left", ""]


if __name__ == "__main__":
    tests = [(n, fn) for n, fn in sorted(globals().items()) if n.startswith("test_") and callable(fn)]
    failed = 0
    for name, fn in tests:
        try:
            fn()
            print(f"PASS {name}")
        except Exception as e:  # noqa: BLE001
            failed += 1
            print(f"FAIL {name}: {e!r}")
    print(f"\n{len(tests) - failed}/{len(tests)} passed")
    sys.exit(1 if failed else 0)
