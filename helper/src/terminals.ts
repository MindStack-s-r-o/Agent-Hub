// No `vscode` import here so vitest can load it; extension.ts wires the real window API.
import type { TerminalInfo } from '../../src/shared/types.js';

/** A terminal without shell integration this long after creation is assumed busy (we cannot tell). */
export const NO_INTEGRATION_MS = 5000;

export interface TermLike { show(preserveFocus?: boolean): void; dispose(): void }

export interface TerminalDeps<T extends TermLike> {
  create(o: { cwd: string; name: string }): T;
  /** vscode.window.terminals */
  all(): readonly T[];
  /** executeCommand('workbench.action.closePanel') */
  closePanel(): Promise<void>;
  now(): number;
  log(msg: string): void;
}

interface Entry { t: TermLike; folder: string; createdAt: number; integrated: boolean; running: number; logged: boolean }

export function createTerminals<T extends TermLike>(d: TerminalDeps<T>) {
  const entries = new Map<string, Entry & { t: T }>();
  /** The chat whose terminal the panel is showing. */
  let shown: string | undefined;
  /** Terminals this registry disposed after dropping their entry: their close is expected. */
  const ours = new WeakSet<T>();

  const sessionOf = (t: T) => [...entries].find(([, e]) => e.t === t)?.[0];
  const entryOf = (t: T) => { const s = sessionOf(t); return s === undefined ? undefined : entries.get(s); };

  function add(sessionId: string, folder: string): T {
    const t = d.create({ cwd: folder, name: 'Terminal' });
    entries.set(sessionId, { t, folder, createdAt: d.now(), integrated: false, running: 0, logged: false });
    return t;
  }
  /** Never a second terminal for a chat: a second one would be untracked. */
  const termFor = (sessionId: string, folder: string) => entries.get(sessionId)?.t ?? add(sessionId, folder);
  /** A dispose of ours whose close must not touch the panel. */
  const disposeOurs = (t: T) => { ours.add(t); t.dispose(); };
  async function hidePanel(): Promise<void> {
    shown = undefined;
    await d.closePanel();
  }

  return {
    open(sessionId: string, folder: string): void {
      termFor(sessionId, folder).show(false);
      shown = sessionId;
    },
    async show(sessionId: string | undefined, visible: boolean): Promise<void> {
      const e = sessionId === undefined ? undefined : entries.get(sessionId);
      if (e && visible) {
        shown = sessionId;
        e.t.show(true);
        return;
      }
      await hidePanel();
    },
    close(sessionId: string): void { entries.get(sessionId)?.t.dispose(); },
    closeAll(): void { for (const t of d.all()) disposeOurs(t); },
    /** The chat got a new session id: its terminal moves there, in the same folder; the panel stays open when it shows. */
    async restart(from: string, to: string, visible: boolean): Promise<void> {
      const old = entries.get(from);
      if (!old || from === to) return; // the hub never sends from === to; without the check it would dispose the chat's terminal
      // The new id may already have one: Ctrl+` can run between the hub's /clear capture and this restart.
      const t = termFor(to, old.folder);
      entries.delete(from); // before dispose: closed(old) must find no entry
      disposeOurs(old.t);
      if (visible) {
        shown = to;
        t.show(true);
      } else if (shown === from) {
        await hidePanel(); // VS Code would fall back to a neighbour, maybe another chat's
      }
    },
    list(): TerminalInfo[] {
      return [...entries].map(([sessionId, e]) => {
        const silent = !e.integrated && d.now() - e.createdAt >= NO_INTEGRATION_MS;
        if (silent && !e.logged) {
          e.logged = true;
          d.log('terminal of ' + sessionId + ' has no shell integration; treating it as busy');
        }
        return { sessionId, busy: e.running > 0 || silent };
      });
    },
    async closed(t: T): Promise<void> {
      const s = sessionOf(t);
      if (s === undefined) {
        // Another extension's terminal (Claude's auto-mode setup, say): VS Code now activates a neighbour, which
        // can be another chat's only when one exists besides the shown chat's.
        if (!ours.has(t) && [...entries.keys()].some((id) => id !== shown)) await hidePanel();
        return;
      }
      entries.delete(s);
      if (shown === s) await hidePanel();
    },
    integrated(t: T): void { const e = entryOf(t); if (e) e.integrated = true; },
    started(t: T): void { const e = entryOf(t); if (e) e.running++; },
    ended(t: T): void { const e = entryOf(t); if (e) e.running = Math.max(0, e.running - 1); },
  };
}
