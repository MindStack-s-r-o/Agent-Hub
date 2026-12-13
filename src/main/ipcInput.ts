import fs from 'node:fs';
import path from 'node:path';
import { folderKey } from '../shared/paths.js';
import { isUuid } from '../shared/protocol.js';
import type { SessionMeta } from '../shared/types.js';

/**
 * A file a chat's link asks VS Code to open: an existing file on a drive path. No other ':' (an alternate data stream would
 * be misread as `-g`'s `:line`), no UNC (the existence check would reach the network), no .code-workspace (VS Code opens
 * it as a workspace, not as text).
 */
export function fileLinkTarget(file: unknown, isFile = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.isFile() === true): string {
  const f = typeof file === 'string' ? path.win32.normalize(file) : '';
  if (!/^[A-Za-z]:\\[^:]*$/.test(f) || /\.code-workspace$/i.test(f) || !isFile(f)) throw new Error('Refused path');
  return f;
}

/** A folder for a new session: a drive path the user could have picked (a known workspace or the last Browse result). */
export function allowedFolder(folder: unknown, workspaces: { cwd: string }[], browsed: string | null): string {
  if (typeof folder !== 'string' || !/^[a-zA-Z]:[\\/]/.test(folder)) throw new Error('Invalid folder');
  const f = path.win32.normalize(folder);
  const key = folderKey(f);
  if (!(browsed !== null && folderKey(browsed) === key) && !workspaces.some((w) => folderKey(w.cwd) === key)) throw new Error('Unknown folder');
  return f;
}

/** Session files the user can attach, of every agent the hub reads: not already in the hub, with a known folder, and not an SDK-driven run. */
export function attachCandidates(metas: SessionMeta[], mine: Set<string>): SessionMeta[] {
  return metas.filter((m) => m.cwd && !mine.has(m.sessionId) && m.entrypoint !== 'sdk-cli');
}

/** Ids from the renderer mapped to the cwd and agent found in the session files; the renderer's own are never trusted. */
export function resolveAttach(ids: unknown, candidates: SessionMeta[]): { sessionId: string; cwd: string; agent: SessionMeta['agent'] }[] {
  if (!Array.isArray(ids)) throw new Error('Invalid sessions');
  return ids.map((i) => {
    const id: unknown = i?.sessionId;
    const m = isUuid(id) ? candidates.find((c) => c.sessionId === id) : undefined;
    if (!m?.cwd) throw new Error('Unknown session');
    return { sessionId: m.sessionId, cwd: m.cwd, agent: m.agent };
  });
}
