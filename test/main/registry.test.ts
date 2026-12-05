import { it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { readRegistry } from '../../src/main/registry.js';

it('reads valid registry files and skips unparsable ones', async () => {
  expect(await readRegistry(path.resolve('test/fixtures/sessions'), () => true)).toEqual([
    { pid: 4242, sessionId: '11111111-1111-4111-8111-111111111111', cwd: 'c:\\Repos\\demo', entrypoint: 'claude-vscode', status: 'busy', updatedAt: 1 },
  ]);
});

it('returns [] for a missing dir', async () => {
  expect(await readRegistry(path.resolve('test/fixtures/nope'))).toEqual([]);
});

it('skips entries whose process is gone', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-reg-'));
  for (const pid of [1, 2]) {
    await fs.writeFile(path.join(dir, `${pid}.json`), JSON.stringify({ pid, sessionId: 'a'.repeat(8) + pid }));
  }
  expect((await readRegistry(dir, (p) => p === 1)).map((r) => r.pid)).toEqual([1]);
  await fs.rm(dir, { recursive: true });
});
