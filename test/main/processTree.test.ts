import { describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { chatBoundary, descendants, listProcesses, memoLast } from '../../src/main/processTree.js';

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

describe.runIf(process.platform === 'win32')('listProcesses', () => {
  it('lists this process', async () => {
    const procs = await listProcesses();
    expect(procs.find((p) => p.pid === process.pid)?.ppid).toBe(process.ppid);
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
