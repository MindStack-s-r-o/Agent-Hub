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

function showPickerNew(c: Extract<OverlayContent, { kind: 'picker-new' }>): void {
  const p = shell('Pick a folder for the new session', 'New session');
  const acts: (() => void)[] = [];
  const browse = () => { void overlay.browse().then((f) => { if (f) overlay.newSession(f); }); };
  const draw = () => {
    const hits = c.folders.filter((f) => matches(p.input.value, folderName(f.cwd), f.cwd));
    const rows: HTMLElement[] = [];
    acts.length = 0;
    p.list.replaceChildren();
    if (hits.length) p.list.append(el('div', 'sub', 'recent folders'));
    for (const f of hits) {
      const go = () => overlay.newSession(f.cwd);
      rows.push(row('folder', folderName(f.cwd), f.cwd, relTime(f.lastActivity, Date.now()), go, f.cwd));
      acts.push(go);
    }
    const browseRow = row('folder-opened', 'Browse…', '', 'any folder', browse);
    const group = el('div', hits.length ? 'grpl' : undefined);
    group.append(browseRow);
    p.list.append(...rows, group);
    acts.push(browse);
    p.setRows([...rows, browseRow]);
  };
  p.input.addEventListener('input', draw);
  draw();
  onKey = (e) => {
    if (e.key === 'ArrowDown') p.move(1);
    else if (e.key === 'ArrowUp') p.move(-1);
    else if (e.key === 'Enter') acts[p.current()]?.();
    else return;
    e.preventDefault();
  };
}

function showPickerAttach(): void {
  const count = el('span', 'lab', '0 selected');
  const go = el('button', 'primary', 'Attach') as HTMLButtonElement;
  go.type = 'button';
  go.disabled = true;
  const p = shell('Filter chats by title or folder', 'Attach existing chats', [count, go]);
  p.bar.classList.add('on');
  p.list.append(el('div', 'note', 'Reading chats…'));
  const chosen = new Set<string>();
  const boxes = new Map<string, HTMLInputElement>();
  let metas: SessionMeta[] = [];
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
    const hits = metas.filter((m) => matches(p.input.value, m.title, m.cwd));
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
      const r = row(cb, m.title ?? 'Untitled chat', folderName(m.cwd ?? ''), relTime(m.lastActivity, Date.now()), () => toggle(m.sessionId), m.cwd ?? undefined);
      r.setAttribute('aria-selected', String(cb.checked));
      rows.push(r);
    }
    p.list.replaceChildren(...(rows.length ? rows : [el('div', 'note', metas.length ? 'No matching chats.' : 'No chats found.')]));
    p.setRows(rows);
  };
  const mine = gen;
  overlay.attachCandidates().then((m) => { if (mine === gen) { metas = m; p.bar.classList.remove('on'); draw(); } }, () => {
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
  if (c.kind === 'none') { scrim.hidden = true; scrim.replaceChildren(); return; }
  if (c.kind === 'menu') showMenu(c);
  else if (c.kind === 'picker-new') showPickerNew(c);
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

scrim.addEventListener('click', (e) => { if (e.target === scrim) overlay.dismiss(); });
scrim.addEventListener('contextmenu', (e) => { e.preventDefault(); if (e.target === scrim) overlay.dismiss(); });
document.addEventListener('keydown', (e) => {
  if (content.kind === 'none') return;
  if (e.key === 'Escape') { e.preventDefault(); overlay.dismiss(); } else if (!(e.target as Element).closest('button')) onKey?.(e); // a focused button handles Enter itself
});
