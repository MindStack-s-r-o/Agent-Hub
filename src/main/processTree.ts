import { buildCleanEnv } from './cleanEnv.js';
import { runCapture } from './exec.js';

export interface Proc { pid: number; ppid: number; name: string }

interface Row { ProcessId: number; ParentProcessId: number; Name: string }

export async function listProcesses(env: Record<string, string> = buildCleanEnv(), timeoutMs?: number): Promise<Proc[]> {
  const { code, stdout, stderr } = await runCapture('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-Command',
    'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress',
  ], env, timeoutMs);
  if (code !== 0) throw new Error(`powershell exited with ${code}: ${stderr.trim().slice(-500)}`);
  const parsed = JSON.parse(stdout) as Row | Row[];
  const rows = Array.isArray(parsed) ? parsed : [parsed]; // a single process comes back as a bare object
  return rows.map((r) => ({ pid: r.ProcessId, ppid: r.ParentProcessId, name: r.Name }));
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

export function descendants(procs: Proc[], rootPid: number): Set<number> {
  const found = new Set<number>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const p of procs) {
      if (!found.has(p.pid) && p.pid !== rootPid && (p.ppid === rootPid || found.has(p.ppid))) { found.add(p.pid); grew = true; }
    }
  }
  return found;
}
