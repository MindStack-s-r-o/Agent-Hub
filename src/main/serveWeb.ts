import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { runCapture } from './exec.js';
import type { VsCodeInstall } from './vscode.js';

const START_TIMEOUT_MS = 180_000;
const STOP_WAIT_MS = 10_000;
const TASKKILL = String.raw`C:\Windows\System32\taskkill.exe`;

export function pickPort(preferred: number | null): Promise<number> {
  const listen = (port: number) => new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
  return preferred === null ? listen(0) : listen(preferred).catch(() => listen(0));
}

export function parseReadyLine(line: string): { port: number } | null {
  const m = /Web UI available at http:\/\/127\.0\.0\.1:(\d+)/.exec(line);
  return m ? { port: Number(m[1]) } : null;
}

export const redactToken = (s: string) => s.replace(/tkn=[^&\s]*/g, 'tkn=***');

interface Options { install: VsCodeInstall; env: Record<string, string>; port: number; tokenFile: string; dataDir: string; logFile: string; startTimeoutMs?: number }

export class ServeWeb extends EventEmitter {
  private child: ChildProcess | undefined;
  private exited = true;
  private exitedP: Promise<void> = Promise.resolve();

  constructor(private o: Options) { super(); }

  get pid(): number | undefined { return this.child?.pid; }

  start(): Promise<{ origin: string; serverDir: string }> {
    const { install, env, port, tokenFile, dataDir, logFile, startTimeoutMs = START_TIMEOUT_MS } = this.o;
    return new Promise((resolve, reject) => {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      const child = spawn(install.tunnelExe, [
        'serve-web', '--host', '127.0.0.1', '--port', String(port), '--connection-token-file', tokenFile,
        '--server-data-dir', dataDir, '--accept-server-license-terms', '--disable-telemetry',
      ], { shell: false, env, windowsHide: true });
      this.child = child;
      this.exited = false;
      this.exitedP = new Promise((r) => child.once('exit', () => r()));
      let settled = false;
      const settle = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f(); } };
      const timer = setTimeout(() => settle(() => {
        const err = new Error(`serve-web not ready after ${startTimeoutMs} ms`);
        this.stop().then(() => reject(err), () => reject(err));
      }), startTimeoutMs);

      const onLine = (raw: string) => {
        const line = redactToken(raw);
        fs.appendFileSync(logFile, line + '\n');
        this.emit('progress', line);
        const ready = parseReadyLine(raw);
        if (ready) settle(() => resolve({ origin: `http://127.0.0.1:${ready.port}`, serverDir: path.join(os.homedir(), '.vscode', 'cli', 'serve-web', install.commit) }));
      };
      const feed = () => { let buf = ''; return { push: (d: Buffer) => { const parts = (buf + d).split(/\r?\n/); buf = parts.pop()!; parts.forEach(onLine); }, flush: () => { if (buf) onLine(buf); buf = ''; } }; };
      const out = feed(); const err = feed();
      child.stdout!.on('data', out.push);
      child.stderr!.on('data', err.push);
      child.on('error', (e) => settle(() => reject(e)));
      child.on('exit', (code) => {
        this.exited = true;
        settle(() => reject(new Error(`serve-web exited with ${code} before it was ready`)));
        this.emit('exit', code);
      });
      child.on('close', () => { out.flush(); err.flush(); }); // stdio may outlive the process if a grandchild holds the pipes
    });
  }

  // The tunnel is windowless, so only a forced taskkill works; /T takes its children too.
  async stop(): Promise<void> {
    const child = this.child;
    if (!child || this.exited) return;
    const { code, stderr } = await runCapture(TASKKILL, ['/T', '/F', '/PID', String(child.pid)], this.o.env);
    // 128: no such process, fine if it exited by itself meanwhile.
    if (code !== 0 && !(code === 128 && this.exited)) throw new Error(`taskkill exited with ${code}: ${stderr.trim().slice(-500)}`);
    let timer: NodeJS.Timeout;
    const timedOut = new Promise<'timeout'>((r) => { timer = setTimeout(() => r('timeout'), STOP_WAIT_MS); });
    const res = await Promise.race([this.exitedP, timedOut]);
    clearTimeout(timer!);
    if (res === 'timeout') throw new Error(`serve-web still running ${STOP_WAIT_MS} ms after taskkill`);
  }
}
