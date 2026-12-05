import fs from 'node:fs/promises';
import path from 'node:path';

/** Registers `wt` as worktree `name` of `repo` the way git does: wt\.git -> .git\worktrees\<name>, whose gitdir file points back. */
export async function addWorktree(repo: string, wt: string, name = path.basename(wt)): Promise<string> {
  const entry = path.join(repo, '.git', 'worktrees', name);
  await fs.mkdir(entry, { recursive: true });
  await fs.mkdir(wt, { recursive: true });
  await fs.writeFile(path.join(wt, '.git'), `gitdir: ${entry.replaceAll('\\', '/')}\n`);
  await fs.writeFile(path.join(entry, 'gitdir'), `${path.join(wt, '.git').replaceAll('\\', '/')}\n`);
  return entry;
}

/** A repository at <root>\repo with a git-registered worktree at repo\.claude\worktrees\wt. */
export async function makeRepo(root: string): Promise<{ repo: string; wt: string; entry: string }> {
  const repo = path.join(root, 'repo');
  const wt = path.join(repo, '.claude', 'worktrees', 'wt');
  return { repo, wt, entry: await addWorktree(repo, wt) };
}
