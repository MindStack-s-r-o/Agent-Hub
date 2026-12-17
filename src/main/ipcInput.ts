import fs from 'node:fs';
import path from 'node:path';
import { folderKey } from '../shared/paths.js';
import { canStart, type AgentId } from '../shared/agents.js';
import type { AgentStatus } from '../shared/protocol.js';
import { isUuid } from '../shared/protocol.js';
import type { AttachList, SessionMeta } from '../shared/types.js';
import type { CodexMeta } from './codexRollout.js';

/**
 * A file a chat's link asks VS Code to open: an existing file on a drive path. No other ':' (an alternate data stream would
 * be misread as `-g`'s `:line`), no UNC (the existence check would reach the network), no .code-workspace (VS Code opens
 * it as a workspace, not as text).
 */
export function fileLinkTarget(file: unknown, isFile = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true): string {
  const f = typeof file === 'string' ? path.win32.normalize(file) : '';
  if (!/^[A-Za-z]:\\[^:]*$/.test(f) || /\.code-workspace$/i.test(f) || !isFile(f)) throw new Error('Refused path');
  return f;
}

/** Match the Markdown destination for the clicked path and line in a recorded reply. */
export function fileLinkDestination(raw: string, line?: number): RegExp {
  const file = raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const target = line === undefined ? file : `${file}(?:#L${line}(?:-L?\\d+)?|:${line}(?::\\d+)?)`;
  return new RegExp(`\\]\\((?:${target}|<${target}>)\\)`, 'i');
}

/** A folder for a new session: a drive path the user could have picked (a known workspace or the last Browse result). */
export function allowedFolder(folder: unknown, workspaces: { cwd: string }[], browsed: string | null): string {
  if (typeof folder !== 'string' || !/^[a-zA-Z]:[\\/]/.test(folder)) throw new Error('Invalid folder');
  const f = path.win32.normalize(folder);
  const key = folderKey(f);
  if (!(browsed !== null && folderKey(browsed) === key) && !workspaces.some((w) => folderKey(w.cwd) === key)) throw new Error('Unknown folder');
  return f;
}

/** A Codex chat the hub can open at all, full access or not: from the editor extension or the CLI, in a folder on a drive. */
export const codexOpenable = (m: SessionMeta): boolean => (m.entrypoint === 'vscode' || m.entrypoint === 'cli') && /^[A-Za-z]:[\\/]/.test(m.cwd ?? '');

/**
 * Which of an agent's chats Attach offers. Claude: not an SDK-driven run. Codex: threads from the editor extension or the
 * CLI only (source `vscode` or `cli`), in a folder on a drive, that did not run with full access (hidden, not warned about:
 * attaching one would hand the hub a thread that never asks). Exec runs, MCP and custom sources and sub-agents stay hidden
 * until one is seen to open (spec Q6); Codex's own archived threads are never scanned.
 */
const ATTACHABLE: Record<AgentId, (m: SessionMeta) => boolean> = {
  claude: (m) => m.entrypoint !== 'sdk-cli',
  codex: (m) => codexOpenable(m) && (m as Partial<CodexMeta>).fullAccess !== true,
};

/** Session files the user can attach, of every agent the hub reads: not already in the hub, with a known folder, and one its agent's rule offers. */
export function attachCandidates(metas: SessionMeta[], mine: Set<string>): SessionMeta[] {
  return metas.filter((m) => m.cwd && !mine.has(m.sessionId) && ATTACHABLE[m.agent]?.(m) === true);
}

/** Where one agent's chats come from: its index's scan. */
/** `unreadable`: how many of its files the last scan skipped, when the index can tell. */
export interface AttachSource { agent: AgentId; scan: () => Promise<SessionMeta[]>; unreadable?: () => number }

/**
 * The one Attach list over every agent, newest first. An agent that cannot start (its `status`: missing or failed) is not even scanned, so the list never offers a chat that cannot be opened. A source that fails
 * is named in `failed`; the others' chats are still listed. A source that read but skipped files it could not read is named in `partial`.
 */
export async function attachList(sources: AttachSource[], mine: Set<string>, status: (a: AgentId) => AgentStatus): Promise<AttachList> {
  const read = await Promise.all(sources.filter((s) => canStart(status(s.agent))).map(async (s) => {
    try {
      // An index answers for its own agent only.
      return { agent: s.agent, metas: (await s.scan()).filter((m) => m.agent === s.agent), skipped: s.unreadable?.() ?? 0 };
    } catch (e) {
      console.error(`${s.agent} chats could not be read:`, e instanceof Error ? e.message : e);
      return { agent: s.agent, metas: null, skipped: 0 };
    }
  }));
  return {
    items: attachCandidates(read.flatMap((r) => r.metas ?? []), mine).sort((a, b) => b.lastActivity - a.lastActivity),
    failed: read.filter((r) => !r.metas).map((r) => r.agent),
    partial: read.filter((r) => r.skipped > 0).map((r) => r.agent),
  };
}

/** Ids from the renderer mapped to the cwd and agent found in the session files; the renderer's own are never trusted. */
export function resolveAttach(ids: unknown, candidates: SessionMeta[]): { sessionId: string; cwd: string; agent: SessionMeta['agent'] }[] {
  if (!Array.isArray(ids)) throw new Error('Invalid sessions');
  return ids.map((i) => {
    const id: unknown = i?.sessionId;
    const m = isUuid(id) ? candidates.find((c) => c.sessionId === id) : undefined;
    if (!m?.cwd) throw new Error('Unknown session');
    return { sessionId: m.sessionId, cwd: m.cwd, agent: m.agent };
  });
}
