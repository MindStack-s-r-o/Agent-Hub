import type { Filter } from './listModel.js';
import type { ThemePref } from './theme.js';

export type ActionId = 'open' | 'stop' | 'archive' | 'unarchive' | 'unarchiveOpen' | 'openFolder' | 'copyId' | 'detach'
  | 'newHere' | 'copyPath' | 'archiveStopped' | 'new' | 'attach' | 'collapseAll' | 'expandAll' | 'exit'
  | 'theme:system' | 'theme:light' | 'theme:dark' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'reloadEditor' | 'closeFiles' | 'devtools' | 'openTerminal'
  | 'filter:all' | 'filter:needs' | 'filter:working' | 'update' | 'closeNew';
export type RowButton = 'stop' | 'archive' | 'unarchive' | 'closeNew';
export type MenuEntry =
  | { id: ActionId; label: string; accel?: string; checked?: boolean; button?: RowButton }
  | { separator: true } | { header: string };
export interface MenuCtx { live: boolean; ready: boolean; vsCode: boolean }
export type UpdateState = 'idle' | 'checking' | 'downloading' | 'ready';
/** The menu bar's context. `update` is null in the dev build, which has no updater. */
export interface BarCtx { version: string; update: UpdateState | null }
const UPDATE_LABEL: Record<UpdateState, string> = {
  idle: 'Check for Updates…', checking: 'Checking for Updates…', downloading: 'Downloading Update…', ready: 'Restart to Update',
};

type Item = Extract<MenuEntry, { id: ActionId }>;
const item = (id: ActionId, label: string, extra: Partial<Item> = {}): Item => ({ id, label, ...extra });

/** Joins groups with separators; an empty group (every item left out) leaves no separator behind. */
function groups(...gs: (MenuEntry | false)[][]): MenuEntry[] {
  return gs.map((g) => g.filter((e): e is MenuEntry => e !== false)).filter((g) => g.length)
    .flatMap((g, i) => (i ? [{ separator: true } as MenuEntry, ...g] : g));
}

const common = (c: MenuCtx): (MenuEntry | false)[] => [c.vsCode && item('openFolder', 'Open Folder in VS Code'), item('copyId', 'Copy Session ID')];
const detach = (c: MenuCtx): (MenuEntry | false)[] => [c.ready && item('detach', 'Detach', { accel: 'Delete' })];

export const sessionMenu = (c: MenuCtx): MenuEntry[] => groups(
  [item('open', 'Open', { accel: 'Enter' }), c.ready && c.live && item('openTerminal', 'Open Terminal', { accel: 'Ctrl+`' })],
  [c.ready && c.live && item('stop', 'Stop', { button: 'stop' }), c.ready && item('archive', 'Archive', { button: 'archive' })],
  common(c), detach(c));

export const archivedMenu = (c: MenuCtx): MenuEntry[] => groups(
  [item('unarchiveOpen', 'Unarchive and Open', { accel: 'Enter' }), c.ready && item('unarchive', 'Unarchive', { button: 'unarchive' })],
  common(c), detach(c));

/** A new Codex chat nothing was sent in yet. */
export const pendingMenu = (): MenuEntry[] => [item('open', 'Open', { accel: 'Enter' }), item('closeNew', 'Close', { accel: 'Delete', button: 'closeNew' })];

export const folderMenu = (folderName: string, c: MenuCtx): MenuEntry[] => groups(
  [item('newHere', `New Session in ${folderName}…`)],
  [c.vsCode && item('openFolder', 'Open Folder in VS Code'), item('copyPath', 'Copy Path')],
  [c.ready && item('archiveStopped', 'Archive Stopped Sessions')]);

const newSession = () => item('new', 'New Session…', { accel: 'Ctrl+N' });
const attach = () => item('attach', 'Attach Existing Chats…');

export const sidebarMenu = (): MenuEntry[] => groups([newSession(), attach()], [item('collapseAll', 'Collapse All')]);

export const filterMenu = (current: Filter, n: { needs: number; working: number }): MenuEntry[] => [
  { header: 'Show' },
  item('filter:all', 'All Sessions', { checked: current === 'all' }),
  item('filter:needs', `Needs You (${n.needs})`, { checked: current === 'needs' }),
  item('filter:working', `Working (${n.working})`, { checked: current === 'working' }),
];

export const moreMenu = (): MenuEntry[] => [item('collapseAll', 'Collapse All'), item('expandAll', 'Expand All')];

export function menuBar(name: 'file' | 'view' | 'help', theme: ThemePref, bar: BarCtx): MenuEntry[] {
  if (name === 'file') return groups([newSession(), attach()], [item('exit', 'Exit')]);
  if (name === 'help') return groups(
    [{ header: `Version ${bar.version}` }, bar.update !== null && item('update', UPDATE_LABEL[bar.update])],
    [item('devtools', 'Toggle Developer Tools', { accel: 'Ctrl+Shift+I' })]);
  return groups(
    [{ header: 'Theme' }, item('theme:system', 'System', { checked: theme === 'system' }), item('theme:light', 'Light', { checked: theme === 'light' }), item('theme:dark', 'Dark', { checked: theme === 'dark' })],
    [item('zoomIn', 'Zoom In', { accel: 'Ctrl+=' }), item('zoomOut', 'Zoom Out', { accel: 'Ctrl+-' }), item('zoomReset', 'Reset Zoom', { accel: 'Ctrl+0' })],
    [item('closeFiles', 'Close Open Files'), item('reloadEditor', 'Reload Editor')]);
}

export const rowButtons = (entries: MenuEntry[]): RowButton[] =>
  entries.flatMap((e) => ('button' in e && e.button ? [e.button] : []));
