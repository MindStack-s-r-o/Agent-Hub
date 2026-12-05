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
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'created' });
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'attached' });
    expect(s.state.sessions).toHaveLength(1);
    expect(s.state.sessions[0]).toMatchObject({ archived: false, origin: 'created' });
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
    s.addSession({ sessionId: 'a', cwd: 'C:\\x', origin: 'created' });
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
    expect(s.addSession({ sessionId: 'b', cwd: 'C:\\x', origin: 'created' })).not.toHaveProperty('openIn');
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

  it('loads a state whose prefs.theme is unknown without treating it as corrupt', async () => {
    const f = tmp + '\\state.json';
    const session = { sessionId: 'a', cwd: 'C:\\x', addedAt: 't', archived: false, origin: 'created' };
    await fs.writeFile(f, JSON.stringify({ port: null, sessions: [session], prefs: { theme: 'blue' } }));
    expect((await StateStore.load(f)).state.sessions).toHaveLength(1);
    await expect(fs.access(f + '.bad-1')).rejects.toThrow();
  });
});
