import { app, BaseWindow, clipboard, dialog, ipcMain, Menu, shell, WebContentsView } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isUuid } from '../shared/protocol.js';
import { writeFileAtomic } from './atomicWrite.js';
import { buildCleanEnv } from './cleanEnv.js';
import { writeMachineSettings } from './embeddedSetup.js';
import { ensurePatchedClaude } from './extensionManager.js';
import { HelperServer } from './helperServer.js';
import { Hub } from './hub.js';
import { allowedFolder, resolveAttach } from './ipcInput.js';
import { claudeDir, hubDataDir } from './paths.js';
import { descendants, listProcesses } from './processTree.js';
import { ServeWeb, pickPort, redactToken } from './serveWeb.js';
import { ServerCli } from './serverCli.js';
import { SessionIndex } from './sessionIndex.js';
import { StateStore } from './state.js';
import { ViewManager } from './views.js';
import { VsCodeCli, locateVsCode } from './vscode.js';

const LEFT_WIDTH = 300;
const HELPER_ID = 'mindstack.agent-hub-helper';
const LICENSE_URL = 'https://aka.ms/vscode-server-license';

const dataDir = hubDataDir();
const appDir = app.getAppPath();
// Keeps Electron's own profile with the hub data and makes the single-instance lock per data dir (tests use their own).
app.setPath('userData', path.join(dataDir, 'electron'));

const errText = (e: unknown) => redactToken(e instanceof Error ? e.message : String(e));

let window: BaseWindow | undefined;
let left: WebContentsView | undefined;
// A transient notice (progress, errors, hub messages) is shown in front of the persistent banner (patch notes).
let notice = '';
let banner = '';
function render(): string { return [notice, banner].filter(Boolean).join(' · '); }
function send(): void {
  if (left && !left.webContents.isDestroyed()) left.webContents.send('hub:status', redactToken(render()));
}
function status(text: string): void { notice = text; send(); }

let state: StateStore; // loaded in start(), before any handler can run
const index = new SessionIndex(claudeDir());
const helperServer = new HelperServer();
let serveWeb: ServeWeb | undefined;
let hub: Hub | undefined;
let views: ViewManager | undefined;
let unwatch: (() => void) | undefined;
let shutdown: Promise<void> | undefined;
let shutdownDone = false;
let quitting = false;
let startup: Promise<unknown> = Promise.resolve();
let browsed: string | null = null; // last folder picked with Browse: the only free-form folder hub:new accepts

const confirm = async (message: string, buttons: string[]): Promise<number> => {
  const opts = { type: 'question' as const, message, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true };
  const r = window && !window.isDestroyed() ? await dialog.showMessageBox(window, opts) : await dialog.showMessageBox(opts);
  return r.response;
};

// Every handler answers only the left panel, never throws into the renderer, and reports failures in the status bar.
function handle<T>(channel: string, fallback: T, fn: (...args: any[]) => T | Promise<T>): void {
  ipcMain.handle(channel, async (e, ...args) => {
    if (e.sender !== left?.webContents) throw new Error('Forbidden');
    try { return await fn(...args); } catch (err) {
      console.error(channel, errText(err));
      status(errText(err));
      return fallback;
    }
  });
}

const readyHub = () => {
  if (!hub) throw new Error('Agent Hub is still starting...');
  return hub;
};

function registerIpc(): void {
  handle('hub:list', [], () => hub?.list() ?? []);
  handle('hub:select', undefined, (id: unknown) => readyHub().selectSession(String(id)));
  handle('hub:new', undefined, async (folder: unknown) => {
    const f = allowedFolder(folder, await index.recentWorkspaces(), browsed);
    if (!fs.statSync(f, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Folder not found: ${f}`);
    await readyHub().newSession(f);
  });
  handle('hub:workspaces', [], () => index.recentWorkspaces());
  handle('hub:browseFolder', null, async () => {
    const r = await dialog.showOpenDialog(window!, { properties: ['openDirectory'] });
    browsed = r.canceled ? null : r.filePaths[0] ?? null;
    return browsed;
  });
  const attachCandidates = async () => {
    const mine = new Set(state.state.sessions.map((s) => s.sessionId));
    return (await index.scanAll()).filter((m) => m.cwd && !mine.has(m.sessionId));
  };
  handle('hub:attachCandidates', [], attachCandidates);
  handle('hub:attach', undefined, async (ids: unknown) => readyHub().attach(resolveAttach(ids, await attachCandidates())));
  handle('hub:contextMenu', undefined, (id: unknown) => {
    if (!isUuid(id)) return;
    const h = readyHub();
    const s = state.state.sessions.find((x) => x.sessionId === id);
    if (!s) return;
    const act = (fn: () => Promise<unknown>) => () => { fn().catch((err) => status(errText(err))); };
    Menu.buildFromTemplate([
      { label: s.archived ? 'Unarchive' : 'Archive', click: act(() => h.setArchived(id, !s.archived)) },
      { label: 'Detach', click: act(() => h.detach(id)) },
      // 'link': the hub already told the user they may need to pick the chat; null: the user declined the install.
      { label: 'Open in VS Code', click: act(() => h.openInVsCode(id)) },
      { type: 'separator' },
      { label: 'Copy session ID', click: () => clipboard.writeText(id) },
    ]).popup({ window });
  });
}

function createWindow(): void {
  const win = new BaseWindow({ width: 1400, height: 900, title: 'Agent Hub', backgroundColor: '#1e1e1e' });
  const view = new WebContentsView({
    webPreferences: { preload: path.join(appDir, 'dist', 'preload-left.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const wc = view.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('did-finish-load', send);
  win.contentView.addChildView(view);
  const layout = () => view.setBounds({ x: 0, y: 0, width: LEFT_WIDTH, height: win.getContentBounds().height });
  layout();
  win.on('resize', layout);
  // Closing goes through before-quit so the busy-chat warning always applies.
  win.on('close', (e) => { if (!shutdownDone) { e.preventDefault(); app.quit(); } });
  window = win;
  left = view;
  void wc.loadFile(path.join(appDir, 'dist', 'renderer', 'left.html'));
}

async function acceptLicense(): Promise<boolean> {
  if (state.state.prefs.licenseAccepted) return true;
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: 'info', title: 'Agent Hub', noLink: true, buttons: ['Accept', 'Decline', 'View licence'], defaultId: 0, cancelId: 1,
      message: 'Agent Hub runs the VS Code Server from your VS Code installation.',
      detail: `By continuing you accept the VS Code Server licence terms:\n${LICENSE_URL}`,
    });
    if (response === 2) { void shell.openExternal(LICENSE_URL); continue; }
    if (response !== 0) return false;
    state.setPref('licenseAccepted', true);
    await state.save();
    return true;
  }
}

async function start(): Promise<void> {
  state = await StateStore.load(path.join(dataDir, 'state.json'));
  registerIpc();
  if (!(await acceptLicense())) return void app.quit();
  createWindow();

  const install = locateVsCode();
  const env = buildCleanEnv();
  await helperServer.start(path.join(dataDir, 'hub.json'));
  if (quitting) return; // shutdown awaits this function, then stops what was started
  const port = await pickPort(state.state.port);
  state.setPort(port);
  await state.save();
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dataDir, 'token');
  await writeFileAtomic(tokenFile, token);

  const serverDataDir = path.join(dataDir, 'server');
  if (quitting) return;
  const logFile = path.join(dataDir, 'serve.log');
  const sw = new ServeWeb({ install, env, port, tokenFile, dataDir: serverDataDir, logFile });
  serveWeb = sw;
  const onProgress = (line: string) => status(line);
  sw.on('progress', onProgress);
  status('Starting the VS Code server (the first run downloads it)...');
  let started: { origin: string; serverDir: string };
  try { started = await sw.start(); } catch (e) { throw new Error(`${errText(e)} (log: ${logFile})`); } finally { sw.off('progress', onProgress); }
  const { origin, serverDir } = started;
  if (quitting) return;
  sw.on('exit', (code) => { if (!quitting) status(`The VS Code server stopped (exit ${code}). Restart Agent Hub.`); });

  await writeMachineSettings(serverDataDir);
  const extensionsDir = path.join(serverDataDir, 'extensions');
  const cli = new ServerCli(serverDir, extensionsDir, env);
  const notes: string[] = [];

  if (quitting) return;
  const vsix = path.join(appDir, 'helper', 'dist', 'agent-hub-helper.vsix');
  try {
    const want = (JSON.parse(fs.readFileSync(path.join(appDir, 'helper', 'package.json'), 'utf8')) as { version: string }).version;
    if (cli.installedVersion(HELPER_ID) !== want) {
      status('Installing the Agent Hub helper...');
      await cli.installExtension(vsix, { force: true });
    }
  } catch (e) { notes.push(`Helper extension not installed: ${errText(e)}. Run "npm run build:helper".`); }

  if (quitting) return;
  status('Checking the Claude extension...');
  const claude = await ensurePatchedClaude(cli, extensionsDir, path.join(dataDir, 'tmp-claude-ext'));
  if (claude.version === null) notes.push('Claude extension is not installed');
  else if (!claude.patched) notes.push(`Claude extension ${claude.version} not patched — dictation and live streaming are off in the hub`);
  if (claude.heldBack) notes.push(`Claude extension ${claude.heldBack} available but can't be patched yet`);
  if (claude.error) notes.push(claude.error);
  if (quitting) return;

  const vm = new ViewManager({
    window: window!, origin, token, left: LEFT_WIDTH,
    // The folder is a validated drive path but may contain '..'.
    // No hub flow follows a switch to reveal the view, so show it as it loads.
    onSwitchFolder: (folder) => { const f = path.win32.normalize(folder); vm.show(f); vm.reveal(f); },
  });
  views = vm;

  // listProcesses spawns PowerShell: share one result for a couple of seconds.
  let pids: { at: number; p: Promise<Set<number>> } | undefined;
  const hubPids = () => {
    if (!pids || Date.now() - pids.at > 2000) {
      const entry = { at: Date.now(), p: listProcesses(env).then((procs) => (sw.pid === undefined ? new Set<number>() : descendants(procs, sw.pid))) };
      entry.p.catch(() => { if (pids === entry) pids = undefined; });
      pids = entry;
    }
    return pids.p;
  };

  const h = new Hub({
    state, index, helpers: helperServer, views: vm, vscode: new VsCodeCli(install, env), hubPids, helperVsix: vsix,
    ui: { notify: (msg) => status(msg), confirm },
    now: Date.now, nativeHelperTimeoutMs: 30_000, embeddedHelperTimeoutMs: 45_000,
  });
  const refresh = () => h.refresh().catch((e) => { console.error('refresh failed:', errText(e)); status(errText(e)); });
  h.on('changed', () => { if (left && !left.webContents.isDestroyed()) left.webContents.send('hub:changed'); });
  hub = h;
  unwatch = index.watch(refresh);
  await refresh();
  banner = notes.join(' · ');
  status('');
  (globalThis as { agentHubReady?: boolean }).agentHubReady = true;
}

function init(): void {
  app.on('second-instance', () => { if (window && !window.isDestroyed()) { if (window.isMinimized()) window.restore(); window.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', (e) => {
    if (shutdownDone) return;
    e.preventDefault();
    if (shutdown) return;
    // Cleanup (process listing, taskkill of the serve-web tree) takes ~2 s: don't leave a frozen-looking window up meanwhile.
    const showWindow = (on: boolean) => { if (window && !window.isDestroyed()) on ? window.show() : window.hide(); };
    showWindow(false);
    shutdown = (async () => {
      let ask = '';
      try {
        const n = hub ? (await hub.busySessions()).length : 0;
        if (n) ask = `${n === 1 ? '1 chat is' : `${n} chats are`} still working. Quit anyway?`;
      } catch (err) {
        console.error('busySessions failed:', errText(err));
        ask = "Couldn't check for running chats. Quit anyway?";
      }
      if (ask) {
        showWindow(true); // the confirm dialog is modal to the window
        if (await confirm(ask, ['Quit', 'Cancel']) !== 0) { shutdown = undefined; return; }
        showWindow(false);
      }
      quitting = true;
      // Let an in-flight startup notice `quitting` (bounded: serve-web start can take minutes), then clean up what it started.
      await Promise.race([startup.catch(() => undefined), new Promise((r) => setTimeout(r, 15_000))]);
      unwatch?.();
      try { views?.destroyAll(); } catch (err) { console.error('destroyAll failed:', errText(err)); }
      // Never block quit on cleanup: taskkill can report a descendant exiting mid-kill even though the tree is dead.
      try { await serveWeb?.stop(); } catch (err) { console.error('serve-web stop failed:', errText(err)); }
      try { await helperServer.stop(); } catch (err) { console.error('helper server stop failed:', errText(err)); }
      shutdownDone = true;
      app.quit();
    })();
  });
  startup = app.whenReady().then(start);
  startup.catch((e) => {
    if (quitting) return;
    console.error('startup failed:', errText(e));
    dialog.showErrorBox('Agent Hub could not start', errText(e));
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else init();
