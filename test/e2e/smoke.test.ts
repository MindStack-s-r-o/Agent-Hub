import { _electron as electron, type ElectronApplication } from 'playwright-core';
import electronPath from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { panelBounds } from '../../src/main/layout.js';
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
    // HUB_EXE: the packaged app (release/win-unpacked), so the release workflow tests the files that ship.
    const exe = process.env.HUB_EXE;
    app = await electron.launch({ executablePath: exe ?? (electronPath as unknown as string), args: exe ? [] : ['.'], cwd: root, env: { ...env, HUB_DATA_DIR: dataDir } as Record<string, string> });
    // Playwright's own handle is a launcher process; the app's pid is the parent of its children.
    mainPid = await app.evaluate(() => process.pid);

    const panel = (js: string) => app!.evaluate(({ webContents }, code) => {
      const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith('left.html'));
      return wc ? wc.executeJavaScript(code) : undefined;
    }, js);

    await until('sidebar rows', 180_000, async () => /New Session[\s\S]*Attach Existing Chats/.test(String(await panel('document.body.innerText'))));

    const servers = await until('vendored node.exe server child', 180_000, async () => {
      const procs = await listProcesses();
      const found = procs.filter((p) => p.name.toLowerCase() === 'node.exe' && p.ppid === mainPid);
      return found.length ? found : false;
    });
    expect(servers).toHaveLength(1);
    await until('startup finished', 180_000, () => app!.evaluate(() => (globalThis as { agentHubReady?: boolean }).agentHubReady === true));
    expect((await panel('window.hub.snapshot()')).items).toEqual([]); // the real Hub answers now
    expect(await panel("document.querySelector('#performance')?.open")).toBe(false);
    await panel("document.querySelector('#performance summary').click()");
    const readings = await until('live CPU and RAM readings', 10_000, async () => {
      const values = await panel("['cpu-value', 'ram-value'].map((id) => document.getElementById(id).textContent)") as [string, string];
      return values[0].endsWith('%') && values;
    });
    expect(Number.parseInt(readings[0], 10)).toBeGreaterThanOrEqual(0);
    expect(Number.parseInt(readings[0], 10)).toBeLessThanOrEqual(100);
    expect(readings[1]).toMatch(/^\d+\.\d+ \/ \d+\.\d+ GiB$/);
    const windowsReadings = await until('GPU, VRAM and network readings', 12_000, async () => {
      const values = await panel("['gpu-value', 'vram-value', 'download-value', 'upload-value'].map((id) => document.getElementById(id)?.textContent)") as (string | null)[];
      return values.every((value) => value && value !== 'Sampling…') && values;
    });
    expect(windowsReadings[0]).toMatch(/^(\d+%|Unavailable)$/);
    expect(windowsReadings[1]).toMatch(/^(\d+\.\d (\/ \d+\.\d GiB|GiB used)|Unavailable)$/);
    expect(await panel("document.querySelector('#vram-meter').hidden")).toBe(!windowsReadings[1]?.includes('/'));
    for (const rate of windowsReadings.slice(2)) expect(rate).toMatch(/^(\d+(\.\d+)? (B|KiB|MiB)\/s|Unavailable)$/);
    expect(await panel("document.querySelector('#tree').getBoundingClientRect().bottom <= document.querySelector('#performance').getBoundingClientRect().top")).toBe(true);
    await panel("document.querySelector('#performance summary').click()");
    expect(await panel("document.querySelector('#performance').open")).toBe(false);
    // The hub draws its own menu bar: no application menu.
    expect(await app.evaluate(({ Menu }) => Menu.getApplicationMenu())).toBeNull();
    // The chrome view covers the window; the editor view is the rounded panel (zoom 0 = factor 1). Both settle after creation without a 'resize'.
    const frame = await app.evaluate(({ BaseWindow }) => {
      const w = BaseWindow.getAllWindows()[0];
      const view = (pick: (url: string) => boolean) => w.contentView.children.map((v) => ({ url: (v as unknown as { webContents: { getURL(): string } }).webContents.getURL(), bounds: v.getBounds() })).find((v) => pick(v.url))?.bounds;
      const c = w.getContentBounds();
      return { content: { x: 0, y: 0, width: c.width, height: c.height }, chrome: view((u) => u.endsWith('left.html')), editor: view((u) => !u.endsWith('left.html') && !u.endsWith('overlay.html')) };
    });
    expect(frame.chrome).toEqual(frame.content);
    expect(frame.editor).toEqual(panelBounds(frame.content, 1));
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
