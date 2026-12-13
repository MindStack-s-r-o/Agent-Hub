import { describe, expect, it } from 'vitest';
import { allowedFolder, attachCandidates, fileLinkTarget, resolveAttach } from '../../src/main/ipcInput.js';
import type { SessionMeta } from '../../src/shared/types.js';

const ws = [{ cwd: 'C:\\Repos\\demo' }];
const id = '11111111-1111-4111-8111-111111111111';
const meta = (sessionId: string, cwd: string | null): SessionMeta => ({ sessionId, file: 'f', cwd, title: null, entrypoint: null, lastActivity: 0, apiError: false, agent: 'claude' });

describe('allowedFolder', () => {
  it('accepts a known workspace (case, slashes, ..) and the browsed folder', () => {
    expect(allowedFolder('c:/repos/DEMO/', ws, null)).toBe('c:\\repos\\DEMO\\');
    expect(allowedFolder('C:\\Repos\\x\\..\\demo', ws, null)).toBe('C:\\Repos\\demo');
    expect(allowedFolder('D:\\other', ws, 'D:\\other')).toBe('D:\\other');
  });
  it('rejects unknown folders and non drive paths', () => {
    expect(() => allowedFolder('C:\\Windows', ws, null)).toThrow('Unknown folder');
    expect(() => allowedFolder('C:\\Windows', ws, 'D:\\other')).toThrow('Unknown folder');
    expect(() => allowedFolder('\\\\server\\share', ws, '\\\\server\\share')).toThrow('Invalid folder');
    expect(() => allowedFolder(5, ws, null)).toThrow('Invalid folder');
  });
});

describe('resolveAttach', () => {
  it('uses the cwd and agent from the index, not the renderer', () => {
    expect(resolveAttach([{ sessionId: id, cwd: 'C:\\evil', agent: 'codex' }], [meta(id, 'C:\\real')])).toEqual([{ sessionId: id, cwd: 'C:\\real', agent: 'claude' }]);
  });
  it('rejects unknown ids, missing cwd and bad shapes', () => {
    expect(() => resolveAttach([{ sessionId: id }], [])).toThrow('Unknown session');
    expect(() => resolveAttach([{ sessionId: id }], [meta(id, null)])).toThrow('Unknown session');
    expect(() => resolveAttach([null], [meta(id, 'C:\\a')])).toThrow('Unknown session');
    expect(() => resolveAttach('x', [])).toThrow('Invalid sessions');
  });
});

describe('attachCandidates', () => {
  it('hides chats already in the hub, chats without a cwd and sdk-cli chats', () => {
    const m = (sessionId: string, cwd: string | null, entrypoint: string | null) => ({ ...meta(sessionId, cwd), entrypoint });
    const metas = [m('a', 'C:/a', 'claude-vscode'), m('b', 'C:/b', 'cli'), m('c', null, 'cli'), m('d', 'C:/d', 'sdk-cli'), m('e', 'C:/e', null)];
    expect(attachCandidates(metas, new Set(['a'])).map((x) => x.sessionId)).toEqual(['b', 'e']);
  });
  it('hides sdk-cli chats from Attach', () => {
    expect(attachCandidates([{ ...meta('x', 'C:/x'), entrypoint: 'sdk-cli' }], new Set())).toEqual([]);
  });
});

describe('fileLinkTarget', () => {
  const files = ['C:\\r\\a.ts', 'C:\\r\\my file&%x.ts', 'C:\\r\\w.code-workspace', 'C:\\r\\W.CODE-WORKSPACE'];
  const isFile = (p: string) => files.some((f) => f.toLowerCase() === p.toLowerCase());

  it('accepts an existing file on a drive path, normalized, characters verbatim', () => {
    expect(fileLinkTarget('C:\\r\\a.ts', isFile)).toBe('C:\\r\\a.ts');
    expect(fileLinkTarget('c:/r/a.ts', isFile)).toBe('c:\\r\\a.ts');
    expect(fileLinkTarget('C:\\r\\my file&%x.ts', isFile)).toBe('C:\\r\\my file&%x.ts');
  });

  it('refuses missing files, workspace files, streams, UNC, relative paths and non-strings', () => {
    for (const bad of ['C:\\r\\w.code-workspace', 'C:\\r\\W.CODE-WORKSPACE', 'C:\\r\\a.ts:stream', '\\\\host\\share\\a.ts',
      '\\\\?\\C:\\r\\a.ts', 'r\\a.ts', '-C:\\x', '', 42, undefined]) {
      expect(() => fileLinkTarget(bad, () => true), String(bad)).toThrow('Refused path');
    }
    expect(() => fileLinkTarget('C:\\r\\missing.ts', isFile)).toThrow('Refused path');
  });
});
