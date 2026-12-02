/**
 * Tests for changelogCore.ts and changeTracking.ts (Node's built-in runner; no VS Code needed).
 *   npm test
 * Shared cases come from ../../tests/changelog_cases.json, the same file tests/test_changelog.py runs,
 * so the TypeScript port of difflib, the .gitignore rules and the formatting stay identical to Python.
 * Every test uses a temporary OPTIMA_HOME, never the real ~/.optima.
 */
import { test, beforeEach, afterEach } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as core from '../changelogCore';
import {
  ChangeWindow, DiskChangeProcessor, GitActivity, changeHookInstalled, changeLineSpan, classifyEvent, needsClipboard,
} from '../changeTracking';
import { toCsv, toRow } from '../changeLogRows';

interface DiffCase { name: string; old: string[]; new: string[]; ranges: [number, number][]; added: number; removed: number; lines: string; plus_minus: string; }
interface Fixtures {
  diff: DiffCase[];
  split_lines: [string, string[]][];
  format: [Record<string, unknown>, string, string][];
  gitignore: { name: string; files: Record<string, string>; checks: [string, boolean][] }[];
}
const OPTIMA_ROOT = path.join(__dirname, '..', '..', '..');
const FIX: Fixtures = JSON.parse(fs.readFileSync(path.join(OPTIMA_ROOT, 'tests', 'changelog_cases.json'), 'utf8'));

let dir = '';
let proj = '';
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'optima-cl-ts-'));
  proj = path.join(dir, 'proj');
  fs.mkdirSync(proj, { recursive: true });
  fs.mkdirSync(path.join(dir, 'home'));
  process.env.OPTIMA_HOME = path.join(dir, 'home');
  fs.writeFileSync(path.join(dir, 'home', 'registry.json'), JSON.stringify({ projects: { Proj: { path: proj } } }));
  core.clearGitignoreCache();
});
afterEach(() => {
  delete process.env.OPTIMA_HOME;
  fs.rmSync(dir, { recursive: true, force: true });
});
const write = (rel: string, text: string) => {
  const p = path.join(proj, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
  return p;
};
const lines = (n: number, prefix = 'line') => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}\n`).join('');
const CFG: core.ChangeLogConfig = { burst_seconds: 30, retention_days: 90, snapshot_cap_mb: 200 };

// --- shared cases (identical expectations to tests/test_changelog.py) -----------

test('shared: diff -> ranges (port of difflib, autojunk included)', () => {
  for (const c of FIX.diff) {
    const r = core.diffRanges(c.old, c.new);
    assert.deepEqual(r.ranges, c.ranges, c.name);
    assert.deepEqual([r.added, r.removed], [c.added, c.removed], c.name);
    assert.equal(core.formatLines({ change: 'modified', ...r }), c.lines, c.name);
    assert.equal(core.formatPlusMinus({ change: 'modified', ...r }), c.plus_minus, c.name);
  }
});

test('shared: split lines and formatting', () => {
  for (const [text, want] of FIX.split_lines) { assert.deepEqual(core.splitLines(text), want, JSON.stringify(text)); }
  for (const [entry, l, pm] of FIX.format) {
    assert.equal(core.formatLines(entry as never), l);
    assert.equal(core.formatPlusMinus(entry as never), pm);
  }
});

test('shared: .gitignore rules', () => {
  for (const c of FIX.gitignore) {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'optima-gi-'));
    try {
      for (const [rel, text] of Object.entries(c.files)) {
        fs.mkdirSync(path.dirname(path.join(d, rel)), { recursive: true });
        fs.writeFileSync(path.join(d, rel), text);
      }
      const gi = new core.GitIgnore(d);
      for (const [p, want] of c.checks) { assert.equal(gi.isIgnored(p), want, `${c.name}: ${p}`); }
    } finally { fs.rmSync(d, { recursive: true, force: true }); }
  }
});

test('opcodes match difflib on random edits', () => {
  // Deterministic pseudo-random edits; expectations cross-checked by the Python suite through the JSON file,
  // here we check internal consistency: applying the opcodes to a reproduces b.
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let round = 0; round < 200; round++) {
    const a = Array.from({ length: Math.floor(rnd() * 40) }, () => `l${Math.floor(rnd() * 8)}`);
    const b = a.slice();
    for (let k = 0; k < 4; k++) {
      const at = Math.floor(rnd() * (b.length + 1));
      if (rnd() < 0.5) { b.splice(at, Math.floor(rnd() * 3)); } else { b.splice(at, 0, `n${Math.floor(rnd() * 8)}`); }
    }
    const rebuilt: string[] = [];
    for (const [tag, i1, i2, j1, j2] of core.getOpcodes(a, b)) {
      if (tag === 'equal') { rebuilt.push(...a.slice(i1, i2)); } else { rebuilt.push(...b.slice(j1, j2)); }
    }
    assert.deepEqual(rebuilt, b);
  }
});

// --- exclusions -------------------------------------------------------------------

test('exclusions: folders, gitignore, ~/.optima, binary, size', () => {
  write('.gitignore', '*.secret\nout/\n');
  for (const rel of ['.git/config', 'node_modules/a/b.js', 'venv/x.py', '.venv/x.py', 'dist/a.js', 'build/a.js',
    'src/__pycache__/m.pyc', 'key.secret', 'out/a.txt']) {
    assert.ok(core.exclusionReason(proj, rel), rel);
  }
  assert.equal(core.exclusionReason(proj, 'src/main.ts'), null);
  assert.equal(core.contentReason(Buffer.alloc(core.MAX_FILE_BYTES + 1, 97)), 'larger than 1 MB');
  assert.equal(core.contentReason(Buffer.from('a\0b')), 'binary');
  // A project containing OPTIMA_HOME never logs inside it.
  fs.writeFileSync(path.join(dir, 'home', 'registry.json'), JSON.stringify({ projects: { Whole: { path: dir } } }));
  assert.equal(core.exclusionReason(dir, 'home/notes.txt'), 'inside ~/.optima');
});

// --- bursts (fake clock) ------------------------------------------------------------

test('burst grouping with a fake clock', async () => {
  const t = 1_800_000_000_000;
  const rec = (rel: string, text: string, editor: core.Editor, dt: number, isNew = false) =>
    core.recordChange(proj, rel, Buffer.from(text), { editor, confirmed: editor !== core.EDITOR_LIKELY, now: t + dt * 1000, config: CFG, isNew });
  const base = lines(20);
  write('a.py', base);
  await core.setSnapshot(proj, 'a.py', Buffer.from(base));
  const a1 = base.replace('line 3\n', 'line 3 edited\n');
  await rec('a.py', a1, core.EDITOR_USER, 0);
  const a2 = a1.replace('line 10\n', 'line 10 edited\n');
  await rec('a.py', a2, core.EDITOR_USER, 20);
  const a3 = a2.replace('line 15\n', 'line 15 edited\n');
  await rec('a.py', a3, core.EDITOR_USER, 45);
  const a4 = a3.replace('line 1\n', 'line 1 edited\n');
  await rec('a.py', a4, core.EDITOR_USER, 80);        // > 30 s idle: new burst
  const a5 = a4.replace('line 2\n', 'line 2 by ai\n');
  await rec('a.py', a5, core.EDITOR_LIKELY, 82);      // editor change
  await rec('b.py', 'x\ny\n', core.EDITOR_LIKELY, 83, true); // file switch
  const rows = core.groupBursts(core.readEntries(proj)).map((r) => [r.editor, r.file, core.formatLines(r), core.formatPlusMinus(r)]);
  assert.deepEqual(rows, [
    [core.EDITOR_LIKELY, 'b.py', 'new (1\u20132)', '+2 \u22120'],
    [core.EDITOR_LIKELY, 'a.py', '2', '+1 \u22121'],
    [core.EDITOR_USER, 'a.py', '1', '+1 \u22121'],
    [core.EDITOR_USER, 'a.py', '3, 10, 15', '+3 \u22123'],
  ]);
  assert.equal(core.readEntries(proj).length, 6);
});

test('Python and TypeScript continue the same burst', async () => {
  write('shared.py', lines(10));
  await core.setSnapshot(proj, 'shared.py', Buffer.from(lines(10)));
  await core.recordChange(proj, 'shared.py', Buffer.from(lines(10).replace('line 2\n', 'two\n')), { editor: core.EDITOR_CLAUDE, confirmed: true, config: CFG });
  const py = await runPython(`
import changelog as c
c.record_change(${JSON.stringify(proj)}, "shared.py", ${JSON.stringify(lines(10).replace('line 2\n', 'two\n').replace('line 8\n', 'eight\n'))}.encode(), c.EDITOR_CLAUDE, True)
`);
  assert.equal(py.code, 0, py.err);
  const rows = core.groupBursts(core.readEntries(proj));
  assert.equal(rows.length, 1);
  assert.equal(core.formatLines(rows[0]), '2, 8');
});

// --- classification -------------------------------------------------------------------

const facts = (over: Partial<Parameters<typeof classifyEvent>[0]> = {}) => ({
  dirtyAfter: true, isActiveEditor: true, msSinceUserActivity: 50, maxLines: 1, insertedText: 'x',
  clipboard: null, isUndoRedo: false, duringSave: false, ...over,
});

test('classification: not dirty after the change is a disk reload', () => {
  assert.equal(classifyEvent(facts({ dirtyAfter: false, maxLines: 40 })).kind, 'disk');
});
test('classification: typing in the active editor is User', () => {
  assert.equal(classifyEvent(facts({ maxLines: 10, insertedText: 'a\nb\nc' })).kind, 'user');
});
test('classification: big change while idle, not a paste -> likely', () => {
  const c = classifyEvent(facts({ msSinceUserActivity: 5000, maxLines: 5, insertedText: 'a\nb\nc\nd\ne', clipboard: 'other' }));
  assert.equal(c.kind, 'likely');
});
test('classification: big change in a non-active document -> likely even with recent activity elsewhere', () => {
  assert.equal(classifyEvent(facts({ isActiveEditor: false, msSinceUserActivity: 10, maxLines: 4, insertedText: '1\n2\n3\n4', clipboard: '' })).kind, 'likely');
});
test('classification: paste (inserted text equals clipboard) is User', () => {
  const text = 'line one\r\nline two\r\nline three';
  assert.equal(classifyEvent(facts({ msSinceUserActivity: 9000, maxLines: 3, insertedText: text, clipboard: 'line one\nline two\nline three\n' })).kind, 'user');
});
test('classification: fewer than 3 lines is never likely', () => {
  assert.equal(classifyEvent(facts({ isActiveEditor: false, msSinceUserActivity: null, maxLines: 2, insertedText: 'a\nb' })).kind, 'neutral');
});
test('classification: undo/redo and format-on-save are User', () => {
  assert.equal(classifyEvent(facts({ isActiveEditor: false, maxLines: 9, isUndoRedo: true })).kind, 'user');
  assert.equal(classifyEvent(facts({ msSinceUserActivity: 9000, maxLines: 9, duringSave: true })).kind, 'user');
});
test('classification: thresholds are settings', () => {
  const f = facts({ isActiveEditor: false, maxLines: 4, insertedText: '1\n2\n3\n4', clipboard: '' });
  assert.equal(classifyEvent(f, { likelyMinLines: 5, idleMs: 2000 }).kind, 'neutral');
  assert.equal(classifyEvent(facts({ msSinceUserActivity: 2500, maxLines: 4, insertedText: '1\n2\n3\n4', clipboard: '' }), { likelyMinLines: 3, idleMs: 3000 }).kind, 'user');
});
test('classification: clipboard is read only when it can matter', () => {
  const s = { likelyMinLines: 3, idleMs: 2000 };
  assert.equal(needsClipboard(facts({ maxLines: 1, msSinceUserActivity: 9000 }), s), false);
  assert.equal(needsClipboard(facts({ maxLines: 5, msSinceUserActivity: 10 }), s), false);
  assert.equal(needsClipboard(facts({ maxLines: 5, msSinceUserActivity: 9000 }), s), true);
});
test('line span counts inserts and replacements, not pure deletions', () => {
  assert.equal(changeLineSpan(4, 4, 'a\nb\nc'), 3);
  assert.equal(changeLineSpan(2, 9, ''), 0);
  assert.equal(changeLineSpan(2, 6, 'x'), 5);
});
test('window: likely only when no event showed the user at work', () => {
  const w = new ChangeWindow(0);
  w.add({ kind: 'likely', reason: 'big' }, 1);
  w.add({ kind: 'neutral', reason: 'small' }, 2);
  assert.equal(w.editor, core.EDITOR_LIKELY);
  w.add({ kind: 'user', reason: 'typing' }, 3);
  assert.equal(w.editor, core.EDITOR_USER);
  assert.equal(new ChangeWindow(0).editor, core.EDITOR_USER);
});

// --- disk changes: dedup, git window, own save ----------------------------------------

function processor(ownSave: Set<string> = new Set(), git = new GitActivity(3000)) {
  const reports: string[] = [];
  const p = new DiskChangeProcessor({
    now: () => Date.now(),
    ownWriteWithin: (f) => ownSave.has(f),
    report: (f, d) => reports.push(`${path.basename(f)}: ${d}`),
    onLogged: () => undefined,
  }, git, () => ({ settleMs: 40, ownSaveMs: 2000 }));
  return { p, reports, git };
}

test('disk: confirmed entry with the same hash is not logged again', async () => {
  const f = write('c.py', lines(5));
  await core.setSnapshot(proj, 'c.py', Buffer.from(lines(5)));
  const changed = lines(5).replace('line 3\n', 'three\n');
  fs.writeFileSync(f, changed);
  await core.recordChange(proj, 'c.py', Buffer.from(changed), { editor: core.EDITOR_CLAUDE, confirmed: true });
  const { p, reports } = processor();
  p.onEvent(f, 'change');
  await p.idle();
  assert.match(reports.join('\n'), /already logged as AI Agent \(Claude Code\)/);
  assert.equal(core.readEntries(proj).length, 1);
});

test('disk: unexplained change is AI Agent (likely) with line ranges', async () => {
  const f = write('d.py', lines(5));
  await core.setSnapshot(proj, 'd.py', Buffer.from(lines(5)));
  fs.writeFileSync(f, lines(5) + 'six\nseven\n');
  const { p } = processor();
  p.onEvent(f, 'change');
  await p.idle();
  const [row] = core.groupBursts(core.readEntries(proj));
  assert.equal(row.editor, core.EDITOR_LIKELY);
  assert.equal(row.confirmed, false);
  assert.equal(core.formatLines(row), '6\u20137');
});

test('disk: changes during or within 3 s of a git operation are suppressed', async () => {
  const f = write('g.py', lines(5));
  await core.setSnapshot(proj, 'g.py', Buffer.from(lines(5)));
  const git = new GitActivity(3000);
  const { p, reports } = processor(new Set(), git);
  fs.writeFileSync(f, 'checked out\n');
  p.onEvent(f, 'change');
  git.note(proj);  // HEAD changes after the files are written
  await p.idle();
  assert.match(reports.join('\n'), /git operation/);
  assert.equal(core.readEntries(proj).length, 0);
  assert.equal((await core.readSnapshot(proj, 'g.py'))!.toString(), 'checked out\n'); // snapshot follows git
  // index.lock present = a git operation is running
  fs.mkdirSync(path.join(proj, '.git'), { recursive: true });
  fs.writeFileSync(path.join(proj, '.git', 'index.lock'), '');
  const { p: p2, reports: r2 } = processor(new Set(), new GitActivity(3000));
  fs.writeFileSync(f, 'again\n');
  p2.onEvent(f, 'change');
  await p2.idle();
  assert.match(r2.join('\n'), /git operation/);
  // Outside the window it is logged.
  const old = new GitActivity(3000, () => Date.now());
  old.note(proj, Date.now() - 10_000);
  assert.equal(old.covers(proj, Date.now(), false), false);
});

test('disk: own save is skipped (the editor path logs it)', async () => {
  const f = write('s.py', lines(3));
  await core.setSnapshot(proj, 's.py', Buffer.from(lines(3)));
  fs.writeFileSync(f, lines(4));
  const { p, reports } = processor(new Set([f]));
  p.onEvent(f, 'change');
  await p.idle();
  assert.match(reports.join('\n'), /saved or created from the editor/);
  assert.equal(core.readEntries(proj).length, 0);
});

test('disk: untracked project and ignored files are ignored', async () => {
  fs.writeFileSync(path.join(dir, 'home', 'registry.json'), JSON.stringify({ projects: { Proj: { path: proj, change_tracking: false } } }));
  const f = write('u.py', 'x\n');
  const { p, reports } = processor();
  p.onEvent(f, 'change');
  await p.idle();
  assert.equal(reports.length, 0);
  assert.equal(core.readEntries(proj).length, 0);
});

// --- concurrency, retention, misc ------------------------------------------------------

function runPython(code: string): Promise<{ code: number; err: string }> {
  const py = process.platform === 'win32' ? path.join(OPTIMA_ROOT, 'venv', 'Scripts', 'python.exe') : path.join(OPTIMA_ROOT, 'venv', 'bin', 'python');
  return new Promise((resolve) => {
    const child = spawn(py, ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(OPTIMA_ROOT)})\n${code}`], { env: process.env });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (c) => resolve({ code: c ?? 1, err }));
  });
}

function runNode(code: string): Promise<{ code: number; err: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', code], { env: process.env });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    child.on('close', (c) => resolve({ code: c ?? 1, err }));
  });
}

test('concurrent appends from Node and Python processes', async () => {
  const count = 20;
  const corePath = JSON.stringify(path.join(__dirname, '..', 'changelogCore.js'));
  const jobs: Promise<{ code: number; err: string }>[] = [];
  for (let w = 0; w < 3; w++) {
    jobs.push(runNode(`const c=require(${corePath});(async()=>{for(let i=0;i<${count};i++){await c.recordChange(${JSON.stringify(proj)},'n${w}.txt',Buffer.from('${w}\\n'+i+'\\n'),{editor:c.EDITORS[${w}],confirmed:true,isNew:i===0});}})().catch(e=>{console.error(e);process.exit(1);});`));
    jobs.push(runPython(`import changelog as c\nfor i in range(${count}):\n    c.record_change(${JSON.stringify(proj)}, "p${w}.txt", f"${w}\\n{i}\\n".encode(), c.EDITORS[${w}], True, is_new=(i == 0))`));
  }
  const results = await Promise.all(jobs);
  for (const r of results) { assert.equal(r.code, 0, r.err); }
  const raw = fs.readFileSync(core.logPath(proj), 'utf8').split('\n').filter(Boolean);
  const parsed = raw.map((l) => JSON.parse(l));   // every line is whole JSON
  assert.equal(parsed.length, 6 * count);
  assert.equal(new Set(parsed.map((e) => e.id)).size, parsed.length);
  assert.equal(fs.existsSync(path.join(core.projectDir(proj), 'log.lock')), false);
});

test('retention compaction drops old and superseded entries', async () => {
  const now = Date.now();
  write('o.py', 'a\n');
  await core.setSnapshot(proj, 'o.py', Buffer.from('a\n'));
  await core.recordChange(proj, 'o.py', Buffer.from('a\nb\n'), { editor: core.EDITOR_USER, confirmed: true, now: now - 100 * 86400_000, config: CFG });
  write('n.py', 'a\n');
  await core.setSnapshot(proj, 'n.py', Buffer.from('a\n'));
  await core.recordChange(proj, 'n.py', Buffer.from('a\nb\n'), { editor: core.EDITOR_USER, confirmed: true, now: now - 60_000, config: CFG });
  await core.recordChange(proj, 'n.py', Buffer.from('a\nb\nc\n'), { editor: core.EDITOR_USER, confirmed: true, now: now - 50_000, config: CFG });
  assert.deepEqual(await core.compact(proj, 90, now), { kept: 1, dropped: 2 });
  const rows = core.groupBursts(core.readEntries(proj));
  assert.deepEqual(rows.map((r) => [r.file, core.formatLines(r)]), [['n.py', '2\u20133']]);
});

test('seeding writes snapshots for text files only, and is throttled', async () => {
  write('.gitignore', 'ignored.txt\n');
  write('src/a.ts', 'a\n');
  write('ignored.txt', 'x\n');
  write('node_modules/m/index.js', 'x\n');
  fs.writeFileSync(path.join(proj, 'img.bin'), Buffer.from([1, 0, 2]));
  const s = await core.seedSnapshots(proj, { batch: 1, pauseMs: 1 });
  assert.equal(s.written, 2); // .gitignore and src/a.ts
  assert.ok(await core.readSnapshot(proj, 'src/a.ts'));
  assert.equal(await core.readSnapshot(proj, 'ignored.txt'), null);
  assert.equal(await core.readSnapshot(proj, 'img.bin'), null);
});

test('project lookup: deepest registered root, tracking flag', () => {
  const inner = path.join(proj, 'pkg');
  fs.writeFileSync(path.join(dir, 'home', 'registry.json'), JSON.stringify({
    projects: { Outer: { path: proj }, Inner: { path: inner, change_tracking: false } },
  }));
  assert.equal(core.findProject(path.join(inner, 'x.ts'))!.name, 'Inner');
  assert.equal(core.findProject(path.join(inner, 'x.ts'))!.tracked, false);
  assert.equal(core.findProject(path.join(proj, 'y.ts'))!.name, 'Outer');
  assert.equal(core.findProject(path.join(dir, 'elsewhere.ts')), null);
  assert.equal(core.projectId(proj), core.projectId(proj + path.sep));
});

test('hook detection and CSV export', () => {
  const home = path.join(dir, 'fakehome');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  assert.equal(changeHookInstalled(proj, home), false);
  fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({
    hooks: { PostToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'py', args: ['C:/Optima/hooks/claude_change_hook.py', 'post'] }] }] },
  }));
  assert.equal(changeHookInstalled(proj, home), true);
  const csv = toCsv([toRow({
    id: '1', burst: '1', editor: core.EDITOR_LIKELY, editor_detail: '', confirmed: false, timestamp: '2026-12-02T10:42:00.000Z',
    started: '', file: 'src/a,b.py', change: 'modified', ranges: [[12, 18], [40, 40]], added: 12, removed: 3, line_count: 50,
    content_hash: null, session_id: null,
  })]);
  const [head, row] = csv.replace('\uFEFF', '').trim().split('\r\n');
  assert.equal(head, 'Sr. no.,Editor,Date & time,File,Lines,Lines +/\u2212');
  // Fields with commas are quoted (date, file, multi-range lines).
  assert.match(row, /^1,AI Agent \(likely\),"\d{2} Dec 2026, \d{2}:\d{2}","src\/a,b\.py","12\u201318, 40",\+12 \u22123$/);
});

test('disk: folders and never-tracked deletions are not logged', async () => {
  fs.mkdirSync(path.join(proj, 'folder'), { recursive: true });
  const { p, reports } = processor();
  p.onEvent(path.join(proj, 'folder'), 'change');
  p.onEvent(path.join(proj, 'gone.txt'), 'delete');
  await p.idle();
  assert.match(reports.join('\n'), /never tracked/);
  assert.equal(core.readEntries(proj).length, 0);
  // A tracked file deleted on disk is logged as deleted.
  const f = write('known.py', 'a\nb\n');
  await core.setSnapshot(proj, 'known.py', Buffer.from('a\nb\n'));
  fs.rmSync(f);
  p.onEvent(f, 'delete');
  await p.idle();
  const [row] = core.groupBursts(core.readEntries(proj));
  assert.deepEqual([row.file, core.formatLines(row), core.formatPlusMinus(row)], ['known.py', 'deleted', '+0 −2']);
});
