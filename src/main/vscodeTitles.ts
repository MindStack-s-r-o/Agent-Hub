import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

// VS Code's Agents window keeps its chat titles in its own database, not in the Claude transcript.
const QUERY = `select json_extract(provider_data,'$.sdkSessionId') id, json_extract(metadata,'$.data.summary') title
  from chats_v2 where id is not null`;

const mtime = (p: string) => fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs;

/**
 * A reader of `sessionId -> title` from VS Code's agent-host.db (VS Code-internal, undocumented). It re-reads only when the
 * database or its WAL changed; a failed read (busy, missing table, not a database) keeps the last good titles.
 */
export function vscodeTitleReader(dbPath: string, open = (p: string) => new DatabaseSync(p, { readOnly: true })): () => Map<string, string> {
  let key = '';
  let titles = new Map<string, string>();
  return () => {
    try {
      const db = mtime(dbPath);
      if (db === undefined) return titles;
      const now = `${db}|${mtime(dbPath + '-wal') ?? 0}`;
      if (now === key) return titles;
      const conn = open(dbPath);
      try {
        const next = new Map<string, string>();
        for (const r of conn.prepare(QUERY).all()) if (typeof r.id === 'string' && typeof r.title === 'string' && r.title) next.set(r.id, r.title);
        titles = next;
        key = now;
      } finally { conn.close(); }
    } catch { /* keep the last good titles; the next call tries again */ }
    return titles;
  };
}
