import { describe, expect, it } from 'vitest';
import { buildCleanEnv } from '../../src/main/cleanEnv.js';
import { descendants, listProcesses } from '../../src/main/processTree.js';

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
