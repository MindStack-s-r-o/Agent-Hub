import { describe, expect, it } from 'vitest';
import { matchNewChatFromJsonl, matchNewChats, type PendingChat } from '../../src/main/newChatCapture.js';
import type { RunningSession, SessionMeta } from '../../src/shared/types.js';

const run = (pid: number, sessionId: string, cwd: string): RunningSession =>
  ({ pid, sessionId, cwd, entrypoint: 'claude-vscode', status: 'idle', updatedAt: 0 });
const meta = (sessionId: string, cwd: string | null, lastActivity: number, entrypoint: string | null = 'claude-vscode'): SessionMeta =>
  ({ sessionId, file: '', cwd, title: null, entrypoint, lastActivity, apiError: false, agent: 'claude' });

const P: PendingChat[] = [{ pendingId: 'p1', folder: 'C:\\Repos\\Demo', requestedAt: 100, agent: 'claude' }];
const R = [run(10, 'S-hub', 'c:\\repos\\demo\\'), run(99, 'S-native', 'c:\\Repos\\Demo')];

describe('matchNewChats', () => {
  it('binds a hub pid to the pending chat, ignoring non-hub pids', () => {
    expect(matchNewChats(P, R, new Set([10]), new Set())).toEqual([{ pendingId: 'p1', sessionId: 'S-hub', cwd: 'c:\\repos\\demo\\' }]);
  });

  it('returns unmatched hub sessions with pendingId null', () => {
    expect(matchNewChats([], R, new Set([10]), new Set())).toEqual([{ pendingId: null, sessionId: 'S-hub', cwd: 'c:\\repos\\demo\\' }]);
  });

  it('adopts only chats of Claude\'s extension: not a claude, claude -p or SDK script run in a hub terminal', () => {
    for (const entrypoint of ['cli', 'sdk-cli', 'sdk-ts', 'sdk-py', null]) {
      const other = { ...run(10, 'S-other', 'C:\\Repos\\Demo'), entrypoint };
      expect(matchNewChats(P, [other], new Set([10]), new Set())).toEqual([]);
      expect(matchNewChats([], [other], new Set([10]), new Set())).toEqual([]);
    }
  });

  it('never returns known sessions', () => {
    expect(matchNewChats(P, R, new Set([10]), new Set(['S-hub']))).toEqual([]);
  });

  it('pairs oldest pending with registry order, each pending once', () => {
    const pending: PendingChat[] = [
      { pendingId: 'late', folder: 'C:\\Repos\\Demo', requestedAt: 200, agent: 'claude' },
      { pendingId: 'early', folder: 'c:/repos/demo', requestedAt: 100, agent: 'claude' },
    ];
    const running = [run(1, 'A', 'C:\\Repos\\Demo'), run(2, 'B', 'C:\\Repos\\Demo'), run(3, 'C', 'C:\\Repos\\Demo')];
    expect(matchNewChats(pending, running, new Set([1, 2, 3]), new Set())).toEqual([
      { pendingId: 'early', sessionId: 'A', cwd: 'C:\\Repos\\Demo' },
      { pendingId: 'late', sessionId: 'B', cwd: 'C:\\Repos\\Demo' },
      { pendingId: null, sessionId: 'C', cwd: 'C:\\Repos\\Demo' },
    ]);
  });

  it('returns a duplicated sessionId once, bound to the oldest pending only', () => {
    const pending: PendingChat[] = [
      { pendingId: 'p1', folder: 'C:\Repos\Demo', requestedAt: 100, agent: 'claude' },
      { pendingId: 'p2', folder: 'C:\Repos\Demo', requestedAt: 200, agent: 'claude' },
    ];
    const running = [run(1, 'S', 'C:\Repos\Demo'), run(2, 'S', 'C:\Repos\Demo')];
    expect(matchNewChats(pending, running, new Set([1, 2]), new Set())).toEqual([{ pendingId: 'p1', sessionId: 'S', cwd: 'C:\Repos\Demo' }]);
  });

  it('returns a duplicated sessionId once with pendingId null', () => {
    const running = [run(1, 'S', 'C:\Repos\Demo'), run(2, 'S', 'C:\Repos\Demo')];
    expect(matchNewChats([], running, new Set([1, 2]), new Set())).toEqual([{ pendingId: null, sessionId: 'S', cwd: 'C:\Repos\Demo' }]);
  });

  it('a non-hub duplicate does not hide the hub entry', () => {
    const running = [run(99, 'S', 'C:\Repos\Demo'), run(1, 'S', 'C:\Repos\Demo')];
    expect(matchNewChats([], running, new Set([1]), new Set())).toEqual([{ pendingId: null, sessionId: 'S', cwd: 'C:\Repos\Demo' }]);
    expect(matchNewChats([], running.reverse(), new Set([1]), new Set())).toHaveLength(1);
  });

  it("never offers another agent's pending chat to Claude's registry, even when it is older", () => {
    const pending: PendingChat[] = [
      { pendingId: 'codex', folder: 'C:\\Repos\\Demo', requestedAt: 50, agent: 'codex' },
      { pendingId: 'claude', folder: 'C:\\Repos\\Demo', requestedAt: 100, agent: 'claude' },
    ];
    const running = [run(1, 'A', 'C:\\Repos\\Demo'), run(2, 'B', 'C:\\Repos\\Demo')];
    expect(matchNewChats(pending, running, new Set([1, 2]), new Set())).toEqual([
      { pendingId: 'claude', sessionId: 'A', cwd: 'C:\\Repos\\Demo' },
      { pendingId: null, sessionId: 'B', cwd: 'C:\\Repos\\Demo' },
    ]);
    expect(matchNewChats([pending[0]], running.slice(0, 1), new Set([1]), new Set())).toEqual([{ pendingId: null, sessionId: 'A', cwd: 'C:\\Repos\\Demo' }]);
  });

  it('does not bind across folders', () => {
    expect(matchNewChats(P, [run(1, 'X', 'C:\\Repos\\Other')], new Set([1]), new Set())).toEqual([{ pendingId: null, sessionId: 'X', cwd: 'C:\\Repos\\Other' }]);
  });
});

describe('matchNewChatFromJsonl', () => {
  it('matches a fresh vscode session in the folder', () => {
    expect(matchNewChatFromJsonl(P[0], [meta('J', 'c:/repos/demo', 150)], new Set())).toBe('J');
  });

  it('rejects older activity, known, other entrypoint, other folder, null cwd', () => {
    const metas = [meta('old', 'c:/repos/demo', 50), meta('known', 'c:/repos/demo', 150), meta('cli', 'c:/repos/demo', 150, 'cli'),
      meta('print', 'c:/repos/demo', 150, 'sdk-cli'), meta('other', 'c:/repos/x', 150), meta('nocwd', null, 150)];
    expect(matchNewChatFromJsonl(P[0], metas, new Set(['known']))).toBeNull();
  });

  it("binds no Claude transcript to another agent's pending chat, and no other agent's transcript to Claude's", () => {
    const codex: PendingChat = { ...P[0], agent: 'codex' };
    expect(matchNewChatFromJsonl(codex, [meta('J', 'c:/repos/demo', 150)], new Set())).toBeNull();
    expect(matchNewChatFromJsonl(P[0], [{ ...meta('X', 'c:/repos/demo', 150), agent: 'codex' }], new Set())).toBeNull();
  });

  it('picks the newest candidate', () => {
    expect(matchNewChatFromJsonl(P[0], [meta('a', 'c:/repos/demo', 150), meta('b', 'c:/repos/demo', 300)], new Set())).toBe('b');
  });
});
