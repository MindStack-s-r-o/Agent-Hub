import fs from 'node:fs';
import path from 'node:path';
import { isUuid } from '../shared/protocol.js';

export type CodexLock = 'held' | 'stale' | 'absent';

/**
 * Whether another process holds Codex's writer lock for a thread. Read-only: libuv opens for read with sharing of read, write
 * and delete, so Codex is never blocked, and Windows still refuses (EBUSY) while Codex holds the file open. A file that reads
 * is a leftover of a killed holder (F21). Never creates, writes, deletes or renames anything.
 */
export function codexLockState(home: string, id: string, read: typeof fs.readFileSync = fs.readFileSync): CodexLock {
  if (!isUuid(id)) return 'absent';
  try {
    read(path.join(home, 'thread-writer-locks', `${id}.lock`));
    return 'stale';
  } catch (e) {
    const code = (e as NodeJS.ErrnoException | null)?.code;
    if (code === 'EBUSY') return 'held';
    return code === 'ENOENT' ? 'absent' : 'stale'; // an unreadable file we cannot classify must not block the chat
  }
}
