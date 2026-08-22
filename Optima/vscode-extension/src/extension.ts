import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { SidebarProvider } from './sidebar';
import { DriftWatcher } from './drift_watcher';
import { OptimaStatusBar } from './status_bar';
import { OptimaClient } from './optima_client';

let driftWatcher: DriftWatcher | null = null;

export function activate(context: vscode.ExtensionContext): void {
  const optimaRoot = path.resolve(context.extensionPath, '..');

  const statusBar = new OptimaStatusBar();
  const client = new OptimaClient(context.extensionPath);
  const sidebarProvider = new SidebarProvider(client, statusBar);

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebarProvider)
  );

  if (!client.isConfigured) {
    vscode.window.showWarningMessage(
      "Optima isn't set up yet. Run the installer in your Optima folder, then reload this window.",
      "Open Install Instructions"
    ).then(selection => {
      if (selection === "Open Install Instructions") {
        const readmePath = path.join(optimaRoot, 'README.md');
        vscode.workspace.openTextDocument(readmePath)
          .then(doc => vscode.window.showTextDocument(doc), () => undefined);
      }
    });
  } else {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) {
      const wsPath = folders[0].uri.fsPath;

      driftWatcher = new DriftWatcher(
        () => {
          sidebarProvider.onNewCommit().catch(() => undefined);
        },
        (filePath: string) => {
          const ext = path.extname(filePath).toLowerCase();
          const sourceExts = new Set(['.py', '.js', '.ts', '.jsx', '.tsx', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.h']);
          if (!sourceExts.has(ext)) { return; }

          client.runLiveCheck(filePath, wsPath).then((result) => {
            sidebarProvider.updateLiveViolations(result.violations);
            if (result.violations.length > 0) {
              const hasCrit = result.violations.some(v => v.severity === 'critical');
              const pname = path.basename(wsPath);
              if (hasCrit) {
                statusBar.setCritical(pname, result.violations.length);
              } else {
                statusBar.setWarning(pname, result.violations.length);
              }
            }
          }).catch(() => undefined);
        }
      );

      driftWatcher.startWatching(wsPath);
      context.subscriptions.push({ dispose: () => driftWatcher?.stopWatching() });
    }
  }

  context.subscriptions.push(statusBar);

  // Register commands
  context.subscriptions.push(
    vscode.commands.registerCommand('optima.refresh', () => {
      sidebarProvider.refresh().catch(() => undefined);
    }),

    vscode.commands.registerCommand('optima.runDriftCheck', () => {
      sidebarProvider.runDriftCheck().catch(() => undefined);
    }),

    vscode.commands.registerCommand('optima.loadSessionContext', () => {
      sidebarProvider.loadSessionContext().catch(() => undefined);
    }),

    vscode.commands.registerCommand('optima.openSpec', () => {
      const wsFolders = vscode.workspace.workspaceFolders;
      if (!wsFolders) {
        vscode.window.showInformationMessage('Open a folder to use Optima.');
        return;
      }
      const wsRoot = wsFolders[0].uri.fsPath;
      for (const fname of ['trackpilot.yaml', 'trackpilot.yml', 'CLAUDE.md']) {
        const fpath = path.join(wsRoot, fname);
        if (fs.existsSync(fpath)) {
          vscode.workspace.openTextDocument(fpath)
            .then(doc => vscode.window.showTextDocument(doc), () => undefined);
          return;
        }
      }
      vscode.window.showInformationMessage('No spec file found in workspace root.');
    }),

    vscode.commands.registerCommand('optima.validateSpec', () => {
      sidebarProvider.validateSpec().catch(() => undefined);
    }),

    vscode.commands.registerCommand('optima.exportSpec', () => {
      sidebarProvider.exportSpec().catch(() => undefined);
    }),

    vscode.commands.registerCommand('optima.syncClaudeMd', () => {
      sidebarProvider.syncClaudeMd().catch(() => undefined);
    }),
  );
}

export function deactivate(): void {
  driftWatcher?.stopWatching();
  driftWatcher = null;
}
