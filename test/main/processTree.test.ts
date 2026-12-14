import { describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { ancestors, chatBoundary, codexHolder, codexHolderFinder, descendants, listProcesses, memoLast } from '../../src/main/processTree.js';

describe('descendants', () => {
  it('collects the subtree, excluding root and unrelated', () => {
    const procs = [{ pid: 1, ppid: 0, name: 'a' }, { pid: 2, ppid: 1, name: 'b' }, { pid: 3, ppid: 2, name: 'claude.exe' }, { pid: 4, ppid: 9, name: 'c' }];
    expect(descendants(procs, 1)).toEqual(new Set([2, 3]));
  });

  // 10 = this hub's server (the root), 11 = its extension host; `inner` hangs below `via`, and 23 is the inner chat.
  const tree = (via: number, inner: string) => [
    { pid: 10, ppid: 1, name: 'node.exe' }, { pid: 11, ppid: 10, name: 'node.exe' },
    { pid: 12, ppid: 11, name: 'claude.exe' }, { pid: 13, ppid: 12, name: 'bash.exe' }, // a chat running a shell
    { pid: 14, ppid: 10, name: 'node.exe' }, { pid: 15, ppid: 14, name: 'pwsh.exe' }, // the editor's terminal
    { pid: 20, ppid: via, name: inner }, { pid: 21, ppid: 20, name: 'node.exe' }, { pid: 22, ppid: 21, name: 'node.exe' }, { pid: 23, ppid: 22, name: 'claude.exe' },
  ];

  it('keeps the chats of a hub, VS Code or claude started from one of its chats out: the nearest owner wins', () => {
    for (const inner of ['electron.exe', 'MindStack Agent Hub.exe', 'Code.exe', 'Renamed Hub.exe', 'node.exe'])
      expect(descendants(tree(13, inner), 10, chatBoundary)).toEqual(new Set([11, 12, 14, 15]));
  });

  it('keeps the chats of a hub started from its terminal out', () => {
    for (const inner of ['electron.exe', 'ELECTRON.EXE', 'MindStack Agent Hub.exe'])
      expect(descendants(tree(15, inner), 10, chatBoundary)).toEqual(new Set([11, 12, 14, 15, 20]));
  });

  it('gives kill-tree callers the whole subtree', () => {
    expect(descendants(tree(13, 'electron.exe'), 10)).toEqual(new Set([11, 12, 13, 14, 15, 20, 21, 22, 23]));
  });
});

describe('codex.exe boundary and holders', () => {
  const ID = '019b1c2d-3e4f-7a5b-8c6d-7e8f9a0b1c2d';
  it("codex.exe is a boundary: a claude.exe under it is not the hub's", () => {
    const procs = [{ pid: 1, ppid: 0, name: 'node.exe' }, { pid: 2, ppid: 1, name: 'codex.exe' }, { pid: 3, ppid: 2, name: 'claude.exe' }];
    expect(descendants(procs, 1, chatBoundary)).toEqual(new Set([2]));
  });

  it('ancestors walks up to the root, nearest first, and survives a cycle', () => {
    const procs = [{ pid: 1, ppid: 2, name: 'a' }, { pid: 2, ppid: 1, name: 'b' }, { pid: 3, ppid: 2, name: 'c' }];
    expect(ancestors(procs, 3).map((p) => p.pid)).toEqual([2, 1]);
    expect(ancestors(procs, 99)).toEqual([]);
  });

  it('codexHolder finds a codex resume of the id outside the hub tree and classes it by its ancestors', () => {
    const resume = (pid: number, ppid: number) => ({ pid, ppid, name: 'codex.exe', cmd: `"C:\\x\\codex.exe" resume ${ID.toUpperCase()}` });
    const hub = new Set([31, 32]);
    const inCode = [{ pid: 1, ppid: 0, name: 'Code.exe' }, { pid: 2, ppid: 1, name: 'node.exe' }, resume(3, 2)];
    const inCursor = [{ pid: 11, ppid: 0, name: 'Cursor.exe' }, { pid: 12, ppid: 11, name: 'pwsh.exe' }, resume(13, 12)];
    const inTerminal = [{ pid: 21, ppid: 0, name: 'WindowsTerminal.exe' }, { pid: 22, ppid: 21, name: 'pwsh.exe' }, resume(23, 22)];
    const ownedByHub = [{ pid: 31, ppid: 0, name: 'MindStack Agent Hub.exe' }, resume(32, 31)];
    const noCommandLine = [{ pid: 41, ppid: 0, name: 'pwsh.exe' }, { pid: 42, ppid: 41, name: 'codex.exe' }]; // another user's process
    expect(codexHolder(inCode, hub, ID)).toBe('editor');
    expect(codexHolder(inCursor, hub, ID)).toBe('editor');
    expect(codexHolder(inTerminal, hub, ID)).toBe('other');
    expect(codexHolder(ownedByHub, hub, ID)).toBeNull();
    expect(codexHolder(noCommandLine, hub, ID)).toBeNull();
    expect(codexHolder(inCode, hub, '019b1c2d-0000-7a5b-8c6d-7e8f9a0b1c2d')).toBeNull();
    expect(codexHolder([...inTerminal, ...inCode], hub, ID)).toBe('editor'); // one editor among the holders decides
  });

  describe('codexHolderFinder', () => {
    const [A, B, C] = ['aaaaaaaa-0000-4000-8000-000000000000', 'bbbbbbbb-0000-4000-8000-000000000000', 'cccccccc-0000-4000-8000-000000000000'];
    const procs = [{ pid: 1, ppid: 0, name: 'pwsh.exe' }, { pid: 2, ppid: 1, name: 'codex.exe', cmd: `codex.exe resume ${A}` }];
    let clock = 0, lists = 0, failNext = false;
    const finder = () => {
      clock = 0; lists = 0; failNext = false;
      return codexHolderFinder(async () => { lists++; if (failNext) { failNext = false; throw new Error('powershell timed out'); } return { procs, hubPids: new Set<number>() }; }, 5000, () => clock);
    };

    it('lists processes once for the asks of one restore pass, then again after the window', async () => {
      const find = finder();
      expect(await Promise.all([find(B), find(C), find(B)])).toEqual([null, null, null]);
      expect(lists).toBe(1);
      clock = 4000;
      await find(C);
      expect(lists).toBe(1);
      clock = 6000;
      await find(C);
      expect(lists).toBe(2);
    });

    it('looks again after it found a holder, since the user closes it and selects again', async () => {
      const find = finder();
      expect(await find(A)).toBe('other');
      expect(await find(A)).toBe('other');
      expect(lists).toBe(2);
    });

    it('does not keep a failed listing', async () => {
      const find = finder();
      failNext = true;
      await expect(find(B)).rejects.toThrow('powershell timed out');
      expect(await find(B)).toBeNull();
      expect(lists).toBe(2);
    });
  });
});

describe.runIf(process.platform === 'win32')('listProcesses', () => {
  it('lists this process', async () => {
    const procs = await listProcesses();
    expect(procs.find((p) => p.pid === process.pid)?.ppid).toBe(process.ppid);
  });

  it('reads the command line', async () => {
    const procs = await listProcesses();
    expect(procs.find((p) => p.pid === process.pid)?.cmd).toMatch(/node/i);
  });

  it('rejects on timeout', async () => {
    await expect(listProcesses(buildCleanEnv(), 1)).rejects.toThrow(/timed out/);
  });
});

describe('memoLast', () => {
  it('reuses the result while the key is unchanged, runs again on a new key', async () => {
    let n = 0;
    const get = memoLast(async () => ++n);
    expect(await get('a')).toBe(1);
    expect(await get('a')).toBe(1);
    expect(await get('b')).toBe(2);
    expect(await get('a')).toBe(3); // only the last key is kept
  });

  it('shares an in-flight run and drops a failed one', async () => {
    let n = 0;
    const get = memoLast(async () => { n++; if (n === 1) throw new Error('boom'); return n; });
    const [x, y] = await Promise.allSettled([get('a'), get('a')]);
    expect(n).toBe(1);
    expect(x.status).toBe('rejected');
    expect(y.status).toBe('rejected');
    expect(await get('a')).toBe(2);
  });
});
