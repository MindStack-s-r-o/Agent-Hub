import { folderKey } from '../shared/paths.js';
import { nextThemePref, type ThemePref } from '../shared/theme.js';
import type { HubListItem, SessionMeta } from '../shared/types.js';
import type { HubApi } from '../preload/left.js';

declare global { interface Window { hub: HubApi } }

const hub = window.hub;
const $ = (id: string) => document.getElementById(id)!;
// Titles and paths come from session files: always text nodes, never markup.
const el = (tag: string, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function rel(ts: number): string {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)} d`;
  return new Date(ts).toLocaleDateString();
}
const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

// A stopped chat has no mark. Dot and spinner are drawn by CSS; the other two are text glyphs.
const MARKS: Record<HubListItem['state'], { label: string; glyph: string } | null> = {
  stopped: null,
  idle: { label: 'Idle', glyph: '' },
  working: { label: 'Working', glyph: '' },
  interaction: { label: 'Needs you', glyph: '!' },
  error: { label: 'Error', glyph: '✕' },
};

let items: HubListItem[] = [];
let archivedOpen = false;

function itemRow(i: HubListItem): HTMLElement {
  const row = el('div', i.sessionId ? 'item' : 'item pending');
  const mark = MARKS[i.state];
  const m = el('span', `mark mark-${i.state}`, mark?.glyph ?? '');
  if (mark) {
    m.setAttribute('role', 'img');
    m.setAttribute('aria-label', mark.label);
    m.title = mark.label;
  } else m.setAttribute('aria-hidden', 'true'); // empty box: keeps titles aligned
  row.append(m);
  row.append(el('span', 'title', i.title));
  row.append(el('span', 'time', rel(i.lastActivity)));
  row.title = i.archived ? `${i.cwd}\nClick to unarchive and open` : i.cwd;
  const id = i.sessionId;
  if (id) {
    row.addEventListener('click', () => void hub.select(id));
    row.addEventListener('contextmenu', (e) => { e.preventDefault(); void hub.contextMenu(id); });
  }
  return row;
}

function groups(list: HubListItem[]): HTMLElement[] {
  const by = new Map<string, HubListItem[]>();
  for (const i of list) by.set(folderKey(i.cwd), [...(by.get(folderKey(i.cwd)) ?? []), i]);
  const newest = (g: HubListItem[]) => Math.max(...g.map((i) => i.lastActivity));
  return [...by.values()].sort((a, b) => newest(b) - newest(a)).map((g) => {
    const box = el('div', 'group');
    const name = el('div', 'name', g[0]!.workspaceName);
    name.title = g[0]!.cwd;
    box.append(name, ...g.sort((a, b) => b.lastActivity - a.lastActivity).map(itemRow));
    return box;
  });
}

function render(): void {
  const live = items.filter((i) => !i.archived);
  const archived = items.filter((i) => i.archived);
  const root = $('list');
  root.replaceChildren(...groups(live));
  if (!items.length) root.append(el('div', 'empty', 'No chats yet. Start a new session or attach an existing chat.'));
  if (archived.length) {
    const d = document.createElement('details');
    d.open = archivedOpen;
    d.addEventListener('toggle', () => { archivedOpen = d.open; });
    d.append(el('summary', undefined, `Archived (${archived.length})`), ...groups(archived));
    root.append(d);
  }
}

async function refresh(): Promise<void> {
  items = await hub.list();
  render();
}

const modal = $('modal') as HTMLDialogElement;
function openModal(title: string, rows: HTMLElement[], buttons: HTMLElement[]): void {
  const cancel = el('button', undefined, 'Cancel');
  cancel.addEventListener('click', () => modal.close());
  const body = el('div', 'rows');
  body.append(...rows);
  const actions = el('div', 'actions');
  actions.append(...buttons, cancel);
  modal.replaceChildren(el('h3', undefined, title), body, actions);
  modal.showModal();
}

async function newSession(): Promise<void> {
  const start = async (folder: string) => { modal.close(); await hub.new(folder); };
  const rows = (await hub.workspaces()).map((w) => {
    const r = el('div', 'item');
    r.append(el('span', 'title', folderName(w.cwd)), el('span', 'time', rel(w.lastActivity)));
    r.title = w.cwd;
    r.addEventListener('click', () => void start(w.cwd));
    return r;
  });
  const browse = el('button', undefined, 'Browse...');
  browse.addEventListener('click', async () => { const f = await hub.browseFolder(); if (f) await start(f); });
  openModal('New session in', rows, [browse]);
}

async function attach(): Promise<void> {
  const cands: SessionMeta[] = await hub.attachCandidates();
  const boxes = new Map<HTMLInputElement, SessionMeta>();
  const rows = cands.map((m) => {
    const r = el('label', 'item');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    boxes.set(cb, m);
    r.append(cb, el('span', 'title', `${m.title ?? 'Untitled chat'} - ${folderName(m.cwd ?? '')}`), el('span', 'time', rel(m.lastActivity)));
    r.title = m.cwd ?? '';
    return r;
  });
  if (!rows.length) rows.push(el('div', 'empty', 'No other chats found.'));
  const ok = el('button', 'primary', 'Attach') as HTMLButtonElement;
  ok.disabled = true;
  const picked = () => [...boxes].filter(([cb]) => cb.checked).map(([, m]) => ({ sessionId: m.sessionId, cwd: m.cwd! }));
  for (const cb of boxes.keys()) cb.addEventListener('change', () => { ok.disabled = picked().length === 0; });
  ok.addEventListener('click', async () => { const ids = picked(); modal.close(); await hub.attach(ids); });
  openModal('Attach existing chats', rows, [ok]);
}

const THEMES: Record<ThemePref, { icon: string; label: string }> = {
  system: { icon: '◐', label: 'Theme: System' },
  light: { icon: '☀', label: 'Theme: Light' },
  dark: { icon: '☾', label: 'Theme: Dark' },
};
let theme: ThemePref = 'system';
function renderTheme(p: ThemePref): void {
  theme = p;
  const b = $('theme');
  b.textContent = THEMES[p].icon;
  b.setAttribute('aria-label', THEMES[p].label);
  b.title = THEMES[p].label;
}
$('theme').addEventListener('click', async () => renderTheme(await hub.setTheme(nextThemePref(theme))));
void hub.getTheme().then(renderTheme);

$('new').addEventListener('click', () => void newSession());
$('attach').addEventListener('click', () => void attach());
hub.onChanged(() => void refresh());
hub.onStatus((text) => { const s = $('status'); s.textContent = text; s.title = text; });
setInterval(render, 60_000); // relative times
void refresh();
