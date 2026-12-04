import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { WebSocketServer, type WebSocket } from 'ws';
import { writeFileAtomic } from './atomicWrite.js';
import { folderKey } from '../shared/paths.js';
import type { TabInfo } from '../shared/types.js';
import {
  HELLO_TIMEOUT_MS, MAX_PAYLOAD, replyMac, verifyHelloMac,
  type Command, type HelperKind, type HelperToHub, type HubToHelper,
} from '../shared/protocol.js';

export interface HelperConn {
  kind: HelperKind;
  folder: string;
  folderKey: string;
  windowId: string;
  call(cmd: Command, args?: { sessionId?: string }, timeoutMs?: number): Promise<unknown>;
  close(): void;
}

const NONCE_RE = /^[0-9a-f]{32,128}$/i;
const nonEmpty = (s: unknown): s is string => typeof s === 'string' && s.length > 0;
const validTabs = (t: unknown): t is TabInfo[] =>
  Array.isArray(t) && t.every((x) => x && typeof x.label === 'string' && typeof x.active === 'boolean'
    && (x.column === undefined || x.column === null || typeof x.column === 'number'));

export class HelperServer extends EventEmitter {
  private wss?: WebSocketServer;
  private hubJsonFile?: string;
  private conns: HelperConn[] = []; // in hello order; newest last

  constructor() {
    super();
    this.setMaxListeners(0); // one 'hello' listener per pending waitFor
  }

  async start(hubJsonFile: string): Promise<{ port: number; token: string }> {
    if (this.wss) throw new Error('HelperServer already started');
    const token = randomBytes(32).toString('hex');
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      maxPayload: MAX_PAYLOAD,
      // The helper (ws client) sends no Origin; a browser page always does.
      verifyClient: (info: { req: { headers: { origin?: string } } }) => info.req.headers.origin === undefined,
    });
    await new Promise<void>((res, rej) => { wss.once('listening', res); wss.once('error', rej); });
    wss.on('connection', (ws) => this.accept(ws, token));
    wss.on('error', (e) => console.error('helper server error:', e.message));
    this.wss = wss;
    const port = (wss.address() as { port: number }).port;
    this.hubJsonFile = hubJsonFile;
    try {
      await writeFileAtomic(hubJsonFile, JSON.stringify({ port, token }));
    } catch (e) {
      await this.stop();
      throw e;
    }
    return { port, token };
  }

  async stop(): Promise<void> {
    const wss = this.wss;
    this.wss = undefined;
    if (wss) {
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
    if (this.hubJsonFile) {
      try { await fs.rm(this.hubJsonFile); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
      this.hubJsonFile = undefined;
    }
  }

  get(kind: HelperKind, folder: string): HelperConn | undefined {
    const key = folderKey(folder);
    return this.conns.findLast((c) => c.kind === kind && c.folderKey === key);
  }

  waitFor(kind: HelperKind, folder: string, timeoutMs: number): Promise<HelperConn | null> {
    const existing = this.get(kind, folder);
    if (existing) return Promise.resolve(existing);
    const key = folderKey(folder);
    return new Promise((resolve) => {
      const onHello = (c: HelperConn) => {
        if (c.kind === kind && c.folderKey === key) done(c);
      };
      const timer = setTimeout(() => done(null), timeoutMs);
      const done = (c: HelperConn | null) => { clearTimeout(timer); this.off('hello', onHello); resolve(c); };
      this.on('hello', onHello);
    });
  }

  private accept(ws: WebSocket, token: string): void {
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
    let nextId = 1;
    let helperNonce: string | undefined;
    let hubNonce: string | undefined;
    let conn: HelperConn | undefined;
    const send = (m: HubToHelper) => ws.send(JSON.stringify(m));
    const kill = () => ws.terminate();
    const helloTimer = setTimeout(kill, HELLO_TIMEOUT_MS);

    ws.on('error', kill);
    ws.on('close', () => {
      clearTimeout(helloTimer);
      this.conns = this.conns.filter((c) => c !== conn);
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('helper socket closed')); }
      pending.clear();
    });

    ws.on('message', (data, isBinary) => {
      let m: HelperToHub;
      try {
        if (isBinary) return kill();
        m = JSON.parse(data.toString());
      } catch { return kill(); }
      if (!m || typeof m !== 'object') return kill();

      if (!conn) {
        if (m.type === 'challenge' && helperNonce === undefined && typeof m.nonce === 'string' && NONCE_RE.test(m.nonce)) {
          helperNonce = m.nonce;
          hubNonce = randomBytes(16).toString('hex');
          return send({ type: 'challengeReply', mac: replyMac(token, m.nonce), nonce: hubNonce });
        }
        if (m.type === 'hello' && helperNonce !== undefined && hubNonce !== undefined && verifyHelloMac(token, helperNonce, hubNonce, m.mac)
          && (m.kind === 'embedded' || m.kind === 'native') && nonEmpty(m.folder) && nonEmpty(m.windowId)) {
          clearTimeout(helloTimer);
          const { kind, folder, windowId } = m;
          const self: HelperConn = {
            kind, folder, folderKey: folderKey(folder), windowId,
            call: (cmd, args, timeoutMs = 15000) => new Promise((resolve, reject) => {
              if (ws.readyState !== ws.OPEN) return reject(new Error('helper socket closed'));
              const id = nextId++;
              const timer = setTimeout(() => { pending.delete(id); reject(new Error(`helper call ${cmd} timeout`)); }, timeoutMs);
              pending.set(id, { resolve, reject, timer });
              send({ type: 'cmd', id, cmd, ...(args ? { args } : {}) });
            }),
            close: () => ws.close(),
          };
          conn = self;
          this.conns.push(self);
          return void this.emit('hello', self);
        }
        return kill();
      }

      if (m.type === 'result' && typeof m.id === 'number' && typeof m.ok === 'boolean') {
        const p = pending.get(m.id);
        if (!p) return;
        pending.delete(m.id);
        clearTimeout(p.timer);
        return m.ok ? p.resolve(m.value) : p.reject(new Error(typeof m.error === 'string' ? m.error : 'helper command failed'));
      }
      if (m.type === 'tabsChanged' && validTabs(m.tabs)) {
        return void this.emit('tabsChanged', conn, m.tabs.map((t) => ({ label: t.label, active: t.active, column: t.column ?? undefined })));
      }
      kill();
    });
  }
}
