import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import {
  EDITOR_USER, compact, contentReason, enforceSnapshotCap, exclusionReason, findProject, loadConfig, projectDir,
  readSnapshot, recordChange, relPath, saveConfig, seedSnapshots,
} from './changelogCore';
import {
  ChangeWindow, ClassifierSettings, DiskChangeProcessor, GIT_WATCHED_FILES, GitActivity, changeLineSpan,
  classifyEvent, needsClipboard,
} from './changeTracking';

/** Delay before classifying an edit, so the selection event caused by the same keystroke is seen. */
const CLASSIFY_DELAY_MS = 150;

interface Pending { window: ChangeWindow; timer?: ReturnType<typeof setTimeout>; }

/**
 * Records changes in registered, tracked projects for the Change Log:
 *  - in-editor edits (onDidChangeTextDocument): "User" or "AI Agent (likely)", see changeTracking.ts
 *  - changes on disk (FileSystemWatcher): "AI Agent (likely)" unless already logged as confirmed
 *  - file create/delete/rename from the VS Code UI: "User"
 * All work is debounced and asynchronous; nothing heavier than counting lines runs per keystroke.
 */
export class ChangeTracker implements vscode.Disposable {
  private readonly disposables: vscode.Disposable[] = [];
  private readonly lastActivity = new Map<string, number>();   // uri -> last Keyboard/Mouse selection change
  private readonly savingUntil = new Map<string, number>();    // fsPath -> end of the save window
  private readonly ownWrites = new Map<string, number>();      // normalized fsPath -> time of own save / UI file op
  private readonly pending = new Map<string, Pending>();       // uri -> open window of edits
  private readonly git: GitActivity;
  private readonly disk: DiskChangeProcessor;
  private readonly gitWatchers: fs.FSWatcher[] = [];
  private seedCancelled = false;

  constructor(
    private readonly output: vscode.OutputChannel,
    private readonly onLogged: (root: string) => void,
  ) {
    this.git = new GitActivity(3000);
    this.disk = new DiskChangeProcessor({
      now: () => Date.now(),
      ownWriteWithin: (file, ms, at) => {
        const t = this.ownWrites.get(this.key(file));
        return t !== undefined && Math.abs(at - t) <= ms;
      },
      report: (file, decision) => this.debug(`disk ${path.basename(file)}: ${decision}`),
      onLogged: (root) => this.onLogged(root),
    }, this.git, () => ({ settleMs: this.cfg<number>('diskSettleMs', 3000), ownSaveMs: 2000 }));
  }

  private cfg<T>(key: string, fallback: T): T {
    return vscode.workspace.getConfiguration('optima.changeLog').get<T>(key, fallback);
  }
  private enabled(): boolean { return this.cfg<boolean>('enabled', true); }
  private classifier(): ClassifierSettings {
    return { likelyMinLines: Math.max(1, this.cfg<number>('likelyMinLines', 3)), idleMs: Math.max(0, this.cfg<number>('idleMs', 2000)) };
  }
  private debug(message: string): void {
    // Hidden setting (not in package.json): "optima.changeLog.debug": true
    if (vscode.workspace.getConfiguration('optima.changeLog').get<boolean>('debug', false)) {
      this.output.appendLine(`[Optima Change Log] ${message}`);
    }
  }
  private key(fsPath: string): string { return process.platform === 'win32' ? fsPath.toLowerCase() : fsPath; }

  /** Project + relative path if this file should be tracked, else null. */
  private target(fsPath: string): { root: string; rel: string } | null {
    if (!this.enabled()) { return null; }
    const proj = findProject(fsPath);
    if (!proj || !proj.tracked) { return null; }
    const rel = relPath(proj.root, fsPath);
    return exclusionReason(proj.root, rel) ? null : { root: proj.root, rel };
  }

  start(): void {
    this.syncConfig();
    const w = vscode.workspace;
    this.disposables.push(
      vscode.window.onDidChangeTextEditorSelection((e) => {
        if (e.kind === vscode.TextEditorSelectionChangeKind.Keyboard || e.kind === vscode.TextEditorSelectionChangeKind.Mouse) {
          this.lastActivity.set(e.textEditor.document.uri.toString(), Date.now());
        }
      }),
      w.onDidChangeTextDocument((e) => this.onDocChange(e)),
      w.onWillSaveTextDocument((e) => {
        this.savingUntil.set(e.document.uri.toString(), Date.now() + 2000);
      }),
      w.onDidSaveTextDocument((doc) => {
        this.ownWrites.set(this.key(doc.uri.fsPath), Date.now());
        // Format-on-save edits arrive before this event, so they are already in the window.
        const p = this.pending.get(doc.uri.toString());
        if (p) { this.schedule(doc, 300); }
      }),
      w.onDidCloseTextDocument((doc) => { if (this.pending.has(doc.uri.toString())) { void this.flush(doc); } }),
      w.onDidCreateFiles((e) => { for (const f of e.files) { void this.recordUserFileOp(f.fsPath, 'created'); } }),
      w.onDidDeleteFiles((e) => { for (const f of e.files) { void this.recordUserFileOp(f.fsPath, 'deleted'); } }),
      w.onDidRenameFiles((e) => {
        for (const f of e.files) {
          void this.recordUserFileOp(f.oldUri.fsPath, 'deleted').then(() => this.recordUserFileOp(f.newUri.fsPath, 'created', true));
        }
      }),
      w.onDidChangeConfiguration((e) => { if (e.affectsConfiguration('optima.changeLog')) { this.syncConfig(); } }),
      w.onDidChangeWorkspaceFolders(() => this.watchFolders()),
    );
    this.watchFolders();
    void this.maintainAndSeed();
  }

  /** Shared settings for every writer, including the Python hook and MCP server. */
  private syncConfig(): void {
    try {
      saveConfig({
        burst_seconds: Math.max(1, this.cfg<number>('burstSeconds', 30)),
        retention_days: Math.max(1, this.cfg<number>('retentionDays', 90)),
        snapshot_cap_mb: Math.max(10, this.cfg<number>('snapshotCapMb', 200)),
      });
    } catch (e) {
      this.output.appendLine(`[Optima] Change Log settings could not be saved: ${e}`);
    }
  }

  private trackedRoots(): string[] {
    const roots = new Map<string, string>();
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      // The folder itself, or a registered project containing it.
      const proj = findProject(path.join(f.uri.fsPath, '__probe__'));
      if (proj?.tracked) { roots.set(this.key(proj.root), proj.root); }
    }
    return [...roots.values()];
  }

  private fsWatchers: vscode.FileSystemWatcher[] = [];

  private watchFolders(): void {
    for (const w of this.fsWatchers) { w.dispose(); }
    for (const w of this.gitWatchers) { w.close(); }
    this.fsWatchers = [];
    this.gitWatchers.length = 0;
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(folder, '**/*'));
      watcher.onDidChange((u) => this.onDisk(u, 'change'));
      watcher.onDidCreate((u) => this.onDisk(u, 'create'));
      watcher.onDidDelete((u) => this.onDisk(u, 'delete'));
      this.fsWatchers.push(watcher);
    }
    for (const root of this.trackedRoots()) {
      const gitDir = path.join(root, '.git');
      try {
        if (!fs.statSync(gitDir).isDirectory()) { continue; }
        const gw = fs.watch(gitDir, (_ev, name) => {
          if (name && GIT_WATCHED_FILES.has(String(name))) { this.git.note(root); }
        });
        gw.on('error', (e) => this.output.appendLine(`[Optima] git watcher error for ${root}: ${e.message}`));
        this.gitWatchers.push(gw);
      } catch { /* no .git folder */ }
    }
  }

  private onDisk(uri: vscode.Uri, kind: 'change' | 'create' | 'delete'): void {
    if (uri.scheme !== 'file' || !this.enabled()) { return; }
    const p = uri.fsPath;
    const parts = p.replace(/\\/g, '/').split('/');
    const gi = parts.lastIndexOf('.git');
    if (gi >= 0) {
      if (GIT_WATCHED_FILES.has(parts[parts.length - 1])) {
        const proj = findProject(p);
        if (proj) { this.git.note(proj.root); }
      }
      return;
    }
    this.disk.onEvent(p, kind);
  }

  private onDocChange(e: vscode.TextDocumentChangeEvent): void {
    const doc = e.document;
    if (doc.uri.scheme !== 'file' || e.contentChanges.length === 0) { return; }
    const t = this.target(doc.uri.fsPath);
    if (!t) { return; }
    if (!doc.isDirty) {
      // Reload from disk (git, an external tool): the disk path decides who did it.
      this.disk.onEvent(doc.uri.fsPath, 'change');
      return;
    }
    const now = Date.now();
    let maxLines = 0;
    let insertedText = '';
    for (const c of e.contentChanges) {
      const span = changeLineSpan(c.range.start.line, c.range.end.line, c.text);
      if (span > maxLines) { maxLines = span; insertedText = c.text; }
    }
    const uri = doc.uri.toString();
    const isUndoRedo = e.reason === vscode.TextDocumentChangeReason.Undo || e.reason === vscode.TextDocumentChangeReason.Redo;
    const duringSave = (this.savingUntil.get(uri) ?? 0) >= now;
    const isActiveEditor = vscode.window.activeTextEditor?.document === doc;
    let p = this.pending.get(uri);
    if (!p) { p = { window: new ChangeWindow(now) }; this.pending.set(uri, p); }
    const pend = p;
    // Classify a moment later so the selection change caused by the same keystroke counts as activity.
    setTimeout(() => {
      const last = this.lastActivity.get(uri);
      const facts = {
        dirtyAfter: true, isActiveEditor, msSinceUserActivity: last === undefined ? null : Math.max(0, now - last),
        maxLines, insertedText, isUndoRedo, duringSave,
      };
      // Activity just after the event (same keystroke) also counts.
      if (last !== undefined && last >= now) { facts.msSinceUserActivity = 0; }
      const settings = this.classifier();
      const finish = (clipboard: string | null) => pend.window.add(classifyEvent({ ...facts, clipboard }, settings), now);
      if (needsClipboard(facts, settings)) {
        vscode.env.clipboard.readText().then(finish, () => finish(null));
      } else {
        finish(null);
      }
    }, CLASSIFY_DELAY_MS);
    this.schedule(doc, Math.max(300, this.cfg<number>('debounceMs', 1500)));
  }

  private schedule(doc: vscode.TextDocument, ms: number): void {
    const p = this.pending.get(doc.uri.toString());
    if (!p) { return; }
    if (p.timer) { clearTimeout(p.timer); }
    p.timer = setTimeout(() => { void this.flush(doc); }, ms);
  }

  /** Close the open window of a document: one cumulative entry (the log merges it into the burst). */
  private async flush(doc: vscode.TextDocument): Promise<void> {
    const uri = doc.uri.toString();
    const p = this.pending.get(uri);
    if (!p) { return; }
    this.pending.delete(uri);
    if (p.timer) { clearTimeout(p.timer); }
    await new Promise((r) => setTimeout(r, CLASSIFY_DELAY_MS + 50)); // let late classifications land
    const t = this.target(doc.uri.fsPath);
    if (!t) { return; }
    try {
      // Saved documents: use the bytes on disk (keeps BOM and encoding exact); dirty ones: the editor text.
      let data: Buffer;
      if (doc.isClosed || !doc.isDirty) {
        try { data = await fs.promises.readFile(doc.uri.fsPath); } catch { data = Buffer.from(doc.getText(), 'utf8'); }
      } else {
        data = Buffer.from(doc.getText(), 'utf8');
      }
      if (contentReason(data)) { return; }
      const editor = p.window.editor;
      const entry = await recordChange(t.root, t.rel, data, {
        editor, confirmed: editor === EDITOR_USER, detail: editor === EDITOR_USER ? 'VS Code editor' : 'VS Code editor (inferred)',
      });
      this.debug(`${t.rel}: ${p.window.explain()} -> ${entry ? 'logged' : 'no line change'}`);
      if (entry) { this.onLogged(t.root); }
    } catch (e) {
      this.output.appendLine(`[Optima] Change Log could not record ${t.rel}: ${e}`);
    }
  }

  /**
   * File created / deleted / renamed through VS Code (explorer or workspace.applyEdit). Deletes and
   * renames count as User. A created file counts as User only when empty (explorer "New File"):
   * agents also create files through applyEdit, with content, so those go to the disk path.
   */
  private async recordUserFileOp(fsPath: string, what: 'created' | 'deleted', rename = false): Promise<void> {
    const t = this.target(fsPath);
    if (!t) { return; }
    try {
      let data: Buffer | null = null;
      if (what === 'created') {
        try {
          if ((await fs.promises.stat(fsPath)).isDirectory()) { return; }
          data = await fs.promises.readFile(fsPath);
        } catch { return; }
      } else if ((await readSnapshot(t.root, t.rel)) === null) {
        return; // a folder, or a file Optima never tracked
      }
      if (what === 'created') {
        if (data && data.length > 0 && !rename) {
          this.debug(`${t.rel}: created with content through VS Code; left to the disk path`);
          return;
        }
      }
      this.ownWrites.set(this.key(fsPath), Date.now());
      const entry = await recordChange(t.root, t.rel, data, {
        editor: EDITOR_USER, confirmed: true, detail: `VS Code file ${what}`, isNew: what === 'created',
      });
      this.debug(`${t.rel}: file ${what} from the VS Code UI -> ${entry ? 'logged as User' : 'nothing to log'}`);
      if (entry) { this.onLogged(t.root); }
    } catch (e) {
      this.output.appendLine(`[Optima] Change Log could not record ${t.rel}: ${e}`);
    }
  }

  /** Compaction, snapshot cap, then throttled snapshot seeding of every tracked workspace project. */
  private async maintainAndSeed(): Promise<void> {
    if (!this.enabled()) { return; }
    try { await enforceSnapshotCap(loadConfig().snapshot_cap_mb); } catch (e) { this.output.appendLine(`[Optima] Snapshot cap: ${e}`); }
    for (const root of this.trackedRoots()) {
      try {
        const c = await compact(root);
        if (c.dropped) { this.debug(`compacted ${root}: dropped ${c.dropped} old/superseded entries`); }
        const t0 = Date.now();
        const s = await seedSnapshots(root, { cancelled: () => this.seedCancelled });
        this.debug(`seeded ${root}: ${s.written} new snapshot(s), ${s.files} file(s) seen, ${s.skipped} skipped, ${Date.now() - t0} ms`);
        fs.mkdirSync(projectDir(root), { recursive: true });
      } catch (e) {
        this.output.appendLine(`[Optima] Change Log maintenance failed for ${root}: ${e}`);
      }
    }
  }

  /** Flush every open window (deactivation). */
  async flushAll(): Promise<void> {
    const docs = vscode.workspace.textDocuments.filter((d) => this.pending.has(d.uri.toString()));
    await Promise.all(docs.map((d) => this.flush(d)));
  }

  dispose(): void {
    this.seedCancelled = true;
    for (const d of this.disposables) { d.dispose(); }
    for (const w of this.fsWatchers) { w.dispose(); }
    for (const w of this.gitWatchers) { w.close(); }
    this.disk.dispose();
  }
}
