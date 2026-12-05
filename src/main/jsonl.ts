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

/** Reads only the head and tail of a session file; never the whole of a large one. */
export async function readSessionMeta(
  file: string,
  opts: { headBytes?: number; tailBytes?: number } = {},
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
    const title = last(tail, 'custom-title', 'customTitle') ?? last(head, 'custom-title', 'customTitle')
      ?? last(tail, 'ai-title', 'aiTitle') ?? last(head, 'ai-title', 'aiTitle')
      ?? (last(tail, 'last-prompt', 'lastPrompt') ?? last(head, 'last-prompt', 'lastPrompt'))?.slice(0, 80) ?? null;
    // A failed API call (limit, login, server) is written as a synthetic assistant record; the next prompt supersedes it.
    const lastTurn = [...head, ...tail].findLast((r) => r.type === 'user' || r.type === 'assistant');
    const apiError = lastTurn?.isApiErrorMessage === true;
    return { sessionId: path.basename(file, '.jsonl'), file, cwd: first('cwd'), title, entrypoint: first('entrypoint'), lastActivity: mtimeMs, apiError };
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}
