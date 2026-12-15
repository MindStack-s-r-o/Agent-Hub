// Bundled into the helper extension: node:crypto only, no electron / ws / src/main imports.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { TabInfo } from './types.js';
import { isAgentId, type AgentId } from './agents.js';

export type Command = 'open' | 'new' | 'closeAllChats' | 'close' | 'listTabs' | 'closeFiles'
  | 'terminal' | 'showTerminal' | 'closeTerminal' | 'closeAllTerminals' | 'restartTerminal' | 'terminals' | 'endChat';
// endChat: 'ended' (its panel closed), 'current' (a panel still shows it, or the extension cannot tell), 'none' (no panel has it).
export type EndChatResult = 'ended' | 'current' | 'none';
// What `open` answers: held is true when the chat is open in another panel (the extension revealed that one instead).
export interface OpenResult { held: boolean }
// from: the chat's old session id (restartTerminal); sessionId is then the new one. agent: the chat's agent, required by
// open, new and close (the helper's client refuses them without a known one). pendingId: the hub's id for a Codex chat that
// `new` starts, whose real session id is only known once Codex has made it (chatStarted brings the two together). `new` with the
// id of a chat that is open only shows its tab, and `close` takes the id in place of sessionId and folder.
export interface CmdArgs { sessionId?: string; folder?: string; visible?: boolean; from?: string; agent?: AgentId; pendingId?: string }

export type AgentState = 'missing' | 'starting' | 'ready' | 'failed';
export interface AgentStatus { id: AgentId; version: string | null; state: AgentState; error?: string; canReload?: boolean }
export type LiveStatus = 'busy' | 'waiting' | 'idle' | 'error';
// One Codex thread the helper sees running; hubPlaced: the hub opened its panel (not the user from inside Codex).
export interface LiveThread { id: string; cwd: string; status: LiveStatus; hubPlaced: boolean }
export type HelperToHub =
  | { type: 'challenge'; nonce: string }
  | { type: 'hello'; mac: string; windowId: string; agents: AgentStatus[] }
  | { type: 'result'; id: number; ok: boolean; value?: unknown; error?: string }
  | { type: 'tabsChanged'; tabs: TabInfo[] }
  | { type: 'strayPanel'; sessionId?: string; agent?: AgentId }
  | { type: 'agentStatus'; agents: AgentStatus[] }
  | { type: 'agentLive'; agent: 'codex'; threads: LiveThread[]; openPending: string[] }
  | { type: 'chatStarted'; agent: 'codex'; sessionId: string; folder: string; pendingId?: string; replaces?: string; branchOf?: string }
  // The editor must be reloaded for a change to take effect; the hub decides when (never while chats run).
  | { type: 'reloadEditor' }
  // The helper refused to open a Codex chat (e.g. the extension is not ready).
  | { type: 'refusedOpen'; agent: 'codex' }
  // A panel switched chats: it now shows sessionId; left is the chat it showed before (absent for a new panel), leftAlive
  // whether that chat's process is still running.
  | { type: 'panelSession'; sessionId: string; left?: string; leftAlive: boolean }
  // The user picked a chat that is open in another panel (Claude: no agent), or a Codex chat from its Recent chats or a branch
  // (folder: where the helper knows its thread runs).
  | { type: 'openChat'; sessionId: string; agent?: 'codex'; folder?: string }
  // A file link clicked in a chat: the hub opens it in desktop VS Code (patched open_file request).
  // raw: the link as the chat page sent it, before the extension resolved it; sessionId: the panel's chat, when known.
  | { type: 'openFile'; folder: string; path: string; line?: number; raw?: string; sessionId?: string };
export type HubToHelper =
  | { type: 'challengeReply'; mac: string; nonce: string }
  | { type: 'cmd'; id: number; cmd: Command; args?: CmdArgs };

export const HELLO_TIMEOUT_MS = 2000;
export const MAX_PAYLOAD = 64 * 1024;
export const MAX_RAW = 4096; // longest raw link path an openFile message may carry
export const MAX_THREADS = 256; // most threads (and pending ids) an agentLive message may carry
export const MAX_ERROR = 500; // longest error text an AgentStatus may carry
export const MAX_CWD = 1024; // longest folder an agentLive thread or chatStarted may carry
const AGENT_STATES: readonly unknown[] = ['missing', 'starting', 'ready', 'failed'];

export function validAgentStatuses(v: unknown): v is AgentStatus[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 8) return false;
  const seen = new Set<string>();
  for (const a of v) {
    if (!a || typeof a !== 'object' || !isAgentId(a.id) || seen.has(a.id) || !AGENT_STATES.includes(a.state)) return false;
    if (a.version !== null && !(typeof a.version === 'string' && a.version.length <= 64)) return false;
    if (a.error !== undefined && !(typeof a.error === 'string' && a.error.length <= MAX_ERROR)) return false;
    if (a.canReload !== undefined && typeof a.canReload !== 'boolean') return false;
    seen.add(a.id);
  }
  return true;
}

export function mac(token: string, nonce: string): string {
  return createHmac('sha256', token).update(nonce).digest('hex');
}

export function verifyMac(token: string, nonce: string, m: string): boolean {
  if (typeof m !== 'string') return false;
  const a = Buffer.from(mac(token, nonce));
  const b = Buffer.from(m);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
}

// Domain-separated macs (v2: old bridges installed in a normal VS Code fail the handshake): a reply mac can never be replayed as a hello mac (reflection attack).
export function replyMac(token: string, helperNonce: string): string {
  return mac(token, 'agent-hub/v2/reply:' + helperNonce);
}
export function helloMac(token: string, helperNonce: string, hubNonce: string): string {
  return mac(token, 'agent-hub/v2/hello:' + helperNonce + ':' + hubNonce);
}
export function verifyHelloMac(token: string, helperNonce: string, hubNonce: string, m: string): boolean {
  return verifyMac(token, 'agent-hub/v2/hello:' + helperNonce + ':' + hubNonce, m);
}
export function verifyReplyMac(token: string, helperNonce: string, m: string): boolean {
  return verifyMac(token, 'agent-hub/v2/reply:' + helperNonce, m);
}
