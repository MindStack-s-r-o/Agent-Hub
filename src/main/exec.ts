import { spawn } from 'node:child_process';

export const CHILD_TIMEOUT_MS = 60_000;

// Runs a child without a shell; kills it and rejects on timeout. Rejections carry the stderr tail.
export function runCapture(file: string, args: string[], env: Record<string, string>, timeoutMs = CHILD_TIMEOUT_MS) {
  return new Promise<{ code: number; stdout: string; stderr: string }>((resolve, reject) => {
    const child = spawn(file, args, { shell: false, env, windowsHide: true });
    let stdout = '';
    let stderr = '';
    const tail = () => stderr.trim().slice(-500);
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${file} timed out after ${timeoutMs} ms: ${tail()}`));
    }, timeoutMs);
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`${e.message}: ${tail()}`)); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? -1, stdout, stderr }); });
  });
}
