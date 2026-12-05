import fs from 'node:fs';
import path from 'node:path';
import { CHILD_TIMEOUT_MS, runCapture } from './exec.js';

export interface VsCodeInstall { codeExe: string; cliJs: string }

type Env = Record<string, string | undefined>;

// VS Code is optional ("Open in VS Code" and chat file links use it): null when absent, never throws.
export function findVsCode(
  env: Env = process.env,
  exists: (p: string) => boolean = fs.existsSync,
  read: (p: string) => string = (p) => fs.readFileSync(p, 'utf8'),
): VsCodeInstall | null {
  const roots: string[] = [];
  if (env.LOCALAPPDATA) roots.push(path.join(env.LOCALAPPDATA, 'Programs', 'Microsoft VS Code'));
  if (env.ProgramFiles) roots.push(path.join(env.ProgramFiles, 'Microsoft VS Code'));
  const onPath = (env.Path ?? env.PATH ?? '').split(';').find((d) => d && exists(path.join(d, 'code.cmd')));
  if (onPath) roots.push(path.dirname(onPath));

  for (const root of roots) {
    const codeExe = path.join(root, 'Code.exe');
    if (!exists(codeExe)) continue;
    // code.cmd names the version dir VS Code itself runs (old dirs can linger after an update); older builds have no such dir.
    let dir = '';
    try { dir = /\.\.\\([^\\"]+)\\resources\\app\\out\\cli\.js/i.exec(read(path.join(root, 'bin', 'code.cmd')))?.[1] ?? ''; } catch { /* flat layout */ }
    const cliJs = path.join(root, dir, 'resources', 'app', 'out', 'cli.js');
    if (exists(cliJs)) return { codeExe, cliJs };
  }
  return null;
}
export class VsCodeCli {
  constructor(private install: VsCodeInstall, private env: Record<string, string>, private timeoutMs = CHILD_TIMEOUT_MS) {}

  spawnArgs(args: string[]) {
    return { file: this.install.codeExe, args: [this.install.cliJs, ...args], env: { ...this.env, ELECTRON_RUN_AS_NODE: '1' } };
  }

  run(args: string[]): Promise<{ code: number; stdout: string; stderr?: string }> {
    const { file, args: a, env } = this.spawnArgs(args);
    return runCapture(file, a, env, this.timeoutMs);
  }

  async listExtensions(): Promise<string[]> {
    const { stdout } = await this.ok(['--list-extensions']);
    return stdout.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);
  }

  async installExtension(idOrVsix: string): Promise<void> { await this.ok(['--install-extension', idOrVsix]); }
  // VS Code reuses the window already showing this folder, or opens a new one.
  async openFolder(folder: string): Promise<void> { await this.ok([noOption(folder)]); }
  async openUrl(url: string): Promise<void> { await this.ok(['--open-url', noOption(url)]); }
  // The folder picks (or opens) the window; -g puts the file in it at the line.
  async openFileAt(folder: string, file: string, line?: number): Promise<void> {
    await this.ok([noOption(folder), '-g', noOption(file) + (line ? `:${line}` : '')]);
  }

  private async ok(args: string[]) {
    const r = await this.run(args);
    if (r.code !== 0) throw new Error(`VS Code CLI ${args[0]} exited with ${r.code}: ${(r.stderr ?? '').trim().slice(-500)}`);
    return r;
  }
}

// A leading '-' would be parsed by the CLI as an option.
function noOption(v: string): string {
  if (v.startsWith('-')) throw new Error(`Refusing value starting with '-': ${v}`);
  return v;
}
