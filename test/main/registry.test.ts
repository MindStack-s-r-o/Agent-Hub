import { it, expect } from 'vitest';
import path from 'node:path';
import { readRegistry } from '../../src/main/registry.js';

it('reads valid registry files and skips unparsable ones', async () => {
  expect(await readRegistry(path.resolve('test/fixtures/sessions'))).toEqual([
    { pid: 4242, sessionId: '11111111-1111-4111-8111-111111111111', cwd: 'c:\\Repos\\demo', entrypoint: 'claude-vscode', status: 'busy', updatedAt: 1 },
  ]);
});

it('returns [] for a missing dir', async () => {
  expect(await readRegistry(path.resolve('test/fixtures/nope'))).toEqual([]);
});
