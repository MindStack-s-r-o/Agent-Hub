import { describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { descendants, listProcesses, memoLast } from '../../src/main/processTree.js';

describe('descendants', () => {
  it('collects the subtree, excluding root and unrelated', () => {
    const procs = [{ pid: 1, ppid: 0, name: 'a' }, { pid: 2, ppid: 1, name: 'b' }, { pid: 3, ppid: 2, name: 'claude.exe' }, { pid: 4, ppid: 9, name: 'c' }];
    expect(descendants(procs, 1)).toEqual(new Set([2, 3]));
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
