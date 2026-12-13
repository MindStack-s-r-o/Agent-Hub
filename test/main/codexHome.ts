import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const FIXTURE = path.resolve('test/fixtures/codex');

/**
 * A copy of the Codex fixture home (its threads all ran with approval `never` and no sandbox) in which the threads
 * `askFirst` ran with approval `on-request`: the ones Attach may offer.
 */
export async function codexHomeAsking(askFirst: string[]): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hub-codexhome-'));
  await fsp.cp(FIXTURE, dir, { recursive: true });
  for (const f of await fsp.readdir(path.join(dir, 'sessions'), { recursive: true, withFileTypes: true })) {
    if (!f.isFile() || !askFirst.some((id) => f.name.includes(id))) continue;
    const file = path.join(f.parentPath, f.name);
    await fsp.writeFile(file, (await fsp.readFile(file, 'utf8')).replaceAll('"approval_policy":"never"', '"approval_policy":"on-request"'));
  }
  return dir;
}
