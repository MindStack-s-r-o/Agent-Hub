import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CodexIndex } from '../../src/main/codexIndex.js';
import { attachCandidates } from '../../src/main/ipcInput.js';
import { codexHome } from '../../src/main/paths.js';
import { codexHomeAsking } from './codexHome.js';

// The hub must never open a SQLite database in the Codex home (opening a WAL database can create its -shm).
const sqliteOpened = vi.hoisted(() => [] as string[]);
vi.mock('node:sqlite', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:sqlite')>();
  class DatabaseSync extends real.DatabaseSync {
    constructor(p: string, o?: object) { sqliteOpened.push(String(p)); super(p, o); }
  }
  return { ...real, default: { ...real, DatabaseSync }, DatabaseSync };
});

// A real Codex home written by codex 0.177.4 (see test/fixtures/codex/README.md).
const HOME = path.resolve('test/fixtures/codex');
const EXEC = '01a26f68-d6ba-75b3-8dd3-0767901efaf9';
const NAMED = '01a26f68-f584-77e0-8c73-cdf48fcf4d3c';
const ABORTED = '01a26f69-0454-7a50-a422-db18addc894c';
const ERRORS = '01a26f69-06f4-7bf2-98d0-7a7ba85b6abb';
const ARCHIVED = '01a26f69-0834-7443-b5c8-02063f1710f3';
const KILLED = '01a26f69-8224-7ee3-829a-44294d4a87b9';

const tmp = () => fsp.mkdtemp(path.join(os.tmpdir(), 'hub-codexidx-'));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => vi.restoreAllMocks());

describe('CodexIndex', () => {
  it('lists every chat under sessions, newest first, with names from session_index.jsonl; archived ones are not listed', async () => {
    const all = await new CodexIndex(HOME).scanAll();
    expect(all.map((m) => m.sessionId)).toEqual([KILLED, NAMED, ERRORS, ABORTED, EXEC]);
    expect(all.every((m) => m.agent === 'codex')).toBe(true);
    expect(all.find((m) => m.sessionId === NAMED)).toMatchObject({ title: 'Demo multi-turn chat (named)', prompt: 'Hello Codex, this is the first message of the demo chat.' });
    expect(all.find((m) => m.sessionId === ERRORS)).toMatchObject({ title: 'FAIL500: this request will get HTTP 500', cwd: 'C:\\Repos\\other' });
  });

  it('offers to Attach only extension and CLI chats that did not run with full access: not exec runs, not archived threads', async () => {
    // every thread in the fixture ran with approval `never` and no sandbox
    expect(attachCandidates(await new CodexIndex(HOME).scanAll(), new Set())).toEqual([]);
    const home = await codexHomeAsking([KILLED, NAMED, ERRORS, ABORTED, EXEC]);
    const offered = attachCandidates(await new CodexIndex(home).scanAll(), new Set([ABORTED]));
    expect(offered.map((m) => m.sessionId)).toEqual([KILLED, NAMED, ERRORS]);
  });

  it('counts a corrupt .zst as unreadable and lists the rest', async () => {
    const dir = await tmp();
    await fsp.cp(HOME, dir, { recursive: true });
    const idx = new CodexIndex(dir);
    expect(idx.lastUnreadable).toBe(0);
    expect((await idx.scanAll()).map((m) => m.sessionId)).toEqual([KILLED, NAMED, ERRORS, ABORTED, EXEC]);
    expect(idx.lastUnreadable).toBe(0);
    const bad = path.join(dir, 'sessions', '2026', '12', '13', 'rollout-2026-12-13T21-40-00-01a26f6a-1111-7000-8000-000000000000.jsonl.zst');
    await fsp.writeFile(bad, 'not zstd');
    expect((await idx.scanAll()).map((m) => m.sessionId)).toEqual([KILLED, NAMED, ERRORS, ABORTED, EXEC]);
    expect(idx.lastUnreadable).toBe(1);
    await fsp.rm(bad);
    await idx.scanAll();
    expect(idx.lastUnreadable).toBe(0);
  });

  it('meta finds a chat by id, an archived one too, and nothing for an unknown id', async () => {
    const idx = new CodexIndex(HOME);
    expect(await idx.meta(NAMED)).toMatchObject({ sessionId: NAMED, title: 'Demo multi-turn chat (named)', cwd: 'C:\\Repos\\demo' });
    expect(await idx.meta(ARCHIVED)).toMatchObject({ sessionId: ARCHIVED, title: 'This chat will be archived.', cwd: 'C:\\Repos\\demo', lastTurn: 'complete' });
    expect(await idx.meta(NAMED.toUpperCase())).toMatchObject({ sessionId: NAMED });
    expect(await idx.meta('01a26f6a-0000-7000-8000-000000000000')).toBeNull();
  });

  it('recentWorkspaces: one per folder, newest first', async () => {
    expect(await new CodexIndex(HOME).recentWorkspaces()).toEqual([
      { cwd: 'C:\\Repos\\other', lastActivity: Date.parse('2026-12-13T12:38:35.342Z') },
      { cwd: 'C:\\Repos\\demo', lastActivity: Date.parse('2026-12-13T12:38:16.737Z') },
    ]);
  });

  it('a missing home lists nothing; a home that cannot be read throws', async () => {
    const dir = await tmp();
    expect(await new CodexIndex(path.join(dir, 'nope')).scanAll()).toEqual([]);
    await fsp.writeFile(path.join(dir, 'sessions'), 'not a folder');
    await expect(new CodexIndex(dir).scanAll()).rejects.toThrow();
    await expect(new CodexIndex(() => { throw new Error('no environment'); }).scanAll()).rejects.toThrow('no environment');
  });

  it('walks any folder depth, never reads the date folders, and prefers the plain file over a .zst copy', async () => {
    const dir = await tmp();
    const src = (await fsp.readdir(path.join(HOME, 'sessions'), { recursive: true })).find((f) => f.endsWith(`${NAMED}.jsonl`))!;
    const text = await fsp.readFile(path.join(HOME, 'sessions', src));
    await fsp.mkdir(path.join(dir, 'sessions', 'odd'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'sessions', 'odd', `rollout-x-${NAMED}.jsonl`), text);
    await fsp.writeFile(path.join(dir, 'sessions', 'odd', `rollout-x-${NAMED}.jsonl.zst`), (await import('node:zlib')).zstdCompressSync(text));
    await fsp.writeFile(path.join(dir, 'sessions', 'odd', 'notes.txt'), 'x');
    const all = await new CodexIndex(dir).scanAll();
    expect(all.map((m) => [m.sessionId, path.basename(m.file)])).toEqual([[NAMED, `rollout-x-${NAMED}.jsonl`]]);
    expect(all[0].lastActivity).toBe(Date.parse('2026-12-13T12:38:16.737Z'));
  });

  it('reads a rollout again only when it changed, and picks up a new name', async () => {
    const dir = await tmp();
    await fsp.cp(HOME, dir, { recursive: true });
    const idx = new CodexIndex(dir);
    await idx.scanAll();
    const opens = vi.spyOn(fsp, 'open');
    await idx.scanAll();
    expect(opens).not.toHaveBeenCalled();
    await fsp.appendFile(path.join(dir, 'session_index.jsonl'), JSON.stringify({ id: ERRORS, thread_name: 'Renamed', updated_at: '2026-12-13T13:00:00Z' }) + '\n');
    expect((await idx.scanAll()).find((m) => m.sessionId === ERRORS)?.title).toBe('Renamed');
    expect(opens).not.toHaveBeenCalled();
    const named = (await fsp.readdir(path.join(dir, 'sessions'), { recursive: true })).find((f) => f.endsWith(`${NAMED}.jsonl`))!;
    await fsp.appendFile(path.join(dir, 'sessions', named), JSON.stringify({ timestamp: '2026-12-13T13:05:00.000Z', type: 'event_msg', payload: { type: 'task_started' } }) + '\n');
    expect((await idx.scanAll())[0]).toMatchObject({ sessionId: NAMED, lastTurn: 'open', lastActivity: Date.parse('2026-12-13T13:05:00.000Z') });
    expect(opens).toHaveBeenCalledTimes(1);
  });

  it('watch fires (debounced) for chat files and names only, not for databases or locks', async () => {
    const dir = await tmp();
    let n = 0;
    const stop = new CodexIndex(dir).watch(() => n++);
    await fsp.writeFile(path.join(dir, 'state_5.sqlite-wal'), 'x');
    await fsp.mkdir(path.join(dir, 'thread-writer-locks'));
    await fsp.writeFile(path.join(dir, 'thread-writer-locks', `${NAMED}.lock`), '');
    await wait(700);
    expect(n).toBe(0);
    await fsp.mkdir(path.join(dir, 'sessions', '2026', '12', '13'), { recursive: true });
    await fsp.writeFile(path.join(dir, 'sessions', '2026', '12', '13', `rollout-x-${NAMED}.jsonl`), '{}\n');
    await fsp.writeFile(path.join(dir, 'session_index.jsonl'), '{}\n');
    await wait(700);
    expect(n).toBe(1);
    stop();
    await fsp.writeFile(path.join(dir, 'session_index.jsonl'), '{}\n{}\n');
    await wait(700);
    expect(n).toBe(1);
  });
});

describe('never writes under the Codex home', () => {
  /** Every path under root with its size and mtime: what a write, a created lock or a touched file would change. */
  async function snapshot(root: string): Promise<string[]> {
    const out: string[] = [];
    for (const rel of (await fsp.readdir(root, { recursive: true })).sort()) {
      const st = await fsp.stat(path.join(root, rel));
      out.push(`${rel} ${st.isFile() ? st.size : 'dir'} ${st.mtimeMs}`);
    }
    return out;
  }

  it('scan, meta, recentWorkspaces and watch leave the fixture home exactly as it was', async () => {
    const before = await snapshot(HOME);
    const idx = new CodexIndex(HOME);
    const stop = idx.watch(() => {});
    await idx.scanAll();
    await idx.scanAll();
    await idx.meta(NAMED);
    await idx.meta(ARCHIVED);
    await idx.meta('01a26f6a-0000-7000-8000-000000000000');
    await idx.recentWorkspaces();
    stop();
    expect(await snapshot(HOME)).toEqual(before);
  });

  it('opens files only to read them, and never a database, a lock, auth.json or config', async () => {
    // A copy of the fixture with the files Codex keeps beside the chats; none of them may be opened.
    const dir = await tmp();
    await fsp.cp(HOME, dir, { recursive: true });
    const untouchable = ['auth.json', 'config.toml', 'history.jsonl', 'state_5.sqlite', 'state_5.sqlite-wal', 'state_5.sqlite-shm', 'thread_history_1.sqlite',
      path.join('thread-writer-locks', `${NAMED}.lock`), path.join('thread-writer-locks', '.coordination.lock'), 'session_index.jsonl.lock'];
    await fsp.mkdir(path.join(dir, 'thread-writer-locks'));
    for (const f of untouchable) await fsp.writeFile(path.join(dir, f), f.endsWith('.json') ? '{"note":"test sentinel, never read"}' : '');
    const before = await snapshot(dir);

    const seen: { fn: string; target: string; flags?: unknown }[] = [];
    const watchArgs = (obj: object, fns: string[]) => {
      for (const fn of fns) {
        const real = (obj as Record<string, (...a: unknown[]) => unknown>)[fn];
        vi.spyOn(obj as Record<string, (...a: unknown[]) => unknown>, fn).mockImplementation(function (this: unknown, ...a: unknown[]) {
          seen.push({ fn, target: String(a[0]), flags: fn === 'open' || fn === 'openSync' ? a[1] : fn === 'readFile' || fn === 'readFileSync' ? (a[1] as { flag?: string } | undefined)?.flag : undefined });
          return real.apply(this, a);
        });
      }
    };
    const writers = ['writeFile', 'appendFile', 'mkdir', 'rm', 'rmdir', 'unlink', 'rename', 'copyFile', 'cp', 'truncate', 'utimes', 'chmod', 'symlink', 'link', 'mkdtemp'];
    watchArgs(fsp, ['open', 'readFile', ...writers]);
    watchArgs(fs, ['openSync', 'readFileSync', ...writers.map((w) => `${w}Sync`)]);

    const idx = new CodexIndex(dir);
    const stop = idx.watch(() => {});
    await idx.scanAll();
    await idx.meta(NAMED);
    await idx.meta(ARCHIVED);
    await idx.recentWorkspaces();
    stop();
    vi.restoreAllMocks();

    expect(seen.length).toBeGreaterThan(0); // the spies did see the reads
    const under = seen.filter((s) => path.resolve(s.target).startsWith(dir));
    expect(under.filter((s) => writers.includes(s.fn.replace(/Sync$/, '')))).toEqual([]);
    expect(under.filter((s) => s.flags !== undefined && s.flags !== 'r')).toEqual([]);
    const names = under.map((s) => path.relative(dir, s.target));
    for (const f of untouchable) expect(names, f).not.toContain(f);
    expect(names.every((n) => n === 'session_index.jsonl' || /^(sessions|archived_sessions)[\\/].*rollout-[^\\/]+\.jsonl$/.test(n)), names.join('\n')).toBe(true);
    expect(sqliteOpened).toEqual([]);
    expect(await snapshot(dir)).toEqual(before);
  });
});

describe('codexHome', () => {
  it('is CODEX_HOME from the given environment (any case), else ~/.codex', () => {
    expect(codexHome({ CODEX_HOME: 'D:\\codex' })).toBe('D:\\codex');
    expect(codexHome({ Codex_Home: 'D:\\codex2' })).toBe('D:\\codex2');
    expect(codexHome({ CODEX_HOME: '' })).toBe(path.join(os.homedir(), '.codex'));
    expect(codexHome({})).toBe(path.join(os.homedir(), '.codex'));
  });

  it('a function home is resolved once, on first use', async () => {
    const home = vi.fn(() => HOME);
    const idx = new CodexIndex(home);
    expect(home).not.toHaveBeenCalled();
    await idx.scanAll();
    await idx.meta(NAMED);
    expect(home).toHaveBeenCalledTimes(1);
  });
});
