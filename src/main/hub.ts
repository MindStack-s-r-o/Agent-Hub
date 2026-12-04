import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { HubListItem, RunningSession } from '../shared/types.js';
import { isUuid } from '../shared/protocol.js';
import type { StateStore } from './state.js';
import type { SessionIndex } from './sessionIndex.js';
import type { HelperServer } from './helperServer.js';
import type { VsCodeCli } from './vscode.js';
import { matchNewChatFromJsonl, matchNewChats, type PendingChat } from './newChatCapture.js';

export interface HubDeps {
  state: StateStore; index: Pick<SessionIndex, 'meta' | 'scanAll' | 'running'>;
  helpers: Pick<HelperServer, 'get' | 'waitFor'>;
  views: { show(folder: string): void };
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

export class Hub extends EventEmitter {
  private pending: PendingChat[] = [];
  private chains = new Map<string, Promise<unknown>>();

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

  selectSession(sessionId: string): Promise<void> {
    return this.serial(sessionId, async () => {
      const s = this.session(sessionId);
      const hubPids = await this.d.hubPids();
      const elsewhere = (await this.d.index.running()).some((r) => r.sessionId === sessionId && !hubPids.has(r.pid));
      const native = this.d.helpers.get('native', s.cwd);
      if (elsewhere && (s.openIn === 'vscode' || native)) {
        if (await this.d.ui.confirm('This chat is open in VS Code. Move it here?', ['Move here', 'Cancel']) !== 0) return;
        if (native) { await native.call('open', { sessionId }); await native.call('closeActive'); }
      } else if (elsewhere) {
        this.d.ui.notify('This chat is running in a terminal; opening it here too may conflict.');
      }
      const embedded = await this.embedded(s.cwd);
      await embedded.call('open', { sessionId });
      this.d.state.update(sessionId, { openIn: 'hub' });
      await this.commit();
    });
  }

  async newSession(folder: string): Promise<string> {
    if (typeof folder !== 'string' || !folder) throw new Error('Invalid folder');
    const p: PendingChat = { pendingId: randomUUID(), folder, requestedAt: this.d.now() };
    this.pending.push(p);
    this.emit('changed');
    try {
      await (await this.embedded(folder)).call('new');
    } catch (e) {
      this.pending = this.pending.filter((x) => x !== p);
      this.emit('changed');
      throw e;
    }
    return p.pendingId;
  }

  async attach(ids: { sessionId: string; cwd: string }[]): Promise<void> {
    for (const { sessionId, cwd } of ids) {
      if (!isUuid(sessionId) || typeof cwd !== 'string' || !cwd) throw new Error('Invalid session');
    }
    for (const { sessionId, cwd } of ids) this.d.state.addSession({ sessionId, cwd, origin: 'attached' });
    await this.commit();
  }

  setArchived(sessionId: string, archived: boolean): Promise<void> {
    return this.serial(sessionId, async () => {
      this.session(sessionId);
      this.d.state.update(sessionId, { archived });
      await this.commit();
    });
  }

  detach(sessionId: string): Promise<void> {
    return this.serial(sessionId, async () => {
      this.session(sessionId);
      this.d.state.remove(sessionId);
      await this.commit();
    });
  }

  /** null = the user declined to install the missing extensions. */
  openInVsCode(sessionId: string): Promise<'helper' | 'link' | null> {
    return this.serial(sessionId, async () => {
      const s = this.session(sessionId);
      const have = new Set(await this.d.vscode.listExtensions());
      const missing = [CLAUDE_EXT, HELPER_EXT].filter((id) => !have.has(id));
      if (missing.length) {
        if (await this.d.ui.confirm(`Install ${missing.join(' and ')} into your VS Code?`, ['Install', 'Cancel']) !== 0) return null;
        for (const id of missing) await this.d.vscode.installExtension(id === HELPER_EXT ? this.d.helperVsix : id);
      }
      const embedded = this.d.helpers.get('embedded', s.cwd);
      if (embedded) { await embedded.call('open', { sessionId }); await embedded.call('closeActive'); }
      await this.d.vscode.openFolder(s.cwd);
      const native = await this.d.helpers.waitFor('native', s.cwd, this.d.nativeHelperTimeoutMs);
      let result: 'helper' | 'link' = 'helper';
      try {
        if (!native) throw new Error('no native helper');
        await native.call('open', { sessionId });
      } catch {
        result = 'link';
        await this.d.vscode.openUrl(`vscode://${CLAUDE_EXT}/open?session=${sessionId}`);
        this.d.ui.notify("If it didn't open, pick it from Claude's session history.");
      }
      this.d.state.update(sessionId, { openIn: 'vscode' });
      await this.commit();
      return result;
    });
  }

  async refresh(): Promise<void> {
    const now = this.d.now();
    this.pending = this.pending.filter((p) => now - p.requestedAt < PENDING_TTL_MS);
    const { state } = this.d.state;
    const known = new Set(state.sessions.map((s) => s.sessionId));
    const matches = matchNewChats(this.pending, await this.d.index.running(), await this.d.hubPids(), known);
    const bound = new Set<string>();
    for (const m of matches) {
      this.d.state.addSession({ sessionId: m.sessionId, cwd: m.cwd, origin: 'created' });
      known.add(m.sessionId);
      if (m.pendingId) bound.add(m.pendingId);
    }
    const unbound = this.pending.filter((p) => !bound.has(p.pendingId));
    if (unbound.length) {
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

  private async commit(): Promise<void> {
    await this.d.state.save();
    this.emit('changed');
  }

  // Flows on one session never overlap (double click on Open in VS Code).
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.chains.get(key) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => { if (this.chains.get(key) === tail) this.chains.delete(key); });
    return run;
  }
}
