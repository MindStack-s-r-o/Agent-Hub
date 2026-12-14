import { describe, it, expect } from 'vitest';
import { mac, verifyMac, isUuid, replyMac, helloMac, verifyHelloMac, verifyReplyMac, validAgentStatuses, MAX_ERROR } from '../../src/shared/protocol.js';

describe('protocol', () => {
  it('verifyMac accepts the right mac only, false on length mismatch', () => {
    expect(verifyMac('t', 'n', mac('t', 'n'))).toBe(true);
    expect(verifyMac('t', 'n', 'zz')).toBe(false);
    expect(verifyMac('t', 'n', mac('other', 'n'))).toBe(false);
    expect(verifyMac('t', 'n', mac('t', 'n2'))).toBe(false);
    expect(verifyMac('t', 'n', 5 as unknown as string)).toBe(false);
  });
  it('isUuid', () => {
    expect(isUuid('28a0d11a-6fc3-471e-8e4d-133d4bca2dd4')).toBe(true);
    expect(isUuid('x;calc')).toBe(false);
    expect(isUuid(undefined)).toBe(false);
  });
  it('reply and hello macs are domain-separated and bound to both nonces', () => {
    expect(replyMac('t', 'a')).not.toBe(helloMac('t', 'a', 'b'));
    expect(replyMac('t', 'a')).not.toBe(mac('t', 'a'));
    expect(verifyHelloMac('t', 'a', 'b', helloMac('t', 'a', 'b'))).toBe(true);
    expect(verifyHelloMac('t', 'a', 'b', replyMac('t', 'b'))).toBe(false);
    expect(verifyHelloMac('t', 'a', 'b', helloMac('t', 'a', 'c'))).toBe(false);
    expect(verifyHelloMac('t', 'a', 'b', helloMac('x', 'a', 'b'))).toBe(false);
  });
  it('v2 macs differ from the v1 strings', () => {
    expect(helloMac('t', 'a', 'b')).not.toBe(mac('t', 'agent-hub/hello:a:b'));
    expect(helloMac('t', 'a', 'b')).toBe(mac('t', 'agent-hub/v2/hello:a:b'));
    expect(replyMac('t', 'a')).not.toBe(mac('t', 'agent-hub/reply:a'));
    expect(replyMac('t', 'a')).toBe(mac('t', 'agent-hub/v2/reply:a'));
  });
  it('verifyReplyMac accepts only the reply mac for that token and nonce', () => {
    expect(verifyReplyMac('t', 'a', replyMac('t', 'a'))).toBe(true);
    expect(verifyReplyMac('t', 'a', replyMac('x', 'a'))).toBe(false);
    expect(verifyReplyMac('t', 'a', replyMac('t', 'b'))).toBe(false);
    expect(verifyReplyMac('t', 'a', helloMac('t', 'a', 'b'))).toBe(false);
    expect(verifyReplyMac('t', 'a', mac('t', 'a'))).toBe(false);
  });
  it("validAgentStatuses accepts the helper's report and refuses a bad state, an unknown agent, a duplicate, a long error", () => {
    const claude = { id: 'claude', version: '2.1.0', state: 'ready' };
    const codex = { id: 'codex', version: null, state: 'missing' };
    expect(validAgentStatuses([claude, codex])).toBe(true);
    expect(validAgentStatuses([{ ...codex, state: 'failed', error: 'x'.repeat(MAX_ERROR), canReload: true }])).toBe(true);
    for (const bad of [
      [], 'x', null, [null], [{ ...claude, state: 'weird' }], [{ ...claude, id: 'gemini' }], [claude, claude],
      [{ ...claude, version: 'v'.repeat(65) }], [{ ...claude, version: 2 }], [{ id: 'claude', state: 'ready' }],
      [{ ...claude, error: 'x'.repeat(MAX_ERROR + 1) }], [{ ...claude, error: 3 }], [{ ...claude, canReload: 'yes' }],
      Array.from({ length: 9 }, () => claude),
    ]) expect(validAgentStatuses(bad)).toBe(false);
  });
});
