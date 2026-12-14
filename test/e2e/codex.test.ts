import { _electron as electron, type ElectronApplication } from 'playwright-core';
import electronPath from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { HubListItem, HubSnapshot } from '../../src/shared/types.js';
import { registryHomeRedirects } from './registryHome.js';

const root = path.resolve(import.meta.dirname, '../..');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// A call into the app that never answers (a modal dialog, a hung page) must fail naming its step, not hold the test until its own timeout.
const CALL_MS = 30_000;
const within = <T>(what: string, p: Promise<T>): Promise<T> => Promise.race([p, sleep(CALL_MS).then((): never => { throw new Error(`No answer in ${CALL_MS / 1000} s from: ${what}`); })]);

let lastErr: unknown;
async function until<T>(what: string, ms: number, fn: () => Promise<T | false | undefined | null>): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await within(what, fn()).catch((e) => { lastErr = e; });
    if (v) return v;
    if (Date.now() > end) throw new Error(`Timed out waiting for: ${what} (${String(lastErr)})`);
    await sleep(500);
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FAKE_REQUESTS = 'fake-codex-requests.log';
const vendored = path.join(root, 'vendor', 'extensions');
const helperFolder = fs.existsSync(vendored) ? fs.readdirSync(vendored).find((d) => d.startsWith('mindstack.agent-hub-helper-')) : undefined;
// The registry decides where the hub reads Codex's home: with CODEX_HOME set there, this test would index the developer's own .codex home.
const redirected = process.platform === 'win32' ? registryHomeRedirects() : [];
if (redirected.length) console.warn(`codex e2e skipped: ${redirected.join(', ')} is set in the registry Environment, so the hub would read the real Codex home, not the test's`);

// The real Codex extension needs an account: a fake with the same publisher and name drives the same hooks the patched one calls.
describe.skipIf(process.platform !== 'win32' || !fs.existsSync(path.join(root, 'vendor', 'server', 'node.exe')) || !helperFolder || redirected.length > 0)('codex chat', () => {
  const tmp = path.join(root, '.temp', `agent-hub-codex-e2e-${process.pid}`); // made by the test, so a skipped run leaves nothing
  const dataDir = path.join(tmp, 'data');
  // The hub finds Codex's home through the user's profile (CODEX_HOME comes from the registry, never from this process): the temp profile has its own .codex.
  const profile = path.join(tmp, 'profile');
  const codexHome = path.join(profile, '.codex');
  const workFolder = path.join(tmp, 'work');
  const extensions = path.join(tmp, 'extensions');
  const fakeDir = path.join(extensions, 'openai.chatgpt-0.0.1');
  const control = path.join(fakeDir, 'control');
  const helperLink = path.join(extensions, helperFolder ?? 'none');
  const sessionSeed = '00000000-0000-4000-8000-000000000001'; // a saved Claude chat: only there so the New Session dialog offers the work folder

  let app: ElectronApplication | undefined;
  let mainPid: number | undefined;
  const kill = () => {
    if (app && mainPid) try { execFileSync('taskkill', ['/T', '/F', '/PID', String(mainPid)], { stdio: 'ignore' }); } catch { /* already gone */ }
    app = undefined;
  };
  afterAll(async () => {
    kill();
    await sleep(1000);
    // The helper's folder is a junction to vendor/: take the link away first, and never delete the rest if it stays.
    try { fs.rmdirSync(helperLink); } catch { /* not made, or already gone */ }
    if (!fs.existsSync(helperLink)) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });

  const launch = async () => {
    const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
    app = await electron.launch({
      executablePath: electronPath as unknown as string, args: ['.'], cwd: root,
      env: { ...env, HUB_DATA_DIR: dataDir, USERPROFILE: profile, AGENT_HUB_E2E_EXTENSIONS: extensions } as Record<string, string>,
    });
    mainPid = await within('the main process id', app.evaluate(() => process.pid));
    // Stopping a working chat asks through a native modal that nobody answers here: answer Stop (button 0) and keep what was asked.
    await within('the dialog stub', app.evaluate(({ dialog }) => {
      const g = globalThis as { e2eAsked?: string[] };
      g.e2eAsked = [];
      dialog.showMessageBox = (async (...a: unknown[]) => { g.e2eAsked!.push(String((a.at(-1) as { message?: string }).message)); return { response: 0, checkboxChecked: false }; }) as typeof dialog.showMessageBox;
    }));
    await until('startup finished', 180_000, () => app!.evaluate(() => (globalThis as { agentHubReady?: boolean }).agentHubReady === true));
  };
  const quit = async () => {
    const exited = new Promise<void>((r) => app!.process().once('exit', () => r()));
    await within('app.quit()', app!.evaluate(({ app: a }) => a.quit()));
    await Promise.race([exited, sleep(60_000).then(() => { throw new Error('app did not exit'); })]);
    app = undefined;
  };
  const view = (page: string, js: string) => within(`${page}: ${js.slice(0, 60)}`, app!.evaluate(({ webContents }, [p, code]) => {
    const wc = webContents.getAllWebContents().find((w) => w.getURL().endsWith(p));
    return wc ? wc.executeJavaScript(code) : undefined;
  }, [page, js]));
  const snapshot = (): Promise<HubSnapshot> => view('left.html', 'window.hub.snapshot()');
  const codexItem = async (): Promise<HubListItem | undefined> => (await snapshot()).items.find((i) => i.agent === 'codex' && i.sessionId !== null);
  const codexWhen = (what: string, ms: number, ok: (i: HubListItem) => boolean) => until(what, ms, async () => { const i = await codexItem(); return i && ok(i) ? i : false; });
  const files = (dir: string): string[] => fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort();
  const requests = () => fs.readFileSync(path.join(codexHome, FAKE_REQUESTS), 'utf8').split('\n').filter(Boolean);

  it('starts a Codex chat, binds it, shows Working then Idle, stops it, and restores it after a restart', async () => {
    fs.mkdirSync(path.join(profile, '.claude'), { recursive: true });
    fs.mkdirSync(codexHome, { recursive: true });
    fs.mkdirSync(workFolder, { recursive: true });
    fs.mkdirSync(dataDir, { recursive: true });
    fs.mkdirSync(control, { recursive: true });
    fs.cpSync(path.join(root, 'test', 'fixtures', 'fake-codex'), fakeDir, { recursive: true });
    fs.writeFileSync(path.join(fakeDir, 'e2e.json'), JSON.stringify({ home: codexHome, control }));
    fs.symlinkSync(path.join(vendored, helperFolder!), helperLink, 'junction');
    const session = { sessionId: sessionSeed, cwd: workFolder, addedAt: new Date().toISOString(), archived: false, origin: 'attached', agent: 'claude' };
    fs.writeFileSync(path.join(dataDir, 'state.json'), JSON.stringify({ port: null, sessions: [session], prefs: { licenseAccepted: true } }));
    const homeBefore = files(codexHome);

    await launch();
    // The New Session dialog (the overlay view): the work folder, then the Codex card, which is enabled once the helper reports Codex ready.
    await view('left.html', "window.hub.act('new', {})");
    const picked = await until('the Codex card in the New Session dialog', 120_000, () => view('overlay.html', `(() => {
      const row = [...document.querySelectorAll('.it[title]')].find((r) => r.title.toLowerCase() === ${JSON.stringify(workFolder.toLowerCase())});
      const card = [...document.querySelectorAll('.card')].find((c) => c.querySelector('.nm')?.textContent === 'Codex');
      if (!row || !card || card.getAttribute('aria-disabled') === 'true') return false;
      row.click();
      card.click();
      document.getElementById('ns-start').click();
      return true;
    })()`));
    expect(picked).toBe(true);

    // The fake starts the conversation after its delay; the hub binds the chat to the pending row by the id the helper reports.
    const working = await codexWhen('the Codex chat bound and Working', 120_000, (i) => i.state === 'working');
    expect(working.sessionId).toMatch(UUID);
    expect(working.cwd.toLowerCase()).toBe(workFolder.toLowerCase());
    expect(working.live).toBe(true);
    const id = working.sessionId!;
    expect((await snapshot()).items.filter((i) => i.pendingId !== null)).toEqual([]);

    fs.writeFileSync(path.join(control, 'idle'), '');
    const idle = await codexWhen('the Codex chat Idle', 60_000, (i) => i.state === 'idle');
    expect(idle).toMatchObject({ sessionId: id, live: true });

    // A second turn, so Stop has one to interrupt.
    fs.writeFileSync(path.join(control, 'busy'), '');
    await codexWhen('the Codex chat Working again', 60_000, (i) => i.state === 'working');
    await view('left.html', `window.hub.act('stop', { sessionId: ${JSON.stringify(id)} })`);
    expect(await app!.evaluate(() => (globalThis as { e2eAsked?: string[] }).e2eAsked)).toEqual(['This chat is still working. Stopping it ends what it is doing.']);
    const stopped = await codexWhen('the Codex chat stopped', 60_000, (i) => i.state === 'stopped');
    expect(stopped).toMatchObject({ sessionId: id, live: false });
    expect(requests()).toEqual(expect.arrayContaining(['turn/interrupt', 'thread/unsubscribe']));

    // Selecting a stopped chat opens it again; it is still open when the hub quits.
    expect(await view('left.html', `window.hub.select(${JSON.stringify(id)})`)).toBe('opened');
    await codexWhen('the Codex chat open again', 60_000, (i) => i.live && i.state === 'idle');
    await quit();

    await launch();
    const restored = await codexWhen('the Codex chat restored', 120_000, (i) => i.live && i.state === 'idle');
    expect(restored.sessionId).toBe(id);
    expect((await snapshot()).items.filter((i) => i.agent === 'codex')).toHaveLength(1);
    await quit();

    // The hub only reads Codex's home: what is new there is the fake's request log.
    expect(files(codexHome)).toEqual([...homeBefore, FAKE_REQUESTS].sort());
  }, 1_200_000); // more than the sum of the waits above (about 1020 s), so a slow run names the step it waited for
});
