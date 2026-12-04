import fs from 'node:fs/promises';
import path from 'node:path';
import type { RunningSession } from '../shared/types.js';

function processAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** Entries of processes that are gone (a crashed chat leaves its file behind) are skipped. */
export async function readRegistry(dir: string, isAlive: (pid: number) => boolean = processAlive): Promise<RunningSession[]> {
  let names: string[];
  try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out: RunningSession[] = [];
  for (const n of names) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'));
      if (typeof r?.pid !== 'number' || typeof r?.sessionId !== 'string' || !isAlive(r.pid)) continue;
      out.push({
        pid: r.pid, sessionId: r.sessionId, cwd: String(r.cwd ?? ''), entrypoint: r.entrypoint ?? null,
        status: String(r.status ?? ''), updatedAt: Number(r.updatedAt ?? 0),
      });
    } catch { /* unreadable or unparsable: skip */ }
  }
  return out;
}
