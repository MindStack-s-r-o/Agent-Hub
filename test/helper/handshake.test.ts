import os from 'node:os';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { HelperServer, type HelperConn } from '../../src/main/helperServer.js';
import { MAX_PAYLOAD, replyMac } from '../../src/shared/protocol.js';
import { createHelperClient } from '../../helper/src/client.js';

const UUID = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';

let server: HelperServer, port: number, token: string;
const stoppers: Array<() => void> = [];

beforeEach(() => {
  server = new HelperServer();
  server.arm();
});
afterEach(async () => {
  for (const s of stoppers.splice(0)) s();
  await server.stop();
});

const onceHello = () => new Promise<HelperConn>((res) => server.once('hello', res));
const handlers = () => ({
  open: vi.fn(async () => 'opened'),
  new: vi.fn(async () => 'new'),
  closeAllChats: vi.fn(async () => 0),
  closeFiles: vi.fn(async () => 0),
  close: vi.fn(async () => 1),
  listTabs: vi.fn(async () => [{ label: 'Claude', active: true, column: 1 }]),
  terminal: vi.fn(async () => undefined),
  showTerminal: vi.fn(async () => undefined),
  closeTerminal: vi.fn(async () => undefined),
  closeAllTerminals: vi.fn(async () => undefined),
  restartTerminal: vi.fn(async () => undefined),
  terminals: vi.fn(async () => [{ sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', busy: false }]),
  endChat: vi.fn(async () => 'ended'),
});
const AGENTS = [{ id: 'claude', version: '2.1.0', state: 'ready' }, { id: 'codex', version: null, state: 'missing' }] as const;
function client(h = handlers(), extra: Partial<Parameters<typeof createHelperClient>[0]> = {}) {
  const c = createHelperClient({ port, token, windowId: 'w1', handlers: h, agents: () => [...AGENTS], ...extra });
  stoppers.push(() => c.stop());
  return { c, h };
}

describe('createHelperClient', () => {
  it('says hello, runs commands, validates open ids, reports tabs, reconnects after the hub drops the socket', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const onHello = vi.fn();
    const { c, h } = client(undefined, { onHello });
    const conn = await hello;
    expect(conn.windowId).toBe('w1');

    await expect(conn.call('open', { agent: 'claude', sessionId: UUID })).rejects.toThrow(/folder is required/);
    expect(h.open).not.toHaveBeenCalled();
    await expect(conn.call('open', { sessionId: 'bad' })).rejects.toThrow();
    await expect(conn.call('open', { agent: 'claude', sessionId: UUID, folder: '-x' })).rejects.toThrow(/Folder/);
    await expect(conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() })).resolves.toBe('opened');
    expect(h.open).toHaveBeenCalledTimes(1);
    await expect(conn.call('listTabs')).resolves.toEqual([{ label: 'Claude', active: true, column: 1 }]);
    await expect(conn.call('close', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() })).resolves.toBe(1);
    await expect(conn.call('close', { sessionId: 'x', folder: os.tmpdir() })).rejects.toThrow(/UUID/);
    expect(h.close).toHaveBeenCalledTimes(1);
    await expect(conn.call('nope' as never)).rejects.toThrow(/unknown/i);
    await expect(conn.call('new', { agent: 'claude' })).rejects.toThrow(/folder/i);
    h.new.mockRejectedValueOnce(new Error('boom'));
    await expect(conn.call('new', { agent: 'claude', folder: os.tmpdir() })).rejects.toThrow('boom');
    expect(onHello).toHaveBeenCalledTimes(1);

    const tabs = new Promise((res) => server.once('tabsChanged', (_c, t) => res(t)));
    c.tabsChanged([{ label: 'A', active: false, column: undefined }]);
    await expect(tabs).resolves.toEqual([{ label: 'A', active: false, column: undefined }]);

    const again = onceHello();
    const wss = (server as unknown as { wss: WebSocketServer }).wss;
    for (const ws of wss.clients) ws.terminate();
    await expect(Promise.race([again, new Promise((_r, rej) => setTimeout(() => rej(new Error('no reconnect in 3s')), 3000))])).resolves.toBeTruthy();
    expect(onHello).toHaveBeenCalledTimes(2);
  }, 10000);

  it('a wrong token never gets hello accepted and never runs a handler', async () => {
    ({ port } = await server.start());
    token = 'f'.repeat(64);
    const hello = vi.fn();
    server.on('hello', hello);
    // The hub must really see the attempt (challenge) and then lose the socket, so this cannot pass vacuously.
    const wss = (server as unknown as { wss: WebSocketServer }).wss;
    const challenged: string[] = [];
    const hubSawClose = new Promise<void>((res) => wss.on('connection', (ws) => {
      ws.on('message', (d) => challenged.push(JSON.parse(d.toString()).type));
      ws.on('close', () => res());
    }));
    const { h } = client();
    await hubSawClose;
    expect(challenged).toEqual(['challenge']);
    expect(hello).not.toHaveBeenCalled();
    expect(server.get()).toBeUndefined();
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
  });

  it('commands wait for a slow onHello before any handler runs', async () => {
    ({ port, token } = await server.start());
    const events: string[] = [];
    const h = handlers();
    h.open.mockImplementation((async () => { events.push('open'); }) as never);
    const hello = onceHello();
    client(h, { onHello: () => new Promise<void>((res) => setTimeout(() => { events.push('setup done'); res(); }, 300)) });
    const conn = await hello;
    await conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() });
    expect(events).toEqual(['setup done', 'open']);
  });

  it('answers ok:false (no hang) when a handler result cannot be serialised', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    h.listTabs.mockImplementation((async () => 10n) as never);
    const hello = onceHello();
    client(h);
    await expect((await hello).call('listTabs', undefined, 2000)).rejects.toThrow('result could not be sent');
  });

  it('runs one command at a time', async () => {
    ({ port, token } = await server.start());
    const events: string[] = [];
    let release1!: () => void;
    const h = handlers();
    h.open.mockImplementationOnce((async () => { events.push('start1'); await new Promise<void>((r) => { release1 = r; }); events.push('end1'); }) as never);
    h.open.mockImplementationOnce((async () => { events.push('start2'); }) as never);
    const hello = onceHello();
    client(h);
    const conn = await hello;
    const p1 = conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() });
    const p2 = conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() });
    await vi.waitFor(() => expect(events).toEqual(['start1']));
    await new Promise((r) => setTimeout(r, 150));
    expect(events).toEqual(['start1']);
    release1();
    await Promise.all([p1, p2]);
    expect(events).toEqual(['start1', 'end1', 'start2']);
  });

  it('a timed-out command still blocks the next until it settles', async () => {
    ({ port, token } = await server.start());
    const events: string[] = [];
    let release1!: () => void;
    const h = handlers();
    h.open.mockImplementationOnce((async () => { events.push('start1'); await new Promise<void>((r) => { release1 = r; }); events.push('end1'); }) as never);
    h.open.mockImplementationOnce((async () => { events.push('start2'); }) as never);
    const hello = onceHello();
    client(h);
    const conn = await hello;
    await expect(conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() }, 100)).rejects.toThrow(/timeout/);
    const p2 = conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() });
    await new Promise((r) => setTimeout(r, 150));
    expect(events).toEqual(['start1']);
    release1();
    await p2;
    expect(events).toEqual(['start1', 'end1', 'start2']);
  });

  it('open rejects a folder that does not exist', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    const missing = String.raw`C:\no\such\folder-` + Date.now();
    await expect(conn.call('open', { agent: 'claude', sessionId: UUID, folder: missing })).rejects.toThrow('Folder not found: ' + missing);
    expect(h.open).not.toHaveBeenCalled();
  });

  it('open, new and close require a known agent, checked before anything runs', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    const folder = String.raw`C:\Repos\Demo`;
    for (const agent of [undefined, 'gemini', 'Claude', 5]) {
      const a = { agent: agent as never, folder };
      await expect(conn.call('open', { ...a, sessionId: UUID })).rejects.toThrow('open: agent must be a known agent');
      await expect(conn.call('close', { ...a, sessionId: UUID })).rejects.toThrow('close: agent must be a known agent');
      await expect(conn.call('new', a)).rejects.toThrow('new: agent must be a known agent');
    }
    expect(h.open).not.toHaveBeenCalled();
    expect(h.close).not.toHaveBeenCalled();
    expect(h.new).not.toHaveBeenCalled();
  });

  it('terminal requires a UUID and an existing folder', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    await expect(conn.call('terminal', { sessionId: 'bad', folder: os.tmpdir() })).rejects.toThrow(/sessionId must be a UUID/);
    await expect(conn.call('terminal', { sessionId: UUID })).rejects.toThrow(/folder is required/);
    const missing = String.raw`C:\no\such\folder-` + Date.now();
    await expect(conn.call('terminal', { sessionId: UUID, folder: missing })).rejects.toThrow('Folder not found: ' + missing);
    expect(h.terminal).not.toHaveBeenCalled();
    await expect(conn.call('terminal', { sessionId: UUID, folder: os.tmpdir() })).resolves.toBeUndefined();
    expect(h.terminal).toHaveBeenCalledWith({ sessionId: UUID, folder: os.tmpdir() });
  });

  it('showTerminal, closeTerminal and restartTerminal validate their ids', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    const OTHER = '11111111-1111-4111-8111-111111111111';
    await expect(conn.call('showTerminal', { sessionId: 'bad', visible: true })).rejects.toThrow(/sessionId/);
    await expect(conn.call('showTerminal', { sessionId: UUID })).rejects.toThrow(/visible/);
    await expect(conn.call('closeTerminal', {})).rejects.toThrow(/sessionId/);
    await expect(conn.call('restartTerminal', { from: 'bad', sessionId: UUID, visible: true })).rejects.toThrow(/from/);
    await expect(conn.call('restartTerminal', { from: UUID, sessionId: 'bad', visible: true })).rejects.toThrow(/sessionId/);
    await expect(conn.call('restartTerminal', { from: UUID, sessionId: OTHER })).rejects.toThrow(/visible/);
    for (const fn of [h.showTerminal, h.closeTerminal, h.restartTerminal]) expect(fn).not.toHaveBeenCalled();

    await expect(conn.call('showTerminal', { visible: false })).resolves.toBeUndefined(); // no chat: just hide the panel
    await expect(conn.call('showTerminal', { sessionId: UUID, visible: true })).resolves.toBeUndefined();
    await expect(conn.call('closeTerminal', { sessionId: UUID })).resolves.toBeUndefined();
    await expect(conn.call('restartTerminal', { from: UUID, sessionId: OTHER, visible: false })).resolves.toBeUndefined();
    await expect(conn.call('closeAllTerminals')).resolves.toBeUndefined();
    expect(h.showTerminal).toHaveBeenCalledTimes(2);
    expect(h.closeTerminal).toHaveBeenCalledTimes(1);
    expect(h.restartTerminal).toHaveBeenCalledWith({ from: UUID, sessionId: OTHER, visible: false });
    expect(h.closeAllTerminals).toHaveBeenCalledTimes(1);
  });

  it('terminals answers while another command is still running', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    h.open.mockImplementation((() => new Promise(() => { /* never settles */ })) as never);
    const hello = onceHello();
    client(h);
    const conn = await hello;
    void conn.call('open', { agent: 'claude', sessionId: UUID, folder: os.tmpdir() }, 100).catch(() => { /* timeout */ });
    await vi.waitFor(() => expect(h.open).toHaveBeenCalledTimes(1));
    await expect(conn.call('terminals', undefined, 2000)).resolves.toEqual([{ sessionId: UUID, busy: false }]);
  });

  it('forwards strayPanel reports to the hub, dropping a non-UUID id', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const got = new Promise<unknown[]>((res) => server.once('strayPanel', (id) => res([id])));
    c.strayPanel(UUID);
    await expect(got).resolves.toEqual([UUID]);
    const got2 = new Promise<unknown[]>((res) => server.once('strayPanel', (id) => res([id])));
    c.strayPanel('not-a-uuid');
    await expect(got2).resolves.toEqual([undefined]);
  });

  it('forwards file links to the hub, dropping a bad line and refusing a missing folder', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const next = () => new Promise<unknown[]>((res) => server.once('openFile', (...a) => res(a)));
    const S = '11111111-1111-4111-8111-111111111111';
    const none = { raw: undefined, sessionId: undefined };
    let got = next();
    c.openFile('C:\\r', 'C:\\r\\a.ts', 7, 'a.ts', S);
    await expect(got).resolves.toEqual(['C:\\r', 'C:\\r\\a.ts', 7, { raw: 'a.ts', sessionId: S }]);
    // The hub closes the socket on a bad value, so each of these arriving at all proves the value was dropped.
    for (const bad of [0, -1, 1.5, '3', undefined]) {
      got = next();
      c.openFile('C:\\r', 'C:\\r\\a.ts', bad);
      await expect(got).resolves.toEqual(['C:\\r', 'C:\\r\\a.ts', undefined, none]);
    }
    for (const [raw, sessionId] of [['', 'not-a-uuid'], [3, 7], ['x'.repeat(5000), undefined]]) {
      got = next();
      c.openFile('C:\\r', 'C:\\r\\a.ts', 1, raw, sessionId);
      await expect(got).resolves.toEqual(['C:\\r', 'C:\\r\\a.ts', 1, none]);
    }
    got = next();
    c.openFile(undefined, 'C:\\r\\x.ts', 1);
    c.openFile('C:\\r', '', 1);
    c.openFile('C:\\r', 'C:\\r\\b.ts', 2);
    await expect(got).resolves.toEqual(['C:\\r', 'C:\\r\\b.ts', 2, none]);
  });

  it('sends the agents in hello', async () => {
    ({ port, token } = await server.start());
    const got = new Promise<unknown>((res) => server.once('hello', (_c, _r, agents) => res(agents)));
    client();
    await expect(got).resolves.toEqual(AGENTS);
  });

  it('sends only agents the hub accepts in hello: an overlong error is cut, an invalid entry is left out, nothing usable falls back', async () => {
    ({ port, token } = await server.start());
    const hello = (agents: () => unknown) => {
      const got = new Promise<unknown>((res) => server.once('hello', (_c, _r, a) => res(a)));
      client(undefined, { agents: agents as never });
      return got;
    };
    const cut = (await hello(() => [AGENTS[0], { id: 'codex', version: '1', state: 'failed', error: 'x'.repeat(900) }])) as { error: string }[];
    expect(cut[1].error).toBe('x'.repeat(500));
    for (const s of stoppers.splice(0)) s();
    await expect(hello(() => [AGENTS[0], { id: 'codex', version: null, state: 'bogus' }])).resolves.toEqual([AGENTS[0]]);
    for (const s of stoppers.splice(0)) s();
    await expect(hello(() => { throw new Error('boom'); })).resolves.toEqual([{ id: 'claude', version: null, state: 'failed', error: 'The helper could not read the agents' }]);
  });

  it('new for codex requires a pendingId UUID', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    const folder = os.tmpdir();
    await expect(conn.call('new', { agent: 'codex', folder })).rejects.toThrow('new: pendingId must be a UUID');
    await expect(conn.call('new', { agent: 'codex', folder, pendingId: 'bad' })).rejects.toThrow('new: pendingId must be a UUID');
    expect(h.new).not.toHaveBeenCalled();
    await expect(conn.call('new', { agent: 'codex', folder, pendingId: UUID })).resolves.toBe('new');
    await expect(conn.call('new', { agent: 'claude', folder })).resolves.toBe('new');
    expect(h.new).toHaveBeenCalledTimes(2);
  });

  it('close takes the pendingId of a new Codex chat instead of a session id, also when its folder is gone', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    await expect(conn.call('close', { agent: 'codex', pendingId: 'bad' })).rejects.toThrow('close: pendingId must be a UUID');
    await expect(conn.call('close', { agent: 'claude', pendingId: UUID })).rejects.toThrow('close: sessionId must be a UUID');
    expect(h.close).not.toHaveBeenCalled();
    await expect(conn.call('close', { agent: 'codex', pendingId: UUID })).resolves.toBe(1);
  });

  it('drops a chatStarted with a non-UUID id instead of sending it', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const got: unknown[] = [];
    server.on('chatStarted', (m) => got.push(m));
    const folder = os.tmpdir();
    c.chatStarted({ sessionId: 'bad', folder });
    c.chatStarted({ sessionId: UUID, folder, pendingId: 'bad' });
    c.chatStarted({ sessionId: UUID, folder, replaces: 'bad' });
    c.chatStarted({ sessionId: UUID, folder, branchOf: 'bad' });
    c.chatStarted({ sessionId: UUID, folder: '/tmp' });
    c.chatStarted({ sessionId: UUID, folder });
    // A bad one would make the hub close the socket; the good one arriving last proves the others never left.
    await vi.waitFor(() => expect(got).toEqual([{ sessionId: UUID, folder, pendingId: undefined, replaces: undefined, branchOf: undefined }]));
    expect(warn).toHaveBeenCalledTimes(5);
    expect(String(warn.mock.calls[0])).toContain('chatStarted');
    expect(String(warn.mock.calls[0])).not.toContain('bad');
    warn.mockRestore();
  });

  it('agentLive sends at most 256 threads', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const next = () => new Promise<unknown[]>((res) => server.once('agentLive', (...a) => res(a)));
    const thread = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, cwd: 'C:/r', status: 'idle' as const, hubPlaced: false });
    let got = next();
    c.agentLive(Array.from({ length: 300 }, (_, i) => thread(i)), [UUID, 'bad']);
    const [threads, pending] = (await got) as [Array<{ id: string }>, string[]];
    expect(threads).toHaveLength(256);
    expect(threads[255].id).toBe(thread(255).id);
    expect(pending).toEqual([UUID]);
    got = next();
    c.agentLive([thread(1), { ...thread(2), id: 'bad' }, { ...thread(3), cwd: '/tmp' }], []);
    expect((await got)[0]).toEqual([thread(1)]);
    warn.mockRestore();
  });

  it('agentLive keeps its message under the hub payload limit, dropping the threads past it, and the socket survives', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const next = () => new Promise<unknown[]>((res) => server.once('agentLive', (...a) => res(a)));
    const cut = (p: Promise<unknown[]>) => Promise.race([p, new Promise((res) => setTimeout(() => res('no message: the hub dropped the socket'), 1500))]);
    const thread = (i: number) => ({ id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, cwd: 'C:/' + 'x'.repeat(1000), status: 'idle' as const, hubPlaced: false });
    const all = Array.from({ length: 256 }, (_, i) => thread(i));
    const got = next();
    c.agentLive(all, []);
    const sent = (await cut(got)) as [ReturnType<typeof thread>[], string[]];
    expect(Array.isArray(sent)).toBe(true);
    const [threads] = sent;
    expect(threads.length).toBeGreaterThan(40);
    expect(threads.length).toBeLessThan(256);
    expect(threads).toEqual(all.slice(0, threads.length));
    expect(Buffer.byteLength(JSON.stringify({ type: 'agentLive', agent: 'codex', threads, openPending: [] }))).toBeLessThanOrEqual(MAX_PAYLOAD);
    expect(String(warn.mock.calls.at(-1))).toContain(String(256 - threads.length));
    expect(String(warn.mock.calls.flat())).not.toContain('xxxx');
    const again = next();
    c.agentLive([thread(1)], []); // the same connection still carries messages
    expect((await cut(again))).toEqual([[thread(1)], []]);
    warn.mockRestore();
  });

  it('forwards agentStatus, reloadEditor, refusedOpen and the stray panel agent', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const next = (ev: string) => new Promise<unknown[]>((res) => server.once(ev, (...a) => res(a)));
    c.agentStatus([]); // refused by the hub: dropped here
    let got = next('agentStatus');
    c.agentStatus([...AGENTS]);
    await expect(got).resolves.toEqual([AGENTS]);
    got = next('reloadEditor');
    c.reloadEditor();
    await expect(got).resolves.toEqual([]);
    got = next('refusedOpen');
    c.refusedOpen();
    await expect(got).resolves.toEqual([]);
    got = next('strayPanel');
    c.strayPanel(UUID, 'codex');
    await expect(got).resolves.toEqual([UUID, 'codex']);
    warn.mockRestore();
  });

  it('endChat requires a UUID', async () => {
    ({ port, token } = await server.start());
    const h = handlers();
    const hello = onceHello();
    client(h);
    const conn = await hello;
    await expect(conn.call('endChat', { sessionId: 'bad' })).rejects.toThrow(/sessionId must be a UUID/);
    await expect(conn.call('endChat', {})).rejects.toThrow(/sessionId must be a UUID/);
    expect(h.endChat).not.toHaveBeenCalled();
    await expect(conn.call('endChat', { sessionId: UUID })).resolves.toBe('ended');
    expect(h.endChat).toHaveBeenCalledWith({ sessionId: UUID });
  });

  it('forwards panel reports, refusing a bad id, a bad left or a non-boolean', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const UUID2 = '11111111-1111-4111-8111-111111111111';
    const next = () => new Promise<unknown[]>((res) => server.once('panelSession', (...a) => res(a)));
    const got = next();
    // A report the hub would reject is dropped whole (a bad `left` never becomes undefined: that reads as a new panel).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    c.panelSession('x', undefined, false);
    c.panelSession(UUID, 'nope', true);
    c.panelSession(UUID, undefined, 'yes');
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
    c.panelSession(UUID, UUID2, true);
    await expect(got).resolves.toEqual([UUID, UUID2, true]);
    const fresh = next();
    c.panelSession(UUID, undefined, false);
    await expect(fresh).resolves.toEqual([UUID, undefined, false]);
  });

  it('forwards openChat, refusing a non-UUID', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const got = new Promise<unknown[]>((res) => server.once('openChat', (...a) => res(a)));
    c.openChat('not-a-uuid');
    c.openChat(undefined);
    c.openChat(UUID);
    await expect(got).resolves.toEqual([UUID]);
  });

  it('openChat carries agent and folder, and a bad folder drops the message', async () => {
    ({ port, token } = await server.start());
    const hello = onceHello();
    const { c } = client();
    await hello;
    const next = () => new Promise<unknown[]>((res) => server.once('openChat', (...a) => res(a)));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    // None of these reaches the hub: a folder off a drive or too long, a folder without an agent, an agent that is not Codex.
    c.openChat(UUID, 'codex', 'relative\\dir');
    c.openChat(UUID, 'codex', 'C:\\' + 'x'.repeat(1100));
    c.openChat(UUID, undefined, 'C:\\work\\a');
    c.openChat(UUID, 'claude' as never, 'C:\\work\\a');
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
    let got = next();
    c.openChat(UUID, 'codex', 'C:\\work\\a');
    await expect(got).resolves.toEqual([UUID, 'codex', 'C:\\work\\a']);
    got = next();
    c.openChat(UUID, 'codex');
    await expect(got).resolves.toEqual([UUID, 'codex', undefined]);
    got = next();
    c.openChat(UUID); // Claude's pick, as the history panel sends it: the id alone
    await expect(got).resolves.toEqual([UUID]);
  });

  /** Fake hub: runs onConnect for each connection; resolves once the helper has closed it. */
  async function fakeHub(onConnect: (ws: import('ws').WebSocket, seen: any[]) => void) {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise((r) => wss.once('listening', r));
    stoppers.push(() => wss.close());
    const seen: any[] = [];
    const closedP = new Promise<void>((res) => wss.on('connection', (ws) => {
      ws.on('message', (d) => seen.push(JSON.parse(d.toString())));
      ws.on('close', () => res());
      onConnect(ws, seen);
    }));
    ({ port } = wss.address() as { port: number });
    token = 't'.repeat(64);
    return { seen, closedP };
  }
  const noHandlerRan = (h: ReturnType<typeof handlers>) => { for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled(); };

  it('closes without sending hello when the hub replies with a wrong mac', async () => {
    const { seen, closedP } = await fakeHub((ws) => ws.on('message', () => ws.send(JSON.stringify({ type: 'challengeReply', mac: '0'.repeat(64), nonce: 'ab'.repeat(16) }))));
    const { h } = client();
    await closedP;
    expect(seen.map((m) => m.type)).toEqual(['challenge']);
    noHandlerRan(h);
  });

  it('closes without hello on a replayed challengeReply (valid mac for a different nonce)', async () => {
    const { seen, closedP } = await fakeHub((ws) => ws.on('message', () => ws.send(JSON.stringify({ type: 'challengeReply', mac: replyMac('t'.repeat(64), 'cd'.repeat(16)), nonce: 'ab'.repeat(16) }))));
    const { h } = client();
    await closedP;
    expect(seen.map((m) => m.type)).toEqual(['challenge']);
    noHandlerRan(h);
  });

  it('a cmd sent before the handshake completes terminates the socket and runs no handler', async () => {
    const { seen, closedP } = await fakeHub((ws) => ws.send(JSON.stringify({ type: 'cmd', id: 1, cmd: 'listTabs' })));
    const { h } = client();
    await closedP;
    expect(seen.some((m) => m.type === 'hello' || m.type === 'result')).toBe(false);
    noHandlerRan(h);
  });
});
