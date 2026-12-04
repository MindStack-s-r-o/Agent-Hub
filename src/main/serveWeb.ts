import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { runCapture } from './exec.js';
import type { VsCodeInstall } from './vscode.js';

const START_TIMEOUT_MS = 180_000;
const GRACE_MS = 3_000;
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

interface Options { install: VsCodeInstall; env: Record<string, string>; port: number; tokenFile: string; dataDir: string; logFile: string }

export class ServeWeb extends EventEmitter {
  private child: ChildProcess | undefined;
  private exited = true;

  constructor(private o: Options) { super(); }

  get pid(): number | undefined { return this.child?.pid; }

  start(): Promise<{ origin: string; serverDir: string }> {
    const { install, env, port, tokenFile, dataDir, logFile } = this.o;
    return new Promise((resolve, reject) => {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      const child = spawn(install.tunnelExe, [
        'serve-web', '--host', '127.0.0.1', '--port', String(port), '--connection-token-file', tokenFile,
        '--server-data-dir', dataDir, '--accept-server-license-terms', '--disable-telemetry',
      ], { shell: false, env, windowsHide: true });
      this.child = child;
      this.exited = false;
      let settled = false;
      const settle = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f(); } };
      const timer = setTimeout(() => settle(() => { void this.stop(); reject(new Error(`serve-web not ready after ${START_TIMEOUT_MS} ms`)); }), START_TIMEOUT_MS);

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
      child.on('close', (code) => {
        out.flush(); err.flush();
        this.exited = true;
        settle(() => reject(new Error(`serve-web exited with ${code} before it was ready`)));
        this.emit('exit', code);
      });
    });
  }

  async stop(): Promise<void> {
    const child = this.child;
    if (!child || this.exited) return;
    const closed = new Promise<void>((r) => child.once('close', () => r()));
    const kill = (force: boolean) => runCapture(TASKKILL, ['/T', ...(force ? ['/F'] : []), '/PID', String(child.pid)], this.o.env).catch(() => {});
    await kill(false);
    const grace = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), GRACE_MS).unref());
    if ((await Promise.race([closed, grace])) === 'timeout') { await kill(true); await closed; }
  }
}
