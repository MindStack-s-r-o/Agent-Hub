import { describe, expect, it } from 'vitest';
import { allowPermission, classifyNavigation, isAllowedSubframe, isBlockedKey, mapCdnRequest, shouldCancelSocket, viewUrl } from '../../src/main/viewSecurity.js';

const O = 'http://127.0.0.1:8123';

describe('viewUrl', () => {
  it('opens the empty window', () => {
    expect(viewUrl(O, 'T')).toBe('http://127.0.0.1:8123/?tkn=T&ew=true');
  });
});

describe('classifyNavigation', () => {
  it('allows the view url and other plain same-origin urls', () => {
    expect(classifyNavigation('http://127.0.0.1:8123/?tkn=x&ew=true', O)).toEqual({ action: 'allow' });
    expect(classifyNavigation(O + '/stable/out/vs/x.js', O)).toEqual({ action: 'allow' });
  });
  it('denies the workbench page without ew=true; assets may omit it', () => {
    for (const u of [O + '/', O + '/?tkn=x', O + '/?folder=']) expect(classifyNavigation(u, O), u).toEqual({ action: 'deny' });
    expect(classifyNavigation(O + '/stable-abc/static/x.js', O)).toEqual({ action: 'allow' });
  });
  it('sends other http(s) to the browser, including a different port or lookalike host', () => {
    for (const u of ['https://docs.anthropic.com/x', 'http://127.0.0.1:9999/', 'http://127.0.0.1.evil.com:8123/', 'https://127.0.0.1:8123/'])
      expect(classifyNavigation(u, O)).toEqual({ action: 'external' });
  });
  it('denies same-origin urls that would open a folder, a workspace or an extension path', () => {
    for (const q of ['tkn=x&ew=false', 'ew=1', 'ew=%2Fc%3A%2Fext', 'folder=%2Fc%3A%2FX', 'folder=', 'workspace=%2Fc%3A%2Fx.code-workspace', 'payload=%5B%5D', 'ew=true&folder=%2Fc%3A%2FX'])
      expect(classifyNavigation(O + '/?' + q, O), q).toEqual({ action: 'deny' });
    expect(classifyNavigation('https://evil.com/?ew=1&folder=x', O)).toEqual({ action: 'external' });
  });
  it('has no folder switching', () => {
    expect(classifyNavigation(O + '/?folder=%2Fc%3A%2FRepos%2FY', O).action).not.toBe('switchFolder');
  });
  it('denies everything that is not http(s)', () => {
    for (const u of ['file:///C:/x', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'vscode://x', 'nonsense'])
      expect(classifyNavigation(u, O)).toEqual({ action: 'deny' });
  });
});

describe('shouldCancelSocket', () => {
  it('cancels only the seed views sockets, and nothing while there is no seed view', () => {
    expect(shouldCancelSocket(7, 7)).toBe(true);
    expect(shouldCancelSocket(8, 7)).toBe(false);
    expect(shouldCancelSocket(undefined, 7)).toBe(false);
    expect(shouldCancelSocket(7, null)).toBe(false);
    expect(shouldCancelSocket(undefined, null)).toBe(false);
  });
});

describe('isBlockedKey', () => {
  type Mods = Partial<{ type: string; control: boolean; alt: boolean; shift: boolean; meta: boolean }>;
  const k = (code: string, key: string, o: Mods = {}) =>
    ({ type: 'keyDown', control: false, alt: false, shift: false, meta: false, code, key, ...o });
  const C: Mods = { control: true };
  const CS: Mods = { control: true, shift: true };
  const CA: Mods = { control: true, alt: true };
  const pass: [string, ReturnType<typeof k>][] = [
    ['letter', k('KeyA', 'a')], ['Shift+letter', k('KeyA', 'A', { shift: true })],
    ['Enter', k('Enter', 'Enter')], ['Shift+Enter', k('Enter', 'Enter', { shift: true })], ['Escape', k('Escape', 'Escape')],
    ['Tab', k('Tab', 'Tab')], ['Shift+Tab', k('Tab', 'Tab', { shift: true })], ['ArrowUp', k('ArrowUp', 'ArrowUp')],
    ['PageDown', k('PageDown', 'PageDown')], ['Backspace', k('Backspace', 'Backspace')], ['dead key', k('Equal', 'Dead')],
    ...['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyY', 'KeyD', 'KeyF'].map((c): [string, ReturnType<typeof k>] => [`Ctrl+${c}`, k(c, c.slice(3).toLowerCase(), C)]),
    ['Ctrl+Backspace', k('Backspace', 'Backspace', C)], ['Ctrl+ArrowLeft', k('ArrowLeft', 'ArrowLeft', C)],
    ['Ctrl+Shift+ArrowRight', k('ArrowRight', 'ArrowRight', CS)], ['Ctrl+Shift+Home', k('Home', 'Home', CS)],
    ['Ctrl+NumpadEnter', k('NumpadEnter', 'Enter', C)],
    ['Ctrl+Shift+Z', k('KeyZ', 'Z', CS)], ['QWERTZ redo (code KeyY, key Z)', k('KeyY', 'Z', CS)],
    ['non-Latin layout Ctrl+C (by code)', k('KeyC', 'с', C)],
    ['AltGr @', k('KeyV', '@', CA)], ['AltGr dead', k('Digit2', 'Dead', CA)],
    ['Alt+F4', k('F4', 'F4', { alt: true })], ['Alt+Space', k('Space', ' ', { alt: true })],
    ['Alt+Enter', k('Enter', 'Enter', { alt: true })], ['Alt+Shift+Enter', k('Enter', 'Enter', { alt: true, shift: true })],
    ['F13', k('F13', 'F13')], ['F1 keyUp', k('F1', 'F1', { type: 'keyUp' })], ['char event', k('KeyA', 'a', { type: 'char' })],
  ];
  const drop: [string, ReturnType<typeof k>][] = [
    ['F1', k('F1', 'F1')], ['F5', k('F5', 'F5')], ['Shift+F10', k('F10', 'F10', { shift: true })],
    ['Ctrl+Shift+P', k('KeyP', 'P', CS)], ['Ctrl+P', k('KeyP', 'p', C)], ['Ctrl+,', k('Comma', ',', C)],
    ['Ctrl+`', k('Backquote', '`', C)], ['Ctrl+K', k('KeyK', 'k', C)], ['Ctrl+J', k('KeyJ', 'j', C)],
    ['Ctrl+R', k('KeyR', 'r', C)], ['Ctrl+W', k('KeyW', 'w', C)], ['Ctrl+F4', k('F4', 'F4', C)], ['Ctrl+N', k('KeyN', 'n', C)],
    ['Ctrl+Tab', k('Tab', 'Tab', C)], ['Ctrl+PageDown', k('PageDown', 'PageDown', C)],
    ['Ctrl+Shift+X', k('KeyX', 'X', CS)], ['Ctrl+Shift+C', k('KeyC', 'C', CS)], ['Ctrl+Shift+D', k('KeyD', 'D', CS)],
    ['QWERTZ Debug Console (code KeyZ, key Y)', k('KeyZ', 'Y', CS)], ['US Debug Console (code KeyY, key Y)', k('KeyY', 'Y', CS)],
    ['Ctrl+PageUp', k('PageUp', 'PageUp', C)], ['F12', k('F12', 'F12')],
    ['Ctrl+Alt+ArrowLeft', k('ArrowLeft', 'ArrowLeft', CA)], ['Ctrl+Alt+B (US layout, base char)', k('KeyB', 'b', CA)],
    ['Ctrl+Shift+Alt+L', k('KeyL', 'L', { control: true, shift: true, alt: true })], ['Alt+Y', k('KeyY', 'y', { alt: true })], ['Alt+F', k('KeyF', 'f', { alt: true })],
    ['Meta+A', k('KeyA', 'a', { meta: true })],
  ];
  it.each(pass)('lets through %s', (_n, i) => expect(isBlockedKey(i)).toBe(false));
  it.each(drop)('drops %s', (_n, i) => expect(isBlockedKey(i)).toBe(true));
});

describe('isAllowedSubframe', () => {
  it('allows the server origin and https cdn labels', () => {
    expect(isAllowedSubframe(O + '/x', O)).toBe(true);
    expect(isAllowedSubframe('https://0abc.vscode-cdn.net/stable/x/index.html', O)).toBe(true);
  });
  it('allows about:blank/srcdoc and blob urls of the server or a cdn origin', () => {
    for (const u of ['about:blank', 'about:srcdoc', 'blob:' + O + '/1-2', 'blob:https://0abc.vscode-cdn.net/1-2'])
      expect(isAllowedSubframe(u, O), u).toBe(true);
  });
  it('rejects lookalikes, non-https cdn, other ports and bad schemes', () => {
    for (const u of ['https://vscode-cdn.net.evil.com/', 'https://evilvscode-cdn.net/', 'https://a.b.vscode-cdn.net/', 'https://vscode-cdn.net/',
      'http://0abc.vscode-cdn.net/', 'https://0abc.vscode-cdn.net:8443/', 'https://vscode-cdn.net@evil.com/', 'https://x.vscode-cdn.net@evil.com/',
      'http://127.0.0.1:9999/', 'javascript:1', 'data:text/html,x', 'file:///C:/x', 'about:config', 'about:blank#x', 'blob:null/abc',
      'blob:https://evil.com/abc', 'blob:http://0abc.vscode-cdn.net/abc', 'blob:blob:http://127.0.0.1:8123/abc', 'nonsense'])
      expect(isAllowedSubframe(u, O), u).toBe(false);
  });
});

describe('chat iframe origin (VSCodium 1.143, spike 3b)', () => {
  const CHAT = 'https://0pfnmjomn046sbhj441eguurdqb580n3chpfqo6b7inlrtcj4ftb.vscode-cdn.net/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/index.html?id=1&parentId=1';
  it('allows exactly the recorded origin: https, a single hash label under vscode-cdn.net, default port', () => {
    expect(isAllowedSubframe(CHAT, O)).toBe(true);
    expect(isAllowedSubframe(CHAT.replace('https:', 'http:'), O)).toBe(false);
    expect(isAllowedSubframe(CHAT.replace('.vscode-cdn.net', '.vscode-cdn.net:8443'), O)).toBe(false);
    expect(isAllowedSubframe(CHAT.replace('.vscode-cdn.net', '.evil.com'), O)).toBe(false);
    expect(isAllowedSubframe(CHAT.replace('0pfnmjomn046', 'a.0pfnmjomn046'), O)).toBe(false);
    expect(isAllowedSubframe('https://localhost:8124/', O)).toBe(false);
  });
});

describe('mapCdnRequest', () => {
  const PRE = '/insider/ef65ac1ba57f57f2a3961bfe94aa20481caca4c6/out/vs/workbench/contrib/webview/browser/pre/';
  const H = 'https://0abc.vscode-cdn.net';
  it('serves the three pre/ files with their content types', () => {
    expect(mapCdnRequest(`${H}${PRE}index.html?id=1`)).toEqual({ kind: 'file', name: 'index.html', headers: { 'Content-Type': 'text/html' } });
    expect(mapCdnRequest(`${H}${PRE}fake.html`)).toEqual({ kind: 'file', name: 'fake.html', headers: { 'Content-Type': 'text/html' } });
    expect(mapCdnRequest(`${H}${PRE}service-worker.js`)).toEqual({
      kind: 'file', name: 'service-worker.js', headers: { 'Content-Type': 'text/javascript', 'Service-Worker-Allowed': '/' },
    });
  });
  it('rejects traversal and anything outside the pre/ folder with 404', () => {
    for (const p of [`${PRE}..%2findex.html`, `${PRE}%2e%2e%2findex.html`, `${PRE}..%5cindex.html`, `${PRE}sub/index.html`, `${PRE}index.html/x`,
      `${PRE}x.css`, `${PRE}index.html.exe`, `${PRE}`, '/insider/abc/out/vs/workbench/workbench.js', '/'])
      expect(mapCdnRequest(H + p), p).toEqual({ kind: 'notfound' });
    // '..' segments are folded by the URL parser before the rule sees them
    expect(mapCdnRequest(`${H}${PRE}../../../../../../../../secret.js`)).toEqual({ kind: 'notfound' });
  });
  it('leaves other hosts to the network, even with a matching path, and lookalike cdn hosts are not served', () => {
    for (const h of ['https://example.com', 'https://vscode-cdn.net.evil.com', 'https://evilvscode-cdn.net', 'https://a.b.vscode-cdn.net', 'https://vscode-cdn.net', 'https://x.vscode-cdn.net:8443'])
      expect(mapCdnRequest(`${h}${PRE}index.html`), h).toEqual({ kind: 'other' });
    expect(mapCdnRequest('not a url')).toEqual({ kind: 'other' });
  });
});

describe('allowPermission', () => {
  it('clipboard-read only for the server origin', () => {
    expect(allowPermission('clipboard-read', O, O)).toBe(true);
    expect(allowPermission('clipboard-read', 'https://0abc.vscode-cdn.net', O)).toBe(false);
  });
  it('clipboard-sanitized-write for the server and cdn origins only', () => {
    expect(allowPermission('clipboard-sanitized-write', 'https://0abc.vscode-cdn.net', O)).toBe(true);
    expect(allowPermission('clipboard-sanitized-write', O, O)).toBe(true);
    expect(allowPermission('clipboard-sanitized-write', 'https://vscode-cdn.net.evil.com', O)).toBe(false);
    expect(allowPermission('clipboard-sanitized-write', 'http://0abc.vscode-cdn.net', O)).toBe(false);
    expect(allowPermission('clipboard-sanitized-write', '', O)).toBe(false);
  });
  it('denies everything else', () => {
    for (const p of ['media', 'geolocation', 'notifications', 'openExternal', 'fullscreen']) expect(allowPermission(p, O, O)).toBe(false);
  });
});
