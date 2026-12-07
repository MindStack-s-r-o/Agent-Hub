export type Shortcut = 'new' | 'zoomIn' | 'zoomOut' | 'zoomReset' | 'devtools' | 'openTerminal' | 'menu:file' | 'menu:view' | 'menu:help';

/** Same letter rule as `isBlockedKey`: the typed Latin character, else the physical key (non-Latin layouts). */
const letterOf = (key: string, code: string): string | null =>
  /^[a-z]$/i.test(key) ? key.toLowerCase() : code.startsWith('Key') ? code.slice(3).toLowerCase() : null;

const MENUS: Record<string, Shortcut> = { f: 'menu:file', v: 'menu:view', h: 'menu:help' };

export function hubShortcut(i: { type: string; control: boolean; alt: boolean; shift: boolean; meta: boolean; key: string; code: string; isAutoRepeat?: boolean }): Shortcut | null {
  if (i.type !== 'keyDown' || i.isAutoRepeat || i.meta || i.control === i.alt) return null; // Ctrl+Alt is AltGr
  const letter = letterOf(i.key, i.code);
  if (i.alt) return i.shift || !letter ? null : MENUS[letter] ?? null;
  if (i.code === 'Backquote' && !i.shift) return 'openTerminal';
  if (letter === 'i') return i.shift ? 'devtools' : null;
  // Czech layouts type a dead key or a digit-row symbol, so zoom goes by physical key; Shift is allowed because `+` needs it on many layouts.
  if (['Equal', 'NumpadAdd'].includes(i.code) || i.key === '=' || i.key === '+') return 'zoomIn';
  if (['Minus', 'NumpadSubtract'].includes(i.code) || i.key === '-') return 'zoomOut';
  if (['Digit0', 'Numpad0'].includes(i.code) || i.key === '0') return 'zoomReset';
  return letter === 'n' && !i.shift ? 'new' : null;
}
