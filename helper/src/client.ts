// No `vscode` import here so vitest can load it; extension.ts wires the handlers.
import fs from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { helloMac, isUuid, verifyReplyMac, HELLO_TIMEOUT_MS, MAX_PAYLOAD, type Command, type HelperKind, type HelperToHub, type HubToHelper } from '../../src/shared/protocol.js';
import type { TabInfo } from '../../src/shared/types.js';

export interface HelperClientOptions {
  hubJsonFile: string;
  kind: HelperKind;
  folder: string;
  windowId: string;
  handlers: Record<Command, (args?: { sessionId?: string }) => Promise<unknown>>;
  /** Called after each hello is sent (the hub sends no ack; it drops the socket if it rejects). Commands wait for the returned promise. */
  onHello?: () => void | Promise<void>;
}

export function createHelperClient(o: HelperClientOptions): { stop(): void; tabsChanged(tabs: TabInfo[]): void } {
  let stopped = false;
  let delay = 1000;
  let retryTimer: NodeJS.Timeout | undefined;
  let ws: WebSocket | undefined;
  let ready = false;
  let setup: Promise<unknown> = Promise.resolve(); // commands wait for onHello's work

  const retry = () => {
    if (stopped || retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = undefined; void attempt(); }, delay);
    delay = Math.min(delay * 2, 30000);
  };

  async function attempt() {
    let port: number, token: string;
    try {
      // Re-read every time: port and token change on each hub start.
      ({ port, token } = JSON.parse(await fs.readFile(o.hubJsonFile, 'utf8')));
      if (!Number.isInteger(port) || typeof token !== 'string' || !token) throw new Error('bad hub.json');
    } catch { return retry(); } // missing hub.json is silent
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
        send({ type: 'hello', mac: helloMac(token, nonce, m.nonce), kind: o.kind, folder: o.folder, windowId: o.windowId });
        ready = true;
        delay = 1000;
        setup = Promise.resolve(o.onHello?.()).catch((e) => console.error('agent-hub-helper: onHello failed:', e));
        return;
      }
      if (m.type !== 'cmd' || typeof m.id !== 'number') return s.terminate();
      void run(m).then((r) => {
        if (s.readyState !== WebSocket.OPEN) return;
        try { send({ type: 'result', id: m.id, ...r }); } catch {
          // e.g. a non-serialisable value: still answer so the hub call does not hang
          try { send({ type: 'result', id: m.id, ok: false, error: 'result could not be sent' }); } catch { /* socket gone */ }
        }
      });
    });
  }

  async function run(m: Extract<HubToHelper, { type: 'cmd' }>): Promise<{ ok: true; value: unknown } | { ok: false; error: string }> {
    await setup;
    try {
      if (typeof m.cmd !== 'string' || !Object.hasOwn(o.handlers, m.cmd)) return { ok: false, error: `unknown command: ${String(m.cmd)}` };
      if (m.cmd === 'open' && !isUuid(m.args?.sessionId)) return { ok: false, error: 'open: sessionId must be a UUID' };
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
  };
}
