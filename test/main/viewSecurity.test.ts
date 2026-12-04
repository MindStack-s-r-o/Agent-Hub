import { describe, expect, it } from 'vitest';
import { allowPermission, classifyNavigation, folderFromUrl, isAllowedSubframe, viewUrl } from '../../src/main/viewSecurity.js';

const O = 'http://127.0.0.1:8123';

describe('viewUrl / folderFromUrl', () => {
  it('builds the serve-web url and round-trips the folder', () => {
    expect(viewUrl(O, 'T', 'C:\\Repos\\Agent Hub')).toBe('http://127.0.0.1:8123/?tkn=T&folder=%2Fc%3A%2FRepos%2FAgent%20Hub');
    expect(folderFromUrl(viewUrl(O, 'T', 'C:\\Repos\\X'), O)).toBe('c:\\Repos\\X');
  });
  it('returns null without a folder, for a foreign origin or garbage', () => {
    expect(folderFromUrl(O + '/?tkn=T', O)).toBeNull();
    expect(folderFromUrl('https://evil.com/?folder=%2Fc%3A%2FX', O)).toBeNull();
    expect(folderFromUrl('not a url', O)).toBeNull();
  });
});

describe('classifyNavigation', () => {
  it('allows same origin with the same folder (case-insensitive) or no folder', () => {
    expect(classifyNavigation(O + '/?folder=%2Fc%3A%2FRepos%2FX', O, 'C:\\Repos\\x')).toEqual({ action: 'allow' });
    expect(classifyNavigation(O + '/stable/out/vs/x.js', O, 'C:\\Repos\\X')).toEqual({ action: 'allow' });
  });
  it('switches folder on same origin with another folder', () => {
    expect(classifyNavigation(O + '/?folder=%2Fc%3A%2FRepos%2FY', O, 'C:\\Repos\\X')).toEqual({ action: 'switchFolder', folder: 'c:\\Repos\\Y' });
  });
  it('sends other http(s) to the browser, including a different port or lookalike host', () => {
    for (const u of ['https://docs.anthropic.com/x', 'http://127.0.0.1:9999/', 'http://127.0.0.1.evil.com:8123/', 'https://127.0.0.1:8123/'])
      expect(classifyNavigation(u, O, 'C:\\X')).toEqual({ action: 'external' });
  });
  it('denies a crafted or invalid folder param instead of passing it on', () => {
    for (const f of ['%2F--install-extension%3Dx', '--x', 'vscode-vfs%3A%2F%2Fx', '', '%2Fnotadrive', 'c%3A%2FX'])
      expect(classifyNavigation(O + '/?folder=' + f, O, 'C:\\X'), f).toEqual({ action: 'deny' });
    expect(folderFromUrl(O + '/?folder=%2F--install-extension%3Dx', O)).toBeNull();
    expect(folderFromUrl(O + '/?folder=', O)).toBeNull();
    expect(folderFromUrl('https://evil.com/?folder=vscode-vfs%3A%2F%2Fx', O)).toBeNull();
  });
  it('denies same-origin urls that would replace the workspace or load an extension path', () => {
    for (const q of ['workspace=%2Fc%3A%2Fx.code-workspace', 'ew=%2Fc%3A%2Fext', 'payload=%5B%5D', 'folder=%2Fc%3A%2FX&ew=1'])
      expect(classifyNavigation(O + '/?' + q, O, 'C:\\X'), q).toEqual({ action: 'deny' });
    expect(classifyNavigation('https://evil.com/?ew=1', O, 'C:\\X')).toEqual({ action: 'external' });
  });
  it('denies everything that is not http(s)', () => {
    for (const u of ['file:///C:/x', 'javascript:alert(1)', 'data:text/html,hi', 'about:blank', 'vscode://x', 'nonsense'])
      expect(classifyNavigation(u, O, 'C:\\X')).toEqual({ action: 'deny' });
  });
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
