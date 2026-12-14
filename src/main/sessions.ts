import { folderKey } from '../shared/paths.js';
import type { SavedAgent } from '../shared/agents.js';
import type { SessionMeta } from '../shared/types.js';
import type { CodexIndex } from './codexIndex.js';
import type { SessionIndex } from './sessionIndex.js';

/**
 * One view over every agent's chat files, for what main and the hub ask whichever agent a chat belongs to. Scanning for a
 * new Claude chat (`scanAll`) and the registry of running processes (`running`) are Claude's only; Attach reads each index itself.
 */
export function createSessions(claude: SessionIndex, codex: CodexIndex) {
  // An unreadable Codex home (or one whose path cannot be built) must never break what Claude answers: it counts as empty.
  const codexOr = <T>(fallback: T, read: () => T | Promise<T>): Promise<T> =>
    Promise.resolve().then(read).catch((e) => { console.error('codex chats could not be read:', e instanceof Error ? e.message : e); return fallback; });
  return {
    /** The chat's meta from its own agent's files; null for an agent this version does not know. */
    meta(id: string, cwd: string, agent: SavedAgent): Promise<SessionMeta | null> {
      if (agent === 'claude') return claude.meta(id, cwd);
      if (agent === 'codex') return codexOr(null, () => codex.meta(id, cwd));
      return Promise.resolve(null);
    },
    /** Folders with chats of either agent, newest first: one row per folder, the first spelling seen, the newest activity. */
    async recentWorkspaces(): Promise<{ cwd: string; lastActivity: number }[]> {
      const byKey = new Map<string, { cwd: string; lastActivity: number }>();
      for (const w of [...await claude.recentWorkspaces(), ...await codexOr([], () => codex.recentWorkspaces())]) {
        const had = byKey.get(folderKey(w.cwd));
        if (!had) byKey.set(folderKey(w.cwd), { ...w });
        else if (w.lastActivity > had.lastActivity) had.lastActivity = w.lastActivity;
      }
      return [...byKey.values()].sort((a, b) => b.lastActivity - a.lastActivity);
    },
    watch(onChange: () => void): () => void {
      const stopClaude = claude.watch(onChange);
      let stopCodex = () => {};
      try { stopCodex = codex.watch(onChange); } catch (e) { console.error('codex chats could not be watched:', e instanceof Error ? e.message : e); }
      return () => { stopClaude(); stopCodex(); };
    },
    running: (): ReturnType<SessionIndex['running']> => claude.running(),
    scanAll: (): ReturnType<SessionIndex['scanAll']> => claude.scanAll(),
  };
}

export type Sessions = ReturnType<typeof createSessions>;
