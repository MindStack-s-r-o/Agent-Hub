import fs from 'node:fs/promises';
import type { HubSession, HubState } from '../shared/types.js';
import { writeFileAtomic } from './atomicWrite.js';

const defaults = (): HubState => ({ port: null, sessions: [], prefs: {} });

// Throws on anything that is not a well-formed state, so load() treats it like corrupt JSON.
function parseState(text: string): HubState {
  const j = JSON.parse(text);
  const obj = (v: unknown) => typeof v === 'object' && v !== null && !Array.isArray(v);
  const ok = obj(j)
    && (j.sessions === undefined || Array.isArray(j.sessions))
    && (j.prefs === undefined || obj(j.prefs))
    && (j.port == null || typeof j.port === 'number');
  if (!ok) throw new Error('bad state shape');
  return { ...defaults(), ...j };
}

export class StateStore {
  private constructor(private file: string, private _state: HubState) {}

  static async load(file: string): Promise<StateStore> {
    let text: string;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new StateStore(file, defaults());
      throw e;
    }
    try {
      return new StateStore(file, parseState(text));
    } catch {
      // Corrupt: keep it for inspection and start fresh.
      for (let n = 1; ; n++) {
        const bad = `${file}.bad-${n}`;
        try { await fs.access(bad); } catch { await fs.rename(file, bad); break; }
      }
      return new StateStore(file, defaults());
    }
  }

  get state(): HubState { return this._state; }

  addSession(s: Omit<HubSession, 'addedAt' | 'archived' | 'openIn'>): HubSession {
    const existing = this._state.sessions.find((x) => x.sessionId === s.sessionId);
    if (existing) return existing;
    const added: HubSession = { ...s, addedAt: new Date().toISOString(), archived: false, openIn: null };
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

  save(): Promise<void> { return writeFileAtomic(this.file, JSON.stringify(this._state, null, 2)); }
}
