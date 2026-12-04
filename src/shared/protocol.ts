// Bundled into the helper extension: node:crypto only, no electron / ws / src/main imports.
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { TabInfo } from './types.js';

export type HelperKind = 'embedded' | 'native';
export type Command = 'open' | 'new' | 'closeActive' | 'closeAllClaude' | 'listTabs';
export type HelperToHub =
  | { type: 'challenge'; nonce: string }
  | { type: 'hello'; mac: string; kind: HelperKind; folder: string; windowId: string }
  | { type: 'result'; id: number; ok: boolean; value?: unknown; error?: string }
  | { type: 'tabsChanged'; tabs: TabInfo[] };
export type HubToHelper =
  | { type: 'challengeReply'; mac: string; nonce: string }
  | { type: 'cmd'; id: number; cmd: Command; args?: { sessionId?: string } };

export const HELLO_TIMEOUT_MS = 2000;
export const MAX_PAYLOAD = 64 * 1024;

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

// Domain-separated macs: a reply mac can never be replayed as a hello mac (reflection attack).
export function replyMac(token: string, helperNonce: string): string {
  return mac(token, 'agent-hub/reply:' + helperNonce);
}
export function helloMac(token: string, helperNonce: string, hubNonce: string): string {
  return mac(token, 'agent-hub/hello:' + helperNonce + ':' + hubNonce);
}
export function verifyHelloMac(token: string, helperNonce: string, hubNonce: string, m: string): boolean {
  return verifyMac(token, 'agent-hub/hello:' + helperNonce + ':' + hubNonce, m);
}
export function verifyReplyMac(token: string, helperNonce: string, m: string): boolean {
  return verifyMac(token, 'agent-hub/reply:' + helperNonce, m);
}
