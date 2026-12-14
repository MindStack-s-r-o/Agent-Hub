import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { WebSocketServer, type WebSocket } from 'ws';
import type { TabInfo } from '../shared/types.js';
import { isAgentId } from '../shared/agents.js';
import {
  HELLO_TIMEOUT_MS, MAX_CWD, MAX_PAYLOAD, MAX_RAW, MAX_THREADS, isUuid, replyMac, validAgentStatuses, verifyHelloMac,
  type CmdArgs, type Command, type HelperToHub, type HubToHelper,
} from '../shared/protocol.js';

export interface HelperConn {
  windowId: string;
  call(cmd: Command, args?: CmdArgs, timeoutMs?: number): Promise<unknown>;
  close(): void;
}

const NONCE_RE = /^[0-9a-f]{32,128}$/i;
const nonEmpty = (s: unknown): s is string => typeof s === 'string' && s.length > 0;
const validTabs = (t: unknown): t is TabInfo[] =>
  Array.isArray(t) && t.every((x) => x && typeof x.label === 'string' && typeof x.active === 'boolean'
    && (x.column === undefined || x.column === null || typeof x.column === 'number'));

const LIVE_STATUSES: readonly unknown[] = ['busy', 'waiting', 'idle', 'error'];
const driveFolder = (p: unknown): p is string => typeof p === 'string' && p.length <= MAX_CWD && /^[A-Za-z]:[\\/]/.test(p);
const validThreads = (t: unknown): boolean => Array.isArray(t) && t.length <= MAX_THREADS
  && t.every((x) => x && isUuid(x.id) && driveFolder(x.cwd) && LIVE_STATUSES.includes(x.status) && typeof x.hubPlaced === 'boolean');
const validIds = (t: unknown): t is string[] => Array.isArray(t) && t.length <= MAX_THREADS && t.every(isUuid);

export class HelperServer extends EventEmitter {
  private wss?: WebSocketServer;
  private current?: HelperConn; // the newest connection: older ones are never used again
  private abandonCurrent?: () => void;
  private armed = false;
  private accepted = false; // a hello was accepted earlier in this run
  private waiters = new Set<(e: Error) => void>();
  private stoppedWith?: Error; // the editor server is gone: nobody can connect any more

  constructor() {
    super();
    this.setMaxListeners(0); // one 'hello' listener per pending waitFor
  }

  /** Port and token go to the editor server's environment (AGENT_HUB_HELPER_PORT/TOKEN); nothing is written to disk. */
  async start(): Promise<{ port: number; token: string }> {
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
    return { port: (wss.address() as { port: number }).port, token };
  }

  async stop(): Promise<void> {
    const wss = this.wss;
    this.wss = undefined;
    if (wss) {
      for (const c of wss.clients) c.terminate();
      await new Promise<void>((res) => wss.close(() => res()));
    }
  }

  /**
   * Hellos are refused until the real editor view starts loading. This only covers hellos made before then: the seed
   * view gets no extension host at all because ViewManager blocks its websocket; this is the second line of defence.
   */
  arm(): void { this.armed = true; }

  /** The newest connection: one editor window serves every chat. When it closes there is none (an older one never takes over). */
  get(): HelperConn | undefined {
    return this.current;
  }

  /** Resolves with the helper (null on timeout); rejects with `failWaiters`' error once the editor server is gone. */
  waitFor(timeoutMs: number): Promise<HelperConn | null> {
    const existing = this.get();
    if (existing) return Promise.resolve(existing);
    if (this.stoppedWith) return Promise.reject(this.stoppedWith);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => done(null), timeoutMs);
      const cleanup = () => { clearTimeout(timer); this.off('hello', done); this.waiters.delete(fail); };
      const done = (c: HelperConn | null) => { cleanup(); resolve(c); };
      const fail = (e: Error) => { cleanup(); reject(e); };
      this.on('hello', done);
      this.waiters.add(fail);
    });
  }

  /** The editor server exited: ends every waitFor now (and later ones) with `e` instead of letting them time out. */
  failWaiters(e: Error): void {
    this.stoppedWith = e;
    for (const w of [...this.waiters]) w(e);
  }

  private accept(ws: WebSocket, token: string): void {
    const pending = new Map<number, { resolve(v: unknown): void; reject(e: Error): void; timer: NodeJS.Timeout }>();
    let nextId = 1;
    let helperNonce: string | undefined;
    let hubNonce: string | undefined;
    let conn: HelperConn | undefined;
    let superseded = false;
    const abandon = () => {
      superseded = true;
      for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error('helper connection replaced')); }
      pending.clear();
    };
    const send = (m: HubToHelper) => ws.send(JSON.stringify(m));
    const kill = () => ws.terminate();
    const helloTimer = setTimeout(kill, HELLO_TIMEOUT_MS);

    ws.on('error', kill);
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (conn && this.current === conn) { this.current = undefined; this.abandonCurrent = undefined; this.emit('gone'); }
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
        if (m.type === 'hello' && this.armed && helperNonce !== undefined && hubNonce !== undefined && verifyHelloMac(token, helperNonce, hubNonce, m.mac) && nonEmpty(m.windowId) && validAgentStatuses(m.agents)) {
          clearTimeout(helloTimer);
          const self: HelperConn = {
            windowId: m.windowId,
            call: (cmd, args, timeoutMs = 15000) => new Promise((resolve, reject) => {
              if (ws.readyState !== ws.OPEN) return reject(new Error('helper socket closed'));
              if (superseded) return reject(new Error('helper connection replaced'));
              const id = nextId++;
              const timer = setTimeout(() => { pending.delete(id); reject(new Error(`helper call ${cmd} timeout`)); }, timeoutMs);
              pending.set(id, { resolve, reject, timer });
              send({ type: 'cmd', id, cmd, ...(args ? { args } : {}) });
            }),
            close: () => ws.close(),
          };
          conn = self;
          const replaced = this.accepted; // later hellos: the extension host restarted (the old socket may be long closed)
          this.accepted = true;
          this.abandonCurrent?.(); // calls still waiting on the older connection fail instead of hanging
          this.current = self;
          this.abandonCurrent = abandon;
          return void this.emit('hello', self, replaced, m.agents);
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
      if (this.current !== conn) return; // a replaced connection (or one that outlived the newest) is not heard any more
      if (m.type === 'tabsChanged' && validTabs(m.tabs)) {
        return void this.emit('tabsChanged', conn, m.tabs.map((t) => ({ label: t.label, active: t.active, column: t.column ?? undefined })));
      }
      if (m.type === 'strayPanel' && (m.sessionId === undefined || isUuid(m.sessionId)) && (m.agent === undefined || isAgentId(m.agent))) {
        return void this.emit('strayPanel', m.sessionId, m.agent);
      }
      if (m.type === 'agentStatus' && validAgentStatuses(m.agents)) return void this.emit('agentStatus', m.agents);
      if (m.type === 'agentLive' && m.agent === 'codex' && validThreads(m.threads) && validIds(m.openPending)) {
        return void this.emit('agentLive', m.threads, m.openPending);
      }
      if (m.type === 'chatStarted' && m.agent === 'codex' && isUuid(m.sessionId) && driveFolder(m.folder)
        && (m.pendingId === undefined || isUuid(m.pendingId)) && (m.replaces === undefined || isUuid(m.replaces)) && (m.branchOf === undefined || isUuid(m.branchOf))) {
        return void this.emit('chatStarted', { sessionId: m.sessionId, folder: m.folder, pendingId: m.pendingId, replaces: m.replaces, branchOf: m.branchOf });
      }
      if (m.type === 'reloadEditor') return void this.emit('reloadEditor');
      if (m.type === 'refusedOpen' && m.agent === 'codex') return void this.emit('refusedOpen');
      if (m.type === 'openFile' && nonEmpty(m.folder) && nonEmpty(m.path) && (m.line === undefined || (Number.isInteger(m.line) && m.line > 0))
        && (m.raw === undefined || (nonEmpty(m.raw) && m.raw.length <= MAX_RAW)) && (m.sessionId === undefined || isUuid(m.sessionId))) {
        return void this.emit('openFile', m.folder, m.path, m.line, { raw: m.raw, sessionId: m.sessionId });
      }
      if (m.type === 'panelSession' && isUuid(m.sessionId) && (m.left === undefined || isUuid(m.left)) && typeof m.leftAlive === 'boolean') {
        return void this.emit('panelSession', m.sessionId, m.left, m.leftAlive);
      }
      if (m.type === 'openChat' && isUuid(m.sessionId)) {
        if (m.agent === undefined && m.folder === undefined) return void this.emit('openChat', m.sessionId); // Claude's pick
        if (m.agent === 'codex' && (m.folder === undefined || driveFolder(m.folder))) return void this.emit('openChat', m.sessionId, m.agent, m.folder);
      }
      kill();
    });
  }
}
