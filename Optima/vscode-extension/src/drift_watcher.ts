import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';

export class DriftWatcher {
  private gitLogWatcher: fs.FSWatcher | null = null;
  private lastCommitHash: string = '';
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private onNewCommit: () => void;
  private onFileSave: (filePath: string) => void;
  private saveListener: vscode.Disposable | null = null;

  constructor(onNewCommit: () => void, onFileSave: (filePath: string) => void) {
    this.onNewCommit = onNewCommit;
    this.onFileSave = onFileSave;
  }

  startWatching(workspacePath: string): void {
    const gitLogPath = path.join(workspacePath, '.git', 'logs', 'HEAD');

    if (fs.existsSync(gitLogPath)) {
      this.lastCommitHash = this._getLatestHash(gitLogPath);
      this.gitLogWatcher = fs.watch(gitLogPath, () => {
        const newHash = this._getLatestHash(gitLogPath);
        if (newHash && newHash !== this.lastCommitHash) {
          this.lastCommitHash = newHash;
          this.onNewCommit();
        }
      });
    }

    this.saveListener = vscode.workspace.onDidSaveTextDocument((doc) => {
      const config = vscode.workspace.getConfiguration('optima');
      if (!config.get<boolean>('liveCheckEnabled')) { return; }
      const debounceMs = config.get<number>('liveCheckDebounceMs') ?? 500;
      if (this.debounceTimer) { clearTimeout(this.debounceTimer); }
      this.debounceTimer = setTimeout(() => {
        this.onFileSave(doc.fileName);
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
    } catch {
      return '';
    }
  }
}
