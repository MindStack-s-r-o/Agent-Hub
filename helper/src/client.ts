// No `vscode` import here so vitest can load it; extension.ts wires the handlers.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import WebSocket from 'ws';
import { helloMac, isUuid, verifyReplyMac, HELLO_TIMEOUT_MS, MAX_PAYLOAD, type CmdArgs, type Command, type HelperToHub, type HubToHelper } from '../../src/shared/protocol.js';
import type { TabInfo } from '../../src/shared/types.js';

export interface HelperClientOptions {
  /** From the server environment (AGENT_HUB_HELPER_PORT/TOKEN): fixed for the life of this extension host. */
  port: number;
  token: string;
  folder: string;
  windowId: string;
  handlers: Record<Command, (args?: CmdArgs) => Promise<unknown>>;
  /** Called after each hello is sent (the hub sends no ack; it drops the socket if it rejects). Commands wait for the returned promise. */
  onHello?: () => void | Promise<void>;
}

const isDrivePath = (p: unknown): p is string => typeof p === 'string' && /^[A-Za-z]:[\\/]/.test(p);

export function createHelperClient(o: HelperClientOptions): { stop(): void; tabsChanged(tabs: TabInfo[]): void; strayPanel(sessionId?: string): void } {
  let stopped = false;
  let delay = 1000;
  let retryTimer: NodeJS.Timeout | undefined;
  let ws: WebSocket | undefined;
  let ready = false;
  let setup: Promise<unknown> = Promise.resolve(); // commands wait for onHello's work
  let queue: Promise<unknown> = Promise.resolve(); // commands run one at a time: each opens/closes editors and shares the folder hook's state

  const retry = () => {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = undefined; void attempt(); }, delay);
    delay = Math.min(delay * 2, 30000);
  };

  function attempt() {
    const { port, token } = o;
    if (stopped) return;

    const s = new WebSocket(`ws://127.0.0.1:${port}`, { maxPayload: MAX_PAYLOAD }); // ws sends no Origin
    ws = s;
    ready = false;
    const nonce = randomBytes(16).toString('hex');
    const send = (m: HelperToHub) => s.send(JSON.stringify(m));
    const handshakeTimer = setTimeout(() => s.terminate(), HELLO_TIMEOUT_MS * 2);

    s.on('open', () => send({ type: 'challenge', nonce }));
    s.on('error', () => { /* refused / reset: 'close' follows and schedules the retry */ });
    s.on('close', () => { clearTimeout(handshakeTimer); if (ws === s) ready = false; retry(); });
    s.on('message', (data, isBinary) => {
      let m: HubToHelper;
      try {
        if (isBinary) throw new Error('binary');
        m = JSON.parse(data.toString());
      } catch { return s.terminate(); }
      if (!m || typeof m !== 'object') return s.terminate();

      if (!ready) {
        if (m.type !== 'challengeReply' || typeof m.nonce !== 'string' || !verifyReplyMac(token, nonce, m.mac)) return s.terminate();
        clearTimeout(handshakeTimer);
        send({ type: 'hello', mac: helloMac(token, nonce, m.nonce), folder: o.folder, windowId: o.windowId });
        ready = true;
        delay = 1000;
        setup = Promise.resolve(o.onHello?.()).catch((e) => console.error('agent-hub-helper: onHello failed:', e));
        return;
      }
      if (m.type !== 'cmd' || typeof m.id !== 'number') return s.terminate();
      void enqueue(m).then((r) => {
        if (s.readyState !== WebSocket.OPEN) return;
        try { send({ type: 'result', id: m.id, ...r }); } catch {
          // e.g. a non-serialisable value: still answer so the hub call does not hang
          try { send({ type: 'result', id: m.id, ok: false, error: 'result could not be sent' }); } catch { /* socket gone */ }
        }
      });
    });
  }

  type Result = { ok: true; value: unknown } | { ok: false; error: string };
  type Cmd = Extract<HubToHelper, { type: 'cmd' }>;
  // A command the hub gave up on (timeout) still holds the queue until its handler settles. run() never rejects.
  function enqueue(m: Cmd): Promise<Result> {
    const p = queue.then(() => run(m));
    queue = p;
    return p;
  }

  async function run(m: Cmd): Promise<Result> {
    await setup;
    try {
      if (typeof m.cmd !== 'string' || !Object.hasOwn(o.handlers, m.cmd)) return { ok: false, error: `unknown command: ${String(m.cmd)}` };
      if (m.cmd === 'open' && !isUuid(m.args?.sessionId)) return { ok: false, error: 'open: sessionId must be a UUID' };
      const folder = m.args?.folder;
      if (m.cmd === 'new' && folder === undefined) return { ok: false, error: 'new: folder is required' };
      if (folder !== undefined && (m.cmd === 'open' || m.cmd === 'new')
        && !(isDrivePath(folder) && fs.statSync(folder, { throwIfNoEntry: false })?.isDirectory())) return { ok: false, error: `Folder not found: ${String(folder)}` };
      return { ok: true, value: await o.handlers[m.cmd](m.args) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  void attempt();
  return {
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
      ws?.terminate();
    },
    tabsChanged(tabs) {
      if (ready && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'tabsChanged', tabs } satisfies HelperToHub));
    },
    strayPanel(sessionId) {
      if (ready && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'strayPanel', ...(isUuid(sessionId) ? { sessionId } : {}) } satisfies HelperToHub));
    },
  };
}
