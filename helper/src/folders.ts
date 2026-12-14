// No `vscode` import here so vitest can load it; extension.ts wires the real fs and the socket.
import fs from 'node:fs';
import path from 'node:path';
import { isUuid } from '../../src/shared/protocol.js';
import { isDriveDir } from './paths.js';

export interface FolderHookOptions {
  /** The hub-owned empty folder: what a panel gets when the hub did not say where it belongs. */
  noFolder: string;
  /** Read-only: transcripts under `<claudeDir>\projects\*\<sessionId>.jsonl` say which folder a session ran in. */
  claudeDir: string;
  /** Tells the hub a panel opened that it did not ask for. */
  report(sessionId?: string): void;
  exists(p: string): boolean;
  /** The first few KB of a file, or null. */
  readHead(file: string): string | null;
}

export function createFolderHook(o: FolderHookOptions) {
  const known = new Map<string, string>();
  let expected: string | undefined;
  let hello = false;

  function transcriptCwd(sessionId: string): string | undefined {
    const projects = path.join(o.claudeDir, 'projects');
    for (const dir of fs.readdirSync(projects)) {
      const file = path.join(projects, dir, sessionId + '.jsonl');
      if (!o.exists(file)) continue;
      // The last line of a truncated head is cut mid-way: it fails to parse and is skipped.
      for (const line of (o.readHead(file) ?? '').split('\n')) {
        try {
          const cwd = (JSON.parse(line) as { cwd?: unknown }).cwd;
          if (isDriveDir(cwd)) return cwd;
        } catch { /* not JSON */ }
      }
    }
    return undefined;
  }

  function stray(sessionId?: string) {
    if (!hello) return;
    try { o.report(sessionId); } catch { /* the hub just does not hear about it */ }
  }

  return {
    /** Called by the patched extension once per panel; must never throw, and `[0]` is the folder. */
    cwdFor(sessionId?: string): string[] {
      try {
        if (sessionId === undefined) {
          if (expected !== undefined) {
            const f = expected;
            expected = undefined;
            return [f];
          }
        } else {
          const f = known.get(sessionId) ?? (isUuid(sessionId) ? transcriptCwd(sessionId) : undefined);
          if (f) return [f];
        }
      } catch { /* an unreadable transcript is as good as none */ }
      stray(sessionId);
      return [o.noFolder];
    },
    remember(sessionId: string, folder: string): void { known.set(sessionId, folder); },
    expectNew(folder: string): void { expected = folder; },
    /** True when the folder from expectNew was never handed to a panel (and clears it). */
    takeNewUnused(): boolean {
      const unused = expected !== undefined;
      expected = undefined;
      return unused;
    },
    /** Opens a chat for `folder`; leaves no expectation behind when the open fails or Claude ignores it. */
    async openNew(folder: string, open: () => PromiseLike<unknown>): Promise<void> {
      expected = folder;
      try { await open(); } catch (e) { expected = undefined; throw e; }
      if (this.takeNewUnused()) throw new Error('The chat did not take folder ' + folder);
    },
    helloSeen(): void { hello = true; },
  };
}
