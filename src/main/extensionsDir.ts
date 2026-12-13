import fs from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './atomicWrite.js';

/**
 * Runs `onNew` once for each vendor build: when vendor/stamp.json differs from the stamp the hub last started with
 * (`<dataDir>\vendor-stamp`; none counts as different), then records it. A failing `onNew` is only logged.
 */
export async function onNewVendorStamp(vendorDir: string, dataDir: string, onNew: () => Promise<unknown>): Promise<void> {
  const { stamp } = JSON.parse(await fs.readFile(path.join(vendorDir, 'stamp.json'), 'utf8')) as { stamp: unknown };
  if (typeof stamp !== 'string' || !stamp) throw new Error('vendor/stamp.json has no stamp');
  const file = path.join(dataDir, 'vendor-stamp');
  if (await fs.readFile(file, 'utf8').catch(() => '') === stamp) return;
  await onNew().catch((e: unknown) => console.warn('new vendor stamp: cleanup failed:', (e as Error).message));
  await writeFileAtomic(file, stamp);
}

/**
 * Removes the copies of vendor/extensions that earlier hubs ran the editor from: `extensions-<stamp>` (and `.partial`
 * leftovers of a failed copy) in `<dataDir>\server`, and the unstamped `extensions` of the VS Code based hub (Marketplace
 * Claude, old helper). Each is a few hundred MB (1.6 GB from a build with Codex), so the caller does not wait for it. A
 * folder that is still locked stays; it is retried next start. Never rejects.
 */
export async function removeExtensionCopies(serverDataDir: string, rm: typeof fs.rm = fs.rm): Promise<void> {
  const names = await fs.readdir(serverDataDir).catch(() => [] as string[]); // a fresh install has no folder yet
  for (const name of names) {
    if (!(name.startsWith('extensions-') || name === 'extensions')) continue;
    try { await rm(path.join(serverDataDir, name), { recursive: true, force: true }); } catch (e) {
      console.warn(`could not remove old extensions folder ${name}:`, (e as Error).message);
    }
  }
}
