import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionMeta } from '../shared/types.js';

type Rec = Record<string, unknown>;

function parseLines(text: string): Rec[] {
  const out: Rec[] = [];
  for (const line of text.split('\n')) {
    try { const r = JSON.parse(line); if (r && typeof r === 'object') out.push(r); } catch { /* partial or garbage line */ }
  }
  return out;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const last = (recs: Rec[], type: string, key: string) =>
  recs.findLast((r) => r.type === type && str(r[key]))?.[key] as string | undefined;

export interface WorktreeLink {
  raw: string;
  line?: number;
  worktreeForBranch: (branch: string) => string | null;
}

/** Use the branch from the reply that contained the clicked destination, when all matches agree. */
function branchForLink(recs: Rec[], { raw, line }: WorktreeLink): string | null {
  const file = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const target = line === undefined ? file : `${file}#L${line}(?:-L?\\d+)?`;
  const destination = new RegExp(`\\]\\((?:${target}|<${target}>)\\)`, 'i');
  let branch: string | null = null;
  for (const rec of recs) {
    if (rec.type !== 'assistant') continue;
    const content = (rec.message as Rec | undefined)?.content;
    if (!Array.isArray(content) || !content.some((block) => block?.type === 'text' && typeof block.text === 'string' && destination.test(block.text))) continue;
    const found = str(rec.gitBranch);
    if (!found || (branch && branch !== found)) return null;
    branch = found;
  }
  return branch;
}

/**
 * The worktree the chat is in now: the path in the newest worktree-state record (null once it exited, or none found).
 * The newest one can lie ~1 MB back during a turn, so the tail read doubles until a record turns up; never the head,
 * whose record may be long superseded. If no state was recorded, a file link can use the branch of its reply.
 */
export async function readWorktree(file: string, opts: {
  startBytes?: number; maxBytes?: number; link?: WorktreeLink;
} = {}): Promise<string | null> {
  const maxBytes = opts.maxBytes ?? 8 * 1024 * 1024;
  let fh;
  try {
    fh = await fs.open(file, 'r');
    const { size } = await fh.stat();
    for (let len = opts.startBytes ?? 256 * 1024; ; len *= 2) {
      const start = Math.max(0, size - Math.min(len, maxBytes));
      const buf = Buffer.alloc(size - start);
      const { bytesRead } = await fh.read(buf, 0, buf.length, start);
      const text = buf.toString('utf8', 0, bytesRead);
      const recs = parseLines(start > 0 ? text.slice(text.indexOf('\n') + 1) : text);
      const rec = recs.findLast((r) => r.type === 'worktree-state');
      if (rec) return str((rec.worktreeSession as Rec | null)?.worktreePath);
      if (start === 0 || len >= maxBytes) {
        if (!opts.link) return null;
        const branch = branchForLink(recs, opts.link);
        return branch ? opts.link.worktreeForBranch(branch) : null;
      }
    }
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

/** Reads only the head and tail of a Claude session file; never the whole of a large one. */
export async function readSessionMeta(
  file: string,
  opts: { headBytes?: number; tailBytes?: number; titleFor?: (sessionId: string) => string | undefined } = {},
): Promise<SessionMeta | null> {
  const headBytes = opts.headBytes ?? 64 * 1024;
  const tailBytes = opts.tailBytes ?? 256 * 1024;
  let fh;
  try {
    fh = await fs.open(file, 'r');
    const { size, mtimeMs } = await fh.stat();
    const read = async (pos: number, len: number) => {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh!.read(buf, 0, len, pos);
      return buf.toString('utf8', 0, bytesRead);
    };
    const head = parseLines(await read(0, Math.min(size, headBytes)));
    let tail: Rec[] = [];
    if (size > headBytes) {
      const start = Math.max(0, size - tailBytes);
      const text = await read(start, size - start);
      // a chunk that starts mid-file begins with a partial line: drop it
      tail = parseLines(start > 0 ? text.slice(text.indexOf('\n') + 1) : text);
    }
    const first = (key: string) => [...head, ...tail].map((r) => str(r[key])).find(Boolean) ?? null;
    // /rename writes custom-title; Claude keeps appending ai-title after it, so the custom one wins regardless of order.
    // VS Code's Agents window writes no title to the transcript; its own title ranks just below /rename.
    const sessionId = path.basename(file, '.jsonl');
    const title = last(tail, 'custom-title', 'customTitle') ?? last(head, 'custom-title', 'customTitle')
      ?? opts.titleFor?.(sessionId)
      ?? last(tail, 'ai-title', 'aiTitle') ?? last(head, 'ai-title', 'aiTitle')
      ?? (last(tail, 'last-prompt', 'lastPrompt') ?? last(head, 'last-prompt', 'lastPrompt'))?.slice(0, 80) ?? null;
    // A failed API call (limit, login, server) is written as a synthetic assistant record; the next prompt supersedes it.
    const lastTurn = [...head, ...tail].findLast((r) => r.type === 'user' || r.type === 'assistant');
    const apiError = lastTurn?.isApiErrorMessage === true;
    // Not the mtime: Claude appends untimestamped bookkeeping (last-prompt, cost-state) when it leaves a chat, which would
    // move that chat's folder to the top whenever the user switches chats. A big file's head turns are old: tail only.
    // shortcut: a tail with no turn in it (huge api-request-blob lines) falls back to the mtime; read further back like readWorktree if those chats still jump.
    const turnTimes = (size > headBytes ? tail : head)
      .filter((r) => r.type === 'user' || r.type === 'assistant').map((r) => Date.parse(String(r.timestamp))).filter((t) => !isNaN(t));
    const lastActivity = turnTimes.length ? Math.max(...turnTimes) : mtimeMs;
    return { sessionId, agent: 'claude', file, cwd: first('cwd'), title, entrypoint: first('entrypoint'), lastActivity, apiError };
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}
