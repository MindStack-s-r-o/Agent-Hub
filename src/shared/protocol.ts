// Bundled into the helper extension: node:crypto only, no electron / ws / src/main imports.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { TabInfo } from './types.js';
import type { AgentId } from './agents.js';

export type Command = 'open' | 'new' | 'closeAllClaude' | 'close' | 'listTabs' | 'closeFiles'
  | 'terminal' | 'showTerminal' | 'closeTerminal' | 'closeAllTerminals' | 'restartTerminal' | 'terminals' | 'endChat';
// endChat: 'ended' (its panel closed), 'current' (a panel still shows it, or the extension cannot tell), 'none' (no panel has it).
export type EndChatResult = 'ended' | 'current' | 'none';
// What `open` answers: held is true when the chat is open in another panel (the extension revealed that one instead).
export interface OpenResult { held: boolean }
// from: the chat's old session id (restartTerminal); sessionId is then the new one. agent: the chat's agent, required by
// open, new and close (the helper refuses them without a known one, and runs Claude's only).
export interface CmdArgs { sessionId?: string; folder?: string; visible?: boolean; from?: string; agent?: AgentId }
export type HelperToHub =
  | { type: 'challenge'; nonce: string }
  | { type: 'hello'; mac: string; windowId: string }
  | { type: 'result'; id: number; ok: boolean; value?: unknown; error?: string }
  | { type: 'tabsChanged'; tabs: TabInfo[] }
  | { type: 'strayPanel'; sessionId?: string }
  // A panel switched chats: it now shows sessionId; left is the chat it showed before (absent for a new panel), leftAlive
  // whether that chat's process is still running.
  | { type: 'panelSession'; sessionId: string; left?: string; leftAlive: boolean }
  // The user picked a chat that is open in another panel.
  | { type: 'openChat'; sessionId: string }
  // A file link clicked in a chat: the hub opens it in desktop VS Code (patched open_file request).
  // raw: the link as the chat page sent it, before the extension resolved it; sessionId: the panel's chat, when known.
  | { type: 'openFile'; folder: string; path: string; line?: number; raw?: string; sessionId?: string };
export type HubToHelper =
  | { type: 'challengeReply'; mac: string; nonce: string }
  | { type: 'cmd'; id: number; cmd: Command; args?: CmdArgs };

export const HELLO_TIMEOUT_MS = 2000;
export const MAX_PAYLOAD = 64 * 1024;
export const MAX_RAW = 4096; // longest raw link path an openFile message may carry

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
