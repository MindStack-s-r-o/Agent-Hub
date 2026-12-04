import fs from 'node:fs/promises';
import path from 'node:path';
import type { RunningSession } from '../shared/types.js';

export async function readRegistry(dir: string): Promise<RunningSession[]> {
  let names: string[];
  try { names = (await fs.readdir(dir)).filter((n) => n.endsWith('.json')); } catch { return []; }
  const out: RunningSession[] = [];
  for (const n of names) {
    try {
      const r = JSON.parse(await fs.readFile(path.join(dir, n), 'utf8'));
      if (typeof r?.pid !== 'number' || typeof r?.sessionId !== 'string') continue;
      out.push({
        pid: r.pid, sessionId: r.sessionId, cwd: String(r.cwd ?? ''), entrypoint: r.entrypoint ?? null,
        status: String(r.status ?? ''), updatedAt: Number(r.updatedAt ?? 0),
      });
    } catch { /* unreadable or unparsable: skip */ }
  }
  return out;
}
