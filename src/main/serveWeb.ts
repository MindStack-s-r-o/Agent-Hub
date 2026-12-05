import { spawn, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { runCapture } from './exec.js';

const START_TIMEOUT_MS = 120_000;
const GRACE_WAIT_MS = 5_000;
const STOP_WAIT_MS = 10_000;
// Seconds the server keeps an editor window's extension host after the window is gone (default 3 h): no zombie hosts.
const RECONNECTION_GRACE_S = '300';
const TASKKILL = String.raw`C:\Windows\System32\taskkill.exe`;

export function pickPort(preferred: number | null): Promise<number> {
  const listen = (port: number) => new Promise<number>((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(port, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
  return preferred === null ? listen(0) : listen(preferred).catch(() => listen(0));
}

// The server prints `localhost` although it is bound to 127.0.0.1. `Server bound to` comes before the token file is read: not a ready signal.
export function parseReadyLine(line: string): { port: number } | null {
  const m = /Web UI available at http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/.exec(line);
  return m ? { port: Number(m[1]) } : null;
}

export const redactToken = (s: string) => s.replace(/tkn=[^&\s]*/g, 'tkn=***');

interface Options { serverDir: string; env: Record<string, string>; port: number; tokenFile: string; dataDir: string; extensionsDir: string; logFile: string; startTimeoutMs?: number }

/** The vendored server's own node.exe, started from the server root. */
export function serverCommand(o: Pick<Options, 'serverDir' | 'port' | 'tokenFile' | 'dataDir' | 'extensionsDir'>) {
  return {
    file: path.join(o.serverDir, 'node.exe'),
    cwd: o.serverDir,
    args: [
      path.join('out', 'server-main.js'), '--host', '127.0.0.1', '--port', String(o.port), '--connection-token-file', o.tokenFile,
      '--server-data-dir', o.dataDir, '--extensions-dir', o.extensionsDir, '--disable-telemetry', '--reconnection-grace-time', RECONNECTION_GRACE_S,
    ],
  };
}

export class ServeWeb extends EventEmitter {
  private child: ChildProcess | undefined;
  private exited = true;
  private exitedP: Promise<void> = Promise.resolve();

  constructor(private o: Options) { super(); }

  get pid(): number | undefined { return this.child?.pid; }

  start(): Promise<{ origin: string }> {
    const { env, logFile, startTimeoutMs = START_TIMEOUT_MS } = this.o;
    return new Promise((resolve, reject) => {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      const { file, args, cwd } = serverCommand(this.o);
      const child = spawn(file, args, { shell: false, env, cwd, windowsHide: true });
      this.child = child;
      this.exited = false;
      this.exitedP = new Promise((r) => child.once('exit', () => r()));
      let settled = false;
      const settle = (f: () => void) => { if (!settled) { settled = true; clearTimeout(timer); f(); } };
      const timer = setTimeout(() => settle(() => {
        const err = new Error(`The editor server was not ready after ${startTimeoutMs} ms`);
        this.stop().then(() => reject(err), () => reject(err));
      }), startTimeoutMs);

      const onLine = (raw: string) => {
        const line = redactToken(raw);
        fs.appendFileSync(logFile, line + '\n');
        this.emit('progress', line);
        const ready = parseReadyLine(raw);
        if (ready) settle(() => resolve({ origin: `http://127.0.0.1:${ready.port}` })); // the view must load 127.0.0.1: the bridge checks remoteName
      };
      const feed = () => { let buf = ''; return { push: (d: Buffer) => { const parts = (buf + d).split(/\r?\n/); buf = parts.pop()!; parts.forEach(onLine); }, flush: () => { if (buf) onLine(buf); buf = ''; } }; };
      const out = feed(); const err = feed();
      child.stdout!.on('data', out.push);
      child.stderr!.on('data', err.push);
      child.on('error', (e) => settle(() => reject(e)));
      child.on('exit', (code) => {
        this.exited = true;
        settle(() => reject(new Error(`The editor server exited with ${code} before it was ready`)));
        this.emit('exit', code);
      });
      child.on('close', () => { out.flush(); err.flush(); }); // stdio may outlive the process if a grandchild holds the pipes
    });
  }

  // Graceful first: a forced kill leaves Claude's ~\.claude\ide\*.lock files behind. A windowless console process refuses
  // a plain taskkill (observed), so in practice this falls through to the forced kill at once; /T takes the children too.
  async stop(): Promise<void> {
    const child = this.child;
    if (!child || this.exited) return;
    const kill = (force: boolean) => runCapture(TASKKILL, ['/T', ...(force ? ['/F'] : []), '/PID', String(child.pid)], this.o.env);
    const exitedWithin = async (ms: number) => {
      let timer: NodeJS.Timeout;
      const res = await Promise.race([this.exitedP.then(() => true), new Promise<false>((r) => { timer = setTimeout(() => r(false), ms); })]);
      clearTimeout(timer!);
      return res;
    };
    const soft = await kill(false);
    if (soft.code === 0 && await exitedWithin(GRACE_WAIT_MS)) return;
    if (this.exited) return;
    const { code, stderr } = await kill(true);
    // 128: no such process, fine if it exited by itself meanwhile.
    if (code !== 0 && !(code === 128 && this.exited)) throw new Error(`taskkill exited with ${code}: ${stderr.trim().slice(-500)}`);
    if (!(await exitedWithin(STOP_WAIT_MS))) throw new Error(`The editor server still running ${STOP_WAIT_MS} ms after taskkill`);
  }
}
