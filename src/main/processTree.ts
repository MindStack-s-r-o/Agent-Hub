import { buildCleanEnv } from './cleanEnv.js';
import { runCapture } from './exec.js';

/** cmd: the command line, unset when Windows hides it (another user's process, an elevated one). */
export interface Proc { pid: number; ppid: number; name: string; cmd?: string }

interface Row { ProcessId: number; ParentProcessId: number; Name: string; CommandLine?: string | null }

export async function listProcesses(env: Record<string, string> = buildCleanEnv(), timeoutMs?: number): Promise<Proc[]> {
  const { code, stdout, stderr } = await runCapture('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress',
  ], env, timeoutMs);
  if (code !== 0) throw new Error(`powershell exited with ${code}: ${stderr.trim().slice(-500)}`);
  const parsed = JSON.parse(stdout) as Row | Row[];
  const rows = Array.isArray(parsed) ? parsed : [parsed]; // a single process comes back as a bare object
  return rows.map((r) => ({ pid: r.ProcessId, ppid: r.ParentProcessId, name: r.Name, ...(typeof r.CommandLine === 'string' ? { cmd: r.CommandLine } : {}) }));
}

/** Reuses run()'s result while the key stays the same (callers share one in-flight run); a failed run is not kept. */
export function memoLast<T>(run: () => Promise<T>): (key: string) => Promise<T> {
  let last: { key: string; p: Promise<T> } | undefined;
  return (key) => {
    if (last?.key !== key) {
      const entry = { key, p: run() };
      entry.p.catch(() => { if (last === entry) last = undefined; });
      last = entry;
    }
    return last.p;
  };
}

/** The subtree under rootPid; a process matching stopBelow is included, but nothing under it. */
export function descendants(procs: Proc[], rootPid: number, stopBelow?: (p: Proc) => boolean): Set<number> {
  const found = new Set<number>();
  const parents = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) {
      if (!found.has(p.pid) && p.pid !== rootPid && parents.has(p.ppid)) {
        found.add(p.pid);
        if (!stopBelow?.(p)) parents.add(p.pid);
        grew = true;
      }
    }
  }
  return found;
}

/**
 * Nothing under a chat or a nested hub is this hub's chat: the nearest owner wins. A hub (dev or e2e) started from one of
 * its chats or its terminal would otherwise hand its chats to the outer hub, which adopts them as untitled chats.
 */
export const chatBoundary = (p: Proc): boolean => /^(claude|codex|electron|mindstack agent hub)\.exe$/i.test(p.name);

/**
 * codexHolder over one process listing shared by asks within `ttlMs` (a restore pass asks once per Codex chat, a listing takes
 * ~1.3 s). A holder is never kept: the user closes it and selects again, and that ask must look again. A failed listing is not kept.
 */
export function codexHolderFinder(
  list: () => Promise<{ procs: Proc[]; hubPids: Set<number> }>, ttlMs = 5000, now: () => number = Date.now,
): (sessionId: string) => Promise<'editor' | 'other' | null> {
  let last: { at: number; listing: ReturnType<typeof list> } | undefined;
  return async (sessionId) => {
    if (!last || now() - last.at > ttlMs) {
      const entry = { at: now(), listing: list() };
      entry.listing.catch(() => { if (last === entry) last = undefined; });
      last = entry;
    }
    const entry = last;
    const { procs, hubPids } = await entry.listing;
    const holder = codexHolder(procs, hubPids, sessionId);
    if (holder && last === entry) last = undefined;
    return holder;
  };
}

/** The chain of parents above `pid`, nearest first. A pid reused by Windows can make a cycle: each process is listed once. */
export function ancestors(procs: Proc[], pid: number): Proc[] {
  const byPid = new Map(procs.map((p) => [p.pid, p]));
  const out: Proc[] = [];
  const seen = new Set([pid]);
  for (let p = byPid.get(pid); p; ) {
    p = byPid.get(p.ppid);
    if (!p || seen.has(p.pid)) break;
    seen.add(p.pid);
    out.push(p);
  }
  return out;
}

export const EDITOR_EXES = /^(code|code - insiders|vscodium|cursor|windsurf)\.exe$/i;

/**
 * Who else runs this Codex chat: a `codex.exe` outside the hub tree whose command line names the id (`codex resume <id>`).
 * 'editor' when one of its ancestors is an editor, else 'other' (a terminal, a script). An extension's shared app-server has no
 * id on its command line, so it is never found here.
 */
export function codexHolder(procs: Proc[], hubPids: Set<number>, sessionId: string): 'editor' | 'other' | null {
  const id = sessionId.toLowerCase();
  const holders = procs.filter((p) => !hubPids.has(p.pid) && /^codex\.exe$/i.test(p.name) && p.cmd?.toLowerCase().includes(id));
  if (!holders.length) return null;
  return holders.some((h) => ancestors(procs, h.pid).some((a) => EDITOR_EXES.test(a.name))) ? 'editor' : 'other';
}
