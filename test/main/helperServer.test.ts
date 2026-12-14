import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { HelperServer, type HelperConn } from '../../src/main/helperServer.js';
import { mac, replyMac, helloMac, HELLO_TIMEOUT_MS } from '../../src/shared/protocol.js';

let server: HelperServer, port: number, token: string;
const clients: WebSocket[] = [];

beforeEach(async () => {
  server = new HelperServer();
  server.arm();
  ({ port, token } = await server.start());
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.terminate();
  await server.stop();
});

function open(headers?: Record<string, string>): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  clients.push(ws);
  return new Promise((res, rej) => { ws.once('open', () => res(ws)); ws.once('error', rej); });
}
const nextMsg = (ws: WebSocket) => new Promise<any>((res) => ws.once('message', (d) => res(JSON.parse(d.toString()))));
const closed = (ws: WebSocket) => new Promise<void>((res) => { if (ws.readyState === WebSocket.CLOSED) res(); else ws.once('close', () => res()); });

/** Full helper-side handshake; returns the connected client. */
const AGENTS = [{ id: 'claude', version: '2.1.0', state: 'ready' }, { id: 'codex', version: null, state: 'missing' }];
const NO_AGENTS = Symbol('no agents');
async function connect(windowId = 'w1', useToken = token, agents: unknown = AGENTS) {
  const ws = await open();
  const hn = randomBytes(16).toString('hex');
  const reply = nextMsg(ws);
  ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
  const r = await reply;
  expect(r.mac).toBe(replyMac(token, hn));
  ws.send(JSON.stringify({ type: 'hello', mac: helloMac(useToken, hn, r.nonce), windowId, ...(agents === NO_AGENTS ? {} : { agents }) }));
  return ws;
}
const onceHello = () => new Promise<HelperConn>((res) => server.once('hello', res));
const onceHelloReplaced = () => new Promise<boolean>((res) => server.once('hello', (_c, replaced) => res(replaced)));

describe('HelperServer', () => {
  it('start() returns the port and a fresh token for the server env; stop() is idempotent', async () => {
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(port).toBeGreaterThan(0);
    await server.stop();
    await server.stop();
    await expect(open()).rejects.toThrow();
  });

  it('completes the handshake, emits hello, and the newest connection wins', async () => {
    const h = onceHello();
    const first = onceHelloReplaced();
    await connect('w1');
    const c = await h;
    expect(c).toMatchObject({ windowId: 'w1' });
    expect(await first).toBe(false);
    expect(server.get()).toBe(c);
    const h2 = onceHello();
    const second = onceHelloReplaced();
    await connect('w2');
    const c2 = await h2;
    expect(await second).toBe(true);
    expect(server.get()).toBe(c2);
  });

  it('refuses a hello before arm(), then accepts the first one after it as not replaced', async () => {
    await server.stop();
    server = new HelperServer();
    ({ port, token } = await server.start());
    let hello = false;
    server.on('hello', () => { hello = true; });
    await closed(await connect('seed'));
    expect(hello).toBe(false);
    expect(server.get()).toBeUndefined();
    server.arm();
    const replaced = onceHelloReplaced();
    await connect('real');
    expect(await replaced).toBe(false);
    expect(server.get()).toMatchObject({ windowId: 'real' });
  });

  it('a hello after the previous socket already closed is still a replacement', async () => {
    const h1 = onceHello();
    const ws1 = await connect('w1');
    await h1;
    ws1.close();
    await closed(ws1);
    await new Promise((r) => setTimeout(r, 50));
    expect(server.get()).toBeUndefined();
    const replaced = onceHelloReplaced();
    await connect('w2');
    expect(await replaced).toBe(true);
  });

  it('an older connection never takes over when the newest closes', async () => {
    const h1 = onceHello();
    const ws1 = await connect('w1');
    await h1;
    const h2 = onceHello();
    const ws2 = await connect('w2');
    await h2;
    ws2.close();
    await closed(ws2);
    await new Promise((r) => setTimeout(r, 50));
    expect(server.get()).toBeUndefined();
    expect(ws1.readyState).toBe(WebSocket.OPEN);
  });

  it('hears nothing from a replaced connection or one that outlived the newest', async () => {
    const events: string[] = [];
    server.on('strayPanel', () => events.push('stray'));
    server.on('tabsChanged', () => events.push('tabs'));
    server.on('openFile', () => events.push('open'));
    server.on('panelSession', () => events.push('panel'));
    server.on('openChat', () => events.push('chat'));
    const h1 = onceHello();
    const ws1 = await connect('w1');
    await h1;
    const h2 = onceHello();
    const ws2 = await connect('w2');
    await h2;
    ws1.send(JSON.stringify({ type: 'strayPanel' }));
    ws1.send(JSON.stringify({ type: 'tabsChanged', tabs: [] }));
    ws1.send(JSON.stringify({ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts' }));
    ws1.send(JSON.stringify({ type: 'panelSession', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', leftAlive: false }));
    ws1.send(JSON.stringify({ type: 'openChat', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual([]);
    ws2.send(JSON.stringify({ type: 'strayPanel' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual(['stray']);
    ws2.close();
    await closed(ws2);
    ws1.send(JSON.stringify({ type: 'strayPanel' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual(['stray']);
  });

  it('calls in flight on a replaced connection reject, and so do later ones', async () => {
    const h1 = onceHello();
    await connect('w1');
    const c1 = await h1;
    const inflight = c1.call('listTabs', undefined, 5000);
    const h2 = onceHello();
    await connect('w2');
    await h2;
    await expect(inflight).rejects.toThrow(/replaced/);
    await expect(c1.call('listTabs')).rejects.toThrow(/replaced/);
  });

  it('call() sends a cmd and resolves with the result value; ids are unique', async () => {
    const h = onceHello();
    const ws = await connect();
    const c = await h;
    const got: any[] = [];
    ws.on('message', (d) => {
      const m = JSON.parse(d.toString());
      got.push(m);
      ws.send(JSON.stringify({ type: 'result', id: m.id, ok: true, value: m.id }));
    });
    ws.send(JSON.stringify({ type: 'result', id: 999, ok: true })); // unknown id: ignored
    const sid = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
    const [a, b] = await Promise.all([c.call('open', { sessionId: sid }), c.call('listTabs')]);
    expect(got[0]).toMatchObject({ type: 'cmd', cmd: 'open', args: { sessionId: sid } });
    expect(got[0].id).not.toBe(got[1].id);
    expect([a, b]).toEqual([got[0].id, got[1].id]);
  });

  it('call() rejects on ok:false, on timeout, and when the socket closes', async () => {
    const h = onceHello();
    const ws = await connect();
    const c = await h;
    ws.once('message', (d) => ws.send(JSON.stringify({ type: 'result', id: JSON.parse(d.toString()).id, ok: false, error: 'boom' })));
    await expect(c.call('new')).rejects.toThrow('boom');
    await expect(c.call('new', undefined, 50)).rejects.toThrow(/timeout/i);
    const pending = c.call('listTabs');
    ws.close();
    await expect(pending).rejects.toThrow(/closed/i);
    await expect(c.call('new')).rejects.toThrow(/closed/i);
    expect(server.get()).toBeUndefined();
  });

  it('emits tabsChanged with the tabs; closes on a malformed tabsChanged', async () => {
    const h = onceHello();
    const ws = await connect();
    const c = await h;
    const t = new Promise<[HelperConn, unknown]>((res) => server.once('tabsChanged', (cc, tabs) => res([cc, tabs])));
    const tabs = [{ label: 'a', active: true, column: 1 }];
    ws.send(JSON.stringify({ type: 'tabsChanged', tabs }));
    expect(await t).toEqual([c, tabs]);
    ws.send(JSON.stringify({ type: 'tabsChanged', tabs: 'nope' }));
    await closed(ws);
  });

  it('closes on wrong token, with no hello event', async () => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const ws = await connect('w', 'wrong-token');
    await closed(ws);
    expect(hello).toBe(false);
  });

  it.each([
    ['hello before challenge', { type: 'hello', mac: 'x', windowId: 'w' }],
    ['unknown type', { type: 'cmd', id: 1, cmd: 'open' }],
    ['challenge without nonce', { type: 'challenge' }],
  ])('closes on %s', async (_n, msg) => {
    const ws = await open();
    ws.send(JSON.stringify(msg));
    await closed(ws);
  });

  it('closes on non-JSON, and on a command message after a valid challenge', async () => {
    const a = await open();
    a.send('not json');
    await closed(a);
    const b = await open();
    const r = nextMsg(b);
    b.send(JSON.stringify({ type: 'challenge', nonce: randomBytes(16).toString('hex') }));
    await r;
    b.send(JSON.stringify({ type: 'result', id: 1, ok: true }));
    await closed(b);
  });

  it.each([
    ['empty windowId', { windowId: '' }],
    ['non-string windowId', { windowId: 7 }],
  ])('closes on hello with %s even with a valid mac', async (_n, fields) => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const ws = await open();
    const hn = randomBytes(16).toString('hex');
    const reply = nextMsg(ws);
    ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
    const r = await reply;
    ws.send(JSON.stringify({ type: 'hello', mac: helloMac(token, hn, r.nonce), agents: AGENTS, ...fields }));
    await closed(ws);
    expect(hello).toBe(false);
  });

  it('rejects a v1 hello', async () => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const ws = await open();
    const hn = randomBytes(16).toString('hex');
    const reply = nextMsg(ws);
    ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
    const r = await reply;
    ws.send(JSON.stringify({ type: 'hello', mac: mac(token, 'agent-hub/hello:' + hn + ':' + r.nonce), folder: 'c:\\x', windowId: 'w' }));
    await closed(ws);
    expect(hello).toBe(false);
  });

  it('closes a silent client after HELLO_TIMEOUT_MS', async () => {
    const ws = await open();
    const t0 = Date.now();
    await closed(ws);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(HELLO_TIMEOUT_MS - 200);
  });

  it('refuses upgrades that carry an Origin header', async () => {
    await expect(open({ Origin: 'http://evil.example' })).rejects.toThrow();
  });

  it('waitFor resolves null on timeout and resolves when the helper says hello', async () => {
    expect(await server.waitFor(100)).toBeNull();
    const p = server.waitFor(2000);
    await connect();
    expect(await p).toMatchObject({ windowId: 'w1' });
    expect(await server.waitFor(10)).not.toBeNull();
  });

  it('rejects the reflection attack: a reply mac from socket B is not a valid hello for socket A', async () => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const a = await open();
    const ra = nextMsg(a);
    const hnA = randomBytes(16).toString('hex');
    a.send(JSON.stringify({ type: 'challenge', nonce: hnA }));
    const hubNonceA = (await ra).nonce;
    const b = await open();
    const rb = nextMsg(b);
    b.send(JSON.stringify({ type: 'challenge', nonce: hubNonceA }));
    const reflected = (await rb).mac;
    a.send(JSON.stringify({ type: 'hello', mac: reflected, windowId: 'w' }));
    await closed(a);
    expect(hello).toBe(false);
  });

  it('closes on a second challenge', async () => {
    const ws = await open();
    const r = nextMsg(ws);
    const nonce = randomBytes(16).toString('hex');
    ws.send(JSON.stringify({ type: 'challenge', nonce }));
    await r;
    ws.send(JSON.stringify({ type: 'challenge', nonce }));
    await closed(ws);
  });

  it.each([
    ['tabsChanged', { type: 'tabsChanged', tabs: [] }],
    ['result', { type: 'result', id: 1, ok: true }],
  ])('closes on %s before hello', async (_n, msg) => {
    const ws = await open();
    ws.send(JSON.stringify(msg));
    await closed(ws);
  });

  it('normalises tab column null to undefined', async () => {
    const ws = await connect();
    await onceHello();
    const t = new Promise<unknown>((res) => server.once('tabsChanged', (_c, tabs) => res(tabs)));
    ws.send(JSON.stringify({ type: 'tabsChanged', tabs: [{ label: 'a', active: false, column: null }] }));
    expect(await t).toEqual([{ label: 'a', active: false, column: undefined }]);
  });

  it('failWaiters rejects the waiting calls and later ones, and leaves no listener behind', async () => {
    const base = server.listenerCount('hello');
    const p = server.waitFor(60_000);
    const err = new Error('server stopped');
    server.failWaiters(err);
    await expect(p).rejects.toBe(err);
    expect(server.listenerCount('hello')).toBe(base);
    await expect(server.waitFor(60_000)).rejects.toBe(err);
  });

  it('waitFor removes its hello listener on timeout and on success', async () => {
    const base = server.listenerCount('hello');
    await server.waitFor(20);
    expect(server.listenerCount('hello')).toBe(base);
    const p = server.waitFor(2000);
    expect(server.listenerCount('hello')).toBe(base + 1);
    await connect();
    await p;
    expect(server.listenerCount('hello')).toBe(base);
  });

  it('emits strayPanel with the session id, closes on a malformed one', async () => {
    const ws = await connect();
    await onceHello();
    const sid = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
    const got = new Promise<unknown[]>((res) => server.once('strayPanel', (...a) => res(a)));
    ws.send(JSON.stringify({ type: 'strayPanel', sessionId: sid }));
    expect(await got).toEqual([sid, undefined]);
    ws.send(JSON.stringify({ type: 'strayPanel', sessionId: 'nope' }));
    await closed(ws);
  });

  it('emits openFile, closes on a malformed one', async () => {
    const ws = await connect();
    await onceHello();
    const next = () => new Promise<unknown[]>((res) => server.once('openFile', (...a) => res(a)));
    const S = '11111111-1111-4111-8111-111111111111';
    let got = next();
    ws.send(JSON.stringify({ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', line: 3, raw: 'a.ts', sessionId: S }));
    expect(await got).toEqual(['C:\\r', 'C:\\r\\a.ts', 3, { raw: 'a.ts', sessionId: S }]);
    got = next();
    ws.send(JSON.stringify({ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts' }));
    expect(await got).toEqual(['C:\\r', 'C:\\r\\a.ts', undefined, { raw: undefined, sessionId: undefined }]);
    ws.send(JSON.stringify({ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', line: 0 }));
    await closed(ws);
  });

  it('closes on an openFile with a bad raw path or session id', async () => {
    for (const bad of [{ raw: '' }, { raw: 'x'.repeat(5000) }, { raw: 3 }, { sessionId: 'not-a-uuid' }]) {
      const ws = await connect();
      await onceHello();
      ws.send(JSON.stringify({ type: 'openFile', folder: 'C:\\r', path: 'C:\\r\\a.ts', ...bad }));
      await closed(ws);
    }
  });

  it('refuses a hello without agents', async () => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    for (const agents of [NO_AGENTS, [], [{ id: 'claude', version: null, state: 'weird' }]]) {
      await closed(await connect('w', token, agents));
    }
    expect(hello).toBe(false);
    expect(server.get()).toBeUndefined();
  });

  it('emits hello with the agents', async () => {
    const got = new Promise<unknown>((res) => server.once('hello', (_c, _r, agents) => res(agents)));
    await connect();
    expect(await got).toEqual(AGENTS);
  });

  const UID = '11111111-1111-4111-8111-111111111111';
  const THREAD = { id: UID, cwd: 'C:\\r', status: 'busy', hubPlaced: true };
  const next = (ev: string) => new Promise<unknown[]>((res) => server.once(ev, (...a) => res(a)));

  it('emits agentLive, chatStarted, agentStatus, reloadEditor and refusedOpen from the current connection', async () => {
    const ws = await connect();
    await onceHello();
    let got = next('agentLive');
    ws.send(JSON.stringify({ type: 'agentLive', agent: 'codex', threads: [THREAD], openPending: [UID] }));
    expect(await got).toEqual([[THREAD], [UID]]);
    got = next('chatStarted');
    ws.send(JSON.stringify({ type: 'chatStarted', agent: 'codex', sessionId: UID, folder: 'C:\\r', pendingId: UID, replaces: UID, branchOf: UID }));
    expect(await got).toEqual([{ sessionId: UID, folder: 'C:\\r', pendingId: UID, replaces: UID, branchOf: UID }]);
    got = next('chatStarted');
    ws.send(JSON.stringify({ type: 'chatStarted', agent: 'codex', sessionId: UID, folder: 'C:\\r' }));
    expect(await got).toEqual([{ sessionId: UID, folder: 'C:\\r', pendingId: undefined, replaces: undefined, branchOf: undefined }]);
    got = next('agentStatus');
    ws.send(JSON.stringify({ type: 'agentStatus', agents: AGENTS }));
    expect(await got).toEqual([AGENTS]);
    got = next('reloadEditor');
    ws.send(JSON.stringify({ type: 'reloadEditor' }));
    expect(await got).toEqual([]);
    got = next('refusedOpen');
    ws.send(JSON.stringify({ type: 'refusedOpen', agent: 'codex' }));
    expect(await got).toEqual([]);
  });

  it('closes on an agentLive with a bad UUID, a bad status, a non-drive cwd or 257 threads', async () => {
    const live = (threads: unknown, openPending: unknown = []) => ({ type: 'agentLive', agent: 'codex', threads, openPending });
    const long = (n: number) => Array.from({ length: n }, () => THREAD);
    for (const msg of [
      live([{ ...THREAD, id: 'nope' }]), live([{ ...THREAD, status: 'weird' }]), live([{ ...THREAD, cwd: '/tmp' }]),
      live([{ ...THREAD, cwd: 'C:\\' + 'x'.repeat(1030) }]), live([{ ...THREAD, hubPlaced: 'yes' }]), live(long(257)),
      live([], ['nope']), live([], 'x'), { ...live([]), agent: 'claude' },
    ]) {
      const ws = await connect();
      await onceHello();
      ws.send(JSON.stringify(msg));
      await closed(ws);
    }
    const ws = await connect();
    await onceHello();
    const got = next('agentLive');
    ws.send(JSON.stringify(live(long(256))));
    expect((await got)[0]).toHaveLength(256);
  });

  it('closes on a chatStarted with a bad pendingId or replaces', async () => {
    const started = (extra: object) => ({ type: 'chatStarted', agent: 'codex', sessionId: UID, folder: 'C:\\r', ...extra });
    for (const msg of [started({ pendingId: 'nope' }), started({ replaces: 'nope' }), started({ branchOf: 'nope' }), started({ sessionId: 'nope' }), started({ folder: '/tmp' }), started({ agent: 'claude' })]) {
      const ws = await connect();
      await onceHello();
      ws.send(JSON.stringify(msg));
      await closed(ws);
    }
  });

  it('closes on a malformed agentStatus or refusedOpen', async () => {
    for (const msg of [{ type: 'agentStatus', agents: [] }, { type: 'refusedOpen', agent: 'claude' }]) {
      const ws = await connect();
      await onceHello();
      ws.send(JSON.stringify(msg));
      await closed(ws);
    }
  });

  it('hears none of them from a replaced connection', async () => {
    const events: string[] = [];
    for (const ev of ['agentLive', 'chatStarted', 'agentStatus', 'reloadEditor', 'refusedOpen']) server.on(ev, () => events.push(ev));
    const h1 = onceHello();
    const ws1 = await connect('w1');
    await h1;
    const h2 = onceHello();
    await connect('w2');
    await h2;
    for (const m of [
      { type: 'agentLive', agent: 'codex', threads: [], openPending: [] },
      { type: 'chatStarted', agent: 'codex', sessionId: UID, folder: 'C:\\r' },
      { type: 'agentStatus', agents: AGENTS }, { type: 'reloadEditor' }, { type: 'refusedOpen', agent: 'codex' },
    ]) ws1.send(JSON.stringify(m));
    await new Promise((r) => setTimeout(r, 50));
    expect(events).toEqual([]);
  });

  it('emits gone when the current connection closes, not when a replaced one does', async () => {
    let gone = 0;
    server.on('gone', () => gone++);
    const h1 = onceHello();
    const ws1 = await connect('w1');
    await h1;
    const h2 = onceHello();
    const ws2 = await connect('w2');
    await h2;
    ws1.close();
    await closed(ws1);
    await new Promise((r) => setTimeout(r, 50));
    expect(gone).toBe(0);
    ws2.close();
    await closed(ws2);
    await new Promise((r) => setTimeout(r, 50));
    expect(gone).toBe(1);
  });

  it('emits strayPanel with its agent', async () => {
    const ws = await connect();
    await onceHello();
    let got = next('strayPanel');
    ws.send(JSON.stringify({ type: 'strayPanel', sessionId: UID, agent: 'codex' }));
    expect(await got).toEqual([UID, 'codex']);
    got = next('strayPanel');
    ws.send(JSON.stringify({ type: 'strayPanel' }));
    expect(await got).toEqual([undefined, undefined]);
    ws.send(JSON.stringify({ type: 'strayPanel', agent: 'gemini' }));
    await closed(ws);
  });

  it('emits panelSession and openChat', async () => {
    const ws = await connect();
    await onceHello();
    const sid = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
    const sid2 = '11111111-1111-4111-8111-111111111111';
    const next = (ev: string) => new Promise<unknown[]>((res) => server.once(ev, (...a) => res(a)));
    let got = next('panelSession');
    ws.send(JSON.stringify({ type: 'panelSession', sessionId: sid, leftAlive: false }));
    expect(await got).toEqual([sid, undefined, false]);
    got = next('panelSession');
    ws.send(JSON.stringify({ type: 'panelSession', sessionId: sid, left: sid2, leftAlive: true }));
    expect(await got).toEqual([sid, sid2, true]);
    got = next('openChat');
    ws.send(JSON.stringify({ type: 'openChat', sessionId: sid }));
    expect(await got).toEqual([sid]);
  });

  it('openChat carries agent and folder, and a bad folder drops the message', async () => {
    const ws = await connect();
    await onceHello();
    const sid = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
    const next = () => new Promise<unknown[]>((res) => server.once('openChat', (...a) => res(a)));
    let got = next();
    ws.send(JSON.stringify({ type: 'openChat', sessionId: sid, agent: 'codex', folder: 'C:\\work\\a' }));
    expect(await got).toEqual([sid, 'codex', 'C:\\work\\a']);
    got = next();
    ws.send(JSON.stringify({ type: 'openChat', sessionId: sid, agent: 'codex' }));
    expect(await got).toEqual([sid, 'codex', undefined]);
    const heard = vi.fn();
    server.on('openChat', heard);
    ws.send(JSON.stringify({ type: 'openChat', sessionId: sid, agent: 'codex', folder: 'relative\\dir' }));
    await closed(ws);
    expect(heard).not.toHaveBeenCalled();
  });

  it.each([
    { type: 'openChat', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', agent: 'codex', folder: 'C:\\' + 'x'.repeat(1100) },
    { type: 'openChat', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', folder: 'C:\\work\\a' },
    { type: 'openChat', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', agent: 'gemini' },
    { type: 'panelSession', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', leftAlive: 'yes' },
    { type: 'panelSession', sessionId: '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4', left: 'nope', leftAlive: true },
    { type: 'panelSession', sessionId: 'x', leftAlive: false },
    { type: 'openChat', sessionId: 'nope' },
  ])('closes on a malformed %j', async (bad) => {
    const ws = await connect();
    await onceHello();
    ws.send(JSON.stringify(bad));
    await closed(ws);
  });

  it('start() twice throws', async () => {
    await expect(server.start()).rejects.toThrow(/already started/);
  });
});
