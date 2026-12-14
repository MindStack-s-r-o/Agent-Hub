import { folderKey } from '../shared/paths.js';
import type { AgentId } from '../shared/agents.js';
import type { RunningSession, SessionMeta } from '../shared/types.js';

// placed: the helper's `new` answered, so its tab exists (set for every agent, used for Codex's pending chats only).
export interface PendingChat { pendingId: string; folder: string; agent: AgentId; requestedAt: number; placed?: boolean }

/**
 * Whether Claude's sources (its registry and its transcripts) may bind this pending chat: only a Claude one. A chat of
 * another agent in the same folder must never be bound to a Claude chat and saved as its own.
 */
export const boundByClaude = (p: PendingChat): boolean => p.agent === 'claude';

/**
 * Whether a registry entry or transcript is a chat of Claude's extension, which starts every chat with
 * CLAUDE_CODE_ENTRYPOINT=claude-vscode. A `claude` run in a hub terminal registers as cli, `claude -p` as sdk-cli and an
 * Agent SDK script as sdk-ts or sdk-py: none of them is a hub chat.
 */
export const isExtensionChat = (r: { entrypoint: string | null }): boolean => r.entrypoint === 'claude-vscode';

/**
 * Hub-owned running sessions not yet known: bound to the oldest pending Claude chat of the same folder, else pendingId
 * null. The registry lists only Claude chats, so other agents' pending chats are never offered.
 */
export function matchNewChats(
  pending: PendingChat[], running: RunningSession[], hubPids: Set<number>, known: Set<string>,
): { pendingId: string | null; sessionId: string; cwd: string }[] {
  const free = pending.filter(boundByClaude).sort((a, b) => a.requestedAt - b.requestedAt);
  const out: { pendingId: string | null; sessionId: string; cwd: string }[] = [];
  const seen = new Set<string>(); // a restarting chat can briefly list one sessionId under two pids
  for (const r of running) {
    if (!hubPids.has(r.pid) || known.has(r.sessionId) || seen.has(r.sessionId)) continue;
    if (!isExtensionChat(r)) continue; // a `claude` or `claude -p` run in a hub terminal is not a hub chat
    seen.add(r.sessionId);
    const i = free.findIndex((p) => folderKey(p.folder) === folderKey(r.cwd));
    out.push({ pendingId: i < 0 ? null : free.splice(i, 1)[0].pendingId, sessionId: r.sessionId, cwd: r.cwd });
  }
  return out;
}

/**
 * Fallback when the registry misses: newest unknown claude-vscode session in the folder active since the request. Claude
 * transcripts only, so a pending chat of another agent gets none.
 */
export function matchNewChatFromJsonl(p: PendingChat, metas: SessionMeta[], known: Set<string>): string | null {
  if (!boundByClaude(p)) return null;
  const key = folderKey(p.folder);
  let best: SessionMeta | null = null;
  for (const m of metas) {
    if (m.agent !== 'claude' || !isExtensionChat(m) || known.has(m.sessionId) || m.lastActivity < p.requestedAt) continue;
    if (m.cwd === null || folderKey(m.cwd) !== key) continue;
    if (!best || m.lastActivity > best.lastActivity) best = m;
  }
  return best?.sessionId ?? null;
}
