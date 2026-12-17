import fs from 'node:fs';
import path from 'node:path';
import { folderKey } from '../shared/paths.js';

/** wt: the worktree (what VS Code opens); top: the repository's top folder, spelled as the hub's folder is. */
export interface Worktree { wt: string; top: string }

const DRIVE_PATH = /^[A-Za-z]:\\[^:]*$/; // as fileLinkTarget: no UNC or \\?\ (would reach the network), no relative path
const read = (f: string) => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } }; // missing, or a directory

function repoTop(folder: string): string | null {
  for (let dir = path.win32.resolve(folder); ; dir = path.win32.dirname(dir)) {
    if (fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isDirectory()) return dir;
    if (path.win32.dirname(dir) === dir) return null;
  }
}

/**
 * wt, when git registered it as a worktree of the repository holding `folder`, wherever it lies: wt\.git names
 * .git\worktrees\<name>, whose gitdir file names wt\.git back. That rules out a removed worktree, a leftover folder, a
 * submodule and another repository's worktree. It is not a security boundary: the agent can register a worktree anywhere,
 * but it can also start `code` on any folder itself, so following one opens nothing it could not.
 */
export function checkWorktree(wt: string, folder: string): Worktree | null {
  const n = path.win32.normalize(wt);
  if (!DRIVE_PATH.test(n)) return null;
  const top = repoTop(folder);
  if (!top) return null;
  const found = /^gitdir:\s*(.+?)\s*$/m.exec(read(path.join(n, '.git')) ?? '')?.[1];
  const gitdir = found && path.win32.resolve(n, found);
  if (!gitdir || folderKey(path.win32.dirname(gitdir)) !== folderKey(path.join(top, '.git', 'worktrees'))) return null;
  const back = read(path.join(gitdir, 'gitdir'))?.trim();
  return back && folderKey(path.win32.resolve(back)) === folderKey(path.join(n, '.git')) ? { wt: n, top } : null;
}

/** A branch identifies a worktree only when Git has it checked out in exactly one place. */
export function worktreeOnBranch(folder: string, branch: string): string | null {
  const top = repoTop(folder);
  if (!top) return null;
  const head = `ref: refs/heads/${branch}`;
  const git = path.join(top, '.git');
  if (read(path.join(git, 'HEAD'))?.trim() === head) return null;
  const registrations = path.join(git, 'worktrees');
  if (!fs.statSync(registrations, { throwIfNoEntry: false })?.isDirectory()) return null;
  let match: string | null = null;
  for (const name of fs.readdirSync(registrations)) {
    const entry = path.join(registrations, name);
    if (read(path.join(entry, 'HEAD'))?.trim() !== head) continue;
    const gitdir = read(path.join(entry, 'gitdir'))?.trim();
    if (!gitdir || !DRIVE_PATH.test(gitdir.replaceAll('/', '\\'))) continue;
    const wt = checkWorktree(path.win32.dirname(gitdir), top);
    if (!wt) continue;
    if (match) return null;
    match = wt.wt;
  }
  return match;
}

/** The worktree of `folder`'s repository a file (an already validated drive path) lies in: the window it opens in. */
export function worktreeContaining(file: string, folder: string): Worktree | null {
  return worktreeForDirectory(path.win32.dirname(file), folder);
}

export function worktreeForDirectory(directory: string, folder: string): Worktree | null {
  for (let dir = directory; ; dir = path.win32.dirname(dir)) {
    const git = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false });
    if (git?.isDirectory()) return null; // the main checkout, or another repository
    const w = git?.isFile() ? checkWorktree(dir, folder) : null;
    if (w) return w; // a .git file that fails (a submodule inside a worktree) keeps the walk going up
    if (path.win32.dirname(dir) === dir) return null;
  }
}
