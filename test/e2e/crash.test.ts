import { _electron as electron, type ElectronApplication } from 'playwright-core';
import electronPath from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { descendants, listProcesses, type Proc } from '../../src/main/processTree.js';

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

// A hub that dies without its quit path (crash, Task Manager) must not leave its editor server or any chat running.
// Not on CI: it needs a recent workspace in ~/.claude/projects and a claude.exe start, which a fresh runner does not have.
describe.skipIf(process.platform !== 'win32' || !fs.existsSync(path.join(root, 'vendor', 'server', 'node.exe')) || !!process.env.CI)('app crash', () => {
  fs.mkdirSync(path.join(root, '.temp'), { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(root, '.temp', 'agent-hub-crash-'));
  let app: ElectronApplication | undefined;
  let tree: Proc[] = [];
  afterAll(async () => {
    // A failed run must not leave anything behind: kill every survivor of the recorded tree (same pid and name only).
    const alive = await listProcesses().catch(() => [] as Proc[]);
    for (const p of alive) {
      if (tree.some((t) => t.pid === p.pid && t.name === p.name)) try { execFileSync('taskkill', ['/T', '/F', '/PID', String(p.pid)], { stdio: 'ignore' }); } catch { /* gone */ }
    }
    await sleep(1000);
    // The killed hub's other Electron children can hold files here a little longer (EPERM/EBUSY): retry rather than fail.
    fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });

  it('kills the editor server and its chats when the hub is force-killed', async () => {
    fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({ port: null, sessions: [], prefs: { licenseAccepted: true } }));
    const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
    app = await electron.launch({ executablePath: electronPath as unknown as string, args: ['.'], cwd: root, env: { ...env, HUB_DATA_DIR: dataDir } as Record<string, string> });
    const mainPid = await app.evaluate(() => process.pid);
    const panel = (js: string) => app!.evaluate(({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('left.html'));
      return wc ? wc.executeJavaScript(code) : undefined;
    }, js);
    await until('startup finished', 180_000, () => app!.evaluate(() => (globalThis as { agentHubReady?: boolean }).agentHubReady === true));

    // Open a chat in a folder the hub accepts: the New Session dialog (drawn in the overlay view) lists the recent workspaces.
    const overlay = (js: string) => app!.evaluate(({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('overlay.html'));
      return wc ? wc.executeJavaScript(code) : undefined;
    }, js);
    await panel("window.hub.act('new', {})");
    // Prefer this repo's own folder; the Browse row has no title, so `.it[title]` is only the folder rows.
    const picked = await until('a recent workspace', 30_000, () => overlay(`(() => {
      const rows = [...document.querySelectorAll('.it[title]')];
      const row = rows.find((r) => r.title.toLowerCase() === ${JSON.stringify(root.toLowerCase())}) ?? rows[0];
      if (!row) return false;
      row.click(); // selects the workspace; Claude Code is the agent selected by default
      document.getElementById('ns-start').click();
      return true;
    })()`));
    expect(picked).toBe(true);
    tree = await until('claude.exe under the hub', 180_000, async () => {
      const procs = await listProcesses();
      const mine = descendants(procs, mainPid);
      const t = procs.filter((p) => mine.has(p.pid));
      return t.some((p) => p.name.toLowerCase() === 'claude.exe') ? t : false;
    });
    const watched = tree.filter((p) => /^(node|claude)\.exe$/i.test(p.name));
    console.log('[crash] hub tree before the kill:', watched.map((p) => `${p.name}:${p.pid}<${p.ppid}`).join(' '));

    // The crash: only the Electron main process, no /T, no quit path.
    execFileSync('taskkill', ['/F', '/PID', String(mainPid)], { stdio: 'ignore' });
    app = undefined;

    // Wait for the tree to die rather than a fixed time: a loaded machine can take a few seconds to tear it down.
    const t0 = Date.now();
    let left = watched;
    while (left.length && Date.now() - t0 < 30_000) {
      await sleep(1000);
      const alive = await listProcesses();
      left = watched.filter((t) => alive.some((p) => p.pid === t.pid && p.name === t.name));
    }
    console.log(`[crash] survivors after ${Date.now() - t0} ms:`, left.map((p) => `${p.name}:${p.pid}`).join(' ') || 'none');
    expect(left).toEqual([]);
  }, 400_000);
});
