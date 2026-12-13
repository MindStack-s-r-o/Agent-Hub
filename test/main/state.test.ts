import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { APP_VERSION, MIGRATIONS, StateStore } from '../../src/main/state.js';

let tmp: string;
beforeEach(async () => { tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-state-')); });
afterEach(() => fs.rm(tmp, { recursive: true, force: true }));

describe('StateStore', () => {
  it('missing file gives defaults; addSession is idempotent; save round-trips', async () => {
    const f = tmp + '\\state.json';
    const s = await StateStore.load(f);
    expect(s.state).toEqual({ port: null, sessions: [], prefs: {} });
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'created', agent: 'claude' });
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'attached', agent: 'claude' });
    expect(s.state.sessions).toHaveLength(1);
    expect(s.state.sessions[0]).toMatchObject({ archived: false, origin: 'created', agent: 'claude' });
    s.update('a', { archived: true });
    s.setPort(1234);
    s.setPref('licenseAccepted', true);
    await s.save();
    const r = (await StateStore.load(f)).state;
    expect(r).toMatchObject({ port: 1234, prefs: { licenseAccepted: true } });
    expect(r.sessions[0]).toMatchObject({ sessionId: 'a', archived: true });
    s.remove('a');
    expect(s.state.sessions).toHaveLength(0);
  });

  it('round-trips the per-chat open/working/attention flags and lastShown', async () => {
    const f = tmp + '\\state.json';
    const s = await StateStore.load(f);
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'created', agent: 'claude' });
    s.update('a', { open: true, working: false, attention: true });
    s.state.lastShown = 'a';
    await s.save();
    const r = (await StateStore.load(f)).state;
    expect(r.sessions[0]).toMatchObject({ open: true, working: false, attention: true });
    expect(r.lastShown).toBe('a');
  });

  it('corrupt file gives defaults and is kept as .bad-<n>', async () => {
    const f = tmp + '\\state.json';
    await fs.writeFile(f, '{nope');
    expect((await StateStore.load(f)).state).toEqual({ port: null, sessions: [], prefs: {} });
    expect(await fs.readFile(f + '.bad-1', 'utf8')).toBe('{nope');
    await fs.writeFile(f, '{nope2');
    await StateStore.load(f);
    expect(await fs.readFile(f + '.bad-2', 'utf8')).toBe('{nope2');
  });

  it('valid JSON of the wrong shape is treated like corrupt', async () => {
    const f = tmp + '\\state.json';
    await fs.writeFile(f, '{"sessions": null}');
    expect((await StateStore.load(f)).state).toEqual({ port: null, sessions: [], prefs: {} });
    expect(await fs.readFile(f + '.bad-1', 'utf8')).toBe('{"sessions": null}');
  });

  it('loads a state with openIn from older runs', async () => {
    const f = tmp + '\\state.json';
    const old = { port: 1, prefs: {}, sessions: [{ sessionId: 'a', cwd: 'C:\\x', addedAt: 't', archived: false, origin: 'created', openIn: 'vscode' }] };
    await fs.writeFile(f, JSON.stringify(old));
    const s = await StateStore.load(f);
    expect(s.state.sessions).toHaveLength(1);
    expect(s.addSession({ sessionId: 'b', cwd: 'C:\\x', origin: 'created', agent: 'claude' })).not.toHaveProperty('openIn');
  });

  it('stamps an unversioned file with the app version and keeps its data', async () => {
    const f = tmp + '\\state.json';
    await fs.writeFile(f, JSON.stringify({ port: 7, sessions: [], prefs: { zoom: 1 } }));
    const s = await StateStore.load(f);
    expect(s.state).toEqual({ port: 7, sessions: [], prefs: { zoom: 1 } });
    await s.save();
    const onDisk = JSON.parse(await fs.readFile(f, 'utf8'));
    expect(onDisk.__internal__.migrations.version).toBe(APP_VERSION);
    expect(onDisk.prefs).toEqual({ zoom: 1 });
  });

  it('runs a migration once on an older file, not again once stamped', async () => {
    const f = tmp + '\\state.json';
    await fs.writeFile(f, JSON.stringify({ port: null, sessions: [], prefs: {}, oldName: 'x' }));
    let runs = 0;
    const opts = { version: '2.0.0', migrations: { '2.0.0': (st: { get(k: string): unknown; set(k: string, v: unknown): void; delete(k: string): void }) => {
      runs++;
      if (st.get('oldName') !== undefined) { st.set('lastShown', st.get('oldName')); st.delete('oldName'); }
    } } };
    expect((await StateStore.load(f, opts)).state).toMatchObject({ lastShown: 'x' });
    expect((await StateStore.load(f, opts)).state).not.toHaveProperty('oldName');
    expect(runs).toBe(1);
  });

  it('keys every migration at or below the app version, so it runs once released', () => {
    const num = (v: string) => v.split(/[-+]/)[0]!.split('.').map(Number) as [number, number, number];
    const pre = (v: string) => (/^[^+]*-/.test(v) ? -1 : 0); // semver: 0.2.0-beta < 0.2.0
    const cmp = (a: string, b: string) => { const x = num(a), y = num(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2] || pre(a) - pre(b); };
    for (const k of Object.keys(MIGRATIONS)) expect(cmp(k, APP_VERSION), `migration ${k} is above ${APP_VERSION}`).toBeLessThanOrEqual(0);
  });

  it('0.1.11 marks every saved chat, archived ones included, as a Claude chat, and keeps an agent already there', async () => {
    const f = tmp + '\\state.json';
    const old = (id: string, archived: boolean) => ({ sessionId: id, cwd: 'C:\\x', addedAt: 't', archived, origin: 'created' });
    await fs.writeFile(f, JSON.stringify({ port: null, prefs: {}, sessions: [old('a', false), old('b', true), { ...old('c', false), agent: 'codex' }],
      __internal__: { migrations: { version: '0.1.10' } } }));
    const opts = { version: '0.1.11', migrations: MIGRATIONS };
    const s = await StateStore.load(f, opts);
    expect(s.state.sessions.map((x) => [x.sessionId, x.agent])).toEqual([['a', 'claude'], ['b', 'claude'], ['c', 'codex']]);
    await s.save();
    // Run again on the migrated file (a save that cannot re-read it drops the recorded version): nothing changes.
    const saved = JSON.parse(await fs.readFile(f, 'utf8'));
    delete saved.__internal__;
    await fs.writeFile(f, JSON.stringify(saved));
    let runs = 0;
    const again = { version: '0.1.11', migrations: { '0.1.11': (st: Parameters<NonNullable<typeof MIGRATIONS['0.1.11']>>[0]) => { runs++; MIGRATIONS['0.1.11']!(st); } } };
    expect((await StateStore.load(f, again)).state.sessions).toEqual(s.state.sessions);
    expect(runs).toBe(1);
  });

  it("keeps a chat's unknown agent as saved, through the migration and a save, never rewritten to Claude", async () => {
    const f = tmp + '\\state.json';
    const session = { sessionId: 'a', cwd: 'C:\\x', addedAt: 't', archived: false, origin: 'created', agent: 'gemini' };
    await fs.writeFile(f, JSON.stringify({ port: null, sessions: [session], prefs: {}, __internal__: { migrations: { version: '0.1.10' } } }));
    const s = await StateStore.load(f);
    expect(s.state.sessions).toEqual([session]);
    await s.save();
    expect((await StateStore.load(f)).state.sessions).toEqual([session]);
    await expect(fs.access(f + '.bad-1')).rejects.toThrow();
  });

  it('addSession refuses an id already saved under another agent, and keeps the saved one', async () => {
    const s = await StateStore.load(tmp + '\\state.json');
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'attached', agent: 'gemini' });
    expect(() => s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'created', agent: 'claude' })).toThrow('already in the hub under another agent');
    expect(s.state.sessions).toEqual([expect.objectContaining({ sessionId: 'a', agent: 'gemini', origin: 'attached' })]);
  });

  it('loads a state whose prefs.theme is unknown without treating it as corrupt', async () => {
    const f = tmp + '\\state.json';
    const session = { sessionId: 'a', cwd: 'C:\\x', addedAt: 't', archived: false, origin: 'created', agent: 'claude' };
    await fs.writeFile(f, JSON.stringify({ port: null, sessions: [session], prefs: { theme: 'blue' } }));
    expect((await StateStore.load(f)).state.sessions).toHaveLength(1);
    await expect(fs.access(f + '.bad-1')).rejects.toThrow();
  });
});
