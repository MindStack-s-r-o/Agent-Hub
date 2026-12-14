import fs from 'node:fs';
import path from 'node:path';
import { folderKey } from '../shared/paths.js';
import { readCodexMeta, ROLLOUT_FILE, type CodexMeta } from './codexRollout.js';

const isMissing = (e: unknown) => (e as NodeJS.ErrnoException | null)?.code === 'ENOENT';

/**
 * Read-only index over a Codex home: `sessions\YYYY\MM\DD\rollout-*.jsonl[.zst]` and the names in `session_index.jsonl`.
 * `archived_sessions\` (threads Codex archived) is read only by `meta`, for a chat already in the hub, and never listed.
 *
 * It only lists, stats and reads. It never creates anything in the home, never takes or probes a lock, and never opens
 * the state databases (`state_5.sqlite`: opening a WAL database can create its -shm) or `auth.json`.
 */
export class CodexIndex {
  private files = new Map<string, string>(); // sessionId -> file
  private cache = new Map<string, { mtimeMs: number; size: number; meta: CodexMeta }>(); // file -> its last read
  private resolved?: string;
  /** How many rollouts the last scanAll could not read (corrupt, or a .zst over the cap): the picker says some are missing. */
  lastUnreadable = 0;

  /** `home` may be a function: the clean environment it comes from is built on first use, not at startup. */
  constructor(private home: string | (() => string)) {}

  /** The Codex home, resolved once: the lock probe reads from the same folder. */
  dir(): string {
    return (this.resolved ??= typeof this.home === 'string' ? this.home : this.home());
  }

  /** Every rollout under `sub`, at any depth: the date folders only group the files, they are never read as a date. */
  private async rollouts(sub: string): Promise<string[]> {
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(path.join(this.dir(), sub), { recursive: true, withFileTypes: true });
    } catch (e) {
      if (isMissing(e)) return []; // no Codex home, or no chat yet: nothing to list, not a failure
      throw e;
    }
    return entries.filter((d) => d.isFile() && ROLLOUT_FILE.test(d.name)).map((d) => path.join(d.parentPath, d.name));
  }

  /** The thread names set in Codex, newest entry per id: a rename, or the title the extension generates for a chat. */
  private async names(): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    let text: string;
    try {
      text = await fs.promises.readFile(path.join(this.dir(), 'session_index.jsonl'), 'utf8');
    } catch {
      return out;
    }
    for (const line of text.split('\n')) {
      try {
        const r = JSON.parse(line);
        if (typeof r?.id !== 'string') continue;
        const name = typeof r.thread_name === 'string' ? r.thread_name.trim() : '';
        if (name) out.set(r.id.toLowerCase(), name);
        else out.delete(r.id.toLowerCase());
      } catch { /* partial or garbage line */ }
    }
    return out;
  }

  /** The file's meta, read again only when its size or mtime changed. */
  private async read(file: string): Promise<CodexMeta | null> {
    const st = await fs.promises.stat(file).catch(() => null);
    if (!st) return null;
    const hit = this.cache.get(file);
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.meta;
    const meta = await readCodexMeta(file);
    if (meta) this.cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, meta });
    else this.cache.delete(file);
    return meta;
  }

  private named(meta: CodexMeta, names: Map<string, string>): CodexMeta {
    return { ...meta, title: names.get(meta.sessionId) ?? meta.prompt };
  }

  /**
   * Every chat in `sessions\`, newest first, archived ones not included. A missing home lists nothing; a home that cannot
   * be read throws, so the caller can say which agent's chats are missing.
   */
  async scanAll(): Promise<CodexMeta[]> {
    const [files, names] = await Promise.all([this.rollouts('sessions'), this.names()]);
    const byId = new Map<string, CodexMeta>();
    const read = await Promise.all(files.map((f) => this.read(f)));
    this.lastUnreadable = read.filter((m) => !m).length;
    for (const m of read) {
      if (!m) continue;
      // A rollout caught mid-compression exists twice: the plain file is the one Codex still writes.
      const had = byId.get(m.sessionId);
      if (!had || had.file.endsWith('.zst')) byId.set(m.sessionId, m);
    }
    const live = new Set(files);
    for (const f of this.cache.keys()) if (!live.has(f)) this.cache.delete(f); // gone, moved or archived: read again if asked
    const metas = [...byId.values()].map((m) => this.named(m, names));
    for (const m of metas) this.files.set(m.sessionId, m.file);
    return metas.sort((a, b) => b.lastActivity - a.lastActivity);
  }

  /** One chat by id, also an archived one (a chat in the hub that Codex archived still has a title and a folder). */
  async meta(sessionId: string, _cwdHint?: string): Promise<CodexMeta | null> {
    const id = sessionId.toLowerCase();
    const names = await this.names();
    const cached = this.files.get(id);
    if (cached) {
      const m = await this.read(cached);
      if (m?.sessionId === id) return this.named(m, names);
      this.files.delete(id);
    }
    const found = async (sub: string) => (await this.rollouts(sub).catch(() => [])).filter((f) => ROLLOUT_FILE.exec(path.basename(f))?.[1]?.toLowerCase() === id);
    for (const file of [...await found('sessions'), ...await found('archived_sessions')].sort((a, b) => Number(a.endsWith('.zst')) - Number(b.endsWith('.zst')))) {
      const m = await this.read(file);
      if (!m) continue;
      this.files.set(id, file);
      return this.named(m, names);
    }
    return null;
  }

  async recentWorkspaces(): Promise<{ cwd: string; lastActivity: number }[]> {
    const seen = new Set<string>();
    const out: { cwd: string; lastActivity: number }[] = [];
    for (const m of await this.scanAll()) {
      if (!m.cwd || seen.has(folderKey(m.cwd))) continue;
      seen.add(folderKey(m.cwd));
      out.push({ cwd: m.cwd, lastActivity: m.lastActivity });
    }
    return out;
  }

  watch(onChange: () => void): () => void {
    let timer: NodeJS.Timeout | undefined;
    const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, 300); };
    // The home itself, so folders Codex creates later are seen; only chat files count, not its databases, locks or logs.
    // realpath: on 8.3 short paths libuv's recursive watch asserts and kills the process (as in SessionIndex.watch).
    let watcher: fs.FSWatcher | undefined;
    try {
      watcher = fs.watch(fs.realpathSync.native(this.dir()), { recursive: true }, (_e, name) => {
        if (name && /^((sessions|archived_sessions)([\\/]|$)|session_index\.jsonl$)/.test(name.toString())) fire();
      });
    } catch { /* no Codex home: nothing to watch until the next start */ }
    return () => { clearTimeout(timer); watcher?.close(); };
  }
}
