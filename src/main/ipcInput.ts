import path from 'node:path';
import { folderKey } from '../shared/paths.js';
import { isUuid } from '../shared/protocol.js';
import type { SessionMeta } from '../shared/types.js';

/** A folder for a new session: a drive path the user could have picked (a known workspace or the last Browse result). */
export function allowedFolder(folder: unknown, workspaces: { cwd: string }[], browsed: string | null): string {
  if (typeof folder !== 'string' || !/^[a-zA-Z]:[\\/]/.test(folder)) throw new Error('Invalid folder');
  const f = path.win32.normalize(folder);
  const key = folderKey(f);
  if (!(browsed !== null && folderKey(browsed) === key) && !workspaces.some((w) => folderKey(w.cwd) === key)) throw new Error('Unknown folder');
  return f;
}

/** Session files the user can attach: not already in the hub, with a known folder, and not an SDK-driven run. */
export function attachCandidates(metas: SessionMeta[], mine: Set<string>): SessionMeta[] {
  return metas.filter((m) => m.cwd && !mine.has(m.sessionId) && m.entrypoint !== 'sdk-cli');
}

/** Ids from the renderer mapped to the cwd found in the session files; the renderer's own cwd is never trusted. */
export function resolveAttach(ids: unknown, candidates: SessionMeta[]): { sessionId: string; cwd: string }[] {
  if (!Array.isArray(ids)) throw new Error('Invalid sessions');
  return ids.map((i) => {
    const id: unknown = i?.sessionId;
    const m = isUuid(id) ? candidates.find((c) => c.sessionId === id) : undefined;
    if (!m?.cwd) throw new Error('Unknown session');
    return { sessionId: m.sessionId, cwd: m.cwd };
  });
}
