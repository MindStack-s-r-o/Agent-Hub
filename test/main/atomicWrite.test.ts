import { describe, it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from '../../src/main/atomicWrite.js';

describe('writeFileAtomic', () => {
  it('concurrent writes to one file both resolve, leave one value and no .tmp', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-atomic-'));
    const f = path.join(dir, 'state.json');
    await Promise.all([writeFileAtomic(f, 'one'), writeFileAtomic(f, 'two')]);
    expect(['one', 'two']).toContain(await fs.readFile(f, 'utf8'));
    expect((await fs.readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
    await fs.rm(dir, { recursive: true, force: true });
  });
});
