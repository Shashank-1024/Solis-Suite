/**
 * Optima Change Log core: the TypeScript twin of changelog.py (no vscode import, so it can
 * be unit-tested in plain Node). Same files, same lock protocol, same burst rules, same
 * diff -> ranges algorithm (a port of Python's difflib.SequenceMatcher with autojunk), same
 * .gitignore rules. tests/changelog_cases.json is run by both test suites.
 *
 * The log stores metadata only (paths, line numbers, counts, hashes), never code.
 */
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const EDITOR_USER = 'User';
export const EDITOR_CLAUDE = 'AI Agent (Claude Code)';
export const EDITOR_MCP = 'AI Agent (via MCP)';
export const EDITOR_LIKELY = 'AI Agent (likely)';
export type Editor = typeof EDITOR_USER | typeof EDITOR_CLAUDE | typeof EDITOR_MCP | typeof EDITOR_LIKELY;
export const EDITORS: Editor[] = [EDITOR_USER, EDITOR_CLAUDE, EDITOR_MCP, EDITOR_LIKELY];

export const MAX_FILE_BYTES = 1024 * 1024;
export const EXCLUDED_DIRS = new Set(['.git', 'node_modules', 'venv', '.venv', 'dist', 'build', '__pycache__']);
export interface ChangeLogConfig { burst_seconds: number; retention_days: number; snapshot_cap_mb: number; }
export const DEFAULT_CONFIG: ChangeLogConfig = { burst_seconds: 30, retention_days: 90, snapshot_cap_mb: 200 };
const LOCK_STALE_MS = 10_000;
const LOCK_TIMEOUT_MS = 5_000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EN_DASH = '–';
const MINUS = '−';

export type ChangeKind = 'modified' | 'new' | 'deleted' | 'unknown';

export interface ChangeEntry {
  id: string;
  burst: string;
  editor: Editor;
  editor_detail: string;
  confirmed: boolean;
  timestamp: string;
  started: string;
  file: string;
  change: ChangeKind;
  ranges: [number, number][];
  added: number;
  removed: number;
  line_count: number;
  content_hash: string | null;
  session_id: string | null;
}

// ---------------------------------------------------------------------------
// Paths, ids, registry, config
// ---------------------------------------------------------------------------

export function optimaHome(): string {
  const env = (process.env.OPTIMA_HOME || '').trim();
  return env ? env : path.join(os.homedir(), '.optima');
}
export function changelogDir(): string { return path.join(optimaHome(), 'changelog'); }

/** Same as changelog.norm_path and optimaRunner.normalizePath. */
export function normPath(p: string): string {
  let n = path.resolve(p).replace(/\\/g, '/');
  while (n.length > 1 && n.endsWith('/') && !/^[A-Za-z]:\/$/.test(n)) { n = n.slice(0, -1); }
  n = n.replace(/^([A-Za-z]:)\/$/, '$1');
  return process.platform === 'win32' ? n.toLowerCase() : n;
}

const sha1 = (s: string) => crypto.createHash('sha1').update(s, 'utf8').digest('hex');
export function sha256(data: Buffer): string { return crypto.createHash('sha256').update(data).digest('hex'); }
export function projectId(root: string): string { return sha1(normPath(root)).slice(0, 16); }
export function projectDir(root: string): string { return path.join(changelogDir(), projectId(root)); }
export function logPath(root: string): string { return path.join(projectDir(root), 'log.jsonl'); }
export function snapshotKey(rel: string): string {
  return sha1(process.platform === 'win32' ? rel.toLowerCase() : rel).slice(0, 24);
}

export interface RegistryEntry { path: string; change_tracking?: boolean; }
export function loadRegistry(): Record<string, RegistryEntry> {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(optimaHome(), 'registry.json'), 'utf8'));
    return data && typeof data.projects === 'object' && data.projects ? data.projects : {};
  } catch { return {}; }
}
export function isTracked(entry: RegistryEntry | undefined): boolean { return !!entry && entry.change_tracking !== false; }

export interface ProjectRef { name: string; root: string; tracked: boolean; }
/** Registered project containing filePath (deepest root wins), or null. */
export function findProject(filePath: string, registry = loadRegistry()): ProjectRef | null {
  const target = normPath(filePath);
  let best: (ProjectRef & { norm: string }) | null = null;
  for (const [name, entry] of Object.entries(registry)) {
    if (!entry || typeof entry.path !== 'string') { continue; }
    const root = normPath(entry.path);
    if (target.startsWith(root + '/') && (!best || root.length > best.norm.length)) {
      best = { name, root: entry.path, tracked: isTracked(entry), norm: root };
    }
  }
  return best ? { name: best.name, root: best.root, tracked: best.tracked } : null;
}

export function loadConfig(): ChangeLogConfig {
  const cfg = { ...DEFAULT_CONFIG };
  try {
    const data = JSON.parse(fs.readFileSync(path.join(changelogDir(), 'config.json'), 'utf8'));
    for (const k of Object.keys(DEFAULT_CONFIG) as (keyof ChangeLogConfig)[]) {
      if (typeof data[k] === 'number' && data[k] > 0) { cfg[k] = data[k]; }
    }
  } catch { /* defaults */ }
  return cfg;
}

/** Shared settings for every writer (Python reads the same file). Written only when it changes. */
export function saveConfig(cfg: ChangeLogConfig): void {
  const file = path.join(changelogDir(), 'config.json');
  const text = JSON.stringify(cfg, null, 2) + '\n';
  try { if (fs.readFileSync(file, 'utf8') === text) { return; } } catch { /* write it */ }
  fs.mkdirSync(changelogDir(), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

export function relPath(root: string, filePath: string): string {
  return path.relative(path.resolve(root), path.resolve(filePath)).replace(/\\/g, '/');
}

// ---------------------------------------------------------------------------
// .gitignore (same rules as changelog.GitIgnore)
// ---------------------------------------------------------------------------

function escapeRe(c: string): string { return c.replace(/[.*+?^${}()|[\]\\\/-]/g, '\\$&'); }

export function globToRegex(pat: string): string {
  const out: string[] = [];
  const n = pat.length;
  let i = 0;
  while (i < n) {
    const c = pat[i];
    if (c === '*') {
      if (pat.startsWith('**', i)) {
        const beforeOk = i === 0 || pat[i - 1] === '/';
        const after = i + 2;
        if (beforeOk && after < n && pat[after] === '/') { out.push('(?:.*/)?'); i = after + 1; continue; }
        if (beforeOk && after === n) { out.push('.*'); i = after; continue; }
        out.push('[^/]*'); i = after; continue;
      }
      out.push('[^/]*');
    } else if (c === '?') {
      out.push('[^/]');
    } else if (c === '[') {
      const j = pat.indexOf(']', i + 1 < n && (pat[i + 1] === '!' || pat[i + 1] === '^') ? i + 2 : i + 1);
      if (j === -1) {
        out.push('\\[');
      } else {
        let body = pat.slice(i + 1, j);
        if (body.startsWith('!') || body.startsWith('^')) { body = '^' + body.slice(1); }
        out.push('[' + body.replace(/\\/g, '\\\\') + ']');
        i = j;
      }
    } else if (c === '\\' && i + 1 < n) {
      i += 1;
      out.push(escapeRe(pat[i]));
    } else {
      out.push(escapeRe(c));
    }
    i += 1;
  }
  return out.join('');
}

interface IgnoreRule { re: RegExp; negate: boolean; dirOnly: boolean; anchored: boolean; }

export function parseGitignore(text: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (const raw of text.split(/\n/)) {
    let line = raw.replace(/\r$/, '');
    if (!line.trim() || line.startsWith('#')) { continue; }
    while (line.endsWith(' ') && !line.endsWith('\\ ')) { line = line.slice(0, -1); }
    const negate = line.startsWith('!');
    if (negate) { line = line.slice(1); }
    if (line.startsWith('\\#') || line.startsWith('\\!')) { line = line.slice(1); }
    const dirOnly = line.endsWith('/');
    if (dirOnly) { line = line.replace(/\/+$/, ''); }
    if (!line) { continue; }
    const anchored = line.includes('/');
    if (line.startsWith('/')) { line = line.slice(1); }
    rules.push({ re: new RegExp('^(?:' + globToRegex(line) + ')$', 's'), negate, dirOnly, anchored });
  }
  return rules;
}

export class GitIgnore {
  private readonly cache = new Map<string, { mtime: number; rules: IgnoreRule[] }>();
  constructor(private readonly root: string) {}

  private rulesForDir(relDir: string): IgnoreRule[] {
    const files = relDir
      ? [path.join(this.root, relDir, '.gitignore')]
      : [path.join(this.root, '.git', 'info', 'exclude'), path.join(this.root, '.gitignore')];
    const rules: IgnoreRule[] = [];
    for (const f of files) {
      let mtime: number;
      try { mtime = fs.statSync(f).mtimeMs; } catch { this.cache.delete(f); continue; }
      let cached = this.cache.get(f);
      if (!cached || cached.mtime !== mtime) {
        try { cached = { mtime, rules: parseGitignore(fs.readFileSync(f, 'utf8')) }; } catch { continue; }
        this.cache.set(f, cached);
      }
      rules.push(...cached.rules);
    }
    return rules;
  }

  private match(sub: string, isDir: boolean): boolean {
    const parts = sub.split('/');
    let ignored = false;
    for (let depth = 0; depth < parts.length; depth++) {
      const baseDir = parts.slice(0, depth).join('/');
      const rel = parts.slice(depth).join('/');
      const name = parts[parts.length - 1];
      for (const r of this.rulesForDir(baseDir)) {
        if (r.dirOnly && !isDir) { continue; }
        if (r.re.test(r.anchored ? rel : name)) { ignored = !r.negate; }
      }
    }
    return ignored;
  }

  isIgnored(rel: string): boolean {
    const parts = rel.split('/');
    for (let i = 1; i <= parts.length; i++) {
      if (this.match(parts.slice(0, i).join('/'), i < parts.length)) { return true; }
    }
    return false;
  }
}

const gitignores = new Map<string, GitIgnore>();
export function clearGitignoreCache(): void { gitignores.clear(); }

/** Why a project path must not be logged (null = allowed). Size/binary are checked on content. */
export function exclusionReason(root: string, rel: string): string | null {
  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) { return 'outside project'; }
  const parts = rel.split('/');
  for (const p of parts) { if (EXCLUDED_DIRS.has(p)) { return `excluded folder ${p}`; } }
  const full = normPath(path.join(root, rel));
  const home = normPath(optimaHome());
  if (full === home || full.startsWith(home + '/')) { return 'inside ~/.optima'; }
  const key = normPath(root);
  let gi = gitignores.get(key);
  if (!gi) { gi = new GitIgnore(root); gitignores.set(key, gi); }
  if (gi.isIgnored(rel)) { return 'ignored by .gitignore'; }
  return null;
}

export function contentReason(data: Buffer | null): string | null {
  if (!data) { return null; }
  if (data.length > MAX_FILE_BYTES) { return 'larger than 1 MB'; }
  if (data.subarray(0, 8000).includes(0)) { return 'binary'; }
  return null;
}

// ---------------------------------------------------------------------------
// Diff: port of difflib.SequenceMatcher (isjunk=None, autojunk=True)
// ---------------------------------------------------------------------------

type Opcode = ['replace' | 'delete' | 'insert' | 'equal', number, number, number, number];

export function getOpcodes(a: string[], b: string[]): Opcode[] {
  // __chain_b
  const b2j = new Map<string, number[]>();
  b.forEach((elt, i) => {
    const list = b2j.get(elt);
    if (list) { list.push(i); } else { b2j.set(elt, [i]); }
  });
  const n = b.length;
  if (n >= 200) {
    const ntest = Math.floor(n / 100) + 1;
    for (const [elt, idxs] of [...b2j.entries()]) { if (idxs.length > ntest) { b2j.delete(elt); } }
  }
  const nothing: number[] = [];

  const findLongestMatch = (alo: number, ahi: number, blo: number, bhi: number): [number, number, number] => {
    let besti = alo, bestj = blo, bestsize = 0;
    let j2len = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const newj2len = new Map<number, number>();
      for (const j of b2j.get(a[i]) ?? nothing) {
        if (j < blo) { continue; }
        if (j >= bhi) { break; }
        const k = (j2len.get(j - 1) ?? 0) + 1;
        newj2len.set(j, k);
        if (k > bestsize) { besti = i - k + 1; bestj = j - k + 1; bestsize = k; }
      }
      j2len = newj2len;
    }
    // No junk set (isjunk=None), so only the non-junk extension loops can run.
    while (besti > alo && bestj > blo && a[besti - 1] === b[bestj - 1]) { besti--; bestj--; bestsize++; }
    while (besti + bestsize < ahi && bestj + bestsize < bhi && a[besti + bestsize] === b[bestj + bestsize]) { bestsize++; }
    return [besti, bestj, bestsize];
  };

  const la = a.length, lb = b.length;
  const queue: [number, number, number, number][] = [[0, la, 0, lb]];
  const blocks: [number, number, number][] = [];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = findLongestMatch(alo, ahi, blo, bhi);
    if (k) {
      blocks.push([i, j, k]);
      if (alo < i && blo < j) { queue.push([alo, i, blo, j]); }
      if (i + k < ahi && j + k < bhi) { queue.push([i + k, ahi, j + k, bhi]); }
    }
  }
  blocks.sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]);
  let i1 = 0, j1 = 0, k1 = 0;
  const merged: [number, number, number][] = [];
  for (const [i2, j2, k2] of blocks) {
    if (i1 + k1 === i2 && j1 + k1 === j2) { k1 += k2; } else {
      if (k1) { merged.push([i1, j1, k1]); }
      i1 = i2; j1 = j2; k1 = k2;
    }
  }
  if (k1) { merged.push([i1, j1, k1]); }
  merged.push([la, lb, 0]);

  const answer: Opcode[] = [];
  let i = 0, j = 0;
  for (const [ai, bj, size] of merged) {
    let tag: Opcode[0] | '' = '';
    if (i < ai && j < bj) { tag = 'replace'; } else if (i < ai) { tag = 'delete'; } else if (j < bj) { tag = 'insert'; }
    if (tag) { answer.push([tag, i, ai, j, bj]); }
    i = ai + size; j = bj + size;
    if (size) { answer.push(['equal', ai, i, bj, j]); }
  }
  return answer;
}

export function splitLines(text: string): string[] {
  const t = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!t) { return []; }
  const lines = t.split('\n');
  if (lines[lines.length - 1] === '') { lines.pop(); }
  return lines;
}

export function mergeRanges(ranges: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  for (const [s, e] of [...ranges].sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const last = out[out.length - 1];
    if (last && s <= last[1] + 1) { last[1] = Math.max(last[1], e); } else { out.push([s, e]); }
  }
  return out;
}

export interface DiffResult { ranges: [number, number][]; added: number; removed: number; }

export function diffRanges(oldLines: string[], newLines: string[]): DiffResult {
  const ranges: [number, number][] = [];
  let added = 0, removed = 0;
  for (const [tag, i1, i2, j1, j2] of getOpcodes(oldLines, newLines)) {
    if (tag === 'equal') { continue; }
    if (tag === 'replace' || tag === 'insert') { added += j2 - j1; ranges.push([j1 + 1, j2]); }
    if (tag === 'replace' || tag === 'delete') {
      removed += i2 - i1;
      if (tag === 'delete' && newLines.length) {
        const at = Math.max(1, Math.min(j1 + 1, newLines.length));
        ranges.push([at, at]);
      }
    }
  }
  return { ranges: mergeRanges(ranges), added, removed };
}

// ---------------------------------------------------------------------------
// Formatting (same strings as changelog.py)
// ---------------------------------------------------------------------------

type Formattable = Partial<Pick<ChangeEntry, 'change' | 'ranges' | 'added' | 'removed' | 'line_count'>>;

export function formatLines(e: Formattable): string {
  const change = e.change ?? 'modified';
  if (change === 'deleted') { return 'deleted'; }
  if (change === 'unknown') { return 'unknown'; }
  if (change === 'new') {
    const n = e.line_count ?? e.added ?? 0;
    if (n <= 0) { return 'new (empty)'; }
    return n === 1 ? 'new (1)' : `new (1${EN_DASH}${n})`;
  }
  const parts = (e.ranges ?? []).map(([s, en]) => (s === en ? `${s}` : `${s}${EN_DASH}${en}`));
  return parts.length ? parts.join(', ') : '-';
}

export function formatPlusMinus(e: Formattable): string {
  if (e.change === 'unknown') { return '?'; }
  return `+${e.added ?? 0} ${MINUS}${e.removed ?? 0}`;
}

export function formatLocalTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) { return iso; }
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------------------------------------------------------------------------
// Lock, append, tail (same protocol as changelog.Lock)
// ---------------------------------------------------------------------------

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function withLock<T>(dir: string, fn: () => Promise<T> | T, timeoutMs = LOCK_TIMEOUT_MS): Promise<T> {
  await fs.promises.mkdir(dir, { recursive: true });
  const lock = path.join(dir, 'log.lock');
  const deadline = Date.now() + timeoutMs;
  let delay = 2;
  for (;;) {
    try {
      const fh = await fs.promises.open(lock, 'wx');
      await fh.write(String(process.pid));
      await fh.close();
      break;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        try {
          const st = await fs.promises.stat(lock);
          if (Date.now() - st.mtimeMs > LOCK_STALE_MS) { await fs.promises.rm(lock, { force: true }); continue; }
        } catch { /* gone: retry */ }
      } else if (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY') {
        throw e;
      }
      if (Date.now() > deadline) { throw new Error(`Could not lock ${lock}`); }
      await sleep(delay);
      delay = Math.min(delay * 2, 25);
    }
  }
  try {
    return await fn();
  } finally {
    for (let k = 0; k < 20; k++) {
      try { await fs.promises.rm(lock, { force: true }); break; } catch { await sleep(2); }
    }
  }
}

export async function readLastEntry(file: string): Promise<ChangeEntry | null> {
  let fh: fs.promises.FileHandle | undefined;
  try {
    fh = await fs.promises.open(file, 'r');
    const { size } = await fh.stat();
    const len = Math.min(size, 65536);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');
    for (let i = lines.length - 1; i >= 0; i--) {
      const l = lines[i].trim();
      if (l) { try { return JSON.parse(l) as ChangeEntry; } catch { return null; } }
    }
    return null;
  } catch { return null; } finally { await fh?.close(); }
}

export function readEntries(root: string): ChangeEntry[] {
  let text: string;
  try { text = fs.readFileSync(logPath(root), 'utf8'); } catch { return []; }
  const out: ChangeEntry[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l) { continue; }
    try {
      const obj = JSON.parse(l);
      if (obj && typeof obj === 'object') { out.push(obj as ChangeEntry); }
    } catch { /* skip a damaged line */ }
  }
  return out;
}

export function isoNow(ms: number): string { return new Date(ms).toISOString(); }
const parseTs = (iso: string | undefined): number => { const t = Date.parse(iso ?? ''); return isNaN(t) ? 0 : t; };

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export function snapPaths(root: string, rel: string): { snap: string; base: string } {
  const key = snapshotKey(rel);
  const dir = path.join(projectDir(root), 'snapshots');
  return { snap: path.join(dir, `${key}.snap`), base: path.join(dir, `${key}.base`) };
}

async function readMaybe(p: string): Promise<Buffer | null> {
  try { return await fs.promises.readFile(p); } catch { return null; }
}
async function writeAtomic(p: string, data: Buffer): Promise<void> {
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, data);
  await fs.promises.rename(tmp, p);
}
async function removeMaybe(p: string): Promise<void> { try { await fs.promises.rm(p, { force: true }); } catch { /* ignore */ } }

export async function readSnapshot(root: string, rel: string): Promise<Buffer | null> {
  return readMaybe(snapPaths(root, rel).snap);
}

/** Store the current text as the snapshot without logging anything (seeding, git operations). */
export async function setSnapshot(root: string, rel: string, data: Buffer | null): Promise<void> {
  const { snap } = snapPaths(root, rel);
  if (data === null) { await removeMaybe(snap); return; }
  if (contentReason(data)) { return; }
  await writeAtomic(snap, data);
}

// ---------------------------------------------------------------------------
// Recording (mirror of changelog.record_change)
// ---------------------------------------------------------------------------

export interface RecordOptions {
  editor: Editor;
  confirmed: boolean;
  detail?: string;
  sessionId?: string | null;
  isNew?: boolean;
  now?: number;            // ms since epoch
  config?: ChangeLogConfig;
}

export async function recordChange(root: string, rel: string, newData: Buffer | null, o: RecordOptions): Promise<ChangeEntry | null> {
  if (!EDITORS.includes(o.editor)) { throw new Error(`unknown editor ${o.editor}`); }
  if (exclusionReason(root, rel) || contentReason(newData)) { return null; }
  const cfg = o.config ?? loadConfig();
  const now = o.now ?? Date.now();
  const pdir = projectDir(root);
  const log = path.join(pdir, 'log.jsonl');
  const { snap, base } = snapPaths(root, rel);
  return withLock(pdir, async () => {
    const last = await readLastEntry(log);
    const gap = last ? now - parseTs(last.timestamp) : -1;
    const cont = !!(last && last.editor === o.editor && last.file === rel && last.burst
      && gap >= 0 && gap <= cfg.burst_seconds * 1000);
    let change: ChangeKind;
    let baseData: Buffer | null;
    let burst: string | null;
    let started: string;
    if (cont && last) {
      change = last.change ?? 'modified';
      baseData = change === 'new' ? Buffer.alloc(0) : await readMaybe(base);
      if (change !== 'new' && change !== 'unknown' && baseData === null) { change = 'unknown'; }
      burst = last.burst;
      started = last.started ?? last.timestamp;
    } else {
      if (o.isNew) { change = 'new'; baseData = Buffer.alloc(0); } else {
        baseData = await readMaybe(snap);
        change = baseData !== null ? 'modified' : 'unknown';
      }
      if (baseData !== null && change === 'modified') { await writeAtomic(base, baseData); } else { await removeMaybe(base); }
      burst = null;
      started = isoNow(now);
    }

    let result: DiffResult;
    let lineCount = 0;
    if (newData === null) {
      const oldLines = baseData !== null ? splitLines(baseData.toString('utf8')) : [];
      change = 'deleted';
      result = { ranges: [], added: 0, removed: oldLines.length };
    } else {
      const newLines = splitLines(newData.toString('utf8'));
      lineCount = newLines.length;
      if (change === 'new') {
        result = { ranges: lineCount ? [[1, lineCount]] : [], added: lineCount, removed: 0 };
      } else if (change === 'unknown') {
        result = { ranges: [], added: 0, removed: 0 };
      } else {
        result = diffRanges(splitLines((baseData as Buffer).toString('utf8')), newLines);
        if (!cont && !result.ranges.length && !result.removed) {
          await writeAtomic(snap, newData);
          return null;
        }
      }
    }

    const id = crypto.randomBytes(6).toString('hex');
    const entry: ChangeEntry = {
      id,
      burst: burst ?? id,
      editor: o.editor,
      editor_detail: o.detail ?? '',
      confirmed: !!o.confirmed,
      timestamp: isoNow(now),
      started,
      file: rel,
      change,
      ranges: result.ranges,
      added: result.added,
      removed: result.removed,
      line_count: lineCount,
      content_hash: newData ? sha256(newData) : null,
      session_id: o.sessionId ?? null,
    };
    await fs.promises.appendFile(log, JSON.stringify(entry) + '\n');
    if (newData === null) { await removeMaybe(snap); } else { await writeAtomic(snap, newData); }
    return entry;
  });
}

// ---------------------------------------------------------------------------
// Reading, grouping, querying
// ---------------------------------------------------------------------------

/** Newest event per burst, newest first; bursts that ended with no net change are dropped. */
export function groupBursts(entries: ChangeEntry[]): ChangeEntry[] {
  const latest = new Map<string, ChangeEntry>();
  for (const e of entries) { latest.set(e.burst || e.id, e); }
  return [...latest.values()]
    .filter((e) => !(e.change === 'modified' && !(e.ranges ?? []).length && !e.removed))
    .sort((x, y) => (x.timestamp < y.timestamp ? 1 : x.timestamp > y.timestamp ? -1 : 0));
}

export function editorMatches(e: ChangeEntry, wanted: string): boolean {
  const w = (wanted || '').trim().toLowerCase();
  if (!w) { return true; }
  switch (w) {
    case 'user': case 'human': return e.editor === EDITOR_USER;
    case 'ai': case 'agent': case 'ai agent': return e.editor !== EDITOR_USER;
    case 'likely': return e.editor === EDITOR_LIKELY;
    case 'confirmed': return e.editor === EDITOR_CLAUDE || e.editor === EDITOR_MCP;
    case 'claude': case 'claude code': return e.editor === EDITOR_CLAUDE;
    case 'mcp': return e.editor === EDITOR_MCP;
    default: return e.editor.toLowerCase().includes(w);
  }
}

export function summaryLine(rows: ChangeEntry[]): string {
  const user = rows.filter((e) => e.editor === EDITOR_USER).length;
  const ai = rows.filter((e) => e.editor !== EDITOR_USER);
  const likely = ai.filter((e) => e.editor === EDITOR_LIKELY).length;
  return `User: ${user} change${user !== 1 ? 's' : ''}, AI Agent: ${ai.length} (${ai.length - likely} confirmed, ${likely} likely)`;
}

/** Find a confirmed entry for `rel` whose content hash matches (dedup of disk changes). */
export function findConfirmedByHash(root: string, rel: string, hash: string, scan = 500): ChangeEntry | null {
  const entries = readEntries(root);
  for (let i = entries.length - 1; i >= 0 && i >= entries.length - scan; i--) {
    const e = entries[i];
    if (e.confirmed && e.file === rel && e.content_hash === hash) { return e; }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

export async function compact(root: string, retentionDays?: number, now = Date.now()): Promise<{ kept: number; dropped: number }> {
  const days = retentionDays ?? loadConfig().retention_days;
  const cutoff = now - days * 86400_000;
  const file = logPath(root);
  if (!fs.existsSync(file)) { return { kept: 0, dropped: 0 }; }
  return withLock(projectDir(root), async () => {
    const entries = readEntries(root);
    const lastOf = new Map<string, number>();
    entries.forEach((e, idx) => lastOf.set(e.burst || e.id, idx));
    const keep = entries.filter((e, idx) => parseTs(e.timestamp) >= cutoff && lastOf.get(e.burst || e.id) === idx);
    if (keep.length !== entries.length) {
      const tmp = `${file}.${process.pid}.tmp`;
      await fs.promises.writeFile(tmp, keep.map((e) => JSON.stringify(e) + '\n').join(''));
      await fs.promises.rename(tmp, file);
    }
    return { kept: keep.length, dropped: entries.length - keep.length };
  });
}

/** LRU eviction (oldest written first) of snapshots across all projects. Returns bytes freed. */
export async function enforceSnapshotCap(capMb = loadConfig().snapshot_cap_mb): Promise<number> {
  const cap = capMb * 1024 * 1024;
  const files: { mtime: number; size: number; p: string }[] = [];
  let projects: string[] = [];
  try { projects = await fs.promises.readdir(changelogDir()); } catch { return 0; }
  for (const proj of projects) {
    const dir = path.join(changelogDir(), proj, 'snapshots');
    let names: string[] = [];
    try { names = await fs.promises.readdir(dir); } catch { continue; }
    for (const n of names) {
      if (!n.endsWith('.snap')) { continue; }
      try { const st = await fs.promises.stat(path.join(dir, n)); files.push({ mtime: st.mtimeMs, size: st.size, p: path.join(dir, n) }); } catch { /* gone */ }
    }
  }
  let total = files.reduce((s, f) => s + f.size, 0);
  let freed = 0;
  for (const f of files.sort((x, y) => x.mtime - y.mtime)) {
    if (total <= cap) { break; }
    await removeMaybe(f.p);
    total -= f.size;
    freed += f.size;
  }
  return freed;
}

/**
 * Seed snapshots for every trackable file under root without logging, yielding between
 * batches so the extension host never stalls. Existing snapshots are left alone unless
 * `refresh` is set. Returns counts.
 */
export async function seedSnapshots(
  root: string,
  opts: { batch?: number; pauseMs?: number; refresh?: boolean; cancelled?: () => boolean } = {},
): Promise<{ files: number; written: number; skipped: number }> {
  const batch = opts.batch ?? 25;
  const pauseMs = opts.pauseMs ?? 5;
  const stats = { files: 0, written: 0, skipped: 0 };
  const stack = [''];
  let inBatch = 0;
  while (stack.length) {
    if (opts.cancelled?.()) { break; }
    const relDir = stack.pop()!;
    let dirents: fs.Dirent[];
    try { dirents = await fs.promises.readdir(path.join(root, relDir), { withFileTypes: true }); } catch { continue; }
    for (const d of dirents) {
      const rel = relDir ? `${relDir}/${d.name}` : d.name;
      if (d.isDirectory()) {
        if (!EXCLUDED_DIRS.has(d.name) && !exclusionReason(root, rel)) { stack.push(rel); }
        continue;
      }
      if (!d.isFile()) { continue; }
      stats.files++;
      if (exclusionReason(root, rel)) { stats.skipped++; continue; }
      const { snap } = snapPaths(root, rel);
      if (!opts.refresh && fs.existsSync(snap)) { continue; }
      try {
        const st = await fs.promises.stat(path.join(root, rel));
        if (st.size > MAX_FILE_BYTES) { stats.skipped++; continue; }
        const data = await fs.promises.readFile(path.join(root, rel));
        if (contentReason(data)) { stats.skipped++; continue; }
        await writeAtomic(snap, data);
        stats.written++;
      } catch { stats.skipped++; }
      if (++inBatch >= batch) { inBatch = 0; await sleep(pauseMs); }
    }
  }
  return stats;
}
