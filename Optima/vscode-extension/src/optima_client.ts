import * as vscode from 'vscode';
import { spawn } from 'child_process';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import * as yaml from 'js-yaml';

export interface LiveCheckResult {
  violations: Violation[];
  error: string | null;
}

export interface Violation {
  file: string;
  line: number;
  rule: string;
  evidence: string;
  severity: 'info' | 'warning' | 'critical';
}

function findOptimaRoot(extensionPath: string, diag: vscode.OutputChannel): { root: string; method: string } {
  const home = os.homedir();

  // 1. Marker file written by install.bat / install.sh
  const markerFile = path.join(home, '.optima', 'install_location.txt');
  diag.appendLine(`checking marker file : ${markerFile}`);
  if (fs.existsSync(markerFile)) {
    const candidate = fs.readFileSync(markerFile, 'utf8').trim();
    diag.appendLine(`  marker content : "${candidate}"`);
    if (candidate && fs.existsSync(path.join(candidate, 'server.py'))) {
      return { root: candidate, method: 'marker file (~/.optima/install_location.txt)' };
    }
    diag.appendLine(`  server.py not found at marker path — skipping`);
  } else {
    diag.appendLine(`  marker file not found`);
  }

  // 2. Common install locations
  for (const name of ['Optima', 'optima']) {
    const candidate = path.join(home, name);
    diag.appendLine(`checking common location : ${candidate}`);
    if (fs.existsSync(path.join(candidate, 'server.py'))) {
      return { root: candidate, method: `common location (~/${name})` };
    }
  }

  // 3. extensionPath-relative fallback (works in dev mode, not post-VSIX install)
  const extRoot = path.resolve(extensionPath, '..');
  diag.appendLine(`falling back to extensionPath-relative : ${extRoot}`);
  return { root: extRoot, method: 'extensionPath fallback (dev mode only)' };
}

export class OptimaClient {
  private pythonPath: string;
  private serverPath: string;
  public readonly isConfigured: boolean;

  constructor(extensionPath: string) {
    const diag = vscode.window.createOutputChannel('Optima Setup');
    diag.show(true);
    diag.appendLine('=== Optima path detection ===');
    diag.appendLine(`extensionPath : ${extensionPath}`);

    const config = vscode.workspace.getConfiguration('optima');
    const manualPython = config.get<string>('pythonPath') || '';
    const manualServer = config.get<string>('serverPath') || '';
    diag.appendLine(`manual python setting : "${manualPython}"`);
    diag.appendLine(`manual server setting : "${manualServer}"`);

    const { root: optimaRoot, method } = findOptimaRoot(extensionPath, diag);
    diag.appendLine(`optimaRoot   : ${optimaRoot}`);
    diag.appendLine(`detected via : ${method}`);

    const pyPath = os.platform() === 'win32'
      ? path.join(optimaRoot, 'venv', 'Scripts', 'python.exe')
      : path.join(optimaRoot, 'venv', 'bin', 'python');
    const srvPath = path.join(optimaRoot, 'server.py');
    const pyExists = fs.existsSync(pyPath);
    const srvExists = fs.existsSync(srvPath);
    diag.appendLine(`python candidate : ${pyPath}  [exists: ${pyExists}]`);
    diag.appendLine(`server candidate : ${srvPath}  [exists: ${srvExists}]`);

    // Manual VS Code settings take priority; auto-detected paths are the fallback
    this.pythonPath = manualPython || (pyExists ? pyPath : 'python');
    this.serverPath = manualServer || (srvExists ? srvPath : '');

    const pythonOk = manualPython ? fs.existsSync(manualPython) : pyExists;
    const serverOk = manualServer ? fs.existsSync(manualServer) : srvExists;
    this.isConfigured = pythonOk && serverOk;

    diag.appendLine(`pythonOk     : ${pythonOk}`);
    diag.appendLine(`serverOk     : ${serverOk}`);
    diag.appendLine(`isConfigured : ${this.isConfigured}`);
    diag.appendLine('=== end ===');
  }

  private _buildScript(): string {
    const serverDir = path.dirname(this.serverPath);
    return `
import sys, json, os
sys.path.insert(0, r'${serverDir}')
try:
    from dotenv import load_dotenv
    from pathlib import Path as _P
    load_dotenv(_P(r'${serverDir}') / '.env')
except Exception:
    pass

tool = os.environ.get('OPTIMA_TOOL', '')
args = json.loads(os.environ.get('OPTIMA_ARGS', '{}'))

try:
    if tool == 'get_spec_json':
        import yaml
        from pathlib import Path as _P
        proj = _P(args['project_path'])
        for fname in ('trackpilot.yaml', 'trackpilot.yml'):
            f = proj / fname
            if f.exists():
                with open(f, encoding='utf-8') as fh:
                    print(json.dumps(yaml.safe_load(fh) or {}))
                sys.exit(0)
        print(json.dumps({}))
    elif tool == 'get_session_context':
        from server import get_session_context
        print(get_session_context(args['project']))
    elif tool == 'detect_drift':
        from server import detect_drift
        print(detect_drift(args['project'], args.get('commits', 1)))
    elif tool == 'run_live_check':
        from spec_loader import run_live_check
        print(run_live_check(args['file_path'], args['project_path']))
    elif tool == 'export_spec':
        from server import export_spec
        print(export_spec(args['project'], args.get('format', 'markdown')))
    elif tool == 'mark_drift_resolved':
        from server import mark_drift_resolved
        print(mark_drift_resolved(args['project'], args.get('event_id', ''), args.get('note', 'Resolved via VS Code')))
    elif tool == 'validate_spec':
        from spec_loader import load_spec
        from pathlib import Path as _P
        spec = load_spec(_P(args['project_path']))
        secs = spec.get('sections', {})
        key_areas = ['goals', 'tech_stack', 'architecture', 'features', 'conventions']
        missing = [k for k in key_areas if k not in secs]
        if missing:
            print('Spec warnings — missing sections: ' + ', '.join(missing))
        else:
            print('Spec OK — all key areas documented.')
    else:
        print(json.dumps({'error': 'Unknown tool: ' + tool}))
except Exception as e:
    import traceback
    sys.stderr.write(traceback.format_exc())
    print('Error: ' + str(e))
    sys.exit(1)
`;
  }

  async callTool(toolName: string, args: Record<string, unknown> = {}): Promise<string> {
    return new Promise((resolve, reject) => {
      const nodeEnv = process.env;
      const childProc = spawn(this.pythonPath, ['-c', this._buildScript()], {
        env: {
          ...nodeEnv,
          OPTIMA_TOOL: toolName,
          OPTIMA_ARGS: JSON.stringify(args),
          PYTHONIOENCODING: 'utf-8',
        },
        timeout: 30000,
      });

      let stdout = '';
      let stderr = '';

      childProc.stdout?.on('data', (data: Buffer) => { stdout += data.toString(); });
      childProc.stderr?.on('data', (data: Buffer) => { stderr += data.toString(); });

      childProc.on('close', (code: number | null) => {
        if (code === 0 || stdout.trim()) {
          resolve(stdout.trim());
        } else {
          reject(new Error(stderr.trim() || `Process exited with code ${code}`));
        }
      });

      childProc.on('error', (err: Error) => reject(err));
    });
  }

  async getSpecJson(projectPath: string): Promise<Record<string, unknown>> {
    for (const fname of ['trackpilot.yaml', 'trackpilot.yml']) {
      const fpath = path.join(projectPath, fname);
      if (fs.existsSync(fpath)) {
        try {
          const content = fs.readFileSync(fpath, 'utf8');
          return (yaml.load(content) as Record<string, unknown>) ?? {};
        } catch {
          return {};
        }
      }
    }
    return {};
  }

  async getSessionContext(project: string): Promise<string> {
    return this.callTool('get_session_context', { project });
  }

  async detectDrift(project: string): Promise<string> {
    return this.callTool('detect_drift', { project });
  }

  async exportSpec(project: string, format: string = 'markdown'): Promise<string> {
    return this.callTool('export_spec', { project, format });
  }

  async markDriftResolved(project: string, eventId: string): Promise<string> {
    return this.callTool('mark_drift_resolved', { project, event_id: eventId });
  }

  async validateSpec(projectPath: string): Promise<string> {
    for (const fname of ['trackpilot.yaml', 'trackpilot.yml']) {
      const fpath = path.join(projectPath, fname);
      if (fs.existsSync(fpath)) {
        try {
          const content = fs.readFileSync(fpath, 'utf8');
          const spec = (yaml.load(content) as Record<string, unknown>) ?? {};
          const keyAreas = ['goals', 'tech_stack', 'architecture', 'features', 'conventions'];
          const missing = keyAreas.filter(k => !(k in spec));
          return missing.length > 0
            ? `Spec warnings — missing sections: ${missing.join(', ')}`
            : 'Spec OK — all key areas documented.';
        } catch (e) {
          return `Validation error: ${e}`;
        }
      }
    }
    return 'No trackpilot.yaml found in project root.';
  }

  async runLiveCheck(filePath: string, projectPath: string): Promise<LiveCheckResult> {
    try {
      const raw = await this.callTool('run_live_check', { file_path: filePath, project_path: projectPath });
      return JSON.parse(raw) as LiveCheckResult;
    } catch {
      return { violations: [], error: null };
    }
  }
}
