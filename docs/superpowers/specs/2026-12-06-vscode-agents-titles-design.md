# Titles for chats from VS Code's Agents window

## Why

Chats started in VS Code's Agents window (provider `claude`, entrypoint `sdk-ts`) write normal transcripts to
`~/.claude/projects`, but with no `ai-title` or `custom-title` record. Agent Hub falls back to the last prompt, so the
Attach picker lists "Coach access flags" as "continue" and the user cannot find it. VS Code keeps its own title in
`%APPDATA%\Code\User\globalStorage\agent-host.db`: table `chats_v2`, `provider_data.$.sdkSessionId` is the transcript's
file name, `metadata.$.data.summary` is the title the Agents window shows.

## Goal

The Attach picker and the sidebar show the Agents-window title for those chats.

Non-goals: VS Code Insiders, writing titles back to VS Code, searching by session id.
Anti-goal: anything that can disturb VS Code's database or make titles worse than today when the database is
missing, busy or changes shape.

## Approaches

- **A. Read VS Code's titles from `agent-host.db` (picked).** Exact names; VS Code-internal format, so every failure
  must fall back to today's behaviour.
- B. Fall back to the first prompt instead of the last. Robust, but never matches the Agents-window name.
- C. A and B together. More change than the user asked for.

## Design

- `src/main/vscodeTitles.ts`: opens the database read-only with Electron's built-in `node:sqlite`, maps
  `sdkSessionId -> title`, skipping rows with no title (most rows have none). Re-reads only when the mtime of the
  database or its `-wal` file changes. A failed read keeps the last good map and does not record the new mtimes.
- Title order in `readSessionMeta`: `custom-title` (`/rename`), then the VS Code title, then `ai-title`, then the last
  prompt.
- `SessionIndex` takes the title lookup and passes it to `readSessionMeta`, so `scanAll` (picker) and `meta` (sidebar)
  both use it. `main.ts` wires it to the real path.
