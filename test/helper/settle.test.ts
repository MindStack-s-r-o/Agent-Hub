import { describe, it, expect, vi } from 'vitest';
import { settleEach } from '../../helper/src/settle.js';

describe('settleEach', () => {
  it('runs every step in order though an earlier one rejects or throws, and logs each failure', async () => {
    const ran: string[] = [];
    const log = vi.fn();
    await settleEach([
      async () => { ran.push('claude'); throw new Error('claude failed'); },
      () => { ran.push('sync'); throw new Error('sync failed'); },
      async () => { ran.push('codex'); },
    ], log);
    expect(ran).toEqual(['claude', 'sync', 'codex']);
    expect(log.mock.calls.map((c) => String((c[0] as Error).message))).toEqual(['claude failed', 'sync failed']);
  });
});
