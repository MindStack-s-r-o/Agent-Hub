import { folderKey, toServeWebFolderParam } from '../shared/paths.js';

export type NavAction = { action: 'allow' } | { action: 'switchFolder'; folder: string } | { action: 'external' } | { action: 'deny' };

export function viewUrl(origin: string, token: string, folder: string): string {
  return `${origin}/?tkn=${token}&folder=${encodeURIComponent(toServeWebFolderParam(folder))}`;
}

function parse(url: string): URL | null {
  try { return new URL(url); } catch { return null; }
}

/** `?folder=/c:/X` -> `c:\X`; null when the URL is foreign, unparsable or has no folder. */
export function folderFromUrl(url: string, origin: string): string | null {
  const u = parse(url);
  const f = u?.origin === origin ? u.searchParams.get('folder') : null;
  return f ? f.replace(/^\//, '').replaceAll('/', '\\') : null;
}

export function classifyNavigation(url: string, origin: string, viewFolder: string): NavAction {
  const u = parse(url);
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return { action: 'deny' };
  if (u.origin !== origin) return { action: 'external' };
  const folder = folderFromUrl(url, origin);
  if (folder === null || folderKey(folder) === folderKey(viewFolder)) return { action: 'allow' };
  return { action: 'switchFolder', folder };
}

/** `https://<single-label>.vscode-cdn.net`, default port, no credentials. */
function isCdnOrigin(u: URL): boolean {
  return u.protocol === 'https:' && u.port === '' && !u.username && !u.password && /^[a-z0-9-]+\.vscode-cdn\.net$/.test(u.hostname);
}

export function isAllowedSubframe(url: string, origin: string): boolean {
  const u = parse(url);
  return !!u && (u.origin === origin || isCdnOrigin(u));
}

export function allowPermission(permission: string, requestingOrigin: string, serverOrigin: string): boolean {
  const u = parse(requestingOrigin);
  if (!u) return false;
  if (permission === 'clipboard-read') return u.origin === serverOrigin;
  if (permission === 'clipboard-sanitized-write') return u.origin === serverOrigin || isCdnOrigin(u);
  return false;
}
