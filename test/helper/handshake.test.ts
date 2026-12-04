import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { HelperServer, type HelperConn } from '../../src/main/helperServer.js';
import { createHelperClient } from '../../helper/src/client.js';

const UUID = '28a0d11a-6fc3-471e-8e4d-133d4bca2dd4';
const FOLDER = 'c:\\Repos\\x';

let dir: string, hubJson: string, server: HelperServer;
const stoppers: Array<() => void> = [];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hub-helper-'));
  hubJson = path.join(dir, 'hub.json');
  server = new HelperServer();
});
afterEach(async () => {
  for (const s of stoppers.splice(0)) s();
  await server.stop();
  await fs.rm(dir, { recursive: true, force: true });
});

const onceHello = () => new Promise<HelperConn>((res) => server.once('hello', res));
const handlers = () => ({
  open: vi.fn(async () => 'opened'),
  new: vi.fn(async () => 'new'),
  closeActive: vi.fn(async () => true),
  closeAllClaude: vi.fn(async () => 0),
  listTabs: vi.fn(async () => [{ label: 'Claude', active: true, column: 1 }]),
});
function client(h = handlers(), extra: Partial<Parameters<typeof createHelperClient>[0]> = {}) {
  const c = createHelperClient({ hubJsonFile: hubJson, kind: 'embedded', folder: FOLDER, windowId: 'w1', handlers: h, ...extra });
  stoppers.push(() => c.stop());
  return { c, h };
}

describe('createHelperClient', () => {
  it('says hello, runs commands, validates open ids, reports tabs, reconnects after a hub restart', async () => {
    await server.start(hubJson);
    const hello = onceHello();
    const onHello = vi.fn();
    const { c, h } = client(undefined, { onHello });
    const conn = await hello;
    expect(conn.kind).toBe('embedded');
    expect(conn.folder).toBe(FOLDER);
    expect(conn.windowId).toBe('w1');

    await expect(conn.call('open', { sessionId: UUID })).resolves.toBe('opened');
    expect(h.open).toHaveBeenCalledWith({ sessionId: UUID });
    await expect(conn.call('open', { sessionId: 'bad' })).rejects.toThrow();
    expect(h.open).toHaveBeenCalledTimes(1);
    await expect(conn.call('listTabs')).resolves.toEqual([{ label: 'Claude', active: true, column: 1 }]);
    await expect(conn.call('nope' as never)).rejects.toThrow(/unknown/i);
    h.new.mockRejectedValueOnce(new Error('boom'));
    await expect(conn.call('new')).rejects.toThrow('boom');
    expect(onHello).toHaveBeenCalledTimes(1);

    const tabs = new Promise((res) => server.once('tabsChanged', (_c, t) => res(t)));
    c.tabsChanged([{ label: 'A', active: false, column: undefined }]);
    await expect(tabs).resolves.toEqual([{ label: 'A', active: false, column: undefined }]);

    await server.stop();
    server = new HelperServer();
    const again = onceHello();
    await server.start(hubJson);
    await expect(Promise.race([again, new Promise((_r, rej) => setTimeout(() => rej(new Error('no reconnect in 3s')), 3000))])).resolves.toBeTruthy();
    expect(onHello).toHaveBeenCalledTimes(2);
  }, 10000);

  it('a wrong token in hub.json never gets hello accepted and never runs a handler', async () => {
    const { port } = await server.start(hubJson);
    await fs.writeFile(hubJson, JSON.stringify({ port, token: 'f'.repeat(64) }));
    const hello = vi.fn();
    server.on('hello', hello);
    const { h } = client();
    await new Promise((r) => setTimeout(r, 700));
    expect(hello).not.toHaveBeenCalled();
    expect(server.get('embedded', FOLDER)).toBeUndefined();
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
  });

  it('closes without sending hello when the hub replies with a wrong mac', async () => {
    const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await new Promise((r) => wss.once('listening', r));
    stoppers.push(() => wss.close());
    const seen: any[] = [];
    const closedP = new Promise<void>((res) => wss.on('connection', (ws) => {
      ws.on('message', (d) => {
        const m = JSON.parse(d.toString());
        seen.push(m);
        if (m.type === 'challenge') ws.send(JSON.stringify({ type: 'challengeReply', mac: '0'.repeat(64), nonce: 'ab'.repeat(16) }));
      });
      ws.on('close', () => res());
    }));
    const { port } = wss.address() as { port: number };
    await fs.writeFile(hubJson, JSON.stringify({ port, token: 't'.repeat(64) }));
    const { h } = client();
    await closedP;
    expect(seen.map((m) => m.type)).toEqual(['challenge']);
    for (const fn of Object.values(h)) expect(fn).not.toHaveBeenCalled();
  });
});
