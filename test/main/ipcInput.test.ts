import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import { CodexIndex } from '../../src/main/codexIndex.js';
import { allowedFolder, attachCandidates, attachList, fileLinkTarget, resolveAttach } from '../../src/main/ipcInput.js';
import type { AgentId } from '../../src/shared/agents.js';
import type { AgentState, AgentStatus } from '../../src/shared/protocol.js';
import type { SessionMeta } from '../../src/shared/types.js';
import type { CodexMeta } from '../../src/main/codexRollout.js';
import { codexHomeAsking } from './codexHome.js';
import fsp from 'node:fs/promises';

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
  it('offers Codex chats from the extension and the CLI only, in a folder on a drive', () => {
    const c = (sessionId: string, entrypoint: string | null, cwd: string | null = 'C:\\r'): SessionMeta => ({ ...meta(sessionId, cwd), agent: 'codex', entrypoint });
    const metas = [c('vscode', 'vscode'), c('cli', 'cli'), c('exec', 'exec'), c('mcp', 'mcp'), c('subagent', 'subagent'), c('custom', 'custom'),
      c('internal', 'internal'), c('unknown', 'unknown'), c('none', null), c('sdk-cli', 'sdk-cli'), c('wsl', 'vscode', '/home/me/r'), c('nocwd', 'cli', null)];
    expect(attachCandidates(metas, new Set()).map((x) => x.sessionId)).toEqual(['vscode', 'cli']);
  });
  it('hides a full-access cli thread', () => {
    const c = (sessionId: string, entrypoint: string, fullAccess: boolean) => ({ ...meta(sessionId, 'C:\\r'), agent: 'codex', entrypoint, fullAccess }) as CodexMeta;
    expect(attachCandidates([c('cli-full', 'cli', true), c('cli-asks', 'cli', false), c('vscode-full', 'vscode', true), c('vscode-asks', 'vscode', false)], new Set()).map((x) => x.sessionId))
      .toEqual(['cli-asks', 'vscode-asks']);
  });
  it("judges each chat by its own agent's rule", () => {
    // a Claude chat from the Codex-only 'vscode' entrypoint is still Claude's to judge (not sdk-cli: offered)
    expect(attachCandidates([{ ...meta('a', 'C:/a'), entrypoint: 'vscode' }, { ...meta('b', 'C:/b'), agent: 'codex', entrypoint: 'claude-vscode' }], new Set()).map((x) => x.sessionId)).toEqual(['a']);
    expect(attachCandidates([{ ...meta('u', 'C:/u'), agent: 'gemini' as never }], new Set())).toEqual([]);
  });
});

describe('attachList', () => {
  const CODEX_HOME = path.resolve('test/fixtures/codex');
  const claude = (sessionId: string, lastActivity: number): SessionMeta => ({ ...meta(sessionId, 'C:\\Repos\\demo'), entrypoint: 'claude-vscode', lastActivity });
  const claudeChats = [claude('c-new', Date.parse('2026-12-13T12:38:20Z')), claude('c-old', Date.parse('2026-12-13T12:00:00Z'))];
  const ABORTED = '01a26f69-0454-7a50-a422-db18addc894c', NAMED = '01a26f68-f584-77e0-8c73-cdf48fcf4d3c', ERRORS = '01a26f69-06f4-7bf2-98d0-7a7ba85b6abb', KILLED = '01a26f69-8224-7ee3-829a-44294d4a87b9';
  // the fixture's threads all ran with full access, which Attach hides: these ran asking first
  const askingHome = () => codexHomeAsking([ABORTED, NAMED, ERRORS, KILLED]);
  const sources = (codex: CodexIndex) => [
    { agent: 'claude' as const, scan: vi.fn(async () => claudeChats) },
    { agent: 'codex' as const, scan: vi.fn(() => codex.scanAll()) },
  ];

  const codexIs = (state: AgentState) => (a: AgentId): AgentStatus => ({ id: a, version: null, state: a === 'codex' ? state : 'ready' });
  const all = codexIs('ready');

  it('attachList does not scan an agent that cannot start, and scans one that is starting', async () => {
    for (const state of ['missing', 'failed'] as const) {
      const src = sources(new CodexIndex(CODEX_HOME));
      expect(await attachList(src, new Set(), codexIs(state))).toEqual({ items: claudeChats, failed: [], partial: [] });
      expect(src[1].scan).not.toHaveBeenCalled();
    }
    const src = sources(new CodexIndex(await askingHome()));
    const r = await attachList(src, new Set(), codexIs('starting'));
    expect(src[1].scan).toHaveBeenCalledTimes(1);
    expect(r.items.some((m) => m.agent === 'codex')).toBe(true);
  });

  it('with Codex listed, merges both agents into one list, newest first, Codex rules applied', async () => {
    const src = sources(new CodexIndex(await askingHome()));
    const r = await attachList(src, new Set(['c-old', ERRORS]), all);
    expect(r.failed).toEqual([]);
    // the killed chat (12:38:35), Claude's (12:38:20), the named one (12:38:16); the exec run is hidden, ERRORS is in the hub
    expect(r.items.map((m) => [m.agent, m.sessionId])).toEqual([
      ['codex', '01a26f69-8224-7ee3-829a-44294d4a87b9'], ['claude', 'c-new'], ['codex', '01a26f68-f584-77e0-8c73-cdf48fcf4d3c'], ['codex', '01a26f69-0454-7a50-a422-db18addc894c'],
    ]);
    expect(resolveAttach([{ sessionId: '01a26f68-f584-77e0-8c73-cdf48fcf4d3c' }], r.items)).toEqual([{ sessionId: '01a26f68-f584-77e0-8c73-cdf48fcf4d3c', cwd: 'C:\\Repos\\demo', agent: 'codex' }]);
  });

  it("names a source that cannot be read and still lists the other's chats", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = new CodexIndex(() => { throw new Error('no environment'); });
    expect(await attachList(sources(broken), new Set(), all)).toEqual({ items: claudeChats, failed: ['codex'], partial: [] });
    const src = sources(new CodexIndex(await askingHome()));
    src[0].scan.mockRejectedValueOnce(new Error('EACCES'));
    const r = await attachList(src, new Set(), all);
    expect(r.failed).toEqual(['claude']);
    expect(r.items.every((m) => m.agent === 'codex')).toBe(true);
    expect(r.items).toHaveLength(4);
  });

  it('hides the fixture threads, which ran with full access', async () => {
    const r = await attachList(sources(new CodexIndex(CODEX_HOME)), new Set(), all);
    expect(r.items).toEqual(claudeChats);
  });

  it('reports codex as partial when files were unreadable', async () => {
    const home = await askingHome();
    const codex = new CodexIndex(home);
    const withUnreadable = (idx: CodexIndex) => [sources(idx)[0], { agent: 'codex' as const, scan: () => idx.scanAll(), unreadable: () => idx.lastUnreadable }];
    expect((await attachList(withUnreadable(codex), new Set(), all)).partial).toEqual([]);
    await fsp.writeFile(path.join(home, 'sessions', '2026', '12', '13', 'rollout-2026-12-13T21-40-00-01a26f6a-1111-7000-8000-000000000000.jsonl.zst'), 'not zstd');
    const r = await attachList(withUnreadable(codex), new Set(), all);
    expect(r.partial).toEqual(['codex']);
    expect(r.failed).toEqual([]);
    expect(r.items.filter((m) => m.agent === 'codex')).toHaveLength(4);
  });

  it("takes from each source only its own agent's chats", async () => {
    const stray = { ...claude('stray', 1), agent: 'codex' as const, entrypoint: 'vscode' };
    expect((await attachList([{ agent: 'claude', scan: async () => [...claudeChats, stray] }], new Set(), all)).items).toEqual(claudeChats);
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
