import { app, BaseWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, WebContentsView } from 'electron';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { isUuid } from '../shared/protocol.js';
import type { RunningSession } from '../shared/types.js';
import { toThemePref } from '../shared/theme.js';
import { writeFileAtomic } from './atomicWrite.js';
import { buildCleanEnv, dropServerVars } from './cleanEnv.js';
import { writeMachineSettings } from './embeddedSetup.js';
import { prepareExtensionsDir } from './extensionsDir.js';
import { HelperServer } from './helperServer.js';
import { Hub } from './hub.js';
import { allowedFolder, attachCandidates, resolveAttach } from './ipcInput.js';
import { claudeDir, hubDataDir } from './paths.js';
import { descendants, listProcesses, memoLast } from './processTree.js';
import { ServeWeb, pickPort, redactToken } from './serveWeb.js';
import { SessionIndex } from './sessionIndex.js';
import { StateStore } from './state.js';
import { ViewManager } from './views.js';
import { VsCodeCli, findVsCode } from './vscode.js';

const LEFT_WIDTH = 300;

const dataDir = hubDataDir();
const appDir = app.getAppPath();
// Keeps Electron's own profile with the hub data and makes the single-instance lock per data dir (tests use their own).
app.setPath('userData', path.join(dataDir, 'electron'));

const errText = (e: unknown) => redactToken(e instanceof Error ? e.message : String(e));

let window: BaseWindow | undefined;
let left: WebContentsView | undefined;
// A transient notice: progress, errors, hub messages.
let notice = '';
function send(): void {
  if (left && !left.webContents.isDestroyed()) left.webContents.send('hub:status', redactToken(notice));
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
let vsCode: VsCodeCli | null = null; // null when VS Code is not installed: its menu item is left out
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
  if (!hub) throw new Error('MindStack Agent Hub is still starting...');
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
  const candidates = async () => attachCandidates(await index.scanAll(), new Set(state.state.sessions.map((s) => s.sessionId)));
  handle('hub:attachCandidates', [], candidates);
  handle('hub:attach', undefined, async (ids: unknown) => readyHub().attach(resolveAttach(ids, await candidates())));
  handle('hub:contextMenu', undefined, (id: unknown) => {
    if (!isUuid(id)) return;
    const h = readyHub();
    const s = state.state.sessions.find((x) => x.sessionId === id);
    if (!s) return;
    const act = (fn: () => Promise<unknown>) => () => { fn().catch((err) => status(errText(err))); };
    Menu.buildFromTemplate([
      { label: s.archived ? 'Unarchive' : 'Archive', click: act(() => h.setArchived(id, !s.archived)) },
      // Only while the chat runs in the hub editor; stopping keeps it in the list.
      ...(h.isLive(id) ? [{ label: 'Stop', click: act(() => h.close(id)) }] : []),
      { label: 'Detach', click: act(() => h.detach(id)) },
      ...(vsCode ? [{ label: 'Open in VS Code', click: act(() => h.openInVsCode(id)) }] : []),
      { type: 'separator' },
      { label: 'Copy session ID', click: () => clipboard.writeText(id) },
      { type: 'separator' },
      { label: 'Reload editor', click: act(() => h.reloadEditor()) },
    ]).popup({ window });
  });
  handle('hub:getTheme', 'system', () => toThemePref(state.state.prefs.theme));
  handle('hub:setTheme', 'system', async (v: unknown) => {
    const p = toThemePref(v);
    if (p !== v) throw new Error('Invalid theme');
    nativeTheme.themeSource = p;
    state.setPref('theme', p);
    // The choice is already applied: a failed save must not make the button show the old theme.
    await state.save().catch((err) => status(errText(err)));
    return p;
  });
}

// Window and title-bar colors of the bundled Dark+ / Light+ themes (written by the build).
type WindowColors = { background: string; titleBar: string; titleBarFg: string };
function readWindowColors(): { dark: WindowColors; light: WindowColors } {
  try { return JSON.parse(fs.readFileSync(path.join(appDir, 'dist', 'theme.json'), 'utf8')); } catch (e) {
    console.warn('theme.json unreadable, using fallback window colors:', errText(e));
    return {
      dark: { background: '#1e1e1e', titleBar: '#3c3c3c', titleBarFg: '#cccccc' },
      light: { background: '#ffffff', titleBar: '#dddddd', titleBarFg: '#333333' },
    };
  }
}

function createWindow(): void {
  const colors = readWindowColors();
  const background = () => (nativeTheme.shouldUseDarkColors ? colors.dark : colors.light).background;
  const win = new BaseWindow({ width: 1400, height: 900, title: 'MindStack Agent Hub', backgroundColor: background() });
  nativeTheme.on('updated', () => { if (!win.isDestroyed()) win.setBackgroundColor(background()); });
  const view = new WebContentsView({
    webPreferences: { preload: path.join(appDir, 'dist', 'preload-left.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  const wc = view.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('did-finish-load', send);
  win.contentView.addChildView(view);
  // The engraved logo where the editor goes, until the first chat reveals the editor on top of it (added later, so stacked above).
  const backdrop = new WebContentsView({ webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  backdrop.setBackgroundColor('#00000000'); // the window's own background shows until the page paints
  backdrop.webContents.on('will-navigate', (e) => e.preventDefault());
  backdrop.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.contentView.addChildView(backdrop);
  const layout = () => {
    const { width, height } = win.getContentBounds();
    view.setBounds({ x: 0, y: 0, width: LEFT_WIDTH, height });
    backdrop.setBounds({ x: LEFT_WIDTH, y: 0, width: Math.max(0, width - LEFT_WIDTH), height });
  };
  layout();
  // Not 'resize': the menu bar takes its 26px a moment after creation and the window's outer size does not change then.
  win.contentView.on('bounds-changed', layout);
  // Closing goes through before-quit so the busy-chat warning always applies.
  win.on('close', (e) => { if (!shutdownDone) { e.preventDefault(); app.quit(); } });
  win.on('focus', () => { hub?.onWindowFocus().catch((err) => console.error('focus update failed:', errText(err))); });
  window = win;
  left = view;
  void wc.loadFile(path.join(appDir, 'dist', 'renderer', 'left.html'));
  void backdrop.webContents.loadFile(path.join(appDir, 'dist', 'renderer', 'backdrop.html'));
}

async function start(): Promise<void> {
  state = await StateStore.load(path.join(dataDir, 'state.json'));
  nativeTheme.themeSource = toThemePref(state.state.prefs.theme);
  registerIpc();
  createWindow();

  const vendorDir = path.join(appDir, 'vendor');
  const serverDir = path.join(vendorDir, 'server');
  if (!fs.existsSync(path.join(serverDir, 'node.exe'))) throw new Error(`The editor server is missing (${serverDir}). Run "npm run vendor".`);
  const env = buildCleanEnv();
  const install = findVsCode();
  const code = install && new VsCodeCli(install, env);
  vsCode = code;
  const helper = await helperServer.start();
  if (quitting) return; // shutdown awaits this function, then stops what was started
  const port = await pickPort(state.state.port);
  state.setPort(port);
  await state.save();
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dataDir, 'token');
  await writeFileAtomic(tokenFile, token);

  const serverDataDir = path.join(dataDir, 'server');
  const extensionsDir = await prepareExtensionsDir(vendorDir, dataDir);
  if (quitting) return;
  const logFile = path.join(dataDir, 'serve.log');
  // The extension host inherits the server's environment: that is how the bridge learns where the hub listens (no file).
  // AGENT_HUB_NO_FOLDER: the empty folder the patched extension gives chats the hub did not place; the bridge refuses to run without it.
  const noFolder = path.join(dataDir, 'no-folder');
  fs.mkdirSync(noFolder, { recursive: true });
  const serverEnv = { ...dropServerVars(env), AGENT_HUB_HELPER_PORT: String(helper.port), AGENT_HUB_HELPER_TOKEN: helper.token, AGENT_HUB_NO_FOLDER: noFolder };
  const sw = new ServeWeb({ serverDir, env: serverEnv, port, tokenFile, dataDir: serverDataDir, extensionsDir, logFile });
  serveWeb = sw;
  const onProgress = (line: string) => status(line);
  sw.on('progress', onProgress);
  status('Starting the editor server...');
  let origin: string;
  try { ({ origin } = await sw.start()); } catch (e) { throw new Error(`${errText(e)} (log: ${logFile})`); } finally { sw.off('progress', onProgress); }
  if (quitting) return;
  sw.on('exit', (code) => { if (!quitting) status(`The editor server stopped (exit ${code}). Restart MindStack Agent Hub.`); });

  await writeMachineSettings(serverDataDir);
  if (quitting) return;

  const vm = new ViewManager({ window: window!, origin, serverDir, token, left: LEFT_WIDTH, beforeLoad: () => helperServer.arm() });
  views = vm;

  // listProcesses spawns PowerShell (~1.3 s). Callers only ask about the registry's chats, and whether a running chat is
  // the hub's does not change: list again only when that set changes.
  const listHubPids = memoLast(() => listProcesses(env).then((procs) => (sw.pid === undefined ? new Set<number>() : descendants(procs, sw.pid))));
  const hubPids = (running: RunningSession[]) => listHubPids(running.map((r) => `${r.pid}:${r.sessionId}`).sort().join());

  const h = new Hub({
    state, index, helpers: helperServer, views: vm, hubPids,
    openFolder: code && ((f) => code.openFolder(f)),
    openFile: code && ((f, file, line) => code.openFileAt(f, file, line)),
    ui: { notify: (msg) => status(msg), clear: (msg) => { if (notice === msg) status(''); }, confirm },
    now: Date.now, embeddedHelperTimeoutMs: 45_000, focused: () => !!window && !window.isDestroyed() && window.isFocused(),
  });
  const refresh = () => h.refresh().catch((e) => { console.error('refresh failed:', errText(e)); status(errText(e)); });
  h.on('changed', () => { if (left && !left.webContents.isDestroyed()) left.webContents.send('hub:changed'); });
  // A hello that replaces an earlier one means the editor's extension host restarted: put the chat on screen again.
  helperServer.on('hello', (_c, replaced: boolean) => { if (replaced) h.reopenShowing().catch((e) => status(errText(e))); });
  helperServer.on('strayPanel', () => h.strayPanel());
  helperServer.on('openFile', (f: string, p: string, l: number | undefined) => void h.openFile(f, p, l));
  hub = h;
  h.emit('changed'); // the panel asked before the hub existed: list the saved chats now, not after the first refresh
  // Before any refresh: restore() snapshots which chats were open before a capture can overwrite that.
  h.restore().catch((e) => status(errText(e)));
  unwatch = index.watch(refresh);
  vm.show(); // boot the editor now, still hidden, so the first chat click does not wait for it
  await refresh();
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
    // Cleanup (process listing, taskkill of the server tree) takes ~2 s: don't leave a frozen-looking window up meanwhile.
    const showWindow = (on: boolean) => { if (window && !window.isDestroyed()) on ? window.show() : window.hide(); };
    showWindow(false);
    shutdown = (async () => {
      let ask = '';
      let busy: string[] = [];
      try {
        busy = hub ? await hub.busySessions() : [];
        const n = busy.length;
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
      // Before the editor tree dies: keep which chats were open for the next start, and flag the ones cut off mid-work.
      try { await hub?.freeze(busy); } catch (err) { console.error('saving the chat states failed:', errText(err)); }
      // Let an in-flight startup notice `quitting` (bounded: the server start can take a while), then clean up what it started.
      await Promise.race([startup.catch(() => undefined), new Promise((r) => setTimeout(r, 15_000))]);
      unwatch?.();
      try { views?.destroy(); } catch (err) { console.error('view destroy failed:', errText(err)); }
      // Never block quit on cleanup: taskkill can report a descendant exiting mid-kill even though the tree is dead.
      try { await serveWeb?.stop(); } catch (err) { console.error('editor server stop failed:', errText(err)); }
      try { await helperServer.stop(); } catch (err) { console.error('helper server stop failed:', errText(err)); }
      shutdownDone = true;
      app.quit();
    })();
  });
  startup = app.whenReady().then(start);
  startup.catch((e) => {
    if (quitting) return;
    console.error('startup failed:', errText(e));
    dialog.showErrorBox('MindStack Agent Hub could not start', errText(e));
    app.quit();
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else init();
