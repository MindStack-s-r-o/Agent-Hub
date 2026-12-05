import { _electron as electron, type ElectronApplication } from 'playwright-core';
import electronPath from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { listProcesses } from '../../src/main/processTree.js';

const root = path.resolve(import.meta.dirname, '../..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let lastErr: unknown;
async function until<T>(what: string, ms: number, fn: () => Promise<T | false | undefined | null>): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn().catch((e) => { lastErr = e; });
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what} (${String(lastErr)})`);
    await sleep(500);
  }
}

describe.skipIf(process.platform !== 'win32' || !fs.existsSync(path.join(root, 'vendor', 'server', 'node.exe')))('app smoke', () => {
  // Under the repo's .temp (gitignored), never the real %APPDATA%\Agent Hub.
  fs.mkdirSync(path.join(root, '.temp'), { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(root, '.temp', 'agent-hub-e2e-'));
  let app: ElectronApplication | undefined;
  let mainPid: number | undefined;
  afterAll(async () => {
    // A failed run must not leave Electron or its server behind.
    if (app && mainPid) try { execFileSync('taskkill', ['/T', '/F', '/PID', String(mainPid)], { stdio: 'ignore' }); } catch { /* already gone */ }
    await sleep(1000);
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('starts the vendored server, shows the left panel and cleans up on quit', async () => {
    fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({ port: null, sessions: [], prefs: {} }));
    // This shell may have ELECTRON_RUN_AS_NODE set, which would make Electron run as plain node.
    const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
    app = await electron.launch({ executablePath: electronPath as unknown as string, args: ['.'], cwd: root, env: { ...env, HUB_DATA_DIR: dataDir } as Record<string, string> });
    // Playwright's own handle is a launcher process; the app's pid is the parent of its children.
    mainPid = await app.evaluate(() => process.pid);

    const panel = (js: string) => app!.evaluate(({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('left.html'));
      return wc ? wc.executeJavaScript(code) : undefined;
    }, js);

    await until('left panel buttons', 180_000, async () => /New session[\s\S]*Attach/.test(String(await panel('document.body.innerText'))));

    const servers = await until('vendored node.exe server child', 180_000, async () => {
      const procs = await listProcesses();
      const found = procs.filter((p) => p.name.toLowerCase() === 'node.exe' && p.ppid === mainPid);
      return found.length ? found : false;
    });
    expect(servers).toHaveLength(1);
    await until('startup finished', 180_000, () => app!.evaluate(() => (globalThis as { agentHubReady?: boolean }).agentHubReady === true));
    expect(await panel('window.hub.list()')).toEqual([]); // the real Hub answers now
    expect(fs.existsSync(path.join(dataDir, 'hub.json'))).toBe(false); // the helper gets port and token from the server env

    const exited = new Promise<void>((r) => app!.process().once('exit', () => r()));
    await app.evaluate(({ app: a }) => a.quit());
    await Promise.race([exited, sleep(60_000).then(() => { throw new Error('app did not exit'); })]);
    app = undefined;

    const left = (await listProcesses()).filter((p) => servers.some((t) => t.pid === p.pid));
    expect(left).toEqual([]);
    expect(fs.existsSync(path.join(dataDir, 'hub.json'))).toBe(false);
  }, 400_000);
});
