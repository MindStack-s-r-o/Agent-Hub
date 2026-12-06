import { it, expect } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SessionIndex } from '../../src/main/sessionIndex.js';

const FIX = path.resolve('test/fixtures');
const ID = '11111111-1111-4111-8111-111111111111';

it('indexes the fixture dir', async () => {
  const idx = new SessionIndex(FIX, () => true); // the fixture's pid 4242 need not exist on this machine
  const all = await idx.scanAll();
  expect(all).toHaveLength(1);
  expect(await idx.recentWorkspaces()).toEqual([{ cwd: 'c:\\Repos\\demo', lastActivity: all[0].lastActivity }]);
  expect((await idx.meta(ID))?.title).toBe('New title');
  expect(await idx.meta('22222222-2222-4222-8222-222222222222')).toBeNull();
  expect(await idx.running()).toHaveLength(1);
});

it('uses VS Code titles in scanAll and meta', async () => {
  const idx = new SessionIndex(FIX, () => true, () => new Map([[ID, 'From VS Code']]));
  expect((await idx.scanAll())[0].title).toBe('From VS Code');
  expect((await idx.meta(ID))?.title).toBe('From VS Code');
});

it('dedupes workspaces by folderKey, newest first', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-idx-'));
  const mk = async (folder: string, id: string, cwd: string, mtime: number) => {
    await fs.mkdir(path.join(dir, 'projects', folder), { recursive: true });
    const f = path.join(dir, 'projects', folder, `${id}.jsonl`);
    await fs.writeFile(f, JSON.stringify({ type: 'user', cwd }) + '\n');
    await fs.utimes(f, mtime / 1000, mtime / 1000);
  };
  await mk('a', 'a1', 'C:\\Repos\\A', 1_000_000);
  await mk('a2', 'a2', 'c:/repos/a/', 3_000_000);
  await mk('b', 'b1', 'C:\\Repos\\B', 2_000_000);
  const ws = await new SessionIndex(dir).recentWorkspaces();
  expect(ws).toEqual([{ cwd: 'c:/repos/a/', lastActivity: 3_000_000 }, { cwd: 'C:\\Repos\\B', lastActivity: 2_000_000 }]);
});

it('watch fires once (debounced) on a change and stops after dispose', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-idx-'));
  await fs.mkdir(path.join(dir, 'projects'));
  await fs.mkdir(path.join(dir, 'sessions'));
  let n = 0;
  const stop = new SessionIndex(dir).watch(() => n++);
  await fs.writeFile(path.join(dir, 'sessions', '1.json'), '{}');
  await fs.writeFile(path.join(dir, 'sessions', '2.json'), '{}');
  await new Promise((r) => setTimeout(r, 700));
  expect(n).toBe(1);
  stop();
  await fs.writeFile(path.join(dir, 'sessions', '3.json'), '{}');
  await new Promise((r) => setTimeout(r, 700));
  expect(n).toBe(1);
});

it('watch sees subfolders created after watch() starts and ignores other paths', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-idx-'));
  let n = 0;
  const stop = new SessionIndex(dir).watch(() => n++);
  await fs.writeFile(path.join(dir, 'unrelated.txt'), 'x');
  await new Promise((r) => setTimeout(r, 700));
  expect(n).toBe(0);
  await fs.mkdir(path.join(dir, 'sessions'));
  await fs.writeFile(path.join(dir, 'sessions', '1.json'), '{}');
  await new Promise((r) => setTimeout(r, 700));
  stop();
  expect(n).toBe(1);
});
