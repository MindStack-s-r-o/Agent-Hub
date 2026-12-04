import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

// Per-file queue: on Windows two overlapping renames onto the same target fail with EPERM.
const queues = new Map<string, Promise<unknown>>();

async function write(file: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await fs.writeFile(tmp, data);
    await fs.rename(tmp, file);
  } catch (e) {
    await fs.rm(tmp, { force: true });
    throw e;
  }
}

export function writeFileAtomic(file: string, data: string): Promise<void> {
  const prev = queues.get(file) ?? Promise.resolve();
  const next = prev.catch(() => {}).then(() => write(file, data));
  queues.set(file, next);
  void next.catch(() => {}).then(() => { if (queues.get(file) === next) queues.delete(file); });
  return next;
}
