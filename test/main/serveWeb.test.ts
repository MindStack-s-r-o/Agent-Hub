import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { descendants, listProcesses } from '../../src/main/processTree.js';
import { ServeWeb, parseReadyLine, pickPort, redactToken } from '../../src/main/serveWeb.js';
import { locateVsCode, type VsCodeInstall } from '../../src/main/vscode.js';

describe('parseReadyLine', () => {
  it('extracts the port', () => {
    expect(parseReadyLine('Web UI available at http://127.0.0.1:8123?tkn=abc')).toEqual({ port: 8123 });
  });
  it('ignores other lines', () => {
    expect(parseReadyLine('Visual Studio Code Server')).toBeNull();
    expect(parseReadyLine('Web UI available at http://0.0.0.0:8123')).toBeNull();
  });
});

describe('redactToken', () => {
  it('hides the token only', () => {
    expect(redactToken('at http://127.0.0.1:8123?tkn=abc&folder=x')).toBe('at http://127.0.0.1:8123?tkn=***&folder=x');
    expect(redactToken('http://h/?tkn=abc def')).toBe('http://h/?tkn=*** def');
  });
});

describe('pickPort', () => {
  it('returns preferred when free, otherwise another free port', async () => {
    const busy = net.createServer();
    await new Promise<void>((r) => busy.listen(0, '127.0.0.1', r));
    const p = (busy.address() as net.AddressInfo).port;
    try { expect(await pickPort(p)).not.toBe(p); } finally { busy.close(); }
    const free = await pickPort(null);
    expect(await pickPort(free)).toBe(free);
  });
});

// Fake tunnel: node.exe with a --require preload (serve-web's own args would otherwise be read as a script path).
describe('ServeWeb.start() failures', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fake-'));
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fake = (preload: string, startTimeoutMs?: number) => {
    const script = path.join(tmp, `p${Math.random().toString(36).slice(2)}.cjs`).split(path.sep).join('/');
    fs.writeFileSync(script, preload);
    const install: VsCodeInstall = { codeExe: '', cliJs: '', tunnelExe: process.execPath, commit: 'x' };
    return new ServeWeb({ install, env: { ...buildCleanEnv(), NODE_OPTIONS: `--require "${script}"` }, port: 1, tokenFile: 'x', dataDir: 'x', logFile: path.join(tmp, 'log'), startTimeoutMs });
  };

  it('rejects quickly when the process exits immediately', async () => {
    const sw = fake('process.exit(3)');
    await expect(sw.start()).rejects.toThrow(/exited with 3/);
    await sw.stop(); // already exited: resolves
  });

  it('rejects after the start timeout and leaves no process behind', async () => {
    const sw = fake('Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000)', 500);
    const started = sw.start();
    const pid = sw.pid!;
    await expect(started).rejects.toThrow(/not ready after 500 ms/);
    expect(() => process.kill(pid, 0)).toThrow();
  });
});

let install: VsCodeInstall | undefined;
try { install = locateVsCode(); } catch { /* integration skipped */ }

describe.runIf(process.platform === 'win32' && install)('ServeWeb (real VS Code)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-serve-'));
  let sw: ServeWeb | undefined;
  afterAll(async () => { await sw?.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });

  it('serves on loopback only with the token, and stop() kills the tree', async () => {
    const token = randomBytes(32).toString('hex');
    const tokenFile = path.join(tmp, 'token');
    fs.writeFileSync(tokenFile, token);
    const env = buildCleanEnv();
    expect(Object.keys(env)).not.toContain('ELECTRON_RUN_AS_NODE');
    const port = await pickPort(null);
    const logFile = path.join(tmp, 'serve.log');
    sw = new ServeWeb({ install: install!, env, port, tokenFile, dataDir: path.join(tmp, 'data'), logFile });
    const { origin, serverDir } = await sw.start();
    const pid = sw.pid!;
    const tree = descendants(await listProcesses(env), pid);
    expect(tree.size).toBeGreaterThan(0); // the node server child
    try {
      expect(origin).toBe(`http://127.0.0.1:${port}`);
      expect(serverDir).toBe(path.join(os.homedir(), '.vscode', 'cli', 'serve-web', install!.commit));

      const status = await new Promise<number>((res, rej) =>
        http.get(origin + '/', { agent: false }, (r) => { r.resume(); res(r.statusCode!); }).on('error', rej));
      expect(status).toBe(403);

      const outcome = await new Promise<string>((res) => {
        const ws = new WebSocket(`ws://127.0.0.1:${port}/`);
        ws.on('open', () => { ws.close(); res('open'); });
        ws.on('unexpected-response', (q, r) => { r.resume(); q.destroy(); res(`refused ${r.statusCode}`); });
        ws.on('error', (e) => res(`error ${e.message}`));
      });
      expect(outcome).toBe('refused 403'); // observed: HTTP 403 on the upgrade

      const log = fs.readFileSync(logFile, 'utf8');
      expect(log).toContain('tkn=***');
      expect(log).not.toContain(token);
    } finally {
      await sw.stop();
    }
    for (const p of [pid, ...tree]) expect(() => process.kill(p, 0), `pid ${p} still alive`).toThrow();
    await sw.stop(); // second stop resolves
  }, 180_000);
});
