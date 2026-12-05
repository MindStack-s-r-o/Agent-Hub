import type { HubSnapshot } from '../shared/types.js';
import type { HubApi, UiEvent } from '../preload/left.js';
import { $, el } from './dom.js';

const NAMES = [['file', 'File'], ['view', 'View'], ['help', 'Help']] as const;
type Name = (typeof NAMES)[number][0];

/** App icon, File / View / Help, and the folder of the chat on screen with the Open Folder in VS Code button. */
export function createTopBar(hub: HubApi) {
  const menubar = $('menubar');
  const buttons = new Map<Name, HTMLButtonElement>();
  let target: { sessionId: string | null; cwd: string } | null = null;

  const box = (n: Name) => { const r = buttons.get(n)!.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }; };
  // The open menu covers this page, so the overlay draws the hover zones over the names (and the highlight) from these boxes.
  function open(name: Name): void {
    const b = box(name);
    void hub.openMenu({ kind: name, anchor: { x: b.x, y: b.y + b.height }, bar: { file: box('file'), view: box('view'), help: box('help') } });
  }

  for (const [name, label] of NAMES) {
    const b = el('button', 'mb');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-label', label);
    // The mnemonic letter is underlined while Alt is held.
    b.append(el('u', undefined, label[0]), label.slice(1));
    // Opens on press, as a native menu bar does; click still serves Enter / Space (detail 0 = not a pointer click).
    b.addEventListener('pointerdown', (e) => { if (e.button === 0) open(name); });
    b.addEventListener('click', (e) => { if (e.detail === 0) open(name); });
    buttons.set(name, b);
    menubar.append(b);
  }

  const alt = (down: boolean) => menubar.classList.toggle('alt', down);
  addEventListener('keydown', (e) => { if (e.key === 'Alt' && !e.repeat) alt(true); });
  addEventListener('keyup', (e) => { if (e.key === 'Alt') alt(false); });
  addEventListener('blur', () => alt(false));

  $('vscode').addEventListener('click', () => { if (target) void hub.act('openFolder', target.sessionId ? { sessionId: target.sessionId } : { folder: target.cwd }); });

  return {
    alt,
    onUi(a: UiEvent): void {
      if (a.startsWith('openMenu:')) open(a.slice(9) as Name);
      // shortcut: sent once when the download finishes; a reloaded panel loses the dot (the Help menu item stays right).
      if (a === 'updateReady') { const h = buttons.get('help')!; h.classList.add('update'); h.setAttribute('aria-label', 'Help, update ready'); }
    },
    render(snap: HubSnapshot): void {
      const s = snap.showing;
      const item = snap.items.find((i) => (s.sessionId && i.sessionId === s.sessionId) || (s.pendingId && i.pendingId === s.pendingId));
      target = item ? { sessionId: item.sessionId, cwd: item.cwd } : null;
      $('where').hidden = !item;
      if (item) {
        $('folder').textContent = item.workspaceName;
        $('where').title = item.cwd;
      }
      $('vscode').hidden = !item || !snap.vsCode;
    },
  };
}
