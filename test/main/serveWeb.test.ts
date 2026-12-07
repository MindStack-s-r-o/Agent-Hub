import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { descendants, listProcesses } from '../../src/main/processTree.js';
import { ServeWeb, parseReadyLine, pickPort, redactToken, serverCommand } from '../../src/main/serveWeb.js';

describe('parseReadyLine', () => {
  it('parses the reh-web ready line', () => {
    expect(parseReadyLine('Web UI available at http://localhost:8124?tkn=0123abcd')).toEqual({ port: 8124 });
  });
  it('accepts the loopback ip as well', () => {
    expect(parseReadyLine('Web UI available at http://127.0.0.1:8123?tkn=abc')).toEqual({ port: 8123 });
  });
  it('ignores other lines, including the bind notice that comes before the token file is read', () => {
    expect(parseReadyLine('Server bound to 127.0.0.1:8124 (IPv4)')).toBeNull();
    expect(parseReadyLine('Extension host agent listening on 8124')).toBeNull();
    expect(parseReadyLine('Web UI available at http://0.0.0.0:8123')).toBeNull();
    expect(parseReadyLine('Web UI available at http://evil.com:8123')).toBeNull();
  });
});

describe('serverCommand', () => {
  it('runs the bundled node.exe in the server root with the spike command line plus --extensions-dir', () => {
    const o = { serverDir: path.join('C:\\', 'v', 'server'), port: 8123, tokenFile: 'C:\\d\\token', dataDir: 'C:\\d\\server', extensionsDir: 'C:\\d\\server\\extensions-abc' };
    expect(serverCommand(o)).toEqual({
      file: path.join(o.serverDir, 'node.exe'),
      cwd: o.serverDir,
      args: [path.join('out', 'server-main.js'), '--host', '127.0.0.1', '--port', '8123', '--connection-token-file', o.tokenFile,
        '--server-data-dir', o.dataDir, '--extensions-dir', o.extensionsDir, '--disable-telemetry', '--reconnection-grace-time', '300'],
    });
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

// A fake server root: the real node.exe running a stand-in out\server-main.js.
describe.runIf(process.platform === 'win32')('ServeWeb with a fake server', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-fake-'));
  const serverDir = path.join(tmp, 'server');
  fs.mkdirSync(path.join(serverDir, 'out'), { recursive: true });
  fs.copyFileSync(process.execPath, path.join(serverDir, 'node.exe'));
  // The killed processes release node.exe and the log a moment later on Windows: retry instead of failing on EPERM.
  afterAll(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }));
  const logFile = path.join(tmp, 'log');

  const fake = (script: string, startTimeoutMs?: number) => {
    fs.writeFileSync(path.join(serverDir, 'out', 'server-main.js'), script);
    fs.rmSync(logFile, { force: true });
    return new ServeWeb({ serverDir, env: buildCleanEnv(), port: 1, tokenFile: 'x', dataDir: 'x', extensionsDir: 'x', logFile, startTimeoutMs });
  };
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  it('rejects quickly when the process exits immediately', async () => {
    const sw = fake('process.exit(3)');
    await expect(sw.start()).rejects.toThrow(/exited with 3/);
    await sw.stop(); // already exited: resolves
  });

  it('rejects after the start timeout and leaves no process behind', async () => {
    const sw = fake('setInterval(() => {}, 1000)', 500);
    const started = sw.start();
    const pid = sw.pid!;
    await expect(started).rejects.toThrow(/not ready after 500 ms/);
    expect(alive(pid)).toBe(false);
  });

  it('is not ready at the bind notice, resolves at the ready line with the loopback origin, and never logs the token', async () => {
    const sw = fake(`
      console.log('Server bound to 127.0.0.1:8124 (IPv4)');
      console.error('warning tkn=SECRETTOKEN');
      setTimeout(() => console.log('Web UI available at http://localhost:4242?tkn=SECRETTOKEN'), 300);
      setInterval(() => {}, 1000);`);
    const progress: string[] = [];
    sw.on('progress', (l: string) => progress.push(l));
    const started = Date.now();
    const { origin } = await sw.start();
    const pid = sw.pid!;
    try {
      expect(Date.now() - started).toBeGreaterThanOrEqual(250);
      expect(origin).toBe('http://127.0.0.1:4242');
      const log = fs.readFileSync(logFile, 'utf8');
      expect(log).toContain('Server bound to 127.0.0.1:8124');
      expect(log).toContain('tkn=***');
      expect(log).not.toContain('SECRETTOKEN');
      expect(progress.join('\n')).not.toContain('SECRETTOKEN');
    } finally {
      await sw.stop();
    }
    expect(alive(pid)).toBe(false);
    await sw.stop(); // second stop resolves
  });

  it('stop() kills the whole tree at once, children included', async () => {
    const sw = fake(`
      const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
      console.log('CHILD ' + c.pid);
      console.log('Web UI available at http://localhost:4243?tkn=x');
      setInterval(() => {}, 1000);`);
    await sw.start();
    const pid = sw.pid!;
    const child = Number(/CHILD (\d+)/.exec(fs.readFileSync(logFile, 'utf8'))![1]);
    expect(alive(child)).toBe(true);
    const t = Date.now();
    await sw.stop();
    expect(Date.now() - t).toBeLessThan(5000); // no grace wait
    expect(alive(pid)).toBe(false);
    expect(alive(child)).toBe(false);
  });
});

const vendorServer = path.resolve('vendor', 'server');

describe.runIf(process.platform === 'win32' && fs.existsSync(path.join(vendorServer, 'node.exe')))('ServeWeb (vendored server)', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-serve-'));
  let sw: ServeWeb | undefined;
  afterAll(async () => { await sw?.stop(); fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); });

  it('serves on loopback only with the token, takes the grace flag, and stop() kills the tree', async () => {
    const token = randomBytes(32).toString('hex');
    const tokenFile = path.join(tmp, 'token');
    fs.writeFileSync(tokenFile, token);
    const env = buildCleanEnv();
    expect(Object.keys(env)).not.toContain('ELECTRON_RUN_AS_NODE');
    const port = await pickPort(null);
    const logFile = path.join(tmp, 'serve.log');
    sw = new ServeWeb({ serverDir: vendorServer, env, port, tokenFile, dataDir: path.join(tmp, 'data'), extensionsDir: path.join(tmp, 'ext'), logFile });
    const { origin } = await sw.start();
    const pid = sw.pid!;
    try {
      expect(origin).toBe(`http://127.0.0.1:${port}`);

      const status = await new Promise<number>((res, rej) =>
        http.get(origin + '/', { agent: false }, (r) => { r.resume(); res(r.statusCode!); }).on('error', rej));
      expect(status).toBe(403);

      // Static files need the token too. (The websocket upgrade is accepted without it: the reh-web server checks the token
      // in the first protocol message instead, so there is no HTTP-level refusal to assert there.)
      const { commit } = JSON.parse(fs.readFileSync(path.join(vendorServer, 'product.json'), 'utf8')) as { commit: string };
      const pre = `${origin}/stable-${commit}/static/out/vs/workbench/contrib/webview/browser/pre/index.html`;
      const preStatus = await new Promise<number>((res, rej) =>
        http.get(pre, { agent: false }, (r) => { r.resume(); res(r.statusCode!); }).on('error', rej));
      expect(preStatus).toBe(403);

      const log = fs.readFileSync(logFile, 'utf8');
      expect(log).toContain('tkn=***');
      expect(log).not.toContain(token);
      expect(log).not.toContain('No CLI argument provided'); // the --reconnection-grace-time flag was accepted
    } finally {
      const tree = descendants(await listProcesses(env), pid);
      await sw.stop();
      for (const p of [pid, ...tree]) expect(() => process.kill(p, 0), `pid ${p} still alive`).toThrow();
    }
    await sw.stop(); // second stop resolves
  }, 180_000);
});
