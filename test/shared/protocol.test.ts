import { describe, it, expect } from 'vitest';
import { mac, verifyMac, isUuid } from '../../src/shared/protocol.js';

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
});
