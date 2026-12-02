import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

/** Live checks run at most once per this interval, whatever optima.liveCheckDebounceMs says. */
export const LIVE_CHECK_MIN_INTERVAL_MS = 3000;

export class DriftWatcher {
  private gitLogWatcher: fs.FSWatcher | null = null;
  private lastCommitHash: string = '';
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingFile: string | null = null;
  private saveListener: vscode.Disposable | null = null;

  constructor(
    private readonly onNewCommit: () => void,
    private readonly onFileSave: (filePath: string) => void,
    private readonly report: (message: string) => void,
  ) {}

  startWatching(workspacePath: string): void {
    const gitLogPath = path.join(workspacePath, '.git', 'logs', 'HEAD');

    if (fs.existsSync(gitLogPath)) {
      this.lastCommitHash = this._getLatestHash(gitLogPath);
      try {
        this.gitLogWatcher = fs.watch(gitLogPath, () => {
          const newHash = this._getLatestHash(gitLogPath);
          if (newHash && newHash !== this.lastCommitHash) {
            this.lastCommitHash = newHash;
            this.onNewCommit();
          }
        });
        this.gitLogWatcher.on('error', (e) => this.report(`Commit watcher error on ${gitLogPath}: ${e.message}`));
      } catch (e) {
        this.report(`Could not watch ${gitLogPath} for commits: ${e instanceof Error ? e.message : e}`);
      }
    }

    // Trailing debounce: the check runs once saves have been quiet for the debounce time,
    // on the most recently saved file. With a minimum of 3 s, two checks are always >= 3 s apart.
    this.saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
      const config = vscode.workspace.getConfiguration('optima');
      if (!config.get<boolean>('liveCheckEnabled')) { return; }
      const debounceMs = Math.max(LIVE_CHECK_MIN_INTERVAL_MS, config.get<number>('liveCheckDebounceMs') ?? 0);
      this.pendingFile = doc.fileName;
      if (this.debounceTimer) { clearTimeout(this.debounceTimer); }
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null;
        const file = this.pendingFile;
        this.pendingFile = null;
        if (file) { this.onFileSave(file); }
      }, debounceMs);
    });
  }

  stopWatching(): void {
    this.gitLogWatcher?.close();
    this.gitLogWatcher = null;
    this.saveListener?.dispose();
    this.saveListener = null;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private _getLatestHash(gitLogPath: string): string {
    try {
      const content = fs.readFileSync(gitLogPath, 'utf8');
      const lines = content.trim().split('\n');
      const lastLine = lines[lines.length - 1];
      return lastLine?.split(' ')[1] ?? '';
    } catch (e) {
      this.report(`Could not read ${gitLogPath}: ${e instanceof Error ? e.message : e}`);
      return '';
    }
  }
}
