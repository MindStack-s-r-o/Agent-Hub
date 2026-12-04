import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface VsCodeInstall { codeExe: string; cliJs: string; tunnelExe: string; commit: string }

export function locateVsCode(): VsCodeInstall {
  const root = path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code');
  const notFound = () => new Error(`VS Code not found at ${root}`);
  let dirs: string[];
  try { dirs = fs.readdirSync(root); } catch { throw notFound(); }
  for (const d of dirs) {
    const product = path.join(root, d, 'resources', 'app', 'product.json');
    if (!fs.existsSync(product)) continue;
    const commit = JSON.parse(fs.readFileSync(product, 'utf8')).commit as string;
    return {
      codeExe: path.join(root, 'Code.exe'),
      cliJs: path.join(root, d, 'resources', 'app', 'out', 'cli.js'),
      tunnelExe: path.join(root, 'bin', 'code-tunnel.exe'),
      commit,
    };
  }
  throw notFound();
}

export class VsCodeCli {
  constructor(private install: VsCodeInstall, private env: Record<string, string>) {}

  spawnArgs(args: string[]) {
    return { file: this.install.codeExe, args: [this.install.cliJs, ...args], env: { ...this.env, ELECTRON_RUN_AS_NODE: '1' } };
  }

  run(args: string[]): Promise<{ code: number; stdout: string }> {
    const { file, args: a, env } = this.spawnArgs(args);
    return new Promise((resolve, reject) => {
      const child = spawn(file, a, { shell: false, env, windowsHide: true });
      let stdout = '';
      child.stdout.on('data', (d) => (stdout += d));
      child.on('error', reject);
      child.on('close', (code) => resolve({ code: code ?? -1, stdout }));
    });
  }

  async listExtensions(): Promise<string[]> {
    const { code, stdout } = await this.run(['--list-extensions']);
    if (code !== 0) throw new Error(`code --list-extensions exited with ${code}`);
    return stdout.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);
  }

  async installExtension(idOrVsix: string): Promise<void> { await this.ok(['--install-extension', idOrVsix]); }
  // VS Code reuses the window already showing this folder, or opens a new one.
  async openFolder(folder: string): Promise<void> { await this.ok([folder]); }
  async openUrl(url: string): Promise<void> { await this.ok(['--open-url', url]); }

  private async ok(args: string[]): Promise<void> {
    const { code } = await this.run(args);
    if (code !== 0) throw new Error(`VS Code CLI ${args[0]} exited with ${code}`);
  }
}
