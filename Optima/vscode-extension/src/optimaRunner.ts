import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * Agent-free runner: executes Optima tools through `cli.py --json`.
 * Always spawns with an argument ARRAY and no shell, so user-supplied text in
 * tool arguments can never be interpreted by a shell.
 */

export interface ToolParam {
  name: string;
  type: 'string' | 'integer' | 'number' | 'boolean';
  required: boolean;
  default: unknown;
  description: string;
  enum?: string[];
}

export interface ToolInfo {
  name: string;
  category: string;
  description: string;
  params: ToolParam[];
  writes: boolean;
  needs_groq: boolean;
  long_running: boolean;
}

export interface RunResult {
  ok: boolean;
  tool: string | null;
  output: string;
  error: string | null;
  duration_ms: number;
}

export interface LiveViolation {
  file: string;
  line: number;
  rule: string;
  evidence: string;
  severity: 'info' | 'warning' | 'critical';
}

export interface LiveCheckResult {
  ok: boolean;
  violations: LiveViolation[];
  error: string | null;
  duration_ms: number;
}

/** Optional manual paths (VS Code settings optima.pythonPath / optima.serverPath). */
export interface InstallOverrides {
  pythonPath?: string;
  serverPath?: string;
}

export interface OptimaStatus {
  groq_configured: boolean;
  dashboard_running: boolean;
}

export type RunnerErrorCode =
  | 'MARKER_MISSING'
  | 'INSTALL_MISSING'
  | 'PYTHON_MISSING'
  | 'CLI_MISSING'
  | 'TIMEOUT'
  | 'BAD_JSON'
  | 'SPAWN_FAILED';

export class OptimaRunnerError extends Error {
  constructor(public readonly code: RunnerErrorCode, message: string) {
    super(message);
    this.name = 'OptimaRunnerError';
  }
}

export const CATEGORY_ORDER = ['Spec', 'Projects', 'Session & Sync', 'Drift', 'Change Log', 'Agents', 'Intelligence', 'Dashboard', 'Other'];
export const DEFAULT_TIMEOUT_MS = 90_000;
export const DASHBOARD_URL = 'http://localhost:7842';

const MARKER_FILE = path.join(os.homedir(), '.optima', 'install_location.txt');
const REGISTRY_FILE = path.join(os.homedir(), '.optima', 'registry.json');

/** Where non-fatal problems (e.g. an unreadable registry) are reported. Set by extension.ts. */
let warn: (message: string) => void = () => { /* replaced at activation */ };
export function setRunnerWarningSink(sink: (message: string) => void): void { warn = sink; }

function isNotFound(e: unknown): boolean {
  return !!e && typeof e === 'object' && (e as NodeJS.ErrnoException).code === 'ENOENT';
}

/** Normalize a filesystem path for equality checks (absolute, unified slashes, no trailing separator, case-folded on Windows). */
export function normalizePath(p: string): string {
  let n = path.resolve(p).replace(/\\/g, '/');
  while (n.length > 1 && n.endsWith('/') && !/^[A-Za-z]:\/$/.test(n)) {
    n = n.slice(0, -1);
  }
  n = n.replace(/^([A-Za-z]:)\/$/, '$1');
  return process.platform === 'win32' ? n.toLowerCase() : n;
}

export interface RegisteredProject { name: string; path: string; }

export function readRegistry(): Record<string, { path: string }> {
  try {
    const raw = JSON.parse(fs.readFileSync(REGISTRY_FILE, 'utf8')) as { projects?: Record<string, { path: string }> };
    return raw.projects ?? {};
  } catch (e) {
    // No registry yet is normal; anything else (bad JSON, permissions) is reported.
    if (!isNotFound(e)) { warn(`Could not read ${REGISTRY_FILE}: ${e instanceof Error ? e.message : e}`); }
    return {};
  }
}

/** Find the registry entry whose path matches the given folder, if any. */
export function findRegisteredProject(folder: string): RegisteredProject | null {
  const target = normalizePath(folder);
  for (const [name, proj] of Object.entries(readRegistry())) {
    if (proj && typeof proj.path === 'string' && normalizePath(proj.path) === target) {
      return { name, path: proj.path };
    }
  }
  return null;
}

export class OptimaRunner {
  private _toolsCache: Promise<ToolInfo[]> | null = null;

  constructor(
    private readonly _timeoutMs: number = DEFAULT_TIMEOUT_MS,
    private readonly _overrides: () => InstallOverrides = () => ({}),
  ) {}

  /**
   * Resolve install dir, venv python and cli.py, or throw a clear OptimaRunnerError.
   * Settings optima.serverPath (its folder is the install dir) and optima.pythonPath win
   * over the installer's marker file.
   */
  resolveInstall(): { root: string; python: string; cli: string } {
    const { pythonPath, serverPath } = this._overrides();
    if (serverPath) {
      const root = path.dirname(serverPath);
      if (!fs.existsSync(serverPath)) {
        throw new OptimaRunnerError('INSTALL_MISSING', `The optima.serverPath setting points to a missing file: ${serverPath}.`);
      }
      return this._finishResolve(root, pythonPath);
    }
    if (!fs.existsSync(MARKER_FILE)) {
      throw new OptimaRunnerError('MARKER_MISSING',
        `Optima install marker not found at ${MARKER_FILE}. Run install.bat (Windows) or install.sh (Mac/Linux) in your Optima folder.`);
    }
    const root = fs.readFileSync(MARKER_FILE, 'utf8').trim();
    if (!root || !fs.existsSync(root)) {
      throw new OptimaRunnerError('INSTALL_MISSING',
        `The Optima folder listed in ${MARKER_FILE} does not exist: ${root || '(empty)'}. Re-run the installer to update it.`);
    }
    return this._finishResolve(root, pythonPath);
  }

  private _finishResolve(root: string, pythonOverride?: string): { root: string; python: string; cli: string } {
    const python = pythonOverride || (process.platform === 'win32'
      ? path.join(root, 'venv', 'Scripts', 'python.exe')
      : path.join(root, 'venv', 'bin', 'python'));
    if (!fs.existsSync(python)) {
      throw new OptimaRunnerError('PYTHON_MISSING', pythonOverride
        ? `The optima.pythonPath setting points to a missing file: ${python}.`
        : `Optima Python environment not found at ${python}. Re-run the installer to create the venv.`);
    }
    const cli = path.join(root, 'cli.py');
    if (!fs.existsSync(cli)) {
      throw new OptimaRunnerError('CLI_MISSING', `cli.py not found in ${root}. Update your Optima installation.`);
    }
    return { root, python, cli };
  }

  /** Spawn cli.py with the given arguments and parse its single JSON document from stdout. */
  private _exec<T>(cliArgs: string[], timeoutMs = this._timeoutMs): Promise<T> {
    let install: { root: string; python: string; cli: string };
    try {
      install = this.resolveInstall();
    } catch (e) {
      return Promise.reject(e); // always fail asynchronously so callers' .catch() sees it
    }
    const { root, python, cli } = install;
    return new Promise<T>((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); fn(); } };

      // '--json' goes first so it is never swallowed by a trailing '--'.
      const child = spawn(python, [cli, '--json', ...cliArgs], {
        cwd: root,
        shell: false,
        windowsHide: true,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });

      const timer = setTimeout(() => {
        finish(() => {
          child.kill();
          reject(new OptimaRunnerError('TIMEOUT', `Optima did not respond within ${Math.round(timeoutMs / 1000)}s.`));
        });
      }, timeoutMs);

      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (d: string) => { stdout += d; });
      child.stderr.on('data', (d: string) => { stderr += d; });

      child.on('error', (err) => finish(() =>
        reject(new OptimaRunnerError('SPAWN_FAILED', `Could not start Optima Python: ${err.message}`))));

      child.on('close', (code) => finish(() => {
        const text = stdout.trim();
        try {
          resolve(JSON.parse(text) as T);
        } catch {
          const tail = (stderr.trim() || text).split(/\r?\n/).slice(-5).join('\n');
          reject(new OptimaRunnerError('BAD_JSON',
            `Optima returned invalid output (exit code ${code}).${tail ? '\n' + tail : ''}`));
        }
      }));
    });
  }

  /** List tools (cached after the first successful call). */
  listTools(force = false): Promise<ToolInfo[]> {
    if (force || !this._toolsCache) {
      const p = this._exec<ToolInfo[] | RunResult>(['--list'], 30_000).then((r) => {
        if (!Array.isArray(r)) {
          throw new OptimaRunnerError('BAD_JSON', r.error || 'Optima could not list its tools.');
        }
        return r;
      });
      this._toolsCache = p;
      p.catch(() => { if (this._toolsCache === p) { this._toolsCache = null; } });
    }
    return this._toolsCache;
  }

  runTool(name: string, args: Record<string, unknown> = {}): Promise<RunResult> {
    return this._exec<RunResult>(['--tool', name, '--args', JSON.stringify(args)]);
  }

  runNatural(command: string): Promise<RunResult> {
    // '--' stops option parsing so a command starting with '-' is still treated as text.
    return this._exec<RunResult>(['--', command]);
  }

  status(): Promise<OptimaStatus> {
    return this._exec<OptimaStatus>(['--status'], 30_000);
  }

  /** Live Spec Monitor: regex check of one file against tech_stack.prohibited (no AI). */
  liveCheck(filePath: string, projectPath: string): Promise<LiveCheckResult> {
    return this._exec<LiveCheckResult>(['--live-check', filePath, '--project', projectPath], 30_000);
  }

  /** null if the install can be found, otherwise the reason it cannot. */
  installProblem(): string | null {
    try {
      this.resolveInstall();
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }
}
