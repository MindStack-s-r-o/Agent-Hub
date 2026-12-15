// No `vscode` import here so vitest can load it; extension.ts wires the handlers.
import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { helloMac, isUuid, MAX_CWD, MAX_ERROR, MAX_RAW, MAX_THREADS, validAgentStatuses, verifyReplyMac, HELLO_TIMEOUT_MS, MAX_PAYLOAD, type AgentStatus, type CmdArgs, type Command, type HelperToHub, type HubToHelper, type LiveThread } from '../../src/shared/protocol.js';
import type { TabInfo } from '../../src/shared/types.js';
import { isDriveDir, isDrivePath } from './paths.js';
import { isAgentId, type AgentId } from '../../src/shared/agents.js';

export interface HelperClientOptions {
  /** From the server environment (AGENT_HUB_HELPER_PORT/TOKEN): fixed for the life of this extension host. */
  port: number;
  token: string;
  windowId: string;
  handlers: Record<Command, (args?: CmdArgs) => Promise<unknown>>;
  /** The agents' state, sent in every hello. */
  agents(): AgentStatus[];
  /** Called after each hello is sent (the hub sends no ack; it drops the socket if it rejects). Commands wait for the returned promise. */
  onHello?: () => void | Promise<void>;
}

// The hub drops a hello it cannot validate and the helper would reconnect forever: send what passes (errors cut, bad entries left out).
function helloAgents(list: () => AgentStatus[]): AgentStatus[] {
  try {
    const cut = (list() as { error?: unknown }[]).map((a) => (typeof a?.error === 'string' && a.error.length > MAX_ERROR ? { ...a, error: a.error.slice(0, MAX_ERROR) } : a));
    if (validAgentStatuses(cut)) return cut;
    const ok = cut.filter((a) => validAgentStatuses([a]));
    if (validAgentStatuses(ok)) return ok;
  } catch { /* falls through */ }
  return [{ id: 'claude', version: null, state: 'failed', error: 'The helper could not read the agents' }];
}

export function createHelperClient(o: HelperClientOptions): {
  stop(): void; tabsChanged(tabs: TabInfo[]): void; strayPanel(sessionId?: string, agent?: AgentId): void; openFile(folder: unknown, file: unknown, line: unknown, raw?: unknown, sessionId?: unknown): void;
  agentStatus(agents: AgentStatus[]): void; agentLive(threads: LiveThread[], openPending: string[]): void;
  chatStarted(m: { sessionId: string; folder: string; pendingId?: string; replaces?: string; branchOf?: string }): void; reloadEditor(): void; refusedOpen(): void;
  panelSession(sessionId: unknown, left: unknown, leftAlive: unknown): void; openChat(sessionId: unknown, agent?: unknown, folder?: unknown): void;
} {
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
        send({ type: 'hello', mac: helloMac(token, nonce, m.nonce), windowId: o.windowId, agents: helloAgents(o.agents) });
        ready = true;
        delay = 1000;
        setup = Promise.resolve(o.onHello?.()).catch((e) => console.error('agent-hub-helper: onHello failed:', e));
        return;
      }
      if (m.type !== 'cmd' || typeof m.id !== 'number') return s.terminate();
      // `terminals` only reads memory: it must answer even while a stuck command holds the queue or setup is running.
      void (m.cmd === 'terminals' ? call(m) : enqueue(m)).then((r) => {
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
    return call(m);
  }

  // Validates, then runs the handler. Never rejects.
  async function call(m: Cmd): Promise<Result> {
    try {
      if (typeof m.cmd !== 'string' || !Object.hasOwn(o.handlers, m.cmd)) return { ok: false, error: `unknown command: ${String(m.cmd)}` };
      const a = m.args;
      const bad = (what: string) => ({ ok: false, error: `${m.cmd}: ${what}` }) as const;
      const closeNew = m.cmd === 'close' && a?.agent === 'codex' && a.pendingId !== undefined; // a new chat: no session id yet, and its folder may be gone
      if (!closeNew && ['open', 'close', 'terminal', 'closeTerminal', 'restartTerminal', 'endChat'].includes(m.cmd) && !isUuid(a?.sessionId)) return bad('sessionId must be a UUID');
      if (m.cmd === 'showTerminal' && a?.sessionId !== undefined && !isUuid(a.sessionId)) return bad('sessionId must be a UUID');
      if (m.cmd === 'restartTerminal' && !isUuid(a?.from)) return bad('from must be a UUID');
      if ((m.cmd === 'showTerminal' || m.cmd === 'restartTerminal') && typeof a?.visible !== 'boolean') return bad('visible must be a boolean');
      if ((m.cmd === 'open' || m.cmd === 'close' || m.cmd === 'new') && !isAgentId(a?.agent)) return bad('agent must be a known agent');
      if ((closeNew || (m.cmd === 'new' && a?.agent === 'codex')) && !isUuid(a?.pendingId)) return bad('pendingId must be a UUID');
      if (!closeNew && (m.cmd === 'open' || m.cmd === 'close' || m.cmd === 'new' || m.cmd === 'terminal')) {
        const folder = a?.folder;
        if (folder === undefined) return bad('folder is required');
        if (!isDriveDir(folder)) return { ok: false, error: `Folder not found: ${String(folder)}` };
      }
      return { ok: true, value: await o.handlers[m.cmd](a) };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  const sendLive = (m: HelperToHub) => { if (ready && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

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
    strayPanel(sessionId, agent) {
      if (ready && ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'strayPanel', ...(isUuid(sessionId) ? { sessionId } : {}), ...(isAgentId(agent) ? { agent } : {}) } satisfies HelperToHub));
    },
    agentStatus(agents) {
      if (!validAgentStatuses(agents)) return void console.warn('agent-hub-helper: agentStatus not sent');
      sendLive({ type: 'agentStatus', agents });
    },
    // Threads and ids come from Codex: one the hub would reject is dropped (a bad message closes the connection).
    agentLive(threads, openPending) {
      const valid = threads.filter((t) => isUuid(t.id) && isDrivePath(t.cwd) && t.cwd.length <= MAX_CWD).slice(0, MAX_THREADS);
      const pending = openPending.filter(isUuid).slice(0, MAX_THREADS);
      // The hub kills a socket whose message exceeds MAX_PAYLOAD, and the helper would reconnect and resend it forever: keep the first threads that fit.
      let bytes = Buffer.byteLength(JSON.stringify({ type: 'agentLive', agent: 'codex', threads: [], openPending: pending } satisfies HelperToHub));
      const ok: LiveThread[] = [];
      for (const t of valid) {
        bytes += Buffer.byteLength(JSON.stringify(t)) + 1;
        if (bytes > MAX_PAYLOAD) break;
        ok.push(t);
      }
      const dropped = Math.min(threads.length, MAX_THREADS) - ok.length + Math.min(openPending.length, MAX_THREADS) - pending.length;
      if (dropped > 0) console.warn(`agent-hub-helper: agentLive dropped ${dropped} entries`);
      sendLive({ type: 'agentLive', agent: 'codex', threads: ok, openPending: pending });
    },
    chatStarted(m) {
      if (!isUuid(m.sessionId) || !isDrivePath(m.folder) || m.folder.length > MAX_CWD
        || (m.pendingId !== undefined && !isUuid(m.pendingId)) || (m.replaces !== undefined && !isUuid(m.replaces))
        || (m.branchOf !== undefined && !isUuid(m.branchOf))) {
        return void console.warn('agent-hub-helper: chatStarted not sent');
      }
      sendLive({ type: 'chatStarted', agent: 'codex', sessionId: m.sessionId, folder: m.folder, ...(m.pendingId ? { pendingId: m.pendingId } : {}), ...(m.replaces ? { replaces: m.replaces } : {}),
        ...(m.branchOf ? { branchOf: m.branchOf } : {}) });
    },
    reloadEditor() { sendLive({ type: 'reloadEditor' }); },
    refusedOpen() { sendLive({ type: 'refusedOpen', agent: 'codex' }); },
    // Values come from the patched Claude extension: a line the hub would reject is dropped, not sent.
    openFile(folder, file, line, raw, sessionId) {
      if (typeof folder !== 'string' || !folder || typeof file !== 'string' || !file || !ready || ws?.readyState !== WebSocket.OPEN) {
        console.warn('agent-hub-helper: file link not sent', { folder, file, connected: ready });
        return;
      }
      const l = typeof line === 'number' && Number.isInteger(line) && line > 0 ? { line } : {};
      // A raw path or id the hub would reject is left out rather than sent: a bad message closes the connection.
      const r = typeof raw === 'string' && raw && raw.length <= MAX_RAW ? { raw } : {};
      const s = isUuid(sessionId) ? { sessionId } : {};
      ws.send(JSON.stringify({ type: 'openFile', folder, path: file, ...l, ...r, ...s } satisfies HelperToHub));
    },
    // A bad value is refused whole, never trimmed: dropping a bad `left` would read as a new panel to the hub.
    panelSession(sessionId, left, leftAlive) {
      if (!isUuid(sessionId) || !(left === undefined || isUuid(left)) || typeof leftAlive !== 'boolean' || !ready || ws?.readyState !== WebSocket.OPEN) {
        console.warn('agent-hub-helper: panel report not sent', { sessionId, left, leftAlive, connected: ready });
        return;
      }
      ws.send(JSON.stringify({ type: 'panelSession', sessionId, ...(left === undefined ? {} : { left }), leftAlive } satisfies HelperToHub));
    },
    openChat(sessionId, agent, folder) {
      // A folder only goes with an agent; one the hub would reject drops the whole message.
      const okFolder = folder === undefined || (agent === 'codex' && isDrivePath(folder) && folder.length <= MAX_CWD);
      if (!isUuid(sessionId) || !(agent === undefined || agent === 'codex') || !okFolder || !ready || ws?.readyState !== WebSocket.OPEN) {
        console.warn('agent-hub-helper: chat open not sent', { sessionId, agent, connected: ready });
        return;
      }
      ws.send(JSON.stringify({ type: 'openChat', sessionId, ...(agent ? { agent } : {}), ...(folder === undefined ? {} : { folder }) } satisfies HelperToHub));
    },
  };
}
