import fs from 'node:fs/promises';
import { patchExtensionDir } from './patcher.js';
import { compareVersions, extensionFolders, type ServerCli } from './serverCli.js';

const ID = 'anthropic.claude-code';

const folderOf = (extensionsDir: string, version: string) =>
  extensionFolders(ID, extensionsDir).find((f) => f.version === version)?.dir ?? null;

// Installs the latest Claude extension only if our patch fits it; otherwise keeps the current one.
// Failures (offline, failed download) never stop the current folder from being re-patched; the first is reported in `error`.
export async function ensurePatchedClaude(
  cli: Pick<ServerCli, 'installExtension' | 'installedVersion'>,
  extensionsDir: string,
  tmpDir: string,
): Promise<{ version: string | null; patched: boolean; heldBack: string | null; error: string | null }> {
  let heldBack: string | null = null;
  let patched = false;
  let error: string | null = null;
  const note = (e: unknown) => { error ??= e instanceof Error ? e.message : String(e); };
  try {
    await fs.rm(tmpDir, { recursive: true, force: true });
    let latest: string | null = null;
    try {
      await cli.installExtension(ID, { extensionsDir: tmpDir });
      latest = cli.installedVersion(ID, tmpDir);
    } catch (e) { note(e); }
    const current = cli.installedVersion(ID, extensionsDir);
    try {
      if (latest && (current === null || compareVersions(latest, current) > 0)) {
        const tmpFolder = folderOf(tmpDir, latest);
        // First install is kept even when unpatchable; an upgrade only when the patch fits.
        if (current === null || (tmpFolder && (await patchExtensionDir(tmpFolder)).ok)) {
          await cli.installExtension(`${ID}@${latest}`, { extensionsDir });
        } else heldBack = latest;
      }
    } catch (e) { note(e); }
    const version = cli.installedVersion(ID, extensionsDir);
    const folder = version ? folderOf(extensionsDir, version) : null;
    if (folder) {
      try { patched = (await patchExtensionDir(folder)).ok; } catch (e) { note(e); }
    }
    return { version, patched, heldBack, error };
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
}
