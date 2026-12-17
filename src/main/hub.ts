import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { ChatState, HubListItem, HubSession, MessageLevel, OpenOutcome, RunningSession, SessionMeta, Showing, TerminalInfo } from '../shared/types.js';
import { isUuid, type AgentStatus, type CmdArgs, type Command, type LiveStatus, type LiveThread, type OpenResult } from '../shared/protocol.js';
import { DEFAULT_AGENT, openableAgent, startableAgent, type AgentId } from '../shared/agents.js';
import path from 'node:path';
import { statSync } from 'node:fs';
import { readWorktree, type WorktreeLink } from './jsonl.js';
import { checkWorktree, worktreeContaining, worktreeForDirectory, worktreeOnBranch, type Worktree } from './worktree.js';
import { folderKey } from '../shared/paths.js';
import { codexOpenable, fileLinkTarget } from './ipcInput.js';
import type { StateStore } from './state.js';
import type { MessageAction } from './messages.js';
import type { Sessions } from './sessions.js';
import type { HelperConn, HelperServer } from './helperServer.js';
import { readCodexLinkDirectories, type CodexMeta } from './codexRollout.js';
import type { CodexLock } from './codexLock.js';
import { boundByClaude, isExtensionChat, matchNewChatFromJsonl, matchNewChats, type PendingChat } from './newChatCapture.js';

export interface HubDeps {
  state: StateStore; index: Pick<Sessions, 'meta' | 'scanAll' | 'running'>;
  helpers: Pick<HelperServer, 'waitFor' | 'get'>;
  /** What the editor's helper last said about an agent (see AgentStatus). */
  agentStatus(a: AgentId): AgentStatus;
  views: {
    show(): void; reveal(): void; hide(): void; reload(): void;
    /** Whether the editor's bottom panel shows; null: no editor page, or the check failed. */
    panelVisible(): Promise<boolean | null>;
    /** Keyboard focus to the editor page. */
    focus(): void;
  };
  /** null: no VS Code installation was found. */
  openFolder: ((folder: string) => Promise<void>) | null;
  /** Opens a file at a line in desktop VS Code's window for the folder. null: no VS Code installation was found. */
  openFile: ((folder: string, file: string, line?: number) => Promise<void>) | null;
  /** Which of these registry entries run in the hub editor. */
  hubPids(running: RunningSession[]): Promise<Set<number>>;
  /** Who outside the hub runs this Codex chat (a `codex resume` naming its id): one in an editor, another process, or nobody found. */
  codexHolder(sessionId: string): Promise<'editor' | 'other' | null>;
  /** Codex's writer lock for the chat: held now, left behind by a killed holder, or absent (a read-only probe, see codexLock.ts). */
  codexLock(sessionId: string): CodexLock;
  ui: { notify(level: MessageLevel, text: string, actions?: MessageAction[]): void; confirm(msg: string, buttons: string[]): Promise<number> };
  now(): number; embeddedHelperTimeoutMs: number;
  /** Whether the hub window has OS focus: a chat on screen in an unfocused window still counts as unseen. */
  focused(): boolean;
}

// A pending chat that never got a session (e.g. closed unused) stops costing a jsonl scan per refresh.
const PENDING_TTL_MS = 10 * 60_000;
// The registry normally binds a new chat; the jsonl scan is only a late fallback, rate limited.
const SCAN_GRACE_MS = 30_000;
const SCAN_EVERY_MS = 30_000;
// How long after the hub opened a chat a new panel's first report for it still counts as that open's (the page boots first).
const OPEN_REPORT_MS = 30_000;
// Opening a chat and starting one both drive the one editor window: they queue in click order.
const EMBEDDED = 'embedded';

/** ids with `last` moved to the end (when present), so the chat that should end up on screen opens last. */
const lastOf = (ids: string[], last: string | undefined): string[] => [...ids.filter((id) => id !== last), ...ids.filter((id) => id === last)];

// The question of a stop: one text for what would be cut off (the chat, its terminal, or both), plus alsoLeft for a
// working chat its panel left, which the panel's close ends too.
interface StopAsk { chat: string; terminal: string; both: string; alsoLeft: string; buttons: [string, string] }
const STOP_ASK: StopAsk = {
  chat: 'This chat is still working. Stopping it ends what it is doing.',
  terminal: "This chat's terminal is still running a command. Stopping the chat ends it.",
  both: 'This chat is still working and its terminal is running a command. Stopping it ends both.',
  alsoLeft: 'A chat this panel showed before is still working. Stopping this chat ends it too.',
  buttons: ['Stop', 'Cancel'],
};
const ARCHIVE_ASK: StopAsk = {
  chat: 'This chat is still working. Archiving stops it.',
  terminal: "This chat's terminal is still running a command. Archiving the chat ends it.",
  both: 'This chat is still working and its terminal is running a command. Archiving stops both.',
  alsoLeft: 'A chat this panel showed before is still working. Archiving this chat stops it too.',
  buttons: ['Archive', 'Cancel'],
};
// H4: a Codex rollout whose last turn is open and was written this recently is probably still being worked on elsewhere,
// unless the hub had the chat itself within this long.
const CODEX_RECENT_MS = 2 * 60_000;
const OPEN_ELSEWHERE = 'This chat is open elsewhere. Close it there, then select it again.';
const RUNNING_ELSEWHERE = 'This chat is also running elsewhere; opening it here too may conflict.';
// Helper calls about terminals must answer quickly: they never hold up what the user clicked.
const TERMINAL_TIMEOUT_MS = 2000;

const folderName = (cwd: string) => cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd;

/** The list row of a saved chat; state is what Hub.chatState derives (main uses 'stopped' before the hub exists). */
export function listItem(s: HubSession, m: SessionMeta | null, state: ChatState, live: boolean): HubListItem {
  return {
    sessionId: s.sessionId, pendingId: null, agent: s.agent, cwd: s.cwd, workspaceName: folderName(s.cwd),
    title: m?.title ?? 'Untitled chat', lastActivity: m?.lastActivity ?? Date.parse(s.addedAt), addedAt: Date.parse(s.addedAt),
    archived: s.archived, state, live,
  };
}

/** The list row of a new chat that has no session id yet. */
export function pendingItem(p: PendingChat): HubListItem {
  return {
    sessionId: null, pendingId: p.pendingId, agent: p.agent, cwd: p.folder, workspaceName: folderName(p.folder), title: 'New chat',
    lastActivity: p.requestedAt, addedAt: p.requestedAt, archived: false, state: 'idle', live: false,
  };
}

/** The warning text for what a Reload or Quit would stop: chats still working and terminals running a command. */
export function stillRunning(chats: number, terminals: number): string {
  const c = `${chats} chat${chats === 1 ? ' is' : 's are'} still working`;
  const t = `${terminals} terminal${terminals === 1 ? ' is' : 's are'} running a command`;
  return chats && terminals ? `${c} and ${t}` : chats ? c : t;
}

export class Hub extends EventEmitter {
  private pending: PendingChat[] = [];
  private detached = new Set<string>(); // detached while still running: refresh must not re-adopt them
  private chains = new Map<string, Promise<unknown>>();
  private refreshing?: Promise<void>;
  private refreshAgain = false;
  private lastScan = -Infinity;
  private warnedDual = new Set<string>(); // chats currently open in the hub and in VS Code that we already warned about
  // What the single editor window shows: the chat last opened successfully (a new chat is pending until the registry gives it an id).
  private showing: Showing = {};
  private opening: string | null = null; // the chat of the last selectSession click, or a new chat's pending id, until that call settles
  private stoppingNow = new Set<string>(); // chats whose stop is running (the confirm, if any, has passed)
  private openSeq = 0;
  // sessionId -> registry status of chats running in the hub editor, as of the last capture (the only writer).
  private live = new Map<string, string>();
  private stopping = new Set<string>(); // chats the hub itself is stopping: their end of work is no news to the user
  private restoring = new Set<string>(); // chats restore() has yet to reopen: captures keep their saved open/working
  private frozen = false; // quitting: the editor tree is being killed, so captures must not save what they see
  private userPicked = false; // the user selected or started a chat: restore must not take the screen from it
  private afterReload: string[] | undefined; // chats running when Reload editor ran: reopened once the helper is back
  private chatOfPid = new Map<number, string>(); // hub-owned pid -> its chat as of the last capture: a pid with a new id ran /clear
  private panelHidden = new Set<string>(); // chats whose terminal panel the user hid: it stays hidden when the chat comes back
  // A chat its panel switched away from while it still runs -> the chat now in that panel. Like `stopping`, its end is no news.
  private left = new Map<string, string>();
  // A panel on screen switched to a chat capture has not adopted yet: shown when it arrives, if the screen is still `from`.
  private showWhenArrives: { sessionId: string; from: Showing; at: number } | null = null;
  private ownOpens = new Set<string>(); // chats the hub's own `open` call is opening now: a panel report about them is that open's
  private recentOpens = new Map<string, number>(); // chat -> when the hub's open of it returned, until its panel's first report
  private promoted: string | null = null; // the chat New session last put on screen, until the screen moves elsewhere
  private codexLive = new Map<string, LiveStatus>(); // the helper's last agentLive: the Codex chats running in the editor (cleared when it goes)
  private codexSeen = new Set<string>(); // every Codex id in any agentLive, stopped by the hub, or open at Quit with no foreign lock, in this run (the writer-lock check reads it)
  private codexHad = new Map<string, number>(); // Codex id -> when the hub last had it: in a snapshot, opened or stopped (H4 waits CODEX_RECENT_MS after)
  private reloadOffered = false; // Codex's "Reload Editor" notice is shown once per hub session

  constructor(private d: HubDeps) { super(); }

  async list(): Promise<HubListItem[]> {
    const items = await Promise.all(this.d.state.state.sessions.map(async (s): Promise<HubListItem> => {
      const m = await this.d.index.meta(s.sessionId, s.cwd, s.agent);
      // A chat whose agent this version cannot open never shows the flag: nothing here could clear it.
      const attention = s.attention === true && this.agentOf(s) !== null;
      return listItem(s, m, this.chatState(s.sessionId, m?.apiError === true, attention), this.live.has(s.sessionId));
    }));
    for (const p of this.pending) items.push(pendingItem(p));
    return items;
  }

  /** What is on screen and which chat the last click is still opening. */
  view(): { showing: Showing; opening: string | null; stopping: string[] } { return { showing: { ...this.showing }, opening: this.opening, stopping: [...this.stoppingNow] }; }

  /** The new chats still waiting for a session id: folder and when it was asked for. */
  pendingChats(): { folder: string; requestedAt: number }[] { return this.pending.map((p) => ({ folder: p.folder, requestedAt: p.requestedAt })); }

  /** Whether the last capture saw this chat running in the hub editor. */
  isLive(sessionId: string): boolean { return this.live.has(sessionId); }

  private chatState(sessionId: string, apiError: boolean, attention: boolean): ChatState {
    const status = this.live.get(sessionId);
    if (status === 'busy') return 'working';
    if (status === 'waiting') return 'interaction';
    if (status === 'error' || apiError) return 'error';
    if (attention) return 'interaction';
    return status === undefined ? 'stopped' : 'idle';
  }

  /** The hub window got focus: the chat on screen has now been seen. */
  async onWindowFocus(): Promise<void> {
    const id = this.showing.sessionId;
    if (!id || !this.d.state.state.sessions.some((s) => s.sessionId === id && s.attention)) return;
    this.d.state.update(id, { attention: false });
    await this.commit();
  }

  /**
   * Reopens the chats that were open when the hub last stopped (quit or crash), the last shown one last so it ends up on
   * screen. Call before the first refresh: the snapshot is taken synchronously, before that capture can overwrite it.
   * Chats that were working were cut off: they get the attention flag (not those of an agent this version cannot open). Never goes through selectSession, which would
   * clear that flag and unarchive.
   */
  restore(): Promise<void> {
    const open = this.d.state.state.sessions.filter((s) => s.open);
    for (const s of open) if (s.working && this.agentOf(s)) s.attention = true;
    // Before the editor boots, so before its restored tab locks the thread (F31): a lock held now is someone else's, one held later is the hub's own.
    for (const s of open) if (s.agent === 'codex' && this.d.codexLock(s.sessionId) !== 'held') this.codexSeen.add(s.sessionId);
    return this.reopenAll(lastOf(open.map((s) => s.sessionId), this.d.state.state.lastShown));
  }

  /** Reopens these chats one by one in this order (restore and after a reload); a chat the user picks meanwhile wins. */
  private reopenAll(order: string[]): Promise<void> {
    this.userPicked = false;
    for (const id of order) this.restoring.add(id);
    return (async () => {
      for (const id of order) await this.reopen(id);
      // The user picked a chat meanwhile: the reopens after it covered it, so put it back on screen.
      const picked = this.userPicked && this.d.state.state.sessions.find((s) => s.sessionId === this.showing.sessionId);
      const agent = picked && this.agentOf(picked); // the user opened it, so its agent can be opened
      if (picked && agent) await this.serial(EMBEDDED, () => this.inEmbedded((c) => this.openInPanel(c, { agent, sessionId: picked.sessionId, folder: picked.cwd })));
      await this.serial(EMBEDDED, () => this.showTerminalFor(this.showing.sessionId));
    })();
  }

  private reopen(sessionId: string): Promise<void> {
    return this.serial(EMBEDDED, async () => {
      const s = this.d.state.state.sessions.find((x) => x.sessionId === sessionId);
      try {
        if (!s) return; // detached meanwhile
        if (s.archived) { s.open = false; return; } // archived meanwhile: archiving stops a chat, so it stays stopped
        const agent = this.agentOf(s);
        if (!agent) { s.open = false; return; } // an agent this version cannot open: it stays stopped, without a message per chat
        if (this.userPicked && this.showing.sessionId === sessionId) return; // the user opened it already
        // A new chat is on screen and has no id to switch back to yet: leave the rest stopped rather than cover it.
        if (this.showing.pendingId) { s.open = false; return; }
        const running = (await this.d.index.running()).filter((r) => r.sessionId === sessionId);
        const hubPids = running.length ? await this.d.hubPids(running) : new Set<number>();
        // Open in VS Code by now: opening it here too would make two editors write one chat.
        if (running.some((r) => !hubPids.has(r.pid) && r.entrypoint === 'claude-vscode')) { s.open = false; return; }
        if (agent === 'codex' && await this.codexElsewhere(s, true) === 'refuse') { s.open = false; return; }
        this.stopping.delete(sessionId);
        // restore runs before the helper's first hello, when every agent still counts as starting: ask again once it is connected.
        const opened = await this.inEmbedded(async (c) => {
          if (this.agentOf(s) === null) return false;
          await this.openInPanel(c, { agent, sessionId, folder: s.cwd });
          return true;
        });
        if (!opened) { s.open = false; return; }
        if (!this.userPicked) this.setShowing(sessionId); // a chat the user picked stays the one that counts as shown
      } catch (e) {
        if (s) s.open = false;
        this.d.ui.notify('error', e instanceof Error ? e.message : String(e));
      } finally {
        this.restoring.delete(sessionId);
        await this.commit();
      }
    });
  }

  /** Quit: chats still working are cut off (attention flag); from now on captures save nothing. */
  async freeze(busyIds: string[]): Promise<void> {
    for (const id of busyIds) this.d.state.update(id, { attention: true });
    this.frozen = true;
    await this.d.state.save();
  }

  private setShowing(sessionId: string): void {
    this.showing = { sessionId };
    this.promoted = null;
    this.d.state.state.lastShown = sessionId;
  }

  /** 'refused': the chat is open elsewhere, or its agent cannot be opened (warned). Throws when the open fails. */
  async selectSession(sessionId: string): Promise<OpenOutcome> {
    const s = this.session(sessionId);
    let agent: AgentId;
    try { agent = openableAgent(s.agent, this.d.agentStatus); } catch (e) {
      this.d.ui.notify('warning', e instanceof Error ? e.message : String(e)); // no helper command: the helper would read it as Claude's
      return 'refused';
    }
    this.userPicked = true;
    this.showWhenArrives = null; this.promoted = null; // the user moved on: a panel report must not take the screen back
    const token = ++this.openSeq;
    this.opening = sessionId;
    this.emit('changed');
    return this.serial(EMBEDDED, async (): Promise<OpenOutcome> => {
      if (this.openSeq !== token) return 'refused'; // a later click replaced this one while it waited: opening it would only flash it
      const running = await this.d.index.running();
      // Not running anywhere (the usual case): skip the process listing.
      const hubPids = running.some((r) => r.sessionId === sessionId) ? await this.d.hubPids(running) : new Set<number>();
      const there = running.filter((r) => r.sessionId === sessionId && !hubPids.has(r.pid));
      if (there.some((r) => r.entrypoint === 'claude-vscode')) { this.d.ui.notify('warning', OPEN_ELSEWHERE); return 'refused'; }
      if (there.length) this.d.ui.notify('warning', RUNNING_ELSEWHERE);
      // Codex refuses a second writer itself (H5), so there is no dual-open warning afterwards: only these checks, before opening.
      const codex = agent === 'codex' ? await this.codexElsewhere(s, false) : null;
      if (codex === 'refuse') { this.d.ui.notify('warning', OPEN_ELSEWHERE); return 'refused'; }
      if (codex === 'warn') this.d.ui.notify('warning', RUNNING_ELSEWHERE);
      // An archived chat never opens as archived: opening it unarchives it.
      if (this.session(sessionId).archived) await this.setArchived(sessionId, false);
      this.stopping.delete(sessionId); // opened again: a new process whose end of work is news
      await this.rememberPanel();
      const opened = await this.inEmbedded((c) => this.openInPanel(c, { agent, sessionId, folder: s.cwd }));
      let shown = sessionId;
      if (opened?.held === true) {
        // A chat its panel left: the extension would not switch that panel back yet and opened a "held elsewhere" panel.
        await this.inEmbedded((c) => c.call('close', { agent, sessionId, folder: s.cwd }));
        this.d.ui.notify('info', 'That chat is still finishing its turn in its panel. Select it again when it is done.');
        // The chat the panel shows now: the end of the chain of chats it left (A→B→C, B kept alive by a draft: C).
        let now = this.left.get(sessionId);
        const seen = new Set<string>();
        while (now !== undefined && this.left.has(now) && !seen.has(now)) { seen.add(now); now = this.left.get(now); }
        const b = this.d.state.state.sessions.find((x) => x.sessionId === now);
        const bAgent = b && this.agentOf(b);
        if (!b || !bAgent) return 'refused';
        // Bring the panel that left it to the front: the hub never records a chat as shown without its panel in front.
        if (b.archived) await this.setArchived(b.sessionId, false);
        await this.inEmbedded((c) => this.openInPanel(c, { agent: bAgent, sessionId: b.sessionId, folder: b.cwd }));
        shown = b.sessionId;
      }
      await this.putOnScreen(shown);
      return shown === sessionId ? 'opened' : 'refused';
    }).finally(() => {
      if (this.openSeq === token) { this.opening = null; this.emit('changed'); }
    });
  }

  /**
   * Whether another process holds this Codex chat: 'refuse' (an editor's, or its writer lock is held and no process names it),
   * 'warn' (a terminal's, or an open turn written moments ago), else null. A chat in the editor's snapshot is the hub's own (H1).
   * Restore (`restoring`) never takes the H4 guess: the hub had the chat open.
   */
  private async codexElsewhere(s: HubSession, restoring: boolean): Promise<'refuse' | 'warn' | null> {
    const id = s.sessionId;
    if (this.codexLive.has(id)) return null;
    // A failed listing is no proof of a holder: Codex refuses a second writer itself.
    const holder = await this.d.codexHolder(id).catch(() => null);
    if (holder === 'editor') return 'refuse';
    if (holder === 'other') return restoring ? null : 'warn';
    // The hub's own app-server keeps the lock for a while after a Stop (F31): never probe a chat it has had.
    if (!this.codexSeen.has(id) && this.d.codexLock(id) === 'held') return 'refuse';
    if (restoring || s.open) return null;
    // A chat the hub had a moment ago may still be written by its own app-server: that is no one elsewhere.
    if (this.d.now() - (this.codexHad.get(id) ?? -Infinity) <= CODEX_RECENT_MS) return null;
    const m = await this.d.index.meta(id, s.cwd, s.agent) as CodexMeta | null;
    if (m?.lastTurn !== 'open') return null;
    const written = statSync(m.file, { throwIfNoEntry: false })?.mtimeMs;
    return written !== undefined && this.d.now() - written <= CODEX_RECENT_MS ? 'warn' : null;
  }

  /** Starts a chat in `folder` on `agent`, which must be startable. */
  newSession(folder: string, agent: AgentId = DEFAULT_AGENT): Promise<string> {
    if (typeof folder !== 'string' || !folder) return Promise.reject(new Error('Invalid folder'));
    try { startableAgent(agent, this.d.agentStatus); } catch (e) { return Promise.reject(e); }
    this.userPicked = true;
    this.showWhenArrives = null; this.promoted = null;
    // The row and the mark come with the click, not when the editor queue gets to it: the click may wait seconds.
    const p: PendingChat = { pendingId: randomUUID(), folder, agent, requestedAt: this.d.now() };
    this.pending.push(p);
    const token = ++this.openSeq;
    this.opening = p.pendingId;
    this.emit('changed');
    return this.serial(EMBEDDED, async () => {
      try {
        await this.rememberPanel(); // the chat on screen is about to leave it
        await this.inEmbedded((c) => c.call('new', { agent, folder, pendingId: p.pendingId })); // Claude's helper ignores the id
        p.placed = true;
        this.showing = { pendingId: p.pendingId };
        await this.showTerminalFor(undefined);
      } catch (e) {
        this.dropPending(p.pendingId);
        throw e;
      } finally {
        if (this.openSeq === token) this.opening = null; // a later click keeps its own mark
        this.emit('changed');
      }
      return p.pendingId;
    });
  }

  private unusedCodex(pendingId: string): PendingChat | undefined { return this.pending.find((p) => p.pendingId === pendingId && p.agent === 'codex'); }

  /** Shows a new Codex chat nothing was sent in yet again. 'refused': a later click replaced this one, or the row is gone. */
  showPending(pendingId: string): Promise<OpenOutcome> {
    if (!this.unusedCodex(pendingId)) return Promise.resolve('refused');
    this.userPicked = true;
    this.showWhenArrives = null; this.promoted = null;
    const token = ++this.openSeq;
    this.opening = pendingId;
    this.emit('changed');
    return this.serial(EMBEDDED, async (): Promise<OpenOutcome> => {
      if (this.openSeq !== token) return 'refused';
      await this.rememberPanel();
      const p = this.unusedCodex(pendingId);
      if (!p) return 'refused';
      const from = this.showing;
      this.showing = { pendingId }; // before the call: the chat may get its id meanwhile, and promote() then moves the screen to it
      try {
        await this.inEmbedded((c) => c.call('new', { agent: 'codex', folder: p.folder, pendingId }));
      } catch (e) {
        if (this.showing.pendingId === pendingId) this.showing = from; // the row stays: its tab is still open
        throw e;
      }
      await this.showTerminalFor(this.showing.sessionId);
      return 'opened';
    }).finally(() => {
      if (this.openSeq === token) this.opening = null;
      this.emit('changed');
    });
  }

  /** Closes a new Codex chat nothing was sent in yet: its tab, a draft typed in it and its row go. */
  closePending(pendingId: string): Promise<void> {
    return this.serial(EMBEDDED, async () => {
      if (!this.unusedCodex(pendingId)) return; // it got its id, or went, meanwhile
      this.stoppingNow.add(pendingId);
      this.emit('changed');
      try {
        await this.rememberPanel();
        await this.inEmbedded((c) => c.call('close', { agent: 'codex', pendingId }));
      } finally {
        this.stoppingNow.delete(pendingId);
        this.emit('changed');
      }
      this.dropPending(pendingId);
      if (this.showing.pendingId === pendingId) this.showing = {};
      await this.showTerminalFor(this.showing.sessionId);
      this.hideIfEmpty();
    });
  }

  /**
   * The hub's own `open` of a chat panel: a panel report about that chat while it runs belongs to this open, and so does
   * a new panel's first report, which comes once its page has booted (recentOpens).
   */
  private async openInPanel(c: HelperConn, args: CmdArgs): Promise<OpenResult | undefined> {
    const id = args.sessionId!;
    this.ownOpens.add(id);
    try {
      const opened = (await c.call('open', args)) as OpenResult | undefined;
      if (args.agent === 'codex') this.codexHad.set(id, this.d.now()); // its app-server may write it from now on
      return opened;
    } finally {
      this.ownOpens.delete(id);
      this.recentOpens.set(id, this.d.now());
    }
  }

  /** Puts a chat a panel already shows on screen, unless the screen moved away from `from` meanwhile. */
  private showHeld(id: string, from: Showing): Promise<void> {
    return this.serial(EMBEDDED, async () => {
      if (this.showing.sessionId !== from.sessionId || this.showing.pendingId !== from.pendingId) return;
      if (this.left.has(id)) return; // its panel has switched away from it since
      await this.rememberPanel();
      if (this.d.state.state.sessions.some((s) => s.sessionId === id && s.archived)) await this.setArchived(id, false);
      await this.putOnScreen(id);
      this.emit('changed');
    });
  }

  /** The screen shows `id`, whose panel is in front: its terminal with it, its attention seen. */
  private async putOnScreen(id: string): Promise<void> {
    this.setShowing(id);
    await this.showTerminalFor(id);
    this.d.state.update(id, { attention: false });
    await this.commit();
  }

  private holds(sessionId: string): boolean { return this.d.state.state.sessions.some((s) => s.sessionId === sessionId); }

  /**
   * A chat panel now shows `sessionId`; it showed `left` before (none: a new panel), which still runs when `leftAlive`.
   * A chat left running is marked left. When the panel on screen switched, the screen follows it. Reports can be lost.
   */
  async panelSession(sessionId: string, left: string | undefined, leftAlive: boolean): Promise<void> {
    // In a panel again: running, it is open again for the restore (saved at once, like the mark below).
    const back = this.left.delete(sessionId) && this.live.has(sessionId);
    if (back) this.d.state.update(sessionId, { open: true });
    const held = left !== undefined && this.holds(left);
    const marked = held && leftAlive;
    // Saved at once: nothing may capture before a quit, and restore must not reopen it.
    if (marked) { this.left.set(left, sessionId); this.d.state.update(left, { open: false }); }
    // A new panel's first report, for a chat the hub opened lately: that open put it on screen, not the user.
    const openedAt = this.recentOpens.get(sessionId);
    this.recentOpens.delete(sessionId); // its panel has reported: the next report is not that open's
    const own = this.ownOpens.has(sessionId) || (left === undefined && openedAt !== undefined && this.d.now() - openedAt < OPEN_REPORT_MS);
    // Decided before any wait: the hub's own open and the screen are as of this report.
    const from = own ? null : this.followPanel(sessionId, left, held);
    if (marked || back) await this.commit();
    if (from) await this.showHeld(sessionId, from);
  }

  /** The screen side of a panel report: the screen to move from when the panel switched to a held chat, else null. */
  private followPanel(sessionId: string, left: string | undefined, held: boolean): Showing | null {
    // The panel moved on from a chat still on its way to the screen: it switches from where that chat would have come.
    const arriving = left !== undefined && this.showWhenArrives?.sessionId === left ? this.showWhenArrives : null;
    if (arriving) this.showWhenArrives = null;
    const from = arriving?.from ?? this.showing;
    const switched = arriving !== null || (held ? from.sessionId === left
      : from.pendingId !== undefined || (left === undefined && from.sessionId === this.promoted && sessionId !== this.promoted));
    if (held || switched) this.detached.delete(sessionId); // the user opened it on purpose: capture may adopt it
    if (!switched) return null;
    const known = this.holds(sessionId);
    // The New session row on screen binds an unknown chat through capture, as any new chat does (showWhenArrives is the
    // fallback); never a held chat, nor one picked after the blank chat got an id (`left`, which the row would bind).
    if (from.pendingId && (known || left !== undefined)) this.dropPending(from.pendingId);
    if (known) return from;
    this.showWhenArrives = { sessionId, from, at: this.d.now() };
    return null;
  }

  /**
   * The chat picked in a chat's history is open in another panel: select it when the hub holds it. A Codex pick (Recent chats,
   * Branch in new chat; `folder` is where the helper knows the thread runs) is added first when the hub does not hold it (D47).
   */
  async openChat(sessionId: string, agent?: 'codex', folder?: string): Promise<void> {
    if (agent === undefined) { if (this.holds(sessionId)) await this.selectSession(sessionId); return; }
    if (!this.holds(sessionId)) {
      const meta = await this.d.index.meta(sessionId, folder ?? '', 'codex') as CodexMeta | null; // null: a branch whose rollout is not written yet
      const cwd = folder ?? meta?.cwd;
      if (!cwd || !/^[A-Za-z]:[\\/]/.test(cwd)) return this.d.ui.notify('info', 'That chat could not be opened: its folder is unknown.');
      if (meta && !codexOpenable({ ...meta, cwd })) return this.d.ui.notify('info', 'This Codex chat cannot be opened in the hub.');
      if (meta?.fullAccess && await this.d.ui.confirm('This chat runs with full access and no approvals. Open it anyway?', ['Open', 'Cancel']) !== 0) return;
      await this.attach([{ sessionId, cwd, agent }]);
    }
    await this.selectSession(sessionId);
  }

  /**
   * The editor window restarted its helper. After Reload editor, every chat that was running comes back (the shown one
   * last); after any other restart, the chat the user was looking at.
   */
  async reopenShowing(): Promise<void> {
    const reloaded = this.afterReload;
    this.afterReload = undefined;
    if (reloaded?.length) return this.reopenAll(lastOf(reloaded, this.showing.sessionId));
    const id = this.showing.sessionId;
    if (id && this.d.state.state.sessions.some((s) => s.sessionId === id && !s.archived)) await this.selectSession(id);
  }

  /**
   * Opens the terminal of the chat on screen, or of `sessionId` (selected first; a refused select opens nothing). With the
   * panel already showing that chat's terminal, hides the panel instead. Does nothing for a chat that does not run here.
   */
  async openTerminal(sessionId?: string): Promise<void> {
    if (sessionId !== undefined && sessionId !== this.showing.sessionId && await this.selectSession(sessionId) !== 'opened') return;
    return this.serial(EMBEDDED, async () => {
      const id = this.showing.sessionId; // resolved here: it can change while a switch waits in the queue
      const s = id && this.live.has(id) ? this.d.state.state.sessions.find((x) => x.sessionId === id) : undefined;
      if (!id || !s || !this.d.helpers.get()) return;
      if ((await this.terminals()).some((t) => t.sessionId === id) && await this.d.views.panelVisible() === true) {
        await this.term('showTerminal', { sessionId: id, visible: false });
        this.panelHidden.add(id);
        return;
      }
      await this.term('terminal', { sessionId: id, folder: await this.terminalFolder(s) });
      this.panelHidden.delete(id);
      this.d.views.focus(); // the terminal took DOM focus inside the page, which is not keyboard focus while the sidebar has it
    });
  }

  /** Whether the chat's terminal is running a command; false without a helper or an answer. */
  async terminalBusy(sessionId: string): Promise<boolean> {
    return (await this.terminals().catch((): TerminalInfo[] => [])).some((t) => t.sessionId === sessionId && t.busy);
  }

  /** The chat's worktree (as of now), or for a chat in a repository subfolder the same subfolder of it when it exists. */
  private async terminalFolder(s: HubSession): Promise<string> {
    const w = await this.worktreeOf(s);
    if (!w) return s.cwd;
    const sub = path.win32.resolve(w.wt, path.win32.relative(w.top, s.cwd));
    return statSync(sub, { throwIfNoEntry: false })?.isDirectory() ? sub : w.wt;
  }

  /** A terminal command on the current helper connection: never waits for one or reveals the editor. undefined without one. */
  private term(cmd: Command, args?: CmdArgs): Promise<unknown> {
    return Promise.resolve(this.d.helpers.get()?.call(cmd, args, TERMINAL_TIMEOUT_MS));
  }

  /** The chats that have a terminal. Throws when the helper fails or does not answer; [] without a connection. */
  private async terminals(): Promise<TerminalInfo[]> {
    return ((await this.term('terminals')) as TerminalInfo[] | undefined) ?? [];
  }

  /** Shows the terminal panel as the chat last had it (hidden when the user hid it; a new chat has none). Best effort. */
  private async showTerminalFor(id: string | undefined): Promise<void> {
    try { await this.term('showTerminal', { sessionId: id, visible: id !== undefined && !this.panelHidden.has(id) }); }
    catch (e) { console.warn('showTerminal failed:', e instanceof Error ? e.message : e); }
  }

  /** Before another chat takes the screen: whether the user had the panel showing for the one on it. */
  private async rememberPanel(): Promise<void> {
    if (!this.showing.sessionId) return;
    const visible = await this.d.views.panelVisible();
    // Read again: a /clear captured meanwhile carries the same chat to a new id, an archive may have taken it off screen.
    const id = this.showing.sessionId;
    if (id && visible !== null) { if (visible) this.panelHidden.delete(id); else this.panelHidden.add(id); }
  }

  /** Best effort, like showTerminalFor: a terminal that cannot be closed never holds back the stop or archive it belongs to. */
  private async endTerminal(sessionId: string): Promise<void> {
    try { await this.term('closeTerminal', { sessionId }); }
    catch (e) { console.warn('closeTerminal failed:', e instanceof Error ? e.message : e); }
    this.panelHidden.delete(sessionId);
  }

  /** The helper's snapshot of the Codex chats running in the editor, and the pending ids whose tab is open. */
  onAgentLive(threads: LiveThread[], openPending: string[]): void {
    this.codexLive = new Map(threads.map((t) => [t.id, t.status]));
    for (const t of threads) { this.codexSeen.add(t.id); this.codexHad.set(t.id, this.d.now()); }
    this.dropPlacedPending(openPending);
    this.refreshSoon();
  }

  /** Drops the placed Codex pending chats whose tab is not among `open`: before `new` answered there is no tab to be missing. */
  private dropPlacedPending(open: string[]): void {
    for (const p of this.pending.filter((p) => p.agent === 'codex' && p.placed && !open.includes(p.pendingId))) {
      this.dropPending(p.pendingId);
      if (this.showing.pendingId === p.pendingId) this.showing = {};
    }
  }

  /** A Codex chat got its id (the helper's chatStarted): bound to its pending chat, or a /clear of a saved chat, or adopted. */
  async onChatStarted(m: { sessionId: string; folder: string; pendingId?: string; replaces?: string; branchOf?: string }): Promise<void> {
    const { sessionId, folder, pendingId, replaces, branchOf } = m;
    if (this.detached.has(sessionId)) return;
    const pending = this.pending.find((p) => p.pendingId === pendingId && p.agent === 'codex');
    const old = this.d.state.state.sessions.find((x) => x.sessionId === replaces);
    if (pending) {
      this.d.state.addSession({ sessionId, cwd: pending.folder, origin: 'created', agent: 'codex' });
      this.pending = this.pending.filter((p) => p !== pending);
      this.promote(pending.pendingId, sessionId);
    } else if (old) {
      this.d.state.addSession({ sessionId, cwd: old.cwd, origin: 'created', agent: 'codex' });
      this.followClear(old.sessionId, sessionId);
    } else if (!this.holds(sessionId)) {
      this.d.state.addSession({ sessionId, cwd: folder, origin: 'created', agent: 'codex' }); // the helper reports hub panels only
    }
    await this.commit();
    // Branch in new chat: the tab that showed `branchOf` shows the branch now, and the screen follows it (if it showed that chat).
    if (branchOf !== undefined && this.holds(sessionId)) await this.showHeld(sessionId, { sessionId: branchOf });
  }

  /** The editor's helper went or was replaced: no Codex chat runs in it any more, and a new helper closes every Codex tab. */
  helperGone(): void {
    this.codexLive = new Map();
    this.dropPlacedPending([]);
    this.refreshSoon();
  }

  /** Codex turned failed: after it ran, a reload may bring it back (offered once per hub session); a start that failed cannot be helped. */
  onCodexFailed(status: AgentStatus): void {
    const why = status.error ?? 'no reason given';
    if (status.canReload && !this.reloadOffered) {
      this.reloadOffered = true;
      this.d.ui.notify('error', `Codex stopped working: ${why}. Reload the editor to start it again.`, [{ label: 'Reload Editor', run: async () => { await this.reloadEditor(); } }]);
    } else this.d.ui.notify('error', `Codex could not start: ${why}`);
  }

  /** The helper would not open a Codex chat: they open from the hub. */
  refusedOpen(): void {
    this.d.ui.notify('info', "Codex chats open from the hub's list, not from inside a chat.");
  }

  /** A chat panel opened without the hub asking for it (it has no project folder). */
  strayPanel(): void {
    this.d.ui.notify('info', "Start new chats from the hub's New session; this one has no project folder.");
  }

  async attach(ids: { sessionId: string; cwd: string; agent: AgentId }[]): Promise<void> {
    for (const { sessionId, cwd, agent } of ids) {
      if (!isUuid(sessionId) || typeof cwd !== 'string' || !cwd) throw new Error('Invalid session');
      startableAgent(agent, this.d.agentStatus);
      // Checked before any is added, so a refused batch adds none (addSession refuses it too).
      if (this.d.state.state.sessions.some((s) => s.sessionId === sessionId && s.agent !== agent)) throw new Error('This chat is already in the hub under another agent');
    }
    for (const { sessionId, cwd, agent } of ids) {
      this.detached.delete(sessionId);
      this.d.state.addSession({ sessionId, cwd, origin: 'attached', agent });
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

  /** Archives a chat, stopping it first when it runs in the hub (asks when busy). Never opens it. */
  async archive(sessionId: string): Promise<'archived' | 'cancelled'> {
    this.session(sessionId);
    // Stop and archive in one step of the editor queue: a reopen queued behind it (restore) then sees the chat archived.
    return this.serial(EMBEDDED, async () => {
      if (await this.stop(sessionId, ARCHIVE_ASK) === 'cancelled') return 'cancelled';
      await this.setArchived(sessionId, true);
      if (this.showing.sessionId === sessionId) { this.showing = {}; this.emit('changed'); }
      return 'archived';
    });
  }

  /** Archives this folder's chats that are neither archived nor running in the hub; returns how many. */
  archiveStopped(folder: string): Promise<number> {
    if (typeof folder !== 'string' || !folder) return Promise.reject(new Error('Invalid folder'));
    return this.serial(this.folderLock(folder), async () => {
      const key = folderKey(folder);
      const terms = await this.terminals().catch((): TerminalInfo[] => []);
      const busy = new Set(terms.filter((t) => t.busy).map((t) => t.sessionId)); // a running command is not cut off by a bulk archive
      const ids = this.d.state.state.sessions.filter((s) => folderKey(s.cwd) === key && !s.archived && !this.live.has(s.sessionId) && !this.restoring.has(s.sessionId) && !busy.has(s.sessionId)).map((s) => s.sessionId);
      for (const id of ids) this.d.state.update(id, { archived: true });
      if (this.showing.sessionId && ids.includes(this.showing.sessionId)) this.showing = {};
      if (ids.length) await this.commit();
      for (const id of ids) if (terms.some((t) => t.sessionId === id)) await this.endTerminal(id);
      return ids.length;
    });
  }

  /**
   * Stops a chat that runs in the hub editor by closing its panel (the chat stays in the list and can be opened again).
   * Its terminal ends with it, also when the chat itself no longer runs here.
   * 'none': it was not running here; 'cancelled': it (or its terminal) was busy and the user said no. ask: the question
   * for a busy chat or terminal (null: no question).
   */
  async close(sessionId: string, ask: StopAsk | null = STOP_ASK): Promise<'closed' | 'none' | 'cancelled'> {
    this.session(sessionId);
    return this.serial(EMBEDDED, () => this.stop(sessionId, ask));
  }

  /** close() inside the editor queue. */
  private async stop(sessionId: string, ask: StopAsk | null): Promise<'closed' | 'none' | 'cancelled'> {
    const s = this.session(sessionId);
    const running = await this.d.index.running();
    const hubPids = await this.d.hubPids(running);
    // Claude's registry lists only Claude chats: another agent's chat never matches an entry there, whatever its id.
    const mine = s.agent === 'claude' ? running.filter((r) => r.sessionId === sessionId && hubPids.has(r.pid)) : [];
    // A Codex chat runs when the helper's last snapshot lists it: never `left`, and never ended with endChat.
    const codex = s.agent === 'codex' && this.codexLive.has(sessionId);
    // A terminal the helper cannot report on is treated as absent: stopping goes ahead without it.
    const term = (await this.terminals().catch((): TerminalInfo[] => [])).find((t) => t.sessionId === sessionId);
    if (!mine.length && !codex && !term) return 'none';
    const chatBusy = mine.some((r) => r.status === 'busy') || (codex && this.codexLive.get(sessionId) === 'busy'), termBusy = term?.busy === true;
    // Closing the panel of a chat that is not left ends the left chats still in that panel.
    const leftBusy = mine.length > 0 && !this.left.has(sessionId) && this.leftIn(sessionId).some((id) => running.some((r) => r.sessionId === id && hubPids.has(r.pid) && r.status === 'busy'));
    if (ask && (chatBusy || termBusy || leftBusy)) {
      const base = chatBusy && termBusy ? ask.both : chatBusy ? ask.chat : termBusy ? ask.terminal : '';
      if (await this.d.ui.confirm([base, leftBusy && ask.alsoLeft].filter(Boolean).join(' '), ask.buttons) !== 0) return 'cancelled';
    }
    await this.rememberPanel(); // a panel the user closed with its x is hidden for the chat on screen, whichever chat stops
    if (mine.length || codex) await this.stopLive(sessionId, s.cwd, codex ? 'codex' : 'claude');
    if (term) await this.endTerminal(sessionId);
    // The editor showed this chat while it closed: put the terminal of the chat that is still on screen back.
    await this.showTerminalFor(this.showing.sessionId);
    return mine.length || codex ? 'closed' : 'none';
  }

  /** The left chats still in `sessionId`'s panel: A→B→C gives C's as [B, A]. */
  private leftIn(sessionId: string, seen: string[] = [sessionId]): string[] {
    for (const [id, to] of this.left) if (to === sessionId && !seen.includes(id)) { seen.push(id); this.leftIn(id, seen); }
    return seen.slice(1);
  }

  /** The part of stop() for a chat running in the hub editor: a left chat ends alone, else its panel closes. */
  private async stopLive(sessionId: string, folder: string, agent: AgentId): Promise<void> {
    this.stopping.add(sessionId);
    if (agent === 'codex') { this.codexSeen.add(sessionId); this.codexHad.set(sessionId, this.d.now()); }
    this.stoppingNow.add(sessionId);
    this.emit('changed'); // the row says "Stopping…" from here
    try {
      await this.inEmbedded(async (c) => {
        // Its panel stays with the chat it shows now. 'current': the panel switched back to it meanwhile.
        const r = agent === 'claude' && this.left.has(sessionId) ? await c.call('endChat', { sessionId }) : undefined;
        if (r === 'ended' || r === 'none') return;
        for (const id of this.leftIn(sessionId)) this.stopping.add(id); // they end with the panel: no news
        await c.call('close', { agent, sessionId, folder });
      });
    } catch (e) {
      this.stopping.delete(sessionId); // still running: its end of work stays news
      throw e;
    } finally {
      this.stoppingNow.delete(sessionId);
      this.emit('changed');
    }
    if (this.showing.sessionId === sessionId) this.showing = {};
    this.hideIfEmpty();
    this.refreshSoon(); // a killed chat may leave its registry file behind, so no watch event says it is gone
  }

  /** Nothing on screen: VS Code has put the next tab forward, so hide the editor and let the hub's "Select a session" panel show. */
  private hideIfEmpty(): void {
    if (!this.showing.sessionId && !this.showing.pendingId) { this.d.views.hide(); this.emit('changed'); }
  }

  /** confirmed: the user already said yes to detaching, so a busy chat is stopped without asking again. */
  async detach(sessionId: string, confirmed = false): Promise<void> {
    if (await this.close(sessionId, confirmed ? null : undefined) === 'cancelled') return; // a chat running here would otherwise stay alive, out of sight
    return this.serial(this.folderLock(this.session(sessionId).cwd), async () => {
      this.session(sessionId);
      this.detached.add(sessionId);
      this.d.state.remove(sessionId);
      await this.commit();
    });
  }

  async openInVsCode(sessionId: string): Promise<void> {
    const s = this.session(sessionId);
    if (!this.d.openFolder) throw new Error('VS Code was not found');
    await this.d.openFolder((await this.worktreeOf(s))?.wt ?? s.cwd);
  }

  /**
   * The worktree of the chat a link came from: the panel's session id when the patch sent one, else the chat on screen.
   * The worktree must belong to the repository of the link's folder: that, not the chat's stored folder, ties the two
   * together (a chat that ran /clear in a worktree is captured again with the worktree as its folder). An id the hub does
   * not hold gets no worktree, not the chat on screen's.
   * shortcut: a chat the hub has not captured yet (pending) gets none, upgrade if new chats enter worktrees before that.
   */
  private async linkWorktree(held: string, sessionId: string | undefined, link: WorktreeLink): Promise<Worktree | null> {
    const id = sessionId ?? this.showing.sessionId;
    const s = this.d.state.state.sessions.find((x) => x.sessionId === id);
    return s ? this.worktreeOf(s, held, link) : null;
  }

  /** The worktree a chat is in now, when it is still a worktree of the repository holding `folder` (default: the chat's). */
  private async worktreeOf(s: HubSession, folder = s.cwd, link?: WorktreeLink): Promise<Worktree | null> {
    const m = await this.d.index.meta(s.sessionId, s.cwd, s.agent);
    const wt = m && await readWorktree(m.file, { link: s.agent === 'claude' ? link : undefined });
    return wt ? checkWorktree(wt, folder) : null;
  }

  private async codexFileLink(s: HubSession, folder: string, raw: string, line?: number, isFile?: (p: string) => boolean): Promise<string> {
    const meta = await this.d.index.meta(s.sessionId, s.cwd, s.agent);
    const directories = meta ? await readCodexLinkDirectories(meta.file, raw, line) : [];
    const matches = new Map<string, string>();
    for (const directory of directories) {
      const w = worktreeForDirectory(directory, folder);
      if (!w) continue;
      for (const base of new Set([directory, w.wt])) {
        const candidate = path.win32.resolve(base, raw);
        const containing = worktreeContaining(candidate, folder);
        if (!containing || folderKey(containing.wt) !== folderKey(w.wt)) continue;
        try { matches.set(folderKey(candidate), fileLinkTarget(candidate, isFile)); } catch { /* missing file */ }
      }
    }
    if (matches.size !== 1) throw new Error('No unique file in the worktrees used by this Codex turn');
    return [...matches.values()][0];
  }

  /**
   * A file link clicked in a chat (via the helper): never throws, reports through ui.notify. file: the path the extension
   * resolved; link.raw: the link as sent, link.sessionId: the panel's chat (both absent from an older patch).
   * A drive-absolute link opens as written. A relative one, from a chat in a worktree, opens only a file in that worktree:
   * the extension resolved it against the chat's main folder, but Claude usually writes it from where it works. The
   * extension's resolution is kept when it already lies in the worktree (.claude/worktrees/<name>/… written from the main
   * folder). Anything else keeps the extension's resolution. The window is the worktree the file lies in, else the chat's folder.
   */
  async openFile(folder: string, file: string, line?: number, isFile?: (p: string) => boolean, link: { raw?: string; sessionId?: string } = {}): Promise<void> {
    const name = path.win32.basename(link.raw ?? file);
    const key = folderKey(folder);
    // The hub's own spelling of the folder: a message may only point at a folder one of its chats (pending included) is in.
    const held = this.d.state.state.sessions.find((s) => folderKey(s.cwd) === key)?.cwd ?? this.pending.find((p) => folderKey(p.folder) === key)?.folder;
    let target: string, vsFolder: string;
    try {
      if (held === undefined) throw new Error('no chat in this folder');
      const raw = link.raw; // the chat page sends C:/a/b
      const source = link.sessionId && this.d.state.state.sessions.find((s) => s.sessionId === link.sessionId);
      if (raw !== undefined && /^[A-Za-z]:[\\/]/.test(raw)) target = fileLinkTarget(raw, isFile);
      else if (raw === undefined || /^[\\/]|^[A-Za-z]:/.test(raw)) target = fileLinkTarget(file, isFile); // rooted or drive-relative: cloud paths the extension maps
      else if (source && source.agent === 'codex') target = await this.codexFileLink(source, held, raw, line, isFile);
      else {
        const w = await this.linkWorktree(held, link.sessionId, {
          raw, line,
          worktreeForBranch: (branch) => {
            // A shell-created worktree has no worktree-state record. Use its branch only for a broken relative link.
            try { fileLinkTarget(file, isFile); } catch { return worktreeOnBranch(held, branch); }
            return null;
          },
        });
        if (!w) target = fileLinkTarget(file, isFile);
        else {
          // From the worktree's top, or, for a chat in a repository subfolder, from the same subfolder of the worktree.
          const sub = path.win32.relative(w.top, held);
          const tries = [path.win32.resolve(w.wt, raw), path.win32.resolve(w.wt, sub, raw)];
          const open = (t: string) => { try { return fileLinkTarget(t, isFile); } catch { return null; } };
          // Else the extension's resolution, when it lies in this same worktree: a link written from the main folder (.claude/worktrees/<name>/…).
          let ok = tries.map(open).find((t) => t !== null) ?? null;
          const own = ok ? null : open(file);
          const ownWt = own && worktreeContaining(own, held);
          if (ownWt && folderKey(ownWt.wt) === folderKey(w.wt)) ok = own;
          // A folder link opens nothing, as the extension does for folders under the chat's main folder.
          if (!ok && tries.some((t) => statSync(t, { throwIfNoEntry: false })?.isDirectory())) return void console.log(`folder link ignored: ${raw}`);
          if (!ok) throw new Error(`not in the worktree ${w.wt}`);
          target = ok;
        }
      }
      vsFolder = worktreeContaining(target, held)?.wt ?? held;
    } catch (e) {
      console.warn(`open file refused (${folder}, ${file}):`, e instanceof Error ? e.message : e);
      this.d.ui.notify('error', `Couldn't open ${name}.`);
      return;
    }
    if (!this.d.openFile) { this.d.ui.notify('warning', 'Opening files needs VS Code. Install it, then restart MindStack Agent Hub.'); return; }
    try { await this.d.openFile(vsFolder, target, line); } catch (e) { this.d.ui.notify('error', e instanceof Error ? e.message : String(e)); }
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
    if (this.frozen) return;
    const now = this.d.now();
    // A Codex pending chat lives while its tab is open (onAgentLive drops it when the tab is gone), however long that takes.
    this.pending = this.pending.filter((p) => p.agent === 'codex' || now - p.requestedAt < PENDING_TTL_MS);
    if (this.showWhenArrives && now - this.showWhenArrives.at >= PENDING_TTL_MS) this.showWhenArrives = null; // a cancelled teleport
    for (const [id, at] of this.recentOpens) if (now - at >= OPEN_REPORT_MS) this.recentOpens.delete(id); // an open that only brought a panel forward
    const running = await this.d.index.running();
    const hubPids = await this.d.hubPids(running);
    const known = new Set(this.d.state.state.sessions.map((s) => s.sessionId));
    for (const id of this.detached) known.add(id);
    const matches = matchNewChats(this.pending, running, hubPids, known);
    const bound = new Set<string>();
    for (const m of matches) {
      // Claude's registry lists only Claude chats and matchNewChats offers it only Claude's pending ones (a /clear restart has no pending row).
      this.d.state.addSession({ sessionId: m.sessionId, cwd: m.cwd, origin: 'created', agent: 'claude' });
      known.add(m.sessionId);
      if (m.pendingId) { bound.add(m.pendingId); this.promote(m.pendingId, m.sessionId); }
      else if (!this.cleared(m.sessionId, running, hubPids) && this.showWhenArrives?.sessionId === m.sessionId) {
        const w = this.showWhenArrives;
        this.showWhenArrives = null;
        if (w.from.pendingId) this.dropPending(w.from.pendingId); // the New session row on screen did not bind it: it never will
        this.showHeld(m.sessionId, w.from).catch((e) => console.warn('show failed:', e instanceof Error ? e.message : e));
      }
    }
    // Claude transcripts bind only Claude's pending chats: another agent's waits for its own source, without a scan.
    const unbound = this.pending.filter((p) => boundByClaude(p) && !bound.has(p.pendingId) && now - p.requestedAt >= SCAN_GRACE_MS);
    if (unbound.length && now - this.lastScan >= SCAN_EVERY_MS) {
      this.lastScan = now;
      // Chats the registry puts outside the hub (normal VS Code) must never be adopted by the jsonl guess.
      for (const r of running) if (!hubPids.has(r.pid)) known.add(r.sessionId);
      const metas = await this.d.index.scanAll();
      for (const p of unbound) {
        const id = matchNewChatFromJsonl(p, metas, known);
        const cwd = id && metas.find((m) => m.sessionId === id)?.cwd;
        if (!id || !cwd) continue;
        this.d.state.addSession({ sessionId: id, cwd, origin: 'created', agent: 'claude' }); // a Claude transcript
        known.add(id);
        bound.add(p.pendingId);
        this.promote(p.pendingId, id);
      }
    }
    this.pending = this.pending.filter((p) => !bound.has(p.pendingId));
    this.chatOfPid = new Map(running.filter((r) => hubPids.has(r.pid)).map((r) => [r.pid, r.sessionId]));
    this.track(new Map<string, string>([...running.filter((r) => hubPids.has(r.pid)).map((r): [string, string] => [r.sessionId, r.status]), ...this.codexLive]));
    this.warnDualOpen(running, hubPids);
    await this.commit();
  }

  /**
   * A hub process that now runs `sessionId` but ran another chat last time did /clear: the chat's terminal follows it.
   * Returns whether it was a /clear.
   */
  private cleared(sessionId: string, running: RunningSession[], hubPids: Set<number>): boolean {
    const pid = running.find((r) => r.sessionId === sessionId && hubPids.has(r.pid))?.pid;
    const old = pid === undefined ? undefined : this.chatOfPid.get(pid);
    if (!old || old === sessionId) return false;
    this.followClear(old, sessionId);
    return true;
  }

  /**
   * `old` was cleared into `sessionId` (Claude: a process that now runs another chat; Codex: chatStarted replaces): the
   * screen and the chat's terminal follow it. Best effort; the helper part runs in the editor queue and the capture does not wait for it.
   */
  private followClear(old: string, sessionId: string): void {
    this.replaceLeft(old, sessionId); // the same process: still in its panel, and a chat the old id left is left by the new one
    if (this.showWhenArrives?.sessionId === sessionId) this.showWhenArrives = null; // its /clear report: it arrived here
    if (this.showing.sessionId === old) this.setShowing(sessionId);
    if (this.panelHidden.delete(old)) this.panelHidden.add(sessionId);
    void this.serial(EMBEDDED, async () => {
      // In the queue: a switch in progress owns the panel until it is done. Until the restart it shows the old terminal.
      const onScreen = this.showing.sessionId === sessionId;
      if (onScreen) await this.rememberPanel();
      await this.restartTerminalFor(old, sessionId, onScreen && !this.panelHidden.has(sessionId));
    }).catch(() => {});
  }

  /** Best effort, like showTerminalFor. */
  private async restartTerminalFor(from: string, sessionId: string, visible: boolean): Promise<void> {
    try { await this.term('restartTerminal', { from, sessionId, visible }); }
    catch (e) { console.warn('restartTerminal failed:', e instanceof Error ? e.message : e); }
  }

  /** Takes a capture's live chats: flags chats that stopped working unseen, and records open/working for the restore. */
  private track(next: Map<string, string>): void {
    for (const s of this.d.state.state.sessions) {
      const id = s.sessionId, was = this.live.get(id), now = next.get(id);
      const viewed = this.showing.sessionId === id && this.d.focused();
      if (was === 'busy' && now !== 'busy' && !viewed && !this.stopping.has(id) && !this.left.has(id)) s.attention = true;
      if (this.restoring.has(id)) continue;
      s.open = now !== undefined && !this.left.has(id); // a left chat ends in its panel: restore must not reopen it
      s.working = now === 'busy';
    }
    for (const id of this.stopping) if (!next.has(id)) this.stopping.delete(id);
    for (const [id, to] of this.left) if (!next.has(id)) this.replaceLeft(id, to); // a chat it left is still in that panel
    this.live = next;
  }

  /** `from` is no longer a left chat; the chats that left it count as having left `to`. */
  private replaceLeft(from: string, to: string): void {
    this.left.delete(from);
    for (const [k, v] of this.left) if (v === from) this.left.set(k, to);
  }

  private refreshSoon(): void { this.refresh().catch((e) => console.error('refresh failed:', e)); }

  private promote(pendingId: string, sessionId: string): void {
    if (this.showWhenArrives?.sessionId === sessionId) this.showWhenArrives = null; // bound to a New session row instead
    if (this.showing.pendingId !== pendingId) return;
    this.setShowing(sessionId);
    this.promoted = sessionId;
  }

  /** A New session row whose panel went on to another chat. */
  private dropPending(pendingId: string): void {
    this.pending = this.pending.filter((p) => p.pendingId !== pendingId);
    this.emit('changed');
  }

  private warnDualOpen(running: RunningSession[], hubPids: Set<number>): void {
    const inHub = new Set(running.filter((r) => hubPids.has(r.pid)).map((r) => r.sessionId));
    const inCode = new Set(running.filter((r) => r.entrypoint === 'claude-vscode' && !hubPids.has(r.pid)).map((r) => r.sessionId));
    const dual = new Set(this.d.state.state.sessions.map((s) => s.sessionId).filter((id) => inHub.has(id) && inCode.has(id)));
    for (const id of this.warnedDual) if (!dual.has(id)) this.warnedDual.delete(id);
    for (const id of dual) {
      if (this.warnedDual.has(id)) continue;
      this.warnedDual.add(id);
      this.d.ui.notify('warning', 'This chat is open both here and elsewhere. Close it in one of them to avoid conflicting edits.');
    }
  }

  async busySessions(): Promise<string[]> {
    // Every busy chat in the hub editor, listed or not: a detached or not yet adopted chat dies on Quit just the same.
    const running = await this.d.index.running();
    const hubPids = await this.d.hubPids(running);
    // A `claude` or `claude -p` run in a hub terminal is counted through that terminal (busyTerminals), not as a chat.
    const busy = (r: RunningSession) => r.status === 'busy' && isExtensionChat(r) && hubPids.has(r.pid);
    const codexBusy = [...this.codexLive].filter(([, status]) => status === 'busy').map(([id]) => id); // listed or not
    return [...new Set([...running.filter(busy).map((r) => r.sessionId), ...codexBusy])];
  }

  /** Terminals running a command; 0 without a helper connection. Throws when the helper fails or does not answer. */
  async busyTerminals(): Promise<number> {
    return (await this.terminals()).filter((t) => t.busy).length;
  }

  /** Reloads the editor page (the command palette's Reload Window is switched off). Queued behind any open in flight. */
  reloadEditor(): Promise<'reloaded' | 'cancelled'> {
    return this.serial(EMBEDDED, async () => {
      const n = (await this.busySessions()).length;
      const m = await this.busyTerminals().catch((e) => { console.warn('terminals failed:', e instanceof Error ? e.message : e); return 0; });
      if ((n || m) && await this.d.ui.confirm(`${stillRunning(n, m)}. Reloading the editor stops ${n + m === 1 ? 'it' : 'them'}.`, ['Reload', 'Cancel']) !== 0) return 'cancelled';
      // The reload kills the terminals anyway; closing them first keeps none behind for the reopened chats to find.
      await this.term('closeAllTerminals').catch((e) => console.warn('closeAllTerminals failed:', e instanceof Error ? e.message : e));
      this.panelHidden.clear();
      for (const id of this.live.keys()) this.stopping.add(id);
      this.afterReload = [...this.live.keys()].filter((id) => !this.left.has(id) && this.holds(id));
      this.d.views.reload();
      this.refreshSoon();
      return 'reloaded';
    });
  }

  /** Closes the editors opened beside the chats (see the helper's closeFiles). No helper connection: nothing is open.
   *  The default timeout, not term()'s: the helper queues it behind a chat that is still opening. */
  closeFiles(): Promise<unknown> { return Promise.resolve(this.d.helpers.get()?.call('closeFiles')); }

  /** The saved chat's agent when the hub can open it, else null (unknown, missing or failed). */
  private agentOf(s: HubSession): AgentId | null {
    try { return openableAgent(s.agent, this.d.agentStatus); } catch { return null; }
  }

  private session(sessionId: string) {
    if (!isUuid(sessionId)) throw new Error('Invalid session id');
    const s = this.d.state.state.sessions.find((x) => x.sessionId === sessionId);
    if (!s) throw new Error('Unknown session');
    return s;
  }

  private async embedded() {
    this.d.views.show();
    // The editor boots in the background from the start; a click before it waits here (the row and the panel show progress).
    const conn = await this.d.helpers.waitFor(this.d.embeddedHelperTimeoutMs);
    if (!conn) throw new Error('The editor helper did not connect');
    return conn;
  }

  /** Runs fn in the editor view, then reveals it (also on failure, so the pane never stays blank). */
  private async inEmbedded<T>(fn: (c: HelperConn) => Promise<T>): Promise<T> {
    try { return await fn(await this.embedded()); } finally { this.d.views.reveal(); }
  }

  private folderLock(folder: string): string { return 'f:' + folderKey(folder); }

  private async commit(): Promise<void> {
    // Quitting: freeze() saved the last state worth keeping; a write still in flight would record the dying editor.
    if (!this.frozen) await this.d.state.save();
    this.emit('changed');
  }

  // Flows sharing a key never overlap: the one editor window (EMBEDDED, last click wins) or one folder's archive/detach.
  private serial<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const run = (this.chains.get(key) ?? Promise.resolve()).then(fn);
    const tail = run.catch(() => undefined);
    this.chains.set(key, tail);
    void tail.then(() => { if (this.chains.get(key) === tail) this.chains.delete(key); });
    return run;
  }
}
