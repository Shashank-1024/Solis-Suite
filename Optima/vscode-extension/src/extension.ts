import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { SidebarProvider } from './sidebar';
import { DriftWatcher, LIVE_CHECK_MIN_INTERVAL_MS } from './drift_watcher';
import { OptimaStatusBar } from './status_bar';
import { OptimaRunner, DEFAULT_TIMEOUT_MS, setRunnerWarningSink } from './optimaRunner';
import { describeError, runCommandPalette } from './commands';
import { ChangeTracker } from './changeTracker';
import { ChangeLogPanel } from './changeLogView';
import { changelogDir } from './changelogCore';

let driftWatcher: DriftWatcher | null = null;
let changeTracker: ChangeTracker | null = null;

const SOURCE_EXTS = new Set(['.py', '.js', '.ts', '.jsx', '.tsx', '.java', '.go', '.rs', '.rb', '.php', '.cs', '.cpp', '.h']);

export function activate(context: vscode.ExtensionContext): void {
  const outputChannel = vscode.window.createOutputChannel('Optima');
  context.subscriptions.push(outputChannel);
  const log = (context_: string, e: unknown) => outputChannel.appendLine(`[Optima] ${context_} failed: ${describeError(e)}`);
  setRunnerWarningSink((m) => outputChannel.appendLine(`[Optima] ${m}`));

  const statusBar = new OptimaStatusBar();
  context.subscriptions.push(statusBar);
  const runner = new OptimaRunner(DEFAULT_TIMEOUT_MS, () => {
    const config = vscode.workspace.getConfiguration('optima');
    return {
      pythonPath: (config.get<string>('pythonPath') || '').trim() || undefined,
      serverPath: (config.get<string>('serverPath') || '').trim() || undefined,
    };
  });
  const sidebarProvider = new SidebarProvider(statusBar, runner, outputChannel);
  sidebarProvider.setGlobalState(context.globalState);

  // Change Log: record edits, and refresh the sidebar / open panels whenever any writer
  // (this extension, the Claude Code hook, the MCP server, the CLI) appends to a log.
  let clTimer: ReturnType<typeof setTimeout> | null = null;
  const changeLogUpdated = () => {
    if (clTimer) { clearTimeout(clTimer); }
    clTimer = setTimeout(() => {
      clTimer = null;
      sidebarProvider.updateChangeLog();
      ChangeLogPanel.refreshAll();
    }, 400);
  };
  changeTracker = new ChangeTracker(outputChannel, () => changeLogUpdated());
  context.subscriptions.push(changeTracker);
  try {
    changeTracker.start();
  } catch (e) {
    log('Change Log start', e);
  }
  try {
    fs.mkdirSync(changelogDir(), { recursive: true });
    const logWatcher = fs.watch(changelogDir(), { recursive: true }, (_ev, name) => {
      if (name && String(name).endsWith('log.jsonl')) { changeLogUpdated(); }
    });
    logWatcher.on('error', (e) => outputChannel.appendLine(`[Optima] Change Log watcher error: ${e.message}`));
    context.subscriptions.push({ dispose: () => logWatcher.close() });
  } catch (e) {
    log('Change Log watcher', e);
  }

  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(SidebarProvider.viewType, sidebarProvider)
  );

  const installProblem = runner.installProblem();
  if (installProblem) {
    outputChannel.appendLine(`[Optima] Not set up: ${installProblem}`);
    vscode.window.showWarningMessage(
      "Optima isn't set up yet. Run the installer in your Optima folder, then reload this window.",
      'Show details'
    ).then((selection) => {
      if (selection === 'Show details') { outputChannel.show(true); }
    }, (e) => log('Setup warning', e));
  } else {
    const folders = vscode.workspace.workspaceFolders;
    if (folders && folders.length > 0) {
      const wsPath = folders[0].uri.fsPath;

      // Live Spec Monitor: on save of a source file, check it against tech_stack.prohibited
      // (cli.py --live-check: a regex scan, no AI). Saves are debounced (at least 3 s) and a
      // check never overlaps another; a save during a check queues one more run.
      let liveRunning = false;
      let liveQueued: string | null = null;
      const scheduleLiveCheck = (filePath: string): void => {
        if (liveRunning) { liveQueued = filePath; return; }
        liveRunning = true;
        const pname = path.basename(wsPath);
        runner.liveCheck(filePath, wsPath).then((result) => {
          if (!result.ok) {
            outputChannel.appendLine(`[Optima] Live check of ${filePath} failed: ${result.error ?? 'unknown error'}`);
            return;
          }
          sidebarProvider.updateLiveViolations(result.violations);
          if (result.violations.length > 0) {
            const hasCrit = result.violations.some(v => v.severity === 'critical');
            if (hasCrit) {
              statusBar.setCritical(pname, result.violations.length);
            } else {
              statusBar.setWarning(pname, result.violations.length);
            }
          }
        }, (e) => log(`Live check of ${filePath}`, e)).finally(() => {
          liveRunning = false;
          if (liveQueued) {
            const next = liveQueued;
            liveQueued = null;
            setTimeout(() => scheduleLiveCheck(next), LIVE_CHECK_MIN_INTERVAL_MS);
          }
        });
      };

      driftWatcher = new DriftWatcher(
        () => { sidebarProvider.onNewCommit().catch((e) => log('Drift check after commit', e)); },
        (filePath: string) => {
          if (!SOURCE_EXTS.has(path.extname(filePath).toLowerCase())) { return; }
          scheduleLiveCheck(filePath);
        },
        (m) => outputChannel.appendLine(`[Optima] ${m}`),
      );

      driftWatcher.startWatching(wsPath);
      context.subscriptions.push({ dispose: () => driftWatcher?.stopWatching() });
    }
  }

  const showError = (e: unknown) => {
    log('Command', e);
    void vscode.window.showErrorMessage(`Optima: ${describeError(e)}`);
  };

  context.subscriptions.push(
    vscode.commands.registerCommand('optima.refresh', () =>
      sidebarProvider.refresh().catch(showError)),

    vscode.commands.registerCommand('optima.runDriftCheck', () =>
      sidebarProvider.runDriftCheck().catch(showError)),

    vscode.commands.registerCommand('optima.loadSessionContext', () =>
      sidebarProvider.loadSessionContext().catch(showError)),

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
            .then(doc => vscode.window.showTextDocument(doc))
            .then(undefined, showError);
          return;
        }
      }
      vscode.window.showInformationMessage('No spec file found in workspace root.');
    }),

    vscode.commands.registerCommand('optima.validateSpec', () =>
      sidebarProvider.validateSpec().catch(showError)),

    vscode.commands.registerCommand('optima.exportSpec', () =>
      sidebarProvider.exportSpec().catch(showError)),

    vscode.commands.registerCommand('optima.syncClaudeMd', () =>
      sidebarProvider.syncClaudeMd().catch(showError)),

    // Agent-free tool runner (cli.py)
    vscode.commands.registerCommand('optima.runCommand', () =>
      runCommandPalette(runner, outputChannel, (tool) => {
        if (tool.writes) { sidebarProvider.refresh().catch((e) => log('Sidebar refresh', e)); }
      }).catch(showError)
    ),

    vscode.commands.registerCommand('optima.registerWorkspace', () =>
      sidebarProvider.registerWorkspace().catch(showError)
    ),

    vscode.commands.registerCommand('optima.openChangeLog', () => sidebarProvider.openChangeLog()),
  );
}

export async function deactivate(): Promise<void> {
  driftWatcher?.stopWatching();
  driftWatcher = null;
  // Record any edit windows still open so nothing typed before closing is lost.
  await changeTracker?.flushAll().catch(() => undefined);
  changeTracker = null;
}
