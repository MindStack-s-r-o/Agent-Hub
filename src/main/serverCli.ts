import fs from 'node:fs';
import path from 'node:path';
import { runCapture } from './exec.js';

const INSTALL_TIMEOUT_MS = 5 * 60_000;

export class ServerCli {
  constructor(private serverDir: string, private extensionsDir: string, private env: Record<string, string>) {}

  async installExtension(idOrVsix: string, opts: { extensionsDir?: string; force?: boolean } = {}): Promise<void> {
    if (idOrVsix.startsWith('-')) throw new Error(`Refusing option-like extension argument: ${idOrVsix}`);
    const args = [
      path.join(this.serverDir, 'out', 'server-main.js'),
      '--extensions-dir', opts.extensionsDir ?? this.extensionsDir,
      '--install-extension', idOrVsix,
      ...(opts.force ? ['--force'] : []),
    ];
    const r = await runCapture(path.join(this.serverDir, 'node.exe'), args, this.env, INSTALL_TIMEOUT_MS);
    if (r.code !== 0) throw new Error(`Installing ${idOrVsix} failed (exit ${r.code}): ${r.stderr.trim().slice(-500)}`);
  }

  installedVersion(id: string, extensionsDir = this.extensionsDir): string | null {
    return extensionFolders(id, extensionsDir).at(-1)?.version ?? null;
  }
}

// Folders named <id>-<ver>[-<platform>], sorted ascending by version. Single source of truth for the naming.
export function extensionFolders(id: string, extensionsDir: string): { version: string; dir: string }[] {
  let names: string[];
  try { names = fs.readdirSync(extensionsDir); } catch { return []; }
  const prefix = `${id.toLowerCase()}-`;
  return names
    .flatMap((n) => {
      const m = n.toLowerCase().startsWith(prefix) ? /^(\d+\.\d+\.\d+)(?:-.+)?$/.exec(n.slice(prefix.length)) : null;
      return m ? [{ version: m[1], dir: path.join(extensionsDir, n) }] : [];
    })
    .sort((x, y) => compareVersions(x.version, y.version));
}

// Numeric x.y.z compare (not string compare: 2.10.0 > 2.9.0).
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}
