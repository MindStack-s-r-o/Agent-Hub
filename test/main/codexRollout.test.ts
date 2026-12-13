import { describe, expect, it } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { instant, readCodexMeta } from '../../src/main/codexRollout.js';

// Real rollouts written by codex 0.177.4 (see test/fixtures/codex/README.md).
const HOME = path.resolve('test/fixtures/codex');
const DAY = path.join(HOME, 'sessions', '2026', '12', '13');
const EXEC = '01a26f68-d6ba-75b3-8dd3-0767901efaf9';
const NAMED = '01a26f68-f584-77e0-8c73-cdf48fcf4d3c';
const ABORTED = '01a26f69-0454-7a50-a422-db18addc894c';
const ERRORS = '01a26f69-06f4-7bf2-98d0-7a7ba85b6abb';
const KILLED = '01a26f69-8224-7ee3-829a-44294d4a87b9';
const OTHER_ID = '01a26f6a-0000-7000-8000-000000000000';
const file = (id: string) => path.join(DAY, (dayFiles.find((f) => f.endsWith(`${id}.jsonl`)) ?? `missing-${id}`));
const dayFiles = await fs.readdir(DAY);

type Rec = { timestamp?: unknown; type: string; payload: Record<string, unknown> };
const records = async (id: string): Promise<Rec[]> => (await fs.readFile(file(id), 'utf8')).split('\n').filter(Boolean).map((l) => JSON.parse(l));
const tmp = () => fs.mkdtemp(path.join(os.tmpdir(), 'hub-codex-'));
/** Writes records (or raw lines) as a rollout of `id` in a fresh folder and returns its path. */
async function write(id: string, lines: (Rec | string)[], name = `rollout-2026-12-13T21-37-59-${id}.jsonl`): Promise<string> {
  const f = path.join(await tmp(), name);
  await fs.writeFile(f, lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n');
  return f;
}
const withMeta = (recs: Rec[], change: (p: Record<string, unknown>) => void): Rec[] =>
  recs.map((r, i) => { if (i > 0) return r; const p = structuredClone(r.payload); change(p); return { ...r, payload: p }; });

describe('readCodexMeta on real rollouts', () => {
  it('reads an extension chat: id, folder, source, originator, first prompt, last record time, turn state', async () => {
    expect(await readCodexMeta(file(NAMED))).toMatchObject({
      sessionId: NAMED, agent: 'codex', file: file(NAMED), cwd: 'C:\\Repos\\demo',
      source: 'vscode', originator: 'codex_vscode', entrypoint: 'vscode', parentThreadId: null, forkedFromId: null,
      title: 'Hello Codex, this is the first message of the demo chat.', prompt: 'Hello Codex, this is the first message of the demo chat.',
      lastActivity: Date.parse('2026-12-13T12:38:16.737Z'), lastTurn: 'complete', apiError: false,
    });
  });

  it('reads an exec run as source exec', async () => {
    expect(await readCodexMeta(file(EXEC))).toMatchObject({ sessionId: EXEC, source: 'exec', originator: 'codex_exec', entrypoint: 'exec',
      title: 'Single-turn exec: say hello from codex exec', lastTurn: 'complete' });
  });

  it("takes the user's own text as the prompt, not Codex's environment_context or turn_aborted messages", async () => {
    const recs = await records(ABORTED);
    expect(recs.some((r) => JSON.stringify(r.payload).includes('<environment_context>'))).toBe(true);
    expect(recs.some((r) => JSON.stringify(r.payload).includes('<turn_aborted>'))).toBe(true);
    expect(await readCodexMeta(file(ABORTED))).toMatchObject({ title: 'SLOW: write a very long answer please', lastTurn: 'aborted', apiError: false });
  });

  it('falls back to the user.text response item when there is no UserMessage event', async () => {
    const recs = (await records(NAMED)).filter((r) => !(r.type === 'event_msg' && r.payload.type === 'item_completed'));
    expect((await readCodexMeta(await write(NAMED, recs)))?.title).toBe('Hello Codex, this is the first message of the demo chat.');
  });

  it('reads an older user_message event as the prompt, cut to one line of 80 characters', async () => {
    const [meta] = await records(NAMED);
    const long = 'line one\n  line two ' + 'x'.repeat(100);
    const m = await readCodexMeta(await write(NAMED, [meta, { timestamp: '2026-12-13T12:38:00.900Z', type: 'event_msg', payload: { type: 'user_message', message: long } }]));
    expect(m?.title).toBe(('line one line two ' + 'x'.repeat(100)).slice(0, 80));
  });

  it('marks a turn that failed (task_complete with an error) as an API error until the next turn completes', async () => {
    const recs = await records(ERRORS);
    expect(await readCodexMeta(file(ERRORS))).toMatchObject({ lastTurn: 'complete', apiError: false, cwd: 'C:\\Repos\\other' });
    const failedAt = recs.findLastIndex((r) => r.type === 'event_msg' && r.payload.type === 'task_complete' && r.payload.error);
    expect(await readCodexMeta(await write(ERRORS, recs.slice(0, failedAt + 1)))).toMatchObject({ lastTurn: 'error', apiError: true });
    // the next turn starts: no longer an error while it runs
    expect(await readCodexMeta(await write(ERRORS, recs.slice(0, failedAt + 2)))).toMatchObject({ lastTurn: 'open', apiError: false });
  });

  it('counts an older separate error event for the turn it is in', async () => {
    const [meta] = await records(NAMED);
    const ev = (type: string, t: string) => ({ timestamp: t, type: 'event_msg', payload: { type } });
    const m = await readCodexMeta(await write(NAMED, [meta, ev('task_started', '2026-12-13T12:38:01Z'), ev('error', '2026-12-13T12:38:02Z'), ev('task_complete', '2026-12-13T12:38:03Z')]));
    expect(m).toMatchObject({ lastTurn: 'error', apiError: true });
  });

  it('leaves a turn cut off by a killed app-server open', async () => {
    expect(await readCodexMeta(path.join(DAY, dayFiles.find((f) => f.includes(KILLED))!))).toMatchObject({ lastTurn: 'open', apiError: false,
      title: 'SLOW: this turn is cut off by killing codex app-server', lastActivity: Date.parse('2026-12-13T12:38:35.342Z') });
  });

  it('fullAccess is true only for never + danger-full-access in the newest turn_context', async () => {
    const recs = await records(NAMED);
    const contexts = recs.flatMap((r, i) => (r.type === 'turn_context' ? [i] : []));
    expect(contexts.length).toBeGreaterThan(1);
    const setContext = (i: number, change: Record<string, unknown>) =>
      recs.map((r, j) => (j === i ? { ...r, payload: { ...r.payload, ...change } } : r));
    const full = async (lines: Rec[]) => (await readCodexMeta(await write(NAMED, lines)))?.fullAccess;
    expect(await full(recs)).toBe(true);
    expect(await full(setContext(contexts.at(-1)!, { approval_policy: 'on-request' }))).toBe(false);
    expect(await full(setContext(contexts.at(-1)!, { sandbox_policy: { type: 'workspace-write' } }))).toBe(false);
    // the newest one decides: an earlier safe turn does not matter, an earlier full-access turn does not either
    expect(await full(setContext(contexts[0], { approval_policy: 'on-request' }))).toBe(true);
    expect(await full(recs.filter((r) => r.type !== 'turn_context'))).toBe(false);
  });

  it('fullAccess is read from the tail of a large file, and from the head when the tail has no turn_context', async () => {
    const recs = await records(NAMED);
    const i = recs.findIndex((r) => r.type === 'turn_context');
    const safe = { ...recs[i], payload: { ...recs[i].payload, approval_policy: 'on-request' } };
    const pad = Array.from({ length: 400 }, (_, n) => ({ timestamp: '2026-12-13T12:39:00Z', type: 'response_item', payload: { type: 'reasoning', n, text: 'p'.repeat(1000) } }));
    const big = (head: Rec, tail: Rec[]) => write(NAMED, [...recs.slice(0, i), head, ...recs.slice(i + 1, 10), ...pad, ...tail]);
    expect((await readCodexMeta(await big(recs[i], [safe])))?.fullAccess).toBe(false);
    expect((await readCodexMeta(await big(safe, [recs[i]])))?.fullAccess).toBe(true);
    expect((await readCodexMeta(await big(recs[i], [])))?.fullAccess).toBe(true);
    expect((await readCodexMeta(await big(safe, [])))?.fullAccess).toBe(false);
  });

  it('rejects a file whose session_meta id is not the id in its name, and files not named like a rollout', async () => {
    const recs = await records(NAMED);
    expect(await readCodexMeta(await write(OTHER_ID, recs))).toBeNull();
    expect(await readCodexMeta(await write(NAMED, recs, `${NAMED}.jsonl`))).toBeNull();
    expect(await readCodexMeta(await write(NAMED, recs.slice(1)))).toBeNull(); // no session_meta
    expect(await readCodexMeta(path.join(DAY, 'rollout-2026-12-13T00-00-00-' + OTHER_ID + '.jsonl'))).toBeNull(); // missing
  });
});

describe('time: instants only, never the file name', () => {
  it('instant() takes ISO times that name their zone, nothing else', () => {
    expect(instant('2026-12-13T12:38:16.737Z')).toBe(Date.UTC(2026, 11, 13, 12, 38, 16, 737));
    expect(instant('2026-12-13T12:38:01.109703571Z')).toBe(Date.UTC(2026, 11, 13, 12, 38, 1, 109));
    expect(instant('2026-12-13T21:38:16+09:00')).toBe(Date.UTC(2026, 11, 13, 12, 38, 16));
    expect(instant('2026-12-13T21:38:16+0900')).toBe(Date.UTC(2026, 11, 13, 12, 38, 16));
    for (const bad of ['2026-12-13T12:38:16', '2026-12-13T12:38:16.737', '2026-12-13', '12:38Z', 'yesterday', '', 1797165496737, null, undefined])
      expect(instant(bad), String(bad)).toBeNull();
  });

  it('the file name (local time of thread start) and the date folders do not move lastActivity', async () => {
    const text = await fs.readFile(file(NAMED));
    const want = Date.parse('2026-12-13T12:38:16.737Z');
    // 21-37-59 in the real name is UTC+9; here the name says another day and hour, in a folder a day off
    const dir = path.join(await tmp(), 'sessions', '2026', '12', '14');
    await fs.mkdir(dir, { recursive: true });
    const moved = path.join(dir, `rollout-2026-12-14T03-00-00-${NAMED}.jsonl`);
    await fs.writeFile(moved, text);
    expect((await readCodexMeta(file(NAMED)))?.lastActivity).toBe(want);
    expect((await readCodexMeta(moved))?.lastActivity).toBe(want);
  });

  it('ignores a zone-less record timestamp and takes one with an offset as the instant it names', async () => {
    const recs = await records(NAMED);
    const ev = (timestamp: string) => ({ timestamp, type: 'event_msg', payload: { type: 'token_count' } });
    expect((await readCodexMeta(await write(NAMED, [...recs, ev('2026-12-20T09:00:00.000')])))?.lastActivity).toBe(Date.parse('2026-12-13T12:38:16.737Z'));
    expect((await readCodexMeta(await write(NAMED, [...recs, ev('2026-12-13T22:00:00.000+09:00')])))?.lastActivity).toBe(Date.UTC(2026, 11, 13, 13));
  });

  it("falls back to session_meta's own timestamp, then to the file's mtime", async () => {
    const [meta] = await records(NAMED);
    const bare = { ...meta, timestamp: undefined };
    expect((await readCodexMeta(await write(NAMED, [bare])))?.lastActivity).toBe(Date.parse('2026-12-13T12:37:59.301Z'));
    const f = await write(NAMED, [withMeta([bare], (p) => { p.timestamp = '2026-12-13T12:37:59.301'; })[0]]);
    await fs.utimes(f, 1_800_000_000, 1_800_000_000);
    expect((await readCodexMeta(f))?.lastActivity).toBe(1_800_000_000_000);
  });
});

describe('sources', () => {
  it('names an object source by its kind and a spawned thread a sub-agent', async () => {
    const recs = await records(NAMED);
    const sub = await readCodexMeta(await write(NAMED, withMeta(recs, (p) => { p.source = { subagent: { thread_spawn: { parent_thread_id: EXEC, depth: 1 } } }; p.parent_thread_id = EXEC; })));
    expect(sub).toMatchObject({ source: 'subagent', entrypoint: 'subagent', parentThreadId: EXEC });
    expect(await readCodexMeta(await write(NAMED, withMeta(recs, (p) => { p.source = { custom: 'x' }; })))).toMatchObject({ source: 'custom', entrypoint: 'custom' });
    // a parent makes it a sub-agent even under a plain source
    expect(await readCodexMeta(await write(NAMED, withMeta(recs, (p) => { p.parent_thread_id = EXEC; })))).toMatchObject({ source: 'vscode', entrypoint: 'subagent' });
    expect(await readCodexMeta(await write(NAMED, withMeta(recs, (p) => { p.forked_from_id = EXEC; })))).toMatchObject({ entrypoint: 'vscode', forkedFromId: EXEC });
  });

  it('without a source, tells the writer by its originator', async () => {
    const recs = await records(NAMED);
    const by = async (originator: string) => (await readCodexMeta(await write(NAMED, withMeta(recs, (p) => { delete p.source; p.originator = originator; }))))?.source;
    expect(await by('codex_vscode')).toBe('vscode');
    expect(await by('codex_cli_rs')).toBe('cli');
    expect(await by('codex-tui')).toBe('cli');
    expect(await by('codex_exec')).toBe('exec');
    expect(await by('VS Code')).toBeNull();
  });
});

describe('reading', () => {
  it('skips malformed lines', async () => {
    const recs = await records(NAMED);
    const lines: (Rec | string)[] = [recs[0], '{"broken', '', '[1,2]', '42', 'null', 'not json at all', ...recs.slice(1, -1), '{"timestamp":"2026-12-13T12:39'];
    expect(await readCodexMeta(await write(NAMED, lines))).toMatchObject({
      sessionId: NAMED, title: 'Hello Codex, this is the first message of the demo chat.',
      lastActivity: Date.parse(String(recs.at(-2)!.timestamp)), lastTurn: 'open', // the last task_complete was cut
    });
  });

  it('reads only the head and the tail of a large file', async () => {
    const recs = await records(NAMED);
    const pad = (i: number, timestamp?: string) => ({ timestamp, type: 'response_item', payload: { type: 'reasoning', i, text: 'p'.repeat(1000) } });
    // about 1 MB dated 2030 right after the head, then 400 KB of undated records: the tail holds none of the 2030 ones
    const dated = Array.from({ length: 1000 }, (_, i) => pad(i, '2030-01-01T00:00:00Z'));
    const undated = Array.from({ length: 400 }, (_, i) => pad(i));
    const f = await write(NAMED, [...recs.slice(0, 10), ...dated, ...undated, ...recs.slice(10)]);
    const m = await readCodexMeta(f);
    expect(m).toMatchObject({ title: 'Hello Codex, this is the first message of the demo chat.', lastTurn: 'complete', lastActivity: Date.parse('2026-12-13T12:38:16.737Z') });
  });

  it('grows the head read to the end of the long session_meta line, within its cap', async () => {
    const first = (await fs.readFile(file(NAMED), 'utf8')).indexOf('\n');
    expect(first).toBeGreaterThan(16 * 1024); // the base instructions are in it
    expect((await readCodexMeta(file(NAMED), { headBytes: 4096, tailBytes: 4096 }))?.lastActivity).toBe(Date.parse('2026-12-13T12:38:16.737Z'));
    expect(await readCodexMeta(file(NAMED), { headBytes: 4096, maxHeadBytes: 8192 })).toBeNull();
  });

  const said = (message: string, timestamp = '2026-12-13T12:40:00Z') => ({ timestamp, type: 'event_msg', payload: { type: 'user_message', message } });
  const filler = (bytes: number, timestamp = '2026-12-13T12:39:00Z') =>
    ({ timestamp, type: 'response_item', payload: { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'd'.repeat(bytes) }] } });

  it('grows the head read to the first prompt past a long AGENTS.md, and never takes a later prompt as the title', async () => {
    const [meta] = await records(NAMED);
    const lines = [meta, filler(70_000), said('FIRST prompt'), filler(300_000), said('LATER prompt')];
    expect((await readCodexMeta(await write(NAMED, lines)))?.title).toBe('FIRST prompt');
    // past the head's cap the title stays unknown rather than a later message
    expect((await readCodexMeta(await write(NAMED, lines), { maxHeadBytes: 65_536 }))?.title).toBeNull();
  });

  it('grows the tail read past a last record longer than the tail, and else takes the mtime, never the thread start', async () => {
    const [meta] = await records(NAMED);
    const ev = (type: string, timestamp: string) => ({ timestamp, type: 'event_msg', payload: { type } });
    const lines = [meta, said('hi', '2026-12-13T12:38:00Z'), ev('task_started', '2026-12-13T12:38:01Z'), filler(100_000, '2026-12-13T12:39:00Z'),
      { timestamp: '2026-12-13T18:00:00Z', type: 'compacted', payload: { message: '', replacement_history: [{ text: 'c'.repeat(300_000) }] } }];
    const f = await write(NAMED, lines);
    await fs.utimes(f, 1_800_000_000, 1_800_000_000);
    expect(await readCodexMeta(f)).toMatchObject({ lastActivity: Date.parse('2026-12-13T18:00:00Z'), lastTurn: 'open' });
    expect(await readCodexMeta(f, { maxTailBytes: 256 * 1024 })).toMatchObject({ lastActivity: 1_800_000_000_000, lastTurn: null });
  });

  it('reads a compressed rollout (.jsonl.zst), and leaves out one past the cap', async () => {
    const f = path.join(await tmp(), `rollout-2026-12-13T21-37-59-${NAMED}.jsonl.zst`);
    await fs.writeFile(f, zlib.zstdCompressSync(await fs.readFile(file(NAMED))));
    const plain = await readCodexMeta(file(NAMED));
    expect(await readCodexMeta(f)).toEqual({ ...plain, file: f });
    expect(await readCodexMeta(f, { maxZstBytes: 16 * 1024 })).toBeNull(); // decompresses to about 42 KB
    await fs.writeFile(f, 'not zstd');
    expect(await readCodexMeta(f)).toBeNull();
  });
});
