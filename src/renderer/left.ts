import type { HubSnapshot } from '../shared/types.js';
import type { HubApi } from '../preload/left.js';
import { $ } from './dom.js';
import { mountPerformance } from './performance.js';
import { createSidebar } from './sidebar.js';
import { createTopBar } from './topbar.js';

declare global { interface Window { hub: HubApi } }

const hub = window.hub;
const SHOW_AFTER = 300; // ms: a progress line for work that takes longer than this

let snap: HubSnapshot | null = null;
let progress: string | null = null; // the editor start's latest line
let calls = 0; // select / new-here calls in flight
let barOn = false;
let barTimer: number | undefined;
let seq = 0;

/** The 2 px line under the top bar, over the panel's width: shows 300 ms after a call starts, hides when it settles. */
function syncBar(): void {
  const want = calls > 0 || snap?.opening != null; // main reports the call of a click, and a picker's new session (its pending id), until it settles
  if (!want) { clearTimeout(barTimer); barTimer = undefined; barOn = false; }
  else if (!barOn && barTimer === undefined) barTimer = window.setTimeout(() => { barTimer = undefined; barOn = true; paintBar(); }, SHOW_AFTER);
  paintBar();
}
const paintBar = () => $('panel-line').classList.toggle('on', barOn);
function busy<T>(p: Promise<T>): Promise<T> {
  calls++;
  syncBar();
  return p.finally(() => { calls--; syncBar(); });
}

const sidebar = createSidebar(hub, { busy });
const topbar = createTopBar(hub);
mountPerformance(hub);

/** Behind the editor panel: the engraved mark, and what to do while the editor is not there. */
function paintPanel(): void {
  if (!snap) return;
  const msg = $('panel-msg');
  const note = $('panel-note');
  if (!snap.ready) {
    msg.textContent = 'Starting the editor…';
    msg.prepend(Object.assign(document.createElement('i'), { className: 'codicon codicon-loading codicon-modifier-spin' }));
    note.textContent = progress ?? '';
  } else if (!snap.items.length) {
    msg.replaceChildren('Start a session with ', Object.assign(document.createElement('b'), { textContent: 'New Session' }), ' (Ctrl+N) or bring in an existing chat with ', Object.assign(document.createElement('b'), { textContent: 'Attach Existing Chats' }), '.');
    note.textContent = '';
  } else if (!snap.showing.sessionId && !snap.showing.pendingId) {
    msg.textContent = 'No chat on screen. Select a session.';
    note.textContent = '';
  } else { msg.textContent = ''; note.textContent = ''; }
}

function render(): void {
  if (!snap) return;
  topbar.render(snap);
  sidebar.render(snap);
  paintPanel();
  syncBar();
}

async function refresh(): Promise<void> {
  const mine = ++seq;
  const next = await hub.snapshot();
  if (mine !== seq) return; // a newer answer is on its way
  snap = next;
  render();
}

hub.onChanged(() => void refresh());
hub.onProgress((text) => {
  const done = text === null && progress !== null;
  progress = text;
  if (snap) paintPanel();
  if (done) void refresh(); // the editor is up: the list payload says so
});
hub.onUi((a) => { sidebar.onUi(a); topbar.onUi(a); });
hub.onAlt((down) => topbar.alt(down));

// Sash: the width goes to main, which moves the editor and answers with the width it used, so the two always agree.
const sash = $('sash');
let grab = 0; // where in the sash the pointer went down
hub.onSide((w) => document.documentElement.style.setProperty('--side', `${w}px`));
sash.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  grab = e.clientX - sash.getBoundingClientRect().left;
  sash.setPointerCapture(e.pointerId);
  sash.classList.add('drag');
});
sash.addEventListener('pointermove', (e) => { if (sash.hasPointerCapture(e.pointerId)) hub.setSide(e.clientX - grab); });
sash.addEventListener('lostpointercapture', () => sash.classList.remove('drag'));
sash.addEventListener('dblclick', () => hub.setSide(300)); // SIDEBAR in src/main/layout.ts
void hub.prefs().then((p) => sidebar.setCollapsed(p.collapsed));
setInterval(() => sidebar.redraw(), 60_000); // relative times
void refresh();
