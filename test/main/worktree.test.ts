import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { checkWorktree, worktreeContaining } from '../../src/main/worktree.js';
import { addWorktree, makeRepo } from './repoFixture.js';

let root: string;
let r: Awaited<ReturnType<typeof makeRepo>>;
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-wt-'));
  r = await makeRepo(root);
});

describe('checkWorktree', () => {
  it('accepts a worktree git registered inside the repository, also from a subfolder of it', async () => {
    expect(checkWorktree(r.wt, r.repo)).toEqual({ wt: r.wt, top: r.repo });
    await fs.mkdir(path.join(r.repo, 'pkg'));
    expect(checkWorktree(r.wt, path.join(r.repo, 'pkg'))).toEqual({ wt: r.wt, top: r.repo });
  });

  it('refuses a main checkout, a worktree of another repository, and a folder outside any repository', async () => {
    const other = await makeRepo(path.join(root, 'o'));
    expect(checkWorktree(other.repo, r.repo)).toBeNull();
    expect(checkWorktree(other.wt, r.repo)).toBeNull();
    expect(checkWorktree(r.wt, root)).toBeNull();
  });

  it('refuses a removed worktree whose folder was left behind', async () => {
    await fs.rm(r.entry, { recursive: true });
    expect(checkWorktree(r.wt, r.repo)).toBeNull();
  });

  it('refuses a forged .git file whose entry does not point back at it', async () => {
    const forged = path.join(r.repo, 'forged');
    await fs.mkdir(forged);
    await fs.writeFile(path.join(forged, '.git'), `gitdir: ${r.entry}\n`);
    expect(checkWorktree(forged, r.repo)).toBeNull();
  });

  it('accepts a registered worktree outside the repository', async () => {
    const outside = path.join(root, 'outside');
    await addWorktree(r.repo, outside);
    expect(checkWorktree(outside, r.repo)).toEqual({ wt: outside, top: r.repo });
  });

  it('refuses a submodule inside a worktree (its gitdir is deeper than .git\\worktrees)', async () => {
    const sub = path.join(r.wt, 'sub');
    const entry = path.join(r.entry, 'modules', 'sub');
    await fs.mkdir(entry, { recursive: true });
    await fs.mkdir(sub);
    await fs.writeFile(path.join(sub, '.git'), `gitdir: ${entry}\n`);
    expect(checkWorktree(sub, r.repo)).toBeNull();
  });

  it('refuses UNC, \\\\?\\ and relative paths without touching them', () => {
    for (const p of ['\\\\host\\share\\w', '\\\\?\\C:\\w', 'repo\\w', 'C:w']) expect(checkWorktree(p, r.repo)).toBeNull();
  });
});

describe('worktreeContaining', () => {
  it('finds the worktree a file lies in, through a submodule inside it, and nothing for the main checkout or outside', async () => {
    const sub = path.join(r.wt, 'sub');
    await fs.mkdir(path.join(sub, 'src'), { recursive: true });
    await fs.writeFile(path.join(sub, '.git'), `gitdir: ${path.join(r.entry, 'modules', 'sub')}\n`);
    expect(worktreeContaining(path.join(r.wt, 'src', 'a.ts'), r.repo)?.wt).toBe(r.wt);
    expect(worktreeContaining(path.join(sub, 'src', 'a.ts'), r.repo)?.wt).toBe(r.wt);
    expect(worktreeContaining(path.join(r.repo, 'src', 'a.ts'), r.repo)).toBeNull();
    expect(worktreeContaining(path.join(root, 'a.ts'), r.repo)).toBeNull();
  });
});
