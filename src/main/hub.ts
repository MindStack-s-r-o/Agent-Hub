import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { HubListItem, RunningSession } from '../shared/types.js';
import { isUuid } from '../shared/protocol.js';
import { folderKey } from '../shared/paths.js';
import type { StateStore } from './state.js';
import type { SessionIndex } from './sessionIndex.js';
import type { HelperConn, HelperServer } from './helperServer.js';
import type { VsCodeCli } from './vscode.js';
import { matchNewChatFromJsonl, matchNewChats, type PendingChat } from './newChatCapture.js';

export interface HubDeps {
  state: StateStore; index: Pick<SessionIndex, 'meta' | 'scanAll' | 'running'>;
  helpers: Pick<HelperServer, 'get' | 'waitFor'>;
  views: { show(folder: string): void; reveal(folder: string): void };
  vscode: Pick<VsCodeCli, 'listExtensions' | 'installExtension' | 'openFolder' | 'openUrl'>;
  hubPids(): Promise<Set<number>>;
  helperVsix: string;
  ui: { notify(msg: string): void; confirm(msg: string, buttons: string[]): Promise<number> };
  now(): number; nativeHelperTimeoutMs: number; embeddedHelperTimeoutMs: number;
}

const CLAUDE_EXT = 'anthropic.claude-code';
const HELPER_EXT = 'mindstack.agent-hub-helper';
// A pending chat that never got a session (e.g. closed unused) stops costing a jsonl scan per refresh.
const PENDING_TTL_MS = 10 * 60_000;
// The registry normally binds a new chat; the jsonl scan is only a late fallback, rate limited.
const SCAN_GRACE_MS = 30_000;
const SCAN_EVERY_MS = 30_000;
const NATIVE_OPEN_TIMEOUT_MS = 60_000;

export class Hub extends EventEmitter {
  private pending: PendingChat[] = [];
  private detached = new Set<string>(); // detached while still running: refresh must not re-adopt them
  private chains = new Map<string, Promise<unknown>>();
  private refreshing?: Promise<void>;
  private refreshAgain = false;
  private lastScan = -Infinity;

  constructor(private d: HubDeps) { super(); }

  async list(): Promise<HubListItem[]> {
    const running = await this.d.index.running();
    const name = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;
    const items = await Promise.all(this.d.state.state.sessions.map(async (s): Promise<HubListItem> => {
      const m = await this.d.index.meta(s.sessionId, s.cwd);
      return {
        sessionId: s.sessionId, pendingId: null, cwd: s.cwd, workspaceName: name(s.cwd),
        title: m?.title ?? 'Untitled chat', lastActivity: m?.lastActivity ?? Date.parse(s.addedAt),
        archived: s.archived, busy: running.some((r) => r.sessionId === s.sessionId && r.status === 'busy'),
        openIn: s.openIn,
      };
    }));
    for (const p of this.pending) {
      items.push({
        sessionId: null, pendingId: p.pendingId, cwd: p.folder, workspaceName: name(p.folder), title: 'New chat',
        lastActivity: p.requestedAt, archived: false, busy: false, openIn: 'hub',
      });
    }
    return items;
  }

  async selectSession(sessionId: string): Promise<void> {
    const s = this.session(sessionId);
    return this.serial(this.folderLock(s.cwd), async () => {
      const hubPids = await this.d.hubPids();
      const there = (await this.d.index.running()).filter((r) => r.sessionId === sessionId && !hubPids.has(r.pid));
      let native = this.d.helpers.get('native', s.cwd);
      // openIn says vscode but nothing runs there and no window is connected: stale flag, nothing to close.
      const inVsCode = there.some((r) => r.entrypoint === 'claude-vscode') || (s.openIn === 'vscode' && (there.length > 0 || !!native));
      if (inVsCode) {
        if (await this.d.ui.confirm('This chat is open in VS Code. Move it here?', ['Move here', 'Cancel']) !== 0) return;
        if (!native) {
          // Without the helper nothing can close the chat there: say so now instead of waiting out the timeout.
          if (!(await this.d.vscode.listExtensions()).includes(HELPER_EXT)) {
            this.d.ui.notify("The hub can't close chats in your VS Code (its helper isn't installed there; \"Open in VS Code\" installs it). Close the chat in VS Code, then select it again.");
            return;
          }
          this.d.ui.notify('Waiting for VS Code to close the chat...');
          native = await this.d.helpers.waitFor('native', s.cwd, this.d.nativeHelperTimeoutMs) ?? undefined;
        }
        if (!native) { this.d.ui.notify('Close the chat in VS Code first, then select it again.'); return; }
        await this.closeIn(native, sessionId);
      } else if (there.length) {
        this.d.ui.notify('This chat is running in a terminal; opening it here too may conflict.');
      }
      await this.inEmbedded(s.cwd, (c) => c.call('open', { sessionId }));
      this.d.state.update(sessionId, { openIn: 'hub' });
      await this.commit();
    });
  }

  newSession(folder: string): Promise<string> {
    if (typeof folder !== 'string' || !folder) return Promise.reject(new Error('Invalid folder'));
    return this.serial(this.folderLock(folder), async () => {
      const p: PendingChat = { pendingId: randomUUID(), folder, requestedAt: this.d.now() };
      this.pending.push(p);
      this.emit('changed');
      try {
        await this.inEmbedded(folder, (c) => c.call('new'));
      } catch (e) {
        this.pending = this.pending.filter((x) => x !== p);
        this.emit('changed');
        throw e;
      }
      return p.pendingId;
    });
  }

  async attach(ids: { sessionId: string; cwd: string }[]): Promise<void> {
    for (const { sessionId, cwd } of ids) {
      if (!isUuid(sessionId) || typeof cwd !== 'string' || !cwd) throw new Error('Invalid session');
    }
    for (const { sessionId, cwd } of ids) {
      this.detached.delete(sessionId);
      this.d.state.addSession({ sessionId, cwd, origin: 'attached' });
    }
    await this.commit();
  }

  async setArchived(sessionId: string, archived: boolean): Promise<void> {
    return this.serial(this.folderLock(this.session(sessionId).cwd), async () => {
      this.session(sessionId);
      this.d.state.update(sessionId, { archived });
      await this.commit();
    });
  }

  async detach(sessionId: string): Promise<void> {
    return this.serial(this.folderLock(this.session(sessionId).cwd), async () => {
      this.session(sessionId);
      this.detached.add(sessionId);
      this.d.state.remove(sessionId);
      await this.commit();
    });
  }

  /** null = the user declined to install the missing extensions; 'link' = no native helper connected (or its open failed): the user may need to pick the chat. */
  async openInVsCode(sessionId: string): Promise<'helper' | 'link' | null> {
    const s = this.session(sessionId);
    return this.serial(this.folderLock(s.cwd), async () => {
      const have = new Set(await this.d.vscode.listExtensions());
      const missing = [CLAUDE_EXT, HELPER_EXT].filter((id) => !have.has(id));
      if (missing.length) {
        if (await this.d.ui.confirm(`Install ${missing.join(' and ')} into your VS Code?`, ['Install', 'Cancel']) !== 0) return null;
        for (const id of missing) await this.d.vscode.installExtension(id === HELPER_EXT ? this.d.helperVsix : id);
      }
      const hubPids = await this.d.hubPids();
      const inHub = s.openIn === 'hub' || (await this.d.index.running()).some((r) => r.sessionId === sessionId && hubPids.has(r.pid));
      // A chat in the hub must be closed there: wait for a reconnecting helper rather than skipping the close.
      if (inHub) await this.closeIn(await this.embedded(s.cwd), sessionId);
      await this.d.vscode.openFolder(s.cwd);
      const native = await this.d.helpers.waitFor('native', s.cwd, this.d.nativeHelperTimeoutMs);
      let result: 'helper' | 'link' = 'helper';
      if (!native) {
        result = 'link';
        await this.d.vscode.openUrl(`vscode://${CLAUDE_EXT}/open?session=${sessionId}`);
        this.d.ui.notify("If it didn't open, pick it from Claude's session history.");
      } else {
        try {
          await native.call('open', { sessionId }, NATIVE_OPEN_TIMEOUT_MS);
        } catch {
          // The open may still be in flight: a second open via the link could land the chat twice.
          result = 'link';
          this.d.ui.notify("VS Code didn't confirm opening the chat. If it didn't open, pick it from Claude's session history.");
        }
      }
      this.d.state.update(sessionId, { openIn: 'vscode' });
      await this.commit();
      return result;
    });
  }

  /** Single-flight: events arriving during a run trigger one more run afterwards. */
  refresh(): Promise<void> {
    if (this.refreshing) { this.refreshAgain = true; return this.refreshing; }
    const p = (async () => {
      try {
        do { this.refreshAgain = false; await this.capture(); } while (this.refreshAgain);
      } finally { this.refreshing = undefined; }
    })();
    return (this.refreshing = p);
  }

  private async capture(): Promise<void> {
    const now = this.d.now();
    this.pending = this.pending.filter((p) => now - p.requestedAt < PENDING_TTL_MS);
    const running = await this.d.index.running();
    const hubPids = await this.d.hubPids();
    const known = new Set(this.d.state.state.sessions.map((s) => s.sessionId));
    for (const id of this.detached) known.add(id);
    const matches = matchNewChats(this.pending, running, hubPids, known);
    const bound = new Set<string>();
    for (const m of matches) {
      this.d.state.addSession({ sessionId: m.sessionId, cwd: m.cwd, origin: 'created' });
      known.add(m.sessionId);
      if (m.pendingId) bound.add(m.pendingId);
    }
    const unbound = this.pending.filter((p) => !bound.has(p.pendingId) && now - p.requestedAt >= SCAN_GRACE_MS);
    if (unbound.length && now - this.lastScan >= SCAN_EVERY_MS) {
      this.lastScan = now;
      // Chats the registry puts outside the hub (normal VS Code) must never be adopted by the jsonl guess.
      for (const r of running) if (!hubPids.has(r.pid)) known.add(r.sessionId);
      const metas = await this.d.index.scanAll();
      for (const p of unbound) {
        const id = matchNewChatFromJsonl(p, metas, known);
        const cwd = id && metas.find((m) => m.sessionId === id)?.cwd;
        if (!id || !cwd) continue;
        this.d.state.addSession({ sessionId: id, cwd, origin: 'created' });
        known.add(id);
        bound.add(p.pendingId);
      }
    }
    this.pending = this.pending.filter((p) => !bound.has(p.pendingId));
    await this.commit();
  }

  async busySessions(): Promise<string[]> {
    const mine = new Set(this.d.state.state.sessions.map((s) => s.sessionId));
    const hubPids = await this.d.hubPids();
    const busy = (r: RunningSession) => r.status === 'busy' && hubPids.has(r.pid) && mine.has(r.sessionId);
    return [...new Set((await this.d.index.running()).filter(busy).map((r) => r.sessionId))];
  }

  private session(sessionId: string) {
    if (!isUuid(sessionId)) throw new Error('Invalid session id');
    const s = this.d.state.state.sessions.find((x) => x.sessionId === sessionId);
    if (!s) throw new Error('Unknown session');
    return s;
  }

  private async embedded(folder: string) {
    this.d.views.show(folder);
    const conn = await this.d.helpers.waitFor('embedded', folder, this.d.embeddedHelperTimeoutMs);
    if (!conn) throw new Error(`Helper for ${folder} did not connect`);
    return conn;
  }

  /** Runs fn in the folder's view, then reveals it (also on failure, so the pane never stays blank). */
  private async inEmbedded<T>(folder: string, fn: (c: HelperConn) => Promise<T>): Promise<T> {
    try { return await fn(await this.embedded(folder)); } finally { this.d.views.reveal(folder); }
  }

  /** Focus the chat's tab, then close it; closeActive answers false when the active tab is not a Claude tab. */
  private async closeIn(conn: HelperConn, sessionId: string): Promise<void> {
    await conn.call('open', { sessionId });
    if (await conn.call('closeActive') !== true) throw new Error('Could not close the chat in the other window');
  }

  private folderLock(folder: string): string { return 'f:' + folderKey(folder); }

  private async commit(): Promise<void> {
    await this.d.state.save();
    this.emit('changed');
  }

  // Flows sharing a key never overlap: one session's double click, or two chats driving one window's helper.
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.chains.get(key) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => { if (this.chains.get(key) === tail) this.chains.delete(key); });
    return run;
  }
}
