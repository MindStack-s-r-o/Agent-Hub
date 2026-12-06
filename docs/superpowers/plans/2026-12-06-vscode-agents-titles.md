# VS Code Agents-window titles Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Attach picker and the sidebar show the title VS Code's Agents window gives a chat.

**Architecture:** A small reader turns VS Code's `agent-host.db` into a `sessionId -> title` map (cached on file
mtimes). `readSessionMeta` takes an optional title lookup and slots it into its title order; `SessionIndex` passes the
lookup through, and `main.ts` wires the real path.

**Tech Stack:** TypeScript, Electron 45 main process, `node:sqlite` (built in), vitest.

**Spec:** `docs/superpowers/specs/2026-12-06-vscode-agents-titles-design.md`

## Global Constraints

- No new dependency: `node:sqlite` `DatabaseSync` only, opened with `{ readOnly: true }`, closed right after the query.
- Query: `select json_extract(provider_data,'$.sdkSessionId') id, json_extract(metadata,'$.data.summary') title from chats_v2 where id is not null` (rows whose title is not a non-empty string are skipped).
- Title order: `custom-title`, VS Code title, `ai-title`, last prompt.
- Every failure falls back to today's behaviour; never throw out of the reader.
- Run tests from PowerShell (`npm test`); vitest fails under Git Bash.

## Review Focus

- Database file missing (VS Code not installed) → empty map, titles as today. (Task 1 test)
- Database present but not SQLite / table missing (VS Code changed format) → empty map. (Task 1 test)
- Row with NULL summary (48 of 67 live rows) → no entry, last-prompt title kept. (Task 1 test)
- Read fails after a good read (SQLITE_BUSY during checkpoint) → previous map returned. (Task 1 test)
- Chat renamed with `/rename` after attaching → custom title beats VS Code's. (Task 2 test)

---

### Task 1: VS Code title reader

**Files:**
- Create: `src/main/vscodeTitles.ts`
- Test: `test/main/vscodeTitles.test.ts`

**Interfaces:**
- Produces: `export function vscodeTitleReader(dbPath: string, open?: (p: string) => DatabaseSync): () => Map<string, string>`
  — returns a reader; each call stats `dbPath` and `dbPath + '-wal'`, re-queries only when either mtime changed, keeps the
  last good map (and the old mtimes) when the query throws. `open` exists only so a test can make a read fail.

- [ ] **Step 1: Write the failing tests** (`describe('vscodeTitleReader')`), each building a temp db with
  `CREATE TABLE chats_v2 (chat_uri TEXT PRIMARY KEY, provider_data TEXT, metadata TEXT NOT NULL)`:
  - `maps sdkSessionId to the Agents-window title`: rows `{sdkSessionId:'a'}`/`{data:{summary:'Coach access flags'}}`,
    a row with `provider_data` NULL and a summary, → `new Map([['a','Coach access flags']])`.
  - `skips rows without a title`: `{sdkSessionId:'b'}` with `{data:{}}` and with `{data:{summary:''}}` → `has('b')` false.
  - `returns an empty map for a missing file or a file that is not a database`.
  - `re-reads after the database changes`: add a row, bump mtime with `fs.utimesSync`, second call sees it.
  - `keeps the last good titles when a read fails`: `open` succeeds once then throws; bump mtime; second call still returns `a`.
- [ ] **Step 2: Run** `npx vitest run test/main/vscodeTitles.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `vscodeTitleReader` in `src/main/vscodeTitles.ts`. Cache key: `` `${mtimeMs of db}|${mtimeMs of -wal or 0}` ``.
  Missing db file → empty map without opening.
- [ ] **Step 4: Run** the test file — Expected: PASS.
- [ ] **Step 5: Commit** `feat: read chat titles from VS Code's Agents window`.

### Task 2: Use the titles in the session index

**Files:**
- Modify: `src/main/jsonl.ts:47-78` (`readSessionMeta`)
- Modify: `src/main/sessionIndex.ts` (constructor, `scanAll`, `meta`)
- Modify: `src/main/main.ts:58` (wire the reader)
- Test: `test/main/jsonl.test.ts`, `test/main/sessionIndex.test.ts`

**Interfaces:**
- Consumes: `vscodeTitleReader` from Task 1.
- Produces: `readSessionMeta(file, opts: { headBytes?; tailBytes?; titleFor?: (sessionId: string) => string | undefined })`;
  `new SessionIndex(claudeDir, isAlive?, titles?: () => Map<string, string>)`.

- [ ] **Step 1: Write the failing tests**
  - jsonl: `uses the VS Code title over ai-title and last-prompt` — file with `ai-title` "Auto" and `last-prompt` "continue",
    `titleFor: () => 'Coach access flags'` → title `'Coach access flags'`.
  - jsonl: `keeps a /rename custom-title over the VS Code title` — `custom-title` "Mine" → `'Mine'`.
  - sessionIndex: `uses VS Code titles in scanAll and meta` — `new SessionIndex(FIX, () => true, () => new Map([[ID, 'From VS Code']]))`;
    fixture has no custom-title? If it does, use a temp dir with a `last-prompt`-only file instead; expect both
    `scanAll()[0].title` and `(await meta(ID)).title` to be `'From VS Code'`.
- [ ] **Step 2: Run** `npx vitest run test/main/jsonl.test.ts test/main/sessionIndex.test.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement.** In `readSessionMeta`, insert `opts.titleFor?.(sessionId)` between the custom-title and ai-title
  lookups. `SessionIndex` calls `this.titles?.()` once per `scanAll`/`meta` and passes `titleFor: (id) => map.get(id)`.
  `main.ts`: `new SessionIndex(claudeDir(), undefined, vscodeTitleReader(path.join(process.env.APPDATA ?? '', 'Code', 'User', 'globalStorage', 'agent-host.db')))`
  — check the current constructor call's second argument and keep it.
- [ ] **Step 4: Verify** — `npm run build`, then `npm test` (PowerShell): all pass.
- [ ] **Step 5: Commit** `fix: Agents-window chats show their VS Code title`.
