import fs from 'node:fs';
import path from 'node:path';
import { CHILD_TIMEOUT_MS, runCapture } from './exec.js';

export interface VsCodeInstall { codeExe: string; cliJs: string; tunnelExe: string; commit: string }

export function locateVsCode(): VsCodeInstall {
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code');
  const notFound = () => new Error(`VS Code not found at ${root}`);
  const codeExe = path.join(root, 'Code.exe');
  if (!fs.existsSync(codeExe)) throw notFound();

  const productOf = (d: string) => path.join(root, d, 'resources', 'app', 'product.json');
  // code.cmd names the version dir VS Code itself runs; old dirs can linger after an update.
  let dir: string | undefined;
  try {
    dir = /\.\.\\([^\\"]+)\\resources\\app\\out\\cli\.js/i.exec(fs.readFileSync(path.join(root, 'bin', 'code.cmd'), 'utf8'))?.[1];
  } catch { /* fall through to scan */ }
  // shortcut: scan picks the first dir with product.json, only used when code.cmd is unreadable.
  dir ??= (() => { try { return fs.readdirSync(root).find((d) => fs.existsSync(productOf(d))); } catch { return undefined; } })();
  if (!dir) throw notFound();

  let commit: unknown;
  try { commit = JSON.parse(fs.readFileSync(productOf(dir), 'utf8')).commit; } catch { throw notFound(); }
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit)) throw notFound();
  return {
    codeExe,
    cliJs: path.join(root, dir, 'resources', 'app', 'out', 'cli.js'),
    tunnelExe: path.join(root, 'bin', 'code-tunnel.exe'),
    commit,
  };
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
