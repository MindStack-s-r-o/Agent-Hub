import { spawn } from 'node:child_process';
import { buildCleanEnv } from './cleanEnv.js';

export interface Proc { pid: number; ppid: number; name: string }

interface Row { ProcessId: number; ParentProcessId: number; Name: string }

export function listProcesses(env: Record<string, string> = buildCleanEnv()): Promise<Proc[]> {
  return new Promise((resolve, reject) => {
    const ps = spawn('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name | ConvertTo-Json -Compress',
    ], { shell: false, env, windowsHide: true });
    let stdout = '';
    ps.stdout.on('data', (d) => (stdout += d));
    ps.on('error', reject);
    ps.on('close', (code) => {
      if (code !== 0) return reject(new Error(`powershell exited with ${code}`));
      try {
        const parsed = JSON.parse(stdout) as Row | Row[];
        const rows = Array.isArray(parsed) ? parsed : [parsed]; // a single process comes back as a bare object
        resolve(rows.map((r) => ({ pid: r.ProcessId, ppid: r.ParentProcessId, name: r.Name })));
      } catch (e) { reject(e); }
    });
  });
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
