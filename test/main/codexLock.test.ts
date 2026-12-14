import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { codexLockState } from '../../src/main/codexLock.js';

const ID = '019b1c2d-3e4f-7a5b-8c6d-7e8f9a0b1c2d';
const errno = (code: string) => Object.assign(new Error(code), { code });

let home: string;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-codexlock-')); });
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }); });

describe('codexLockState', () => {
  it('reads the lock file once and calls it held on EBUSY', () => {
    const reads: unknown[][] = [];
    const state = codexLockState(home, ID, ((...a: unknown[]) => { reads.push(a); throw errno('EBUSY'); }) as unknown as typeof fs.readFileSync);
    expect(state).toBe('held');
    expect(reads).toEqual([[path.join(home, 'thread-writer-locks', `${ID}.lock`)]]);
  });

  it('calls a file that reads a leftover (stale), and leaves it exactly as it was', () => {
    const file = path.join(home, 'thread-writer-locks', `${ID}.lock`);
    fs.mkdirSync(path.dirname(file));
    fs.writeFileSync(file, 'x');
    const before = fs.statSync(file);
    expect(codexLockState(home, ID)).toBe('stale');
    const after = fs.statSync(file);
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
    expect(fs.readdirSync(path.dirname(file))).toEqual([`${ID}.lock`]);
  });

  it('says absent when there is no file or no locks folder, and creates neither', () => {
    expect(codexLockState(home, ID)).toBe('absent');
    expect(fs.readdirSync(home)).toEqual([]);
  });

  it('does not block on a read it cannot classify, and never reads a path built from a bad id', () => {
    expect(codexLockState(home, ID, (() => { throw errno('EACCES'); }) as unknown as typeof fs.readFileSync)).toBe('stale');
    const never = (() => { throw new Error('read'); }) as unknown as typeof fs.readFileSync;
    expect(codexLockState(home, '..\\..\\auth', never)).toBe('absent');
  });
});
