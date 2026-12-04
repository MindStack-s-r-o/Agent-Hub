import { folderKey, toServeWebFolderParam } from '../shared/paths.js';

export type NavAction = { action: 'allow' } | { action: 'switchFolder'; folder: string } | { action: 'external' } | { action: 'deny' };

export function viewUrl(origin: string, token: string, folder: string): string {
  return `${origin}/?tkn=${token}&folder=${encodeURIComponent(toServeWebFolderParam(folder))}`;
}

function parse(url: string): URL | null {
  try { return new URL(url); } catch { return null; }
}

/** Only a drive path is a valid folder: `/c:/X` -> `c:\X`. Anything else (`--flag`, `vscode-vfs://…`, empty) is rejected. */
function toFolder(raw: string): string | null {
  const m = /^\/([a-zA-Z]:\/.*)$/.exec(raw);
  return m ? m[1]!.replaceAll('/', '\\') : null;
}

/** `?folder=/c:/X` -> `c:\X`; null when the URL is foreign, unparsable, has no folder or an invalid one. */
export function folderFromUrl(url: string, origin: string): string | null {
  const u = parse(url);
  const raw = u?.origin === origin ? u.searchParams.get('folder') : null;
  return raw === null ? null : toFolder(raw);
}

// Params that would make the workbench open something else or load an extension from a path.
const FORBIDDEN_PARAMS = ['workspace', 'ew', 'payload'];

export function classifyNavigation(url: string, origin: string, viewFolder: string): NavAction {
  const u = parse(url);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return { action: 'deny' };
  if (u.origin !== origin) return { action: 'external' };
  if (FORBIDDEN_PARAMS.some((p) => u.searchParams.has(p))) return { action: 'deny' };
  const raw = u.searchParams.get('folder');
  if (raw === null) return { action: 'allow' };
  const folder = toFolder(raw);
  if (folder === null) return { action: 'deny' };
  return folderKey(folder) === folderKey(viewFolder) ? { action: 'allow' } : { action: 'switchFolder', folder };
}

/** `https://<single-label>.vscode-cdn.net`, default port, no credentials. */
function isCdnOrigin(u: URL): boolean {
  return u.protocol === 'https:' && u.port === '' && !u.username && !u.password && /^[a-z0-9-]+\.vscode-cdn\.net$/.test(u.hostname);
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
