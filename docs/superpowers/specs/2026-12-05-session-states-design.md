# Session states, Stop, and restore on restart

Date: 2026-12-05. Status: draft for approval.

## Why

Several chats run side by side in the hub, but the list only shows a dot for "busy". You can't tell which chats still hold a
running Claude process, which need you (a question, a permission prompt, a finished task you haven't read), or which hit a
wall (usage limit, login, server error). Restarting the hub drops every open chat with no trace of what was going on.

## Goals

1. Every chat row shows one of five states (highest priority wins):

   | State | Mark | Shown when | Ends when |
   |---|---|---|---|
   | WORKING | blue spinner | the chat's registry status is `busy` (this includes background subagents, verified) | the status changes |
   | INTERACTION | orange `!` | the registry status is `waiting` (a dialog or question is open, verified) | the user answers |
   | ERROR | red `X` | the chat's last user/assistant transcript record is an API error (`isApiErrorMessage: true`) | a newer record replaces it (e.g. the user sends again) |
   | INTERACTION | orange `!` | **attention flag**: the chat stopped working while unseen, or was cut off by a hub quit | the user views the chat |
   | IDLE | blue dot | the hub's editor has a live process for the chat | n/a |
   | STOPPED | none | no live process in the hub's editor | n/a |

   "Unseen" means: not the chat the editor shows, or the hub window is not focused. Viewing = selecting the chat, or
   focusing the hub window while it is the chat shown.
2. The context menu item **Close** is renamed **Stop** and is listed only while the chat has a live process in the hub's
   editor. Stopping a working chat still asks first.
3. Restart restores the picture: the chats that were open come back open (one at a time, ending on the one last viewed),
   chats that were working at quit come back with the attention flag, attention flags survive, and ERROR survives by
   construction (it is read from the transcript).

## Non-goals

- Resuming a task that was cut off. Reopening a chat brings back the conversation, idle.
- Showing the error text (on hover or elsewhere).
- Live states for chats running outside the hub (VS Code, terminal): they never show IDLE/WORKING/INTERACTION from the
  hub's point of view, as today. ERROR comes from the transcript, so it shows wherever the chat ran.
- Expiring ERROR: an abandoned chat whose last record is an old error keeps its red `X` until the user sends again
  (the user's rule: ERROR stays until another state applies).
- Notifications outside the hub window (taskbar flash, toast).

## Anti-goals

- A spinner that stops while background subagents still run.
- Losing the open-chat list on a crash or forced shutdown.
- Writing into the user's Claude settings (hooks) to learn the state.

## Evidence (checked 2026-12-05, Claude Code 2.1.337)

- `~/.claude/sessions/<pid>.json` carries `status: idle | busy | waiting` and, for `waiting`, `waitingFor` (`input needed`,
  `dialog open`, `sandbox request`, `worker request`, ...). A VS Code-entrypoint chat showed `waiting / input needed` for the
  whole time an AskUserQuestion dialog was open.
- With the main turn finished and a background subagent working for ~65 s, the status stayed `busy` until the subagent
  ended.
- Old transcripts hold API failures as synthetic assistant records with `isApiErrorMessage: true` and an `error` code:
  `rate_limit` (5-hour, weekly, monthly spend, model limit), `authentication_failed`, `server_error`.
- Not verified: permission prompts specifically (expected `waiting` like any dialog); Workflow runs (the binary groups them
  with subagents under the same flag).

## Approaches

- **Chosen: derive from the registry and transcripts the hub already watches, persist three small per-chat facts.**
  `SessionIndex.watch` already fires on every change under `~/.claude`, `Hub.refresh` already reads the registry and hub
  process set, and `readSessionMeta` already reads each transcript's tail.
- Rejected: Claude Code hooks (`Notification`, `Stop`). They would need entries in the user's Claude settings and only
  repeat what the registry says.
- Rejected for restore: letting VS Code restore its own Claude tabs. The helper closes them on purpose
  (`helper/src/extension.ts`, `onHello`) because the hub does not know their folders; the hub reopens via its own `open`.

## Design

### Data

- `HubSession` gains optional, persisted fields: `open?: boolean` (had a live hub process at the last refresh),
  `working?: boolean` (was `busy` at the last refresh), `attention?: boolean` (the attention flag).
- `HubState` gains `lastShown?: string`: the session id the editor showed last.
- Old `state.json` files load unchanged (all fields optional; `parseState` already spreads unknown keys).
- `SessionMeta` gains `apiError: boolean`: whether the last `user`/`assistant` record of the file is an
  `isApiErrorMessage` record. "Last" means across head and tail: `readSessionMeta` reads a tail only for files over 64 KB,
  so a small file's last record is in the head. Other record types (titles, `last-prompt`, `cost-state`,
  `queue-operation`, `attachment`) are skipped; real transcripts follow error records with exactly those.
  Known limit: a last record over 256 KB is dropped as a partial line and an older record decides.
- `HubListItem.busy` is replaced by `state: 'stopped' | 'idle' | 'working' | 'interaction' | 'error'`.

### Hub

- `capture` (inside `refresh`) is the only place that computes liveness: for each listed chat it derives
  `{ live, status }` (live = a registry entry whose pid is a hub pid) and keeps that map in memory. `list()` and the
  context menu read the map; neither calls `hubPids` itself (a second key would defeat the single-entry `memoLast` and
  spawn another PowerShell run).
- Attention rule: where the previous capture saw a chat `busy` and it is now not `busy`, set `attention` unless the chat
  is viewed (shown and window focused) or the hub itself is stopping it (see `close`/`detach`).
- `capture` writes `open` and `working`, then saves as today. Chats still waiting to be restored keep `open: true`.
- `list()` computes `state` from the table above.
- `selectSession` clears `attention` and records `lastShown`. A window-focus event clears `attention` of the shown chat.
- `close` and `detach`: mark the chat as hub-stopped before closing (no attention flag from that busy-to-gone change),
  and run a refresh afterwards. A killed Claude process can leave its registry file behind and fire no watch event.
  Menu label "Stop"; the confirm text says "stops it".
- Quit: the hub gets a `freeze()` that `capture` checks before it writes, so a capture running while the editor tree is
  killed cannot save `open: false`. main.ts calls it when `quitting` is set. `busySessions()` (already run at quit) gives
  the exact busy set: set `attention` on those and save, so the cut-off flag doesn't rely on a stale `working`.

### Startup restore

- Before the first refresh, read the sessions with `open: true`, and set `attention` on those with `working: true`
  (covers a crash, where the quit path never ran).
- After the editor helper connects, reopen them one at a time with a dedicated restore path: the serial `inEmbedded(open)`
  call plus `showing`, **not** `selectSession`. `selectSession` would clear `attention`, unarchive archived chats, and
  refuse when it sees a foreign `claude-vscode` process. `lastShown` goes last (if it was among them).
- A chat that fails to reopen shows STOPPED and loses `open`; the failure goes to the status line like other errors.
- Reload editor (user decision 2026-12-05): it ends every chat, so once the helper reconnects the hub reopens every chat
  that was running at the reload, the shown one last, through the same path (no flags: the user confirmed the reload).
  Other helper restarts still reopen only the shown chat.
### Dying together with the hub (Windows job object)

The user wants the editor server and every Claude process under it killed by the OS when the hub dies, crashes and
force-kills included, so that no orphan survives to block the restore (an orphan is not a descendant of the new server,
so the hub would see it as foreign).

- **Already in place, verified 2026-12-05.** libuv (under Node and Electron) puts every non-detached child into its own
  kill-on-close job object, and each child's own job takes its children down in turn. `serveWeb` spawns the server
  non-detached.
- Evidence: `test/e2e/crash.test.ts` starts an isolated hub (own `HUB_DATA_DIR`) and opens a chat. The tree before the
  kill was Electron main → `vendor\server\node.exe` → extension host → `claude.exe` → its own `node.exe` children.
  `taskkill /F` on the Electron main pid only (no `/T`, no quit path) left **no survivors**. A plain-Node check showed the
  same, and showed that a `detached` child does escape.
- Nothing to build here. The e2e test stays as the regression guard. If it ever fails (e.g. the Claude extension starts
  spawning `claude.exe` detached), the fallback is the hub's own job object via `koffi`: kill-on-close, assigned to the
  server process only, so "Open in VS Code" still outlives the hub.

### Left panel

- One mark element per row, by `state`: blue dot (idle), blue spinner (working, CSS animation), orange `!`
  (interaction), red `X` (error), none (stopped). Each mark gets an accessible label ("Working", "Needs you", ...), and the
  spinner honours `prefers-reduced-motion`.

### Context menu

- `Stop` is listed only when the chat is live in the hub's editor, taken from the hub's last computed list (no extra
  process scan on right-click).

## Constraints

- Detecting live chats needs the hub's process set (`hubPids`, PowerShell ~1.3 s, memoized): keep using the existing
  memoized call.
- Many chats reopening at start each cost a Claude process; no cap (the user chose full restore).
- Built on top of uncommitted work from another session in the same tree (the user's choice). For example,
  `selectSession` now unarchives (hub.ts:74-75). The plan works from the files as they are then, not from the last commit.

## Known gaps (accepted)

- A busy → idle → busy flip inside one watch debounce plus one capture is not seen, so no attention flag is set.

## Left to the builder

- Verify that `BaseWindow` focus/blur events fire when focus moves between the OS window and other apps, regardless of
  which child view (left panel or editor) has focus.

- Exact icon shapes and colours (match the existing `.dot` styling and both themes).
- Where the focus listener lives (main.ts passes window focus into the hub, like `ui`).
- Test placement: `test/main/hub.test.ts`, `jsonl.test.ts`, `state.test.ts` follow the existing patterns.
