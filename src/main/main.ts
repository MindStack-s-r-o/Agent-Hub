import { app, BaseWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, session, WebContentsView, type Event as ElectronEvent, type Input, type WebContents } from 'electron';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { cpus, freemem, totalmem } from 'node:os';
import path from 'node:path';
import { titleBarColors } from '../../scripts/theme.mjs';
import { counts, type Filter } from '../shared/listModel.js';
import { toBarBoxes, type BarName } from '../shared/overlay.js';
import type { PerformanceSample, WindowsPerformanceSample } from '../shared/performance.js';
import { archivedMenu, filterMenu, folderMenu, menuBar, moreMenu, pendingMenu, sessionMenu, sidebarMenu, type ActionId, type MenuCtx, type MenuEntry } from '../shared/menus.js';
import updaterPkg from 'electron-updater';
import { folderKey } from '../shared/paths.js';
import { isUuid } from '../shared/protocol.js';
import { AGENTS, startableAgent, type AgentId } from '../shared/agents.js';
import type { AgentStatus, LiveThread } from '../shared/protocol.js';
import { toThemePref, type ThemePref } from '../shared/theme.js';
import type { AttachList, HubSession, HubSnapshot, MessageLevel, MessageView, OpenOutcome, RunningSession } from '../shared/types.js';
import type { MenuRequest, UiEvent } from '../preload/left.js';
import { writeFileAtomic } from './atomicWrite.js';
import { readWindowsPerformance } from './windowsPerformance.js';
import { buildCleanEnv, dropServerVars } from './cleanEnv.js';
import { CodexIndex } from './codexIndex.js';
import { writeMachineSettings } from './embeddedSetup.js';
import { onNewVendorStamp, removeExtensionCopies } from './extensionsDir.js';
import { HelperServer } from './helperServer.js';
import { Hub, listItem, pendingItem, stillRunning } from './hub.js';
import type { PendingChat } from './newChatCapture.js';
import { allowedFolder, attachList, resolveAttach } from './ipcInput.js';
import { SIDEBAR, TOP, clampZoom, sideWidth, zoomFactor, type Rect } from './layout.js';
import { Messages, type MessageAction } from './messages.js';
import { OverlayManager, type OverlayView } from './overlay.js';
import { claudeDir, codexHome, hubDataDir } from './paths.js';
import { chatBoundary, codexHolderFinder, descendants, listProcesses, memoLast } from './processTree.js';
import { codexLockState } from './codexLock.js';
import { ServeWeb, pickPort, redactToken } from './serveWeb.js';
import { createSessions } from './sessions.js';
import { SessionIndex } from './sessionIndex.js';
import { hubShortcut } from './shortcuts.js';
import { StateStore } from './state.js';
import { Updater, fileLogger, type UpdaterBackend } from './updater.js';
import { PARTITION, ViewManager } from './views.js';
import { VsCodeCli, findVsCode } from './vscode.js';
import { vscodeTitleReader } from './vscodeTitles.js';

const dataDir = hubDataDir();
const appDir = app.getAppPath();
// Keeps Electron's own profile with the hub data and makes the single-instance lock per data dir (tests use their own).
app.setPath('userData', path.join(dataDir, 'electron'));

const errText = (e: unknown) => redactToken(e instanceof Error ? e.message : String(e));

let window: BaseWindow | undefined;
let chrome: WebContentsView | undefined; // the sidebar and top bar, full-window; the editor panel sits on top of its middle
let overlayView: WebContentsView | undefined;
let overlay: OverlayManager | undefined;
const messages = new Messages();
const fail = (e: unknown) => messages.show('error', errText(e));
let progress: string | null = null; // the editor start's latest line, kept for a chrome page that loads late
let zoomLevel = 0;

const alive = (v: WebContentsView | undefined): v is WebContentsView => !!v && !v.webContents.isDestroyed();
function toChrome(channel: string, ...args: unknown[]): void { if (alive(chrome)) chrome.webContents.send(channel, ...args); }
const changed = () => toChrome('hub:changed');
function setProgress(text: string | null): void { progress = text === null ? null : redactToken(text); toChrome('hub:progress', progress); }

let state: StateStore; // loaded in start(), before any handler can run
const claudeIndex = new SessionIndex(claudeDir(), undefined, vscodeTitleReader(path.join(process.env.APPDATA ?? '', 'Code', 'User', 'globalStorage', 'agent-host.db')));
// Attach scans each index itself, and only while its agent can start (attachList skips one that cannot).
const codexIndex = new CodexIndex(() => codexHome());
const sessions = createSessions(claudeIndex, codexIndex);
const helperServer = new HelperServer();
// What the editor's helper last said about each agent; 'starting' until its first hello, and again when it goes.
const startingAgents = (): Map<AgentId, AgentStatus> => new Map(AGENTS.map((a) => [a.id, { id: a.id, version: null, state: 'starting' }]));
let agentStatuses = startingAgents();
const agentStatus = (a: AgentId): AgentStatus => agentStatuses.get(a)!;
let serveWeb: ServeWeb | undefined;
let hub: Hub | undefined;
let views: ViewManager | undefined;
let unwatch: (() => void) | undefined;
let shutdown: Promise<void> | undefined;
let shutdownDone = false;
let updater: Updater | undefined; // only in the packaged app
let stopUpdates: (() => void) | undefined;
let restartForUpdate = false; // Restart to Update: the hub's own shutdown runs first, then the installer
let quitting = false;
let startup: Promise<unknown> = Promise.resolve();
let vsCode: VsCodeCli | null = null; // null when VS Code is not installed: its menu item is left out
let browsed: string | null = null; // last folder picked with Browse: the only free-form folder a new session accepts besides known ones
// Actions that need the hub wait here; start() resolves it as soon as the hub exists.
let hubReadyResolve!: (h: Hub) => void;
const hubReady = new Promise<Hub>((r) => { hubReadyResolve = r; });
let queued: { id: string } | null = null; // the one session click made before the hub existed (the last one wins)
let queuedNew: PendingChat[] = []; // New Sessions asked for before the hub existed: pending rows meanwhile

const confirm = async (message: string, buttons: string[]): Promise<number> => {
  const opts = { type: 'question' as const, message, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true };
  const r = window && !window.isDestroyed() ? await dialog.showMessageBox(window, opts) : await dialog.showMessageBox(opts);
  return r.response;
};

const contentRect = (): Rect => {
  const { width, height } = window!.getContentBounds();
  return { x: 0, y: 0, width, height };
};
const topHeight = () => Math.round(TOP * zoomFactor(zoomLevel));
// Decided here only, so the chrome page's sash and the editor's left edge never drift apart.
const side = () => (window && !window.isDestroyed() ? sideWidth(state.state.prefs.sideWidth, contentRect().width, zoomFactor(zoomLevel)) : SIDEBAR);
let sideSave: NodeJS.Timeout | undefined;

// Every handler answers only its own view (chrome: hub:*, overlay: overlay:*), never throws into the page, and shows failures as a message.
type Side = 'chrome' | 'overlay';
const viewOf = (side: Side) => (side === 'chrome' ? chrome : overlayView);
function handle<T>(channel: string, side: Side, fallback: T, fn: (...args: any[]) => T | Promise<T>): void {
  ipcMain.handle(channel, async (e, ...args) => {
    if (e.sender !== viewOf(side)?.webContents) throw new Error('Forbidden');
    try { return await fn(...args); } catch (err) {
      console.error(channel, errText(err));
      fail(err);
      return fallback;
    }
  });
}
// The same for one-way messages: a page that is not the right one is ignored.
function listen(channel: string, side: Side, fn: (...args: any[]) => unknown): void {
  ipcMain.on(channel, (e, ...args) => {
    if (e.sender !== viewOf(side)?.webContents) return;
    Promise.resolve().then(() => fn(...args)).catch((err) => { console.error(channel, errText(err)); fail(err); });
  });
}

const readyHub = () => {
  if (!hub) throw new Error('MindStack Agent Hub is still starting...');
  return hub;
};
const isReady = () => !!hub && !!helperServer.get();
const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;
const isDir = (f: string) => fs.statSync(f, { throwIfNoEntry: false })?.isDirectory() === true;

async function snapshot(): Promise<HubSnapshot> {
  const base = { ready: isReady(), vsCode: !!vsCode };
  if (hub) return { items: await hub.list(), ...hub.view(), ...base };
  // Before the hub exists: the saved chats, stopped (or needing you where the saved flag says so).
  const items = await Promise.all(state.state.sessions.map(async (s) => listItem(s, await sessions.meta(s.sessionId, s.cwd, s.agent), s.attention ? 'interaction' : 'stopped', false)));
  items.push(...queuedNew.map(pendingItem));
  return { items, showing: {}, opening: queuedNew.at(-1)?.pendingId ?? queued?.id ?? null, stopping: [], ...base };
}

/** A click on a session: before the hub exists it is remembered and run once the hub is there; only the last one counts. */
async function selectClick(id: unknown): Promise<OpenOutcome> {
  if (hub) return hub.selectSession(String(id));
  const known = isUuid(id) ? state.state.sessions.find((s) => s.sessionId === id) : undefined;
  if (!known) throw new Error('Unknown session');
  const mine = { id: known.sessionId };
  queued = mine;
  changed();
  const h = await hubReady;
  if (queued !== mine) return 'refused'; // a later click replaced this one
  queued = null;
  return h.selectSession(mine.id);
}

const sessionOf = (id: unknown): HubSession => {
  const s = isUuid(id) ? state.state.sessions.find((x) => x.sessionId === id) : undefined;
  if (!s) throw new Error('Unknown session');
  return s;
};
/**
 * The folders the hub itself knows, each dated by its newest chat: its chats' folders, then the folders of new chats still
 * waiting for their session (a Browse-picked folder has no transcript yet). The first spelling of a folder wins.
 */
function hubFolders(): Map<string, { cwd: string; lastActivity: number }> {
  const out = new Map<string, { cwd: string; lastActivity: number }>();
  const add = (cwd: string, at: number) => {
    const key = folderKey(cwd);
    const t = Number.isFinite(at) ? at : 0;
    const had = out.get(key);
    if (!had) out.set(key, { cwd, lastActivity: t });
    else if (t > had.lastActivity) had.lastActivity = t;
  };
  for (const s of state.state.sessions) add(s.cwd, Date.parse(s.addedAt));
  for (const p of [...(hub?.pendingChats() ?? []), ...queuedNew]) add(p.folder, p.requestedAt);
  return out;
}

/** The hub's own spelling of a folder it knows (a chat's, or a recent workspace); anything else is refused. */
async function knownFolder(folder: unknown): Promise<string> {
  if (typeof folder !== 'string') throw new Error('Invalid folder');
  const key = folderKey(folder);
  // A new chat's folder counts too, so its top-bar "Open Folder in VS Code" works for a Browse-picked folder.
  const held = hubFolders().get(key)?.cwd ?? (await sessions.recentWorkspaces()).find((w) => folderKey(w.cwd) === key)?.cwd;
  if (!held) throw new Error('Unknown folder');
  return held;
}

/**
 * The workspaces the New Session dialog offers, most recent first: every folder Claude or Codex has chats in and the folders the
 * hub knows (hubFolders). What the dialog last offered is what startNew accepts, besides the last Browse result.
 */
async function dialogFolders(): Promise<{ cwd: string; lastActivity: number }[]> {
  const out = hubFolders();
  for (const w of await sessions.recentWorkspaces()) {
    const had = out.get(folderKey(w.cwd));
    if (!had) out.set(folderKey(w.cwd), { ...w });
    else if (w.lastActivity > had.lastActivity) had.lastActivity = w.lastActivity;
  }
  return [...out.values()].sort((a, b) => b.lastActivity - a.lastActivity);
}
/** The folders the open (or last) New Session dialog offered. */
let offeredFolders: { cwd: string }[] = [];

/** Opens the New Session dialog, with `folder` (a folder's "+") or else the chat on screen's folder selected. */
async function openNewDialog(folder?: unknown): Promise<void> {
  if (folder !== undefined && typeof folder !== 'string') throw new Error('Invalid folder');
  const folders = await dialogFolders();
  const chosen = folder === undefined ? undefined : folders.find((w) => folderKey(w.cwd) === folderKey(folder))?.cwd;
  if (folder !== undefined && chosen === undefined) throw new Error('Unknown folder');
  const shown = hub?.view().showing.sessionId;
  const onScreen = shown ? state.state.sessions.find((s) => s.sessionId === shown)?.cwd : undefined;
  offeredFolders = folders;
  captureFocus();
  overlay?.showPicker({ kind: 'new-session', folders, folder: chosen ?? onScreen ?? null, fromFolder: chosen !== undefined, agents: AGENTS.map((a) => ({ ...a, status: agentStatus(a.id) })) });
}

async function startNew(folder: unknown, agent: AgentId): Promise<void> {
  const f = allowedFolder(folder, offeredFolders, browsed);
  if (!isDir(f)) throw new Error(`Folder not found: ${f}`);
  if (hub) { await hub.newSession(f, agent); return; }
  // Before the hub exists: the click shows as a pending row now and starts once the hub is there.
  const mine: PendingChat = { pendingId: randomUUID(), folder: f, agent, requestedAt: Date.now() };
  queuedNew.push(mine);
  changed();
  const h = await hubReady;
  queuedNew = queuedNew.filter((x) => x !== mine);
  await h.newSession(f, agent);
}

const candidates = () => attachList(
  [{ agent: 'claude', scan: () => claudeIndex.scanAll() }, { agent: 'codex', scan: () => codexIndex.scanAll(), unreadable: () => codexIndex.lastUnreadable }],
  new Set(state.state.sessions.map((s) => s.sessionId)),
  agentStatus,
);

// Focus goes back to whichever page had it when the overlay opened.
let focusBack: 'chrome' | 'editor' = 'chrome';
const captureFocus = () => { if (!overlay?.isOpen()) focusBack = views?.contents()?.isFocused() ? 'editor' : 'chrome'; };
function refocus(): void {
  const wc: WebContents | undefined = focusBack === 'editor' ? views?.contents() ?? chrome?.webContents : chrome?.webContents;
  if (wc && !wc.isDestroyed()) wc.focus();
}

async function setTheme(p: ThemePref): Promise<void> {
  nativeTheme.themeSource = p;
  state.setPref('theme', p);
  // The choice is already applied: a failed save must not make the menu show the old theme.
  await state.save().catch(fail);
}

function applyZoom(level: number): void {
  const next = clampZoom(level);
  if (next === zoomLevel) return;
  zoomLevel = next;
  for (const v of [chrome, overlayView]) if (alive(v)) v.webContents.setZoomLevel(next);
  layout();
  window?.setTitleBarOverlay({ height: topHeight() });
  state.setPref('zoom', next);
  state.save().catch(fail);
}

function toggleDevTools(): void {
  if (!alive(chrome)) return;
  const wc = chrome.webContents;
  if (wc.isDevToolsOpened()) wc.closeDevTools(); else wc.openDevTools({ mode: 'detach' });
}

// Checks after startup and every 4 hours (the hub stays open for days); the download installs at Restart to Update or the next quit.
function startUpdates(): void {
  const { autoUpdater } = updaterPkg;
  autoUpdater.logger = fileLogger(path.join(dataDir, 'update.log'));
  updater = new Updater(autoUpdater as unknown as UpdaterBackend, {
    onState: (s) => { if (s === 'ready') toChrome('hub:ui', 'updateReady' satisfies UiEvent); },
    onManualResult: (level, text) => messages.show(level, text),
  });
  stopUpdates = updater.start(4 * 60 * 60 * 1000);
}

type Target = { sessionId?: string; pendingId?: string; folder?: string; confirm?: boolean };

async function runAction(id: ActionId, t: Target = {}): Promise<void> {
  const sid = () => { if (!isUuid(t.sessionId)) throw new Error('Invalid session id'); return t.sessionId; };
  const pid = () => { if (!isUuid(t.pendingId)) throw new Error('Invalid pending id'); return t.pendingId; };
  switch (id) {
    case 'open': case 'unarchiveOpen':
      if (t.pendingId !== undefined) await readyHub().showPending(pid()); else await selectClick(sid());
      return;
    case 'closeNew': await readyHub().closePending(pid()); return;
    case 'stop': await readyHub().close(sid()); return;
    case 'archive': await readyHub().archive(sid()); return;
    case 'unarchive': await readyHub().setArchived(sid(), false); return;
    case 'detach': {
      const h = readyHub(), s = sessionOf(sid());
      // The Delete key can stop a live chat, so it asks first; the menu item only asks when the chat is working (Hub.detach).
      if (t.confirm === true) {
        const title = (await sessions.meta(s.sessionId, s.cwd, s.agent))?.title ?? 'Untitled chat';
        const working = (await h.list()).some((i) => i.sessionId === s.sessionId && i.state === 'working');
        const terminalBusy = await h.terminalBusy(s.sessionId);
        const text = `Detach '${title}' from the hub? The chat stays on disk.${working ? ' It is still working; detaching stops it.' : ''}${terminalBusy ? ' Its terminal is running a command; detaching ends it.' : ''}`;
        if (await confirm(text, ['Detach', 'Cancel']) !== 0) return;
      }
      await h.detach(s.sessionId, t.confirm === true); // the Detach question above was the one to ask
      return;
    }
    case 'openFolder':
      if (t.sessionId !== undefined) await readyHub().openInVsCode(sid());
      else if (!vsCode) throw new Error('VS Code was not found');
      else await vsCode.openFolder(await knownFolder(t.folder));
      return;
    case 'copyId': clipboard.writeText(sid()); return;
    case 'copyPath': clipboard.writeText(await knownFolder(t.folder)); return;
    case 'newHere': await openNewDialog(t.folder); return;
    case 'archiveStopped': await readyHub().archiveStopped(await knownFolder(t.folder)); return;
    case 'new': await openNewDialog(); return;
    case 'attach': captureFocus(); overlay?.showPicker({ kind: 'picker-attach' }); return;
    case 'exit': app.quit(); return;
    case 'theme:system': case 'theme:light': case 'theme:dark': await setTheme(id.slice(6) as ThemePref); return;
    case 'zoomIn': applyZoom(zoomLevel + 1); return;
    case 'zoomOut': applyZoom(zoomLevel - 1); return;
    case 'zoomReset': applyZoom(0); return;
    case 'reloadEditor': await readyHub().reloadEditor(); return;
    case 'closeFiles': await readyHub().closeFiles(); return;
    case 'openTerminal':
      if (!isReady()) return;
      await hub!.openTerminal(t.sessionId === undefined ? undefined : sid());
      return;
    case 'devtools': toggleDevTools(); return;
    case 'update':
      if (updater?.state() === 'ready') { restartForUpdate = true; app.quit(); } else updater?.check(true);
      return;
    case 'collapseAll': case 'expandAll': toChrome('hub:ui', id satisfies UiEvent); return;
    case 'filter:all': case 'filter:needs': case 'filter:working': toChrome('hub:ui', id.slice(7) as Filter); return;
    default: throw new Error('Unknown action');
  }
}

async function openMenu(req: MenuRequest): Promise<void> {
  const anchor = req?.anchor;
  if (!anchor || !Number.isFinite(anchor.x) || !Number.isFinite(anchor.y)) throw new Error('Invalid menu request');
  const target: Target = {};
  let entries: MenuEntry[];
  const ctx = (id?: string): MenuCtx => ({ live: id !== undefined && (hub?.isLive(id) ?? false), ready: isReady(), vsCode: !!vsCode });
  switch (req.kind) {
    case 'session': case 'archived': {
      const s = sessionOf(req.sessionId);
      target.sessionId = s.sessionId;
      entries = (s.archived ? archivedMenu : sessionMenu)(ctx(s.sessionId));
      break;
    }
    case 'pending':
      if (!isUuid(req.pendingId)) throw new Error('Invalid menu request');
      target.pendingId = req.pendingId;
      entries = pendingMenu();
      break;
    case 'folder': {
      target.folder = await knownFolder(req.folder);
      entries = folderMenu(folderName(target.folder), ctx());
      break;
    }
    case 'sidebar': entries = sidebarMenu(); break;
    case 'filter': {
      if (!['all', 'needs', 'working'].includes(req.filter as string)) throw new Error('Invalid filter');
      entries = filterMenu(req.filter!, counts((await snapshot()).items));
      break;
    }
    case 'more': entries = moreMenu(); break;
    case 'file': case 'view': case 'help': entries = menuBar(req.kind, toThemePref(state.state.prefs.theme), { version: app.getVersion(), update: updater?.state() ?? null }); break;
    default: throw new Error('Invalid menu request');
  }
  captureFocus();
  const zones = req.kind === 'file' || req.kind === 'view' || req.kind === 'help' ? toBarBoxes(req.bar) : undefined;
  overlay?.showMenu({ x: anchor.x, y: anchor.y }, entries, (aid) => { runAction(aid, target).catch(fail); }, zones && { open: req.kind as BarName, zones });
}

// The hub's own keys, in every view; Electron's application menu (and its shortcuts) is gone.
function hubKey(e: ElectronEvent, input: Input): void {
  const s = hubShortcut(input);
  if (!s) return;
  e.preventDefault();
  if (s.startsWith('menu:')) toChrome('hub:ui', `openMenu:${s.slice(5)}` as UiEvent);
  else runAction(s as ActionId, {}).catch(fail); // every other shortcut is an action of the same name
}
function editorKey(e: ElectronEvent, input: Input): void {
  if (input.key === 'Alt' && !input.isAutoRepeat) toChrome('hub:alt', input.type === 'keyDown');
  hubKey(e, input);
}

function registerIpc(): void {
  handle('hub:list', 'chrome', { items: [], showing: {}, opening: null, stopping: [], ready: false, vsCode: false } as HubSnapshot, snapshot);
  handle<PerformanceSample | null>('hub:performanceSample', 'chrome', null, () => {
    let idle = 0;
    let total = 0;
    for (const { times } of cpus()) {
      idle += times.idle;
      total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    const bytes = totalmem();
    return { cpu: { idle, total }, memory: { used: bytes - freemem(), total: bytes } };
  });
  handle<WindowsPerformanceSample | null>('hub:windowsPerformance', 'chrome', null, readWindowsPerformance);
  handle<OpenOutcome | 'failed'>('hub:select', 'chrome', 'failed', (id: unknown) => selectClick(id));
  handle('hub:act', 'chrome', undefined, (id: unknown, t: unknown) => runAction(id as ActionId, typeof t === 'object' && t !== null ? t as Target : {}));
  handle('hub:openMenu', 'chrome', undefined, (req: MenuRequest) => openMenu(req));
  handle('hub:setCollapsed', 'chrome', undefined, async (keys: unknown) => {
    if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) throw new Error('Invalid collapsed list');
    state.setPref('collapsed', keys.slice(0, 2000));
    await state.save();
  });
  // A sash drag: many per second, so the write to disk waits until it pauses (save() writes synchronously).
  listen('hub:setSide', 'chrome', (w: unknown) => {
    if (typeof w !== 'number' || !Number.isFinite(w)) return;
    state.setPref('sideWidth', sideWidth(w, Infinity, 1)); // within the limits only: a narrow window narrows it again in layout
    layout();
    clearTimeout(sideSave);
    sideSave = setTimeout(() => { if (!quitting) state.save().catch(fail); }, 300); // quitting: the hub's freeze() saved the last good state, prefs included
  });
  handle('hub:prefs', 'chrome', { collapsed: [], theme: 'system' } as { collapsed: string[]; theme: ThemePref }, () => {
    const c = state.state.prefs.collapsed;
    return { collapsed: Array.isArray(c) ? c.filter((k) => typeof k === 'string') : [], theme: toThemePref(state.state.prefs.theme) };
  });

  listen('overlay:pick', 'overlay', (menuId: unknown, i: unknown) => overlay?.pick(menuId as number, i as number));
  listen('overlay:dismiss', 'overlay', () => overlay?.close());
  listen('overlay:switchMenu', 'overlay', async (name: unknown) => {
    const s = overlay?.barSwitch(name);
    if (s) await openMenu({ kind: s.name, anchor: s.anchor, bar: s.zones });
  });
  listen('overlay:drawn', 'overlay', (box: { width?: unknown; height?: unknown } | null) => {
    const w = Number(box?.width), h = Number(box?.height);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 0 || h < 0) return;
    const z = zoomFactor(zoomLevel); // the page measures in CSS px
    overlay?.drawn({ width: Math.ceil(w * z), height: Math.ceil(h * z) });
  });
  listen('overlay:newSession', 'overlay', async (folder: unknown, agent: unknown) => {
    const a = startableAgent(agent, agentStatus); // checked before the dialog closes: a refused agent leaves it open
    overlay?.close();
    await startNew(folder, a);
  });
  handle('overlay:browse', 'overlay', null as string | null, async () => {
    const opts = { properties: ['openDirectory' as const] };
    const r = window && !window.isDestroyed() ? await dialog.showOpenDialog(window, opts) : await dialog.showOpenDialog(opts);
    // A cancelled Browse keeps the last folder picked: the New Session dialog may still show it.
    const f = r.canceled ? null : r.filePaths[0] ?? null;
    if (f !== null) browsed = f;
    return f;
  });
  handle('overlay:attachCandidates', 'overlay', { items: [], failed: [], partial: [] } as AttachList, candidates);
  listen('overlay:attach', 'overlay', async (ids: unknown) => {
    // The page sends session ids only; the folders come from the session files.
    const picked = resolveAttach(Array.isArray(ids) ? ids.map((sessionId) => ({ sessionId })) : ids, (await candidates()).items);
    overlay?.close();
    await (await hubReady).attach(picked);
  });
  listen('overlay:messageAction', 'overlay', (id: unknown, i: unknown) => messages.act(id as number, i as number));
  listen('overlay:closeMessage', 'overlay', (id: unknown) => messages.close(id as number));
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

/** A page of the hub's own: no navigation, no new windows, the hub's keys. */
function guardOwnView(view: WebContentsView): void {
  const wc = view.webContents;
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('before-input-event', hubKey);
  wc.on('did-finish-load', () => wc.setZoomLevel(zoomLevel));
}

function layout(): void {
  if (!window || window.isDestroyed()) return;
  const r = contentRect();
  if (alive(chrome)) chrome.setBounds(r);
  views?.relayout();
  overlay?.relayout();
  toChrome('hub:side', side());
}

function createWindow(): void {
  const colors = readWindowColors();
  const dark = () => nativeTheme.shouldUseDarkColors;
  const background = () => (dark() ? colors.dark : colors.light).background;
  const win = new BaseWindow({
    width: 1400, height: 900, title: 'MindStack Agent Hub', icon: path.join(appDir, 'assets', 'icon.ico'), backgroundColor: background(),
    titleBarStyle: 'hidden', titleBarOverlay: { ...titleBarColors(colors, dark()), height: topHeight() },
  });
  nativeTheme.on('updated', () => {
    if (win.isDestroyed()) return;
    win.setBackgroundColor(background());
    win.setTitleBarOverlay({ ...titleBarColors(colors, dark()), height: topHeight() });
  });
  const view = new WebContentsView({
    webPreferences: { preload: path.join(appDir, 'dist', 'preload-left.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  guardOwnView(view);
  view.webContents.on('did-finish-load', () => { toChrome('hub:side', side()); if (progress !== null) toChrome('hub:progress', progress); });
  win.contentView.addChildView(view);

  // Transparent and on top of everything; hidden until a menu, picker or message needs it.
  // No background throttling: while hidden the page would get no frames and timers only once a second, so every menu
  // waited up to 1 s for the page's 'drawn' (overlay.ts reportDrawn) before it showed.
  const ov = new WebContentsView({
    webPreferences: { preload: path.join(appDir, 'dist', 'preload-overlay.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false },
  });
  ov.setBackgroundColor('#00000000');
  ov.setVisible(false);
  guardOwnView(ov);
  let lastSent: [unknown, unknown] | undefined; // the page may not be loaded yet when the first thing is sent
  ov.webContents.on('did-finish-load', () => { if (lastSent) ov.webContents.send('overlay:show', ...lastSent); });
  win.contentView.addChildView(ov);
  const adapter: OverlayView = {
    setBounds: (r) => { if (!win.isDestroyed()) ov.setBounds(r); },
    setVisible: (v) => { if (!win.isDestroyed()) ov.setVisible(v); },
    raise: () => { if (!win.isDestroyed()) win.contentView.addChildView(ov); },
    send: (content, message) => {
      lastSent = [content, message];
      if (!ov.webContents.isDestroyed() && !ov.webContents.isLoading()) ov.webContents.send('overlay:show', content, message);
    },
    focus: () => { if (!ov.webContents.isDestroyed()) ov.webContents.focus(); },
    hasFocus: () => !ov.webContents.isDestroyed() && ov.webContents.isFocused(),
  };
  overlay = new OverlayManager({ view: adapter, content: () => { const r = contentRect(); return { width: r.width, height: r.height }; }, messages, refocus });
  // A message does not take the keyboard, but clicking its button does: remember where to give it back when the message closes.
  messages.on('changed', (m: MessageView | null) => { if (m && !ov.webContents.isFocused()) captureFocus(); });
  ov.webContents.on('render-process-gone', () => {
    overlay?.crashed();
    if (ov.webContents.isDestroyed() || quitting) return;
    // Menus, pickers and messages (the error channel) are dead until the page is back; it must not replay the menu that was open.
    lastSent = [{ kind: 'none' }, messages.current()];
    ov.webContents.reload();
  });
  ov.webContents.on('unresponsive', () => overlay?.crashed());

  window = win;
  chrome = view;
  overlayView = ov;
  layout();
  // Not 'resize': the content size can change without the window's outer size changing.
  win.contentView.on('bounds-changed', layout);
  // Closing goes through before-quit so the busy-chat warning always applies.
  win.on('close', (e) => { if (!shutdownDone) { e.preventDefault(); app.quit(); } });
  win.on('focus', () => { hub?.onWindowFocus().catch((err) => console.error('focus update failed:', errText(err))); });
  void view.webContents.loadFile(path.join(appDir, 'dist', 'renderer', 'left.html'));
  void ov.webContents.loadFile(path.join(appDir, 'dist', 'renderer', 'overlay.html'));
}

async function start(): Promise<void> {
  state = await StateStore.load(path.join(dataDir, 'state.json'));
  nativeTheme.themeSource = toThemePref(state.state.prefs.theme);
  const savedZoom = state.state.prefs.zoom; // from a file: may be missing or not a number
  zoomLevel = typeof savedZoom === 'number' && Number.isFinite(savedZoom) ? clampZoom(savedZoom) : 0;
  Menu.setApplicationMenu(null); // the hub draws its own menu bar; the default menu's shortcuts (reload, close window) must not act on its views
  registerIpc();
  createWindow();
  // Before anything that can fail: a release that does not start here must still fetch the fix (it installs on quit).
  if (app.isPackaged) startUpdates();

  const vendorDir = path.join(appDir, 'vendor');
  const serverDir = path.join(vendorDir, 'server');
  if (!fs.existsSync(path.join(serverDir, 'node.exe'))) throw new Error(`The editor server is missing (${serverDir}). Run "npm run vendor".`);
  const env = buildCleanEnv();
  const install = findVsCode();
  const code = install && new VsCodeCli(install, env);
  vsCode = code;
  changed();
  const helper = await helperServer.start();
  if (quitting) return; // shutdown awaits this function, then stops what was started
  const port = await pickPort(state.state.port);
  state.setPort(port);
  await state.save();
  const token = randomBytes(32).toString('hex');
  const tokenFile = path.join(dataDir, 'token');
  await writeFileAtomic(tokenFile, token);

  const serverDataDir = path.join(dataDir, 'server');
  // The server sends its static files (the letterpress we rewrite among them) with a one-year max-age under a URL keyed by
  // VSCodium's commit, which our vendor build does not change: a new vendor stamp must drop the editor's HTTP cache.
  await onNewVendorStamp(vendorDir, dataDir, () => session.fromPartition(PARTITION).clearCache());
  if (quitting) return;
  // The server runs the extensions where vendor/ put them (the install folder; the repo in development) and writes its
  // extensions.json there. An update replaces the whole folder, so that file never outlives a version.
  // The end-to-end test runs its own folder (the helper and a fake Codex); never in an installed app.
  const extensionsDir = (!app.isPackaged && process.env.AGENT_HUB_E2E_EXTENSIONS) || path.join(vendorDir, 'extensions');
  const logFile = path.join(dataDir, 'serve.log');
  // The extension host inherits the server's environment: that is how the bridge learns where the hub listens (no file).
  // AGENT_HUB_NO_FOLDER: the empty folder the patched extension gives chats the hub did not place; the bridge refuses to run without it.
  const noFolder = path.join(dataDir, 'no-folder');
  fs.mkdirSync(noFolder, { recursive: true });
  const serverEnv = { ...dropServerVars(env), AGENT_HUB_HELPER_PORT: String(helper.port), AGENT_HUB_HELPER_TOKEN: helper.token, AGENT_HUB_NO_FOLDER: noFolder };
  const sw = new ServeWeb({ serverDir, env: serverEnv, port, tokenFile, dataDir: serverDataDir, extensionsDir, logFile });
  serveWeb = sw;
  const onProgress = (line: string) => setProgress(line);
  sw.on('progress', onProgress);
  setProgress('Starting the editor server…');
  let origin: string;
  try { ({ origin } = await sw.start()); } catch (e) { throw new Error(`${errText(e)} (log: ${logFile})`); } finally { sw.off('progress', onProgress); }
  if (quitting) return;
  void removeExtensionCopies(serverDataDir); // the copies earlier hubs made (hundreds of MB each): not awaited
  sw.on('exit', (code) => {
    if (quitting) return;
    // The clicks still waiting for the editor fail with this same text, so the user sees the one message.
    const text = `The editor server stopped (exit ${code}). Restart MindStack Agent Hub.`;
    helperServer.failWaiters(new Error(text));
    messages.show('error', text);
  });

  await writeMachineSettings(serverDataDir);
  if (quitting) return;

  const vm = new ViewManager({ window: window!, origin, serverDir, token, bounds: contentRect, zoomLevel: () => zoomLevel, side, onKey: editorKey, beforeLoad: () => helperServer.arm() });
  views = vm;

  // listProcesses spawns PowerShell (~1.3 s). Callers only ask about the registry's chats, and whether a running chat is
  // the hub's does not change: list again only when that set changes.
  const listHubPids = memoLast(() => listProcesses(env).then((procs) => (sw.pid === undefined ? new Set<number>() : descendants(procs, sw.pid, chatBoundary))));
  const hubPids = (running: RunningSession[]) => listHubPids(running.map((r) => `${r.pid}:${r.sessionId}`).sort().join());

  const h = new Hub({
    state, index: sessions, helpers: helperServer, agentStatus, views: vm, hubPids,
    // Not the registry's memo (its key is the registry): one listing for the asks of a restore pass or of quick repeated selects.
    codexHolder: codexHolderFinder(async () => {
      const procs = await listProcesses(env, 15_000);
      return { procs, hubPids: sw.pid === undefined ? new Set<number>() : descendants(procs, sw.pid, chatBoundary) };
    }),
    codexLock: (id) => codexLockState(codexIndex.dir(), id),
    openFolder: code && ((f) => code.openFolder(f)),
    openFile: code && ((f, file, line) => code.openFileAt(f, file, line)),
    ui: { notify: (level: MessageLevel, text: string, actions?: MessageAction[]) => messages.show(level, redactToken(text), actions), confirm },
    now: Date.now, embeddedHelperTimeoutMs: 45_000, focused: () => !!window && !window.isDestroyed() && window.isFocused(),
  });
  const refresh = () => h.refresh().catch((e) => { console.error('refresh failed:', errText(e)); fail(e); });
  h.on('changed', changed);
  // A hello that replaces an earlier one means the editor's extension host restarted: put the chat on screen again.
  helperServer.on('hello', (_c, replaced: boolean, agents: AgentStatus[]) => {
    agentStatuses = startingAgents();
    for (const s of agents) agentStatuses.set(s.id, s);
    changed();
    // The old socket may still be open (no 'gone'): its Codex chats and New session rows died with its host all the same.
    if (replaced) { h.helperGone(); h.reopenShowing().catch(fail); }
  });
  // The list's attention flags depend on the status, so it is redrawn on every change.
  helperServer.on('agentStatus', (agents: AgentStatus[]) => {
    const wasFailed = agentStatus('codex').state === 'failed';
    for (const s of agents) agentStatuses.set(s.id, s);
    changed();
    const codex = agentStatus('codex');
    if (codex.state === 'failed' && !wasFailed) h.onCodexFailed(codex);
  });
  helperServer.on('gone', () => { agentStatuses = startingAgents(); h.helperGone(); changed(); });
  helperServer.on('strayPanel', () => h.strayPanel());
  helperServer.on('agentLive', (threads: LiveThread[], openPending: string[]) => h.onAgentLive(threads, openPending));
  helperServer.on('chatStarted', (m: { sessionId: string; folder: string; pendingId?: string; replaces?: string; branchOf?: string }) => void h.onChatStarted(m).catch(fail));
  helperServer.on('reloadEditor', () => void h.reloadEditor().catch(fail));
  helperServer.on('refusedOpen', () => h.refusedOpen());
  helperServer.on('openFile', (f: string, p: string, l: number | undefined, link: { raw?: string; sessionId?: string }) => void h.openFile(f, p, l, undefined, link));
  helperServer.on('panelSession', (id: string, left: string | undefined, alive: boolean) => void h.panelSession(id, left, alive).catch(fail));
  helperServer.on('openChat', (id: string, agent?: 'codex', folder?: string) => void h.openChat(id, agent, folder).catch(fail));
  hub = h;
  hubReadyResolve(h);
  h.emit('changed'); // the panel asked before the hub existed: list the saved chats now, not after the first refresh
  // Before any refresh: restore() snapshots which chats were open before a capture can overwrite that.
  h.restore().catch(fail);
  unwatch = sessions.watch(refresh);
  vm.show(); // boot the editor now, still hidden, so the first chat click does not wait for it
  await refresh();
  setProgress(null);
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
      let chatsFailed = false, terminalsFailed = false;
      const [chats, terminals] = await Promise.all([
        hub ? hub.busySessions().catch((err) => { console.error('busySessions failed:', errText(err)); chatsFailed = true; return []; }) : [],
        hub ? hub.busyTerminals().catch((err) => { console.error('busyTerminals failed:', errText(err)); terminalsFailed = true; return 0; }) : 0,
      ]);
      busy = chats;
      if (chatsFailed) ask = "Couldn't check for running chats. Quit anyway?";
      else if (busy.length || terminals) ask = `${stillRunning(busy.length, terminals)}. Quit anyway?`;
      else if (terminalsFailed) ask = "Couldn't check for running terminals. Quit anyway?";
      if (ask) {
        showWindow(true); // the confirm dialog is modal to the window
        if (await confirm(ask, ['Quit', 'Cancel']) !== 0) { shutdown = undefined; restartForUpdate = false; return; }
        showWindow(false);
      }
      quitting = true;
      // Before the editor tree dies: keep which chats were open for the next start, and flag the ones cut off mid-work.
      try { await hub?.freeze(busy); } catch (err) { console.error('saving the chat states failed:', errText(err)); }
      // Let an in-flight startup notice `quitting` (bounded: the server start can take a while), then clean up what it started.
      await Promise.race([startup.catch(() => undefined), new Promise((r) => setTimeout(r, 15_000))]);
      unwatch?.();
      stopUpdates?.();
      try { views?.destroy(); } catch (err) { console.error('view destroy failed:', errText(err)); }
      // Never block quit on cleanup: taskkill can report a descendant exiting mid-kill even though the tree is dead.
      try { await serveWeb?.stop(); } catch (err) { console.error('editor server stop failed:', errText(err)); }
      try { await helperServer.stop(); } catch (err) { console.error('helper server stop failed:', errText(err)); }
      shutdownDone = true;
      // quitAndInstall starts the installer at once, so only now that the server tree is gone; quit ourselves too in case it fails.
      if (restartForUpdate) updater?.install();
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
