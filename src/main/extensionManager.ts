import fs from 'node:fs/promises';
import path from 'node:path';
import { patchExtensionDir } from './patcher.js';
import { compareVersions, type ServerCli } from './serverCli.js';

const ID = 'anthropic.claude-code';

async function extensionFolder(extensionsDir: string, version: string): Promise<string | null> {
  const names = await fs.readdir(extensionsDir).catch(() => [] as string[]);
  const name = names.find((n) => n.toLowerCase().startsWith(`${ID}-${version}-`));
  return name ? path.join(extensionsDir, name) : null;
}

// Installs the latest Claude extension only if our patch fits it; otherwise keeps the current one.
export async function ensurePatchedClaude(
  cli: Pick<ServerCli, 'installExtension' | 'installedVersion'>,
  extensionsDir: string,
  tmpDir: string,
): Promise<{ version: string | null; patched: boolean; heldBack: string | null }> {
  let heldBack: string | null = null;
  let patched = false;
  try {
    await fs.rm(tmpDir, { recursive: true, force: true });
    // Offline or marketplace trouble must not stop us from patching what is already installed.
    const latest = await cli.installExtension(ID, { extensionsDir: tmpDir }).then(() => cli.installedVersion(ID, tmpDir), () => null);
    const current = cli.installedVersion(ID, extensionsDir);
    const upgrade = () => cli.installExtension(`${ID}@${latest}`, { extensionsDir });
    if (latest && current === null) {
      await upgrade();
    } else if (latest && current && compareVersions(latest, current) > 0) {
      const tmpFolder = await extensionFolder(tmpDir, latest);
      if (tmpFolder && (await patchExtensionDir(tmpFolder)).ok) await upgrade();
      else heldBack = latest;
    }
    const version = cli.installedVersion(ID, extensionsDir);
    const folder = version ? await extensionFolder(extensionsDir, version) : null;
    if (folder) patched = (await patchExtensionDir(folder)).ok;
    return { version, patched, heldBack };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
