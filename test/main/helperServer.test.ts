import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { HelperServer, type HelperConn } from '../../src/main/helperServer.js';
import { mac, replyMac, helloMac, HELLO_TIMEOUT_MS } from '../../src/shared/protocol.js';

let dir: string, hubJson: string, server: HelperServer, port: number, token: string;
const clients: WebSocket[] = [];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-ws-'));
  hubJson = path.join(dir, 'hub.json');
  server = new HelperServer();
  ({ port, token } = await server.start(hubJson));
});
afterEach(async () => {
  for (const c of clients.splice(0)) c.terminate();
  await server.stop();
  await fs.rm(dir, { recursive: true, force: true });
});

function open(headers?: Record<string, string>): Promise<WebSocket> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, { headers });
  clients.push(ws);
  return new Promise((res, rej) => { ws.once('open', () => res(ws)); ws.once('error', rej); });
}
const nextMsg = (ws: WebSocket) => new Promise<any>((res) => ws.once('message', (d) => res(JSON.parse(d.toString()))));
const closed = (ws: WebSocket) => new Promise<void>((res) => { if (ws.readyState === WebSocket.CLOSED) res(); else ws.once('close', () => res()); });

/** Full helper-side handshake; returns the connected client. */
async function connect(folder = 'c:\\Repos\\x', windowId = 'w1', useToken = token) {
  const ws = await open();
  const hn = randomBytes(16).toString('hex');
  const reply = nextMsg(ws);
  ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
  const r = await reply;
  expect(r.mac).toBe(replyMac(token, hn));
  ws.send(JSON.stringify({ type: 'hello', mac: helloMac(useToken, hn, r.nonce), folder, windowId }));
  return ws;
}
const onceHello = () => new Promise<HelperConn>((res) => server.once('hello', res));

describe('HelperServer', () => {
  it('writes {port,token} to hub.json and stop() deletes it (second stop is fine)', async () => {
    expect(JSON.parse(await fs.readFile(hubJson, 'utf8'))).toEqual({ port, token });
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    await server.stop();
    await expect(fs.access(hubJson)).rejects.toThrow();
    await server.stop();
  });

  it('completes the handshake, emits hello, get() finds by folderKey and returns the newest', async () => {
    const h = onceHello();
    await connect('c:\\Repos\\x');
    const c = await h;
    expect(c).toMatchObject({ folder: 'c:\\Repos\\x', windowId: 'w1' });
    expect(server.get('C:/Repos/X/')).toBe(c);
    const h2 = onceHello();
    await connect('c:\\Repos\\x', 'w2');
    const c2 = await h2;
    expect(server.get('C:\\Repos\\X')).toBe(c2);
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
    expect(server.get('c:\\Repos\\x')).toBeUndefined();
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
    const ws = await connect('c:\\x', 'w', 'wrong-token');
    await closed(ws);
    expect(hello).toBe(false);
  });

  it.each([
    ['hello before challenge', { type: 'hello', mac: 'x', folder: 'f', windowId: 'w' }],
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
    ['empty folder', { folder: '', windowId: 'w' }],
    ['non-string windowId', { folder: 'f', windowId: 7 }],
  ])('closes on hello with %s even with a valid mac', async (_n, fields) => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const ws = await open();
    const hn = randomBytes(16).toString('hex');
    const reply = nextMsg(ws);
    ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
    const r = await reply;
    ws.send(JSON.stringify({ type: 'hello', mac: helloMac(token, hn, r.nonce), ...fields }));
    await closed(ws);
    expect(hello).toBe(false);
  });

  it('accepts a hello without kind', async () => {
    const h = onceHello();
    await connect('c:\\Repos\\x');
    expect(await h).toMatchObject({ folder: 'c:\\Repos\\x', windowId: 'w1' });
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

  it('waitFor resolves null on timeout and resolves when a matching helper says hello', async () => {
    expect(await server.waitFor('C:\\x', 100)).toBeNull();
    const p = server.waitFor('C:/REPOS/x', 2000);
    await connect('c:\\Repos\\x');
    expect(await p).toMatchObject({ folder: 'c:\\Repos\\x' });
    expect(await server.waitFor('c:\\repos\\X', 10)).not.toBeNull();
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
    a.send(JSON.stringify({ type: 'hello', mac: reflected, folder: 'c:/x', windowId: 'w' }));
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

  it('waitFor removes its hello listener on timeout and on success', async () => {
    const base = server.listenerCount('hello');
    await server.waitFor('C:/y', 20);
    expect(server.listenerCount('hello')).toBe(base);
    const p = server.waitFor('c:/z', 2000);
    expect(server.listenerCount('hello')).toBe(base + 1);
    await connect('c:/z');
    await p;
    expect(server.listenerCount('hello')).toBe(base);
  });

  it('start() twice throws', async () => {
    await expect(server.start(hubJson)).rejects.toThrow(/already started/);
  });
});
