import { agentInfo, canStart, cardNote, noAgentReason, type AgentId } from '../shared/agents.js';
import { folderKey } from '../shared/paths.js';
import { agentIcon } from './agentIcon.js';
import { relTime } from '../shared/listModel.js';
import { BAR_NAMES, clampToWindow, matches, nextSelectable, type OverlayContent } from '../shared/overlay.js';
import type { MessageView, SessionMeta } from '../shared/types.js';
import type { OverlayApi } from '../preload/overlay.js';

declare global { interface Window { overlay: OverlayApi } }

const overlay = window.overlay;
const scrim = document.getElementById('scrim')!;
const msg = document.getElementById('msg')!;
// Everything from data goes in as textContent, never as markup.
const el = (tag: string, cls?: string, text?: string) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};
const icon = (name: string) => { const i = el('i', `codicon codicon-${name}`); i.setAttribute('aria-hidden', 'true'); return i; };
const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

/** The thumb shows while the pointer is over the area (CSS :hover) or it is scrolling. */
function scrollbar(e: HTMLElement) {
  let t: number | undefined;
  e.classList.add('sb');
  e.addEventListener('scroll', () => { e.classList.add('scrolling'); clearTimeout(t); t = window.setTimeout(() => e.classList.remove('scrolling'), 700); });
}

let content: OverlayContent = { kind: 'none' };
let gen = 0; // bumped on every content change: late attachCandidates() answers for an older picker are ignored
let onKey: ((e: KeyboardEvent) => void) | null = null;
let place: (() => void) | null = null; // puts the open menu inside the window again when the view changes size

// ---------- menu ----------
/** Transparent boxes over the top bar's names while a File / View / Help menu is open: the chrome page under this view gets no pointer events. */
function barZones(c: Extract<OverlayContent, { kind: 'menu' }>): HTMLElement[] {
  if (!c.bar) return [];
  const { open, zones } = c.bar;
  return BAR_NAMES.map((name) => {
    const z = el('div', name === open ? 'zone on' : 'zone');
    const b = zones[name];
    z.style.cssText = `left:${b.x}px;top:${b.y}px;width:${b.width}px;height:${b.height}px`;
    z.setAttribute('aria-hidden', 'true');
    if (name === open) z.addEventListener('click', () => overlay.dismiss());
    else z.addEventListener('pointerenter', () => overlay.switchMenu(name));
    return z;
  });
}
function showMenu(c: Extract<OverlayContent, { kind: 'menu' }>): void {
  const menu = el('div', 'menu');
  menu.setAttribute('role', 'menu');
  menu.tabIndex = -1;
  scrollbar(menu);
  const rows: (HTMLElement | null)[] = [];
  let cur = -1;
  const mark = (i: number) => {
    if (i === cur) return;
    rows[cur]?.classList.remove('sel');
    cur = i;
    rows[i]?.classList.add('sel');
    rows[i]?.scrollIntoView({ block: 'nearest' });
  };
  c.entries.forEach((e, i) => {
    let row: HTMLElement | null = null;
    if ('separator' in e) {
      const s = el('div', 'sep');
      s.setAttribute('role', 'separator');
      menu.append(s);
    } else if ('header' in e) {
      menu.append(el('div', 'mi head', e.header));
    } else {
      row = el('div', 'mi');
      row.setAttribute('role', e.checked === undefined ? 'menuitem' : 'menuitemradio');
      if (e.checked !== undefined) row.setAttribute('aria-checked', String(e.checked));
      const chk = el('span', 'chk');
      if (e.checked) chk.append(icon('check'));
      row.append(chk, el('span', 'l', e.label));
      if (e.accel) row.append(el('span', 'k', e.accel));
      row.addEventListener('mousemove', () => mark(i));
      row.addEventListener('click', () => overlay.pick(c.menuId, i));
      menu.append(row);
    }
    rows.push(row);
  });
  scrim.hidden = false;
  scrim.replaceChildren(...barZones(c), menu);
  // Measured once it is in the page, then moved so it stays inside the window. The view may still be changing size
  // when the menu arrives (main sizes it just before sending), so this runs again on every resize.
  place = () => {
    const at = clampToWindow(c.anchor, { w: menu.offsetWidth, h: menu.offsetHeight }, { w: innerWidth, h: innerHeight });
    menu.style.left = `${at.x}px`;
    menu.style.top = `${at.y}px`;
  };
  place();
  menu.focus();
  const go = (m: Parameters<typeof nextSelectable>[2]) => mark(nextSelectable(rows.map(Boolean), cur, m));
  onKey = (e) => {
    if (e.key === 'ArrowDown') go('next');
    else if (e.key === 'ArrowUp') go('prev');
    else if (e.key === 'Home') go('first');
    else if (e.key === 'End') go('last');
    else if (e.key === 'Enter' && cur >= 0) overlay.pick(c.menuId, cur);
    else return;
    e.preventDefault();
  };
}

// ---------- pickers ----------
/** The 600 px box: filter input (plus `extra` beside it), progress line, scrolling list. */
function shell(placeholder: string, label: string, extra: HTMLElement[] = []) {
  const qp = el('div', 'qp');
  qp.setAttribute('role', 'dialog');
  qp.setAttribute('aria-label', label);
  const input = el('input') as HTMLInputElement;
  input.type = 'text';
  input.placeholder = placeholder;
  input.setAttribute('aria-label', placeholder);
  input.spellcheck = false;
  const hd = el('div', 'hd');
  hd.append(input, ...extra);
  const bar = el('div', 'bar');
  const list = el('div', 'list');
  list.setAttribute('role', 'listbox');
  scrollbar(list);
  qp.append(hd, bar, list);
  scrim.hidden = false;
  scrim.replaceChildren(qp);
  input.focus();
  // The highlighted row; up/down wrap around.
  let rows: HTMLElement[] = [];
  let cur = 0;
  const focus = (i: number) => {
    rows[cur]?.classList.remove('f');
    cur = rows.length ? (i + rows.length) % rows.length : 0;
    rows[cur]?.classList.add('f');
    rows[cur]?.scrollIntoView({ block: 'nearest' });
  };
  return {
    input, bar, list,
    setRows: (r: HTMLElement[]) => { rows = r; focus(0); },
    move: (d: number) => focus(cur + d),
    current: () => cur,
  };
}

function row(iconName: string | HTMLElement, name: string, detail: string, right: string, onPick: () => void, tip?: string): HTMLElement {
  const r = el('div', 'it');
  r.setAttribute('role', 'option');
  if (tip) r.title = tip;
  r.append(typeof iconName === 'string' ? icon(iconName) : iconName, el('span', undefined, name), el('span', 'd', detail), el('span', 'r', right));
  r.addEventListener('click', onPick);
  return r;
}

const sameFolder = (a: string, b: string) => folderKey(a) === folderKey(b);

/**
 * The New Session dialog: a workspace (filterable list of recent folders plus Browse…) and the agent to run it on. Settings
 * of the agent itself (model, effort, permissions) are left to the chat: they differ per agent.
 * Keys: typing filters and selects the first match, Up/Down move the selection, Enter starts, Escape closes; Tab reaches
 * the agent choice (arrow keys inside it) and the buttons.
 */
function showNewSession(c: Extract<OverlayContent, { kind: 'new-session' }>): void {
  const dlg = el('div', 'dlg');
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  dlg.setAttribute('aria-labelledby', 'ns-title');
  const title = el('div', 'dlg-title', 'New Session');
  title.id = 'ns-title';
  const x = el('button', 'x') as HTMLButtonElement;
  x.type = 'button';
  x.title = x.ariaLabel = 'Close';
  x.append(icon('close'));
  x.addEventListener('click', () => overlay.dismiss());
  const head = el('div', 'dlg-head');
  head.append(title, x);

  // ----- workspace -----
  const wsLabel = el('label', 'dlg-label', 'Workspace') as HTMLLabelElement;
  wsLabel.id = 'ns-ws-label';
  const input = el('input') as HTMLInputElement;
  input.type = 'text';
  input.id = 'ns-filter';
  input.placeholder = 'Filter folders';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'true');
  input.setAttribute('aria-controls', 'ns-folders');
  input.setAttribute('aria-labelledby', 'ns-ws-label');
  wsLabel.htmlFor = input.id;
  const search = el('div', 'dlg-search');
  search.append(icon('search'), input);
  const list = el('div', 'dlg-list');
  list.id = 'ns-folders';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-labelledby', 'ns-ws-label');
  scrollbar(list);
  const ws = el('div', 'dlg-ws');
  ws.append(search, list);

  // ----- agent -----
  const agLabel = el('div', 'dlg-label', 'Agent');
  agLabel.id = 'ns-agent-label';
  const agents = el('div', 'dlg-agents');
  agents.setAttribute('role', 'radiogroup');
  agents.setAttribute('aria-labelledby', 'ns-agent-label');
  const hint = el('div', 'dlg-hint', noAgentReason(c.agents) ?? 'Model, effort and permissions are set in the chat itself.');

  // ----- buttons -----
  const cancel = el('button', undefined, 'Cancel') as HTMLButtonElement;
  cancel.type = 'button';
  cancel.addEventListener('click', () => overlay.dismiss());
  const start = el('button', 'primary', 'Start Session') as HTMLButtonElement;
  start.type = 'button';
  start.id = 'ns-start';
  const foot = el('div', 'dlg-foot');
  const where = el('div', 'dlg-where');
  foot.append(where, cancel, start);

  dlg.append(head, wsLabel, ws, agLabel, agents, hint, foot);
  scrim.hidden = false;
  scrim.classList.add('dim');
  scrim.replaceChildren(dlg);

  // ----- state -----
  const offered = [...c.folders];
  // Main lists the folder it preselects; should it not, show it on top rather than open with nothing selected.
  if (c.folder !== null && !offered.some((f) => sameFolder(f.cwd, c.folder!))) offered.unshift({ cwd: c.folder, lastActivity: 0 });
  let folder: string | null = c.folder === null ? null : offered.find((f) => sameFolder(f.cwd, c.folder!))!.cwd;
  let onBrowse = false; // Up/Down reached the Browse… row: Enter opens the folder picker (the selected folder stays as it is)
  let agent = c.agents.find((a) => canStart(a.status))?.id ?? null;
  let browsing = false;
  let browsed: string | null = null; // main accepts only the last Browse result besides the folders it offered: a new one replaces it
  let rows: { e: HTMLElement; cwd: string | null }[] = []; // cwd null: the Browse… row

  const sync = () => {
    start.disabled = folder === null || agent === null || browsing;
    where.textContent = folder ?? 'Pick a workspace';
    where.title = folder ?? '';
    where.classList.toggle('none', folder === null);
  };
  const isOn = (r: { cwd: string | null }) => (r.cwd === null ? onBrowse : !onBrowse && folder !== null && sameFolder(r.cwd, folder));
  const topFolder = () => rows.find((r) => r.cwd !== null)?.cwd ?? null;
  const mark = () => {
    let active: HTMLElement | undefined;
    for (const r of rows) {
      const on = isOn(r);
      r.e.classList.toggle('f', on);
      r.e.setAttribute('aria-selected', String(on));
      if (on) active = r.e;
    }
    if (active) { input.setAttribute('aria-activedescendant', active.id); active.scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
    sync();
  };
  const browse = () => {
    if (browsing) return;
    browsing = true;
    sync();
    void overlay.browse().then((f) => {
      browsing = false;
      if (f) {
        onBrowse = false; // a cancelled Browse keeps Browse… as the row Enter acts on, as it is still highlighted
        if (browsed !== null) offered.splice(offered.findIndex((o) => o.cwd === browsed), 1);
        browsed = null;
        if (!offered.some((o) => sameFolder(o.cwd, f))) { offered.unshift({ cwd: f, lastActivity: 0 }); browsed = f; }
        folder = offered.find((o) => sameFolder(o.cwd, f))!.cwd;
        input.value = '';
        draw();
      }
      sync();
      input.focus();
    }, () => { browsing = false; sync(); input.focus(); });
  };
  const draw = () => {
    const hits = offered.filter((f) => matches(input.value, folderName(f.cwd), f.cwd));
    rows = [];
    list.replaceChildren();
    hits.forEach((f, i) => {
      const pick = () => { folder = f.cwd; onBrowse = false; mark(); };
      const r = row('folder', folderName(f.cwd), f.cwd, f.lastActivity ? relTime(f.lastActivity, Date.now()) : '', () => { pick(); input.focus(); }, f.cwd);
      r.id = `ns-f${i}`;
      r.addEventListener('dblclick', () => { pick(); go(); });
      list.append(r);
      rows.push({ e: r, cwd: f.cwd });
    });
    if (!hits.length) list.append(el('div', 'note', offered.length ? 'No matching folders.' : 'No recent folders.'));
    const b = row('folder-opened', 'Browse…', '', 'any folder', browse);
    b.id = 'ns-browse';
    const g = el('div', 'grpl');
    g.append(b);
    list.append(g);
    rows.push({ e: b, cwd: null });
    mark();
  };

  // Agent cards: a radio group with one tab stop; arrow keys move between the available ones.
  const cards: { e: HTMLElement; id: AgentId; ok: boolean }[] = [];
  const paintCards = (focus = false) => {
    for (const k of cards) {
      const on = k.id === agent;
      k.e.setAttribute('aria-checked', String(on));
      k.e.tabIndex = on ? 0 : -1;
      if (on && focus) k.e.focus();
    }
  };
  const pickAgent = (id: AgentId) => { agent = id; paintCards(true); sync(); };
  for (const a of c.agents) {
    const card = el('div', 'card');
    card.setAttribute('role', 'radio');
    const ok = canStart(a.status);
    if (!ok) card.setAttribute('aria-disabled', 'true');
    const note = cardNote(a);
    const txt = el('span', 'txt');
    txt.append(el('span', 'nm', a.label), el('span', 'nt', note.text));
    if (note.tooltip) card.title = note.tooltip;
    card.append(agentIcon(a.id, false), txt, el('span', 'radio'));
    if (ok) card.addEventListener('click', () => pickAgent(a.id));
    else card.addEventListener('mousedown', (e) => e.preventDefault()); // a card that cannot be picked does not take focus either
    cards.push({ e: card, id: a.id, ok });
    agents.append(card);
  }
  paintCards();
  agents.addEventListener('keydown', (e) => {
    const ok = cards.map((k) => k.ok);
    const cur = cards.findIndex((k) => k.id === agent);
    const move = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 'next' : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? 'prev' : null;
    if (move) { e.preventDefault(); e.stopPropagation(); pickAgent(cards[nextSelectable(ok, cur, move)]!.id); }
    else if (e.key === ' ') { e.preventDefault(); e.stopPropagation(); }
  });

  const go = () => {
    if (folder === null || agent === null || browsing) return;
    overlay.newSession(folder, agent);
  };
  start.addEventListener('click', go);
  input.addEventListener('input', () => {
    draw();
    // Typing selects the first match, so Enter starts it; clearing the filter keeps the selection (or takes the top folder).
    if (input.value.trim() || folder === null) folder = topFolder();
    onBrowse = folder === null; // nothing matches (or nothing is listed): Enter browses
    mark();
  });
  draw();
  if (folder === null) folder = topFolder();
  onBrowse = folder === null; // no folder at all: Browse… is the only choice
  mark();
  // Opened from a folder's "+": the workspace is decided, so Enter (on Start) begins at once; otherwise type to find one.
  if (c.fromFolder && folder !== null) start.focus(); else input.focus();

  // Focus stays inside the dialog (aria-modal): Tab from the last control wraps to the first.
  dlg.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const stops = [input, cards.find((k) => k.e.tabIndex === 0)?.e, cancel, start, x].filter((f): f is HTMLElement => !!f && !(f as HTMLButtonElement).disabled);
    const i = stops.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    stops[(i + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
  });
  onKey = (e) => {
    const inList = e.target === input;
    if (inList && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
      // Every row, Browse… (last) included; up/down wrap around.
      const i = rows.findIndex(isOn);
      const n = i < 0 ? (e.key === 'ArrowDown' ? 0 : rows.length - 1) : (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      const r = rows[n]!;
      onBrowse = r.cwd === null;
      if (r.cwd !== null) folder = r.cwd;
      mark();
    } else if (e.key === 'Enter') {
      if ((e.target as Element).closest('[aria-disabled="true"]')) return; // never start from a card that cannot be picked
      if (inList && onBrowse) browse();
      else go();
    } else return;
    e.preventDefault();
  };
}

function showPickerAttach(): void {
  const count = el('span', 'lab', '0 selected');
  const go = el('button', 'primary', 'Attach') as HTMLButtonElement;
  go.type = 'button';
  go.disabled = true;
  const p = shell('Filter chats by title, folder or agent', 'Attach existing chats', [count, go]);
  p.bar.classList.add('on');
  p.list.append(el('div', 'note', 'Reading chats…'));
  const chosen = new Set<string>();
  const boxes = new Map<string, HTMLInputElement>();
  let metas: SessionMeta[] = [];
  let failed: AgentId[] = []; // agents whose chats could not be read; the others' are still listed
  let partial: AgentId[] = []; // agents whose chats were read, less some older files that could not be
  const toggle = (id: string) => {
    if (!chosen.delete(id)) chosen.add(id);
    const cb = boxes.get(id)!;
    cb.checked = chosen.has(id);
    cb.closest('.it')!.setAttribute('aria-selected', String(cb.checked));
    count.textContent = `${chosen.size} selected`;
    go.disabled = chosen.size === 0;
  };
  const attach = () => { if (chosen.size) overlay.attach([...chosen]); };
  const ids: string[] = [];
  const draw = () => {
    const hits = metas.filter((m) => matches(p.input.value, m.title, m.cwd, m.agent));
    const rows: HTMLElement[] = [];
    ids.length = 0;
    boxes.clear();
    for (const m of hits) {
      const cb = el('input') as HTMLInputElement;
      cb.type = 'checkbox';
      cb.tabIndex = -1;
      cb.checked = chosen.has(m.sessionId);
      boxes.set(m.sessionId, cb);
      ids.push(m.sessionId);
      const a = agentInfo(m.agent);
      const r = row(cb, m.title ?? 'Untitled chat', folderName(m.cwd ?? ''), relTime(m.lastActivity, Date.now()), () => toggle(m.sessionId), `${m.cwd ?? ''}\n${a.label}`);
      cb.after(agentIcon(a.id));
      r.setAttribute('aria-selected', String(cb.checked));
      rows.push(r);
    }
    const notes = [...failed.map((a) => `${agentInfo(a).label} chats could not be read.`), ...partial.map((a) => `Some older ${agentInfo(a).label} chats could not be read.`)].map((t) => el('div', 'note', t));
    const empty = rows.length ? [] : metas.length ? ['No matching chats.'] : failed.length ? [] : ['No chats found.'];
    p.list.replaceChildren(...notes, ...rows, ...empty.map((t) => el('div', 'note', t)));
    p.setRows(rows);
  };
  const mine = gen;
  overlay.attachCandidates().then((r) => { if (mine === gen) { metas = r.items; failed = r.failed; partial = r.partial; p.bar.classList.remove('on'); draw(); } }, () => {
    if (mine !== gen) return;
    p.bar.classList.remove('on');
    p.list.replaceChildren(el('div', 'note', 'Could not read the chats.'));
  });
  p.input.addEventListener('input', draw);
  go.addEventListener('click', attach);
  onKey = (e) => {
    if (e.key === 'ArrowDown') p.move(1);
    else if (e.key === 'ArrowUp') p.move(-1);
    else if (e.key === 'Enter') attach();
    // Space types into a filter that has text; it toggles the row only while the filter is empty.
    else if (e.key === ' ' && !p.input.value && ids[p.current()]) toggle(ids[p.current()]);
    else return;
    e.preventDefault();
  };
}

// ---------- message ----------
const LEVEL_ICON = { info: 'info', warning: 'warning', error: 'error' } as const;

/** Never calls focus(): a message must not take the keyboard from the chat. */
function showMessage(m: MessageView | null): void {
  msg.hidden = !m;
  if (!m) return msg.replaceChildren();
  msg.setAttribute('role', m.level === 'error' ? 'alert' : 'status');
  const lvl = icon(LEVEL_ICON[m.level]);
  lvl.classList.add('lvl', `lvl-${m.level}`);
  const x = el('button', 'x') as HTMLButtonElement;
  x.type = 'button';
  x.title = x.ariaLabel = 'Close';
  x.append(icon('close'));
  x.addEventListener('click', () => overlay.closeMessage(m.id));
  const top = el('div', 'top');
  top.append(lvl, el('span', 'text', m.text), x);
  const btns = el('div', 'btns');
  m.actions.forEach((a, i) => {
    const b = el('button', undefined, a) as HTMLButtonElement;
    b.type = 'button';
    b.addEventListener('click', () => overlay.messageAction(m.id, i));
    btns.append(b);
  });
  const ok = el('button', 'primary', 'OK') as HTMLButtonElement;
  ok.type = 'button';
  ok.addEventListener('click', () => overlay.closeMessage(m.id));
  btns.append(ok);
  msg.replaceChildren(top, btns);
}

// ---------- plumbing ----------
/** Size of the message box (0×0 without one), once laid out. The timeout covers a page that is not painting. */
function reportDrawn(): void {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    const r = msg.hidden ? null : msg.getBoundingClientRect();
    overlay.drawn({ width: r ? Math.ceil(r.width) : 0, height: r ? Math.ceil(r.height) : 0 });
  };
  requestAnimationFrame(go);
  setTimeout(go, 100);
}

function showContent(c: OverlayContent): void {
  gen++;
  onKey = null; place = null;
  document.body.classList.toggle('full', c.kind !== 'none');
  scrim.classList.remove('dim');
  if (c.kind === 'none') { scrim.hidden = true; scrim.replaceChildren(); return; }
  if (c.kind === 'menu') showMenu(c);
  else if (c.kind === 'new-session') showNewSession(c);
  else showPickerAttach();
}

overlay.onShow((c, m) => {
  // The same menu or picker sent again (only the message changed) is left alone, so typing and the highlight survive.
  const same = c.kind === content.kind && (c.kind !== 'menu' || c.menuId === (content as typeof c).menuId);
  if (!same) showContent(c);
  content = c;
  showMessage(m);
  reportDrawn();
});

// The view got another size (the window or the zoom changed, or main sized it for this content): re-place the menu and re-measure the message.
addEventListener('resize', () => { place?.(); reportDrawn(); });

// A click outside closes: one that started outside too, so a drag from inside (selecting the filter text) that ends on the
// backdrop keeps the dialog.
let downOnScrim = false;
scrim.addEventListener('mousedown', (e) => { downOnScrim = e.target === scrim; });
scrim.addEventListener('click', (e) => { if (e.target === scrim && downOnScrim) overlay.dismiss(); });
scrim.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.target === scrim) overlay.dismiss(); });
document.addEventListener('keydown', (e) => {
  if (content.kind === 'none') return;
  if (e.key === 'Escape') { e.preventDefault(); overlay.dismiss(); } else if (!(e.target as Element).closest('button')) onKey?.(e); // a focused button handles Enter itself
});
