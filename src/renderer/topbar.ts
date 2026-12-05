import type { HubSnapshot } from '../shared/types.js';
import type { HubApi, UiEvent } from '../preload/left.js';
import { $, below, el } from './dom.js';

const NAMES = [['file', 'File'], ['view', 'View'], ['help', 'Help']] as const;
type Name = (typeof NAMES)[number][0];

/** App icon, File / View / Help, and the folder of the chat on screen with the Open Folder in VS Code button. */
export function createTopBar(hub: HubApi) {
  const menubar = $('menubar');
  const buttons = new Map<Name, HTMLButtonElement>();
  let openName: Name | null = null; // set when we asked for a menu; main does not tell us when it closes
  let target: { sessionId: string | null; cwd: string } | null = null;

  const mark = () => buttons.forEach((b, n) => { b.classList.toggle('on', n === openName); b.setAttribute('aria-expanded', String(n === openName)); });
  function open(name: Name): void {
    openName = name;
    mark();
    void hub.openMenu({ kind: name, anchor: below(buttons.get(name)!) });
  }
  const close = () => { if (openName) { openName = null; mark(); } };

  for (const [name, label] of NAMES) {
    const b = el('button', 'mb');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('aria-haspopup', 'menu');
    b.setAttribute('aria-expanded', 'false');
    b.setAttribute('aria-label', label);
    // The mnemonic letter is underlined while Alt is held.
    b.append(el('u', undefined, label[0]), label.slice(1));
    b.addEventListener('click', () => open(name));
    // With a menu open the pointer moving over another name switches to it, as in VS Code (only while our page is not focused: the menu has the keyboard).
    b.addEventListener('mouseenter', () => { if (openName && openName !== name && !document.hasFocus()) open(name); });
    buttons.set(name, b);
    menubar.append(b);
  }

  const alt = (down: boolean) => menubar.classList.toggle('alt', down);
  addEventListener('keydown', (e) => { if (e.key === 'Alt' && !e.repeat) alt(true); else if (e.key === 'Escape') close(); });
  addEventListener('keyup', (e) => { if (e.key === 'Alt') alt(false); });
  addEventListener('blur', () => alt(false));
  addEventListener('focus', close);
  addEventListener('mousedown', close);

  $('vscode').addEventListener('click', () => { if (target) void hub.act('openFolder', target.sessionId ? { sessionId: target.sessionId } : { folder: target.cwd }); });

  return {
    alt,
    onUi(a: UiEvent): void { if (a.startsWith('openMenu:')) open(a.slice(9) as Name); },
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
