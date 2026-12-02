/**
 * Change Log attribution rules, without any vscode import (unit-tested in Node and driven by
 * the extension in changeTracker.ts).
 *
 *  - classifyEvent / ChangeWindow: who made an in-editor change (User vs "AI Agent (likely)").
 *  - GitActivity: git operations are not edits; disk changes near one are suppressed.
 *  - DiskChangeProcessor: changes on disk that did not come from the editor.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  EDITOR_LIKELY, EDITOR_USER, Editor, ChangeEntry, contentReason, exclusionReason, findConfirmedByHash, findProject,
  readSnapshot, recordChange, relPath, setSnapshot, sha256,
} from './changelogCore';

export interface ClassifierSettings {
  /** An event must insert or replace at least this many lines to be "AI Agent (likely)". */
  likelyMinLines: number;
  /** No keyboard/mouse selection activity in the editor for this long = the user is idle. */
  idleMs: number;
}
export const DEFAULT_CLASSIFIER: ClassifierSettings = { likelyMinLines: 3, idleMs: 2000 };

/** What the extension knows about one onDidChangeTextDocument event. */
export interface ChangeFacts {
  /** document.isDirty after the change. false = the editor reloaded the file from disk. */
  dirtyAfter: boolean;
  /** The document is the active text editor's document. */
  isActiveEditor: boolean;
  /** ms since the last Keyboard/Mouse selection change in an editor showing this document (null = never). */
  msSinceUserActivity: number | null;
  /** Largest number of lines a single content change inserted or replaced. */
  maxLines: number;
  /** Text of that largest change. */
  insertedText: string;
  /** Clipboard text, or null if it was not read (only read when it can matter). */
  clipboard: string | null;
  /** The change is an undo or redo. */
  isUndoRedo: boolean;
  /** The change happened while the document was being saved (format on save, code actions on save). */
  duringSave: boolean;
}

export type EventClass =
  | { kind: 'disk'; reason: string }
  | { kind: 'user'; reason: string }
  | { kind: 'likely'; reason: string }
  | { kind: 'neutral'; reason: string };

/** Lines one content change inserts or replaces. A pure deletion inserts nothing and counts 0. */
export function changeLineSpan(rangeStartLine: number, rangeEndLine: number, text: string): number {
  if (!text) { return 0; }
  return Math.max(text.split('\n').length, rangeEndLine - rangeStartLine + 1);
}

/** True when the clipboard must be read to classify (avoid reading it on every keystroke). */
export function needsClipboard(f: Omit<ChangeFacts, 'clipboard'>, s: ClassifierSettings): boolean {
  if (!f.dirtyAfter || f.isUndoRedo || f.duringSave) { return false; }
  if (userActive(f, s)) { return false; }
  return f.maxLines >= s.likelyMinLines;
}

function userActive(f: Pick<ChangeFacts, 'isActiveEditor' | 'msSinceUserActivity'>, s: ClassifierSettings): boolean {
  return f.isActiveEditor && f.msSinceUserActivity !== null && f.msSinceUserActivity < s.idleMs;
}

const normEol = (t: string) => t.replace(/\r\n/g, '\n').trim();

export function classifyEvent(f: ChangeFacts, s: ClassifierSettings = DEFAULT_CLASSIFIER): EventClass {
  if (!f.dirtyAfter) { return { kind: 'disk', reason: 'document not dirty after the change: reloaded from disk' }; }
  if (f.isUndoRedo) { return { kind: 'user', reason: 'undo/redo' }; }
  if (f.duringSave) { return { kind: 'user', reason: 'save participant (format on save)' }; }
  if (userActive(f, s)) { return { kind: 'user', reason: `active editor, keyboard/mouse activity ${f.msSinceUserActivity} ms ago` }; }
  if (f.maxLines < s.likelyMinLines) { return { kind: 'neutral', reason: `small change (${f.maxLines} line(s))` }; }
  if (f.clipboard !== null && f.insertedText && normEol(f.insertedText) === normEol(f.clipboard)) {
    return { kind: 'user', reason: 'inserted text equals the clipboard (paste)' };
  }
  const where = f.isActiveEditor ? `no keyboard/mouse activity for ${f.msSinceUserActivity ?? 'ever'} ms` : 'document is not the active editor';
  return { kind: 'likely', reason: `${where}; ${f.maxLines} lines in one event; not a paste` };
}

/**
 * Events of one document between flushes. The window is "AI Agent (likely)" only if at least
 * one event qualified as likely and no event showed the user at work; otherwise "User".
 */
export class ChangeWindow {
  likely = 0;
  user = 0;
  neutral = 0;
  readonly reasons: string[] = [];
  firstAt: number;
  lastAt: number;
  constructor(now: number) { this.firstAt = now; this.lastAt = now; }

  add(c: EventClass, now: number): void {
    this.lastAt = now;
    if (c.kind === 'likely') { this.likely++; } else if (c.kind === 'user') { this.user++; } else if (c.kind === 'neutral') { this.neutral++; }
    if (this.reasons.length < 6 && !this.reasons.includes(c.reason)) { this.reasons.push(c.reason); }
  }

  get editor(): Editor { return this.likely > 0 && this.user === 0 ? EDITOR_LIKELY : EDITOR_USER; }

  explain(): string {
    return `${this.editor}: ${this.likely} likely / ${this.user} user / ${this.neutral} neutral event(s); ${this.reasons.join(' | ')}`;
  }
}

/** Git operations (HEAD, index.lock, ORIG_HEAD, MERGE_HEAD, REBASE_HEAD changes) per repository root. */
export class GitActivity {
  private readonly events = new Map<string, number[]>();
  constructor(private readonly quietMs = 3000, private readonly now = () => Date.now()) {}

  note(root: string, at = this.now()): void {
    const list = (this.events.get(root) ?? []).filter((t) => at - t < 120_000);
    list.push(at);
    this.events.set(root, list);
  }

  /** A change at `at` is part of a git operation if one is running or one happened within quietMs of it. */
  covers(root: string, at: number, lockedNow: boolean): boolean {
    if (lockedNow) { return true; }
    return (this.events.get(root) ?? []).some((t) => Math.abs(at - t) <= this.quietMs);
  }
}

export const GIT_WATCHED_FILES = new Set(['HEAD', 'index.lock', 'ORIG_HEAD', 'MERGE_HEAD', 'REBASE_HEAD']);

export function gitLocked(root: string): boolean {
  return fs.existsSync(path.join(root, '.git', 'index.lock'));
}

export interface DiskDeps {
  now(): number;
  /** The extension saved this file itself (onDidSaveTextDocument) or did a user file operation on it. */
  ownWriteWithin(file: string, ms: number, at: number): boolean;
  report(file: string, decision: string, entry: ChangeEntry | null): void;
  onLogged(root: string): void;
}

export interface DiskSettings { settleMs: number; ownSaveMs: number; }
export const DEFAULT_DISK: DiskSettings = { settleMs: 3000, ownSaveMs: 2000 };

/**
 * Changes on disk not made through the editor. Each event waits `settleMs`; then:
 *  own save / user file operation -> skip; git operation -> refresh the snapshot silently;
 *  a confirmed entry (Claude Code hook, Optima tool) with the same content hash -> skip;
 *  otherwise diff against the snapshot -> "AI Agent (likely)".
 */
export class DiskChangeProcessor {
  private readonly pending = new Map<string, { first: number; kind: 'change' | 'create' | 'delete'; timer: ReturnType<typeof setTimeout> }>();
  private readonly running = new Set<Promise<void>>();

  constructor(
    private readonly deps: DiskDeps,
    private readonly git: GitActivity,
    private readonly settings: () => DiskSettings = () => DEFAULT_DISK,
  ) {}

  onEvent(file: string, kind: 'change' | 'create' | 'delete'): void {
    const at = this.deps.now();
    const proj = findProject(file);
    if (!proj || !proj.tracked) { return; }
    const rel = relPath(proj.root, file);
    if (exclusionReason(proj.root, rel)) { return; }
    const lockedNow = gitLocked(proj.root);
    if (lockedNow) { this.git.note(proj.root, at); }
    const prev = this.pending.get(file);
    if (prev) { clearTimeout(prev.timer); }
    const first = prev ? prev.first : at;
    const k = prev && prev.kind === 'create' && kind === 'change' ? 'create' : kind;
    const timer = setTimeout(() => {
      this.pending.delete(file);
      const p = this.process(file, proj.root, rel, first, k).catch((e) => this.deps.report(file, `error: ${e}`, null));
      this.running.add(p);
      void p.finally(() => this.running.delete(p));
    }, this.settings().settleMs);
    this.pending.set(file, { first, kind: k, timer });
  }

  /** Resolves when nothing is waiting or running (tests and the harness). */
  async idle(): Promise<void> {
    while (this.pending.size || this.running.size) {
      await Promise.all([...this.running]);
      if (this.pending.size) { await new Promise((r) => setTimeout(r, 50)); }
    }
  }

  dispose(): void {
    for (const p of this.pending.values()) { clearTimeout(p.timer); }
    this.pending.clear();
  }

  private async process(file: string, root: string, rel: string, at: number, kind: 'change' | 'create' | 'delete'): Promise<void> {
    let data: Buffer | null = null;
    try {
      if ((await fs.promises.stat(file)).isDirectory()) { return; }  // folders are not files
      data = await fs.promises.readFile(file);
    } catch { data = null; }
    if (data && contentReason(data)) { this.deps.report(file, `skip: ${contentReason(data)}`, null); return; }
    if (data === null && (await readSnapshot(root, rel)) === null) {
      // Never seen as a text file (a folder, a binary, an ignored file): nothing to report.
      this.deps.report(file, 'skip: deleted, but it was never tracked', null);
      return;
    }

    if (this.deps.ownWriteWithin(file, this.settings().ownSaveMs, at)) {
      this.deps.report(file, 'skip: saved or created from the editor (logged by the editor path)', null);
      return;
    }
    if (this.git.covers(root, at, gitLocked(root))) {
      await setSnapshot(root, rel, data);
      this.deps.report(file, 'skip: git operation (snapshot refreshed)', null);
      return;
    }
    if (data) {
      const hash = sha256(data);
      const confirmed = findConfirmedByHash(root, rel, hash);
      if (confirmed) {
        await setSnapshot(root, rel, data);
        this.deps.report(file, `skip: already logged as ${confirmed.editor}`, null);
        return;
      }
    }
    const hadSnapshot = (await readSnapshot(root, rel)) !== null;
    const entry = await recordChange(root, rel, data, {
      editor: EDITOR_LIKELY,
      confirmed: false,
      detail: data === null ? 'deleted on disk' : 'changed on disk outside the editor',
      isNew: kind === 'create' && !hadSnapshot,
    });
    this.deps.report(file, entry ? 'logged: AI Agent (likely), changed on disk outside the editor' : 'skip: no line change', entry);
    if (entry) { this.deps.onLogged(root); }
  }
}

/** Is Optima's Claude Code hook installed (user settings or the project's settings.local.json)? */
export function changeHookInstalled(projectRoot: string | null, home = os.homedir()): boolean {
  const files = [path.join(home, '.claude', 'settings.json')];
  if (projectRoot) { files.push(path.join(projectRoot, '.claude', 'settings.local.json')); }
  for (const f of files) {
    try {
      const data = JSON.parse(fs.readFileSync(f, 'utf8'));
      const post = data?.hooks?.PostToolUse;
      if (Array.isArray(post) && post.some((g: unknown) => JSON.stringify(g).includes('claude_change_hook.py'))) { return true; }
    } catch { /* missing or unreadable */ }
  }
  return false;
}
