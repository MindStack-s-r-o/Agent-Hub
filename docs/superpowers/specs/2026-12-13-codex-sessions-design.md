# Codex sessions in the hub

Builds on the New Session dialog and the agent field per chat (D41; commits 81284d1, 0be8315, a87174e, 8399b41,
e93aae2). Codex is listed today as "Coming soon" (`src/shared/agents.ts`), and every chat records its agent in
`state.json`. This document designs real OpenAI Codex chats beside Claude's. Nothing in it is implemented yet.

Repo facts were read from the code at `1dd4ffd` and are cited by file and line. Facts about Codex are marked:

- **verified (binary)**: the string is in the `@openai/codex` 0.177.4 **linux-x64** CLI binary from npm (`strings` only,
  never run). This proves the string exists in that build, not how it behaves, nor that the Windows `codex.exe`
  bundled in the extension (a different build and version) has it.
- **verified (npm)**: npm registry metadata.
- **reported**: stated in a web search excerpt of the cited issue or page. The research session could not open
  open-vsx.org, developers.openai.com or the Marketplace (DNS and proxy refusals), so none of these pages were read in
  full. A reported fact is not treated as verified: each one the design leans on has a spike.
- **inferred**: reasoning, not seen in any source.
- **not found**: searched for and not seen. Absence of a string is not proof of absence.

Nothing about the extension's own files (`package.json`, `LICENSE`, `extension.js`) is verified: the VSIX was never
downloaded. Spike S1 is the first step for that reason.

Marked **(call)**: a call made while writing this, open to correction. Marked **(owner)**: decided by the owner; so far
Q1 and Q2 (2026-12-13): Codex ships in every build from the start, and it is patched where needed, as Claude's
extension is (D7). Proposed amendments to owner decisions need the owner's approval before they apply.

## Why

The owner wants "dual Claude and Codex support": the same hub, the same panel and the same sidebar for Codex chats as
for Claude chats. The dialog already offers the Codex card and the rows already carry an agent icon; what is missing is
everything behind them: starting a Codex chat, binding its id, its row states, Attach, Stop, handover and the bundle.

## Goals

- Start a Codex chat from New Session (Codex card selectable), in the chosen folder, in the one embedded window
  (D21, D23, D41).
- Codex rows have the same five states (Working, Needs you, Error, Idle, Stopped), the attention flag, and restore
  after a quit or crash (D35).
- Attach lists existing Codex chats in the one Attach list over every agent (D3, D41).
- Never open one Codex chat in two places through the hub, with the same refuse / warn split as D17 where the hub can
  tell who holds the chat (D17).
- Stop, Archive, Detach, Reload Editor and Quit work for Codex chats, including the busy-chat questions (D21, D30, D33).
- The chat terminal (D40) works for Codex chats unchanged.
- Lockdown: no editor controls and no way inside the editor to open or start a Codex chat (D24, D30).
- A version-locked, hash-checked bundle patched at build time; a patch that does not fit fails the build (D22).
- The hub never writes to the Codex home and never reads Codex credentials (D4, D10).
- A Claude-only user loses nothing: Claude's behaviour is unchanged, apart from neutral message wording.

## Non-goals

- Codex dictation (`openai.codex-audio`, see Q5).
- Following Codex worktrees (D34 stays Claude-only; a Codex chat's Open in VS Code and file links use its folder).
- A first message typed in the dialog (D41 "Not yet") for either agent.
- Model, reasoning effort, approval or sandbox mode in the dialog (D41: the agent's own chat sets them).
- A sign-in screen, account badge or "Not signed in" status in the hub (D4, Q8).
- Codex cloud tasks, the Codex desktop app, WSL mode (`chatgpt.runCodexInWindowsSubsystemForLinux`).
- Codex `exec`, `mcp`, `custom` and sub-agent threads, and threads Codex itself archived, in Attach (Q6).
- Moving a chat from one agent to the other.
- An All / Claude / Codex filter in Attach. The filter box already matches "codex" and "claude" (e93aae2).

## Anti-goals

- A custom Codex chat UI, or Codex's webview hosted outside VSCodium (D1).
- The hub running its own `codex app-server`, `codex` CLI or `thread/start`: a second process loading threads is the
  two-writer failure D17 exists to prevent, and it writes threads under the Codex home.
- Any write under the Codex home: `auth.json`, `config.toml`, `state_*.sqlite` and its `-wal`/`-shm`,
  `session_index.jsonl`, rollouts, locks. That includes **taking a lock, even briefly**: an exclusive open of a lock
  file to "probe" it is taking the lock, and could make Codex itself fail with "failed to acquire thread writer lock".
- Opening `state_5.sqlite` at all, even read-only: opening a WAL database can create `-shm` (the hub already uses
  `node:sqlite` in `vscodeTitles.ts`, so the risk is real, not theoretical).
- Reading the contents of `auth.json`, or even its presence as a sign-in signal (credentials may be in the keyring).
- Downloading, installing or patching Codex at run time (D21: "nothing is downloaded, installed or patched at run
  time"; D22: an extension update shows up "never at run time"). Fetching from the VS Code Marketplace.
- Opening chats through the `vscode://openai.chatgpt/local/<id>` URI handler, which shows an "Allow … to open this
  URI?" prompt (reported, openai/codex#26772).
- Enabling the extension's proposed APIs (`chatSessionsProvider`, `languageModelProxy`): a native chat-session list
  opens chats the hub does not know (D24).
- Binding a Codex pending chat to a Claude chat, or the reverse. Today's matchers can do this (see "Capture").
- Reading an unknown `agent` in `state.json` as Claude. A Codex id sent to Claude's `open` opens a wrong, empty chat.
- Touching the user's own VS Code or its Codex extension (D25).

## Approaches

- **A. The real `openai.chatgpt` extension in the one window, with a vendor-time tap on its private app-server
  (picked, (call)).** Each Codex chat is a `chatgpt.conversationEditor` tab. A patch where the extension's app-server
  client dispatches JSON-RPC messages forwards thread events to the helper: new thread ids, each thread's status, and
  hooks for Stop. Because only the hub's own extension host has that app-server, everything the tap reports is inside
  the hub by construction, and no process-tree test is needed for Codex chats. It fits D1, D7, D21 to D24, D30, D35 and
  D41 best and changes the hub least: Codex statuses are mapped onto the strings the hub already uses. Costs: the tap
  is deeper than any Claude patch and will need re-fitting on most bumps (Q2); OpenAI's extension is closed, minified
  and regression-prone (reported). It ships in every build, public installers included **(owner, Q1)**.
- B. The same extension, with ids and states from watching rollout files (new `source=vscode` rollout in the folder
  after the request). Needs no tap, but a rollout cannot say which process owns it, so it can adopt a chat the user
  started in their own VS Code in the same folder, and it gives no Working / Needs you and no clean Stop. Ruled out as
  the design; it is not even kept as a fallback for binding, for the adoption reason.
- C. The Codex CLI TUI (`codex`, `codex resume <id>`) in an editor-area terminal per chat. Depends only on the
  Apache-2.0 CLI (verified (npm)) and stable terminal API, so it survives most of A's unknowns. Ruled out as the
  default: it is not "the real extension" (D1 names it, D21 describes the window as the server plus the extension),
  and the TUI's `/new` and `/resume` switch threads inside the editor, which D24 forbids and cannot be patched away.
  Recorded as a **contingency** for the owner if spike S2 shows the extension cannot run in reh-web (Q3).
- D. A hub-owned app-server that pre-mints thread ids (`thread/start`) before the extension opens them. Deterministic
  binding, but the hub would write threads under the Codex home, they may be tagged with a non-`vscode` source in the
  user's Codex history, and a second app-server loading threads is a second writer. Ruled out; S5 only records
  whether a thread exists before the first message.
- E. Install the extension on first use from Open VSX (to sidestep the licence question). Ruled out: it amends two
  owner decisions (D21, D22), and the owner decided to bundle Codex in every build (Q1).
- F. A full agent-adapter layer first (every Claude path moved behind `AgentAdapter`, no agent branch in `hub.ts`).
  Ruled out for now **(call)**: a large refactor of working code before Codex delivers anything. Only the seams that
  pay for themselves are cut (see "Seams").

## Design

### What we rely on about Codex

| # | Fact | Status, source | Spike |
|---|---|---|---|
| F1 | Extension id `openai.chatgpt`, display name "Codex – OpenAI's coding agent" | reported (OpenAI IDE docs, community post) | S1 |
| F2 | It is on Open VSX with win32-x64 builds; version scheme `26.MDD.x`; win32-x64 has had 404 gaps (openai/codex#39476) and Open VSX lags the Marketplace (posit-dev/positron#16086) | reported | S1 |
| F3 | VSIX URL `https://open-vsx.org/api/openai/chatgpt/win32-x64/<ver>/file/openai.chatgpt-<ver>@win32-x64.vsix` | inferred from Claude's pin in `vendor.json` | S1 |
| F4 | The extension's licence | unknown: the Marketplace licence link 404s (reported); the extension is not open source (inferred) | S1 |
| F5 | The VSIX bundles a version-locked `codex.exe`; `chatgpt.cliExecutable` overrides it, "development only" | reported (OpenAI settings docs) | S1, S2 |
| F6 | Chats can live in editor tabs: custom editor `chatgpt.conversationEditor`, URI `openai-codex://route/local/<threadId>`; `vscode.openWith(uri, 'chatgpt.conversationEditor')` opens or focuses one | reported (third-party use, undocumented) | S3 |
| F7 | Commands `chatgpt.newCodexPanel` (new chat in an editor tab), `chatgpt.newChat` (Ctrl+N), `chatgpt.openSidebar`; no documented open-by-id command (openai/codex#35729) | reported (OpenAI commands doc) | S1, S3 |
| F8 | From about 26.1021 the extension declares `extensionDependencies: openai.codex-audio`, which blocks activation in server hosts (openai/codex#47357); "fixed later" is unconfirmed | reported | S2 |
| F9 | It declares proposed APIs `chatSessionsProvider`, `languageModelProxy`; the "CANNOT USE" error is non-fatal | reported | S2 |
| F10 | Some 26.1021.x builds fail to start ("Codex could not start"); timeouts on VS Code 1.143.1; 26.1007.21434 works | reported (#56736, #57032) | S2, Q10 |
| F11 | The extension spawns one private `codex app-server` per window, JSON-RPC over stdio | reported (#66430, app-server docs) | S6 |
| F12 | App-server methods `thread/start`, `thread/resume`, `thread/unsubscribe`, `thread/loaded/list`, `turn/interrupt`; notifications `thread/started`, `thread/status/changed`, `turn/started`, `turn/completed`; ThreadStatus `notLoaded`, `idle`, `active` (`activeFlags` `waitingOnApproval`, `waitingOnUserInput`), `systemError` | verified (binary), names only | S6 |
| F13 | Home is `CODEX_HOME`, default `%USERPROFILE%\.codex` | verified (binary) for the variable; reported for the default | S9 |
| F14 | Rollouts `sessions\YYYY\MM\DD\rollout-<%Y-%m-%dT%H-%M-%S>-<uuid>.jsonl`; whether that time is local or UTC is unknown | verified (binary) for the shape | S9 |
| F15 | Old rollouts are compressed to `.jsonl.zst`, "after 7 days" | verified (binary) for `.zst` and `rollout-compression.lock`; reported for the age | S9 |
| F16 | `archived_sessions\` holds threads Codex archived | verified (binary) | S9 |
| F17 | Lines are `{timestamp, type, payload}`; types `session_meta`, `turn_context`, `response_item`, `event_msg`, `compacted`; `session_meta.payload` has `id`, `timestamp`, `cwd`, `originator`, `source`, `parent_thread_id`, `forked_from_id` | verified (binary) for the types; reported for the fields | S9 |
| F18 | `source` values `cli`, `vscode`, `exec`, `mcp`, `custom`, `subAgent`; `originator` values include `codex_vscode`, `codex_cli_rs`, `codex-tui` | verified (binary) | S9 |
| F19 | `event_msg` subtypes `task_started`/`turn_started`, `task_complete`/`turn_complete`, `turn_aborted`, `user_message`; whether each is persisted in the rollout | verified (binary) for the names; persistence inferred | S9 |
| F20 | `session_index.jsonl` holds `{id, thread_name, updated_at}` | verified (binary) for the name; reported for the fields | S15 |
| F21 | Per-thread writer locks under `thread-writer-locks\`, "failed to acquire thread writer lock" | verified (binary) for existence; file names, contents, location, Windows lock kind and lifetime unknown | S8 |
| F22 | A live registry like `~\.claude\sessions\<pid>.json` | **not found** in the binary strings | S8 |
| F23 | Thread ids are 8-4-4-4-12 UUIDs | inferred from the rollout filename and `codex resume <SESSION_ID>` help text (verified (binary)); the version (v4, v7) is unknown and does not matter to `isUuid` | S5 |
| F24 | Sign-in: ChatGPT browser OAuth with a loopback callback `127.0.0.1:1455/auth/callback` (fallback 1457), or an API key; credentials in `auth.json` or the keyring; the extension drives it through `account/login/start` → `authUrl` | verified (binary) for the path, methods and storage kinds; reported for the ports | S10 |
| F25 | On Windows `codex.exe` may need the VC++ 2015–2022 runtime; the sandbox setup exe is sometimes missing (#9744) | reported | S16 |
| F26 | Codex sets `CODEX_*` markers (sandbox, thread id) in the environment of commands it runs | inferred | S14 |
| F27 | Electron 45's Node has `zlib.zstdDecompressSync` (Node ≥ 22.15) | inferred | S9 |

### Shape

```
Electron main
 ├─ SessionIndex (Claude, unchanged)          ~\.claude\projects, ~\.claude\sessions
 ├─ CodexIndex (new, read-only)               <codexHome>\sessions\**\rollout-*.jsonl[.zst], archived_sessions\,
 │                                            session_index.jsonl, thread-writer-locks\ (read/stat only)
 ├─ Sessions facade: meta(id, cwd, agent), scanAll, recentWorkspaces, watch over both
 └─ Hub: live = Claude registry (hub pids) ∪ Codex snapshot from the helper
VSCodium reh-web, one extension host
 ├─ Claude extension (patched, unchanged)     __agentHubCwd / __agentHubPanel / __agentHubOpenFile
 ├─ Codex extension (patched)  ──────────────  __agentHubCodex.{register, panelOpened, cwd, event, openFile}
 │    └─ codex.exe app-server (one per window)
 └─ helper ── WebSocket ── hub                agentLive snapshot, chatStarted, agentStatus, strayPanel{agent}
```

### Seams

Only the seams Codex needs, each a small per-agent branch, not a framework **(call)**:

- **`Sessions` facade** (main) over `SessionIndex` and `CodexIndex`: `meta(id, cwd, agent)` routes by agent (call
  sites hub.ts:121, the worktree lookup, and main.ts's pre-hub list all have `HubSession.agent`); `scanAll`,
  `recentWorkspaces` and `watch` merge both. `HubDeps.index` becomes this facade.
- **Per-agent `attachable`** in `ipcInput.ts` `attachCandidates` (today `entrypoint !== 'sdk-cli'`, ipcInput.ts:29).
- **Per-agent helper dispatch**: `helper/src/agents/claude.ts` (today's `openClaude`, `isClaudeTab`, `DIFF_SCHEMES`,
  the `__agentHubPanel` close path, moved, not rewritten) and `helper/src/agents/codex.ts`. `extension.ts` dispatches
  `open`, `new` and `close` on `args.agent`; `keepTab` and `onHello` loop over both.
- **Capture filtered by agent** (below). `chatState`, `track`, `restore`, `freeze`, the attention flag and the
  renderer stay as they are.

### Starting a Codex chat

1. The dialog's Codex card is selectable when its status allows it (see "Availability"). `overlay:newSession`
   (main.ts:404) calls `startableAgent('codex', status)`, then `startNew`, then `Hub.newSession(folder, 'codex')`.
2. `Hub.newSession` pushes `PendingChat {pendingId, folder, agent:'codex'}` as today (`pendingId` is already a
   `randomUUID()`, hub.ts:253) and, in the EMBEDDED queue, calls helper `new {agent:'codex', folder, pendingId}`. Every
   helper call site passes `agent` from the chat or pending chat.
3. Helper `codex.newChat(folder, pendingId)`:
   - pushes `{folder, pendingId}` onto a FIFO of expected new panels;
   - runs `executeCommand('chatgpt.newCodexPanel')` (F7);
   - the patched extension calls `__agentHubCodex.panelOpened(panelKey)` when a conversation editor resolves a
     new-chat route; the helper pops the FIFO head and ties `panelKey → {folder, pendingId}`;
   - no `panelOpened` within 10 s **(call)**: `new` throws "The chat did not take folder <f>" (the Claude message at
     folders.ts:75 becomes this neutral text too).
4. **Folder (D23).** Patch C1: where the extension builds `thread/start` params (and `thread/resume`, if it passes a
   cwd), it asks `__agentHubCodex.cwd(panelKey, threadId?)`: the panel's bound folder, else the folder the helper
   `remember`ed on `open`, else `AGENT_HUB_NO_FOLDER` plus `strayPanel {agent:'codex'}`. The extension's own fallback
   (no workspace folder, or home) is never used. The helper does not read rollouts for this **(call)**: the hub passes
   the folder on every `open`, so a resume without one is a panel the hub did not ask for, which is stray anyway. A
   single cwd site is inferred (S4).
5. **Exact binding.** The tap reports the `thread/start` response or `thread/started` for that panel; the helper
   pushes `chatStarted {agent:'codex', sessionId, folder, pendingId}`. `Hub.onChatStarted` binds **that** pending chat
   (`addSession {origin:'created', agent:'codex'}`, promote to `showing` as hub.ts does today for a bound chat). Several
   new Codex chats in one folder are therefore told apart by the panel that started them, not by age. Only if S6
   shows the tap cannot tie a request to its panel does the helper fall back to FIFO order per folder, the same
   ordering Claude uses.
6. **Late thread start.** S5 may show that Codex starts a thread only at the first message, unlike Claude, whose
   registry entry appears when the panel opens. A Codex pending chat is therefore kept for as long as its tab is open
   (the helper lists open pending panels in each `agentLive`), with no `PENDING_TTL_MS` expiry (hub.ts:41, Q7), and
   removed when the tab closes. A tab closed before the first message leaves nothing behind.
7. **Thread switch in place.** Codex's in-chat "new thread" is patched away (C4). As a safety net, a hub-placed panel
   that moves to a new thread reports `chatStarted {replaces: oldId}`, and the hub runs the existing `/clear` path
   (`cleared`, hub.ts:596): the row moves to the new id and the chat's terminal restarts in the same place (D40).
8. **Opening an existing chat.** Helper `open {agent:'codex', sessionId, folder}`: `remember(id, folder)`, then
   `executeCommand('vscode.openWith', Uri.parse('openai-codex://route/local/' + id), 'chatgpt.conversationEditor',
   {preview: false})`, which also focuses an open tab (F6, S3). `vscode.openWith` is a built-in command and not in
   `COMMAND_FILTERS`.

### Capture: no cross-agent binding

Today neither matcher compares `PendingChat.agent` (newChatCapture.ts:8-34):

- `matchNewChats` (called at hub.ts:560) binds hub-owned Claude registry entries to the oldest pending chat in the
  same folder, whatever its agent, and saves the match with a hard-coded `agent:'claude'` (hub.ts:564).
- The jsonl fallback (hub.ts:569-584) runs over **every** unbound pending chat older than `SCAN_GRACE_MS` (30 s,
  hub.ts:43) and saves the newest `claude-vscode` transcript in its folder with `agent: p.agent` (hub.ts:579).

So a Codex pending chat that waits for its first message longer than 30 s (step 6 above) would be bound to a newer
Claude chat in the same folder, and saved as a Codex chat. The fix is in **both** places: `Hub.capture` passes only
`agent === 'claude'` pending chats to `matchNewChats` and to the jsonl fallback loop. Codex pending chats are bound
only by `chatStarted`. The hard-coded `agent:'claude'` at hub.ts:564 is then correct and stays. There is **no rollout
fallback** for Codex (Approach B).

A `chatStarted` for an id the hub does not know and that carries no `pendingId` and no `replaces` comes from a panel
the hub placed through `open` or a `new` whose pending chat is gone; it is adopted as `created` only if the panel was
hub-placed (it got a hub folder), else ignored and already reported as stray **(call)**. Detached ids (`detached`,
hub.ts) are never re-adopted.

### Row states

The tap observes ThreadStatus (F12). The helper keeps `Map<threadId, {cwd, status, hubPlaced, panelKey?}>`,
debounced (150 ms **(call)**) and pushed whole as `agentLive`. Codex statuses are mapped to the strings the Claude
registry already uses, so `track()` and `chatState` (hub.ts:137-144) need one added line (`'error'` → error, after
`waiting`):

| ThreadStatus | Pushed as | Row (D35 priority unchanged) |
|---|---|---|
| `active` with `waitingOnApproval` or `waitingOnUserInput` | `waiting` | Needs you |
| `active` | `busy` | Working |
| `systemError` | `error` | Error |
| `idle` (loaded in the hub's app-server) | `idle` | Idle, or Needs you by the attention flag |
| `notLoaded`, unsubscribed, absent, or no helper connected | not in the snapshot | Stopped |

- `live` becomes Claude's hub-pid registry statuses merged with the Codex snapshot before `track()`. The attention
  edge, `open`/`working` for restore, `freeze` on Quit and `HubListItem.live` work unchanged.
- A thread whose tab closed stays in the map until the app-server reports it unloaded, so a turn still running after
  its tab closed still counts as busy.
- When the helper disconnects (editor reload), the snapshot is cleared and every Codex row reads Stopped, which
  matches the app-server dying with the extension host.
- **Error from files**, so stopped rows and chats outside the hub show it too: `apiError` is true when the rollout's
  last turn-level `event_msg` is an error with no later `task_started`/`turn_started`/`user_message`. The error
  record's type is unknown (S9).
- Chats running outside the hub show only Error or Stopped, as D35 already says for Claude.
- **Tap silent.** A build-time anchor that matches proves only that the text is there, not that the notification
  names, the dispatch path or the panel wiring work at run time. Two run-time checks cover it: the patch calls
  `__agentHubCodex.register()` when it creates the app-server client, and if a Codex conversation tab is open and no
  `register` came within 20 s, the helper reports Codex as `failed: "Codex started without the hub's hooks"`; and a
  `new` with no `panelOpened` within 10 s fails with a message (step 3 of "Starting a Codex chat") **(call:
  timeouts)**. Neither proves that every notification arrives; the "on bump" manual checks catch the rest.

### Attach

`src/main/codexIndex.ts`, the same surface as `SessionIndex`: `scanAll()`, `meta(id)`, `recentWorkspaces()`,
`watch(cb)`, plus the handover reads below.

- **Codex home:** `codexHome()` in `src/main/paths.ts` = `buildCleanEnv().CODEX_HOME`, else
  `path.join(os.homedir(), '.codex')`. The server, and so `codex.exe`, gets the same registry-built environment (D14,
  D26), so both resolve the same folder.
- **Scan:** `sessions\YYYY\MM\DD\rollout-*.jsonl` and `.jsonl.zst`. Every folder is walked; the folder names only order
  the walk, never feed a time and never drop a file **(call)**. Meta is cached by `(file, mtime, size)`.
  `archived_sessions\` is read only for `meta(id)` of a chat already in the hub, never listed (Q6).
- **`src/main/codexRollout.ts` `readCodexMeta(file)`** reads the head (64 KB) and the tail (256 KB), like `jsonl.ts`;
  `.zst` files are decompressed whole in memory with `zlib.zstdDecompressSync`, output capped at 32 MB **(call)**. It
  returns a `SessionMeta`:
  - `sessionId` = `session_meta.payload.id`; a mismatch with the filename's UUID rejects the file.
  - `cwd` = `session_meta.payload.cwd`.
  - `entrypoint` = `source` (fallback: `originator`, `codex_vscode` → `vscode`, `codex_cli_rs`/`codex-tui` → `cli`).
  - `agent: 'codex'`.
  - `title`: the newest `session_index.jsonl` name for the id (read once per scan, last entry wins), else the first
    `event_msg` `user_message` cut to 80 characters, else null ("Untitled chat").
  - `lastActivity`: the newest record `timestamp` in the tail, parsed as an instant; a timestamp without a zone is
    ignored. Falls back to `session_meta.payload.timestamp`, then the file's mtime. **Never** from the filename or the
    date folders: their zone is unknown (F14), and CLAUDE.md treats timestamps read from agent files as instants.
  - `apiError` as in "Row states".
- **No `zlib.zstdDecompressSync`** (S9): `.zst` chats are left out of Attach, and the picker notes "Some older Codex
  chats could not be read."
- **`attachable`** for Codex: `source ∈ {vscode, cli}`, no `parent_thread_id`, a drive-path cwd. `exec`, `mcp`,
  `custom` and `subAgent` stay hidden until one is verified to open, as D23 does for `sdk-cli` (Q6).
- **Never read:** `state_5.sqlite` (anti-goals), `auth.json`, `history.jsonl`.
- **Watch:** one recursive `fs.watch` on the Codex home filtered to `sessions`, `archived_sessions` and
  `session_index.jsonl`, debounced 300 ms like `SessionIndex.watch`, beside it in main.ts. A missing Codex home is not
  an error: no candidates, no watch until the next start **(call)**.
- **Merging:** main's `candidates()` merges both sources by `lastActivity` and returns `{items, failed: AgentId[]}`.
  One reader failing still lists the other's chats, with "Codex chats could not be read." (or Claude's). Today one
  failure gives one "Could not read the chats." for everything.
- `resolveAttach` still takes `agent` and `cwd` from main's own candidates, never from the renderer (D32). `Hub.attach`
  accepts Codex once `startableAgent` does.
- `recentWorkspaces()` merges both indexes into `hubFolders()` (main.ts:157-193), so a folder used only with Codex
  appears in the dialog and passes the folder check.
- The renderer needs nothing else: icon, tooltip and the agent filter already handle `agent:'codex'`.

### Handover (D17 for Codex)

Two processes appending to one rollout is the failure to avoid. Codex has its own per-thread writer lock (F21); its
behaviour is unknown until S8. Signals, strongest first:

| Signal | Source | Status |
|---|---|---|
| H1. The hub has the thread | the tap snapshot | repo design |
| H2. The thread's writer lock is held, and names a pid | `thread-writer-locks\…` read with `fs.stat` / `fs.readFile` only, never opened exclusively, never created, deleted or renamed | S8 |
| H3. A `codex.exe` outside the hub tree whose command line names the id (`resume <id>`) | the `Win32_Process` listing `hubPids` already makes (processTree.ts), now with `CommandLine` | inferred, S8 |
| H4. The rollout has an open turn and was written in the last 2 minutes, the hub does not have the thread, and the hub did not have it loaded in the last 2 minutes | rollout tail and mtime | inferred |
| H5. Codex refuses a second writer itself | Codex | S8 |

- **Owner kind.** For a pid from H2 or H3 outside the hub's server tree, the hub walks the pid's ancestors in the same
  process list. An ancestor named `Code.exe`, `Code - Insiders.exe`, `VSCodium.exe`, `Cursor.exe` or `Windsurf.exe`
  means **editor**; any other ancestry means **other** (a terminal, a script). No pid at all means **unknown**.
- **Select** (`selectSession`): editor → refuse, "This chat is open elsewhere. Close it there, then select it again."
  Other → warn and open, "This chat is also running elsewhere; opening it here too may conflict." Unknown (a held lock
  that names no pid) → refuse (Q4). H4 alone → warn. Same texts as D17, naming no app.
- **Reopen at start** silently skips a chat classed editor or unknown.
- **Dual open noticed afterwards** (`warnDualOpen`, hub.ts:636) gets a Codex branch: a chat in the hub snapshot whose
  lock is held by a pid outside the hub tree, or that H3 finds, gives the same once-per-episode message. This is kept
  for Codex **(call)**: whether Codex's lock makes two writers impossible is exactly what S8 has not shown.
- Lock reads run only for Codex chats the user selects, and for Codex chats in the snapshot at most once per capture.
- A lock whose pid is dead is ignored, as `registry.ts:17` does for Claude.
- New-chat binding comes only from the tap, so capture never adopts a thread held elsewhere.
- If S8 shows the lock cannot be read without taking it, H2 is dropped; H3 still covers the CLI, and an extension in
  another VS Code is then invisible to the hub (one app-server for all its threads, F11). The hub opens the chat and
  relies on H5, recorded as an accepted risk beside D17's "Open Folder in VS Code" one.

### Stop, Archive, Detach, Reload, Quit

- **Stop** (`Hub.stop`): for Codex, `mine` = the snapshot has the id. It asks (`STOP_ASK`) when the snapshot says
  `busy` or the chat's terminal is busy, then helper `close {agent:'codex', sessionId, folder}`:
  1. patch C3's `__agentHubCodexApi.stop(id)` sends `turn/interrupt` if a turn is active, then `thread/unsubscribe`,
     through the extension's own app-server client;
  2. dispose the chat's panel from `__agentHubCodexApi.panel(id)`;
  3. fallback: close the tab whose input is `TabInputCustom` with viewType `chatgpt.conversationEditor` and a
     `uri.path` ending `/local/<id>`. It needs no open first, so it cannot close the wrong chat (the failure D21 records
     for Claude).
  Closing the tab alone is not assumed to stop a turn (S7). Unlike Claude, no process ends: one app-server serves every
  Codex chat, so killing `codex.exe` to stop one chat is ruled out.
- **Archive and Detach** are unchanged and agent-neutral (D33, D3); they run Stop first. Detach adds the id to
  `detached`, so a later snapshot or `chatStarted` does not re-adopt it.
- **`busySessions`** (hub.ts:648) adds every `busy` thread in the snapshot, **listed or not**, because Reload and Quit
  kill the server tree and with it the one app-server. Quit and Reload Editor ask about busy Codex chats too.
- **Terminal per chat (D40):** keyed by session id and folder only; no change.

### Availability

`AGENTS` keeps the static identity (`id`, `label`, vendor `note`). Whether an agent can be started becomes a status:

- Every build bundles Codex **(owner, Q1; D42)**, so "Coming soon" and `AgentInfo.available` go once M3 lands; until
  then the card reads "Coming soon" as today. Whether Codex can start is the helper's status below, not the build.
- The helper's `hello` reports each agent: `{id, version|null, state: 'missing'|'starting'|'ready'|'failed', error?}`
  (`vscode.extensions.getExtension`, activation result, the tap-silent check). It pushes `agentStatus` when it changes.
- Main builds `AgentView {id, label, note, status}` for the dialog (main.ts:207 sends `[...AGENTS]` today).
  `startableAgent(id, status)` accepts `ready` and `starting` (before the helper's hello a chat is queued, as Claude's is
  today) and refuses `missing` and `failed`. It still runs in both main and Hub (D41's double check).
- The card's note line shows the state when it is not ready ("Starting…", "Could not start") with the reason in a
  tooltip. A status is not a setting, so this fits D41 (Q8). If no agent is startable, Start stays disabled with
  "No agent is ready: <reason>" instead of a silently disabled button.
- **Unknown agents.** `parseState` keeps an unknown `agent` as it is; `agentInfo` returns an "Unknown agent" view
  instead of Claude (agents.ts:28 maps unknown ids to Claude today). The row is greyed and selecting it refuses: "This
  chat's agent is not supported by this version of the hub." The hub never sends a helper command for it.
  `StateStore.addSession` refuses an id already saved under another agent (UUID collisions are practically
  impossible, but must not merge silently).
- **Older hubs:** a hub from before this change reads `agent:'codex'` as Codex (the id exists since 0.1.11) but sends
  its `open` without an agent, so Claude's helper gets a Codex id. That only happens if someone installs an older
  installer by hand; what Claude does with an unknown id is untested. Noted in the release notes of the version that
  enables Codex **(call)**.

### Sign-in

- Entirely inside the Codex extension (D4): the user clicks its sign-in. The extension calls `account/login/start`,
  `codex.exe` listens on `127.0.0.1:1455` and the extension opens `authUrl` (F24).
- In the reh-web workbench the URL should become a `window.open` that the hub sends to `shell.openExternal` (D16), so
  it opens in the system browser on the same machine and the loopback callback completes (inferred, S10).
- An existing CLI or desktop login is shared through the Codex home, so most users are never asked (reported, S10).
- The hub reads nothing about the account and adds no menu item. Port 1455 busy (another Codex login in progress) is
  Codex's own error.

### Vendoring, patching, lockdown

**Pins.** `vendor.json` gets a list of extensions, each `{key, version, dir, url, sha256, patcher}`:

```json
"extensions": [
  { "key": "claude", "version": "2.1.345", "dir": "anthropic.claude-code-2.1.345-win32-x64", "url": "…", "sha256": "…", "patcher": "claude" },
  { "key": "codex", "version": "<S1>", "dir": "openai.chatgpt-<ver>-win32-x64", "url": "<F3, S1>", "sha256": "<S1>", "patcher": "codex" }
]
```

The legacy `pins.claude` shape is read once and migrated in code. `openai.codex-audio` is not vendored (Q5).

**`scripts/vendor.mjs` / `vendorLib.mjs`:** loop over the list (download, hash, `tar.exe` extract, rename are shared).
`computeStamp` hashes every patched file of every extension plus every patcher's files; the "up to date" check looks
for each extension's `dir`. Every build, `npm run dist` included, vendors both extensions; there is no switch to leave
Codex out **(owner, Q1)**. `extensionsDir.ts` and `afterPack.cjs` are already generic over `vendor/extensions`;
`checkPackage.mjs` gains a check that both extensions (and the Codex `codex.exe`) are in the package.

**`scripts/patches.mjs` → `scripts/patches/claude.mjs` (moved) and `scripts/patches/codex.mjs` (new)**, with the same
contract: each anchor must match exactly once or the build fails, `vm.Script` checks spliced JS, the original is kept
as `extension.js.orig`. Every Codex anchor is unknown until its spike.

| Patch | Purpose | Claude counterpart | Spike |
|---|---|---|---|
| C1 Folder | `thread/start` (and `thread/resume`) cwd from `__agentHubCodex.cwd(panelKey, id)` | Folder (D23) | S4 |
| C2 Tap | `register()` on client creation; forward `thread/started`, `thread/status/changed`, `turn/started`, `turn/completed` and the `thread/start` / `thread/resume` results with their panel; `panelOpened(panelKey)` when a conversation editor resolves a new-chat route. Wrapped in try/catch, never throws into the extension | none (replaces D11's registry and D35's status) | S6 |
| C3 Panel API | `globalThis.__agentHubCodexApi = {panel(id), stop(id)}` over the extension's panel map and app-server client | Session panel | S6, S7 |
| C4 No in-editor opening | New chat, history / thread list, fork, "open in sidebar", "open in new window", task list and in-chat new-thread actions do nothing or are hidden (CSS with `checkSelectors` on aria-labels) | D24 patches, `CHAT_SELECTORS` | S17 |
| C5 File links | The webview's open-file request goes to `__agentHubOpenFile(path, line, cwd, raw, threadId)` and returns | File links (D31) | S12 |
| C6 Remote window | Undo only what S11 finds the extension turns off under `remoteName` / web `uiKind` | Dictation, Streaming (D7) | S11 |
| C7 `package.json` | Remove the sidebar and secondary-sidebar view containers and views, `walkthroughs`, editor-title buttons, the native chat-session contribution, the `chatgpt.newChat` Ctrl+N keybinding and any other that opens or starts a chat; `when:false` on palette entries for `chatgpt.newCodexPanel`, `chatgpt.newChat`, `chatgpt.openSidebar` and history; delete `extensionDependencies: openai.codex-audio`; leave `enabledApiProposals` unlisted in `product.json`; optionally narrow `activationEvents` (D45). Throws if a listed entry is missing | `patchPackageJson` | S1 |
| C8 Checks | Assert the diff / approval schemes the helper's `keepTab` keeps still exist | `DIFF_SCHEMES` check | S13 |

`chatgpt.newCodexPanel` is hidden through C7, **not** `COMMAND_FILTERS`: the filter "refuses any id mapped to 'off',
from every route (palette, keys, menus, extensions)" (embeddedSetup.ts:20), so the helper's own `executeCommand` would
be refused too.

**Lockdown (`src/main/embeddedSetup.ts`, `docs/lockdown.md`):**

- `MACHINE_SETTINGS`: `chatgpt.runCodexInWindowsSubsystemForLinux: false` (name reported); Codex's open-on-startup or
  sidebar-reveal setting if S1 finds one; `chatgpt.cliExecutable` left unset. `chat.disableAIFeatures: true` stays if
  S2 shows it does not block Codex.
- `COMMAND_FILTERS`: only Codex commands that open settings, views or the sidebar and that the helper never runs.
- Keys: the allow list stays; S17 checks Codex's in-chat keys (approve / deny). Ctrl+N is the hub's before it reaches
  the editor.
- Helper `onHello` also closes Codex conversation tabs and runs `workbench.action.closeAuxiliaryBar`; `closeFiles`
  keeps Codex tabs and Codex diff schemes.
- `test/main/commandFilters.test.ts` reads every vendored extension's `extension.js`; `test/docs/lockdown.test.ts`
  checks each patcher's hidden commands with its own prefix.

**Environment (D26):** `SERVER_DROP` (cleanEnv.ts:53) adds the Codex session markers S14 finds (candidates:
`CODEX_SANDBOX*`, a thread-id variable; inferred), so a hub started from a Codex shell does not hand them to the
extension's app-server. `CODEX_HOME`, `OPENAI_*` and proxy variables are user configuration and stay.

**Process tree:** `chatBoundary` (processTree.ts:54) adds `codex`: a `claude.exe` that the hub's `codex.exe` ran as a
tool is not a hub Claude chat, and H3 / owner-kind walks stop at the nearest agent process.

**Packaging and licence:** the installer grows by the unpacked Codex VSIX, `codex.exe` included (size from S1). D22's
stamped copy (`extensions-<stamp>`) protects against a locked `codex.exe` exactly as for `claude.exe`. The README
lists the Windows prerequisites S16 confirms and the extension's licence line, read from its `LICENSE` in S1 (D39).

### Protocol, state and helper

- **`src/shared/protocol.ts`:** `CmdArgs` gains `agent?: AgentId` (required by both sides for `open`, `new`, `close`,
  checked with `isAgentId`) and `pendingId?` (UUID, for `new`). `closeAllClaude` (dead in production) becomes
  `closeAllChats`. `HelperToHub` gains:
  - `hello` + `agents: {id, version, state, error?}[]`; `agentStatus {agents}` on change;
  - `agentLive {agent:'codex', threads: {id, cwd, status: 'busy'|'waiting'|'idle'|'error', hubPlaced}[],
    openPending: string[]}` (the full table, debounced);
  - `chatStarted {agent, sessionId, folder, pendingId?, replaces?}`;
  - `strayPanel` + `agent?`.
  Ids are checked with `isUuid`, cwds as drive paths, statuses against the set, at most 256 threads (within the 64 KB
  `MAX_PAYLOAD`); anything malformed kills the socket, and only the current connection is heard (D15, D27). The
  handshake strings stay `agent-hub/v2`: hub and helper ship together.
- **`state.json`:** no schema change and no migration. `agent:'codex'` becomes valid; unknown values are kept (see
  "Availability"). Optional `prefs.lastAgent` only if Q9 says yes.
- **Helper:** `helper/src/agents/codex.ts` is written with its `vscode` calls injected (like `folders.ts`), so vitest
  can load it: the panel FIFO, `panelKey` ties, the thread map and its debounce, the status mapping, `cwd`
  resolution, stray reporting after hello, the tap-silent timer. Remove the `[DEBUG-st0p]` logging in `extension.ts`
  while moving Claude's code.

### Time

Rollout timestamps are instants (CLAUDE.md "Extra time checks"): parsed with `Date.parse` only when they carry a zone
(S9 confirms the `Z`), never derived from the filename's time or the `YYYY\MM\DD` folders, whose zone is unknown
(F14). The chat list's ages stay on the user's clock (`listModel.ts`, unchanged). Run `core:time-reviewer` on the
`codexRollout.ts` and `codexIndex.ts` changes.

## Decisions

Proposed, numbered after D41. Amendments to owner decisions apply only once the owner approves them.

**New**

- **D42. Codex chats are the real OpenAI Codex extension, vendored beside Claude's in every build.** Source: Open VSX
  only, the win32-x64 VSIX, pinned with sha256, patched at build time (C1–C8). `openai.codex-audio` stripped (no Codex
  dictation); proposed APIs not enabled; chats in `chatgpt.conversationEditor` tabs. Codex is in every build, public
  installers included, from the first release that has it, and is patched wherever the hub needs it, as Claude's
  extension is under D7 **(owner)**. **Rejected:** a hub-owned app-server (a second writer); the URI handler (consent prompt); the
  Marketplace; a download or install at run time (D21, D22); the CLI TUI as the default surface (D1, D24; Q3).
  **Cost:** closed, minified anchors re-fitted on most bumps; a larger installer; a pin that may trail the newest
  release.
- **D43. Codex chat ids and states come from the hub's own app-server through a patched tap.** New chats bind exactly
  through the hub's `pendingId`; statuses are mapped to `busy` / `waiting` / `idle` / `error`; a thread switch in a
  panel reuses the `/clear` path; a silent tap marks Codex failed. Codex pending chats live while their tab is open.
  **Why:** no live registry was found (F22), and a rollout cannot say which process owns it. **Rejected:** rollout or
  SQLite watching as the source of ids (racy; adopts the user's own VS Code chats in the same folder); pre-minting ids
  (writes the Codex home); Codex hooks or config (they would write the Codex home).
- **D44. Codex handover.** Writer locks are read with stat/read only, never taken. A holder outside the hub is
  classified by its process ancestors: editor refuses, other warns, unknown refuses. A `codex.exe` naming the id on its
  command line counts as a holder. The dual-open warning applies. If the lock cannot be read, the hub relies on Codex's
  own lock as an accepted risk.
- **D45. Codex activates on first use (conditional).** Only if S18 shows a large idle cost (more than about 50 MB
  **(call)**): C7 narrows `activationEvents` to the helper's first Codex `new` or `open`, and the status reads `ready`
  for an installed, not yet active extension. Until M3, C7 already empties `activationEvents` (`onStartupFinished`, `onUri`) whatever S18 shows:
  activation spawns `codex app-server`, which creates and migrates the Codex home's databases, for every user at every
  hub start (review of M2). M3 decides whether that stays (D45) or the helper activates the extension at its hello.

**Amended**

- **D1:** "the real Claude Code extension" becomes "the real extension of each agent: Anthropic's Claude Code,
  OpenAI's Codex (`openai.chatgpt`)"; the rejected options apply to both.
- **D3:** Attach covers Codex chats from the editor and the CLI.
- **D4:** a Codex chat runs under whatever the Codex home is signed in to; sign-in only inside the Codex panel.
- **D5:** Codex chats share one `codex.exe` per window; the per-chat cost is measured in S18.
- **D7:** the hub patches its copy of each agent's extension; the Codex list is C1–C8.
- **D10:** "Never write to an agent's home": `~\.claude` and the Codex home. No lock is ever taken, not even to probe
  it; `state_5.sqlite` is never opened; `auth.json` is never read.
- **D11:** scoped to Claude; Codex binds through D43, with no transcript fallback. Both matchers take only Claude's
  pending chats.
- **D15:** the UUID check covers `pendingId`, `replaces` and snapshot ids; `agent` is validated on both sides.
- **D17:** the Codex rules are D44.
- **D21:** the window also hosts the Codex extension. Codex Stop interrupts and unsubscribes the thread, then closes its
  tab; no process ends; Quit counts every busy Codex thread in the hub editor, listed or not.
- **D22:** `vendor.json` lists extensions; the stamp hashes every patched file; bumping the Codex pin
  re-runs the Codex "on bump" checks.
- **D23:** Codex chats get their folder through C1 (thread cwd).
- **D24:** Codex's in-editor new, history, fork, sidebar and native chat-session view are off (C4, C7).
- **D26:** Codex session markers are dropped from the server environment.
- **D30 / lockdown.md:** Codex settings, filters and hidden commands; `chatgpt.newCodexPanel` hidden by the manifest,
  not the filter.
- **D31:** Codex file links are handed over by C5, if S12 finds its site (Q12).
- **D34:** Claude only.
- **D35:** the title becomes "derived from each agent's live source and transcripts"; the table gains the Codex rows
  from "Row states".
- **D36:** installer size.
- **D39:** the Codex extension's licence line (read in S1).
- **D41:** Codex is selectable when its status allows; the cards show a status line; `startableAgent` takes the
  runtime status; unknown agents are never read as Claude.

## Milestones

Each milestone is one or more pull requests (`type: summary` titles). Each ships something that stands even if a
later spike fails.

| | Ships | Gate |
|---|---|---|
| M0 | Spikes S1–S6, S8, S9; the capture fix (agent filter in both matchers); unknown agents kept and not openable; `CmdArgs.agent` with Claude dispatch moved to `helper/src/agents/claude.ts`; debug logging removed. No user-visible change | none |
| M1 | The Codex read path: `CodexIndex`, `codexRollout.ts`, the merged Attach with per-source failure notes, unit-tested. No flag and no dev-only build: Attach starts listing Codex chats in M3, so no release lists a Codex chat it cannot open | S9, S15 |
| M2 | Generic vendoring: the extension list, stamp over every patched file, patcher split. Codex vendored in every build with C7 and C8 only; the card stays "Coming soon" until M3 | S1, S2 |
| M3 | Codex sessions: C1–C4, C6, the helper's Codex agent, exact binding, row states, Stop, Quit/Reload counts, handover, lockdown, AgentStatus on the cards | S3–S8, S10, S11, S13, S14, S16, S17 |
| M4 | File links (C5), lazy activation (D45) if S18 asks for it, `prefs.lastAgent` if Q9 says yes | S12, S18 |
| M5 | Docs (decisions, lockdown, verification, README licences, open items, overview) | none |

**Hard stop after M0.** If S2 shows the extension cannot activate in reh-web, or S3 shows the conversation editor
cannot host several independent chats, or S6 finds no anchor for the tap, stop and bring the owner the degraded
options before M2: Codex with Idle / Stopped rows only and Stop by closing the tab (no tap), the TUI contingency (Q3),
or waiting for a later pin. M1 (the read path) serves every one of those options.

## Spikes

Each runs against the pinned VSIX in the hub's VSCodium 1.143 reh-web on the owner's Windows machine (CI cannot run
the app), on a throwaway branch. Network: open-vsx.org, developers.openai.com and chatgpt.com must be reachable. The
result is written into the facts table above.

| Spike | Verifies | How | If it fails |
|---|---|---|---|
| S1 | F1–F5, F7: newest win32-x64 build on Open VSX, URL, sha256, size, `LICENSE`, `package.json` (engines, `extensionKind`, `main`/`browser`, views and containers, `customEditors`, commands, keybindings, settings, `extensionDependencies`, `enabledApiProposals`, `activationEvents`), the bundled `codex.exe` path | Download and read the VSIX | No win32-x64 build: pin an older one (Q10). The licence text goes into the README and the installer's notices (D39); shipping is decided (Q1, owner) |
| S2 | F8–F10: activation in reh-web with `codex-audio` stripped, no proposals, `chat.disableAIFeatures: true`; a chat renders and streams; extension host log clean | Dev hub, a scratch helper command running `chatgpt.newCodexPanel` | Hard stop; try another pin; Q3 |
| S3 | F6, F7: `chatgpt.newCodexPanel` and `vscode.openWith(openai-codex://route/local/<id>)` give independent tabs, three at once; a second `openWith` focuses, not duplicates; a CLI-made thread opens and continues; removing the view containers breaks neither; any open-on-startup reveal; the tab's `Tab.input` shape | Scratch helper commands | Hard stop (one chat at a time does not fit D21) |
| S4 | The cwd site(s) for `thread/start` and `thread/resume`; whether cwd sets where commands run and what the webview shows; other uses of `workspaceFolders` | Beautified `extension.js`; `pwd` in two chats | No single site: patch each; none: Codex chats run in the no-folder folder, which fails D23 → hard stop |
| S5 | F23: when `thread/start` happens (panel open or first message); the id format; observation only: whether a rollout exists before the first message (pre-minting is not designed) | Tap logging, rollout listing | Late start is already handled (pending chat lives with its tab) |
| S6 | F11, F12: the app-server client's dispatch site; notification names in the pinned build; whether a request can be tied to its panel; `thread/loaded/list` | Beautified `extension.js`, stdio logging | No anchor: hard stop. No panel tie: FIFO per folder in the helper |
| S7 | Does closing the tab interrupt or unload the thread? Do `turn/interrupt` + `thread/unsubscribe` stop a running turn and leave no writer? Is `turn_aborted` written? | Tap logging, rollout tail | Stop by tab only, with a known gap, put to the owner |
| S8 | F21, F22: `thread-writer-locks\` names, contents (pid?), Windows lock kind, held while loaded or while writing; what a second `codex resume` and a second VS Code do with a held thread; that `fs.stat` / `fs.readFile` read it without taking it; whether `codex.exe` command lines name the id | Two consoles, then CLI + desktop VS Code; Process Explorer | No readable lock: D44's accepted-risk path. Second writer not refused: tell the owner (Q4) |
| S9 | F13–F19, F27: `source` for extension chats; timestamps carry `Z`; filename time vs record time; `.zst` age and `zlib.zstdDecompressSync` in Electron 45 (`process.versions`); error and approval `event_msg` shapes; turn events persisted | Real sessions on Windows; capture fixtures | No zstd: `.zst` chats left out with a note. No persisted turn events: Error from `systemError` only |
| S10 | F24: sign-in from the embedded window: `authUrl` reaches the system browser, the 1455 callback completes, the login is shared with the CLI; 1455 busy | Fresh `CODEX_HOME` set in the dev server env only | If `openExternal` is lost: route it in the hub's window-open handler; else document the CLI login as the way in |
| S11 | What the extension turns off under `remoteName` / web `uiKind` (streaming, login, pickers) | Read code, compare with desktop | C6 grows or stays empty |
| S12 | The webview's open-file request and its site | Read code | No site: no C5; Close Open Files is the workaround (Q12) |
| S13 | How approvals and diffs show; their URI schemes | Click through | `keepTab` might close a pending Codex approval: keep every Codex diff scheme found |
| S14 | F26: variables `codex.exe` sets for commands it runs | `set` in a Codex shell command | Nothing to drop |
| S15 | F20: `session_index.jsonl` fields; whether auto titles land there or only in `state_5.sqlite` | Read the file after a few chats | Titles fall back to the first message |
| S16 | F25: VC++ runtime need, the sandbox helper in the VSIX, first run on a clean Windows VM | Clean VM | README prerequisites; the card shows the start failure |
| S17 | Every webview control, slash action and key that opens, starts, forks or lists chats; their aria-labels | Click through, read code | C4 list; an unremovable one goes to the owner |
| S18 | Memory: hub idle with Codex vendored but never used; one Codex chat; five | Task Manager, against the current release | Decides D45 |
| S19 | Version skew: a Codex home last used by a newer Codex (the user's own VS Code), then opened by the hub's older pinned `codex.exe` | Scratch home | Pin bumps more often; Codex's own error shows in the chat |

Facts register: F1–F27 above, each with its spike. A fact moves from reported or inferred to verified only through
its spike, with the date and the pinned version.

## Tests

Run `npm run test:changed -- main` from PowerShell while working; before the PR, `npm run build`, then `npm test`
(PowerShell; vitest fails under Git Bash).

**Unit**

- `test/main/newChatCapture.test.ts`, `test/main/hub.test.ts`: a Codex pending chat is never bound to a Claude registry
  entry in the same folder, **nor by the jsonl fallback** after `SCAN_GRACE_MS`; the reverse; Claude behaviour
  unchanged.
- `test/main/hub.test.ts`:
  - `chatStarted {pendingId}` binds that exact pending chat out of two in one folder; `replaces` runs the cleared path
    and restarts the terminal;
  - a Codex pending chat outlives `PENDING_TTL_MS` while listed in `openPending`, and goes when it is not;
  - the snapshot → state table (busy, waiting, error, idle, absent), the attention edge, restore flags, `freeze`;
  - no helper connected → every Codex row Stopped;
  - Stop sends `close {agent:'codex'}` and asks when busy; Detach ignores a later snapshot; `busySessions` counts
    unlisted busy Codex threads;
  - handover: refuse for an editor or unknown holder, warn for other, skip on reopen, one dual-open message per
    episode, a dead pid ignored, H4 not firing for a chat the hub just stopped;
  - an unknown-agent row cannot be opened and sends no helper command; `addSession` refuses an id under another agent;
  - Attach of a mixed batch; Codex refused while `missing` or `failed`;
  - the pins at :472, :846 and :851 updated.
- **D10 per agent:** `it('never writes under the Codex home')` beside hub.test.ts:1047, over `test/fixtures/codex`
  through scan, meta, watch, capture, attach, select, stop and detach, comparing `hashDir` before and after. A second
  guard spies `fs.promises.open`, `fs.openSync`, `writeFile`, `mkdir`, `rename`, `rm` and `DatabaseSync` and fails on
  any write mode or any path under either agent's home.
- `test/main/codexRollout.test.ts`, with fixtures captured in S9 (`test/fixtures/codex/sessions/…`, one `.jsonl.zst`):
  `session_meta` parsing and a filename/id mismatch rejected; source/originator mapping; title priority; `lastActivity`
  from records, never the filename (a fixture whose filename time differs by hours, and one in a date folder a day
  off); a zone-less timestamp ignored; mtime fallback; head/tail limits; malformed lines; the 32 MB zstd cap; error
  detection.
- `test/main/codexIndex.test.ts`: date-nested scan; `attachable` hides `exec`/`mcp`/`custom`/`subAgent`/
  `parent_thread_id`; archived only through `meta`; the watch filter; `CODEX_HOME` override; a missing home; lock reads
  never open for writing.
- `test/main/ipcInput.test.ts`: per-agent `attachable`; `{items, failed}`.
- `test/shared/agents.test.ts`: `startableAgent(id, status)` across ready, starting, missing, failed and unknown; the
  "Coming soon" pin becomes status-driven.
- `test/main/state.test.ts`: an unknown agent is kept, not rewritten.
- `test/main/processTree.test.ts`: `codex.exe` is a boundary; owner kind by ancestors (Code.exe, Cursor.exe → editor;
  pwsh → other).
- `test/main/cleanEnv.test.ts`: the S14 markers dropped, `CODEX_HOME` kept.
- `test/main/helperServer.test.ts`, `test/helper/*`: `agent` required for `open`/`new`/`close`; `agentLive`,
  `chatStarted`, `agentStatus` validation (bad UUID, bad status, non-drive cwd, oversize → socket killed; only the
  current connection); the Codex helper module against a mocked `vscode` (`openWith` arguments, `newCodexPanel`, the
  FIFO and panel ties, `cwd` order, status mapping, debounce, tab-silent timer, close by tab match, `keepTab`,
  `onHello` closing both agents' tabs).
- `test/scripts/patches/codex.test.ts`: a fixture per anchor including the tap with a `vm.Script` check; each patch
  fails when its anchor is missing; manifest removals throw on a missing entry; a pinned-VSIX run whose path is read
  from `vendor.json`, not hard-coded (the Claude test hard-codes it at test/scripts/patches.test.ts:243; move it to the
  same lookup).
- `test/scripts/vendorLib.test.ts`: the stamp changes when any patched file changes; `checkPackage.test.ts` fails a
  package without the Codex extension or its `codex.exe`.
- `test/main/commandFilters.test.ts`, `test/docs/lockdown.test.ts`: per extension.
- Renderer: the card's status line and tooltip; Start disabled with "No agent is ready: …"; the unknown-agent row; the
  per-source failure note in Attach.

**e2e (`test/e2e/`, launches the app; no network, no account)**

- A **fake Codex extension** (`test/fixtures/fake-codex/`, test-only, installed into the test's extensions dir in
  place of the real one): it registers `chatgpt.newCodexPanel` and a `chatgpt.conversationEditor` custom editor and
  calls the same `__agentHubCodex` globals the patches call, with scripted statuses, while writing a scripted rollout
  into a temporary `CODEX_HOME` **(call)**. It covers New Session → bound row → Working → Idle → Stop → restore, Attach
  of a scripted CLI rollout, and that the temporary Codex home is unchanged except for the fake's own writes. Driving
  a fake app-server through `chatgpt.cliExecutable` was considered and not picked: it needs the private protocol and
  the real extension.
- With the real extension in the built app: the app starts with both extensions, the helper's hello reports both, and
  the Codex card is selectable.

## Manual checks

A new "Codex chats" section in `docs/verification.md`. **On bump** marks the ones repeated on every Codex pin change;
a bump also re-runs S2, S3, S4 and S6.

- X1 (on bump): New Session → Codex in a scratch folder. The row shows the OpenAI icon and "New chat"; after the first
  message it binds (state.json has `agent:"codex"`), gets a title, and the reply streams.
- X2 (on bump): two Codex chats in one folder, one in another, and one Claude chat, all running. `pwd` in each Codex
  chat shows its own folder; each row binds to its own chat.
- X3 (on bump): states. A long task shows Working; an approval shows Needs you; switching away while it finishes gives
  the attention flag; a forced API error shows Error; Quit while working, then restart, reopens it flagged.
- X4: Stop on a working Codex chat asks, then the work stops (no further rollout writes) and other Codex chats keep
  running. Archive, Archive Stopped Sessions, Unarchive and Detach behave as for Claude.
- X5: Attach lists Codex CLI and VS Code chats with titles and ages, including one older than 7 days (or the note
  shows); no exec or sub-agent chats; typing "codex" filters; an attached chat opens with its history in its folder.
- X6: handover. A chat open in desktop VS Code's Codex is refused; `codex resume <id>` in a console warns; open in the
  hub first, then in VS Code, gives one dual-open message.
- X7: sign-in from a fresh `CODEX_HOME` opens the system browser and completes; with an existing CLI login nothing is
  asked; with port 1455 taken, Codex's own error shows.
- X8 (on bump): no way inside the editor opens or starts a Codex chat (new chat, history, fork, sidebar, Ctrl+N,
  palette, native chat sessions); no Codex sidebar or secondary sidebar ever shows.
- X9: a file link in a Codex chat opens in desktop VS Code at the line (if C5 ships).
- X10: Close Open Files keeps Codex chats and a pending Codex approval.
- X11: Reload Editor and Quit ask about a busy Codex chat, including one whose row was detached.
- X12: the chat terminal works for a Codex chat (D40); `/clear`-like thread switches do not happen from the chat UI.
- X13: the Codex home is not modified by the hub: listing and mtimes before and after a hub session in which no Codex
  chat was used.
- X14: card states. Removing the Codex extension from the unpacked app's extensions folder shows it missing; Starting… before the editor is up; renaming the bundled
  `codex.exe` gives "Could not start" with the reason; a build where the tap anchor was removed by hand shows the
  tap-silent failure.
- X15: the installer from `npm run dist` contains the Codex extension with its `codex.exe`, and Codex starts from an
  installed hub on a machine that never had Codex.
- X16: a Claude-only session's memory with Codex vendored but unused, against the previous release (for D45).
- Existing checks to update: 4 and 14 (rows and Attach carry either icon), 4a (Codex is pickable when ready, shows its
  status when not).

## Open questions for the owner

- **Q1. May the public installer carry OpenAI's closed extension, patched?** **Decided (owner, 2026-12-13): yes.**
  Codex ships in every build from the start, public installers included; no dev-only or licence-gated build. S1 still
  reads its `LICENSE`, for the README and the installer's notices (D39).
- **Q2. Is the app-server tap acceptable,** given it is deeper than any Claude patch and needs re-fitting on most
  bumps? **Decided (owner, 2026-12-13): yes.** The extension is patched wherever the hub needs it, the same way as
  Claude's (D7); the tap is one of those patches.
- **Q3. If the extension cannot run in reh-web, is the Codex CLI TUI in an editor terminal an acceptable fallback?**
  It amends D1 and leaves the TUI's `/new` and `/resume` against D24. Recommendation: no by default; ask again only if
  S2 fails on every candidate pin.
- **Q4. Handover: refuse any outside holder, or keep D17's refuse-for-editor / warn-for-terminal split where the pid
  and its ancestors are readable?** Recommendation: keep the split where the kind is known; refuse only when it is not.
- **Q5. Strip `openai.codex-audio` (no Codex dictation)?** Recommendation: yes; it is desktop-only and blocks
  activation on server hosts.
- **Q6. Attach scope: only `vscode` and `cli` threads, hiding sub-agent, exec, mcp and Codex-archived threads?**
  Recommendation: yes; widen per source once a resume is verified.
- **Q7. A Codex "New chat" row that lives as long as its tab is open, with no 10-minute expiry?** Recommendation: yes.
- **Q8. Runtime status on the agent cards ("Starting…", "Could not start: reason") under D41, and no sign-in UI in the
  hub (D4)?** Recommendation: yes to both.
- **Q9. Remember the last agent picked (`prefs.lastAgent`)?** Recommendation: yes, global, not per folder.
- **Q10. Pin strategy.** Recommendation: the newest win32-x64 build on Open VSX that passes S2/S3 on VSCodium 1.143,
  avoiding the 26.1021.x line reported to fail on 1.143; bump only with the "on bump" checks.
- **Q11. Shared app-server memory, and lazy activation for Claude-only users?** Recommendation: accept one app-server
  per window; turn on D45 only if S18 shows more than about 50 MB idle.
- **Q12. Codex file links (C5) in the first release?** Recommendation: yes if S12 finds a clean site; else ship without
  them, with Close Open Files as the workaround, and record it in D31.
