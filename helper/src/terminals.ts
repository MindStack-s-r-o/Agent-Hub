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

  return {
    open(sessionId: string, folder: string): void {
      (entries.get(sessionId)?.t ?? add(sessionId, folder)).show(false);
      shown = sessionId;
    },
    async show(sessionId: string | undefined, visible: boolean): Promise<void> {
      const e = sessionId === undefined ? undefined : entries.get(sessionId);
      if (e && visible) {
        shown = sessionId;
        e.t.show(true);
        return;
      }
      shown = undefined;
      await d.closePanel();
    },
    close(sessionId: string): void { entries.get(sessionId)?.t.dispose(); },
    closeAll(): void { for (const t of d.all()) { ours.add(t); t.dispose(); } },
    /** The chat got a new session id: its terminal moves there, in the same folder, without closing the panel. */
    async restart(from: string, to: string, visible: boolean): Promise<void> {
      const old = entries.get(from);
      if (!old || from === to) return;
      // The new id may already have one: Ctrl+` can run between the hub's /clear capture and this restart.
      const t = entries.get(to)?.t ?? add(to, old.folder);
      entries.delete(from); // before dispose: closed(old) must find no entry and leave the panel alone
      ours.add(old.t);
      old.t.dispose();
      if (visible) {
        shown = to;
        t.show(true);
      } else if (shown === from) {
        // Its terminal was on show and the new one must not be: VS Code would fall back to a neighbour, maybe another chat's.
        shown = undefined;
        await d.closePanel();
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
        if (!ours.has(t) && [...entries.keys()].some((id) => id !== shown)) { shown = undefined; await d.closePanel(); }
        return;
      }
      entries.delete(s);
      if (shown === s) {
        shown = undefined;
        await d.closePanel();
      }
    },
    integrated(t: T): void { const e = entryOf(t); if (e) e.integrated = true; },
    started(t: T): void { const e = entryOf(t); if (e) e.running++; },
    ended(t: T): void { const e = entryOf(t); if (e) e.running = Math.max(0, e.running - 1); },
  };
}
