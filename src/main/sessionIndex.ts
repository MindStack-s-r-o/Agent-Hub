import fs from 'node:fs';
import path from 'node:path';
import type { RunningSession, SessionMeta } from '../shared/types.js';
import { folderKey } from '../shared/paths.js';
import { readSessionMeta } from './jsonl.js';
import { readRegistry } from './registry.js';

/** Read-only index over `<claudeDir>\projects` and `<claudeDir>\sessions`. */
export class SessionIndex {
  private files = new Map<string, string>(); // sessionId -> file
  constructor(private claudeDir: string, private isAlive?: (pid: number) => boolean, private titles?: () => Map<string, string>) {}

  private opts() {
    const t = this.titles?.();
    return { titleFor: (id: string) => t?.get(id) };
  }

  private async projectFiles(): Promise<string[]> {
    const root = path.join(this.claudeDir, 'projects');
    const out: string[] = [];
    for (const d of await fs.promises.readdir(root).catch(() => [])) {
      for (const f of await fs.promises.readdir(path.join(root, d)).catch(() => []))
        if (f.endsWith('.jsonl')) out.push(path.join(root, d, f));
    }
    return out;
  }

  async scanAll(): Promise<SessionMeta[]> {
    const opts = this.opts();
    const metas = (await Promise.all((await this.projectFiles()).map((f) => readSessionMeta(f, opts)))).filter((m): m is SessionMeta => !!m);
    for (const m of metas) this.files.set(m.sessionId, m.file);
    return metas.sort((a, b) => b.lastActivity - a.lastActivity);
  }

  // cwdHint is accepted for callers that know the workspace; the scan is cheap enough that it is unused.
  async meta(sessionId: string, _cwdHint?: string): Promise<SessionMeta | null> {
    const opts = this.opts();
    const cached = this.files.get(sessionId);
    if (cached) {
      const m = await readSessionMeta(cached, opts);
      if (m) return m;
      this.files.delete(sessionId);
    }
    const file = (await this.projectFiles()).find((f) => path.basename(f, '.jsonl') === sessionId);
    if (!file) return null;
    this.files.set(sessionId, file);
    return readSessionMeta(file, opts);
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

  running(): Promise<RunningSession[]> {
    return readRegistry(path.join(this.claudeDir, 'sessions'), this.isAlive);
  }

  watch(onChange: () => void): () => void {
    let timer: NodeJS.Timeout | undefined;
    const fire = () => { clearTimeout(timer); timer = setTimeout(onChange, 300); };
    // Watch claudeDir itself (not projects/sessions) so subfolders Claude creates later are still seen.
    // realpath: on 8.3 short paths (e.g. os.tmpdir()) libuv's recursive watch asserts and kills the process.
    let watcher: fs.FSWatcher | undefined;
    try {
      watcher = fs.watch(fs.realpathSync.native(this.claudeDir), { recursive: true }, (_e, name) => {
        if (name && /^(projects|sessions)([\\/]|$)/.test(name.toString())) fire();
      });
    } catch { /* claudeDir missing: nothing to watch */ }
    return () => { clearTimeout(timer); watcher?.close(); };
  }
}
