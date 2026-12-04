import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { HelperServer, type HelperConn } from '../../src/main/helperServer.js';
import { mac, HELLO_TIMEOUT_MS } from '../../src/shared/protocol.js';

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
async function connect(folder = 'c:\\Repos\\x', kind: 'embedded' | 'native' = 'embedded', windowId = 'w1', useToken = token) {
  const ws = await open();
  const hn = randomBytes(16).toString('hex');
  const reply = nextMsg(ws);
  ws.send(JSON.stringify({ type: 'challenge', nonce: hn }));
  const r = await reply;
  expect(r.mac).toBe(mac(token, hn));
  ws.send(JSON.stringify({ type: 'hello', mac: mac(useToken, r.nonce), kind, folder, windowId }));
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
    expect(c).toMatchObject({ kind: 'embedded', folder: 'c:\\Repos\\x', windowId: 'w1' });
    expect(server.get('embedded', 'C:/Repos/X/')).toBe(c);
    expect(server.get('native', 'C:/Repos/X/')).toBeUndefined();
    const h2 = onceHello();
    await connect('c:\\Repos\\x', 'embedded', 'w2');
    const c2 = await h2;
    expect(server.get('embedded', 'C:\\Repos\\X')).toBe(c2);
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
    const pending = c.call('closeActive');
    ws.close();
    await expect(pending).rejects.toThrow(/closed/i);
    await expect(c.call('new')).rejects.toThrow(/closed/i);
    expect(server.get('embedded', 'c:\\Repos\\x')).toBeUndefined();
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
    const ws = await connect('c:\\x', 'embedded', 'w', 'wrong-token');
    await closed(ws);
    expect(hello).toBe(false);
  });

  it.each([
    ['hello before challenge', { type: 'hello', mac: 'x', kind: 'embedded', folder: 'f', windowId: 'w' }],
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
    ['bad kind', { kind: 'evil', folder: 'f', windowId: 'w' }],
    ['empty folder', { kind: 'native', folder: '', windowId: 'w' }],
    ['non-string windowId', { kind: 'native', folder: 'f', windowId: 7 }],
  ])('closes on hello with %s even with a valid mac', async (_n, fields) => {
    let hello = false;
    server.on('hello', () => { hello = true; });
    const ws = await open();
    const reply = nextMsg(ws);
    ws.send(JSON.stringify({ type: 'challenge', nonce: randomBytes(16).toString('hex') }));
    const r = await reply;
    ws.send(JSON.stringify({ type: 'hello', mac: mac(token, r.nonce), ...fields }));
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
    expect(await server.waitFor('native', 'C:\\x', 100)).toBeNull();
    const p = server.waitFor('embedded', 'C:/REPOS/x', 2000);
    await connect('c:\\Repos\\x');
    expect(await p).toMatchObject({ folder: 'c:\\Repos\\x' });
    expect(await server.waitFor('embedded', 'c:\\repos\\X', 10)).not.toBeNull();
  });
});
