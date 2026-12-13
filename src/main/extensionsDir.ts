import fs from 'node:fs/promises';
import path from 'node:path';

const PREFIX = 'extensions-';

/**
 * The server's extensions folder: a copy of vendor/extensions named after the vendor stamp, so a new vendor build gets a
 * fresh folder instead of an in-place replacement (a leftover claude.exe locks files in the old one, and the editor
 * writes extensions.json into it). Returns `<dataDir>\server\extensions-<stamp>`.
 * `onNewStamp` runs once per new stamp, before the copy, which takes a while (both extensions with their binaries, over
 * a gigabyte), so the caller can say what is happening; a failure is only logged.
 */
export async function prepareExtensionsDir(vendorDir: string, dataDir: string, onNewStamp: () => Promise<unknown> = async () => undefined, rm: typeof fs.rm = fs.rm): Promise<string> {
  const { stamp } = JSON.parse(await fs.readFile(path.join(vendorDir, 'stamp.json'), 'utf8')) as { stamp: unknown };
  if (typeof stamp !== 'string' || !/^[\w-]{12,}$/.test(stamp)) throw new Error('vendor/stamp.json has no usable stamp');
  const serverDir = path.join(dataDir, 'server');
  // 12 characters keep the paths inside the extension folders well below MAX_PATH.
  const name = PREFIX + stamp.slice(0, 12);
  const dir = path.join(serverDir, name);

  const exists = await fs.stat(dir).then((s) => s.isDirectory(), () => false);
  if (!exists) {
    // Copy beside it and rename, so a crash mid-copy never leaves a folder that looks complete.
    const partial = `${dir}.partial`;
    await fs.rm(partial, { recursive: true, force: true });
    await onNewStamp().catch((e: unknown) => console.warn('new vendor stamp: cleanup failed:', (e as Error).message));
    await fs.cp(path.join(vendorDir, 'extensions'), partial, { recursive: true });
    await fs.rename(partial, dir);
  }

  // Old stamps (and leftovers of a failed copy), and the unstamped `extensions` of the VS Code based hub (Marketplace Claude, old
  // helper; the VSCodium server never reads it). A folder that is still locked stays; it is retried next start.
  for (const old of await fs.readdir(serverDir)) {
    if (!(old.startsWith(PREFIX) || old === 'extensions') || old === name) continue;
    try { await rm(path.join(serverDir, old), { recursive: true, force: true }); } catch (e) {
      console.warn(`could not remove old extensions folder ${old}:`, (e as Error).message);
    }
  }
  return dir;
}
