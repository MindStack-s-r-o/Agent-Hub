import fs from 'node:fs/promises';
import path from 'node:path';
import Store, { type Options } from 'electron-store';
import pkg from '../../package.json' with { type: 'json' };
import type { HubSession, HubState } from '../shared/types.js';

/**
 * electron-store records the app version in state.json and runs the steps keyed above the recorded one. Adding an optional
 * field needs no migration. Any other change: add a step keyed by the version that releases it, and bump package.json's
 * version in the same PR (a step keyed above the running version never runs; a test checks this). A step can run again on
 * a file it already migrated (a save that cannot re-read the file drops the recorded version), so it must leave migrated
 * data as it is.
 */
export const APP_VERSION: string = pkg.version; // what app.getVersion() returns, also in tests (no Electron there)
export const MIGRATIONS: NonNullable<Options<HubState>['migrations']> = {
  // Sessions record the agent they run on; every one saved before that is a Claude chat, archived ones included.
  '0.1.11': (store) => {
    const st = store as unknown as { get(k: string): unknown; set(k: string, v: unknown): void }; // the file as it is, not yet a HubState
    const sessions = st.get('sessions');
    if (!Array.isArray(sessions)) return;
    st.set('sessions', sessions.map((s: unknown) => (typeof s === 'object' && s !== null && !('agent' in s) ? { ...s, agent: 'claude' } : s)));
  },
};

const defaults = (): HubState => ({ port: null, sessions: [], prefs: {} });

// Throws on anything that is not a well-formed state, so load() treats it like corrupt JSON. A session's `agent` is not
// checked: one this version does not know is kept as saved (a newer hub's), never rewritten to Claude.
function parseState(text: string): void {
  const j = JSON.parse(text);
  const obj = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const ok = obj(j)
    && (j.sessions === undefined || Array.isArray(j.sessions))
    && (j.prefs === undefined || obj(j.prefs))
    && (j.port == null || typeof j.port === 'number');
  if (!ok) throw new Error('bad state shape');
}

export class StateStore {
  private constructor(private store: Store<HubState>, private _state: HubState) {}

  /** `opts` is for tests; the app always runs APP_VERSION and MIGRATIONS. */
  static async load(file: string, opts = { version: APP_VERSION, migrations: MIGRATIONS }): Promise<StateStore> {
    // Checked before electron-store opens the file: it stamps and migrates a file as it opens it, and reads a non-object as {}.
    let text: string | null = null;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
    if (text !== null) {
      try {
        parseState(text);
      } catch {
        // Corrupt: keep it for inspection and start fresh.
        for (let n = 1; ; n++) {
          const bad = `${file}.bad-${n}`;
          try { await fs.access(bad); } catch { await fs.rename(file, bad); break; }
        }
      }
    }
    // A failed migration throws (the file is left as it was) rather than starting fresh: it is a bug of this app, not a bad file.
    const store = new Store<HubState>({
      cwd: path.dirname(file), name: path.basename(file, '.json'), projectVersion: opts.version, migrations: opts.migrations,
    });
    return new StateStore(store, { ...defaults(), ...store.store });
  }

  get state(): HubState { return this._state; }

  /** An id already saved is kept as it is; saved under another agent it is refused (two agents' chats never merge). */
  addSession(s: Omit<HubSession, 'addedAt' | 'archived'>): HubSession {
    const existing = this._state.sessions.find((x) => x.sessionId === s.sessionId);
    if (existing && existing.agent !== s.agent) throw new Error(`This chat is already in the hub under another agent (${String(existing.agent)})`);
    if (existing) return existing;
    const added: HubSession = { ...s, addedAt: new Date().toISOString(), archived: false };
    this._state.sessions.push(added);
    return added;
  }

  update(sessionId: string, patch: Partial<HubSession>): void {
    const s = this._state.sessions.find((x) => x.sessionId === sessionId);
    if (s) Object.assign(s, patch);
  }

  remove(sessionId: string): void {
    this._state.sessions = this._state.sessions.filter((x) => x.sessionId !== sessionId);
  }

  setPort(p: number): void { this._state.port = p; }

  setPref<K extends keyof HubState['prefs']>(k: K, v: HubState['prefs'][K]): void { this._state.prefs[k] = v; }

  // async: a failed write (sync, atomic) must reject, not throw past callers' .catch().
  async save(): Promise<void> { this.store.store = this._state; }
}
