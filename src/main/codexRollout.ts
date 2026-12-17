import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import type { SessionMeta } from '../shared/types.js';
import { fileLinkDestination } from './ipcInput.js';

type Rec = Record<string, unknown>;

/**
 * How the newest turn in a rollout ended. Codex opens a turn with `task_started` and closes it with `task_complete` (with
 * an `error` field when the model call failed) or `turn_aborted`. 'open' is a turn that is running now or was cut off
 * (a killed app-server writes no closing record); null is no turn in what was read.
 */
export type CodexTurn = 'complete' | 'error' | 'aborted' | 'open' | null;

export interface CodexMeta extends SessionMeta {
  agent: 'codex';
  /** `session_meta.payload.source`: 'vscode', 'cli', 'exec', 'mcp', or the kind of an object source ('subagent', 'custom', …). */
  source: string | null;
  /** Who wrote it: 'codex_vscode' marks the extension (every app-server thread has source 'vscode', whoever drives it). */
  originator: string | null;
  parentThreadId: string | null;
  forkedFromId: string | null;
  /** The first message the user typed, one line, at most 80 characters: the title when Codex has no name for the thread. */
  prompt: string | null;
  lastTurn: CodexTurn;
  /** The newest `turn_context` (the tail's, else the head's) has approval `never` and no sandbox: the thread can do anything unasked. */
  fullAccess: boolean;
}

/** `rollout-<local time>-<thread id>.jsonl`, or `.jsonl.zst` once Codex compressed it. Only the id is taken from the name. */
export const ROLLOUT_FILE = /^rollout-.*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl(\.zst)?$/i;

/**
 * An instant from an agent file: an ISO date-time that names its zone (`Z` or an offset). A zone-less one is skipped,
 * not read as local time: Codex writes UTC with `Z`, so one without is not what we think it is.
 */
export function instant(v: unknown): number | null {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/i.test(v)) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
}

function parseLines(text: string): Rec[] {
  const out: Rec[] = [];
  for (const line of text.split('\n')) {
    try { const r = JSON.parse(line); if (r && typeof r === 'object' && !Array.isArray(r)) out.push(r); } catch { /* partial or garbage line */ }
  }
  return out;
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown): Rec | null => (v && typeof v === 'object' && !Array.isArray(v) ? v as Rec : null);
const eventType = (r: Rec) => (r.type === 'event_msg' ? str(obj(r.payload)?.type) : null);

// Rollouts that name no source (none seen so far) are told apart by who wrote them.
const ORIGINATOR_SOURCE: Record<string, string> = { codex_vscode: 'vscode', codex_cli_rs: 'cli', 'codex-tui': 'cli', codex_exec: 'exec' };

/** A string source as written; an object one (`{"subagent": …}`, `{"custom": …}`) by its kind. */
function sourceOf(p: Rec): string | null {
  const s = p.source;
  if (typeof s === 'string') return s || null;
  const o = obj(s);
  if (o) return Object.keys(o)[0]?.toLowerCase() ?? null;
  const by = str(p.originator);
  return by ? ORIGINATOR_SOURCE[by] ?? null : null;
}

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim().slice(0, 80) || null;

/**
 * What the user typed. Not "the first message with role user": Codex also writes its own text as user messages
 * (`<environment_context>`, `<turn_aborted>`). The `item_completed` UserMessage event is the typed message; a user
 * response item whose kinds are all `user.text` is the same text; `user_message` is how older Codex wrote it.
 */
function promptOf(r: Rec): string | null {
  const p = obj(r.payload);
  if (!p) return null;
  const texts = (content: unknown, key: string) =>
    Array.isArray(content) ? content.map((c) => str(obj(c)?.[key])).filter((t): t is string => !!t).join('\n') : '';
  if (r.type === 'event_msg' && p.type === 'item_completed' && obj(p.item)?.type === 'UserMessage') return oneLine(texts(obj(p.item)!.content, 'text'));
  if (r.type === 'event_msg' && p.type === 'user_message') return oneLine(str(p.message) ?? '');
  if (r.type === 'response_item' && p.type === 'message' && p.role === 'user') {
    const kinds = obj(p.internal_chat_message_metadata_passthrough)?.content_item_kinds;
    if (Array.isArray(kinds) && kinds.length && kinds.every((k) => k === 'user.text')) return oneLine(texts(p.content, 'text'));
  }
  return null;
}

/** The state of the newest turn in `recs` (in file order). */
function lastTurnOf(recs: Rec[]): CodexTurn {
  let turn: CodexTurn = null;
  for (const r of recs) {
    switch (eventType(r)) {
      case 'task_started': case 'turn_started': turn = 'open'; break;
      // An older Codex may write a separate `error` event before closing the turn; it counts for that turn.
      case 'error': turn = 'error'; break;
      case 'task_complete': case 'turn_complete': turn = obj(r.payload)?.error || turn === 'error' ? 'error' : 'complete'; break;
      case 'turn_aborted': turn = 'aborted'; break;
    }
  }
  return turn;
}

interface Source { size: number; mtimeMs: number; read(pos: number, len: number): Promise<string> }

async function withSource<T>(file: string, maxZstBytes: number, fn: (src: Source) => Promise<T>): Promise<T | null> {
  let fh;
  try {
    fh = await fs.open(file, 'r');
    const { size, mtimeMs } = await fh.stat();
    if (file.toLowerCase().endsWith('.zst')) {
      // A compressed rollout is decompressed whole in memory, both sides capped (32 MB by default).
      if (size > maxZstBytes) return null;
      const packed = Buffer.alloc(size);
      await fh.read(packed, 0, size, 0);
      const buf = zlib.zstdDecompressSync(packed, { maxOutputLength: maxZstBytes });
      return await fn({ size: buf.length, mtimeMs, read: async (pos, len) => buf.toString('utf8', pos, pos + len) });
    }
    return await fn({ size, mtimeMs, read: async (pos, len) => {
      const buf = Buffer.alloc(len);
      const { bytesRead } = await fh!.read(buf, 0, len, pos);
      return buf.toString('utf8', 0, bytesRead);
    } });
  } catch {
    return null;
  } finally {
    await fh?.close();
  }
}

function driveDirectory(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let directory = value;
  if (/^file:\/\/\/[A-Za-z]:\//i.test(value)) {
    try { directory = fileURLToPath(value); } catch { return null; }
  }
  return /^[A-Za-z]:[\\/][^:]*$/.test(directory) ? path.win32.normalize(directory) : null;
}

/** Working directories recorded for the turn that wrote a file link. The destination must identify a single turn. */
export async function readCodexLinkDirectories(file: string, raw: string, line?: number): Promise<string[]> {
  const destination = fileLinkDestination(raw, line);
  return await withSource(file, 32 * 1024 * 1024, async (src) => {
    const start = Math.max(0, src.size - 8 * 1024 * 1024);
    const text = await src.read(start, src.size - start);
    const dirs = new Map<string, Set<string>>();
    let matchedTurn: string | null = null;
    for (const r of parseLines(start > 0 ? text.slice(text.indexOf('\n') + 1) : text)) {
      const p = obj(r.payload);
      const turn = str(p?.turn_id);
      if (!turn) continue;
      const item = r.type === 'event_msg' && p?.type === 'item_completed' ? obj(p.item) : null;
      if (item?.type === 'AgentMessage' && typeof item.content === 'string' && destination.test(item.content)) {
        if (matchedTurn && matchedTurn !== turn) return [];
        matchedTurn = turn;
      }
      const cwd = r.type === 'turn_context' ? p?.cwd : item?.type === 'CommandExecution' && item.exit_code === 0 ? item.cwd : null;
      const directory = driveDirectory(cwd);
      if (!directory) continue;
      const seen = dirs.get(turn) ?? new Set<string>();
      seen.add(directory);
      dirs.set(turn, seen);
    }
    return matchedTurn ? [...dirs.get(matchedTurn) ?? []] : [];
  }) ?? [];
}

/**
 * Reads a Codex rollout (`<codexHome>\sessions\YYYY\MM\DD\rollout-…-<id>.jsonl`): the head for `session_meta` and the
 * first prompt, the tail for the last activity and how the last turn ended. Never the whole of a large file. Null when
 * it is not a rollout: no `session_meta` in the head, or its id is not the one in the file name. The prompt is taken
 * from the head only (a later message is not the title); one past the head's cap leaves it null.
 *
 * Time: `lastActivity` is the newest record `timestamp` that names its zone. Without one: for a file read whole,
 * `session_meta`'s own `timestamp`, else the file's mtime; for a larger file, the mtime (its last write), never the
 * thread's start. Never the time in the file name or the date folders: Codex names them in local time (seen), which
 * the hub cannot tell from UTC.
 */
export async function readCodexMeta(
  file: string,
  opts: { headBytes?: number; tailBytes?: number; maxHeadBytes?: number; maxTailBytes?: number; maxZstBytes?: number } = {},
): Promise<CodexMeta | null> {
  const headBytes = opts.headBytes ?? 64 * 1024;
  const tailBytes = opts.tailBytes ?? 256 * 1024;
  // The first line, session_meta, carries Codex's whole base instructions (about 22 KB in 0.177.4), and a long AGENTS.md
  // or a pasted image (inline base64) can push the first prompt further: the head read grows until it holds that line
  // and the first prompt, up to this.
  const maxHeadBytes = Math.max(headBytes, opts.maxHeadBytes ?? 1024 * 1024);
  // A last record longer than the tail (a compaction's history, a pasted image) leaves no whole record in it: the tail
  // read grows until it holds a timed record, up to this.
  const maxTailBytes = Math.max(tailBytes, opts.maxTailBytes ?? 4 * 1024 * 1024);
  const nameId = ROLLOUT_FILE.exec(path.basename(file))?.[1]?.toLowerCase();
  if (!nameId) return null;
  return withSource(file, opts.maxZstBytes ?? 32 * 1024 * 1024, async (src) => {
    let headLen = Math.min(src.size, headBytes);
    let headText = await src.read(0, headLen);
    let head = parseLines(headText);
    while (headLen < src.size && headLen < maxHeadBytes && !(headText.includes('\n') && head.some(promptOf))) {
      headLen = Math.min(src.size, headLen * 2, maxHeadBytes);
      headText = await src.read(0, headLen);
      head = parseLines(headText);
    }
    let tail: Rec[] = [];
    if (src.size > headLen) {
      for (let len = tailBytes; ; len = Math.min(len * 2, maxTailBytes)) {
        const start = Math.max(0, src.size - len);
        const text = await src.read(start, src.size - start);
        // a chunk that starts mid-file begins with a partial line: drop it
        tail = parseLines(start > 0 ? text.slice(text.indexOf('\n') + 1) : text);
        if (start === 0 || len >= maxTailBytes || tail.some((r) => instant(r.timestamp) !== null)) break;
      }
    }
    const meta = obj(head.find((r) => r.type === 'session_meta')?.payload);
    const sessionId = str(meta?.id)?.toLowerCase();
    if (!meta || sessionId !== nameId) return null;
    const whole = src.size <= headLen;
    const recent = whole ? head : tail;
    const times = recent.map((r) => instant(r.timestamp)).filter((t): t is number => t !== null);
    const lastActivity = times.length ? Math.max(...times) : (whole ? instant(meta.timestamp) : null) ?? src.mtimeMs;
    const prompt = head.map(promptOf).find(Boolean) ?? null;
    const source = sourceOf(meta);
    const parentThreadId = str(meta.parent_thread_id);
    const lastTurn = lastTurnOf(recent);
    const context = obj((tail.findLast((r) => r.type === 'turn_context') ?? head.findLast((r) => r.type === 'turn_context'))?.payload);
    const fullAccess = context?.approval_policy === 'never' && obj(context.sandbox_policy)?.type === 'danger-full-access';
    return {
      sessionId, agent: 'codex', file, cwd: str(meta.cwd), title: prompt,
      // A thread another thread spawned is a sub-agent, whatever its source says.
      entrypoint: parentThreadId ? 'subagent' : source,
      lastActivity, apiError: lastTurn === 'error',
      source, originator: str(meta.originator), parentThreadId, forkedFromId: str(meta.forked_from_id), prompt, lastTurn, fullAccess,
    };
  });
}
