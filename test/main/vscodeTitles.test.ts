import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { vscodeTitleReader } from '../../src/main/vscodeTitles.js';

type Row = [provider: object | null, metadata: object];

function tmpDb(rows: Row[]): string {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'hub-vsc-')), 'agent-host.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE chats_v2 (chat_uri TEXT PRIMARY KEY, provider_data TEXT, metadata TEXT NOT NULL)');
  addRows(db, rows);
  db.close();
  return file;
}

function addRows(db: DatabaseSync, rows: Row[]): void {
  const ins = db.prepare('INSERT INTO chats_v2 VALUES (?, ?, ?)');
  for (const [p, m] of rows) ins.run(`chat-${Math.random()}`, p && JSON.stringify(p), JSON.stringify(m));
}

// The test writes faster than the mtime clock ticks: move it forward so the reader sees a change.
const touch = (file: string, s: number) => fs.utimesSync(file, s, s);

describe('vscodeTitleReader', () => {
  it('maps sdkSessionId to the Agents-window title', () => {
    const file = tmpDb([
      [{ sdkSessionId: 'a' }, { data: { summary: 'Coach access flags' } }],
      [null, { data: { summary: 'Subagent chat' } }],
    ]);
    expect(vscodeTitleReader(file)()).toEqual(new Map([['a', 'Coach access flags']]));
  });

  it('skips rows without a title', () => {
    const file = tmpDb([[{ sdkSessionId: 'b' }, { data: {} }], [{ sdkSessionId: 'c' }, { data: { summary: '' } }]]);
    const m = vscodeTitleReader(file)();
    expect(m.has('b')).toBe(false);
    expect(m.has('c')).toBe(false);
  });

  it('returns an empty map for a missing file or a file that is not a database', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-vsc-'));
    expect(vscodeTitleReader(path.join(dir, 'nope.db'))().size).toBe(0);
    const junk = path.join(dir, 'junk.db');
    fs.writeFileSync(junk, 'not sqlite at all');
    expect(vscodeTitleReader(junk)().size).toBe(0);
  });

  it('returns an empty map when checking the file fails (EPERM, bad path)', () => {
    expect(vscodeTitleReader('C:/x\0y.db')().size).toBe(0);
  });

  it('re-reads after the database changes', () => {
    const file = tmpDb([[{ sdkSessionId: 'a' }, { data: { summary: 'A' } }]]);
    const read = vscodeTitleReader(file);
    expect(read().size).toBe(1);
    const db = new DatabaseSync(file);
    addRows(db, [[{ sdkSessionId: 'b' }, { data: { summary: 'B' } }]]);
    db.close();
    touch(file, Date.now() / 1000 + 10);
    expect(read().get('b')).toBe('B');
  });

  it('keeps the last good titles when a read fails', () => {
    const file = tmpDb([[{ sdkSessionId: 'a' }, { data: { summary: 'A' } }]]);
    let calls = 0;
    const read = vscodeTitleReader(file, (p) => { if (calls++) throw new Error('SQLITE_BUSY'); return new DatabaseSync(p, { readOnly: true }); });
    expect(read().get('a')).toBe('A');
    touch(file, Date.now() / 1000 + 10);
    expect(read().get('a')).toBe('A');
    expect(calls).toBe(2);
  });
});
