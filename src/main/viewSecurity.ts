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

/** Ctrl+W / Ctrl+F4 would close the editor holding the chat; Ctrl+N opens an untitled editor beside it and Ctrl+Shift+N a new window; the hub list is the only way to switch chats. */
// `code` is the physical key, so other keyboard layouts are covered; AltGr is Ctrl+Alt on Windows (Czech AltGr+W types '|'), so `alt` lets it through.
export function isBlockedKey(input: { type: string; control: boolean; alt: boolean; shift: boolean; code: string }): boolean {
  return input.type === 'keyDown' && input.control && !input.alt && (input.code === 'KeyW' || input.code === 'F4' || input.code === 'KeyN');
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
