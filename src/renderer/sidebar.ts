import { buildTree, counts, relTime, stateWords, type Filter, type TreeNode } from '../shared/listModel.js';
import { agentInfo } from '../shared/agents.js';
import { agentIcon } from './agentIcon.js';
import { archivedMenu, pendingMenu, rowButtons, sessionMenu } from '../shared/menus.js';
import type { ActionId } from '../shared/menus.js';
import type { ChatState, HubListItem, HubSnapshot } from '../shared/types.js';
import type { HubApi, UiEvent } from '../preload/left.js';
import { $, below, el, icon } from './dom.js';

const SPIN_AFTER = 300; // ms: quicker work gets no spinner
const BUTTONS = {
  stop: { id: 'stop', icon: 'debug-stop', label: 'Stop' },
  archive: { id: 'archive', icon: 'archive', label: 'Archive' },
  unarchive: { id: 'unarchive', icon: 'discard', label: 'Unarchive' },
  closeNew: { id: 'closeNew', icon: 'close', label: 'Close' },
} as const;
const STATE_ICON: Record<ChatState, { name: string; label: string }> = {
  working: { name: 'loading', label: 'Working' },
  interaction: { name: 'circle-filled', label: 'Needs you' },
  error: { name: 'error', label: 'Error' },
  idle: { name: 'circle-filled', label: 'Idle' },
  stopped: { name: 'circle-small-filled', label: 'Stopped' },
};
const keyOf = (n: TreeNode): string => (n.kind === 'folder' ? `f:${n.key}` : n.kind === 'archived' ? 'a' : `r:${n.item.sessionId ?? n.item.pendingId}`);

/** The sessions part of the sidebar: header, filter, progress line and the tree. */
export function createSidebar(hub: HubApi, host: { busy<T>(p: Promise<T>): Promise<T> }) {
  const tree = $('tree');
  let snap: HubSnapshot | null = null;
  let filter: Filter = 'all';
  let collapsed = new Set<string>();
  let archivedOpen = false; // not saved
  let focusKey: string | null = null;
  let order: TreeNode[] = []; // the tree nodes, in the order of the DOM rows
  const selecting = new Map<string, number>(); // sessions whose select call is pending -> click order
  let lastClick = 0;
  const firstSeen = new Map<string, number>(); // busy row -> when it started, for the 300 ms spinner delay
  let timer: number | undefined;

  const save = () => void hub.setCollapsed([...collapsed]);
  const treeOf = (f: Filter, c: Set<string>, open: boolean) => buildTree(snap?.items ?? [], { filter: f, collapsed: c, archivedOpen: open });

  /** The pending id of a new Codex chat the hub can show again or close. Claude's cannot be addressed, and expire. */
  const unusedId = (i: HubListItem): string | null => (i.sessionId === null && i.agent === 'codex' && snap?.ready ? i.pendingId : null);

  // ---------- actions ----------
  function select(id: string, open: () => Promise<unknown> = () => hub.select(id)): void {
    selecting.set(id, ++lastClick);
    render();
    const mine = selecting.get(id);
    void host.busy(open()).finally(() => { if (selecting.get(id) === mine) selecting.delete(id); render(); });
  }
  function act(id: ActionId, item: HubListItem, extra: { confirm?: boolean } = {}): void {
    void hub.act(id, item.sessionId === null ? { pendingId: item.pendingId! } : { sessionId: item.sessionId, ...extra }); // "Stopping…" comes from main (snapshot.stopping), after any confirm
  }
  const toggle = (key: string) => { if (!collapsed.delete(key)) collapsed.add(key); save(); render(); };
  function activate(n: TreeNode): void {
    if (n.kind === 'folder') toggle(n.key);
    else if (n.kind === 'archived') { archivedOpen = !archivedOpen; render(); }
    else if (n.item.sessionId) select(n.item.sessionId);
    else {
      const pendingId = unusedId(n.item);
      if (pendingId) select(pendingId, () => hub.act('open', { pendingId }));
    }
  }
  function menuFor(n: TreeNode, at: { x: number; y: number }): void {
    if (n.kind === 'row' && n.item.sessionId) void hub.openMenu({ kind: n.item.archived ? 'archived' : 'session', sessionId: n.item.sessionId, anchor: at });
    else if (n.kind === 'row' && unusedId(n.item)) void hub.openMenu({ kind: 'pending', pendingId: n.item.pendingId!, anchor: at });
    else if (n.kind === 'folder' && !n.archived) void hub.openMenu({ kind: 'folder', folder: n.cwd, anchor: at });
  }
  function setAll(shut: boolean): void {
    // Every folder key, whatever is open now: the archived twins have their own keys.
    collapsed = shut ? new Set(treeOf('all', new Set(), true).flatMap((n) => (n.kind === 'folder' ? [n.key] : []))) : new Set();
    archivedOpen = !shut;
    save();
    render();
  }

  // ---------- drawing ----------
  function stateMark(i: HubListItem, spinning: boolean): HTMLElement {
    const m = STATE_ICON[i.state];
    const e = icon(spinning ? 'loading' : m.name, `st-${i.state}${spinning || i.state === 'working' ? ' codicon-modifier-spin' : ''}`);
    e.removeAttribute('aria-hidden');
    e.setAttribute('role', 'img');
    e.setAttribute('aria-label', spinning ? 'Busy' : m.label);
    return e;
  }

  function rowEl(n: Extract<TreeNode, { kind: 'row' }>, level: number, shownId: string | null, busyLabel: string | undefined, spinning: boolean): HTMLElement {
    const i = n.item;
    const s = snap!;
    const row = el('div', 'row');
    row.setAttribute('role', 'treeitem');
    row.setAttribute('aria-level', String(level));
    row.setAttribute('aria-selected', String((i.sessionId ?? i.pendingId) === shownId));
    if ((i.sessionId ?? i.pendingId) === shownId) row.classList.add('sel');
    if (busyLabel) row.classList.add('busy');
    const pendingNew = i.sessionId === null;
    const title = pendingNew ? 'New session…' : i.title;
    const rt = relTime(i.lastActivity, Date.now());
    const words = pendingNew ? 'Idle' : stateWords(i.state);
    const st = el('span', 'st');
    st.append(stateMark(i, spinning));
    row.append(st, el('span', 'title', title));
    const meta = el('span', 'meta');
    const agent = agentInfo(i.agent);
    // An agent this version does not know: greyed; selecting it only says so (Hub.selectSession).
    if (agent.id === null) row.classList.add('unknown-agent');
    meta.append(agentIcon(agent.id));
    if (busyLabel) meta.append(el('span', 'working', busyLabel));
    else {
      meta.append(el('span', i.state === 'working' ? 'working' : i.state === 'interaction' ? 'needs' : i.state === 'error' ? 'err' : '', words), el('span', 'dot', '·'), el('span', undefined, pendingNew ? 'now' : rt));
    }
    row.append(meta);
    const ago = /^\d+ /.test(rt) ? `${rt} ago` : rt === 'now' ? 'just now' : rt;
    row.title = `${title}\n${i.cwd}\n${agent.id === null ? `${agent.label} "${i.agent}"` : agent.label} · ${words} · last activity ${ago}`;
    if (i.sessionId || unusedId(i)) {
      const entries = i.sessionId ? (i.archived ? archivedMenu : sessionMenu)({ live: i.live, ready: s.ready, vsCode: s.vsCode }) : pendingMenu();
      const acts = el('span', 'actions');
      for (const b of rowButtons(entries)) {
        const d = BUTTONS[b];
        const btn = el('button', 'ab');
        btn.type = 'button';
        btn.tabIndex = -1;
        btn.title = d.label;
        btn.setAttribute('aria-label', d.label);
        btn.dataset.act = d.id;
        btn.append(icon(d.icon));
        acts.append(btn);
      }
      if (acts.childElementCount) row.append(acts);
    }
    return row;
  }

  function nodeEl(n: TreeNode, shownId: string | null, busy: Map<string, string>, level: number): HTMLElement {
    if (n.kind === 'row') {
      const id = n.item.sessionId ?? n.item.pendingId!;
      const label = busy.get(id);
      const since = firstSeen.get(id) ?? Date.now();
      return rowEl(n, level, shownId, label, label !== undefined && Date.now() - since >= SPIN_AFTER);
    }
    const g = el('div', n.kind === 'folder' ? `grp${n.archived ? ' arch' : ''}` : 'grp done');
    g.setAttribute('role', 'treeitem');
    g.setAttribute('aria-level', String(level));
    g.setAttribute('aria-expanded', String(!n.collapsed));
    if (n.kind === 'archived') {
      g.append(icon('archive'), el('span', 'name', 'Archived'), el('span', 'count', String(n.count)), icon(n.collapsed ? 'chevron-right' : 'chevron-down'));
      return g;
    }
    g.title = n.cwd;
    g.append(icon(n.collapsed ? 'folder' : 'folder-opened'), el('span', 'name', n.name));
    if (!n.archived) {
      const b = el('button', 'ab');
      b.type = 'button';
      b.tabIndex = -1;
      b.title = `New Session in ${n.name}…`;
      b.setAttribute('aria-label', b.title);
      b.dataset.act = 'newHere';
      b.append(icon('add'));
      const a = el('span', 'actions');
      a.append(b);
      g.append(a);
    }
    return g;
  }

  function render(): void {
    if (!snap) return;
    const s = snap;
    const hadFocus = tree.contains(document.activeElement);
    const top = tree.scrollTop;

    // What is busy right now, and for how long.
    const busy = new Map<string, string>();
    if (s.opening) busy.set(s.opening, 'Opening…');
    for (const id of selecting.keys()) busy.set(id, 'Opening…');
    for (const id of s.stopping) busy.set(id, 'Stopping…');
    for (const k of [...firstSeen.keys()]) if (!busy.has(k)) firstSeen.delete(k);
    for (const k of busy.keys()) if (!firstSeen.has(k)) firstSeen.set(k, Date.now());
    clearTimeout(timer);
    const waits = [...busy.keys()].map((k) => SPIN_AFTER - (Date.now() - firstSeen.get(k)!)).filter((w) => w > 0);
    if (waits.length) timer = window.setTimeout(render, Math.min(...waits) + 5);

    const clicked = [...selecting.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]; // the optimistic mark until that click settles
    const shownId = clicked ?? s.showing.sessionId ?? s.showing.pendingId ?? null;

    order = treeOf(filter, collapsed, archivedOpen);
    const rows: HTMLElement[] = [];
    let inArchived = false;
    order.forEach((n) => {
      if (n.kind === 'archived') inArchived = true;
      const level = n.kind === 'row' ? (inArchived ? 3 : 2) : n.kind === 'folder' && n.archived ? 2 : 1;
      const e = nodeEl(n, shownId, busy, level);
      e.dataset.k = keyOf(n);
      e.tabIndex = -1;
      rows.push(e);
    });
    if (!order.some((n) => keyOf(n) === focusKey)) focusKey = order[0] ? keyOf(order[0]) : null;
    rows.find((r) => r.dataset.k === focusKey)?.setAttribute('tabindex', '0');

    // Empty states.
    if (!s.items.length) tree.replaceChildren(welcome());
    else if (!rows.length) tree.replaceChildren(el('div', 'welcome quiet', 'No sessions match this filter.'));
    else tree.replaceChildren(...rows);
    tree.scrollTop = top;
    if (hadFocus) (rows.find((r) => r.dataset.k === focusKey) ?? tree).focus({ preventScroll: true });

    const c = counts(s.items);
    $('filter-dot').hidden = c.needs === 0;
    $('filter-icon').className = `codicon codicon-${filter === 'all' ? 'filter' : 'filter-filled'}`;
    $('filter').title = filter === 'all' ? 'Filter Sessions' : 'Filter Sessions (a filter is on)';
  }

  function welcome(): HTMLElement {
    const w = el('div', 'welcome', 'No sessions in the hub yet.');
    const b = (label: string, id: 'new' | 'attach', cls: string) => { const x = el('button', `btn ${cls}`, label); x.type = 'button'; x.addEventListener('click', () => void hub.act(id, {})); return x; };
    w.append(b('New Session', 'new', ''), b('Attach Existing Chats', 'attach', 'sec'), el('span', 'quiet', 'Sessions you start here or attach show up in this list. Your other chats stay where they are.'));
    return w;
  }

  // ---------- events ----------
  const nodeOf = (t: EventTarget | null): { e: HTMLElement; n: TreeNode } | null => {
    const e = (t as Element | null)?.closest<HTMLElement>('[data-k]');
    const n = e && order.find((x) => keyOf(x) === e.dataset.k);
    return e && n ? { e, n } : null;
  };
  tree.addEventListener('focusin', (ev) => {
    const f = nodeOf(ev.target);
    if (!f) return;
    focusKey = f.e.dataset.k!;
    for (const c of tree.children) (c as HTMLElement).tabIndex = c === f.e ? 0 : -1; // roving tabindex: Tab re-enters at the last row
  });
  tree.addEventListener('click', (ev) => {
    const f = nodeOf(ev.target);
    if (!f) return;
    const btn = (ev.target as Element).closest<HTMLElement>('button.ab');
    if (btn) {
      ev.stopPropagation();
      if (btn.dataset.act === 'newHere' && f.n.kind === 'folder') void host.busy(hub.act('newHere', { folder: f.n.cwd }));
      else if (f.n.kind === 'row') act(btn.dataset.act as ActionId, f.n.item);
      return;
    }
    activate(f.n);
  });
  $('side').addEventListener('contextmenu', (ev) => {
    ev.preventDefault();
    const f = nodeOf(ev.target);
    if (f) menuFor(f.n, { x: ev.clientX, y: ev.clientY });
    else void hub.openMenu({ kind: 'sidebar', anchor: { x: ev.clientX, y: ev.clientY } });
  });
  tree.addEventListener('keydown', (ev) => {
    const f = nodeOf(ev.target);
    if (!f || ev.target !== f.e) return; // keys typed in a row's own button are left alone
    const i = order.indexOf(f.n);
    const go = (j: number) => {
      const n = order[Math.max(0, Math.min(order.length - 1, j))];
      const e = n && [...tree.children].find((c) => (c as HTMLElement).dataset.k === keyOf(n)) as HTMLElement | undefined;
      if (!e) return;
      e.focus();
      e.scrollIntoView({ block: 'nearest' });
    };
    const expandable = f.n.kind === 'folder' || f.n.kind === 'archived';
    const isOpen = f.n.kind === 'folder' ? !f.n.collapsed : f.n.kind === 'archived' ? !f.n.collapsed : false;
    let handled = true;
    switch (ev.key) {
      case 'ArrowDown': go(i + 1); break;
      case 'ArrowUp': go(i - 1); break;
      case 'Home': go(0); break;
      case 'End': go(order.length - 1); break;
      case 'ArrowLeft':
        if (expandable && isOpen) activate(f.n);
        else if (f.n.kind === 'row') { for (let j = i - 1; j >= 0; j--) if (order[j]!.kind !== 'row') { go(j); break; } }
        break;
      case 'ArrowRight':
        if (expandable && !isOpen) activate(f.n);
        else if (expandable && (f.n.kind === 'archived' ? order[i + 1] : order[i + 1]?.kind === 'row')) go(i + 1); // the first child (the folder under Archived, or the first row)
        break;
      case 'Enter': case ' ': activate(f.n); break;
      case 'Delete':
        if (f.n.kind === 'row' && f.n.item.sessionId) act('detach', f.n.item, { confirm: true });
        else if (f.n.kind === 'row' && unusedId(f.n.item)) act('closeNew', f.n.item);
        break;
      case 'ContextMenu': case 'F10': {
        if (ev.key === 'F10' && !ev.shiftKey) { handled = false; break; }
        const at = below(f.e);
        menuFor(f.n, { x: at.x + 24, y: at.y });
        break;
      }
      default: handled = false;
    }
    if (handled) ev.preventDefault();
  });
  // VS Code's scrollbar: the thumb shows while the pointer is over the list (CSS :hover) or it is scrolling.
  let sc: number | undefined;
  tree.addEventListener('scroll', () => { tree.classList.add('scrolling'); clearTimeout(sc); sc = window.setTimeout(() => tree.classList.remove('scrolling'), 700); });

  $('new').addEventListener('click', () => void hub.act('new', {}));
  $('attach').addEventListener('click', () => void hub.act('attach', {}));
  $('filter').addEventListener('click', () => void hub.openMenu({ kind: 'filter', filter, anchor: below($('filter')) }));
  $('more').addEventListener('click', () => void hub.openMenu({ kind: 'more', anchor: below($('more')) }));

  return {
    render(next: HubSnapshot): void { snap = next; render(); },
    redraw: render,
    onUi(a: UiEvent): void {
      if (a === 'collapseAll') setAll(true);
      else if (a === 'expandAll') setAll(false);
      else if (a === 'all' || a === 'needs' || a === 'working') { filter = a; render(); }
    },
    setCollapsed(keys: string[]): void { collapsed = new Set(keys); render(); },
  };
}
