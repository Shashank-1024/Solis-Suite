import * as vscode from 'vscode';
import * as path from 'path';
import {
  CATEGORY_ORDER, DASHBOARD_URL, OptimaRunner, OptimaRunnerError, RunResult, ToolInfo, ToolParam,
  findRegisteredProject, normalizePath, readRegistry,
} from './optimaRunner';
import { renderPlain } from './format';
import { openFormattedPanel } from './markdownView';

/** Shared UI logic for running Optima tools from the sidebar and the command palette. */

export interface WorkspaceInfo {
  folder: string | null;
  folderName: string | null;
  registeredName: string | null;
}

export function workspaceInfo(): WorkspaceInfo {
  const folders = vscode.workspace.workspaceFolders;
  if (!folders || folders.length === 0) {
    return { folder: null, folderName: null, registeredName: null };
  }
  const folder = folders[0].uri.fsPath;
  const reg = findRegisteredProject(folder);
  return { folder, folderName: path.basename(folder), registeredName: reg ? reg.name : null };
}

/** Prefill value for a tool parameter based on the open workspace, or undefined. */
export function defaultForParam(tool: ToolInfo, p: ToolParam, ws: WorkspaceInfo): string | undefined {
  if (!ws.folder) { return undefined; }
  if (p.name === 'project') { return ws.registeredName ?? ws.folder; }
  if (p.name === 'project_path' || p.name === 'path') { return ws.folder; }
  if (p.name === 'name' && tool.name === 'register_project') { return ws.folderName ?? undefined; }
  return undefined;
}

export function formatDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms} ms`;
}

export function describeError(e: unknown): string {
  if (e instanceof OptimaRunnerError) { return e.message; }
  return e instanceof Error ? e.message : String(e);
}

export const GROQ_MISSING_MESSAGE =
  'This tool uses AI and needs a free Groq API key. Get one at https://console.groq.com, ' +
  'add a line GROQ_API_KEY=<your key> to the .env file in your Optima folder, then try again.';

/** Turn a tool name into a friendlier label (detect_drift -> Detect Drift). */
export function toolLabel(name: string): string {
  return name.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

/** Output channels are plain text: box-draw tables (records past 120 columns), drop ** and backticks. */
export const CHANNEL_MAX_WIDTH = 120;
export function toChannelText(markdown: string): string {
  return renderPlain(markdown, CHANNEL_MAX_WIDTH);
}

/**
 * Confirm (for writing tools), check Groq (for AI tools), run, log to the output
 * channel and open the dashboard if applicable. Returns null if the user cancelled
 * or a precondition stopped the run (the reason is returned in `blocked`).
 */
export async function guardedRun(
  runner: OptimaRunner,
  tool: ToolInfo,
  args: Record<string, unknown>,
  channel: vscode.OutputChannel,
): Promise<{ result: RunResult | null; blocked?: string }> {
  const blocked = await preflight(runner, tool, channel);
  if (blocked) { return { result: null, blocked }; }
  return { result: await executeTool(runner, tool, args, channel) };
}

export const CANCELLED = 'Cancelled.';

/** Write confirmation and Groq check. Returns a reason string if the run should not proceed. */
export async function preflight(
  runner: OptimaRunner,
  tool: ToolInfo,
  channel?: vscode.OutputChannel,
): Promise<string | null> {
  if (tool.writes) {
    const choice = await vscode.window.showWarningMessage(
      `This will modify files: ${tool.name}. Continue?`, { modal: true }, 'Continue');
    if (choice !== 'Continue') { return CANCELLED; }
  }
  if (tool.needs_groq) {
    try {
      const st = await runner.status();
      if (!st.groq_configured) {
        void vscode.window.showWarningMessage(GROQ_MISSING_MESSAGE, 'Get a free key').then((pick) => {
          if (pick === 'Get a free key') { void vscode.env.openExternal(vscode.Uri.parse('https://console.groq.com')); }
        });
        return GROQ_MISSING_MESSAGE;
      }
    } catch (e) {
      // Status check failed; log it and let the run itself report any real problem.
      channel?.appendLine(`[Optima] Groq status check failed before ${tool.name}: ${describeError(e)}`);
    }
  }
  return null;
}

/** Run a tool (no prompts), log it to the output channel, open the dashboard if relevant. */
export async function executeTool(
  runner: OptimaRunner,
  tool: ToolInfo,
  args: Record<string, unknown>,
  channel: vscode.OutputChannel,
): Promise<RunResult> {
  channel.appendLine(`> ${tool.name} ${JSON.stringify(args)}`);
  let result: RunResult;
  try {
    result = await runner.runTool(tool.name, args);
  } catch (e) {
    result = { ok: false, tool: tool.name, output: '', error: describeError(e), duration_ms: 0 };
  }
  channel.appendLine(`${result.ok ? '✓' : '✗'} ${tool.name} (${formatDuration(result.duration_ms)})`);
  channel.appendLine(result.ok ? toChannelText(result.output) : `Error: ${result.error ?? 'unknown error'}`);
  channel.appendLine('');

  if (tool.name === 'open_dashboard' && result.ok && /(running|starting) at/i.test(result.output)) {
    void vscode.env.openExternal(vscode.Uri.parse(DASHBOARD_URL));
  }
  return result;
}

/**
 * Run a named tool the way every sidebar / palette command does: look it up, confirm if it
 * writes, check Groq if it needs AI, run it through cli.py and log it to the output channel.
 * Returns null if the user cancelled or a precondition stopped it (reason logged).
 */
export async function runNamedTool(
  runner: OptimaRunner,
  name: string,
  args: Record<string, unknown>,
  channel: vscode.OutputChannel,
): Promise<RunResult | null> {
  const tool = await getTool(runner, name);
  const blocked = await preflight(runner, tool, channel);
  if (blocked) {
    if (blocked !== CANCELLED) { channel.appendLine(`${name}: ${blocked}`); }
    return null;
  }
  return vscode.window.withProgress(
    { location: vscode.ProgressLocation.Window, title: `Optima: running ${name}...` },
    () => executeTool(runner, tool, args, channel));
}

/** Find a tool by name from the (cached) list. */
export async function getTool(runner: OptimaRunner, name: string): Promise<ToolInfo> {
  const tools = await runner.listTools();
  const t = tools.find(x => x.name === name);
  if (!t) { throw new Error(`Optima tool '${name}' is not available in this installation.`); }
  return t;
}

/**
 * Register the open workspace: ask for a name (prefilled with the folder name),
 * warn if the name is already used for another folder, then call register_project.
 */
export async function registerWorkspace(
  runner: OptimaRunner,
  channel: vscode.OutputChannel,
): Promise<RunResult | null> {
  const ws = workspaceInfo();
  if (!ws.folder) {
    vscode.window.showInformationMessage('Open a folder first, then register it with Optima.');
    return null;
  }
  const name = await vscode.window.showInputBox({
    title: 'Register this workspace with Optima',
    prompt: `Project name for ${ws.folder}`,
    value: ws.registeredName ?? ws.folderName ?? '',
    validateInput: (v) => {
      const s = v.trim();
      if (!s) { return 'Enter a project name.'; }
      // server.py treats names containing these characters as paths.
      if (/[\\/:]/.test(s)) { return 'The name cannot contain / \\ or :'; }
      return null;
    },
  });
  if (name === undefined) { return null; }
  const projectName = name.trim();

  const existing = readRegistry()[projectName];
  if (existing && normalizePath(existing.path) !== normalizePath(ws.folder)) {
    const choice = await vscode.window.showWarningMessage(
      `A project named "${projectName}" is already registered at ${existing.path}. Point it to this workspace instead?`,
      { modal: true }, 'Replace');
    if (choice !== 'Replace') { return null; }
  }

  channel.appendLine(`> register_project ${projectName} ${ws.folder}`);
  let result: RunResult;
  try {
    result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Optima: registering workspace...' },
      () => runner.runTool('register_project', { name: projectName, path: ws.folder }));
  } catch (e) {
    result = { ok: false, tool: 'register_project', output: '', error: describeError(e), duration_ms: 0 };
  }
  channel.appendLine(result.ok ? toChannelText(result.output) : `Error: ${result.error}`);
  channel.appendLine('');
  if (result.ok && findRegisteredProject(ws.folder)) {
    vscode.window.showInformationMessage(`Optima: registered "${projectName}".`);
  } else {
    vscode.window.showErrorMessage(`Optima: could not register workspace. ${result.ok ? result.output : result.error}`);
  }
  return result;
}

interface ToolPickItem extends vscode.QuickPickItem { tool?: ToolInfo; }

/** "Optima: Run Command..." — QuickPick, then an input per required param, result in the output channel. */
export async function runCommandPalette(
  runner: OptimaRunner,
  channel: vscode.OutputChannel,
  onDone?: (tool: ToolInfo, result: RunResult) => void,
): Promise<void> {
  let tools: ToolInfo[];
  try {
    tools = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: 'Optima: loading commands' },
      () => runner.listTools());
  } catch (e) {
    vscode.window.showErrorMessage(`Optima: ${describeError(e)}`);
    return;
  }

  const items: ToolPickItem[] = [];
  const cats = [...CATEGORY_ORDER, ...new Set(tools.map(t => t.category).filter(c => !CATEGORY_ORDER.includes(c)))];
  for (const cat of cats) {
    const group = tools.filter(t => t.category === cat);
    if (!group.length) { continue; }
    items.push({ label: cat, kind: vscode.QuickPickItemKind.Separator });
    for (const t of group) {
      const flags = [t.writes ? 'modifies files' : '', t.needs_groq ? 'AI' : ''].filter(Boolean).join(', ');
      items.push({
        label: t.name,
        description: flags,
        detail: t.description.split('\n\n')[0].replace(/\s+/g, ' '),
        tool: t,
      });
    }
  }

  const picked = await vscode.window.showQuickPick(items, {
    title: 'Optima: Run Command',
    placeHolder: 'Choose an Optima tool to run',
    matchOnDetail: true,
  });
  if (!picked?.tool) { return; }
  const tool = picked.tool;
  const ws = workspaceInfo();

  const args: Record<string, unknown> = {};
  for (const p of tool.params.filter(x => x.required)) {
    const title = `${tool.name}: ${p.name}`;
    const prefill = defaultForParam(tool, p, ws);
    let value: string | undefined;
    if (p.enum && p.enum.length) {
      value = await vscode.window.showQuickPick(p.enum, { title, placeHolder: p.description || p.name });
    } else if (p.type === 'boolean') {
      value = await vscode.window.showQuickPick(['true', 'false'], { title, placeHolder: p.description || p.name });
    } else {
      value = await vscode.window.showInputBox({
        title,
        prompt: p.description || `Value for ${p.name}`,
        value: prefill ?? '',
        validateInput: (v) => {
          if (!v.trim()) { return `${p.name} is required.`; }
          if (p.type === 'integer' && !/^-?\d+$/.test(v.trim())) { return 'Enter a whole number.'; }
          if (p.type === 'number' && isNaN(Number(v))) { return 'Enter a number.'; }
          return null;
        },
      });
    }
    if (value === undefined) { return; }
    args[p.name] = p.type === 'integer' || p.type === 'number' ? Number(value)
      : p.type === 'boolean' ? value === 'true'
      : value;
  }

  const blocked = await preflight(runner, tool, channel);
  if (blocked) {
    if (blocked !== CANCELLED) { channel.appendLine(`${tool.name}: ${blocked}`); channel.show(true); }
    return;
  }
  channel.show(true);
  const result = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Optima: running ${tool.name}...` },
    () => executeTool(runner, tool, args, channel));
  onDone?.(tool, result);
  if (result.ok && result.output.trim()) {
    void vscode.window.showInformationMessage(
      `Optima: ${tool.name} finished (${formatDuration(result.duration_ms)}).`, 'Open formatted',
    ).then((pick) => {
      if (pick === 'Open formatted') { openFormattedPanel(tool.name, result.output); }
    });
  }
}
