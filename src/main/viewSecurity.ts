export type NavAction = { action: 'allow' } | { action: 'external' } | { action: 'deny' };

/** The one view is an empty window: no folder, no workspace. */
export function viewUrl(origin: string, token: string): string {
  return `${origin}/?tkn=${token}&ew=true`;
}

function parse(url: string): URL | null {
  try { return new URL(url); } catch { return null; }
}

// Params that would make the workbench open a folder or a workspace, or load an extension from a path.
const FORBIDDEN_PARAMS = ['folder', 'workspace', 'payload'];

export function classifyNavigation(url: string, origin: string): NavAction {
  const u = parse(url);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return { action: 'deny' };
  if (u.origin !== origin) return { action: 'external' };
  if (FORBIDDEN_PARAMS.some((p) => u.searchParams.has(p))) return { action: 'deny' };
  // The workbench's own page must be the empty window; other same-origin paths (assets) may omit `ew`.
  const ew = u.searchParams.get('ew');
  if (ew === null ? u.pathname === '/' : ew !== 'true') return { action: 'deny' };
  return { action: 'allow' };
}

const CTRL_LETTERS = new Set(['a', 'c', 'v', 'x', 'z', 'y', 'd', 'f']); // select all, copy, paste, cut, undo, redo, dictation, find in the chat
const CTRL_CODES = new Set(['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'Enter']); // text editing and navigation in the chat input

/**
 * Allow list for the editor view (true = drop the key before VSCodium sees it; it covers the chat's webview frame too):
 * - Meta, and every Ctrl/Alt chord not listed below, would reach VS Code commands (palette, terminal, close/new editor, switch editor, menus).
 * - F1-F12 open the palette and the like; typing, Esc, Tab, arrows, Home/End, PageUp/Down and Shift+those pass.
 * - Ctrl+Alt is AltGr on Windows (Czech `@`, `{`): only a typed non-ASCII-letter character or a dead key passes; Ctrl+Alt+arrows (move the chat to another group) and Ctrl+Alt+B/I (layouts without an AltGr mapping report the base letter) drop.
 * - Alt+Enter is the newline in the chat input; Alt+F4 and Alt+Space belong to Windows (close, system menu).
 * - Ctrl+A/C/V/X/Z/Y/D/F, Ctrl+arrows/Home/End/Backspace/Delete/Enter are the chat's own shortcuts; Ctrl+Shift passes only redo (Z) and the same movement keys, never X/C/D/Y (Extensions, terminal, Debug).
 * Letters are judged by the typed character when Latin (QWERTZ: code KeyY types Z), else by the physical key (non-Latin layouts).
 */
export function isBlockedKey(input: { type: string; control: boolean; alt: boolean; shift: boolean; meta: boolean; key: string; code: string }): boolean {
  if (input.type !== 'keyDown') return false;
  if (input.meta) return true;
  const { control, alt, shift, key, code } = input;
  if (!control && !alt) return /^F([1-9]|1[0-2])$/.test(code);
  if (control && alt) return !(key === 'Dead' || (key.length === 1 && !/^[a-z]$/i.test(key)));
  if (alt) return !['Enter', 'NumpadEnter', 'F4', 'Space'].includes(code); // Alt+F4 closes the window, Alt+Space is the system menu; neither is bound in the workbench
  const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : code.startsWith('Key') ? code.slice(3).toLowerCase() : null;
  if (letter) return shift ? letter !== 'z' : !CTRL_LETTERS.has(letter);
  return !CTRL_CODES.has(code === 'NumpadEnter' ? 'Enter' : code);
}

/** `https://<single-label>.vscode-cdn.net`, default port, no credentials. */
function isCdnOrigin(u: URL): boolean {
  return u.protocol === 'https:' && u.port === '' && !u.username && !u.password && /^[a-z0-9-]+\.vscode-cdn\.net$/.test(u.hostname);
}

export type CdnRequest =
  | { kind: 'file'; name: string; headers: Record<string, string> } // answer with <server>\out\vs\workbench\contrib\webview\browser\pre\<name>
  | { kind: 'notfound' }
  | { kind: 'other' }; // not a vscode-cdn host: the network

// The workbench loads chat iframes from https://<hash>.vscode-cdn.net/<quality>/<commit>/out/vs/workbench/contrib/webview/browser/pre/<file>
// and the CDN's copy does not match VSCodium's build (spike 3b/3c), so the hub answers those itself (R6).
const PRE_FILE = /\/out\/vs\/workbench\/contrib\/webview\/browser\/pre\/([a-z-]+\.(html|js))$/;

export function mapCdnRequest(url: string): CdnRequest {
  const u = parse(url);
  if (!u || !isCdnOrigin(u)) return { kind: 'other' };
  const m = PRE_FILE.exec(u.pathname); // `..%2f` stays encoded in pathname and `..` segments are already folded: neither fits [a-z-]+
  if (!m) return { kind: 'notfound' };
  const name = m[1]!;
  const headers: Record<string, string> = { 'Content-Type': m[2] === 'html' ? 'text/html' : 'text/javascript' };
  if (name === 'service-worker.js') headers['Service-Worker-Allowed'] = '/';
  return { kind: 'file', name, headers };
}

/** The seed view only writes settings into IndexedDB: its websocket to the server is cancelled so it never gets an extension host. */
export function shouldCancelSocket(webContentsId: number | undefined, seedId: number | null): boolean {
  return seedId !== null && webContentsId === seedId;
}

// about:blank/srcdoc and blob: frames inherit the origin of the (already vetted) frame that created them.
export function isAllowedSubframe(url: string, origin: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  const u = parse(url);
  if (!u) return false;
  const o = u.protocol === 'blob:' ? parse(u.origin) : u; // a blob url's origin is its inner origin ('null' when opaque)
  return !!o && o.protocol !== 'blob:' && (o.origin === origin || isCdnOrigin(o));
}

export function allowPermission(permission: string, requestingOrigin: string, serverOrigin: string): boolean {
  const u = parse(requestingOrigin);
  if (!u) return false;
  if (permission === 'clipboard-read') return u.origin === serverOrigin;
  if (permission === 'clipboard-sanitized-write') return u.origin === serverOrigin || isCdnOrigin(u);
  return false;
}
